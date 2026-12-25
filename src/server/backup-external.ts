import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { backupPassphraseStatus, config } from "./config";
import { log } from "./logger";
import { backupBundlePaths, safeBundlePath, verifyBackupBundle, type BackupManifest } from "./backup-format";
import { backupKeyPath } from "./backup-verification";
import { isWrappedVaultKey, parseVaultKey, unwrapVaultKey } from "./secrets";

/**
 * Encrypted second backup target.
 *
 * Every local backup bundle (database, key sidecar, manifest and upload tree)
 * can be copied to a second directory (USB drive, network share or a folder
 * that is downloaded manually) as one authenticated AES-256-GCM archive. The
 * archive passphrase is the configured backup passphrase; the key is derived
 * with scrypt and a fresh random salt for every archive. A restore drill
 * decrypts the archive into an isolated temporary directory and verifies the
 * complete bundle (checksums, SQLite integrity, foreign keys and vault/TOTP
 * decryption) without touching live data.
 */

export const EXTERNAL_ARCHIVE_SUFFIX = ".tecbackup";
const ARCHIVE_MAGIC = Buffer.from("TECEXT1\n", "ascii");
const PACK_MAGIC = Buffer.from("TECPACK1\n", "ascii");
const CHUNK_SIZE = 1024 * 1024;
// Headers include the full file manifest. Installed extension code adds many
// entries, so keep enough room for several plugins alongside uploads.
const HEADER_LIMIT = 1024 * 1024;
const TAG_LENGTH = 16;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 32, maxmem: 64 * 1024 * 1024 };
const STATUS_FILE_NAME = "backup-external-status.json";

/** Suppress scheduler retries when the status file itself cannot be written. */
let lastDrillAttemptAt = 0;

type ScryptParams = { N: number; r: number; p: number; keylen: number; maxmem?: number };

type ArchiveHeader = {
  version: 1;
  cipher: "aes-256-gcm";
  kdf: "scrypt";
  kdf_params: ScryptParams;
  salt: string;
  iv: string;
  name: string;
  created_at: number;
};

type PackEntry = { path: string; size: number };

type PackHeader = {
  version: 1;
  manifest: BackupManifest;
  entries: PackEntry[];
};

type SourceEntry = PackEntry & { source: string };

export type ExternalArchiveInfo = {
  name: string;
  path: string;
  size: number;
  at: number;
  sha256: string;
};

export type ExternalMirrorResult = {
  configured: boolean;
  ok: boolean;
  skipped: boolean;
  archive: ExternalArchiveInfo | null;
  pruned: number;
  error: string | null;
  checked_at: number;
};

export type ExternalDrillResult = {
  configured: boolean;
  ok: boolean;
  skipped: boolean;
  archive: string | null;
  backup: string | null;
  checked_at: number;
  duration_ms: number;
  file_count: number;
  database_size: number | null;
  key_included: boolean;
  vault_entries: number | null;
  restore_ok: boolean | null;
  restore: Record<string, unknown> | null;
  checks: Record<string, boolean | number | null> | null;
  error: string | null;
};

export type ExternalBackupStatus = {
  configured: boolean;
  target: string | null;
  target_ready: boolean;
  passphrase_ready: boolean;
  passphrase_message: string | null;
  encryption: string;
  drill_interval_hours: number;
  archive_count: number;
  archives: { name: string; size: number; at: number }[];
  latest_archive: ExternalArchiveInfo | null;
  last_mirror: ExternalMirrorResult | null;
  last_drill: ExternalDrillResult | null;
  drill_due: boolean;
  download_available: boolean;
};

type StoredExternalStatus = {
  version: 1;
  updated_at?: number;
  last_mirror?: ExternalMirrorResult | null;
  last_drill?: ExternalDrillResult | null;
};

export type ExternalArchiveOptions = {
  externalDir?: string;
  passphrase?: string;
};

function errorText(error: unknown): string {
  return String((error as any)?.message || error || "Unbekannter Fehler").slice(0, 400);
}

function targetDirectory(options: ExternalArchiveOptions = {}): string {
  return String(options.externalDir ?? config.backupExternalDir ?? "").trim();
}

function statusFile(options: { statusFile?: string } = {}): string {
  return options.statusFile || join(config.backupDir, STATUS_FILE_NAME);
}

function writeAll(fd: number, buffer: Buffer): void {
  let offset = 0;
  while (offset < buffer.length) {
    const written = writeSync(fd, buffer, offset, buffer.length - offset);
    if (written <= 0) throw new Error("Schreiben der externen Sicherung ist fehlgeschlagen.");
    offset += written;
  }
}

function readExact(fd: number, position: number, length: number): Buffer {
  const buffer = Buffer.allocUnsafe(length);
  let offset = 0;
  while (offset < length) {
    const read = readSync(fd, buffer, offset, length - offset, position + offset);
    if (read <= 0) throw new Error("Die Sicherungsdatei ist unerwartet abgeschnitten.");
    offset += read;
  }
  return buffer;
}

