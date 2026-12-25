/**
 * Signed release format, update status and app-swap helpers.
 *
 * The update pipeline never trusts a downloaded archive without:
 * - an Ed25519 signature over the canonical manifest payload,
 * - a matching archive size and SHA-256 checksum,
 * - a strict allowlist of paths and a safe ustar/gzip extractor,
 * - a full backup and a rollback snapshot before any live file changes.
 *
 * This module is intentionally free of database imports so the supervisor,
 * the CLI tools and the system check can load it without opening SQLite.
 */

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";

export const UPDATE_ID = "tecstation";
export const UPDATE_FORMAT = 1;
export const UPDATE_MANIFEST_NAME = "tecstation-update.json";
export const UPDATE_ARCHIVE_MAX_BYTES = 64 * 1024 * 1024;
export const UPDATE_MANIFEST_MAX_BYTES = 64 * 1024;
export const UPDATE_EXTRACTED_MAX_BYTES = 128 * 1024 * 1024;
export const UPDATE_EXTRACTED_MAX_FILES = 5000;

/** Runtime paths replaced by a release. Everything else in the app folder stays untouched. */
export const UPDATE_MANAGED_PATHS = [
  "src",
  "tools",
  "tests",
  ".github",
  "package.json",
  "bun.lock",
  "README.md",
  "BETRIEB.md",
  "DATENBANK.md",
  "API.md",
  "INSTALLATION.md",
  "GO-LIVE-CHECKLISTE.md",
  "install.cmd",
  "install.sh",
] as const;

const RELEASE_TOP_LEVEL_DIRS = new Set(["src", "tools", "tests", ".github"]);
const RELEASE_TOP_LEVEL_FILES = new Set<string>(
  UPDATE_MANAGED_PATHS.filter((path) => !RELEASE_TOP_LEVEL_DIRS.has(path)),
);
const SKIPPED_RELEASE_FILES =
  /(^\.env($|\.)|\.(pem|key|p12|pfx|log|sqlite|sqlite-wal|sqlite-shm|sqlite3|sqlite-journal|passphrase)$|^\.DS_Store$|^Thumbs\.db$)/i;
const SKIPPED_RELEASE_DIRS = new Set(["node_modules", ".build", ".git", "data", ".tmp", ".ssh", "__pycache__"]);
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export type UpdateArchive = {
  name: string;
  size: number;
  sha256: string;
};

export type UpdatePayload = {
  format: typeof UPDATE_FORMAT;
  id: typeof UPDATE_ID;
  version: string;
  published_at: number;
  notes: string;
  archive: UpdateArchive;
};

export type UpdateManifest = {
  payload: UpdatePayload;
  signature: string;
};

export type UpdatePending = {
  from_version: string;
  to_version: string;
  backup_path: string;
  rollback_dir: string;
  started_at: number;
  phase: "swapping" | "swapped";
};

export type UpdateLastUpdate = {
  at: number;
  from_version: string;
  to_version: string;
  ok: boolean;
  rolled_back: boolean;
  error: string | null;
  backup_path: string | null;
  duration_ms?: number;
};

export type UpdateStatus = {
  checked_at?: number;
  latest_version?: string | null;
  update_available?: boolean;
  last_check_error?: string | null;
  pending?: UpdatePending | null;
  last_update?: UpdateLastUpdate | null;
  last_success_at?: number | null;
  last_failure_at?: number | null;
  /** Version that failed staging/health/rollback; automatic retries stop until a newer version or "update retry". */
  failed_version?: string | null;
};

export type UpdateSettings = {
  url: string;
  publicKey: string;
  auto: boolean;
  window: string;
  checkMinutes: number;
  initialDelaySeconds: number;
  healthTimeoutSeconds: number;
  rollbackKeep: number;
};

export type ReleaseFile = {
  path: string;
  data: Buffer;
  mode: number;
};

export type ReleaseInfo = {
  version: string;
  archivePath: string;
  manifestPath: string;
  archiveName: string;
  archiveSize: number;
  archiveSha256: string;
  publicKey: string;
  signature: string;
  publishedAt: number;
  payload: UpdatePayload;
};

export const updateDir = (dataDir: string) => join(dataDir, "updates");
export const updateStatusPath = (dataDir: string) => join(updateDir(dataDir), "status.json");
export const updateLockPath = (dataDir: string) => join(updateDir(dataDir), "update.lock");
export const updateLogPath = (dataDir: string) => join(dataDir, "logs", "update.log");

