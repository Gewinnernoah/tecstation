/**
 * Guided, atomic restore from a TEC Station backup bundle.
 *
 * Usage:
 *   TEC_BACKUP_PASSPHRASE="..." bun run restore -- data/backups/backup-....sqlite
 *   TEC_BACKUP_PASSPHRASE="..." bun run restore -- /media/usb/backup-....sqlite.tecbackup
 *   bun run restore -- <backup> --yes
 *
 * The server must be stopped. The command verifies the manifest and every
 * checksum, creates a safety copy, applies the database/key/files in a staging
 * directory, runs migrations, extension and vault checks there, and only then
 * swaps the live data (including installed extension folders). A failed swap
 * is rolled back from the safety copy.
 */

import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { config, ensureDirs } from "../src/server/config";
import { isWrappedVaultKey, parseVaultKey, unwrapVaultKey } from "../src/server/secrets";
import { backupKeyPath, listBackupFiles } from "../src/server/backup-verification";
import { backupBundlePaths, safeBundlePath, verifyBackupBundle, type BackupManifest } from "../src/server/backup-format";
import { unpackExternalBackupArchive } from "../src/server/backup-external";
import {
  clearInstalledPluginFolders,
  copyInstalledPluginFolders,
  type BackupPluginInfo,
} from "../src/server/backup-plugins";
import { PLUGIN_ID_PATTERN, PLUGIN_RESERVED_IDS } from "../src/server/plugin-format";

const args = process.argv.slice(2);

function usage(): string {
  return `
TEC Station · geführter Restore

  bun run restore -- <backup.sqlite | backup.sqlite.tecbackup> [Optionen]

Optionen:
  --yes          Bestätigung überspringen (für Skripte)
  --help         Diese Hilfe anzeigen

Ohne Pfad wird die neueste lokale Sicherung verwendet. Eine verschlüsselte
externe Sicherung (.tecbackup) wird mit derselben Backup-Passphrase entschlüsselt.
Die Backup-Passphrase wird aus TEC_BACKUP_PASSPHRASE oder
TEC_BACKUP_PASSPHRASE_FILE gelesen. Der Server muss vorher gestoppt sein. Vor
dem Austausch wird automatisch eine Sicherheitskopie unter data/restore-safety-...
angelegt.
`.trim();
}

if (args.includes("--help") || args.includes("-h")) {
  console.log(usage());
  process.exit(0);
}

let sourceArg = "";
let assumeYes = false;
for (const arg of args) {
  if (arg === "--yes" || arg === "-y") {
    assumeYes = true;
  } else if (arg.startsWith("--")) {
    console.error(`Unbekannte Option: ${arg}\n\n${usage()}`);
    process.exit(1);
  } else if (!sourceArg) {
    sourceArg = arg;
  } else {
    console.error(`Unerwartetes Argument: ${arg}`);
    process.exit(1);
  }
}

function normalizeSource(value: string): string {
  const resolved = resolve(value);
  if (resolved.endsWith(".manifest.json"))
    return resolved.slice(0, -".manifest.json".length) + ".sqlite";
  if (resolved.endsWith(".files"))
    return resolved.slice(0, -".files".length) + ".sqlite";
  if (resolved.endsWith(".key"))
    return resolved.slice(0, -".key".length) + ".sqlite";
  return resolved;
}

function copyTree(source: string, target: string): number {
  if (!existsSync(source))
    return 0;
  let copied = 0;
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) {
      copied += copyTree(from, to);
    } else if (entry.isFile()) {
      copyFileSync(from, to);
      copied += 1;
    }
  }
  return copied;
}

function copyIfExists(source: string, target: string): boolean {
  if (!existsSync(source))
    return false;
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  return true;
}

function removeLiveData(): void {
  for (const path of [
    config.dbPath,
    `${config.dbPath}-wal`,
    `${config.dbPath}-shm`,
    join(config.dataDir, "vault.key"),
  ])
    rmSync(path, { force: true });
  rmSync(config.uploadDir, { recursive: true, force: true });
  rmSync(config.signatureDir, { recursive: true, force: true });
}

function ensurePluginsDir(): void {
  mkdirSync(config.pluginsDir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(config.pluginsDir, 0o700);
  } catch {
    /* Windows ACLs */
  }
}