function u32(value: number): Buffer {
  const buffer = Buffer.allocUnsafe(4);
  buffer.writeUInt32BE(value >>> 0, 0);
  return buffer;
}

function validScryptParams(value: unknown): value is ScryptParams {
  if (!value || typeof value !== "object") return false;
  const params = value as ScryptParams;
  return (
    params.N === SCRYPT_PARAMS.N &&
    params.r === SCRYPT_PARAMS.r &&
    params.p === SCRYPT_PARAMS.p &&
    params.keylen === SCRYPT_PARAMS.keylen
  );
}

function deriveKey(passphrase: string, salt: Buffer, params: ScryptParams = SCRYPT_PARAMS): Buffer {
  return scryptSync(passphrase, salt, params.keylen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: SCRYPT_PARAMS.maxmem,
  });
}

function safeBundleFileName(name: unknown): string {
  const value = String(name ?? "");
  if (
    !value ||
    value.length > 200 ||
    value !== basename(value) ||
    value.includes("/") ||
    value.includes("\\") ||
    value === "." ||
    value === ".." ||
    /[\u0000-\u001f]/.test(value)
  ) {
    throw new Error("Der Dateiname der Sicherung ist ungültig.");
  }
  return value;
}

function inside(root: string, target: string): boolean {
  const rootResolved = resolve(root);
  const targetResolved = resolve(target);
  return targetResolved === rootResolved || targetResolved.startsWith(rootResolved + sep);
}

function atomicWriteFile(path: string, data: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(temporary, data, { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(temporary, 0o600);
    } catch {
      /* Windows ACLs */
    }
    try {
      renameSync(temporary, path);
    } catch {
      rmSync(path, { force: true });
      renameSync(temporary, path);
    }
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      /* ignore cleanup */
    }
    throw error;
  }
}

function readStoredStatus(file: string): StoredExternalStatus {
  try {
    if (!existsSync(file)) return { version: 1 };
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object") return { version: 1 };
    return {
      version: 1,
      updated_at: Number.isFinite(parsed.updated_at) ? parsed.updated_at : undefined,
      last_mirror: parsed.last_mirror && typeof parsed.last_mirror === "object" ? parsed.last_mirror : null,
      last_drill: parsed.last_drill && typeof parsed.last_drill === "object" ? parsed.last_drill : null,
    };
  } catch {
    return { version: 1 };
  }
}

function updateStoredStatus(
  file: string,
  patch: Partial<Pick<StoredExternalStatus, "last_mirror" | "last_drill">>,
): StoredExternalStatus {
  const next: StoredExternalStatus = {
    ...readStoredStatus(file),
    ...patch,
    version: 1,
    updated_at: Date.now(),
  };
  try {
    atomicWriteFile(file, `${JSON.stringify(next, null, 2)}\n`);
  } catch (error) {
    log("warn", "external backup status could not be written", { error: errorText(error) });
  }
  return next;
}

export function listExternalArchives(directory = targetDirectory()): ExternalArchiveInfo[] {
  if (!directory) return [];
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(EXTERNAL_ARCHIVE_SUFFIX) && !entry.name.startsWith("."))
      .map((entry) => {
        const path = join(directory, entry.name);
        const stat = statSync(path);
        return { name: entry.name, path, size: stat.size, at: stat.mtimeMs, sha256: "" };
      })
      .sort((a, b) => b.at - a.at || b.name.localeCompare(a.name))
      .map(({ name, path, size, at }) => ({ name, path, size, at, sha256: "" }));
  } catch {
    return [];
  }
}

function latestExternalArchive(directory = targetDirectory()): ExternalArchiveInfo | null {
  return listExternalArchives(directory)[0] || null;
}

export function externalArchivePathForBundle(bundlePath: string, directory = targetDirectory()): string {
  return join(directory, `${basename(bundlePath)}${EXTERNAL_ARCHIVE_SUFFIX}`);
}

export function hasExternalArchiveFor(bundlePath: string, directory = targetDirectory()): boolean {
  if (!directory) return false;
  return existsSync(externalArchivePathForBundle(bundlePath, directory));
}

export function pruneExternalArchives(keep = config.backupKeep, directory = targetDirectory()): number {
  if (!directory) return 0;
  const archives = listExternalArchives(directory);
  let removed = 0;
  for (const archive of archives.slice(Math.max(0, Math.trunc(keep)))) {
    try {
      rmSync(archive.path, { force: true });
      removed += 1;
    } catch {
      /* a locked archive on a network share is retried on the next backup */
    }
  }
  return removed;
}

function readManifest(bundlePath: string, manifestPath: string): BackupManifest {
  if (!existsSync(bundlePath)) throw new Error("Lokale Sicherungsdatenbank wurde nicht gefunden.");
  if (!existsSync(manifestPath)) throw new Error("Backup-Manifest wurde nicht gefunden.");
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as BackupManifest;
  } catch {
    throw new Error("Backup-Manifest ist kein gültiges JSON.");
  }
  if (!manifest || manifest.version !== 1) throw new Error("Backup-Manifest hat eine unbekannte Version.");
  const name = safeBundleFileName(manifest.name);
  if (name !== basename(bundlePath)) throw new Error("Backup-Manifest passt nicht zur Sicherungsdatei.");
  if (!manifest.database || manifest.database.name !== manifest.name || !Number.isFinite(manifest.database.size)) {
    throw new Error("Backup-Manifest enthält keine gültigen Datenbankangaben.");
  }
  if (!Array.isArray(manifest.files)) throw new Error("Backup-Manifest enthält keine Dateiliste.");
  return manifest;
}

