import { join, normalize, extname, resolve, sep } from "node:path";
import { mkdirSync } from "node:fs";
import { config } from "./config";

export class HttpError extends Error {
  status: number;
  code: string;
  details?: any;
  constructor(status: number, message: string, code = "ERROR", details?: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const bad = (message: string, status = 400, code = "BAD_REQUEST", details?: any) => new HttpError(status, message, code, details);

export type Ctx = {
  req: Request;
  url: URL;
  params: Record<string, string>;
  query: URLSearchParams;
  user: any | null;
  session: any | null;
  ip: string;
  origin: string;
  json: (data: any, status?: number, headers?: Record<string, string>) => Response;
  file: (body: BodyInit, name: string, type?: string) => Response;
  body: <T = any>() => Promise<T>;
};

export type Handler = (ctx: Ctx) => Response | Promise<Response>;

type RouteDef = {
  method: string;
  segments: string[];
  handler: Handler;
  auth: boolean;
  permission?: string;
  adminOnly?: boolean;
  label?: string;
  owner?: string;
};

const routes: RouteDef[] = [];

export function route(
  method: string,
  path: string,
  handler: Handler,
  opts: { auth?: boolean; permission?: string; adminOnly?: boolean; label?: string; owner?: string } = {}
) {
  const segments = path.split("/").filter(Boolean);
  routes.push({
    method: method.toUpperCase(),
    segments,
    handler,
    auth: opts.auth !== false,
    permission: opts.permission,
    adminOnly: opts.adminOnly,
    label: opts.label,
    owner: opts.owner,
  });
}

/** Remove every route registered by a plugin (used for unload and hot update). */
export function unregisterRoutes(owner: string) {
  for (let index = routes.length - 1; index >= 0; index -= 1) {
    if (routes[index].owner === owner) routes.splice(index, 1);
  }
}

export const GET = (p: string, h: Handler, o?: any) => route("GET", p, h, o);
export const POST = (p: string, h: Handler, o?: any) => route("POST", p, h, o);
export const PATCH = (p: string, h: Handler, o?: any) => route("PATCH", p, h, o);
export const PUT = (p: string, h: Handler, o?: any) => route("PUT", p, h, o);
export const DEL = (p: string, h: Handler, o?: any) => route("DELETE", p, h, o);

export function matchRoute(method: string, pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  for (const r of routes) {
    if (r.method !== method) continue;
    const hasTrailingWildcard = r.segments.length > 0 && r.segments[r.segments.length - 1] === "*";
    if (hasTrailingWildcard) {
      if (parts.length < r.segments.length - 1) continue;
    } else if (r.segments.length !== parts.length) {
      continue;
    }
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < r.segments.length; i++) {
      const seg = r.segments[i];
      if (seg === "*" && i === r.segments.length - 1) {
        params["*"] = parts.slice(i).map((part) => decodeURIComponent(part)).join("/");
        break;
      }
      if (seg.startsWith(":")) params[seg.slice(1)] = decodeURIComponent(parts[i]);
      else if (seg !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { route: r, params };
  }
  return null;
}

export function listRoutes() {
  return routes.map((r) => `${r.method} /${r.segments.join("/")}${r.adminOnly ? " [admin]" : r.permission ? ` [${r.permission}]` : ""}`);
}

/* ------------------------------------------------------------------ cookies */

export function sessionCookie(token: string, maxAgeSeconds: number, secure = false) {
  return `${config.sessionCookie}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Priority=High; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

export function clearSessionCookie(secure = false) {
  return `${config.sessionCookie}=; Path=/; HttpOnly; SameSite=Lax; Priority=High; Max-Age=0${secure ? "; Secure" : ""}`;
}

/* ------------------------------------------------------------------ helpers */

export function jsonResponse(data: any, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function clientIp(req: Request, socketAddress?: string | null): string {
  // Forwarded headers are client-controlled unless a trusted proxy overwrites
  // them. Without TEC_TRUST_PROXY only the real socket address is used.
  if (config.trustProxy) {
    const forwarded = req.headers.get("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0].trim() || "local";
    const real = req.headers.get("x-real-ip");
    if (real) return real.trim() || "local";
  }
  return socketAddress || "local";
}

/** Public origin of the request, honouring a trusted TLS-terminating proxy. */
export function requestOrigin(req: Request, url: URL): string {
  if (config.trustProxy) {
    const proto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim();
    const host =
      req.headers.get("x-forwarded-host")?.split(",")[0].trim() || req.headers.get("host") || url.host;
    if (proto === "http" || proto === "https") return `${proto}://${host}`;
  }
  return `${url.protocol}//${url.host}`;
}

export function isSecureRequest(req: Request, url: URL): boolean {
  return requestOrigin(req, url).startsWith("https:");
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".stl": "model/stl",
  ".obj": "text/plain; charset=utf-8",
  ".3mf": "application/vnd.ms-package.3dmanufacturing-3dmodel+xml",
  ".gcode": "text/plain; charset=utf-8",
};

export function mimeFor(path: string): string {
  return MIME[extname(path).toLowerCase()] || "application/octet-stream";
}

export async function serveStatic(pathname: string): Promise<Response> {
  let rel = pathname.replace(/^\/+/, "");
  // Version 2 of the interface uses the same app code with its own stylesheet.
  if (!rel || rel.endsWith("/")) rel = `${rel}index.html`;
  const safe = normalize(rel).replace(/^(\.\.[/\\])+/, "");
  if (safe.includes("..") || safe.startsWith(sep)) return new Response("Nicht gefunden", { status: 404 });
  const shared = /^shared[\\/]/.test(safe);
  const baseDir = shared ? join(config.root, "src", "shared") : config.webDir;
  const relative = shared ? safe.slice("shared/".length) : safe;
  const filePath = resolve(baseDir, relative);
  if (filePath !== baseDir && !filePath.startsWith(baseDir + sep))
    return new Response("Nicht gefunden", { status: 404 });
  let file = Bun.file(filePath);
  if (!(await file.exists())) {
    if (!shared && !extname(safe)) {
      file = Bun.file(join(config.webDir, "index.html"));
      if (!(await file.exists())) return new Response("Nicht gefunden", { status: 404 });
    } else {
      return new Response("Nicht gefunden", { status: 404 });
    }
  }
  return new Response(file, {
    headers: {
      "content-type": mimeFor(filePath),
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
    },
  });
}

/** Reject an upload early when the declared body size already exceeds a route limit. */
export function requestBodyTooLarge(req: Request, maxBytes: number): boolean {
  const raw = req.headers.get("content-length");
  if (raw === null) return false;
  const length = Number(raw);
  return Number.isFinite(length) && length > maxBytes;
}

export async function parseForm(req: Request): Promise<{ fields: Record<string, any>; files: { field: string; file: File }[] }> {
  const form = await req.formData();
  const fields: Record<string, any> = {};
  const files: { field: string; file: File }[] = [];
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") fields[key] = value;
    else files.push({ field: key, file: value as File });
  }
  return { fields, files };
}

/** Parse a multipart form with a hard byte limit that also covers chunked uploads without Content-Length. */
export async function parseFormLimited(
  req: Request,
  maxBytes: number,
  tooLargeMessage = "Die Datei ist zu groß."
): Promise<{ fields: Record<string, any>; files: { field: string; file: File }[] }> {
  if (requestBodyTooLarge(req, maxBytes)) throw bad(tooLargeMessage, 413, "FILE_TOO_LARGE");
  const contentType = req.headers.get("content-type") || "";
  const reader = req.body?.getReader();
  if (!reader) throw bad("Die Datei konnte nicht gelesen werden.", 400, "INVALID_UPLOAD");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw bad(tooLargeMessage, 413, "FILE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw bad("Die Datei konnte nicht gelesen werden.", 400, "INVALID_UPLOAD");
  }
  let form: FormData;
  try {
    form = await new Response(Buffer.concat(chunks), { headers: { "content-type": contentType } }).formData();
  } catch {
    throw bad("Die Datei konnte nicht gelesen werden.", 400, "INVALID_UPLOAD");
  }
  const fields: Record<string, any> = {};
  const files: { field: string; file: File }[] = [];
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") fields[key] = value;
    else files.push({ field: key, file: value as File });
  }
  return { fields, files };
}

