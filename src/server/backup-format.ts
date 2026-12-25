import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { relative } from "node:path";
import { backupKeyPath, verifyBackupFiles } from "./backup-verification";
import { validateBackupPluginEntries, type BackupPluginInfo } from "./backup-plugins";

export const BACKUP_MANIFEST_SUFFIX = ".manifest.json";
export const BACKUP_FILES_SUFFIX = ".files";

export type BackupManifest = {
  version: 1;
  name: string;
  created_at: number;
  database: { name: string; size: number; sha256: string };
  key: { name: string; size: number; sha256: string } | null;
  files: { path: string; size: number; sha256: string }[];
};

export function backupBundlePaths(backupPath: string) {
  const base = backupPath.replace(/\.sqlite$/i, "");
  return {
    base,
    manifestPath: `${base}${BACKUP_MANIFEST_SUFFIX}`,
    filesDir: `${base}${BACKUP_FILES_SUFFIX}`,
  };
}

export function hasBackupBundle(backupPath: string): boolean {
  const paths = backupBundlePaths(backupPath);
  return existsSync(paths.manifestPath) && existsSync(paths.filesDir);
}

export async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(path).stream())
    hash.update(chunk);
  return hash.digest("hex");
}

export async function manifestFiles(directory: string): Promise<BackupManifest["files"]> {
  const files: BackupManifest["files"] = [];
  if (!existsSync(directory))
    return files;

  const walk = async (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = current + "/" + entry.name;
      if (entry.isDirectory()) {
        await walk(path);
      } else if (entry.isFile()) {
        files.push({
          path: relative(directory, path).replace(/\\/g, "/"),
          size: statSync(path).size,
          sha256: await hashFile(path),
        });
      }
    }
  };
  await walk(directory);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export type BackupBundleVerification = {
  ok: boolean;
  error: string | null;
  manifest: BackupManifest | null;
  verification: ReturnType<typeof verifyBackupFiles> | null;
  plugins?: BackupPluginInfo[] | null;
};

/** Verify a complete restore bundle, including every file checksum. */
export async function verifyBackupBundle(backupPath: string): Promise<BackupBundleVerification> {
  const verification = verifyBackupFiles(backupPath);
  verification.checks.manifest = false;
  verification.checks.files = false;
  verification.checks.plugins = false;
  const fail = (error: string, manifest: BackupManifest | null = null): BackupBundleVerification => {
    verification.ok = false;
    verification.error = error;
    return { ok: false, error, manifest, verification };
  };
  if (!verification.ok)
    return fail(verification.error || "Sicherung konnte nicht geprüft werden.");

  const paths = backupBundlePaths(backupPath);
  if (!existsSync(paths.manifestPath))
    return fail("Backup-Manifest fehlt.");

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(readFileSync(paths.manifestPath, "utf8")) as BackupManifest;
  } catch {
    return fail("Backup-Manifest ist ungültig.");
  }
  if (manifest?.version !== 1 || manifest.name !== backupPath.split(/[\\/]/).pop())
    return fail("Backup-Manifest passt nicht zur Sicherung.", manifest);

  let pluginList: BackupPluginInfo[] = [];
  try {
    if (manifest.database.sha256 !== await hashFile(backupPath))
      return fail("Prüfsumme der Datenbank stimmt nicht.", manifest);
    if (manifest.key) {
      const keyPath = backupKeyPath(backupPath);
      if (!existsSync(keyPath) || manifest.key.sha256 !== await hashFile(keyPath))
        return fail("Prüfsumme des Key-Sidecars stimmt nicht.", manifest);
    }
    verification.checks.manifest = true;
    if (!existsSync(paths.filesDir))
      return fail("Backup-Dateiverzeichnis fehlt.", manifest);
    const actual = await manifestFiles(paths.filesDir);
    if (actual.length !== manifest.files.length)
      return fail("Die Anzahl der Dateien im Bundle stimmt nicht.", manifest);
    const expected = new Map(manifest.files.map((file) => [file.path, file]));
    for (const file of actual) {
      const wanted = expected.get(file.path);
      if (!wanted || wanted.size !== file.size || wanted.sha256 !== file.sha256)
        return fail(`Prüfsumme der Datei "${file.path}" stimmt nicht.`, manifest);
    }
    verification.checks.files = true;
    try {
      pluginList = validateBackupPluginEntries(paths.filesDir, manifest.files);
      verification.checks.plugins = true;
    } catch (error: any) {
      return fail(`Erweiterungs-Prüfung fehlgeschlagen: ${String(error?.message || error)}`, manifest);
    }
  } catch (error: any) {
    return fail(`Bundle-Prüfung fehlgeschlagen: ${String(error?.message || error)}`, manifest);
  }

  verification.ok = true;
  verification.error = null;
  return { ok: true, error: null, manifest, verification, plugins: pluginList };
}

/** Reject manifest entries that could escape the restore staging directory. */
export function safeBundlePath(path: string): string | null {
  const normalized = String(path || "").replace(/\\/g, "/");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized))
    return null;
  const parts = normalized.split("/");
  if (parts.some((part) => part === "" || part === "." || part === ".."))
    return null;
  return normalized;
}