function buildSourceEntries(bundlePath: string, manifest: BackupManifest): SourceEntry[] {
  const paths = backupBundlePaths(bundlePath);
  const entries: SourceEntry[] = [];
  const seen = new Set<string>();
  const add = (path: string, source: string, size: number | null) => {
    if (seen.has(path)) throw new Error(`Doppelter Eintrag im Sicherungsarchiv: ${path}`);
    const stat = statSync(source);
    if (!stat.isFile()) throw new Error(`Eintrag ist keine Datei: ${path}`);
    if (size !== null && stat.size !== size) throw new Error(`Größe von "${path}" passt nicht zum Manifest.`);
    seen.add(path);
    entries.push({ path, source, size: stat.size });
  };

  add(manifest.name, bundlePath, manifest.database.size);
  if (manifest.key) {
    const expectedKeyName = basename(backupKeyPath(bundlePath));
    if (safeBundleFileName(manifest.key.name) !== expectedKeyName) {
      throw new Error("Der Key-Sidecar passt nicht zur Sicherungsdatei.");
    }
    add(manifest.key.name, backupKeyPath(bundlePath), manifest.key.size);
  }
  add(basename(paths.manifestPath), paths.manifestPath, null);
  for (const file of manifest.files) {
    if (!file || typeof file.path !== "string") throw new Error("Ungültiger Dateieintrag im Manifest.");
    const safe = safeBundlePath(file.path);
    if (!safe || safe !== file.path.replace(/\\/g, "/")) {
      throw new Error(`Ungültiger Dateipfad im Manifest: ${String(file.path)}`);
    }
    const source = join(paths.filesDir, safe);
    const rel = `files/${safe}`;
    add(rel, source, Number(file.size));
  }
  return entries;
}

/** Encrypt one complete local backup bundle into a single .tecbackup archive. */
export async function createExternalBackupArchive(
  bundlePath: string,
  options: ExternalArchiveOptions = {},
): Promise<ExternalArchiveInfo> {
  const directory = targetDirectory(options);
  if (!directory) throw new Error("Kein zweites Sicherungsziel konfiguriert (TEC_BACKUP_EXTERNAL_DIR).");
  const passphrase = String(options.passphrase ?? config.backupPassphrase ?? "").trim();
  if (!passphrase) throw new Error("Für die verschlüsselte externe Sicherung fehlt die Backup-Passphrase.");

  const paths = backupBundlePaths(bundlePath);
  const manifest = readManifest(bundlePath, paths.manifestPath);
  const entries = buildSourceEntries(bundlePath, manifest);
  if (!entries.some((entry) => entry.path === basename(paths.manifestPath))) {
    throw new Error("Backup-Manifest fehlt im Archiv.");
  }

  try {
    const stat = statSync(directory);
    if (!stat.isDirectory()) throw new Error("Das zweite Sicherungsziel ist kein Ordner.");
  } catch (error: any) {
    if (error?.code !== "ENOENT") throw error;
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });

  const destName = `${basename(bundlePath)}${EXTERNAL_ARCHIVE_SUFFIX}`;
  const destination = join(directory, destName);
  const temporary = join(directory, `.${destName}.partial-${process.pid}-${randomBytes(6).toString("hex")}`);
  const packHeaderJson = Buffer.from(
    JSON.stringify({
      version: 1,
      manifest,
      entries: entries.map((entry) => ({ path: entry.path, size: entry.size })),
    } satisfies PackHeader),
    "utf8",
  );
  if (packHeaderJson.length > HEADER_LIMIT) throw new Error("Das Sicherungsmanifest ist zu groß für ein externes Archiv.");
  const packPrefix = Buffer.concat([PACK_MAGIC, u32(packHeaderJson.length), packHeaderJson]);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const params: ScryptParams = {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    keylen: SCRYPT_PARAMS.keylen,
  };
  const key = deriveKey(passphrase, salt, params);
  const archiveHeader: ArchiveHeader = {
    version: 1,
    cipher: "aes-256-gcm",
    kdf: "scrypt",
    kdf_params: params,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    name: manifest.name,
    created_at: Date.now(),
  };
  const headerJson = Buffer.from(JSON.stringify(archiveHeader), "utf8");
  if (headerJson.length > HEADER_LIMIT) throw new Error("Der Archiving-Header ist zu groß.");
  const aad = Buffer.concat([ARCHIVE_MAGIC, u32(headerJson.length), headerJson]);

  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_LENGTH });
  cipher.setAAD(aad);
  const digest = createHash("sha256");
  let fd = -1;
  try {
    fd = openSync(temporary, "w", 0o600);
    const writeOutput = (buffer: Buffer) => {
      if (!buffer.length) return;
      digest.update(buffer);
      writeAll(fd, buffer);
    };
    writeOutput(aad);
    writeOutput(cipher.update(packPrefix));
    const input = Buffer.allocUnsafe(CHUNK_SIZE);
    for (const entry of entries) {
      const inputFd = openSync(entry.source, "r");
      try {
        let remaining = entry.size;
        while (remaining > 0) {
          const wanted = Math.min(CHUNK_SIZE, remaining);
          const read = readSync(inputFd, input, 0, wanted, null);
          if (read <= 0) throw new Error(`Datei "${entry.path}" wurde während der Sicherung verändert.`);
          writeOutput(cipher.update(input.subarray(0, read)));
          remaining -= read;
        }
      } finally {
        try {
          closeSync(inputFd);
        } catch {
          /* ignore close error */
        }
      }
    }
    writeOutput(cipher.final());
    writeOutput(cipher.getAuthTag());
    fsyncSync(fd);
    closeSync(fd);
    fd = -1;
    try {
      chmodSync(temporary, 0o600);
    } catch {
      /* Windows ACLs */
    }
    try {
      renameSync(temporary, destination);
    } catch {
      rmSync(destination, { force: true });
      renameSync(temporary, destination);
    }
    const outStat = statSync(destination);
    return {
      name: destName,
      path: destination,
      size: outStat.size,
      at: outStat.mtimeMs,
      sha256: digest.digest("hex"),
    };
  } catch (error) {
    if (fd >= 0) {
      try {
        closeSync(fd);
      } catch {
        /* ignore close error */
      }
    }
    try {
      rmSync(temporary, { force: true });
    } catch {
      /* ignore cleanup error */
    }
    throw error;
  }
}

