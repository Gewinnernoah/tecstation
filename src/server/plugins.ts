/**
 * Plugin folder runtime.
 *
 * The configured plugin folder (default: data/plugins) is watched by a small
 * poller. A ZIP package dropped there is validated, extracted, activated and
 * announced automatically, without restarting the server. Installed packages
 * live in <plugins>/installed/<id>; rejected packages are moved to
 * <plugins>/failed so the same broken file is not retried forever.
 *
 * Extensions are trusted server-side JavaScript installed by an administrator.
 * Every route they register is still bound to the manifest permission and
 * mounted below /api/plugins/<id>.
 */

import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "./config";
import { audit, can, db, notify as notifyCore } from "./db";
import { mimeFor, route, unregisterRoutes, type Handler } from "./http";
import { log as appLog } from "./logger";
import {
  PLUGIN_ID_PATTERN,
  PLUGIN_MANIFEST_NAME,
  PLUGIN_MANIFEST_MAX_BYTES,
  allowedPluginFileExtension,
  extractPluginFiles,
  readPluginPackage,
  safePluginRelativePath,
  validatePluginManifest,
  type PluginManifest,
} from "./plugin-format";
import { changed } from "./realtime";

export type PluginInfo = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  permission: string;
  server_loaded: boolean;
  has_client: boolean;
  client_url: string | null;
  installed_at: number;
  routes: string[];
};

export type PluginFailedPackage = {
  file: string;
  at: number;
  error: string;
};

type ActivePlugin = {
  manifest: PluginManifest;
  dir: string;
  installedAt: number;
  routes: string[];
  clientHash: string | null;
  serverLoaded: boolean;
  cleanup: (() => unknown) | null;
  /** Unique directory the active server module was imported from (Bun caches by file path). */
  runDir: string | null;
};

export type PluginApi = {
  id: string;
  manifest: PluginManifest;
  route: (method: string, path: string, handler: Handler) => void;
  get: (path: string, handler: Handler) => void;
  post: (path: string, handler: Handler) => void;
  patch: (path: string, handler: Handler) => void;
  put: (path: string, handler: Handler) => void;
  del: (path: string, handler: Handler) => void;
  store: {
    get: (key: string, fallback?: unknown) => unknown;
    set: (key: string, value: unknown) => void;
    delete: (key: string) => boolean;
    getFrom: (pluginId: string, key: string, fallback?: unknown) => unknown;
  };
  notify: (input: {
    userId?: string | null;
    role?: string | null;
    kind: string;
    title: string;
    body?: string;
    level?: "info" | "warn" | "crit" | "success";
    link?: string;
    dedupeKey?: string;
    dedupeHours?: number;
  }) => string | null;
  can: (user: any, permission: string) => boolean;
  changed: (resource?: string) => void;
  log: (level: "info" | "warn" | "error", message: string, fields?: Record<string, unknown>) => void;
};

const active = new Map<string, ActivePlugin>();
const loadErrors = new Map<string, string>();
// Folder inbox entries waiting for a stable size/mtime and retry state for
// packages that may still be in the middle of a copy.
const inboxWatch = new Map<string, { signature: string; failedAt: number | null; quarantined: boolean }>();
let watcher: ReturnType<typeof setInterval> | null = null;
let lockTail: Promise<unknown> = Promise.resolve();

function withLock<T>(task: () => Promise<T>): Promise<T> {
  const run = lockTail.then(task, task);
  lockTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function ownerFor(id: string) {
  return `plugin:${id}`;
}

function installedRoot(): string {
  return join(config.pluginsDir, "installed");
}

function failedRoot(): string {
  return join(config.pluginsDir, "failed");
}

function tmpRoot(): string {
  return join(config.pluginsDir, "tmp");
}

function recoveryRoot(): string {
  return join(config.pluginsDir, "recovery");
}

function ensurePluginDirs() {
  for (const dir of [config.pluginsDir, installedRoot(), failedRoot(), tmpRoot(), recoveryRoot()]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      /* Windows ACLs are managed by the installer */
    }
  }
}

function errorText(error: unknown): string {
  return String((error as any)?.message || error || "Unbekannter Fehler");
}

function hashBytes(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 16);
}