/* --------------------------------------------------------------- file store */

export function hasImageSignature(bytes: Uint8Array, ext: string): boolean {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  const u32be = (offset: number) => ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
  const u32le = (offset: number) => (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  const u16be = (offset: number) => (bytes[offset] << 8) | bytes[offset + 1];
  if (ext === "png") {
    if (bytes.length < 33 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47 ||
      bytes[4] !== 0x0d || bytes[5] !== 0x0a || bytes[6] !== 0x1a || bytes[7] !== 0x0a) return false;
    let offset = 8;
    let sawHeader = false;
    while (offset + 12 <= bytes.length) {
      const length = u32be(offset);
      const type = ascii(offset + 4, offset + 8);
      const end = offset + 12 + length;
      if (end > bytes.length) return false;
      if (!sawHeader) {
        if (type !== "IHDR" || length !== 13) return false;
        const width = u32be(offset + 8);
        const height = u32be(offset + 12);
        if (!width || !height || width > 20000 || height > 20000) return false;
        sawHeader = true;
      }
      if (type === "IEND") return sawHeader;
      offset = end;
    }
    return false;
  }
  if (ext === "jpg" || ext === "jpeg") {
    if (bytes.length < 32 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return false;
    if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return false;
    let offset = 2;
    let sawFrame = false;
    while (offset + 3 < bytes.length) {
      if (bytes[offset] !== 0xff) return false;
      let marker = bytes[offset + 1];
      while (marker === 0xff) {
        offset += 1;
        marker = bytes[offset + 1];
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (marker === 0xd9) break;
      if (offset + 4 > bytes.length) return false;
      const length = u16be(offset + 2);
      if (length < 2 || offset + 2 + length > bytes.length) return false;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (length < 7) return false;
        const height = u16be(offset + 5);
        const width = u16be(offset + 7);
        if (!width || !height) return false;
        sawFrame = true;
        break;
      }
      offset += 2 + length;
    }
    return sawFrame && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  }
  if (ext === "webp") {
    if (bytes.length < 20 || ascii(0, 4) !== "RIFF" || ascii(8, 12) !== "WEBP") return false;
    const riffSize = u32le(4);
    if (riffSize < 12 || 8 + riffSize > bytes.length) return false;
    const fourcc = ascii(12, 16);
    const chunkSize = u32le(16);
    if (!["VP8 ", "VP8L", "VP8X"].includes(fourcc)) return false;
    if (chunkSize < 2 || 20 + chunkSize > 8 + riffSize) return false;
    if (fourcc === "VP8X") return bytes.length >= 30 && chunkSize >= 10;
    if (fourcc === "VP8L") return chunkSize >= 5 && bytes[20] === 0x2f;
    if (bytes.length < 30 || chunkSize < 10) return false;
    return bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a &&
      ((bytes[26] | (bytes[27] << 8)) & 0x3fff) > 0 && ((bytes[28] | (bytes[29] << 8)) & 0x3fff) > 0;
  }
  return false;
}

export function safeFileName(name: string): string {
  return String(name || "file")
    .replace(/[^\w.\-]+/g, "_")
    .replace(/_{2,}/g, "_")
    .slice(0, 120);
}

export type SavedUpload = {
  file: string;
  name: string;
  mime: string;
  size: number;
  ext: string;
};

export async function saveUpload(
  blob: File | Blob,
  subdir: string,
  opts: { name?: string; allowed?: string[]; maxBytes?: number } = {}
): Promise<SavedUpload> {
  const original = opts.name || (blob instanceof File ? blob.name : "upload.bin");
  const ext = extname(original).toLowerCase().replace(".", "");
  if (opts.allowed && opts.allowed.length && !opts.allowed.includes(ext)) {
    throw bad(`Dateityp .${ext || "?"} wird nicht unterstützt. Erlaubt: ${opts.allowed.join(", ")}`, 415, "UNSUPPORTED_TYPE");
  }
  const size = blob.size;
  const max = opts.maxBytes ?? config.maxUploadBytes;
  if (size <= 0) throw bad("Die Datei ist leer.", 400, "EMPTY_FILE");
  if (size > max) throw bad(`Die Datei ist zu groß (maximal ${Math.round(max / 1024 / 1024)} MB).`, 413, "FILE_TOO_LARGE");
  const dir = join(config.uploadDir, subdir);
  mkdirSync(dir, { recursive: true });
  const stored = `${crypto.randomUUID()}${ext ? "." + ext : ""}`;
  await Bun.write(join(dir, stored), blob);
  return {
    file: `uploads/${subdir}/${stored}`,
    name: safeFileName(original),
    mime: blob.type || mimeFor(original),
    size,
    ext,
  };
}

export async function serveStoredFile(rel: string): Promise<Response> {
  const safe = normalize(rel).replace(/\\/g, "/").replace(/^(\.\.[/\\])+/, "");
  if (safe.includes("..") || safe.startsWith(sep)) return new Response("Nicht gefunden", { status: 404 });
  // Never serve the database, vault key, backups, logs or legacy signatures.
  // Only user uploads are valid file store entries.
  if (!safe.startsWith("uploads/"))
    return new Response("Nicht gefunden", { status: 404 });
  const filePath = resolve(config.dataDir, safe);
  if (!filePath.startsWith(config.dataDir + sep)) return new Response("Nicht gefunden", { status: 404 });
  const file = Bun.file(filePath);
  if (!(await file.exists())) return new Response("Nicht gefunden", { status: 404 });
  const filename = safeFileName(filePath.split(/[/\\]/).pop() || "file");
  return new Response(file, {
    headers: {
      "content-type": mimeFor(filePath),
      "cache-control": "private, max-age=120",
      "x-content-type-options": "nosniff",
      // SVG is an active document; force downloads so a crafted attachment
      // cannot run in the application's origin. It still renders inside <img>,
      // where scripts never execute.
      "content-disposition": `${extname(filePath).toLowerCase() === ".svg" ? "attachment" : "inline"}; filename="${filename}"`,
    },
  });
}

/* -------------------------------------------------------------- rate limit */

const buckets = new Map<string, { count: number; resetAt: number }>();

// A public endpoint can otherwise grow this map without bound. Expired
// buckets are disposable, and a hard cap keeps a burst of unique keys from
// exhausting memory.
const rateLimitCleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.resetAt < now) buckets.delete(key);
}, 60_000);
(rateLimitCleanup as any).unref?.();