function decryptArchiveToFile(archivePath: string, passphrase: string, outputPath: string): ArchiveHeader {
  const archiveFd = openSync(archivePath, "r");
  let outputFd = -1;
  let succeeded = false;
  try {
    const fileSize = statSync(archivePath).size;
    const minimum = ARCHIVE_MAGIC.length + 4 + TAG_LENGTH;
    if (fileSize < minimum) throw new Error("Die externe Sicherung ist unvollständig.");
    const magic = readExact(archiveFd, 0, ARCHIVE_MAGIC.length);
    if (!magic.equals(ARCHIVE_MAGIC)) {
      throw new Error("Die Datei ist kein gültiges verschlüsseltes Sicherungsarchiv (.tecbackup).");
    }
    const lengthBuf = readExact(archiveFd, ARCHIVE_MAGIC.length, 4);
    const headerLength = lengthBuf.readUInt32BE(0);
    const headerStart = ARCHIVE_MAGIC.length + 4;
    if (!headerLength || headerLength > HEADER_LIMIT || headerStart + headerLength + TAG_LENGTH > fileSize) {
      throw new Error("Der Header der externen Sicherung ist ungültig.");
    }
    const headerBytes = readExact(archiveFd, headerStart, headerLength);
    let header: ArchiveHeader;
    try {
      header = JSON.parse(headerBytes.toString("utf8")) as ArchiveHeader;
    } catch {
      throw new Error("Der Header der externen Sicherung ist kein gültiges JSON.");
    }
    if (
      !header ||
      header.version !== 1 ||
      header.cipher !== "aes-256-gcm" ||
      header.kdf !== "scrypt" ||
      !validScryptParams(header.kdf_params)
    ) {
      throw new Error("Die externe Sicherung nutzt ein nicht unterstütztes Format.");
    }
    safeBundleFileName(header.name);
    const salt = Buffer.from(String(header.salt || ""), "base64");
    const iv = Buffer.from(String(header.iv || ""), "base64");
    if (salt.length !== 16 || iv.length !== 12) throw new Error("Der Header der externen Sicherung ist ungültig.");
    const key = deriveKey(passphrase, salt, header.kdf_params);
    const aad = Buffer.concat([magic, lengthBuf, headerBytes]);
    const tag = readExact(archiveFd, fileSize - TAG_LENGTH, TAG_LENGTH);
    const cipherStart = headerStart + headerLength;
    const cipherEnd = fileSize - TAG_LENGTH;
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_LENGTH });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    outputFd = openSync(outputPath, "w", 0o600);
    const input = Buffer.allocUnsafe(CHUNK_SIZE);
    let position = cipherStart;
    while (position < cipherEnd) {
      const wanted = Math.min(CHUNK_SIZE, cipherEnd - position);
      const chunk = readExact(archiveFd, position, wanted);
      position += wanted;
      const plain = decipher.update(chunk);
      if (plain.length) writeAll(outputFd, plain);
    }
    const final = decipher.final();
    if (final.length) writeAll(outputFd, final);
    fsyncSync(outputFd);
    succeeded = true;
    return header;
  } catch (error) {
    if (/Unsupported state|authenticate data|bad decrypt|auth/i.test(errorText(error))) {
      throw new Error("Die externe Sicherung konnte nicht entschlüsselt werden. Passphrase oder Archiv prüfen.");
    }
    throw error;
  } finally {
    if (outputFd >= 0) {
      try {
        closeSync(outputFd);
      } catch {
        /* ignore close error */
      }
    }
    try {
      closeSync(archiveFd);
    } catch {
      /* ignore close error */
    }
    if (!succeeded) {
      try {
        rmSync(outputPath, { force: true });
      } catch {
        /* ignore cleanup */
      }
    }
  }
}

