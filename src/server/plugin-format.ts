/**
 * Plugin package validation and safe ZIP extraction.
 *
 * Extensions are trusted server code once installed, but the upload path is
 * still untrusted input. This module therefore validates manifests and extracts
 * ZIP archives with strict limits:
 * - only stored/deflated regular files,
 * - no absolute paths, traversal, backslashes, symlinks or encrypted entries,
 * - allowlisted file extensions and size/file-count limits,
 * - CRC32 and decompressed-size verification.
 */

import { inflateRawSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { PERMISSIONS } from "./defaults";

export const PLUGIN_MANIFEST_NAME = "plugin.json";
export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** Folder names used by the plugin runtime; plugin ids may never use them. */
export const PLUGIN_RESERVED_IDS = new Set(["failed", "tmp", "recovery", "installed"]);
export const PLUGIN_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
export const PLUGIN_ZIP_MAX_FILES = 100;
export const PLUGIN_ZIP_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const PLUGIN_ZIP_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const PLUGIN_MANIFEST_MAX_BYTES = 16 * 1024;

export const PLUGIN_FILE_EXTENSIONS = new Set([
  "json",
  "js",
  "mjs",
  "css",
  "html",
  "txt",
  "md",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "ico",
  "woff2",
]);

/** Extensions that may be served through the authenticated asset route. */
export const PLUGIN_ASSET_EXTENSIONS = new Set([
  "css",
  "html",
  "txt",
  "md",
  "json",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "ico",
  "woff2",
]);

export type PluginManifest = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  /** Existing TEC Station permission key, or "authenticated" for every signed-in user. */
  permission: string;
  server?: string;
  client?: string;
  /** Optional https URL to the extension documentation (for example a GitHub page). */
  docs?: string;
  /** Optional https URL of the extension's own GitHub repository. */
  repository?: string;
};

export type PluginZipFile = { path: string; data: Buffer };
export type PluginZipLimits = {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
};

const DEFAULT_ZIP_LIMITS: PluginZipLimits = {
  maxFiles: PLUGIN_ZIP_MAX_FILES,
  maxFileBytes: PLUGIN_ZIP_MAX_FILE_BYTES,
  maxTotalBytes: PLUGIN_ZIP_MAX_TOTAL_BYTES,
};

const MANIFEST_KEYS = new Set(["id", "name", "version", "description", "author", "permission", "server", "client", "docs", "repository"]);

function pluginError(message: string): never {
  throw new Error(message);
}

function cleanText(value: unknown, field: string, max: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) pluginError(`plugin.json: Feld "${field}" fehlt.`);
    return "";
  }
  if (typeof value !== "string") pluginError(`plugin.json: Feld "${field}" muss Text sein.`);
  const text = value.trim();
  if (required && !text) pluginError(`plugin.json: Feld "${field}" darf nicht leer sein.`);
  if (text.length > max) pluginError(`plugin.json: Feld "${field}" ist zu lang (maximal ${max} Zeichen).`);
  return text;
}

function validateScriptPath(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") pluginError(`plugin.json: Feld "${field}" muss ein Dateipfad sein.`);
  const path = safePluginRelativePath(value, `plugin.json: Feld "${field}"`);
  if (!/\.(?:m?js)$/i.test(path)) pluginError(`plugin.json: Feld "${field}" muss auf eine .js- oder .mjs-Datei zeigen.`);
  return path;
}

function validateHttpsUrl(value: unknown, field: "docs" | "repository"): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") pluginError(`plugin.json: Feld "${field}" muss eine URL sein.`);
  const text = value.trim();
  if (!text) return undefined;
  if (text.length > 500) pluginError(`plugin.json: Feld "${field}" ist zu lang (maximal 500 Zeichen).`);
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    pluginError(`plugin.json: Feld "${field}" muss eine gültige https://-URL sein.`);
  }
  if (url.protocol !== "https:") pluginError(`plugin.json: Feld "${field}" muss eine https://-URL sein (z. B. GitHub).`);
  if (url.username || url.password) pluginError(`plugin.json: Feld "${field}" darf keine Zugangsdaten enthalten.`);
  return url.toString();
}