function resolvePluginFile(dir: string, relative: string, label: string): string {
  const safe = safePluginRelativePath(relative, label);
  const root = resolve(dir);
  const path = resolve(root, safe);
  if (path !== root && !path.startsWith(root + sep)) throw new Error(`${label} liegt außerhalb des Plugin-Ordners.`);
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`${label} "${relative}" fehlt im Plugin.`);
  if (!allowedPluginFileExtension(safe)) throw new Error(`${label} hat einen nicht erlaubten Dateityp.`);
  return path;
}

function manifestFromDir(dir: string): PluginManifest {
  const manifestPath = join(dir, PLUGIN_MANIFEST_NAME);
  if (!existsSync(manifestPath)) throw new Error("plugin.json fehlt im Plugin-Ordner.");
  const raw = readFileSync(manifestPath);
  if (raw.length > PLUGIN_MANIFEST_MAX_BYTES) throw new Error("plugin.json ist zu groß.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("plugin.json ist kein gültiges JSON.");
  }
  return validatePluginManifest(parsed);
}

const STORE_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;

/** Read a value from another plugin's store without exposing write access. */
export function readPluginStoreValue(pluginId: string, key: string, fallback: unknown = null): unknown {
  const id = String(pluginId ?? "");
  const storeKey = String(key ?? "");
  if (!PLUGIN_ID_PATTERN.test(id) || !STORE_KEY_PATTERN.test(storeKey)) return fallback;
  const row = db.query("SELECT value FROM meta WHERE key = ?").get(`plugin:${id}:${storeKey}`) as { value: string } | null;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}

function createPluginApi(id: string, manifest: PluginManifest, recordRoutes: string[]): PluginApi {
  const base = `/api/plugins/${id}`;
  const prefix = `plugin:${id}:`;
  const register = (method: string, path: string, handler: Handler) => {
    if (typeof handler !== "function") throw new Error("Plugin-Route braucht eine Handler-Funktion.");
    const verb = String(method || "").toUpperCase();
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(verb)) throw new Error(`Nicht erlaubte HTTP-Methode: ${verb}`);
    const raw = String(path ?? "").trim();
    if (raw.length > 120 || raw.includes("\\") || raw.includes("..") || raw.includes("?") || raw.includes("#"))
      throw new Error(`Ungültiger Plugin-Routenpfad: ${raw}`);
    if (!/^\/[A-Za-z0-9._:][A-Za-z0-9._:/*-]*$/.test(raw) || raw === "/client.js" || raw === "/assets" || raw.startsWith("/assets/"))
      throw new Error(`Ungültiger Plugin-Routenpfad: ${raw || "(leer)"}. Routen brauchen einen eigenen Unterpfad, z. B. "/info".`);
    if (raw.includes("*") && (!raw.endsWith("/*") || raw.slice(0, -2).includes("*")))
      throw new Error(`Ungültiger Plugin-Routenpfad: ${raw}. Ein Platzhalter "*" ist nur als letztes Pfadsegment erlaubt.`);
    const suffix = raw;
    const fullPath = `${base}${suffix}`;
    const key = `${verb} ${fullPath}`;
    if (recordRoutes.includes(key)) throw new Error(`Plugin-Route doppelt registriert: ${verb} ${suffix}`);
    route(verb, fullPath, handler, {
      owner: ownerFor(id),
      ...(manifest.permission === "authenticated" ? {} : { permission: manifest.permission }),
    });
    recordRoutes.push(key);
  };
  const checkStoreKey = (key: unknown) => {
    const text = String(key ?? "");
    if (!STORE_KEY_PATTERN.test(text)) throw new Error("Ungültiger Speicherschlüssel (erlaubt: Buchstaben, Ziffern, . _ : -, max. 80 Zeichen).");
    return prefix + text;
  };
  return {
    id,
    manifest,
    route: register,
    get: (path, handler) => register("GET", path, handler),
    post: (path, handler) => register("POST", path, handler),
    patch: (path, handler) => register("PATCH", path, handler),
    put: (path, handler) => register("PUT", path, handler),
    del: (path, handler) => register("DELETE", path, handler),
    store: {
      get(key, fallback = null) {
        const row = db.query("SELECT value FROM meta WHERE key = ?").get(checkStoreKey(key)) as { value: string } | null;
        if (!row) return fallback;
        try {
          return JSON.parse(row.value);
        } catch {
          return fallback;
        }
      },
      set(key, value) {
        const storageKey = checkStoreKey(key);
        let serialized: string;
        try {
          serialized = JSON.stringify(value === undefined ? null : value);
        } catch {
          throw new Error("Plugin-Speicherwert ist nicht als JSON speicherbar.");
        }
        if (serialized.length > 256 * 1024) throw new Error("Plugin-Speicherwert ist zu groß (maximal 256 KB).");
        db.query(
          "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        ).run(storageKey, serialized);
      },
      delete(key) {
        const result = db.query("DELETE FROM meta WHERE key = ?").run(checkStoreKey(key));
        return Number(result.changes || 0) > 0;
      },
      getFrom(pluginId, key, fallback = null) {
        return readPluginStoreValue(String(pluginId ?? ""), String(key ?? ""), fallback);
      },
    },
    notify(input) {
      const data: Record<string, unknown> = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
      const title = String(data.title ?? "").trim().slice(0, 200);
      if (!title) return null;
      const requestedLevel = String(data.level ?? "info");
      const level = (["info", "warn", "crit", "success"].includes(requestedLevel) ? requestedLevel : "info") as
        | "info"
        | "warn"
        | "crit"
        | "success";
      const rawLink = String(data.link ?? "").trim();
      const link = rawLink.startsWith("/") && !rawLink.startsWith("//") ? rawLink.slice(0, 300) : undefined;
      const dedupeHours = Number(data.dedupeHours);
      return notifyCore({
        userId: data.userId ? String(data.userId).slice(0, 100) : null,
        role: data.role ? String(data.role).slice(0, 40) : null,
        kind: String(data.kind ?? "plugin").trim().slice(0, 80) || "plugin",
        title,
        body: data.body ? String(data.body).slice(0, 500) : undefined,
        level,
        link,
        dedupeKey: data.dedupeKey ? String(data.dedupeKey).slice(0, 200) : undefined,
        dedupeHours: Number.isFinite(dedupeHours) ? dedupeHours : undefined,
      });
    },
    can(user, permission) {
      return can(user, String(permission ?? ""));
    },
    changed(resource) {
      changed(String(resource || `plugin:${id}`));
    },
    log(level, message, fields = {}) {
      const safeLevel = level === "warn" || level === "error" ? level : "info";
      appLog(safeLevel, `[plugin:${id}] ${String(message)}`, fields);
    },
  };
}

async function deactivateRecord(record: ActivePlugin): Promise<void> {
  unregisterRoutes(ownerFor(record.manifest.id));
  if (record.cleanup) {
    try {
      await record.cleanup();
    } catch (error) {
      appLog("warn", "plugin deactivate failed", { id: record.manifest.id, error: errorText(error) });
    }
  }
  if (record.runDir) {
    try {
      rmSync(record.runDir, { recursive: true, force: true });
    } catch {
      /* stale runtime directories are cleared on next startup */
    }
  }
}