export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const t = Date.now();
  if (buckets.size > 50_000) {
    for (const staleKey of buckets.keys()) {
      buckets.delete(staleKey);
      if (buckets.size <= 25_000) break;
    }
  }
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < t) {
    buckets.set(key, { count: 1, resetAt: t + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= max;
}

export function sameOrigin(req: Request): boolean {
  // Modern browsers mark cross-site requests even when an older client omits
  // Origin. "none" is a user-initiated navigation and is safe to accept.
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site" || fetchSite === "same-site") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const o = new URL(origin);
    const expected = new URL(requestOrigin(req, new URL(req.url)));
    return o.protocol === expected.protocol && o.host === expected.host;
  } catch {
    return false;
  }
}

export function csvResponse(rows: Record<string, any>[], filename: string, columns?: string[]): Response {
  const headers = columns?.length ? columns : rows.length ? Object.keys(rows[0]) : [];
  const escape = (v: any) => {
    const s = v === null || v === undefined ? "" : String(v);
    // A cell that starts with a formula marker would be executed by
    // spreadsheet software. Plain signed numbers stay numeric so exports do
    // not turn real measurements into text.
    const numeric = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(s.trim());
    const neutralized = !numeric && /^[\s]*[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[";\n\r]/.test(neutralized) ? `"${neutralized.replace(/"/g, '""')}"` : neutralized;
  };
  const lines = [headers.join(";"), ...rows.map((r) => headers.map((h) => escape(r[h])).join(";"))];
  return new Response("\uFEFF" + lines.join("\r\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