export function validatePluginManifest(raw: unknown): PluginManifest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) pluginError("plugin.json muss ein JSON-Objekt enthalten.");
  const input = raw as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!MANIFEST_KEYS.has(key)) pluginError(`plugin.json: Unbekanntes Feld "${key}".`);
  }
  const id = cleanText(input.id, "id", 40, true);
  if (!PLUGIN_ID_PATTERN.test(id))
    pluginError("plugin.json: Feld \"id\" muss 2–40 Zeichen lang sein und darf nur Kleinbuchstaben, Ziffern und - enthalten.");
  if (PLUGIN_RESERVED_IDS.has(id))
    pluginError(`plugin.json: Feld "id" verwendet den reservierten Ordnernamen "${id}".`);
  const name = cleanText(input.name, "name", 80, true);
  const version = cleanText(input.version, "version", 20, true);
  if (!PLUGIN_VERSION_PATTERN.test(version)) pluginError("plugin.json: Feld \"version\" muss dem Format x.y.z folgen.");
  const description = cleanText(input.description, "description", 500);
  const author = cleanText(input.author, "author", 120);
  const permissionText = cleanText(input.permission, "permission", 80) || "settings.manage";
  if (permissionText !== "authenticated" && !(PERMISSIONS as string[]).includes(permissionText))
    pluginError(`plugin.json: Unbekannte Berechtigung "${permissionText}". Erlaubt ist eine vorhandene TEC-Station-Berechtigung oder "authenticated".`);
  const server = validateScriptPath(input.server, "server");
  const client = validateScriptPath(input.client, "client");
  const docs = validateHttpsUrl(input.docs, "docs");
  const repository = validateHttpsUrl(input.repository, "repository");
  return { id, name, version, description, author, permission: permissionText, server, client, docs, repository };
}