function copyRuntimeFiles(source: string, target: string): void {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) {
      copyRuntimeFiles(from, to);
    } else if (entry.isFile()) {
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
      copyFileSync(from, to);
      try {
        chmodSync(to, 0o600);
      } catch {
        /* Windows ACLs are inherited */
      }
    }
  }
}

function runsRoot(): string {
  return join(installedRoot(), ".runs");
}

function pruneRuns() {
  const dir = runsRoot();
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    try {
      rmSync(join(dir, entry), { recursive: true, force: true });
    } catch {
      /* ignore locked stale runtime directories */
    }
  }
}

async function activateInstalled(manifest: PluginManifest, dir: string): Promise<ActivePlugin> {
  const id = manifest.id;
  const owner = ownerFor(id);
  unregisterRoutes(owner);
  const routes: string[] = [];
  let cleanup: (() => unknown) | null = null;
  let serverLoaded = false;
  let clientHash: string | null = null;
  let runDir: string | null = null;
  try {
    if (manifest.client) {
      const clientPath = resolvePluginFile(dir, manifest.client, "Clientdatei");
      clientHash = hashBytes(readFileSync(clientPath));
    }
    if (manifest.server) {
      resolvePluginFile(dir, manifest.server, "Serverdatei");
      const serverRelative = safePluginRelativePath(manifest.server, "Serverdatei");
      // Bun's module cache ignores URL query strings for file imports. Import
      // each activation from its own directory so updates really load new code.
      mkdirSync(runsRoot(), { recursive: true, mode: 0o700 });
      runDir = join(runsRoot(), `${id}-${randomUUID()}`);
      copyRuntimeFiles(dir, runDir);
      const serverPath = join(runDir, serverRelative);
      const imported = await import(pathToFileURL(serverPath).href);
      const activate = imported.default ?? imported.activate;
      if (typeof activate !== "function")
        throw new Error(`Serverdatei "${manifest.server}" muss eine Funktion als Standard-Export bereitstellen.`);
      const api = createPluginApi(id, manifest, routes);
      const result = await activate(api);
      if (typeof result === "function") cleanup = result as () => unknown;
      else if (typeof imported.deactivate === "function") cleanup = () => imported.deactivate(api);
      serverLoaded = true;
    }
    return {
      manifest,
      dir,
      installedAt: existsSync(dir) ? Math.trunc(statSync(dir).mtimeMs) : Date.now(),
      routes,
      clientHash,
      serverLoaded,
      cleanup,
      runDir,
    };
  } catch (error) {
    unregisterRoutes(owner);
    if (cleanup) {
      try {
        await cleanup();
      } catch {
        /* ignore cleanup error while activation failed */
      }
    }
    if (runDir) {
      try {
        rmSync(runDir, { recursive: true, force: true });
      } catch {
        /* ignore cleanup error */
      }
    }
    throw error;
  }
}

