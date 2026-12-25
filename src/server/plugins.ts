/**
 * Plugin folder runtime.
 *
 * The configured plugin folder (default: data/plugins) is watched by a small
 * poller. A ZIP package dropped there is validated, extracted, activated and
 * announced automatically, without restarting the server. Installed packages
 * live directly in <plugins>/<id>; rejected packages are moved to
 * <plugins>/failed so the same broken file is not retried forever.
 *
 * Extensions are trusted server-side JavaScript installed by an administrator.
 * Every route, client file and asset is bound to the extension's own
 * permission (plugin.<id>.use) and, if set, the manifest permission. Routes
 * are mounted below /api/plugins/<id>.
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
import { audit, can, db, notify as notifyCore, removePluginPermissionGrants } from "./db";
import { bad, mimeFor, route, unregisterRoutes, type Handler } from "./http";
import { log as appLog } from "./logger";
import {
  PLUGIN_ID_PATTERN,
  PLUGIN_MANIFEST_NAME,
  PLUGIN_MANIFEST_MAX_BYTES,
  PLUGIN_RESERVED_IDS,
  allowedPluginAsset,
  allowedPluginFileExtension,
  extractPluginFiles,
  readPluginPackage,
  safePluginRelativePath,
  validatePluginManifest,
  type PluginManifest,
} from "./plugin-format";
import { changed } from "./realtime";
import { compareVersions, isValidVersion } from "./update-format";
import { pluginPermissionFor, pluginPermissionLabel, setActivePluginPermissions } from "./plugin-permissions";
import {
  registerPluginNotificationChannel,
  unregisterPluginNotificationChannel,
  type PluginNotificationLevel,
} from "./plugin-notify";
import { downloadGithubReleaseAsset, normalizeGithubAssetDigest, parseGithubPluginLink, resolveGithubRelease, type GithubPluginRelease } from "./plugin-github";

export type PluginGithubSource = {
  type: "github";
  /** Normalized repository URL used for the next check. */
  link: string;
  repo: string;
  repository_url: string;
  /** Tag, asset, URL and checksum of the installed release. */
  release_tag: string;
  release_url: string | null;
  asset: string;
  installed_version: string;
  installed_sha256: string | null;
  /** Explicit approval that installed the current version. */
  approved_at: number | null;
  approved_by: string | null;
  latest_version: string | null;
  latest_tag: string | null;
  latest_asset: string | null;
  latest_release_url: string | null;
  latest_digest: string | null;
  update_available: boolean;
  last_checked_at: number | null;
  last_error: string | null;
  updated_at: number | null;
};

export type PluginUpdateResult = {
  id: string;
  status: "updated" | "available" | "current" | "skipped" | "error";
  from_version?: string;
  to_version?: string;
  latest_version?: string | null;
  tag?: string;
  asset?: string | null;
  approval_required?: boolean;
  error?: string;
};

/** Typed update failure that maps directly to an HTTP status and error code. */
export class PluginUpdateError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = "PluginUpdateError";
  }
}

export type PluginInfo = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  /** Core permission required by the manifest in addition to the plugin permission. */
  permission: string;
  /** Own permission key of this extension (plugin.<id>.use). */
  access_permission: string;
  access_permission_label: string;
  server_loaded: boolean;
  has_client: boolean;
  client_url: string | null;
  docs_url: string | null;
  installed_at: number;
  routes: string[];
  repository_url: string | null;
  source: PluginGithubSource | null;
  update_available: boolean;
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
  registerNotificationChannel: (channel: {
    label?: string;
    isEnabled?: () => boolean;
    minLevel?: () => string;
    target?: () => string | null;
    warning?: () => string | null;
    send: (payload: any, target: string) => Promise<void> | void;
  }) => void;
  can: (user: any, permission: string) => boolean;
  changed: (resource?: string) => void;
  log: (level: "info" | "warn" | "error", message: string, fields?: Record<string, unknown>) => void;
};

const active = new Map<string, ActivePlugin>();
const loadErrors = new Map<string, string>();

function refreshActivePluginPermissions(): void {
  setActivePluginPermissions(active.keys());
}
// Folder inbox entries waiting for a stable size/mtime and retry state for
// packages that may still be in the middle of a copy.
const inboxWatch = new Map<string, { signature: string; failedAt: number | null; quarantined: boolean }>();
let watcher: ReturnType<typeof setInterval> | null = null;
let updateWatcher: ReturnType<typeof setInterval> | null = null;
let updateBootTimer: ReturnType<typeof setTimeout> | null = null;
let lastUpdateCheckAt: number | null = null;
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
  return config.pluginsDir;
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

function ensurePluginDir(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* Windows ACLs are managed by the installer */
  }
}