/** Normalize a zip-relative path and reject every traversal or hidden path. */
export function safePluginRelativePath(value: string, context = "Dateipfad"): string {
  const raw = String(value ?? "");
  if (!raw || raw.length > 160) pluginError(`${context} ist leer oder zu lang.`);
  if (raw.includes("\0") || raw.includes("\\")) pluginError(`${context} enthält unerlaubte Zeichen.`);
  if (raw.startsWith("/") || /^[a-zA-Z]:/.test(raw)) pluginError(`${context} muss relativ sein.`);
  const segments = raw.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") pluginError(`${context} enthält einen unerlaubten Pfadsegment.`);
    if (segment.startsWith(".") || segment === "__MACOSX") pluginError(`${context} enthält versteckte oder systemeigene Pfade.`);
    if (/[\u0000-\u001f\u007f<>:"|?*]/.test(segment)) pluginError(`${context} enthält unerlaubte Zeichen.`);
  }
  return segments.join("/");
}

export function allowedPluginFileExtension(path: string): boolean {
  const base = path.split("/").pop() || "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return false;
  return PLUGIN_FILE_EXTENSIONS.has(base.slice(dot + 1).toLowerCase());
}

export function allowedPluginAsset(path: string): boolean {
  const base = path.split("/").pop() || "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return false;
  return PLUGIN_ASSET_EXTENSIONS.has(base.slice(dot + 1).toLowerCase());
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipError(message: string): never {
  throw new Error(`Plugin-ZIP ungültig: ${message}`);
}

/** Parse and validate the files of a plugin ZIP without touching the filesystem. */
export function parsePluginZip(bytes: Uint8Array, limits: Partial<PluginZipLimits> = {}): PluginZipFile[] {
  const maxFiles = limits.maxFiles ?? DEFAULT_ZIP_LIMITS.maxFiles;
  const maxFileBytes = limits.maxFileBytes ?? DEFAULT_ZIP_LIMITS.maxFileBytes;
  const maxTotalBytes = limits.maxTotalBytes ?? DEFAULT_ZIP_LIMITS.maxTotalBytes;
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 22) zipError("Die Datei ist zu klein.");
  let eocd = -1;
  const earliest = Math.max(0, buf.length - 22 - 0xffff);
  for (let offset = buf.length - 22; offset >= earliest; offset -= 1) {
    if (buf.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) zipError("Zentralverzeichnis nicht gefunden.");
  const diskNumber = buf.readUInt16LE(eocd + 4);
  const centralDisk = buf.readUInt16LE(eocd + 6);
  const entriesOnDisk = buf.readUInt16LE(eocd + 8);
  const entryCount = buf.readUInt16LE(eocd + 10);
  const centralSize = buf.readUInt32LE(eocd + 12);
  const centralOffset = buf.readUInt32LE(eocd + 16);
  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entryCount) zipError("Mehrteilige Archive werden nicht unterstützt.");
  if (!entryCount) zipError("Das Archiv ist leer.");
  if (entryCount > maxFiles) zipError(`Zu viele Dateien (maximal ${maxFiles}).`);
  if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff)
    zipError("ZIP64-Archive werden nicht unterstützt.");
  if (centralOffset + centralSize > eocd) zipError("Zentralverzeichnis liegt außerhalb der Datei.");

  const files: PluginZipFile[] = [];
  const seen = new Set<string>();
  let offset = centralOffset;
  let declaredTotal = 0;
  try {
    for (let index = 0; index < entryCount; index += 1) {
      if (offset + 46 > eocd || buf.readUInt32LE(offset) !== 0x02014b50) zipError("Beschädigter Eintrag im Zentralverzeichnis.");
      const flags = buf.readUInt16LE(offset + 8);
      const method = buf.readUInt16LE(offset + 10);
      const crc = buf.readUInt32LE(offset + 16);
      const compressedSize = buf.readUInt32LE(offset + 20);
      const uncompressedSize = buf.readUInt32LE(offset + 24);
      const nameLength = buf.readUInt16LE(offset + 28);
      const extraLength = buf.readUInt16LE(offset + 30);
      const commentLength = buf.readUInt16LE(offset + 32);
      const startDisk = buf.readUInt16LE(offset + 34);
      const externalAttributes = buf.readUInt32LE(offset + 38);
      const localOffset = buf.readUInt32LE(offset + 42);
      const entryEnd = offset + 46 + nameLength + extraLength + commentLength;
      if (entryEnd > eocd) zipError("Beschädigter Dateiname im Zentralverzeichnis.");
      const rawName = buf.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
      offset = entryEnd;
      if (flags & 0x0001) zipError(`Verschlüsselte Einträge werden nicht unterstützt (${rawName}).`);
      if (startDisk !== 0) zipError("Mehrteilige Archive werden nicht unterstützt.");
      if (rawName.endsWith("/")) continue;
      if (method !== 0 && method !== 8) zipError(`Nicht unterstützte Komprimierung in ${rawName}.`);
      const unixMode = (externalAttributes >>> 16) & 0xffff;
      const fileType = unixMode & 0o170000;
      if (fileType === 0o120000) zipError(`Symbolische Links sind nicht erlaubt (${rawName}).`);
      if (fileType && fileType !== 0o100000 && fileType !== 0o040000)
        zipError(`Spezielle Dateitypen sind nicht erlaubt (${rawName}).`);
      let path: string;
      try {
        path = safePluginRelativePath(rawName, `Datei "${rawName}"`);
      } catch (error: any) {
        zipError(String(error?.message || error));
      }
      if (!allowedPluginFileExtension(path)) zipError(`Dateityp nicht erlaubt: ${path}`);
      const lower = path.toLowerCase();
      if (seen.has(lower)) zipError(`Doppelte Datei im Archiv: ${path}`);
      seen.add(lower);
      if (uncompressedSize > maxFileBytes) zipError(`${path} ist zu groß (maximal ${Math.round(maxFileBytes / 1024)} KB).`);
      declaredTotal += uncompressedSize;
      if (declaredTotal > maxTotalBytes) zipError("Das Archiv ist entpackt zu groß.");
      if (compressedSize > buf.length || localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50)
        zipError(`Lokaler Dateikopf fehlt (${path}).`);
      const localNameLength = buf.readUInt16LE(localOffset + 26);
      const localExtraLength = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      if (dataStart + compressedSize > buf.length) zipError(`Dateidaten liegen außerhalb des Archivs (${path}).`);
      const compressed = buf.subarray(dataStart, dataStart + compressedSize);
      let data: Buffer;
      if (method === 0) {
        if (compressedSize !== uncompressedSize) zipError(`Falsche Dateigröße (${path}).`);
        data = Buffer.from(compressed);
      } else {
        try {
          data = inflateRawSync(compressed, { maxOutputLength: uncompressedSize + 1 });
        } catch {
          zipError(`Datei ${path} konnte nicht entpackt werden.`);
        }
        if (data.length !== uncompressedSize) zipError(`Entpackte Größe stimmt nicht (${path}).`);
      }
      if (crc32(data) !== crc) zipError(`Prüfsumme stimmt nicht (${path}).`);
      files.push({ path, data });
    }
  } catch (error: any) {
    if (String(error?.message || "").startsWith("Plugin-ZIP ungültig:")) throw error;
    zipError(String(error?.message || error));
  }
  if (!files.length) zipError("Das Archiv enthält keine Dateien.");

  // Accept a ZIP created from a single wrapper folder: strip that one folder
  // when it contains plugin.json at its root.
  const hasRootManifest = files.some((entry) => entry.path === PLUGIN_MANIFEST_NAME);
  if (!hasRootManifest) {
    const topLevel = new Set(files.map((entry) => entry.path.split("/")[0]));
    if (topLevel.size === 1) {
      const wrapper = [...topLevel][0];
      if (files.some((entry) => entry.path === `${wrapper}/${PLUGIN_MANIFEST_NAME}`)) {
        for (const entry of files) entry.path = entry.path.slice(wrapper.length + 1);
      }
    }
  }
  if (!files.some((entry) => entry.path === PLUGIN_MANIFEST_NAME))
    zipError(`"${PLUGIN_MANIFEST_NAME}" muss im Wurzelverzeichnis des Archivs liegen.`);
  return files;
}