function toInfo(record: ActivePlugin): PluginInfo {
  const version = record.clientHash ? `?v=${record.clientHash}` : "";
  return {
    id: record.manifest.id,
    name: record.manifest.name,
    version: record.manifest.version,
    description: record.manifest.description,
    author: record.manifest.author,
    permission: record.manifest.permission,
    server_loaded: record.serverLoaded,
    has_client: Boolean(record.manifest.client),
    client_url: record.manifest.client ? `/api/plugins/${record.manifest.id}/client.js${version}` : null,
    installed_at: record.installedAt,
    routes: [...record.routes],
  };
}

function failedPackagesInner(limit = 10): PluginFailedPackage[] {
  const dir = failedRoot();
  if (!existsSync(dir)) return [];
  const entries: PluginFailedPackage[] = [];
  for (const entry of readdirSync(dir).filter((name) => name.endsWith(".error.txt"))) {
    const path = join(dir, entry);
    const stamp = statSync(path).mtimeMs;
    let error = "Unbekannter Fehler";
    try {
      const lines = readFileSync(path, "utf8").trim().split(/\r?\n/);
      const first = lines[0] || "";
      error = lines.length > 1 ? lines.slice(1).join(" ").trim() : first;
      if (!/^\d{4}-\d{2}-\d{2}T/.test(first) && !error) error = first;
    } catch {
      /* ignore unreadable error record */
    }
    entries.push({ file: entry.replace(/\.error\.txt$/, "").replace(/\.zip$/, ""), at: stamp, error: error.slice(0, 500) });
  }
  return entries.sort((a, b) => b.at - a.at).slice(0, limit);
}

function pruneFailedPackages(keep = 20) {
  const dir = failedRoot();
  if (!existsSync(dir)) return;
  const records = readdirSync(dir)
    .filter((name) => name.endsWith(".error.txt"))
    .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const old of records.slice(Math.max(1, keep))) {
    const stem = old.name.slice(0, -".error.txt".length);
    rmSync(join(dir, old.name), { force: true });
    rmSync(join(dir, `${stem}.zip`), { force: true });
  }
}

function failedName(original: string): string {
  const base = String(original || "plugin.zip")
    .replace(/\.zip$/i, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 60) || "plugin";
  return `${Date.now()}-${randomUUID().slice(0, 6)}-${base}`;
}