function ensurePluginDirs() {
  migrateLegacyInstalledLayout();
  for (const dir of [config.pluginsDir, failedRoot(), tmpRoot(), recoveryRoot()]) {
    ensurePluginDir(dir);
  }
}

/** Move plugin folders from the legacy <plugins>/installed/<id> layout to <plugins>/<id>. */
function migrateLegacyInstalledLayout(): void {
  ensurePluginDir(config.pluginsDir);
  const legacy = join(config.pluginsDir, "installed");
  if (!existsSync(legacy)) return;
  let isDirectory = false;
  try {
    isDirectory = statSync(legacy).isDirectory();
  } catch {
    return;
  }
  if (!isDirectory) return;
  let moved = 0;
  let entries: any[];
  try {
    entries = readdirSync(legacy, { withFileTypes: true });
  } catch (error) {
    appLog("warn", "legacy plugin folder could not be read", { error: errorText(error) });
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    if (PLUGIN_RESERVED_IDS.has(entry.name)) {
      appLog("warn", "legacy plugin folder uses a reserved name and was left untouched", { id: entry.name });
      continue;
    }
    const source = join(legacy, entry.name);
    const target = join(installedRoot(), entry.name);
    if (existsSync(target)) {
      appLog("warn", "legacy plugin folder skipped because the target folder already exists", { id: entry.name });
      continue;
    }
    try {
      renameSync(source, target);
      moved += 1;
    } catch (error) {
      appLog("error", "legacy plugin folder migration failed", { id: entry.name, error: errorText(error) });
    }
  }
  // Runtime copies from the old layout are stale and rebuilt on activation.
  try {
    rmSync(join(legacy, ".runs"), { recursive: true, force: true });
  } catch {
    /* stale runtime copies are ignored */
  }
  try {
    if (!readdirSync(legacy).length) rmSync(legacy, { recursive: true, force: true });
  } catch {
    /* keep a non-empty legacy folder for manual inspection */
  }
  if (moved) appLog("info", "legacy plugin folders migrated", { moved });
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
  const accessPermission = pluginPermissionFor(id);
  const corePermission = manifest.permission !== "authenticated" ? manifest.permission : null;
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
    const guarded: Handler = corePermission
      ? async (ctx) => {
          if (!can(ctx.user, corePermission)) throw bad("Für diese Aktion fehlt die Berechtigung.", 403, "FORBIDDEN");
          return handler(ctx);
        }
      : handler;
    route(verb, fullPath, guarded, { owner: ownerFor(id), permission: accessPermission });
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
    registerNotificationChannel(channel) {
      if (!channel || typeof channel !== "object" || typeof channel.send !== "function")
        throw new Error("Erweiterungs-Benachrichtigungskanal braucht eine send-Funktion.");
      const levels: PluginNotificationLevel[] = ["info", "success", "warn", "crit"];
      const label = String(channel.label ?? manifest.name ?? id).trim().slice(0, 80) || id;
      registerPluginNotificationChannel({
        id,
        label,
        isEnabled: () => (typeof channel.isEnabled === "function" ? Boolean(channel.isEnabled()) : true),
        minLevel: () => {
          const value = typeof channel.minLevel === "function" ? String(channel.minLevel() || "") : "";
          return levels.includes(value as PluginNotificationLevel) ? (value as PluginNotificationLevel) : "warn";
        },
        target: () => {
          const value = typeof channel.target === "function" ? channel.target() : "";
          return value ? String(value).slice(0, 1000) : null;
        },
        warning:
          typeof channel.warning === "function"
            ? () => {
                const value = channel.warning?.();
                return value ? String(value).slice(0, 300) : null;
              }
            : undefined,
        send: channel.send,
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
  unregisterPluginNotificationChannel(record.manifest.id);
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
  return join(config.pluginsDir, ".runs");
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
  unregisterPluginNotificationChannel(id);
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
    ensurePluginGithubSource(manifest);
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
    unregisterPluginNotificationChannel(id);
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

const BUNDLED_PLUGIN_IDS = new Set([
  "3d-print",
  "baukasten",
  "checklists",
  "consumable-orders",
  "duty-roster",
  "email-notify",
  "equipment-licenses",
  "erklaerung",
  "events",
  "maintenance-board",
  "network-diagnostics",
  "password-manager",
  "shift-handover",
  "stashcat",
  "today-overview",
]);
const BUNDLED_PLUGIN_DOCS_BASE = "https://github.com/Gewinnernoah/tecstation/blob/main/tools/plugin-src";
const PLUGIN_SOURCE_PREFIX = "plugin-source:";

function pluginSourceKey(id: string): string {
  return `${PLUGIN_SOURCE_PREFIX}${id}`;
}

/** Run a task while plugin updates, removals and folder scans are locked out. */
export async function withPluginBackupLock<T>(task: () => Promise<T> | T): Promise<T> {
  return withLock(async () => task());
}

/** Read the stored GitHub source of an installed extension. */
export function readPluginSource(id: string): PluginGithubSource | null {
  if (!PLUGIN_ID_PATTERN.test(id)) return null;
  const row = db.query("SELECT value FROM meta WHERE key = ?").get(pluginSourceKey(id)) as { value: string } | null;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value);
    if (!parsed || typeof parsed !== "object" || parsed.type !== "github" || typeof parsed.link !== "string" || typeof parsed.repo !== "string")
      return null;
    const textOrNull = (value: unknown) => (typeof value === "string" && value ? value : null);
    const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
    return {
      ...parsed,
      release_url: textOrNull(parsed.release_url),
      installed_sha256: textOrNull(parsed.installed_sha256),
      approved_at: numberOrNull(parsed.approved_at),
      approved_by: textOrNull(parsed.approved_by),
      latest_asset: textOrNull(parsed.latest_asset),
      latest_release_url: textOrNull(parsed.latest_release_url),
      latest_digest: normalizeGithubAssetDigest(parsed.latest_digest),
    } as PluginGithubSource;
  } catch {
    return null;
  }
}

function writePluginSource(id: string, source: PluginGithubSource): void {
  db.query("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    pluginSourceKey(id),
    JSON.stringify(source),
  );
}

function updatePluginSource(id: string, patch: Partial<PluginGithubSource>): PluginGithubSource | null {
  const current = readPluginSource(id);
  if (!current) return null;
  const next = { ...current, ...patch };
  writePluginSource(id, next);
  return next;
}

/** Derive the update repository for packages installed from the folder or before source tracking existed. */
function githubRepoForManifest(manifest: PluginManifest): string | null {
  const candidates: string[] = [];
  if (manifest.repository) candidates.push(manifest.repository);
  if (BUNDLED_PLUGIN_IDS.has(manifest.id)) candidates.push(`https://github.com/Gewinnernoah/tecstation-plugin-${manifest.id}`);
  for (const candidate of candidates) {
    try {
      const parsed = parseGithubPluginLink(candidate);
      return `https://github.com/${parsed.repo}`;
    } catch {
      /* try the next candidate or leave the plugin without an update source */
    }
  }
  return null;
}

function ensurePluginGithubSource(manifest: PluginManifest): void {
  const current = readPluginSource(manifest.id);
  if (current) {
    if (current.installed_version !== manifest.version) {
      updatePluginSource(manifest.id, { installed_version: manifest.version });
    }
    return;
  }
  const link = githubRepoForManifest(manifest);
  if (!link) return;
  const repo = link.slice("https://github.com/".length);
  writePluginSource(manifest.id, {
    type: "github",
    link,
    repo,
    repository_url: link,
    release_tag: "",
    release_url: null,
    asset: "",
    installed_version: manifest.version,
    installed_sha256: null,
    approved_at: null,
    approved_by: null,
    latest_version: null,
    latest_tag: null,
    latest_asset: null,
    latest_release_url: null,
    latest_digest: null,
    update_available: false,
    last_checked_at: null,
    last_error: null,
    updated_at: null,
  });
}

function pluginDocsUrl(record: ActivePlugin): string | null {
  if (record.manifest.docs) return record.manifest.docs;
  // Older installs of the bundled extensions predate the manifest docs field.
  if (BUNDLED_PLUGIN_IDS.has(record.manifest.id)) return `${BUNDLED_PLUGIN_DOCS_BASE}/${record.manifest.id}/README.md`;
  try {
    const readme = readdirSync(record.dir).find(
      (entry) => entry.toLowerCase() === "readme.md" && statSync(join(record.dir, entry)).isFile(),
    );
    return readme ? `/api/plugins/${record.manifest.id}/assets/${encodeURIComponent(readme)}` : null;
  } catch {
    return null;
  }
}

function toInfo(record: ActivePlugin): PluginInfo {
  const version = record.clientHash ? `?v=${record.clientHash}` : "";
  const source = readPluginSource(record.manifest.id);
  return {
    id: record.manifest.id,
    name: record.manifest.name,
    version: record.manifest.version,
    description: record.manifest.description,
    author: record.manifest.author,
    permission: record.manifest.permission,
    access_permission: pluginPermissionFor(record.manifest.id),
    access_permission_label: pluginPermissionLabel(record.manifest.name),
    server_loaded: record.serverLoaded,
    has_client: Boolean(record.manifest.client),
    client_url: record.manifest.client ? `/api/plugins/${record.manifest.id}/client.js${version}` : null,
    docs_url: pluginDocsUrl(record),
    installed_at: record.installedAt,
    routes: [...record.routes],
    repository_url: record.manifest.repository || source?.repository_url || null,
    source,
    update_available: Boolean(source?.update_available),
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
    refreshActivePluginPermissions();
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
          refreshActivePluginPermissions();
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
    refreshActivePluginPermissions();
    throw error;
  }
}

function pruneTmp() {
  // Remove stale upload temp files left behind by a crash.
  if (existsSync(config.pluginsDir)) {
    for (const entry of readdirSync(config.pluginsDir)) {
      if (!(entry.startsWith(".upload-") || entry.startsWith(".github-")) || !entry.endsWith(".tmp")) continue;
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
    if (!entry.isDirectory() || entry.name.startsWith(".") || PLUGIN_RESERVED_IDS.has(entry.name)) continue;
    const pluginDir = join(dir, entry.name);
    try {
      const manifest = manifestFromDir(pluginDir);
      if (manifest.id !== entry.name)
        throw new Error(`Ordner "${entry.name}" passt nicht zur Plugin-Kennung "${manifest.id}".`);
      if (manifest.server) resolvePluginFile(pluginDir, manifest.server, "Serverdatei");
      if (manifest.client) resolvePluginFile(pluginDir, manifest.client, "Clientdatei");
      const record = await activateInstalled(manifest, pluginDir);
      active.set(manifest.id, record);
      refreshActivePluginPermissions();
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
export async function initializePlugins(options: { watchers?: boolean } = {}): Promise<void> {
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
  if (options.watchers !== false) {
    if (!watcher) {
      watcher = setInterval(() => {
        void scanPluginsNow({ requireStable: true }).catch((error) => appLog("error", "plugin folder scan failed", { error: errorText(error) }));
      }, config.pluginScanSeconds * 1000);
      (watcher as any).unref?.();
    }
    startPluginUpdateWatcher();
  }
}

function startPluginUpdateWatcher(): void {
  if (updateWatcher || updateBootTimer || config.pluginUpdateCheckMinutes <= 0) return;
  const intervalMs = config.pluginUpdateCheckMinutes * 60_000;
  const run = () => {
    void runPluginUpdateCheck({ automatic: true }).catch((error) =>
      appLog("error", "plugin update check failed", { error: errorText(error) }),
    );
  };
  updateBootTimer = setTimeout(() => {
    updateBootTimer = null;
    run();
  }, Math.min(15_000, intervalMs));
  (updateBootTimer as any).unref?.();
  updateWatcher = setInterval(run, intervalMs);
  (updateWatcher as any).unref?.();
}

export function stopPluginWatcher(): void {
  if (watcher) clearInterval(watcher);
  watcher = null;
  if (updateWatcher) clearInterval(updateWatcher);
  updateWatcher = null;
  if (updateBootTimer) clearTimeout(updateBootTimer);
  updateBootTimer = null;
}

/** Stop scanning and call every active plugin's cleanup/deactivate hook on shutdown. */
export async function shutdownPlugins(): Promise<void> {
  stopPluginWatcher();
  await withLock(async () => {
    for (const record of [...active.values()]) {
      await deactivateRecord(record);
    }
    active.clear();
    refreshActivePluginPermissions();
  });
}

/** Immediately scan the plugin folder for dropped ZIP files. */
export async function scanPluginsNow(
  options: { requireStable?: boolean } = {},
): Promise<{ installed: PluginInfo[]; failed: { file: string; error: string }[] }> {
  return withLock(() => scanInboxUnlocked(options));
}

/** Install validated package bytes from a GitHub release while the plugin lock is held. */
async function installPluginBytesUnlocked(
  originalName: string,
  bytes: Uint8Array,
): Promise<{ record: ActivePlugin; action: "installed" | "updated" }> {
  if (!bytes?.length) throw new Error("Die Datei ist leer.");
  if (bytes.length > config.pluginMaxBytes)
    throw new Error(`Die Datei ist zu groß (maximal ${Math.round(config.pluginMaxBytes / 1024 / 1024)} MB).`);
  ensurePluginDirs();
  const tempPath = join(config.pluginsDir, `.github-${randomUUID()}.tmp`);
  const inboxPath = join(config.pluginsDir, `.github-${randomUUID()}.zip`);
  writeFileSync(tempPath, bytes, { mode: 0o600 });
  try {
    renameSync(tempPath, inboxPath);
    return await processZipFileUnlocked(inboxPath);
  } catch (error) {
    throw new Error(errorText(error));
  } finally {
    rmSync(tempPath, { force: true });
    rmSync(inboxPath, { force: true });
  }
}

/** Install or update an extension from a GitHub repository or release link. */
export async function installPluginFromGithub(
  link: string,
  options: { actorId?: string | null; ip?: string; expectedId?: string; automatic?: boolean } = {},
): Promise<{
  plugin: PluginInfo;
  action: "installed" | "updated";
  release: { repo: string; tag: string; asset: string; link: string; version: string };
}> {
  const resolved = await resolveGithubRelease(link);
  const downloaded = await downloadGithubReleaseAsset(resolved);
  let manifest: PluginManifest;
  try {
    manifest = readPluginPackage(downloaded.bytes).manifest;
  } catch (error) {
    throw new Error(errorText(error));
  }
  if (options.expectedId && manifest.id !== options.expectedId)
    throw new Error(`Der GitHub-Link gehört zu keiner Aktualisierung von "${options.expectedId}" (Paket enthält "${manifest.id}").`);
  return withLock(async () => {
    const id = manifest.id;
    const now = Date.now();
    const { record, action } = await installPluginBytesUnlocked(resolved.assetName, downloaded.bytes);
    const previous = readPluginSource(id);
    const repositoryUrl = `https://github.com/${resolved.repo}`;
    const source: PluginGithubSource = {
      type: "github",
      // Always track the repository so tag and direct-download installs keep receiving new releases.
      link: repositoryUrl,
      repo: resolved.repo,
      repository_url: repositoryUrl,
      release_tag: resolved.tag,
      release_url: resolved.htmlUrl,
      asset: resolved.assetName,
      installed_version: record.manifest.version,
      installed_sha256: downloaded.sha256,
      approved_at: now,
      approved_by: options.actorId ?? null,
      latest_version: record.manifest.version,
      latest_tag: resolved.tag,
      latest_asset: resolved.assetName,
      latest_release_url: resolved.htmlUrl,
      latest_digest: resolved.assetDigest,
      update_available: false,
      last_checked_at: now,
      last_error: null,
      updated_at: action === "updated" ? now : previous?.updated_at ?? null,
    };
    writePluginSource(id, source);
    appLog("info", "plugin installed from github with explicit approval", {
      id,
      version: record.manifest.version,
      action,
      repo: resolved.repo,
      tag: resolved.tag,
      asset: resolved.assetName,
    });
    audit(
      options.actorId ?? null,
      "plugin.installed",
      "plugin",
      id,
      {
        version: record.manifest.version,
        action,
        source: "github",
        repo: resolved.repo,
        tag: resolved.tag,
        asset: resolved.assetName,
        release_url: resolved.htmlUrl,
        sha256: downloaded.sha256,
        approved: true,
        automatic: false,
      },
      options.ip || "local",
    );
    changed("plugins");
    return {
      plugin: toInfo(record),
      action,
      release: {
        repo: resolved.repo,
        tag: resolved.tag,
        asset: resolved.assetName,
        link: resolved.link,
        version: record.manifest.version,
      },
    };
  });
}

function releaseSourceBase(
  release: GithubPluginRelease,
): Pick<
  PluginGithubSource,
  "link" | "repo" | "repository_url" | "latest_tag" | "latest_asset" | "latest_release_url" | "latest_digest"
> {
  const repositoryUrl = `https://github.com/${release.repo}`;
  return {
    link: repositoryUrl,
    repo: release.repo,
    repository_url: repositoryUrl,
    latest_tag: release.tag,
    latest_asset: release.assetName,
    latest_release_url: release.htmlUrl,
    latest_digest: release.assetDigest,
  };
}

function recordUpdateCheckError(id: string, message: string): PluginUpdateResult {
  updatePluginSource(id, { last_checked_at: Date.now(), last_error: message });
  appLog("warn", "plugin update check failed", { id, error: message });
  return { id, status: "error", error: message };
}

async function checkPluginUpdate(
  id: string,
  _options: { actorId?: string | null; ip?: string; automatic?: boolean } = {},
): Promise<PluginUpdateResult> {
  const record = active.get(id);
  const source = readPluginSource(id);
  if (!record || !source) return { id, status: "skipped" };
  const installedVersion = record.manifest.version;
  let release: GithubPluginRelease;
  try {
    release = await resolveGithubRelease(source.link);
  } catch (error) {
    const message = errorText(error).slice(0, 300);
    return recordUpdateCheckError(id, message);
  }
  const checkedAt = Date.now();
  const hint = release.versionHint && isValidVersion(release.versionHint) ? release.versionHint : null;
  const currentFromHint = hint !== null && compareVersions(hint, installedVersion) <= 0;
  const alreadyEvaluatedCurrent =
    !source.update_available &&
    source.latest_tag === release.tag &&
    source.latest_version !== null &&
    compareVersions(source.latest_version, installedVersion) <= 0;
  const current =
    currentFromHint ||
    alreadyEvaluatedCurrent ||
    (hint === null && release.tag === source.release_tag && !source.update_available);
  if (current) {
    const currentVersion = alreadyEvaluatedCurrent ? source.latest_version : hint ?? source.latest_version;
    updatePluginSource(id, {
      ...releaseSourceBase(release),
      last_checked_at: checkedAt,
      latest_version: currentVersion,
      latest_tag: release.tag,
      latest_asset: release.assetName,
      latest_release_url: release.htmlUrl,
      latest_digest: release.assetDigest,
      update_available: false,
      last_error: null,
    });
    return {
      id,
      status: "current",
      latest_version: currentVersion,
      tag: release.tag,
      asset: release.assetName,
      approval_required: false,
    };
  }
  const pendingVersion = hint ?? (source.latest_tag === release.tag ? source.latest_version : null);
  updatePluginSource(id, {
    ...releaseSourceBase(release),
    last_checked_at: checkedAt,
    latest_version: pendingVersion,
    latest_tag: release.tag,
    latest_asset: release.assetName,
    latest_release_url: release.htmlUrl,
    latest_digest: release.assetDigest,
    update_available: true,
    last_error: null,
  });
  appLog("info", "plugin update available (approval required)", {
    id,
    installed: installedVersion,
    available: pendingVersion ?? release.tag,
    repo: release.repo,
    tag: release.tag,
    asset: release.assetName,
  });
  return {
    id,
    status: "available",
    from_version: installedVersion,
    to_version: pendingVersion ?? undefined,
    latest_version: pendingVersion,
    tag: release.tag,
    asset: release.assetName,
    approval_required: true,
  };
}

/** Check installed GitHub-sourced extensions and report pending releases without installing them. */
export async function runPluginUpdateCheck(
  options: { ids?: string[]; actorId?: string | null; ip?: string; automatic?: boolean } = {},
): Promise<PluginUpdateResult[]> {
  const ids = options.ids
    ? options.ids.filter((id) => active.has(id))
    : [...active.keys()].filter((id) => Boolean(readPluginSource(id))).sort((a, b) => a.localeCompare(b));
  const results: PluginUpdateResult[] = [];
  for (const id of ids) {
    if (!readPluginSource(id)) {
      if (options.ids) results.push({ id, status: "skipped" });
      continue;
    }
    results.push(await checkPluginUpdate(id, options));
  }
  lastUpdateCheckAt = Date.now();
  return results;
}

/** Install one pending release only after explicit approval and pinned release metadata. */
export async function updatePluginFromGithub(
  id: string,
  options: {
    actorId?: string | null;
    ip?: string;
    approved?: boolean;
    expectedTag?: string;
    expectedAsset?: string;
    expectedDigest?: string;
  } = {},
): Promise<PluginUpdateResult> {
  if (!active.has(id)) throw new PluginUpdateError("Erweiterung nicht gefunden.", "NOT_FOUND", 404);
  const initialSource = readPluginSource(id);
  if (!initialSource) throw new PluginUpdateError("Für diese Erweiterung ist keine GitHub-Quelle hinterlegt.", "NO_SOURCE", 400);
  // Explicit approval is mandatory for every path (web, API and CLI). Never
  // infer it from a request field such as a spoofable client IP.
  if (options.approved !== true)
    throw new PluginUpdateError("Erweiterungs-Updates müssen ausdrücklich freigegeben werden.", "APPROVAL_REQUIRED", 400);
  const installedVersion = active.get(id)!.manifest.version;
  const requestedTag = String(options.expectedTag || "").trim();
  const requestedAsset = String(options.expectedAsset || "").trim();
  const requestedDigest = normalizeGithubAssetDigest(options.expectedDigest);
  const pendingTag = initialSource.update_available ? initialSource.latest_tag || "" : "";
  const pendingAsset = initialSource.update_available ? initialSource.latest_asset || "" : "";
  const pendingDigest = initialSource.update_available ? initialSource.latest_digest : null;
  if (requestedTag && pendingTag && requestedTag !== pendingTag)
    throw new PluginUpdateError("Die freigegebene Version passt nicht zum geprüften Update. Bitte erneut prüfen.", "RELEASE_CHANGED", 409);
  if (requestedAsset && pendingAsset && requestedAsset !== pendingAsset)
    throw new PluginUpdateError("Die freigegebene Datei passt nicht zum geprüften Update. Bitte erneut prüfen.", "RELEASE_CHANGED", 409);
  if (requestedDigest && pendingDigest && requestedDigest !== pendingDigest)
    throw new PluginUpdateError("Die Prüfsumme passt nicht zum geprüften Update. Bitte erneut prüfen.", "RELEASE_CHANGED", 409);
  const expectedTag = requestedTag || pendingTag;
  const expectedAsset = requestedAsset || pendingAsset;
  const expectedDigest = requestedDigest || pendingDigest;
  if (!expectedTag || !expectedAsset) {
    throw new PluginUpdateError(
      "Für diese Erweiterung liegt kein geprüftes Update vor. Bitte zuerst auf Updates prüfen und die angezeigte Version freigeben.",
      "NO_PENDING_UPDATE",
      409,
    );
  }

  let release: GithubPluginRelease;
  try {
    release = await resolveGithubRelease(initialSource.link);
  } catch (error) {
    const message = errorText(error).slice(0, 300);
    updatePluginSource(id, { last_checked_at: Date.now(), last_error: message });
    appLog("warn", "plugin update release lookup failed", { id, error: message });
    return { id, status: "error", error: message };
  }
  if (expectedTag && release.tag !== expectedTag) {
    updatePluginSource(id, { last_checked_at: Date.now(), last_error: "Release hat sich seit der Prüfung geändert." });
    throw new PluginUpdateError(
      `Das Release hat sich seit der Prüfung geändert (${expectedTag} → ${release.tag}). Bitte erneut prüfen und freigeben.`,
      "RELEASE_CHANGED",
      409,
    );
  }
  if (expectedAsset && release.assetName !== expectedAsset) {
    updatePluginSource(id, { last_checked_at: Date.now(), last_error: "Release-Datei hat sich seit der Prüfung geändert." });
    throw new PluginUpdateError(
      `Die Release-Datei hat sich seit der Prüfung geändert (${expectedAsset} → ${release.assetName}). Bitte erneut prüfen und freigeben.`,
      "RELEASE_CHANGED",
      409,
    );
  }
  if (expectedDigest && release.assetDigest && release.assetDigest !== expectedDigest) {
    updatePluginSource(id, { last_checked_at: Date.now(), last_error: "Prüfsumme hat sich seit der Prüfung geändert." });
    throw new PluginUpdateError(
      "Die Prüfsumme des Release-Pakets hat sich seit der Prüfung geändert. Bitte erneut prüfen und freigeben.",
      "RELEASE_CHANGED",
      409,
    );
  }

  let downloaded: { bytes: Uint8Array; sha256: string };
  try {
    downloaded = await downloadGithubReleaseAsset(release);
  } catch (error) {
    const message = errorText(error).slice(0, 300);
    updatePluginSource(id, { last_checked_at: Date.now(), last_error: message, update_available: true });
    appLog("warn", "plugin update download failed", { id, error: message });
    if (/SHA-256-Prüfsumme/i.test(message))
      throw new PluginUpdateError(message, "CHECKSUM_MISMATCH", 409);
    return { id, status: "error", error: message, tag: release.tag, asset: release.assetName };
  }
  if (expectedDigest && `sha256:${downloaded.sha256}` !== expectedDigest) {
    const message = "Die heruntergeladene Datei entspricht nicht der freigegebenen SHA-256-Prüfsumme.";
    updatePluginSource(id, { last_checked_at: Date.now(), last_error: message, update_available: true });
    appLog("warn", "plugin update checksum mismatch", { id, tag: release.tag, asset: release.assetName });
    throw new PluginUpdateError(message, "CHECKSUM_MISMATCH", 409);
  }

  let manifest: PluginManifest;
  try {
    manifest = readPluginPackage(downloaded.bytes).manifest;
  } catch (error) {
    const message = `Release-Paket ungültig: ${errorText(error)}`.slice(0, 300);
    updatePluginSource(id, {
      ...releaseSourceBase(release),
      last_checked_at: Date.now(),
      latest_version: initialSource.latest_version,
      update_available: true,
      last_error: message,
    });
    appLog("warn", "plugin update package invalid", { id, error: message });
    return { id, status: "error", error: message, latest_version: initialSource.latest_version, tag: release.tag };
  }
  if (manifest.id !== id) {
    const message = `Release enthält die Erweiterung "${manifest.id}" statt "${id}".`;
    updatePluginSource(id, {
      ...releaseSourceBase(release),
      last_checked_at: Date.now(),
      latest_version: initialSource.latest_version,
      update_available: true,
      last_error: message,
    });
    appLog("warn", "plugin update id mismatch", { id, found: manifest.id, repo: release.repo });
    return { id, status: "error", error: message, tag: release.tag };
  }
  if (compareVersions(manifest.version, installedVersion) <= 0) {
    updatePluginSource(id, {
      ...releaseSourceBase(release),
      last_checked_at: Date.now(),
      latest_version: manifest.version,
      update_available: false,
      last_error: null,
    });
    return { id, status: "current", latest_version: manifest.version, tag: release.tag, asset: release.assetName };
  }

  return withLock(async () => {
    const current = active.get(id);
    if (!current || current.manifest.version !== installedVersion) return { id, status: "skipped" };
    const latestSource = readPluginSource(id);
    if (!latestSource) return { id, status: "skipped" };
    try {
      const { record: next, action } = await installPluginBytesUnlocked(release.assetName, downloaded.bytes);
      const now = Date.now();
      writePluginSource(id, {
        ...latestSource,
        ...releaseSourceBase(release),
        release_tag: release.tag,
        release_url: release.htmlUrl,
        asset: release.assetName,
        installed_version: next.manifest.version,
        installed_sha256: downloaded.sha256,
        approved_at: now,
        approved_by: options.actorId ?? null,
        latest_version: next.manifest.version,
        latest_tag: release.tag,
        latest_asset: release.assetName,
        latest_release_url: release.htmlUrl,
        latest_digest: release.assetDigest,
        update_available: false,
        last_checked_at: now,
        last_error: null,
        updated_at: now,
      });
      appLog("info", "plugin updated from github after explicit approval", {
        id,
        from: installedVersion,
        to: next.manifest.version,
        repo: release.repo,
        tag: release.tag,
        asset: release.assetName,
      });
      audit(
        options.actorId ?? null,
        "plugin.installed",
        "plugin",
        id,
        {
          version: next.manifest.version,
          previous_version: installedVersion,
          action: "updated",
          source: "github",
          repo: release.repo,
          tag: release.tag,
          asset: release.assetName,
          release_url: release.htmlUrl,
          sha256: downloaded.sha256,
          digest: release.assetDigest,
          approved: true,
          automatic: false,
        },
        options.ip || "local",
      );
      changed("plugins");
      return {
        id,
        status: "updated",
        from_version: installedVersion,
        to_version: next.manifest.version,
        latest_version: next.manifest.version,
        tag: release.tag,
        asset: release.assetName,
      };
    } catch (error) {
      const message = errorText(error).slice(0, 300);
      updatePluginSource(id, {
        ...releaseSourceBase(release),
        last_checked_at: Date.now(),
        latest_version: manifest.version,
        update_available: true,
        last_error: message,
      });
      appLog("warn", "plugin update failed", { id, error: message, tag: release.tag });
      return { id, status: "error", error: message, latest_version: manifest.version, tag: release.tag };
    }
  });
}

/** Remove an installed extension, its routes and its stored data. */
export async function removePlugin(id: string): Promise<void> {
  if (!PLUGIN_ID_PATTERN.test(id) || PLUGIN_RESERVED_IDS.has(id)) throw new Error("Ungültige Erweiterungs-Kennung.");
  return withLock(async () => {
    const record = active.get(id);
    const dir = join(installedRoot(), id);
    if (!record && !existsSync(dir)) throw new Error("Erweiterung nicht gefunden.");
    if (record) {
      await deactivateRecord(record);
      active.delete(id);
      refreshActivePluginPermissions();
    }
    unregisterRoutes(ownerFor(id));
    rmSync(dir, { recursive: true, force: true });
    db.query("DELETE FROM meta WHERE key LIKE ?").run(`plugin:${id}:%`);
    db.query("DELETE FROM meta WHERE key = ?").run(pluginSourceKey(id));
    removePluginPermissionGrants(pluginPermissionFor(id));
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
  if (!user) return [];
  // Administrators always see every active extension, independent of cached
  // session permission snapshots.
  if (user.role === "admin") return listActivePlugins();
  return listActivePlugins().filter(
    (plugin) =>
      can(user, plugin.access_permission) &&
      (plugin.permission === "authenticated" || can(user, plugin.permission)),
  );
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
  update_check_minutes: number;
  update_install_policy: "explicit-approval";
  last_update_check_at: number | null;
} {
  return {
    active: listActivePlugins(),
    load_errors: [...loadErrors.entries()].map(([id, error]) => ({ id, error })).sort((a, b) => a.id.localeCompare(b.id)),
    failed_packages: failedPackagesInner(),
    folder: config.pluginsDir,
    update_check_minutes: config.pluginUpdateCheckMinutes,
    update_install_policy: "explicit-approval",
    last_update_check_at: lastUpdateCheckAt,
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
  if (!allowedPluginAsset(safe)) return null;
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
  if (user.role === "admin") return true;
  if (!can(user, pluginPermissionFor(manifest.id))) return false;
  return manifest.permission === "authenticated" || can(user, manifest.permission);
}