function createSafetyCopy(stamp: string): { directory: string; files: number } {
  const directory = join(config.dataDir, `restore-safety-${stamp}`);
  mkdirSync(directory, { recursive: true });
  let files = 0;
  files += Number(copyIfExists(config.dbPath, join(directory, "tecstation.sqlite")));
  files += Number(copyIfExists(`${config.dbPath}-wal`, join(directory, "tecstation.sqlite-wal")));
  files += Number(copyIfExists(`${config.dbPath}-shm`, join(directory, "tecstation.sqlite-shm")));
  files += Number(copyIfExists(join(config.dataDir, "vault.key"), join(directory, "vault.key")));
  files += copyTree(join(config.dataDir, "vault.keys"), join(directory, "vault.keys"));
  files += copyTree(config.uploadDir, join(directory, "uploads"));
  files += copyTree(config.signatureDir, join(directory, "signatures"));
  files += copyInstalledPluginFolders(config.pluginsDir, join(directory, "plugins"));
  writeFileSync(
    join(directory, "safety.json"),
    `${JSON.stringify({ created_at: Date.now(), source: config.dataDir, files }, null, 2)}\n`,
    { mode: 0o600 }
  );
  return { directory, files };
}

function restoreSafetyCopy(directory: string): void {
  removeLiveData();
  copyIfExists(join(directory, "tecstation.sqlite"), config.dbPath);
  copyIfExists(join(directory, "tecstation.sqlite-wal"), `${config.dbPath}-wal`);
  copyIfExists(join(directory, "tecstation.sqlite-shm"), `${config.dbPath}-shm`);
  copyIfExists(join(directory, "vault.key"), join(config.dataDir, "vault.key"));
  copyTree(join(directory, "vault.keys"), join(config.dataDir, "vault.keys"));
  copyTree(join(directory, "uploads"), config.uploadDir);
  copyTree(join(directory, "signatures"), config.signatureDir);
  clearInstalledPluginFolders(config.pluginsDir);
  if (existsSync(join(directory, "plugins"))) copyInstalledPluginFolders(join(directory, "plugins"), config.pluginsDir);
  ensureDirs();
}

function moveIntoPlace(source: string, target: string): void {
  rmSync(target, { recursive: true, force: true });
  try {
    renameSync(source, target);
  } catch {
    if (!existsSync(source)) {
      mkdirSync(target, { recursive: true });
      return;
    }
    if (statSync(source).isDirectory())
      copyTree(source, target);
    else
      copyIfExists(source, target);
  }
}

type VerifyOutput = {
  ok?: boolean;
  error?: string;
  entries?: number;
  decrypted?: number;
  failures?: { id: string; field: string; error: string }[];
  failure_count?: number;
  plaintext_notes?: number;
  integrity?: boolean;
  plugins?: number;
  plugins_ok?: boolean;
  plugin_error?: string | null;
};

async function serverIsRunning(): Promise<boolean> {
  const host = config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
  const urlHost = host.includes(":") ? `[${host}]` : host;
  try {
    await fetch(`http://${urlHost}:${config.port}/api/health`, {
      signal: AbortSignal.timeout(700),
    });
    // Any HTTP response (even a degraded 503) proves the server is running.
    return true;
  } catch (error: any) {
    // A timeout means the server may still be busy; never assume it is stopped.
    return error?.name === "TimeoutError" || error?.name === "AbortError";
  }
}

let externalTempDir = "";

function cleanupExternalTemp(): void {
  if (!externalTempDir) return;
  try {
    rmSync(externalTempDir, { recursive: true, force: true });
  } catch {
    /* temp cleanup is best effort */
  }
  externalTempDir = "";
}

function fail(message: string): never {
  cleanupExternalTemp();
  console.error(`Restore abgebrochen: ${message}`);
  process.exit(1);
}