function unpackPlainArchive(packPath: string, targetDir: string, archiveHeader: ArchiveHeader): { bundlePath: string; manifest: BackupManifest } {
  const packFd = openSync(packPath, "r");
  const bundleRoot = join(targetDir, "bundle");
  let succeeded = false;
  try {
    const packSize = statSync(packPath).size;
    if (packSize < PACK_MAGIC.length + 4) throw new Error("Die entschlüsselte Sicherung ist unvollständig.");
    if (!readExact(packFd, 0, PACK_MAGIC.length).equals(PACK_MAGIC)) {
      throw new Error("Der Inhalt der externen Sicherung hat ein ungültiges Format.");
    }
    const lenBuf = readExact(packFd, PACK_MAGIC.length, 4);
    const headerLength = lenBuf.readUInt32BE(0);
    const headerStart = PACK_MAGIC.length + 4;
    if (!headerLength || headerLength > HEADER_LIMIT || headerStart + headerLength > packSize) {
      throw new Error("Der Inhalt der externen Sicherung hat einen ungültigen Header.");
    }
    const headerBytes = readExact(packFd, headerStart, headerLength);
    let pack: PackHeader;
    try {
      pack = JSON.parse(headerBytes.toString("utf8")) as PackHeader;
    } catch {
      throw new Error("Der Inhalt der externen Sicherung ist beschädigt.");
    }
    if (!pack || pack.version !== 1 || !pack.manifest || !Array.isArray(pack.entries)) {
      throw new Error("Der Inhalt der externen Sicherung hat ein unbekanntes Format.");
    }
    const manifest = pack.manifest;
    if (manifest.version !== 1) throw new Error("Das Manifest der externen Sicherung hat eine unbekannte Version.");
    const dbName = safeBundleFileName(manifest.name);
    if (dbName !== archiveHeader.name) throw new Error("Archivname und Manifest passen nicht zusammen.");
    if (!manifest.database || manifest.database.name !== dbName || !Number.isFinite(manifest.database.size) || manifest.database.size < 0) {
      throw new Error("Das Manifest der externen Sicherung enthält ungültige Datenbankangaben.");
    }
    if (!Array.isArray(manifest.files)) throw new Error("Das Manifest der externen Sicherung enthält keine Dateiliste.");

    const bundlePath = join(bundleRoot, dbName);
    const paths = backupBundlePaths(bundlePath);
    const expected = new Map<string, { dest: string; size: number | null }>();
    const addExpected = (entryPath: string, dest: string, size: number | null) => {
      if (!inside(bundleRoot, dest)) throw new Error("Ungültiger Zielpfad im Sicherungsarchiv.");
      if (expected.has(entryPath)) throw new Error(`Doppelter Pfad im Sicherungsarchiv: ${entryPath}`);
      expected.set(entryPath, { dest, size });
    };
    addExpected(dbName, bundlePath, manifest.database.size);
    if (manifest.key) {
      const keyName = safeBundleFileName(manifest.key.name);
      const expectedKeyName = basename(backupKeyPath(bundlePath));
      if (keyName !== expectedKeyName) throw new Error("Der Key-Sidecar im Manifest passt nicht zur Sicherungsdatei.");
      if (!Number.isFinite(manifest.key.size) || manifest.key.size < 0) throw new Error("Ungültige Key-Größe im Manifest.");
      addExpected(keyName, backupKeyPath(bundlePath), manifest.key.size);
    }
    addExpected(basename(paths.manifestPath), paths.manifestPath, null);
    for (const file of manifest.files) {
      if (!file || typeof file.path !== "string" || !Number.isFinite(file.size) || file.size < 0) {
        throw new Error("Ungültiger Dateieintrag im Manifest der externen Sicherung.");
      }
      const safe = safeBundlePath(file.path);
      if (!safe || safe !== file.path.replace(/\\/g, "/")) {
        throw new Error("Ungültiger Dateipfad im Manifest der externen Sicherung.");
      }
      addExpected(`files/${safe}`, join(paths.filesDir, safe), file.size);
    }

    let dataBytes = 0;
    const plan: { entry: PackEntry; dest: string }[] = [];
    const seen = new Set<string>();
    for (const entry of pack.entries) {
      if (!entry || typeof entry.path !== "string" || !Number.isInteger(entry.size) || entry.size < 0) {
        throw new Error("Ungültiger Eintrag im Sicherungsarchiv.");
      }
      if (seen.has(entry.path)) throw new Error(`Doppelter Eintrag im Sicherungsarchiv: ${entry.path}`);
      seen.add(entry.path);
      const wanted = expected.get(entry.path);
      if (!wanted) throw new Error(`Unerwarteter Eintrag im Sicherungsarchiv: ${entry.path}`);
      if (wanted.size === null) {
        if (entry.size <= 0) throw new Error("Das Manifest im Sicherungsarchiv ist leer.");
      } else if (entry.size !== wanted.size) {
        throw new Error(`Die Größe von "${entry.path}" passt nicht zum Manifest.`);
      }
      dataBytes += entry.size;
      plan.push({ entry, dest: wanted.dest });
    }
    if (seen.size !== expected.size) throw new Error("Im Sicherungsarchiv fehlen Einträge.");
    if (headerStart + headerLength + dataBytes !== packSize) {
      throw new Error("Die externe Sicherung ist unvollständig oder enthält unerwartete Daten.");
    }

    rmSync(bundleRoot, { recursive: true, force: true });
    mkdirSync(paths.filesDir, { recursive: true, mode: 0o700 });
    let dataPosition = headerStart + headerLength;
    for (const step of plan) {
      mkdirSync(dirname(step.dest), { recursive: true, mode: 0o700 });
      const outFd = openSync(step.dest, "w", 0o600);
      try {
        let remaining = step.entry.size;
        while (remaining > 0) {
          const wanted = Math.min(CHUNK_SIZE, remaining);
          const chunk = readExact(packFd, dataPosition, wanted);
          dataPosition += wanted;
          remaining -= wanted;
          writeAll(outFd, chunk);
        }
        fsyncSync(outFd);
      } finally {
        try {
          closeSync(outFd);
        } catch {
          /* ignore close error */
        }
      }
      try {
        chmodSync(step.dest, 0o600);
      } catch {
        /* Windows ACLs */
      }
    }
    succeeded = true;
    return { bundlePath, manifest };
  } catch (error) {
    try {
      rmSync(bundleRoot, { recursive: true, force: true });
    } catch {
      /* ignore cleanup */
    }
    throw error;
  } finally {
    try {
      closeSync(packFd);
    } catch {
      /* ignore close error */
    }
    if (!succeeded) {
      try {
        rmSync(bundleRoot, { recursive: true, force: true });
      } catch {
        /* ignore cleanup */
      }
    }
  }
}