/** Parse a plugin ZIP and validate its manifest and referenced files. */
export function readPluginPackage(
  bytes: Uint8Array,
  limits: Partial<PluginZipLimits> = {},
): { manifest: PluginManifest; files: PluginZipFile[] } {
  const files = parsePluginZip(bytes, limits);
  const manifestEntry = files.find((entry) => entry.path === PLUGIN_MANIFEST_NAME)!;
  if (manifestEntry.data.length > PLUGIN_MANIFEST_MAX_BYTES) pluginError("plugin.json ist zu groß.");
  let raw: unknown;
  try {
    raw = JSON.parse(manifestEntry.data.toString("utf8"));
  } catch {
    pluginError("plugin.json ist kein gültiges JSON.");
  }
  const manifest = validatePluginManifest(raw);
  const byPath = new Map(files.map((entry) => [entry.path, entry]));
  if (manifest.server && !byPath.has(manifest.server)) pluginError(`plugin.json: Serverdatei "${manifest.server}" fehlt im Archiv.`);
  if (manifest.client && !byPath.has(manifest.client)) pluginError(`plugin.json: Clientdatei "${manifest.client}" fehlt im Archiv.`);
  return { manifest, files };
}

/** Write validated package files below destDir, enforcing the path boundary once more. */
export function extractPluginFiles(files: PluginZipFile[], destDir: string): void {
  const root = resolve(destDir);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  for (const entry of files) {
    const relative = safePluginRelativePath(entry.path);
    const target = resolve(root, relative);
    if (target !== root && !target.startsWith(root + sep)) pluginError(`Unerlaubter Zielpfad: ${entry.path}`);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    writeFileSync(target, entry.data, { mode: 0o600 });
  }
}
