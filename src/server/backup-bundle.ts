import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backupPassphraseStatus, config } from "./config";
import { db } from "./db";
import { log } from "./logger";
import { copyVaultKeyTo } from "./secrets";
import { backupKeyPath, listBackupFiles, recordBackupVerification, verifyBackupFiles } from "./backup-verification";
import { backupBundlePaths, hashFile, manifestFiles, verifyBackupBundle, type BackupManifest } from "./backup-format";

export type BackupBundleResult = {
  name: string;
  path: string;
  keyIncluded: boolean;
  manifestPath: string;
  filesDir: string;
  fileCount: number;
  verification: ReturnType<typeof verifyBackupFiles>;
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
  try {
    db.exec(`VACUUM INTO '${temporarySql}'`);
    try {
      chmodSync(temporaryDb, 0o600);
    } catch {
      /* Windows uses the ACL of the backup directory */
    }
    syncPath(temporaryDb);
    renameSync(temporaryDb, backupPath);
  } catch (error) {
    rmSync(temporaryDb, { force: true });
    throw error;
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

  rmSync(paths.filesDir, { recursive: true, force: true });
  try {
    copyTree(config.uploadDir, join(paths.filesDir, "uploads"));
    copyTree(config.signatureDir, join(paths.filesDir, "signatures"));
  } catch (error) {
    rmSync(paths.filesDir, { recursive: true, force: true });
    rmSync(backupPath, { force: true });
    rmSync(keyPath, { force: true });
    rmSync(paths.manifestPath, { force: true });
    throw error;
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
  return {
    name,
    path: backupPath,
    keyIncluded,
    manifestPath: paths.manifestPath,
    filesDir: paths.filesDir,
    fileCount: manifest.files.length,
    verification,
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