function message(error: unknown): string {
  return String((error as any)?.message || error).slice(0, 500);
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function envFlag(value: string | undefined): boolean {
  const raw = String(value || "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

/* ------------------------------------------------------------------ settings */

export function getUpdateSettings(env: NodeJS.ProcessEnv = process.env): UpdateSettings {
  return {
    url: String(env.TEC_UPDATE_URL || "").trim(),
    publicKey: String(env.TEC_UPDATE_PUBLIC_KEY || "").trim(),
    auto: envFlag(env.TEC_UPDATE_AUTO),
    window: String(env.TEC_UPDATE_WINDOW || "").trim() || "02:00-05:00",
    checkMinutes: clampInt(env.TEC_UPDATE_CHECK_MINUTES, 60, 1, 1440),
    initialDelaySeconds: clampInt(env.TEC_UPDATE_INITIAL_DELAY_SECONDS, 60, 0, 3600),
    healthTimeoutSeconds: clampInt(env.TEC_UPDATE_HEALTH_TIMEOUT_SECONDS, 90, 1, 600),
    rollbackKeep: clampInt(env.TEC_UPDATE_ROLLBACK_KEEP, 3, 1, 50),
  };
}

/** True when the server child was started by tools/service.ts. */
export function isServiceSupervised(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TEC_SERVICE_SUPERVISED === "1";
}

/** Automatic retries stop for a version that already failed until an operator runs retry or publishes a newer version. */
export function shouldAttemptUpdate(status: UpdateStatus, manifestVersion: string): boolean {
  if (status.pending) return false;
  if (status.failed_version && status.failed_version === manifestVersion) return false;
  return true;
}

export function parseUpdateWindow(value: string): { start: number; end: number } | null {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "always") return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(raw);
  if (!match) throw new Error('TEC_UPDATE_WINDOW muss "HH:MM-HH:MM" oder "always" sein.');
  const start = Number(match[1]) * 60 + Number(match[2]);
  const end = Number(match[3]) * 60 + Number(match[4]);
  if (start === end) throw new Error("TEC_UPDATE_WINDOW darf nicht mit gleicher Start- und Endzeit beginnen und enden.");
  return { start, end };
}

export function isWithinUpdateWindow(window: string, date: Date = new Date()): boolean {
  let parsed: { start: number; end: number } | null;
  try {
    parsed = parseUpdateWindow(window);
  } catch {
    return false;
  }
  if (!parsed) return true;
  const minutes = date.getHours() * 60 + date.getMinutes();
  return parsed.start < parsed.end
    ? minutes >= parsed.start && minutes < parsed.end
    : minutes >= parsed.start || minutes < parsed.end;
}

export function assertAllowedUpdateUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Ungültige Update-URL.");
  }
  if (url.username || url.password) throw new Error("Die Update-URL darf keine Zugangsdaten enthalten.");
  if (url.protocol === "https:") return url;
  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname.toLowerCase());
  if (url.protocol === "http:" && loopback) return url;
  throw new Error("Die Update-URL muss HTTPS verwenden (HTTP nur für localhost).");
}

/** Describe incomplete or invalid automatic-update settings without throwing. */
export function updateConfigurationIssues(env: NodeJS.ProcessEnv = process.env): string[] {
  const settings = getUpdateSettings(env);
  const issues: string[] = [];
  if (settings.url) {
    try {
      assertAllowedUpdateUrl(settings.url);
    } catch (error) {
      issues.push(`TEC_UPDATE_URL: ${message(error)}`);
    }
  }
  if (settings.publicKey) {
    try {
      parseUpdatePublicKey(settings.publicKey);
    } catch (error) {
      issues.push(`TEC_UPDATE_PUBLIC_KEY: ${message(error)}`);
    }
  }
  try {
    parseUpdateWindow(settings.window);
  } catch (error) {
    issues.push(message(error));
  }
  if (settings.auto && !settings.url) issues.push("TEC_UPDATE_AUTO ist gesetzt, aber TEC_UPDATE_URL fehlt.");
  if (settings.url && !settings.publicKey)
    issues.push("TEC_UPDATE_URL ist gesetzt, aber TEC_UPDATE_PUBLIC_KEY fehlt. Ohne Signaturprüfung werden keine Updates geladen.");
  if (settings.auto && !settings.publicKey && !issues.some((issue) => issue.includes("TEC_UPDATE_PUBLIC_KEY")))
    issues.push("TEC_UPDATE_AUTO ist gesetzt, aber TEC_UPDATE_PUBLIC_KEY fehlt.");
  return issues;
}

/* ------------------------------------------------------------------- status */

export function readUpdateStatus(dataDir: string): UpdateStatus {
  try {
    const path = updateStatusPath(dataDir);
    if (!existsSync(path)) return {};
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as UpdateStatus) : {};
  } catch {
    return {};
  }
}