/** Decrypt and unpack an external archive into targetDir without verifying it yet. */
export async function unpackExternalBackupArchive(
  archivePath: string,
  targetDir: string,
  options: { passphrase?: string } = {},
): Promise<{ bundlePath: string; manifest: BackupManifest; filesDir: string; manifestPath: string }> {
  if (!existsSync(archivePath)) throw new Error("Externe Sicherung nicht gefunden.");
  const passphrase = String(options.passphrase ?? config.backupPassphrase ?? "").trim();
  if (!passphrase) throw new Error("Für die externe Sicherung fehlt die Backup-Passphrase.");
  mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(targetDir, 0o700);
  } catch {
    /* Windows ACLs */
  }
  const payloadPath = join(targetDir, `.payload-${process.pid}-${randomBytes(6).toString("hex")}.tmp`);
  try {
    const header = decryptArchiveToFile(archivePath, passphrase, payloadPath);
    const unpacked = unpackPlainArchive(payloadPath, targetDir, header);
    const paths = backupBundlePaths(unpacked.bundlePath);
    return {
      bundlePath: unpacked.bundlePath,
      manifest: unpacked.manifest,
      filesDir: paths.filesDir,
      manifestPath: paths.manifestPath,
    };
  } finally {
    try {
      rmSync(payloadPath, { force: true });
    } catch {
      /* ignore cleanup */
    }
  }
}

/** Mirror one verified local bundle to the encrypted second target. Never throws to callers. */
export async function mirrorBackupBundle(
  bundlePath: string,
  options: ExternalArchiveOptions & { assumeVerified?: boolean; keep?: number; statusFile?: string } = {},
): Promise<ExternalMirrorResult> {
  const directory = targetDirectory(options);
  const base: ExternalMirrorResult = {
    configured: Boolean(directory),
    ok: false,
    skipped: false,
    archive: null,
    pruned: 0,
    error: null,
    checked_at: Date.now(),
  };
  if (!directory) {
    return { ...base, ok: true, skipped: true };
  }
  const file = statusFile(options);
  try {
    const explicitPassphrase = options.passphrase !== undefined;
    if (explicitPassphrase) {
      if (!String(options.passphrase ?? "").trim()) {
        throw new Error("Verschlüsselte externe Sicherung nicht möglich: Für die externe Sicherung fehlt die Backup-Passphrase.");
      }
    } else {
      const passphraseStatus = backupPassphraseStatus();
      if (!passphraseStatus.ok) {
        throw new Error(`Verschlüsselte externe Sicherung nicht möglich: ${passphraseStatus.message}`);
      }
    }
    const passphrase = String(explicitPassphrase ? options.passphrase : config.backupPassphrase ?? "").trim();
    if (!passphrase) throw new Error("Für die externe Sicherung fehlt die Backup-Passphrase.");
    if (!options.assumeVerified) {
      const verification = await verifyBackupBundle(bundlePath);
      if (!verification.ok) {
        throw new Error(`Lokale Sicherung ist nicht verifizierbar: ${verification.error || "Prüfung fehlgeschlagen."}`);
      }
    }
    const archive = await createExternalBackupArchive(bundlePath, { externalDir: directory, passphrase });
    const pruned = pruneExternalArchives(options.keep ?? config.backupKeep, directory);
    const result: ExternalMirrorResult = { ...base, ok: true, archive, pruned, checked_at: Date.now() };
    updateStoredStatus(file, { last_mirror: result });
    log("info", "external backup archive created", {
      archive: archive.name,
      size: archive.size,
      pruned,
    });
    return result;
  } catch (error) {
    const result: ExternalMirrorResult = { ...base, ok: false, error: errorText(error), checked_at: Date.now() };
    updateStoredStatus(file, { last_mirror: result });
    log("error", "external backup archive failed", { error: result.error });
    return result;
  }
}

