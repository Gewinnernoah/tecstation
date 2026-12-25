import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import {
  PLUGIN_ID_PATTERN,
  PLUGIN_MANIFEST_MAX_BYTES,
  PLUGIN_MANIFEST_NAME,
  PLUGIN_RESERVED_IDS,
  allowedPluginFileExtension,
  safePluginRelativePath,
  validatePluginManifest,
  type PluginManifest,
} from "./plugin-format";

/**
 * Installed extension code in backup bundles.
 *
 * Backup bundles use the same `files/` tree as uploads. Installed extensions
 * live below `plugins/<id>/` (legacy `plugins/installed/<id>/` folders are
 * normalized to that path when backed up). Only validated, allowed plugin
 * files are copied into a backup; management folders (failed/, tmp/, recovery/,
 * installed/, .runs/) and inbox ZIPs are never included. Restore validates the
 * same structure again before replacing the live plugin folders.
 */

export const BACKUP_PLUGINS_PREFIX = "plugins/";
const IGNORED_PLUGIN_JUNK = new Set(["thumbs.db", "desktop.ini"]);

export type BackupPluginInfo = { id: string; version: string; files: number };

function pluginBackupError(message: string): never {
  throw new Error(message);
}

function isPluginFolderName(name: string): boolean {
  return PLUGIN_ID_PATTERN.test(name) && !PLUGIN_RESERVED_IDS.has(name);
}