export function writeUpdateStatus(dataDir: string, status: UpdateStatus): UpdateStatus {
  const directory = updateDir(dataDir);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = updateStatusPath(dataDir);
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(temporary, `${JSON.stringify(status, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(temporary, 0o600);
    } catch {
      /* Windows ACLs are inherited from the data directory */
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
      /* best effort cleanup */
    }
    throw error;
  }
  return status;
}

export function patchUpdateStatus(dataDir: string, patch: Partial<UpdateStatus>): UpdateStatus {
  const current = readUpdateStatus(dataDir);
  return writeUpdateStatus(dataDir, { ...current, ...patch });
}

/** Keep the newest rollback snapshots and never delete the pending transaction's snapshot. */
export function pruneRollbackSnapshots(dataDir: string, keep = 3): number {
  const directory = join(updateDir(dataDir), "rollback");
  if (!existsSync(directory)) return 0;
  const pendingDir = readUpdateStatus(dataDir).pending?.rollback_dir;
  const protectedPath = pendingDir ? resolve(pendingDir) : "";
  let entries: { path: string; mtimeMs: number }[];
  try {
    entries = readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const path = join(directory, entry.name);
        return { path, mtimeMs: statSync(path).mtimeMs };
      })
      .filter((entry) => resolve(entry.path) !== protectedPath)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const entry of entries.slice(Math.max(1, Math.trunc(keep)))) {
    try {
      rmSync(entry.path, { recursive: true, force: true });
      removed += 1;
    } catch {
      /* cleanup must never break an update or rollback */
    }
  }
  return removed;
}

export function logUpdate(
  dataDir: string,
  level: "info" | "warn" | "error",
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const line = `${JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields })}\n`;
  try {
    const directory = join(dataDir, "logs");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    appendFileSync(updateLogPath(dataDir), line, { encoding: "utf8", mode: 0o600 });
  } catch {
    /* logging must never break an update */
  }
}

export function acquireUpdateLock(dataDir: string): { path: string; release: () => void } {
  const directory = updateDir(dataDir);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = updateLockPath(dataDir);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      try {
        writeFileSync(fd, `${JSON.stringify({ pid: process.pid, started_at: Date.now() })}\n`);
      } finally {
        closeSync(fd);
      }
      return {
        path,
        release: () => {
          try {
            rmSync(path, { force: true });
          } catch {
            /* already removed */
          }
        },
      };
    } catch (error: any) {
      if (error?.code !== "EEXIST") throw new Error(`Update-Sperre konnte nicht angelegt werden: ${message(error)}`);
      let stale = false;
      try {
        const lock = JSON.parse(readFileSync(path, "utf8"));
        const age = Date.now() - Number(lock?.started_at || 0);
        stale = !lock?.pid || age > 2 * 3600000 || !processAlive(Number(lock.pid));
      } catch {
        stale = true;
      }
      if (!stale)
        throw new Error("Ein Update läuft bereits oder wurde nicht sauber beendet. Prüfe data/updates/update.lock.");
      rmSync(path, { force: true });
    }
  }
  throw new Error("Update-Sperre konnte nicht angelegt werden.");
}

function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: any) {
    return error?.code === "EPERM";
  }
}

/* --------------------------------------------------------------- versions */

export function isValidVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION_PATTERN.test(value);
}

export function compareVersions(left: string, right: string): number {
  if (!isValidVersion(left) || !isValidVersion(right))
    throw new Error(`Ungültige Versionsnummer (erwartet x.y.z): ${left} / ${right}`);
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

export function appVersion(appRoot: string): string {
  let pkg: any;
  try {
    pkg = JSON.parse(readFileSync(join(appRoot, "package.json"), "utf8"));
  } catch (error) {
    throw new Error(`package.json konnte nicht gelesen werden: ${message(error)}`);
  }
  if (!isValidVersion(pkg?.version)) throw new Error("package.json enthält keine gültige Version (x.y.z).");
  return pkg.version;
}

/* -------------------------------------------------------- manifest + crypto */

export function stableStringify(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Ungültiger Zahlenwert im Manifest.");
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
  }
  throw new Error("Nicht unterstützter Wert im Manifest.");
}

export function sha256Hex(data: Buffer | Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function normalizeBase64Key(value: string): string {
  const compact = String(value || "").trim().replace(/\s+/g, "");
  const raw = Buffer.from(compact, "base64");
  if (raw.length !== 32 || raw.toString("base64").replace(/=+$/, "") !== compact.replace(/=+$/, ""))
    throw new Error("Der öffentliche Update-Schlüssel muss ein Ed25519-Schlüssel als Base64 (32 Bytes) sein.");
  return raw.toString("base64");
}

export function parseUpdatePublicKey(value: string): KeyObject {
  const raw = Buffer.from(normalizeBase64Key(value), "base64");
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: "der",
    type: "spki",
  });
}

export function updateKeyFingerprint(publicKeyBase64: string): string {
  return sha256Hex(Buffer.from(normalizeBase64Key(publicKeyBase64), "base64")).slice(0, 16);
}

export function generateUpdateKeyPair(): { privateKeyPem: string; publicKey: string; fingerprint: string } {
  const pair = generateKeyPairSync("ed25519");
  const privateKeyPem = String(pair.privateKey.export({ type: "pkcs8", format: "pem" }));
  const spki = pair.publicKey.export({ type: "spki", format: "der" });
  const publicKey = Buffer.from(spki.subarray(spki.length - 32)).toString("base64");
  return { privateKeyPem, publicKey, fingerprint: updateKeyFingerprint(publicKey) };
}

function publicKeyForSigning(privateKeyPem: string): KeyObject {
  try {
    return createPrivateKey(privateKeyPem);
  } catch (error) {
    throw new Error(`Update-Signierschlüssel ist ungültig: ${message(error)}`);
  }
}

export function createSignedManifest(payload: UpdatePayload, privateKeyPem: string): UpdateManifest {
  const signature = cryptoSign(null, Buffer.from(stableStringify(payload), "utf8"), publicKeyForSigning(privateKeyPem)).toString("base64");
  return { payload, signature };
}

export function validateUpdatePayload(value: unknown): UpdatePayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Update-Manifest ist ungültig.");
  const payload = value as Record<string, any>;
  if (payload.format !== UPDATE_FORMAT) throw new Error(`Nicht unterstütztes Update-Format: ${String(payload.format)}.`);
  if (payload.id !== UPDATE_ID) throw new Error("Update-Manifest gehört nicht zu TEC Station.");
  if (!isValidVersion(payload.version)) throw new Error("Update-Manifest enthält keine gültige Version (x.y.z).");
  if (!Number.isSafeInteger(payload.published_at) || payload.published_at <= 0)
    throw new Error("Update-Manifest enthält kein gültiges Veröffentlichungsdatum.");
  if (payload.notes !== undefined && (typeof payload.notes !== "string" || payload.notes.length > 10_000))
    throw new Error("Update-Hinweise im Manifest sind ungültig oder zu lang.");
  const archive = payload.archive;
  if (!archive || typeof archive !== "object" || Array.isArray(archive)) throw new Error("Update-Archiv fehlt im Manifest.");
  const expectedName = `${UPDATE_ID}-${payload.version}.tar.gz`;
  if (archive.name !== expectedName)
    throw new Error(`Unerwarteter Archivname im Manifest: ${String(archive.name)} (erwartet ${expectedName}).`);
  if (!Number.isSafeInteger(archive.size) || archive.size <= 0 || archive.size > UPDATE_ARCHIVE_MAX_BYTES)
    throw new Error("Update-Archiv hat eine ungültige Größe.");
  if (typeof archive.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(archive.sha256))
    throw new Error("Update-Archiv hat keine gültige SHA-256-Prüfsumme.");
  return {
    format: UPDATE_FORMAT,
    id: UPDATE_ID,
    version: payload.version,
    published_at: payload.published_at,
    notes: typeof payload.notes === "string" ? payload.notes : "",
    archive: { name: archive.name, size: archive.size, sha256: archive.sha256 },
  };
}

export function verifySignedManifest(value: unknown, publicKeyBase64: string): UpdatePayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Update-Manifest ist ungültig.");
  const manifest = value as Record<string, any>;
  if (typeof manifest.signature !== "string" || manifest.signature.length < 60)
    throw new Error("Update-Manifest enthält keine gültige Signatur.");
  const payload = validateUpdatePayload(manifest.payload);
  let signature: Buffer;
  try {
    signature = Buffer.from(manifest.signature, "base64");
  } catch {
    throw new Error("Update-Signatur ist ungültig.");
  }
  let verified = false;
  try {
    verified = cryptoVerify(
      null,
      Buffer.from(stableStringify(manifest.payload as UpdatePayload), "utf8"),
      parseUpdatePublicKey(publicKeyBase64),
      signature,
    );
  } catch (error) {
    throw new Error(`Update-Signatur konnte nicht geprüft werden: ${message(error)}`);
  }
  if (!verified) throw new Error("Update-Signatur ist ungültig. Das Manifest wurde nicht mit dem hinterlegten Schlüssel signiert.");
  return payload;
}

/* ---------------------------------------------------------------------- tar */

function allZero(buffer: Buffer): boolean {
  for (const byte of buffer) if (byte !== 0) return false;
  return true;
}

function writeOctal(header: Buffer, offset: number, length: number, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Ungültiger Wert für das Update-Archiv.");
  const digits = length - 1;
  const text = value.toString(8).padStart(digits, "0");
  if (text.length > digits) throw new Error("Wert ist für das Update-Archiv zu groß.");
  header.write(text, offset, digits, "ascii");
  header[offset + length - 1] = 0;
}

function readOctal(buffer: Buffer, offset: number, length: number): number {
  const raw = buffer
    .subarray(offset, offset + length)
    .toString("ascii")
    .replace(/\0.*$/s, "")
    .trim();
  if (!/^[0-7]+$/.test(raw)) throw new Error("Ungültiges Tar-Archiv (Zahlenfeld).");
  return Number.parseInt(raw, 8);
}

function truncateBytes(value: string, maxBytes: number): string {
  let result = "";
  for (const char of value) {
    if (Buffer.byteLength(result + char, "utf8") > maxBytes) break;
    result += char;
  }
  return result;
}

function tarHeader(name: string, size: number, mode: number, type: "0" | "L"): Buffer {
  const header = Buffer.alloc(512);
  header.write(truncateBytes(name, 100), 0, 100, "utf8");
  writeOctal(header, 100, 8, mode & 0o777);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  header.write("00000000000\0", 136, 12, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = type.charCodeAt(0);
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  writeOctal(header, 148, 7, checksum);
  header[155] = 0x20;
  return header;
}

function padBlock(length: number): number {
  return (512 - (length % 512)) % 512;
}

export function isAllowedReleasePath(rawPath: string): boolean {
  if (typeof rawPath !== "string" || !rawPath || rawPath.includes("\0") || rawPath.includes("\\")) return false;
  if (rawPath.startsWith("/") || /^[a-zA-Z]:/.test(rawPath)) return false;
  const parts = rawPath.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false;
  if (RELEASE_TOP_LEVEL_DIRS.has(parts[0])) return parts.length >= 2;
  return parts.length === 1 && RELEASE_TOP_LEVEL_FILES.has(parts[0]);
}

export function createReleaseFiles(appRoot: string): ReleaseFile[] {
  const files: ReleaseFile[] = [];
  const walk = (relativePath: string) => {
    const absolute = join(appRoot, relativePath);
    let stat;
    try {
      stat = lstatSync(absolute);
    } catch {
      return;
    }
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      if (SKIPPED_RELEASE_DIRS.has(relativePath.split("/").pop() || "")) return;
      for (const entry of readdirSync(absolute).sort()) {
        if (SKIPPED_RELEASE_FILES.test(entry)) continue;
        if (SKIPPED_RELEASE_DIRS.has(entry)) continue;
        walk(`${relativePath}/${entry}`);
      }
      return;
    }
    if (!stat.isFile()) return;
    if (SKIPPED_RELEASE_FILES.test(relativePath.split("/").pop() || "")) return;
    if (!isAllowedReleasePath(relativePath)) return;
    files.push({
      path: relativePath,
      data: readFileSync(absolute),
      mode: stat.mode & 0o111 ? 0o755 : 0o644,
    });
  };
  for (const managed of UPDATE_MANAGED_PATHS) walk(managed);
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function createReleaseTarGz(files: ReleaseFile[]): Buffer {
  const chunks: Buffer[] = [];
  for (const file of files) {
    if (!isAllowedReleasePath(file.path)) throw new Error(`Datei ist nicht für ein Release erlaubt: ${file.path}`);
    const nameBuffer = Buffer.from(file.path, "utf8");
    const headerName = nameBuffer.length > 100 ? "././@LongLink" : file.path;
    if (nameBuffer.length > 100) {
      const longName = Buffer.concat([nameBuffer, Buffer.from([0])]);
      chunks.push(tarHeader(headerName, longName.length, 0o644, "L"));
      chunks.push(longName, Buffer.alloc(padBlock(longName.length)));
    }
    chunks.push(tarHeader(file.path, file.data.length, file.mode, "0"));
    chunks.push(file.data, Buffer.alloc(padBlock(file.data.length)));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks), { level: 9 });
}

function extractTar(tar: Buffer, targetDir: string): { files: number; bytes: number; paths: string[] } {
  const root = resolve(targetDir);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  let offset = 0;
  let count = 0;
  let totalBytes = 0;
  let pendingLongName: string | null = null;
  const seen = new Set<string>();
  const paths: string[] = [];
  let ended = false;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (allZero(header)) {
      ended = true;
      break;
    }
    const storedChecksum = readOctal(header, 148, 8);
    let checksum = 0;
    for (let index = 0; index < 512; index++) {
      checksum += index >= 148 && index < 156 ? 0x20 : header[index];
    }
    if (storedChecksum !== checksum) throw new Error("Update-Archiv hat eine ungültige Tar-Prüfsumme.");

    const type = String.fromCharCode(header[156] || 0x30);
    const mode = readOctal(header, 100, 8);
    const size = readOctal(header, 124, 12);
    const padded = padBlock(size);
    if (size > UPDATE_EXTRACTED_MAX_BYTES || offset + size + padded > tar.length)
      throw new Error("Update-Archiv ist beschädigt oder zu groß.");
    const data = tar.subarray(offset, offset + size);
    offset += size + padded;

    if (type === "L") {
      if (pendingLongName || size <= 0 || size > 4096) throw new Error("Ungültiger langer Dateiname im Update-Archiv.");
      pendingLongName = data.toString("utf8").replace(/\0+$/, "");
      continue;
    }
    if (type === "5") {
      if (size !== 0) throw new Error("Ungültiger Verzeichniseintrag im Update-Archiv.");
      pendingLongName = null;
      continue;
    }
    if (type !== "0" && type !== "\0") throw new Error(`Nicht unterstützter Eintrag im Update-Archiv (Typ ${type}).`);
    const rawName = header
      .subarray(0, 100)
      .toString("utf8")
      .replace(/\0.*$/s, "");
    const name = pendingLongName || rawName;
    pendingLongName = null;
    if (!isAllowedReleasePath(name)) throw new Error(`Datei im Update-Archiv ist nicht erlaubt: ${name}`);
    const key = process.platform === "win32" ? name.toLowerCase() : name;
    if (seen.has(key)) throw new Error(`Doppelter Eintrag im Update-Archiv: ${name}`);
    seen.add(key);
    count += 1;
    if (count > UPDATE_EXTRACTED_MAX_FILES) throw new Error("Update-Archiv enthält zu viele Dateien.");
    totalBytes += size;
    if (totalBytes > UPDATE_EXTRACTED_MAX_BYTES) throw new Error("Update-Archiv ist entpackt zu groß.");
    const destination = resolve(root, name);
    if (destination !== root && !destination.startsWith(root + sep))
      throw new Error(`Datei im Update-Archiv verlässt das Zielverzeichnis: ${name}`);
    mkdirSync(dirname(destination), { recursive: true, mode: 0o755 });
    writeFileSync(destination, data, { mode: mode & 0o111 ? 0o755 : 0o644 });
    paths.push(name);
  }
  if (!ended) throw new Error("Update-Archiv ist unvollständig (Tar-Endblöcke fehlen).");
  return { files: count, bytes: totalBytes, paths: paths.sort() };
}

export function extractReleaseArchive(archiveGz: Buffer, targetDir: string): { files: number; bytes: number; paths: string[] } {
  let tar: Buffer;
  try {
    tar = gunzipSync(archiveGz, { maxOutputLength: UPDATE_EXTRACTED_MAX_BYTES + 16 * 1024 * 1024 });
  } catch (error) {
    throw new Error(`Update-Archiv konnte nicht entpackt werden: ${message(error)}`);
  }
  return extractTar(tar, targetDir);
}

/**
 * Extract a GitHub source archive (archive/refs/heads/<ref>.tar.gz) safely.
 * GitHub wraps all files in one top-level folder (for example tecstation-main/).
 * Only paths that belong to the managed app paths are written. Repository
 * files outside the app (for example .gitignore) and sensitive or local
 * paths (data/, node_modules/, keys) are skipped.
 */
export function extractGitHubSourceArchive(
  archiveGz: Buffer,
  targetDir: string,
): { files: number; bytes: number; paths: string[]; prefix: string } {
  let tar: Buffer;
  try {
    tar = gunzipSync(archiveGz, { maxOutputLength: UPDATE_EXTRACTED_MAX_BYTES + 16 * 1024 * 1024 });
  } catch (error) {
    throw new Error(`GitHub-Archiv konnte nicht entpackt werden: ${message(error)}`);
  }
  const root = resolve(targetDir);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  let offset = 0;
  let count = 0;
  let totalBytes = 0;
  let pendingLongName: string | null = null;
  let prefix: string | null = null;
  const seen = new Set<string>();
  const paths: string[] = [];
  let ended = false;

  const inspectName = (rawName: string): string[] => {
    if (!rawName || rawName.includes("\0") || rawName.includes("\\")) {
      throw new Error("Ungültiger Dateiname im GitHub-Archiv.");
    }
    if (rawName.startsWith("/") || /^[a-zA-Z]:/.test(rawName)) {
      throw new Error("GitHub-Archiv enthält einen absoluten Pfad.");
    }
    const parts = rawName.split("/");
    if (parts.some((part) => part === "." || part === "..")) {
      throw new Error("GitHub-Archiv enthält einen unsicheren Pfad.");
    }
    return parts;
  };

  const acceptPrefix = (parts: string[]): string => {
    const top = parts[0];
    if (!/^[A-Za-z0-9._-]+$/.test(top)) throw new Error("Ungültiger Wurzelordner im GitHub-Archiv.");
    if (!prefix) prefix = top;
    else if (prefix !== top) throw new Error("GitHub-Archiv enthält mehrere Wurzelordner.");
    return top;
  };

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (allZero(header)) {
      ended = true;
      break;
    }
    const storedChecksum = readOctal(header, 148, 8);
    let checksum = 0;
    for (let index = 0; index < 512; index++) {
      checksum += index >= 148 && index < 156 ? 0x20 : header[index];
    }
    if (storedChecksum !== checksum) throw new Error("GitHub-Archiv hat eine ungültige Tar-Prüfsumme.");

    const type = String.fromCharCode(header[156] || 0x30);
    const mode = readOctal(header, 100, 8);
    const size = readOctal(header, 124, 12);
    const padded = padBlock(size);
    if (size > UPDATE_EXTRACTED_MAX_BYTES || offset + size + padded > tar.length)
      throw new Error("GitHub-Archiv ist beschädigt oder zu groß.");
    const data = tar.subarray(offset, offset + size);
    offset += size + padded;

    if (type === "L") {
      if (pendingLongName || size <= 0 || size > 4096) throw new Error("Ungültiger langer Dateiname im GitHub-Archiv.");
      pendingLongName = data.toString("utf8").replace(/\0+$/, "");
      continue;
    }
    if (type === "g" || type === "x") {
      // PAX headers as written by git archive; file names stay in the ustar headers.
      if (size > 65536) throw new Error("Ungültiger PAX-Kopf im GitHub-Archiv.");
      continue;
    }
    const rawName = header
      .subarray(0, 100)
      .toString("utf8")
      .replace(/\0.*$/s, "");
    const ustarPrefix = header
      .subarray(345, 500)
      .toString("utf8")
      .replace(/\0.*$/s, "");
    const headerName = ustarPrefix ? `${ustarPrefix}/${rawName}` : rawName;
    const name = pendingLongName || headerName;
    pendingLongName = null;

    if (type === "5") {
      if (size !== 0) throw new Error("Ungültiger Verzeichniseintrag im GitHub-Archiv.");
      const trimmed = name.endsWith("/") ? name.slice(0, -1) : name;
      const parts = inspectName(trimmed);
      if (parts.some((part) => part === "")) throw new Error("Ungültiger Verzeichniseintrag im GitHub-Archiv.");
      acceptPrefix(parts);
      continue;
    }
    if (type !== "0" && type !== "\0") throw new Error(`Nicht unterstützter Eintrag im GitHub-Archiv (Typ ${type}).`);
    const parts = inspectName(name);
    if (parts.some((part) => part === "") || parts.length < 2) {
      throw new Error("Ungültiger Dateiname im GitHub-Archiv.");
    }
    acceptPrefix(parts);
    const relativeParts = parts.slice(1);
    const relative = relativeParts.join("/");
    if (relativeParts.some((part) => SKIPPED_RELEASE_DIRS.has(part))) continue;
    if (SKIPPED_RELEASE_FILES.test(relativeParts[relativeParts.length - 1] || "")) continue;
    if (!isAllowedReleasePath(relative)) continue;
    const key = process.platform === "win32" ? relative.toLowerCase() : relative;
    if (seen.has(key)) throw new Error(`Doppelter Eintrag im GitHub-Archiv: ${relative}`);
    seen.add(key);
    count += 1;
    if (count > UPDATE_EXTRACTED_MAX_FILES) throw new Error("GitHub-Archiv enthält zu viele Dateien.");
    totalBytes += size;
    if (totalBytes > UPDATE_EXTRACTED_MAX_BYTES) throw new Error("GitHub-Archiv ist entpackt zu groß.");
    const destination = resolve(root, relative);
    if (destination !== root && !destination.startsWith(root + sep)) {
      throw new Error(`Datei im GitHub-Archiv verlässt das Zielverzeichnis: ${relative}`);
    }
    mkdirSync(dirname(destination), { recursive: true, mode: 0o755 });
    writeFileSync(destination, data, { mode: mode & 0o111 ? 0o755 : 0o644 });
    paths.push(relative);
  }
  if (!ended) throw new Error("GitHub-Archiv ist unvollständig (Tar-Endblöcke fehlen).");
  if (!prefix) throw new Error("GitHub-Archiv enthält keine passenden Dateien.");
  return { files: count, bytes: totalBytes, paths: paths.sort(), prefix };
}

/* ------------------------------------------------------------------ release */

export function createSignedRelease(options: {
  appRoot: string;
  outDir: string;
  privateKeyPem: string;
  notes?: string;
  publishedAt?: number;
}): ReleaseInfo {
  const pkgPath = join(options.appRoot, "package.json");
  let pkg: any;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  } catch (error) {
    throw new Error(`package.json konnte nicht gelesen werden: ${message(error)}`);
  }
  if (pkg?.name !== UPDATE_ID) throw new Error("Dieser Ordner ist keine TEC-Station-Installation.");
  if (!isValidVersion(pkg?.version)) throw new Error("Die Version in package.json muss das Format x.y.z haben.");
  const notes = String(options.notes || "");
  if (notes.length > 10_000) throw new Error("Release-Hinweise sind zu lang (maximal 10.000 Zeichen).");
  const files = createReleaseFiles(options.appRoot);
  const filePaths = new Set(files.map((file) => file.path));
  for (const required of ["package.json", "bun.lock", "src/server/index.ts", "tools/update.ts", "src/server/update-format.ts"]) {
    if (!filePaths.has(required)) throw new Error(`Pflichtdatei fehlt für ein Release: ${required}`);
  }
  if (!files.some((file) => file.path.startsWith("tools/"))) throw new Error("tools/ ist leer.");
  const archive = createReleaseTarGz(files);
  if (archive.length > UPDATE_ARCHIVE_MAX_BYTES) throw new Error("Update-Archiv überschreitet die maximale Größe.");
  const archiveName = `${UPDATE_ID}-${pkg.version}.tar.gz`;
  const payload: UpdatePayload = {
    format: UPDATE_FORMAT,
    id: UPDATE_ID,
    version: pkg.version,
    published_at: options.publishedAt || Date.now(),
    notes,
    archive: { name: archiveName, size: archive.length, sha256: sha256Hex(archive) },
  };
  const manifest = createSignedManifest(payload, options.privateKeyPem);
  mkdirSync(options.outDir, { recursive: true, mode: 0o755 });
  const archivePath = join(options.outDir, archiveName);
  const manifestPath = join(options.outDir, UPDATE_MANIFEST_NAME);
  const writeAtomic = (path: string, data: Buffer | string, mode?: number) => {
    const temporary = `${path}.tmp-${process.pid}`;
    try {
      writeFileSync(temporary, data, mode === undefined ? undefined : { mode });
      try {
        renameSync(temporary, path);
      } catch {
        rmSync(path, { force: true });
        renameSync(temporary, path);
      }
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  };
  writeAtomic(archivePath, archive, 0o644);
  writeAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 0o644);
  const publicKey = (() => {
    const key = createPrivateKey(options.privateKeyPem);
    const publicDer = createPublicKey(key).export({ type: "spki", format: "der" });
    return Buffer.from(publicDer.subarray(publicDer.length - 32)).toString("base64");
  })();
  return {
    version: payload.version,
    archivePath,
    manifestPath,
    archiveName,
    archiveSize: archive.length,
    archiveSha256: payload.archive.sha256,
    publicKey,
    signature: manifest.signature,
    publishedAt: payload.published_at,
    payload,
  };
}

/* ---------------------------------------------------------------- downloads */

export async function fetchUpdateBytes(
  url: string,
  maxBytes: number,
  timeoutMs = 15_000,
): Promise<{ data: Buffer; finalUrl: string }> {
  const allowed = assertAllowedUpdateUrl(url);
  let response: Response;
  try {
    response = await fetch(allowed, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw new Error(`Update-Download fehlgeschlagen: ${message(error)}`);
  }
  if (!response.ok) throw new Error(`Update-Download fehlgeschlagen: HTTP ${response.status}.`);
  if (response.url) assertAllowedUpdateUrl(response.url);
  if (!response.body) throw new Error("Update-Download lieferte keine Daten.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.length;
      if (total > maxBytes) throw new Error("Update-Download ist zu groß.");
      chunks.push(value);
    }
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
    throw error instanceof Error && error.message.includes("zu groß")
      ? error
      : new Error(`Update-Download abgebrochen: ${message(error)}`);
  }
  if (total > maxBytes) throw new Error("Update-Download ist zu groß.");
  return { data: Buffer.concat(chunks), finalUrl: response.url || allowed.toString() };
}

export async function fetchSignedManifest(
  manifestUrl: string,
  publicKey: string,
): Promise<{ payload: UpdatePayload; manifestUrl: string }> {
  // Resolve archive names against the original manifest URL, not the final
  // redirect target. GitHub's latest/download URL redirects the manifest to a
  // signed release-assets URL that only serves that one file; the archive is
  // resolved next to latest/download and redirected by GitHub on its own.
  const originalUrl = assertAllowedUpdateUrl(manifestUrl).toString();
  const { data } = await fetchUpdateBytes(originalUrl, UPDATE_MANIFEST_MAX_BYTES);
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.toString("utf8"));
  } catch {
    throw new Error("Update-Manifest ist kein gültiges JSON.");
  }
  return { payload: verifySignedManifest(parsed, publicKey), manifestUrl: originalUrl };
}

export async function fetchReleaseArchive(payload: UpdatePayload, manifestUrl: string): Promise<Buffer> {
  const archiveUrl = new URL(payload.archive.name, manifestUrl).toString();
  const { data } = await fetchUpdateBytes(archiveUrl, Math.min(payload.archive.size, UPDATE_ARCHIVE_MAX_BYTES), 120_000);
  if (data.length !== payload.archive.size) throw new Error("Update-Archiv hat eine unerwartete Größe.");
  if (sha256Hex(data) !== payload.archive.sha256) throw new Error("SHA-256-Prüfsumme des Update-Archivs stimmt nicht.");
  return data;
}

/* ------------------------------------------------------------- app swapping */

export function copyTree(source: string, target: string): number {
  const stat = lstatSync(source);
  if (stat.isSymbolicLink()) return 0;
  if (stat.isDirectory()) {
    mkdirSync(target, { recursive: true, mode: 0o700 });
    let copied = 0;
    for (const entry of readdirSync(source)) {
      copied += copyTree(join(source, entry), join(target, entry));
    }
    return copied;
  }
  if (!stat.isFile()) return 0;
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  copyFileSync(source, target);
  try {
    chmodSync(target, stat.mode & 0o111 ? 0o755 : 0o600);
  } catch {
    /* Windows ACLs are inherited */
  }
  return 1;
}

/** Save the current managed app files before replacing them. */
export function snapshotManagedApp(appRoot: string, rollbackDir: string): string[] {
  rmSync(rollbackDir, { recursive: true, force: true });
  mkdirSync(rollbackDir, { recursive: true, mode: 0o700 });
  const saved: string[] = [];
  for (const relativePath of UPDATE_MANAGED_PATHS) {
    const source = join(appRoot, relativePath);
    if (!existsSync(source)) continue;
    copyTree(source, join(rollbackDir, relativePath));
    saved.push(relativePath);
  }
  if (!saved.includes("package.json") || !saved.includes("src"))
    throw new Error("Rollback-Snapshot der Anwendung ist unvollständig.");
  return saved;
}

/** Restore the old managed app files from a snapshot taken by snapshotManagedApp(). */
export function restoreManagedApp(appRoot: string, rollbackDir: string): string[] {
  if (!existsSync(join(rollbackDir, "package.json")) || !existsSync(join(rollbackDir, "src")))
    throw new Error("Rollback-Snapshot fehlt oder ist unvollständig.");
  for (const relativePath of UPDATE_MANAGED_PATHS) {
    const target = join(appRoot, relativePath);
    rmSync(target, { recursive: true, force: true });
    const source = join(rollbackDir, relativePath);
    if (existsSync(source)) copyTree(source, target);
  }
  return [...UPDATE_MANAGED_PATHS];
}

/** Replace the managed app files with an extracted, verified release. */
export function replaceManagedApp(appRoot: string, stagingRoot: string): void {
  if (!existsSync(join(stagingRoot, "package.json")) || !existsSync(join(stagingRoot, "src")))
    throw new Error("Entpacktes Update ist unvollständig.");
  for (const relativePath of UPDATE_MANAGED_PATHS) {
    const target = join(appRoot, relativePath);
    rmSync(target, { recursive: true, force: true });
    const source = join(stagingRoot, relativePath);
    if (existsSync(source)) copyTree(source, target);
  }
}

export function packageInfo(appRoot: string): { name: string; version: string } {
  const pkg = JSON.parse(readFileSync(join(appRoot, "package.json"), "utf8"));
  return {
    name: String(pkg?.name || ""),
    version: String(pkg?.version || ""),
  };
}