/** Decrypt the newest external archive into a temp dir and verify the complete restored bundle. */
export async function runExternalRestoreDrill(
  options: { archivePath?: string; externalDir?: string; passphrase?: string; statusFile?: string } = {},
): Promise<ExternalDrillResult> {
  const directory = targetDirectory(options);
  const base: ExternalDrillResult = {
    configured: Boolean(directory),
    ok: false,
    skipped: false,
    archive: null,
    backup: null,
    checked_at: Date.now(),
    duration_ms: 0,
    file_count: 0,
    database_size: null,
    key_included: false,
    vault_entries: null,
    restore_ok: null,
    restore: null,
    checks: null,
    error: null,
  };
  if (!directory) {
    return {
      ...base,
      skipped: true,
      error: "Kein zweites Sicherungsziel konfiguriert (TEC_BACKUP_EXTERNAL_DIR).",
    };
  }
  const startedAt = Date.now();
  lastDrillAttemptAt = startedAt;
  const archive = options.archivePath
    ? { name: basename(options.archivePath), path: options.archivePath, size: 0, at: 0, sha256: "" }
    : latestExternalArchive(directory);
  let result: ExternalDrillResult = { ...base, archive: archive?.name ?? null };
  let tempDir = "";
  try {
    if (!archive || !existsSync(archive.path)) throw new Error("Keine verschlüsselte externe Sicherung vorhanden.");
    const passphrase = String(options.passphrase ?? config.backupPassphrase ?? "").trim();
    if (!passphrase) throw new Error("Für die Wiederherstellungsprüfung fehlt die Backup-Passphrase.");
    tempDir = mkdtempSync(join(tmpdir(), "tec-backup-drill-"));
    try {
      chmodSync(tempDir, 0o700);
    } catch {
      /* Windows ACLs */
    }
    const unpacked = await unpackExternalBackupArchive(archive.path, tempDir, { passphrase });
    const verification = await verifyBackupBundle(unpacked.bundlePath);
    if (!verification.ok) throw new Error(verification.error || "Wiederherstellungsprüfung fehlgeschlagen.");
    const manifest = verification.manifest || unpacked.manifest;
    const checks = verification.verification?.checks || null;
    if (!manifest.key) {
      throw new Error("Im externen Archiv fehlt der Schlüssel-Sidecar; eine vollständige Wiederherstellung ist nicht möglich.");
    }

    // Run the same isolated staging restore as `bun run restore`: write the
    // database, unpacked files and unwrapped vault key to a fresh directory,
    // apply pending migrations there and verify every vault/TOTP value. This
    // catches migration failures that a read-only bundle check cannot see.
    const stagingDir = join(tempDir, "restore-staging");
    mkdirSync(join(stagingDir, "uploads"), { recursive: true, mode: 0o700 });
    copyFileSync(unpacked.bundlePath, join(stagingDir, "tecstation.sqlite"));
    for (const file of manifest.files) {
      const safe = safeBundlePath(file.path);
      if (!safe) throw new Error(`Ungültiger Dateipfad im Manifest: ${file.path}`);
      const from = join(unpacked.filesDir, safe);
      if (!existsSync(from)) throw new Error(`Datei im Bundle fehlt: ${safe}`);
      const to = join(stagingDir, safe);
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
      copyFileSync(from, to);
    }
    const rawKey = readFileSync(backupKeyPath(unpacked.bundlePath), "utf8").trim();
    const key = isWrappedVaultKey(rawKey) ? unwrapVaultKey(rawKey, passphrase) : parseVaultKey(rawKey);
    writeFileSync(join(stagingDir, "vault.key"), `${key.toString("base64")}\n`, { mode: 0o600 });
    try {
      chmodSync(join(stagingDir, "vault.key"), 0o600);
    } catch {
      /* Windows ACLs */
    }
    const child = Bun.spawnSync({
      cmd: [process.execPath, "run", join(config.root, "tools", "restore-verify.ts")],
      cwd: config.root,
      env: {
        ...process.env,
        TEC_DATA_DIR: stagingDir,
        TEC_PLUGIN_DIR: join(stagingDir, "plugins"),
        TEC_VAULT_KEY: "",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = child.stdout.toString().trim();
    const stderr = child.stderr.toString().trim();
    let restoreResult: Record<string, any> = {};
    try {
      restoreResult = JSON.parse(stdout.split("\n").filter(Boolean).pop() || "{}");
    } catch {
      throw new Error(`Prüfprozess der Wiederherstellung lieferte kein gültiges Ergebnis.\n${stdout}\n${stderr}`.trim());
    }
    if (child.exitCode !== 0 || !restoreResult.ok) {
      const details = [
        restoreResult.error ||
          "Migrationen, Erweiterungs- oder Vault-Prüfung im Wiederherstellungs-Staging fehlgeschlagen.",
        restoreResult.plugin_error ? `Erweiterungen: ${restoreResult.plugin_error}` : "",
        restoreResult.failure_count ? `${restoreResult.failure_count} Vault-Werte nicht lesbar.` : "",
        restoreResult.plaintext_notes ? `${restoreResult.plaintext_notes} Notizen blieben unverschlüsselt.` : "",
        restoreResult.integrity === false ? "SQLite-Integritätsprüfung fehlgeschlagen." : "",
        stderr,
      ]
        .filter(Boolean)
        .join("\n");
      throw new Error(details);
    }

    result = {
      ...result,
      ok: true,
      backup: manifest.name,
      checked_at: Date.now(),
      duration_ms: Date.now() - startedAt,
      file_count: manifest.files.length,
      database_size: manifest.database.size,
      key_included: Boolean(manifest.key),
      vault_entries: checks?.vault_entries ?? restoreResult.entries ?? null,
      restore_ok: true,
      restore: restoreResult,
      checks: checks
        ? {
            ...checks,
            full_restore: true,
            migrations: true,
            plugins: restoreResult.plugins_ok === true,
            restore_integrity: restoreResult.integrity === true,
            restore_foreign_keys: Number(restoreResult.foreign_key_violations || 0) === 0,
          }
        : { full_restore: true, migrations: true, plugins: restoreResult.plugins_ok === true },
      error: null,
    };
    log("info", "external backup restore drill passed", {
      archive: archive.name,
      backup: manifest.name,
      files: manifest.files.length,
      duration_ms: result.duration_ms,
    });
  } catch (error) {
    result = {
      ...result,
      ok: false,
      checked_at: Date.now(),
      duration_ms: Date.now() - startedAt,
      error: errorText(error),
    };
    log("error", "external backup restore drill failed", { archive: result.archive, error: result.error });
  } finally {
    if (tempDir) {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        /* temp cleanup is best effort */
      }
    }
  }
  if (!result.checked_at) result.checked_at = Date.now();
  updateStoredStatus(statusFile(options), { last_drill: result });
  return result;
}

export function externalDrillDue(at = Date.now(), directory = targetDirectory(), statusPath = statusFile()): boolean {
  if (!directory) return false;
  const passphrase = backupPassphraseStatus();
  if (!passphrase.ok) return false;
  if (lastDrillAttemptAt && at - lastDrillAttemptAt < config.backupDrillHours * 3600000) return false;
  const latest = latestExternalArchive(directory);
  if (!latest) return false;
  const stored = readStoredStatus(statusPath);
  const drill = stored.last_drill;
  if (!drill || drill.archive !== latest.name || !drill.checked_at) return true;
  return at - Number(drill.checked_at) >= config.backupDrillHours * 3600000;
}

export function getExternalBackupStatus(
  options: { externalDir?: string; statusFile?: string } = {},
): ExternalBackupStatus {
  const directory = targetDirectory(options);
  const passphrase = backupPassphraseStatus();
  const archives = listExternalArchives(directory);
  const stored = readStoredStatus(statusFile(options));
  const latest = archives[0] || null;
  let targetReady = false;
  if (directory) {
    try {
      targetReady = statSync(directory).isDirectory();
    } catch {
      targetReady = false;
    }
  }
  const drill = stored.last_drill || null;
  let drillDue = Boolean(directory && passphrase.ok && latest);
  if (drillDue && latest && drill && drill.archive === latest.name && drill.checked_at) {
    drillDue = Date.now() - Number(drill.checked_at) >= config.backupDrillHours * 3600000;
  }
  return {
    configured: Boolean(directory),
    target: directory || null,
    target_ready: targetReady,
    passphrase_ready: passphrase.ok,
    passphrase_message: passphrase.ok ? null : passphrase.message,
    encryption: "AES-256-GCM (scrypt)",
    drill_interval_hours: config.backupDrillHours,
    archive_count: archives.length,
    archives: archives.slice(0, 10).map(({ name, size, at }) => ({ name, size, at })),
    latest_archive: latest,
    last_mirror: stored.last_mirror || null,
    last_drill: drill,
    drill_due: drillDue,
    download_available: Boolean(latest),
  };
}

export function newestExternalArchive(directory = targetDirectory()): ExternalArchiveInfo | null {
  return latestExternalArchive(directory);
}
