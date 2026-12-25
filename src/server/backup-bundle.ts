import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backupPassphraseStatus, config } from "./config";
import { db } from "./db";
import { log } from "./logger";
import { copyVaultKeyTo } from "./secrets";
import { backupKeyPath, listBackupFiles, recordBackupVerification, verifyBackupFiles } from "./backup-verification";
import { backupBundlePaths, hashFile, manifestFiles, verifyBackupBundle, type BackupManifest } from "./backup-format";
import { mirrorBackupBundle, type ExternalMirrorResult } from "./backup-external";
import { snapshotInstalledPlugins, type BackupPluginInfo } from "./backup-plugins";

export type BackupBundleResult = {
  name: string;
  path: string;
  keyIncluded: boolean;
  manifestPath: string;
  filesDir: string;
  fileCount: number;
  plugins: BackupPluginInfo[];
  verification: ReturnType<typeof verifyBackupFiles>;
  external: ExternalMirrorResult;
};

function syncPath(path: string) {
  try {
    const fd = openSync(path, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    /* fsync is best effort; the file was already written and closed */
  }
}

function copyTree(source: string, target: string): number {
  if (!existsSync(source))
    return 0;
  let copied = 0;
  mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const sourcePath = join(source, entry.name);
    const targetPath = join(target, entry.name);
    if (entry.isDirectory()) {
      copied += copyTree(sourcePath, targetPath);
    } else if (entry.isFile()) {
      copyFileSync(sourcePath, targetPath);
      try {
        chmodSync(targetPath, 0o600);
      } catch {
        /* Windows uses the ACL of the backup directory */
      }
      copied += 1;
    }
    // Symlinks are intentionally not followed into a backup bundle.
  }
  return copied;
}

function writeManifest(path: string, manifest: BackupManifest) {
  const temporary = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    syncPath(temporary);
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
}