async function main() {
  if (process.env.TEC_VAULT_KEY?.trim())
    fail("TEC_VAULT_KEY ist gesetzt. Der Datei-Key aus dem Bundle würde ignoriert; bitte die Variable für den Restore entfernen.");

  const selected = sourceArg || listBackupFiles()[0]?.path || "";
  if (!selected)
    fail("Keine Sicherung vorhanden. Bitte einen Bundle-Pfad angeben.");
  let source = normalizeSource(selected);
  if (!existsSync(source))
    fail(`Sicherung nicht gefunden: ${source}`);

  if (await serverIsRunning())
    fail(`TEC Station antwortet auf Port ${config.port}. Bitte den Server zuerst stoppen.`);

  const passphrase = config.backupPassphrase;

  if (source.toLowerCase().endsWith(".tecbackup")) {
    if (!passphrase)
      fail("Die verschlüsselte externe Sicherung braucht die Backup-Passphrase (TEC_BACKUP_PASSPHRASE oder TEC_BACKUP_PASSPHRASE_FILE).");
    externalTempDir = mkdtempSync(join(tmpdir(), "tec-restore-external-"));
    try {
      chmodSync(externalTempDir, 0o700);
    } catch {
      /* Windows ACLs */
    }
    try {
      console.log(`Entschlüssele externe Sicherung: ${source}`);
      const unpacked = await unpackExternalBackupArchive(source, externalTempDir, { passphrase });
      source = unpacked.bundlePath;
      console.log(`  Entpackt: ${unpacked.manifest.name}`);
    } catch (error: any) {
      fail(`Externe Sicherung konnte nicht entschlüsselt werden: ${String(error?.message || error)}`);
    }
  }

  console.log(`Prüfe Bundle: ${source}`);
  const checked = await verifyBackupBundle(source);
  if (!checked.ok || !checked.manifest)
    fail(checked.error || "Bundle konnte nicht geprüft werden.");
  const manifest: BackupManifest = checked.manifest;
  if (!manifest.key)
    fail("Im Bundle ist kein Key-Sidecar enthalten. Ohne Key sind die Vault-Daten nicht lesbar.");
  if (!manifest.database?.sha256 || !manifest.key?.sha256)
    fail("Das Manifest enthält keine vollständigen Prüfsummen.");

  const allowedPrefixes = ["uploads/", "signatures/", "plugins/"];
  for (const file of manifest.files) {
    const safe = safeBundlePath(file.path);
    if (!safe || !allowedPrefixes.some((prefix) => safe.startsWith(prefix)))
      fail(`Ungültiger Dateipfad im Manifest: ${file.path}`);
  }
  const sourcePaths = backupBundlePaths(source);
  const restoredPlugins: BackupPluginInfo[] = checked.plugins || [];

  console.log(`  Datenbank: ${manifest.database.name} · ${manifest.database.size} Bytes`);
  console.log(`  Key:       ${manifest.key.name} · Prüfsumme OK`);
  console.log(`  Dateien:   ${manifest.files.length}`);
  console.log(
    `  Erweiterungen: ${restoredPlugins.length}${restoredPlugins.length ? ` (${restoredPlugins.map((plugin) => `${plugin.id} v${plugin.version}`).join(", ")})` : ""}`,
  );
  console.log(`  Vault:     ${checked.verification?.checks.vault_entries || 0} Einträge geprüft`);

  if (!assumeYes) {
    if (!process.stdin.isTTY)
      fail("Keine interaktive Bestätigung möglich. Mit --yes erneut starten.");
    const answer = prompt("Live-Daten jetzt durch dieses Bundle ersetzen? [y/N]");
    if (!/^y(es)?$/i.test(String(answer || "").trim()))
      fail("Vom Benutzer abgebrochen.");
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const safety = createSafetyCopy(stamp);
  console.log(`Sicherheitskopie: ${safety.directory} (${safety.files} Dateien)`);

  const staging = join(config.dataDir, `.restore-staging-${stamp}`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, "uploads"), { recursive: true });

  try {
    copyFileSync(source, join(staging, "tecstation.sqlite"));
    const rawKey = readFileSync(backupKeyPath(source), "utf8");
    if (isWrappedVaultKey(rawKey) && !passphrase)
      throw new Error("Der Key im Bundle ist passphrasegeschützt, aber TEC_BACKUP_PASSPHRASE fehlt.");
    const key = isWrappedVaultKey(rawKey) ? unwrapVaultKey(rawKey, passphrase) : parseVaultKey(rawKey);
    writeFileSync(join(staging, "vault.key"), `${key.toString("base64")}\n`, { mode: 0o600 });
    chmodSync(join(staging, "vault.key"), 0o600);

    for (const file of manifest.files) {
      const safe = safeBundlePath(file.path);
      if (!safe)
        throw new Error(`Ungültiger Dateipfad: ${file.path}`);
      const from = join(sourcePaths.filesDir, safe);
      if (!existsSync(from))
        throw new Error(`Datei im Bundle fehlt: ${safe}`);
      copyIfExists(from, join(staging, safe));
    }

    console.log("Führe Migrationen, Erweiterungs- und Vault-Prüfung im Staging aus …");
    const child = Bun.spawnSync({
      cmd: [process.execPath, "run", join(config.root, "tools", "restore-verify.ts")],
      cwd: config.root,
      env: { ...process.env, TEC_DATA_DIR: staging, TEC_PLUGIN_DIR: join(staging, "plugins"), TEC_VAULT_KEY: "" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = child.stdout.toString().trim();
    const stderr = child.stderr.toString().trim();
    let result: VerifyOutput = {};
    try {
      result = JSON.parse(stdout.split("\n").filter(Boolean).pop() || "{}");
    } catch {
      throw new Error(`Prüfprozess lieferte kein gültiges Ergebnis.\n${stdout}\n${stderr}`);
    }
    if (child.exitCode !== 0 || !result.ok) {
      throw new Error(
        [
          result.error || "Migrationen, Erweiterungs- oder Vault-Prüfung fehlgeschlagen.",
          result.plugin_error ? `Erweiterungen: ${result.plugin_error}` : "",
          result.failure_count ? `${result.failure_count} Vault-Werte nicht lesbar.` : "",
          result.plaintext_notes ? `${result.plaintext_notes} Notizen blieben unverschlüsselt.` : "",
          result.integrity === false ? "SQLite-Integritätsprüfung fehlgeschlagen." : "",
          stderr,
        ]
          .filter(Boolean)
          .join("\n")
      );
    }
    if (existsSync(join(staging, "tecstation.sqlite-wal")))
      rmSync(join(staging, "tecstation.sqlite-wal"), { force: true });
    if (existsSync(join(staging, "tecstation.sqlite-shm")))
      rmSync(join(staging, "tecstation.sqlite-shm"), { force: true });
    console.log(
      `Staging OK: ${result.entries || 0} Vault-Einträge, ${result.decrypted || 0} Werte entschlüsselt, ${result.plugins || 0} Erweiterungen geprüft.`,
    );
  } catch (error: any) {
    rmSync(staging, { recursive: true, force: true });
    fail(`${String(error?.message || error)}\nDie Live-Daten sind unverändert.`);
  }

  try {
    removeLiveData();
    moveIntoPlace(join(staging, "tecstation.sqlite"), config.dbPath);
    moveIntoPlace(join(staging, "vault.key"), join(config.dataDir, "vault.key"));
    moveIntoPlace(join(staging, "uploads"), config.uploadDir);
    if (existsSync(join(staging, "signatures"))) moveIntoPlace(join(staging, "signatures"), config.signatureDir);
    ensureDirs();
    ensurePluginsDir();
    clearInstalledPluginFolders(config.pluginsDir);
    const stagedPlugins = join(staging, "plugins");
    if (existsSync(stagedPlugins)) {
      for (const entry of readdirSync(stagedPlugins, { withFileTypes: true })) {
        if (!entry.isDirectory() || !PLUGIN_ID_PATTERN.test(entry.name) || PLUGIN_RESERVED_IDS.has(entry.name)) {
          throw new Error(`Ungültiger Erweiterungsordner im Staging: ${entry.name}`);
        }
        moveIntoPlace(join(stagedPlugins, entry.name), join(config.pluginsDir, entry.name));
      }
    }
  } catch (error: any) {
    console.error(`Austausch fehlgeschlagen: ${String(error?.message || error)}`);
    try {
      restoreSafetyCopy(safety.directory);
      console.error(`Rollback abgeschlossen. Sicherheitskopie bleibt: ${safety.directory}`);
    } catch (rollbackError: any) {
      console.error(`ROLLBACK FEHLGESCHLAGEN: ${String(rollbackError?.message || rollbackError)}`);
      console.error(`Bitte Daten manuell aus ${safety.directory} wiederherstellen.`);
    }
    cleanupExternalTemp();
    process.exit(1);
  }

  rmSync(staging, { recursive: true, force: true });
  cleanupExternalTemp();
  console.log(
    `Restore abgeschlossen. Datenbank, Key, Dateien${restoredPlugins.length ? " und Erweiterungen" : ""} wurden gemeinsam ersetzt.`,
  );
  console.log(`Sicherheitskopie des vorherigen Stands: ${safety.directory}`);
  console.log("Server jetzt starten und die Vault-Einträge stichprobenartig prüfen.");
}

await main();