function readPluginManifest(dir: string, id: string): PluginManifest {
  const manifestPath = join(dir, PLUGIN_MANIFEST_NAME);
  if (!existsSync(manifestPath) || !statSync(manifestPath).isFile()) {
    pluginBackupError(`plugin.json fehlt für Erweiterung "${id}".`);
  }
  const raw = readFileSync(manifestPath);
  if (raw.length > PLUGIN_MANIFEST_MAX_BYTES) pluginBackupError(`plugin.json von "${id}" ist zu groß.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    pluginBackupError(`plugin.json von "${id}" ist kein gültiges JSON.`);
  }
  let manifest: PluginManifest;
  try {
    manifest = validatePluginManifest(parsed);
  } catch (error: any) {
    pluginBackupError(String(error?.message || error));
  }
  if (manifest.id !== id) pluginBackupError(`Ordner "${id}" passt nicht zur Plugin-Kennung "${manifest.id}".`);
  return manifest;
}

function checkManifestFiles(dir: string, id: string, files: Set<string>): PluginManifest {
  const manifest = readPluginManifest(dir, id);
  if (!files.has(PLUGIN_MANIFEST_NAME)) pluginBackupError(`plugin.json fehlt in der Dateiliste von "${id}".`);
  if (manifest.server && !files.has(manifest.server))
    pluginBackupError(`Serverdatei "${manifest.server}" fehlt für Erweiterung "${id}".`);
  if (manifest.client && !files.has(manifest.client))
    pluginBackupError(`Clientdatei "${manifest.client}" fehlt für Erweiterung "${id}".`);
  return manifest;
}

/** Validate extension entries of a backup manifest against the unpacked bundle files. */
export function validateBackupPluginEntries(filesDir: string, files: { path: string }[]): BackupPluginInfo[] {
  const byId = new Map<string, Set<string>>();
  for (const file of files) {
    const raw = String(file?.path || "");
    if (!raw.startsWith(BACKUP_PLUGINS_PREFIX)) continue;
    const rest = raw.slice(BACKUP_PLUGINS_PREFIX.length);
    const segments = rest.split("/");
    if (segments.length < 2) pluginBackupError(`Ungültiger Erweiterungspfad: ${raw}`);
    const id = segments[0];
    if (!isPluginFolderName(id)) pluginBackupError(`Ungültige Erweiterungskennung: ${id}`);
    const rel = safePluginRelativePath(segments.slice(1).join("/"), `Pfad in Erweiterung "${id}"`);
    if (!allowedPluginFileExtension(rel))
      pluginBackupError(`Nicht erlaubter Dateityp in Erweiterung "${id}": ${rel}`);
    let set = byId.get(id);
    if (!set) {
      set = new Set<string>();
      byId.set(id, set);
    }
    set.add(rel);
  }

  const plugins: BackupPluginInfo[] = [];
  for (const [id, set] of byId) {
    const manifest = checkManifestFiles(join(filesDir, "plugins", id), id, set);
    plugins.push({ id: manifest.id, version: manifest.version, files: set.size });
  }
  return plugins.sort((a, b) => a.id.localeCompare(b.id));
}

function collectFilesStrict(root: string, current = root, out: string[] = []): string[] {
  for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(current, entry.name);
    if (entry.isSymbolicLink()) pluginBackupError(`Symbolische Links sind in Erweiterungen nicht erlaubt: ${relative(root, full)}`);
    if (entry.isDirectory()) {
      collectFilesStrict(root, full, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const raw = relative(root, full).split(sep).join("/");
    const rel = safePluginRelativePath(raw, "Datei in Erweiterung");
    if (!allowedPluginFileExtension(rel)) pluginBackupError(`Nicht erlaubter Dateityp in Erweiterung: ${rel}`);
    out.push(rel);
  }
  return out;
}

/** Strictly validate an unpacked `plugins/` directory (restore staging). */
export function validateBackupPluginDirectory(pluginsDir: string): BackupPluginInfo[] {
  if (!existsSync(pluginsDir)) return [];
  if (!statSync(pluginsDir).isDirectory()) pluginBackupError("Der Erweiterungsordner der Sicherung ist kein Ordner.");
  const plugins: BackupPluginInfo[] = [];
  for (const entry of readdirSync(pluginsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) pluginBackupError(`Unerwartete Datei im Erweiterungsordner der Sicherung: ${entry.name}`);
    if (entry.name.startsWith(".") || !isPluginFolderName(entry.name)) {
      pluginBackupError(`Ungültiger Erweiterungsordner in der Sicherung: ${entry.name}`);
    }
    const dir = join(pluginsDir, entry.name);
    const set = new Set(collectFilesStrict(dir));
    const manifest = checkManifestFiles(dir, entry.name, set);
    plugins.push({ id: manifest.id, version: manifest.version, files: set.size });
  }
  return plugins;
}

function walkSourcePluginFiles(root: string): { files: string[]; unsupported: string[] } {
  const files: string[] = [];
  const unsupported: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".") || IGNORED_PLUGIN_JUNK.has(entry.name.toLowerCase())) continue;
      const full = join(current, entry.name);
      const raw = relative(root, full).split(sep).join("/");
      if (entry.isSymbolicLink()) {
        unsupported.push(raw);
        continue;
      }
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      let rel: string;
      try {
        rel = safePluginRelativePath(raw, "Plugin-Datei");
      } catch {
        unsupported.push(raw);
        continue;
      }
      if (!allowedPluginFileExtension(rel)) {
        unsupported.push(rel);
        continue;
      }
      files.push(rel);
    }
  };
  walk(root);
  return { files, unsupported };
}

export type InstalledPluginFolder = { id: string; dir: string; legacy: boolean };

/** List installed plugin folders in the live root and the legacy `installed/` layout. */
export function installedPluginFolders(pluginsDir: string): InstalledPluginFolder[] {
  const result: InstalledPluginFolder[] = [];
  if (!pluginsDir || !existsSync(pluginsDir)) return result;
  try {
    if (!statSync(pluginsDir).isDirectory()) return result;
  } catch {
    return result;
  }
  const add = (baseDir: string, legacy: boolean) => {
    let entries: any[];
    try {
      entries = readdirSync(baseDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || !isPluginFolderName(entry.name)) continue;
      result.push({ id: entry.name, dir: join(baseDir, entry.name), legacy });
    }
  };
  add(pluginsDir, false);
  add(join(pluginsDir, "installed"), true);
  return result;
}

/** Remove installed plugin folders from the live root and legacy `installed/` layout. */
export function clearInstalledPluginFolders(pluginsDir: string): void {
  for (const folder of installedPluginFolders(pluginsDir)) {
    rmSync(folder.dir, { recursive: true, force: true });
  }
}

function copyRawTree(source: string, target: string): number {
  let copied = 0;
  mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      copied += copyRawTree(from, to);
    } else if (entry.isFile()) {
      copyFileSync(from, to);
      try {
        chmodSync(to, 0o600);
      } catch {
        /* Windows ACLs */
      }
      copied += 1;
    }
  }
  return copied;
}

/** Copy installed plugin folders for a safety snapshot or rollback, preserving the legacy layout. */
export function copyInstalledPluginFolders(sourcePluginsDir: string, targetPluginsDir: string): number {
  let files = 0;
  for (const folder of installedPluginFolders(sourcePluginsDir)) {
    const target = folder.legacy ? join(targetPluginsDir, "installed", folder.id) : join(targetPluginsDir, folder.id);
    files += copyRawTree(folder.dir, target);
  }
  return files;
}

/**
 * Copy valid installed plugin folders from sourcePluginsDir into
 * destinationPluginsDir (normally `<bundle>.files/plugins`). Broken folders
 * are reported in `skipped` and do not break the rest of the backup. Known
 * Windows metadata junk (Thumbs.db, desktop.ini) is ignored; a loadable plugin
 * with any other unsupported file fails the backup instead of being dropped
 * silently.
 */
export function snapshotInstalledPlugins(
  sourcePluginsDir: string,
  destinationPluginsDir: string,
): { plugins: BackupPluginInfo[]; skipped: string[] } {
  const plugins: BackupPluginInfo[] = [];
  const skipped: string[] = [];
  const folders = installedPluginFolders(sourcePluginsDir);
  const rootIds = new Set(folders.filter((folder) => !folder.legacy).map((folder) => folder.id));

  for (const folder of folders) {
    // Runtime migration prefers the root folder when both exist.
    if (folder.legacy && rootIds.has(folder.id)) continue;
    const sourceDir = folder.dir;

    let manifest: PluginManifest;
    try {
      manifest = readPluginManifest(sourceDir, folder.id);
    } catch (error: any) {
      skipped.push(`${folder.id}: ${String(error?.message || error)}`);
      continue;
    }

    const walked = walkSourcePluginFiles(sourceDir);
    if (walked.unsupported.length) {
      pluginBackupError(
        `Erweiterung "${folder.id}" enthält nicht sicherbare Dateien: ${walked.unsupported.slice(0, 5).join(", ")}`,
      );
    }
    const set = new Set(walked.files);
    try {
      checkManifestFiles(sourceDir, folder.id, set);
    } catch (error: any) {
      skipped.push(`${folder.id}: ${String(error?.message || error)}`);
      continue;
    }

    const targetRoot = join(destinationPluginsDir, folder.id);
    try {
      mkdirSync(targetRoot, { recursive: true, mode: 0o700 });
      for (const rel of walked.files) {
        const from = join(sourceDir, ...rel.split("/"));
        const to = join(targetRoot, ...rel.split("/"));
        mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
        copyFileSync(from, to);
        try {
          chmodSync(to, 0o600);
        } catch {
          /* Windows ACLs */
        }
      }
    } catch (error) {
      rmSync(targetRoot, { recursive: true, force: true });
      throw error;
    }
    plugins.push({ id: manifest.id, version: manifest.version, files: walked.files.length });
  }
  return { plugins: plugins.sort((a, b) => a.id.localeCompare(b.id)), skipped };
}