/** Create a database backup plus its encrypted key and file tree. */
export async function createBackupBundle(): Promise<BackupBundleResult> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  let name = `backup-${stamp}.sqlite`;
  for (let suffix = 2; existsSync(join(config.backupDir, name)); suffix++)
    name = `backup-${stamp}-${suffix}.sqlite`;
  const backupPath = join(config.backupDir, name).replace(/\\/g, "/");
  const paths = backupBundlePaths(backupPath);
  const keyPath = backupKeyPath(backupPath);

  mkdirSync(config.backupDir, { recursive: true, mode: 0o700 });
  // VACUUM INTO writes a complete snapshot. Write it to a hidden temporary
  // file first, flush it, and rename it into place so a crash never leaves a
  // half-written file that looks like a valid backup.
  const temporaryDb = join(config.backupDir, `.${name}.partial-${process.pid}`);
  const temporarySql = temporaryDb.replace(/\\/g, "/").replace(/'/g, "''");
  rmSync(temporaryDb, { force: true });

  let pluginSnapshot: { plugins: BackupPluginInfo[]; skipped: string[] } = { plugins: [], skipped: [] };
  try {
    // Hold the plugin runtime lock across the database snapshot and the plugin
    // copy so an update/removal cannot mix an older database with newer code.
    const runtime = await import("./plugins");
    await runtime.withPluginBackupLock(async () => {
      db.exec(`VACUUM INTO '${temporarySql}'`);
      try {
        chmodSync(temporaryDb, 0o600);
      } catch {
        /* Windows uses the ACL of the backup directory */
      }
      syncPath(temporaryDb);
      renameSync(temporaryDb, backupPath);

      // Signatures are no longer stored. New backups copy uploads and installed
      // extension code; restore still accepts legacy bundles without plugins or
      // with signatures/ from older versions.
      rmSync(paths.filesDir, { recursive: true, force: true });
      copyTree(config.uploadDir, join(paths.filesDir, "uploads"));
      pluginSnapshot = snapshotInstalledPlugins(config.pluginsDir, join(paths.filesDir, "plugins"));
    });
  } catch (error) {
    rmSync(temporaryDb, { force: true });
    rmSync(paths.filesDir, { recursive: true, force: true });
    rmSync(backupPath, { force: true });
    rmSync(keyPath, { force: true });
    rmSync(paths.manifestPath, { force: true });
    throw error;
  }
  if (pluginSnapshot.skipped.length) {
    log("warn", "backup skipped invalid extension folders", { folders: pluginSnapshot.skipped });
  }

  let keyIncluded = false;
  try {
    copyVaultKeyTo(keyPath);
    keyIncluded = true;
  } catch (error: any) {
    keyIncluded = false;
    rmSync(keyPath, { force: true });
    const message = String(error?.message || error);
    const passphrase = backupPassphraseStatus();
    if (!passphrase.ok && passphrase.reason === "missing") {
      // A missing passphrase is a configuration warning, not a failed backup:
      // the database and files are still backed up, only the key sidecar is omitted.
      log("warn", "backup created without vault key sidecar", { reason: message });
    } else {
      log("error", "vault key backup failed", { error: message });
    }
  }

  let manifest: BackupManifest;
  try {
    manifest = {
      version: 1,
      name,
      created_at: Date.now(),
      database: {
        name,
        size: statSync(backupPath).size,
        sha256: await hashFile(backupPath),
      },
      key: keyIncluded
        ? {
            name: keyPath.split(/[\\/]/).pop() || "",
            size: statSync(keyPath).size,
            sha256: await hashFile(keyPath),
          }
        : null,
      files: await manifestFiles(paths.filesDir),
    };
    writeManifest(paths.manifestPath, manifest);
  } catch (error) {
    rmSync(paths.filesDir, { recursive: true, force: true });
    rmSync(backupPath, { force: true });
    rmSync(keyPath, { force: true });
    rmSync(paths.manifestPath, { force: true });
    throw error;
  }

  const bundle = await verifyBackupBundle(backupPath);
  const verification = recordBackupVerification(bundle.verification ?? verifyBackupFiles(backupPath));
  let external: ExternalMirrorResult;
  if (!config.backupExternalDir) {
    external = { configured: false, ok: true, skipped: true, archive: null, pruned: 0, error: null, checked_at: Date.now() };
  } else if (!verification.ok) {
    external = {
      configured: true,
      ok: false,
      skipped: false,
      archive: null,
      pruned: 0,
      error: "Lokale Sicherung wurde nicht verifiziert; keine externe Kopie erstellt.",
      checked_at: Date.now(),
    };
    log("error", "external backup skipped because local verification failed", { name, error: verification.error });
  } else {
    try {
      external = await mirrorBackupBundle(backupPath, { assumeVerified: true });
    } catch (error: any) {
      external = {
        configured: true,
        ok: false,
        skipped: false,
        archive: null,
        pruned: 0,
        error: String(error?.message || error).slice(0, 400),
        checked_at: Date.now(),
      };
      log("error", "external backup mirror failed", { name, error: external.error });
    }
  }
  return {
    name,
    path: backupPath,
    keyIncluded,
    manifestPath: paths.manifestPath,
    filesDir: paths.filesDir,
    fileCount: manifest.files.length,
    plugins: pluginSnapshot.plugins,
    verification,
    external,
  };
}

export function removeBackupBundle(backupPath: string): void {
  const paths = backupBundlePaths(backupPath);
  rmSync(backupPath, { force: true });
  rmSync(backupKeyPath(backupPath), { force: true });
  rmSync(paths.manifestPath, { force: true });
  rmSync(paths.filesDir, { recursive: true, force: true });
}

export function pruneBackups(keep = config.backupKeep): number {
  let removed = 0;
  for (const backup of listBackupFiles().slice(Math.max(0, keep))) {
    removeBackupBundle(backup.path);
    removed += 1;
  }
  return removed;
}