function writeRuntimePackage(dir: string, id: string): void {
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({ name: `tec-plugin-${id}`, private: true, type: "module" }, null, 2)}\n`,
    { mode: 0o600 },
  );
}

/** Move a rejected package into failed/. Returns false while the source is still locked. */
function recordFailedZip(sourcePath: string, originalName: string, message: string): boolean {
  ensurePluginDirs();
  const stem = failedName(originalName);
  const failedDir = failedRoot();
  try {
    if (existsSync(sourcePath)) renameSync(sourcePath, join(failedDir, `${stem}.zip`));
  } catch {
    try {
      writeFileSync(join(failedDir, `${stem}.zip`), readFileSync(sourcePath), { mode: 0o600 });
      rmSync(sourcePath, { force: true });
    } catch {
      /* ignore failed archive copy; caller keeps the source quarantined */
    }
  }
  const sourceRemoved = !existsSync(sourcePath);
  try {
    writeFileSync(join(failedDir, `${stem}.error.txt`), `${new Date().toISOString()}\n${message.slice(0, 500)}\n`, {
      mode: 0o600,
    });
  } catch {
    /* error log is best effort */
  }
  pruneFailedPackages();
  return sourceRemoved;
}

async function processZipFileUnlocked(zipPath: string): Promise<{ record: ActivePlugin; action: "installed" | "updated" }> {
  let stats;
  try {
    stats = statSync(zipPath);
  } catch {
    throw new Error("Plugin-ZIP ist nicht lesbar.");
  }
  if (!stats.isFile() || stats.size <= 0) throw new Error("Plugin-ZIP ist leer oder keine Datei.");
  if (stats.size > config.pluginMaxBytes)
    throw new Error(`Plugin-ZIP ist zu groß (maximal ${Math.round(config.pluginMaxBytes / 1024 / 1024)} MB).`);
  const bytes = readFileSync(zipPath);
  const { manifest, files } = readPluginPackage(bytes);
  const id = manifest.id;
  const stagingDir = join(tmpRoot(), `stage-${id}-${randomUUID()}`);
  const targetDir = join(installedRoot(), id);
  // Old versions are kept in recovery/ (not tmp/) until the new version is
  // active, so an interrupted restore never loses the only copy on restart.
  const backupDir = join(recoveryRoot(), `backup-${id}-${randomUUID()}`);
  ensurePluginDirs();
  const hadTargetDir = existsSync(targetDir);
  const wasInstalled = Boolean(active.get(id) || hadTargetDir);
  const oldRecord = active.get(id) || null;
  const previousLoadError = loadErrors.get(id) ?? null;
  let movedOld = false;
  let rollbackDirFailed = false;
  try {
    mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
    extractPluginFiles(files, stagingDir);
    writeRuntimePackage(stagingDir, id);
    if (oldRecord) {
      await deactivateRecord(oldRecord);
      active.delete(id);
    }
    loadErrors.delete(id);
    if (hadTargetDir) {
      renameSync(targetDir, backupDir);
      movedOld = true;
    }
    try {
      renameSync(stagingDir, targetDir);
    } catch {
      // Cross-device fallback for unusual TEC_PLUGIN_DIR mount layouts.
      try {
        rmSync(targetDir, { recursive: true, force: true });
        mkdirSync(targetDir, { recursive: true, mode: 0o700 });
        extractPluginFiles(files, targetDir);
        writeRuntimePackage(targetDir, id);
      } catch (extractError) {
        rmSync(targetDir, { recursive: true, force: true });
        throw extractError;
      }
      rmSync(stagingDir, { recursive: true, force: true });
    }
    let next: ActivePlugin;
    try {
      next = await activateInstalled(manifest, targetDir);
    } catch (error) {
      throw new Error(`Erweiterung "${id}" konnte nicht geladen werden: ${errorText(error)}`);
    }
    active.set(id, next);
    loadErrors.delete(id);
    if (movedOld) {
      try {
        rmSync(backupDir, { recursive: true, force: true });
      } catch {
        /* leftover recovery backup is harmless */
      }
      movedOld = false;
    }
    rmSync(stagingDir, { recursive: true, force: true });
    return { record: next, action: wasInstalled ? "updated" : "installed" };
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    unregisterRoutes(ownerFor(id));
    let restoredBackup = false;
    if (!active.has(id) && movedOld) {
      if (!existsSync(backupDir)) {
        rollbackDirFailed = true;
        loadErrors.set(id, `Sicherung der vorherigen Version fehlt: ${backupDir}`);
      } else {
        try {
          if (existsSync(targetDir)) rmSync(targetDir, { recursive: true, force: true });
          renameSync(backupDir, targetDir);
          movedOld = false;
          restoredBackup = true;
        } catch (restoreDirError) {
          rollbackDirFailed = true;
          appLog("error", "plugin rollback restore failed", { id, backup: backupDir, error: errorText(restoreDirError) });
          loadErrors.set(id, `Vorherige Version konnte nicht wiederhergestellt werden (Sicherung: ${backupDir}): ${errorText(restoreDirError)}`);
        }
      }
    }
    const oldFilesAvailable = restoredBackup || (hadTargetDir && !movedOld && !rollbackDirFailed);
    if (!active.has(id) && !rollbackDirFailed) {
      if (oldRecord && oldFilesAvailable && existsSync(join(targetDir, PLUGIN_MANIFEST_NAME))) {
        try {
          const restored = await activateInstalled(oldRecord.manifest, targetDir);
          active.set(id, restored);
          loadErrors.delete(id);
        } catch (restoreError) {
          loadErrors.set(id, `Vorherige Version konnte nicht reaktiviert werden: ${errorText(restoreError)}`);
        }
      } else if (oldRecord) {
        loadErrors.set(id, previousLoadError || "Vorherige Version konnte nicht wiederhergestellt werden.");
      } else if (previousLoadError) {
        // Keep the old boot/load error for a broken installed plugin when the replacement fails.
        loadErrors.set(id, previousLoadError);
      }
    }
    throw error;
  }
}

function pruneTmp() {
  // Remove stale upload temp files left behind by a crash.
  if (existsSync(config.pluginsDir)) {
    for (const entry of readdirSync(config.pluginsDir)) {
      if (!entry.startsWith(".upload-") || !entry.endsWith(".tmp")) continue;
      try {
        rmSync(join(config.pluginsDir, entry), { force: true });
      } catch {
        /* ignore locked temp files */
      }
    }
  }
  const dir = tmpRoot();
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    try {
      rmSync(join(dir, entry), { recursive: true, force: true });
    } catch {
      /* ignore cleanup failures */
    }
  }
}

async function loadInstalledUnlocked(): Promise<number> {
  let loaded = 0;
  const dir = installedRoot();
  if (!existsSync(dir)) return 0;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const pluginDir = join(dir, entry.name);
    try {
      const manifest = manifestFromDir(pluginDir);
      if (manifest.id !== entry.name)
        throw new Error(`Ordner "${entry.name}" passt nicht zur Plugin-Kennung "${manifest.id}".`);
      if (manifest.server) resolvePluginFile(pluginDir, manifest.server, "Serverdatei");
      if (manifest.client) resolvePluginFile(pluginDir, manifest.client, "Clientdatei");
      const record = await activateInstalled(manifest, pluginDir);
      active.set(manifest.id, record);
      loadErrors.delete(manifest.id);
      loaded += 1;
    } catch (error) {
      const message = errorText(error);
      loadErrors.set(entry.name, message);
      appLog("error", "plugin load failed", { id: entry.name, error: message });
    }
  }
  return loaded;
}

async function scanInboxUnlocked(options: { requireStable?: boolean } = {}): Promise<{ installed: PluginInfo[]; failed: { file: string; error: string }[] }> {
  const requireStable = Boolean(options.requireStable);
  const result: { installed: PluginInfo[]; failed: { file: string; error: string }[] } = { installed: [], failed: [] };
  ensurePluginDirs();
  const dir = config.pluginsDir;
  const zips = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.zip$/i.test(entry.name) && !entry.name.startsWith("."))
    .sort((a, b) => a.name.localeCompare(b.name));
  const names = new Set(zips.map((entry) => entry.name));
  for (const name of [...inboxWatch.keys()]) {
    if (!names.has(name)) inboxWatch.delete(name);
  }
  for (const entry of zips) {
    const zipPath = join(dir, entry.name);
    let signature: string | null = null;
    if (requireStable) {
      // Folder copies may still be in progress. Wait until size and mtime were
      // unchanged between two scans before parsing the package.
      try {
        const stats = statSync(zipPath);
        signature = `${stats.size}:${Math.round(stats.mtimeMs)}`;
      } catch {
        continue;
      }
      const watched = inboxWatch.get(entry.name);
      if (!watched || watched.signature !== signature) {
        inboxWatch.set(entry.name, { signature, failedAt: null, quarantined: false });
        continue;
      }
      if (watched.quarantined) continue;
    }
    try {
      const { record, action } = await processZipFileUnlocked(zipPath);
      inboxWatch.delete(entry.name);
      rmSync(zipPath, { force: true });
      result.installed.push(toInfo(record));
      appLog("info", "plugin installed from folder", {
        id: record.manifest.id,
        version: record.manifest.version,
        action,
        file: entry.name,
      });
      audit(null, "plugin.installed", "plugin", record.manifest.id, {
        version: record.manifest.version,
        action,
        source: "folder",
        file: entry.name,
      }, "local");
    } catch (error) {
      const message = errorText(error).slice(0, 500);
      if (requireStable && signature) {
        const now = Date.now();
        const watched = inboxWatch.get(entry.name);
        if (watched && watched.signature === signature) {
          if (watched.failedAt === null) {
            // The file may still be a partial copy. Retry for a short grace
            // period before moving it to failed/.
            watched.failedAt = now;
            appLog("info", "plugin package not ready yet, retrying", { file: entry.name, error: message });
            continue;
          }
          const graceMs = Math.max(4000, Math.min(8000, config.pluginScanSeconds * 1000 * 4));
          if (now - watched.failedAt < graceMs) continue;
        }
      }
      const removed = recordFailedZip(zipPath, entry.name, message);
      if (requireStable && signature && !removed) {
        const watched = inboxWatch.get(entry.name);
        if (watched && watched.signature === signature) watched.quarantined = true;
        else inboxWatch.set(entry.name, { signature, failedAt: Date.now(), quarantined: true });
      } else {
        inboxWatch.delete(entry.name);
      }
      result.failed.push({ file: entry.name, error: message });
      appLog("warn", "plugin install failed", { file: entry.name, error: message });
      audit(null, "plugin.failed", "plugin", null, { file: entry.name, error: message }, "local");
    }
  }
  if (result.installed.length || result.failed.length) changed("plugins");
  return result;
}

/** Start the plugin runtime, load installed extensions and process the inbox. */
export async function initializePlugins(): Promise<void> {
  ensurePluginDirs();
  pruneTmp();
  pruneRuns();
  await withLock(async () => {
    const loaded = await loadInstalledUnlocked();
    const inbox = await scanInboxUnlocked();
    appLog("info", "plugins initialized", {
      active: active.size,
      loaded,
      inbox_installed: inbox.installed.length,
      inbox_failed: inbox.failed.length,
      load_errors: loadErrors.size,
    });
  });
  if (!watcher) {
    watcher = setInterval(() => {
      void scanPluginsNow({ requireStable: true }).catch((error) => appLog("error", "plugin folder scan failed", { error: errorText(error) }));
    }, config.pluginScanSeconds * 1000);
    (watcher as any).unref?.();
  }
}

export function stopPluginWatcher(): void {
  if (watcher) clearInterval(watcher);
  watcher = null;
}

/** Stop scanning and call every active plugin's cleanup/deactivate hook on shutdown. */
export async function shutdownPlugins(): Promise<void> {
  stopPluginWatcher();
  await withLock(async () => {
    for (const record of [...active.values()]) {
      await deactivateRecord(record);
    }
    active.clear();
  });
}

/** Immediately scan the plugin folder for dropped ZIP files. */
export async function scanPluginsNow(
  options: { requireStable?: boolean } = {},
): Promise<{ installed: PluginInfo[]; failed: { file: string; error: string }[] }> {
  return withLock(() => scanInboxUnlocked(options));
}

/** Install a ZIP uploaded through the admin UI (or the API). It lands in the plugin folder first. */
export async function installUploadedPlugin(
  originalName: string,
  bytes: Uint8Array,
): Promise<{ plugin: PluginInfo; action: "installed" | "updated" }> {
  if (!/\.zip$/i.test(String(originalName || ""))) throw new Error("Erweiterungen müssen als .zip-Datei hochgeladen werden.");
  if (!bytes?.length) throw new Error("Die Datei ist leer.");
  if (bytes.length > config.pluginMaxBytes)
    throw new Error(`Die Datei ist zu groß (maximal ${Math.round(config.pluginMaxBytes / 1024 / 1024)} MB).`);
  ensurePluginDirs();
  const tempPath = join(config.pluginsDir, `.upload-${randomUUID()}.tmp`);
  writeFileSync(tempPath, bytes, { mode: 0o600 });
  const safeBase =
    String(originalName || "plugin.zip")
      .replace(/\.zip$/i, "")
      .replace(/[^A-Za-z0-9._-]+/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 60) || "plugin";
  const inboxName = `upload-${Date.now()}-${randomUUID().slice(0, 6)}-${safeBase}.zip`;
  const inboxPath = join(config.pluginsDir, inboxName);
  return withLock(async () => {
    try {
      renameSync(tempPath, inboxPath);
      const { record, action } = await processZipFileUnlocked(inboxPath);
      rmSync(inboxPath, { force: true });
      appLog("info", "plugin uploaded", {
        id: record.manifest.id,
        version: record.manifest.version,
        action,
        file: originalName,
      });
      changed("plugins");
      return { plugin: toInfo(record), action };
    } catch (error) {
      const message = errorText(error);
      const source = existsSync(inboxPath) ? inboxPath : tempPath;
      rmSync(tempPath, { force: true });
      if (existsSync(source)) recordFailedZip(source, originalName, message);
      changed("plugins");
      throw new Error(message);
    }
  });
}

/** Remove an installed extension, its routes and its stored data. */
export async function removePlugin(id: string): Promise<void> {
  if (!PLUGIN_ID_PATTERN.test(id)) throw new Error("Ungültige Erweiterungs-Kennung.");
  return withLock(async () => {
    const record = active.get(id);
    const dir = join(installedRoot(), id);
    if (!record && !existsSync(dir)) throw new Error("Erweiterung nicht gefunden.");
    if (record) {
      await deactivateRecord(record);
      active.delete(id);
    }
    unregisterRoutes(ownerFor(id));
    rmSync(dir, { recursive: true, force: true });
    db.query("DELETE FROM meta WHERE key LIKE ?").run(`plugin:${id}:%`);
    loadErrors.delete(id);
    appLog("info", "plugin removed", { id });
    changed("plugins");
  });
}

export function getActivePlugin(id: string): ActivePlugin | null {
  return active.get(id) || null;
}

export function listActivePlugins(): PluginInfo[] {
  return [...active.values()]
    .map(toInfo)
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
}

export function listPluginsForUser(user: any): PluginInfo[] {
  return listActivePlugins().filter((plugin) => plugin.permission === "authenticated" || can(user, plugin.permission));
}

/** Clear the rejected-package history shown in the admin plugin page. */
export function clearFailedPackages(): number {
  const dir = failedRoot();
  if (!existsSync(dir)) return 0;
  let removed = 0;
  for (const entry of readdirSync(dir)) {
    try {
      rmSync(join(dir, entry), { force: true });
      removed += 1;
    } catch {
      /* ignore locked files on Windows */
    }
  }
  changed("plugins");
  return removed;
}

export function pluginStatus(): {
  active: PluginInfo[];
  load_errors: { id: string; error: string }[];
  failed_packages: PluginFailedPackage[];
  folder: string;
} {
  return {
    active: listActivePlugins(),
    load_errors: [...loadErrors.entries()].map(([id, error]) => ({ id, error })).sort((a, b) => a.id.localeCompare(b.id)),
    failed_packages: failedPackagesInner(),
    folder: config.pluginsDir,
  };
}

/** Serve a plugin asset with path and permission checks. */
export function readPluginAsset(id: string, relativePath: string): { path: string; mime: string } | null {
  const record = active.get(id);
  if (!record) return null;
  let safe: string;
  try {
    safe = safePluginRelativePath(relativePath, "Asset-Pfad");
  } catch {
    return null;
  }
  const root = resolve(record.dir);
  const path = resolve(root, safe);
  if (!path.startsWith(root + sep) || !existsSync(path) || !statSync(path).isFile()) return null;
  if (!/\.(?:css|txt|md|json|png|jpe?g|webp|gif|ico|woff2)$/i.test(safe)) return null;
  return { path, mime: mimeFor(path) };
}

/** Serve the declared client module; the route handler enforces authentication and permission. */
export function readPluginClient(id: string): { path: string; etag: string } | null {
  const record = active.get(id);
  if (!record || !record.manifest.client) return null;
  try {
    const path = resolvePluginFile(record.dir, record.manifest.client, "Clientdatei");
    return { path, etag: record.clientHash || hashBytes(readFileSync(path)) };
  } catch {
    return null;
  }
}

export function pluginPermissionAllows(manifest: PluginManifest, user: any): boolean {
  if (!user) return false;
  return manifest.permission === "authenticated" || can(user, manifest.permission);
}
