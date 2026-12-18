import { readFileSync } from "node:fs";
import { config } from "../config";
import { audit } from "../db";
import { bad, DEL, GET, POST } from "../http";
import { log } from "../logger";
import {
  clearFailedPackages,
  getActivePlugin,
  installUploadedPlugin,
  listPluginsForUser,
  pluginPermissionAllows,
  pluginStatus,
  readPluginAsset,
  readPluginClient,
  removePlugin,
  scanPluginsNow,
} from "../plugins";

/** UI plugins available to the signed-in user. */
GET("/api/plugins/ui", async (ctx) => {
  return ctx.json({
    plugins: listPluginsForUser(ctx.user).filter((plugin) => plugin.has_client),
  });
});

GET("/api/plugins/:id/client.js", async (ctx) => {
  const client = readPluginClient(ctx.params.id);
  const record = getActivePlugin(ctx.params.id);
  if (!client || !record) throw bad("Erweiterung nicht gefunden.", 404, "NOT_FOUND");
  if (!pluginPermissionAllows(record.manifest, ctx.user))
    throw bad("Für diese Erweiterung fehlt die Berechtigung.", 403, "FORBIDDEN");
  const etag = `"${client.etag}"`;
  if (ctx.req.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: { etag, "cache-control": "private, no-cache" } });
  }
  const data = readFileSync(client.path);
  return new Response(data, {
    status: 200,
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "private, no-cache",
      "x-content-type-options": "nosniff",
      etag,
    },
  });
});

GET("/api/plugins/:id/assets/*", async (ctx) => {
  const record = getActivePlugin(ctx.params.id);
  if (!record) throw bad("Erweiterung nicht gefunden.", 404, "NOT_FOUND");
  if (!pluginPermissionAllows(record.manifest, ctx.user))
    throw bad("Für diese Erweiterung fehlt die Berechtigung.", 403, "FORBIDDEN");
  const asset = readPluginAsset(ctx.params.id, ctx.params["*"] || "");
  if (!asset) throw bad("Datei nicht gefunden.", 404, "NOT_FOUND");
  return new Response(Bun.file(asset.path), {
    status: 200,
    headers: {
      "content-type": asset.mime,
      "cache-control": "private, max-age=120",
      "x-content-type-options": "nosniff",
      "content-disposition": "inline",
    },
  });
});

/* ------------------------------------------------------------ administration */

GET("/api/plugins", async (ctx) => {
  return ctx.json({
    ...pluginStatus(),
    scan_seconds: config.pluginScanSeconds,
    max_bytes: config.pluginMaxBytes,
  });
}, { permission: "settings.manage" });

POST("/api/plugins/upload", async (ctx) => {
  const contentType = ctx.req.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data")) throw bad("Bitte eine .zip-Datei als Formular-Upload senden.", 400, "INVALID_UPLOAD");
  let form: FormData;
  try {
    form = await ctx.req.formData();
  } catch {
    throw bad("Der Upload konnte nicht gelesen werden.", 400, "INVALID_UPLOAD");
  }
  let file: File | null = null;
  for (const value of form.values()) {
    if (value instanceof File) {
      file = value;
      break;
    }
  }
  if (!file || !file.name) throw bad("Bitte eine Plugin-ZIP-Datei auswählen.", 400, "FILE_REQUIRED");
  if (!/\.zip$/i.test(file.name)) throw bad("Erweiterungen müssen als .zip-Datei hochgeladen werden.", 415, "UNSUPPORTED_TYPE");
  if (file.size <= 0) throw bad("Die Datei ist leer.", 400, "EMPTY_FILE");
  if (file.size > config.pluginMaxBytes)
    throw bad(`Die Datei ist zu groß (maximal ${Math.round(config.pluginMaxBytes / 1024 / 1024)} MB).`, 413, "FILE_TOO_LARGE");
  let plugin: { id: string; version: string; name: string };
  let action: "installed" | "updated";
  try {
    const result = await installUploadedPlugin(file.name, new Uint8Array(await file.arrayBuffer()));
    plugin = result.plugin;
    action = result.action;
  } catch (error: any) {
    throw bad(String(error?.message || error), 400, "PLUGIN_INVALID");
  }
  audit(ctx.user.id, "plugin.installed", "plugin", plugin.id, {
    version: plugin.version,
    action,
    source: "upload",
    file: file.name,
  }, ctx.ip);
  log("info", "plugin uploaded via admin", { id: plugin.id, version: plugin.version, action, by: ctx.user.username });
  return ctx.json({ ok: true, plugin, action, ...pluginStatus() });
}, { permission: "settings.manage" });

POST("/api/plugins/rescan", async (ctx) => {
  const result = await scanPluginsNow({ requireStable: false });
  audit(ctx.user.id, "plugin.rescan", "plugin", null, {
    installed: result.installed.length,
    failed: result.failed.length,
  }, ctx.ip);
  return ctx.json({ ok: true, ...result, ...pluginStatus() });
}, { permission: "settings.manage" });

DEL("/api/plugins/failed", async (ctx) => {
  const removed = clearFailedPackages();
  audit(ctx.user.id, "plugin.failed_cleared", "plugin", null, { files: removed }, ctx.ip);
  return ctx.json({ ok: true, removed, ...pluginStatus() });
}, { permission: "settings.manage" });

DEL("/api/plugins/:id", async (ctx) => {
  const record = getActivePlugin(ctx.params.id);
  try {
    await removePlugin(ctx.params.id);
  } catch (error: any) {
    const message = String(error?.message || error);
    if (message.includes("nicht gefunden")) throw bad(message, 404, "NOT_FOUND");
    throw bad(message, 400, "PLUGIN_REMOVE_FAILED");
  }
  audit(ctx.user.id, "plugin.removed", "plugin", ctx.params.id, {
    version: record?.manifest.version || null,
  }, ctx.ip);
  log("info", "plugin removed via admin", { id: ctx.params.id, by: ctx.user.username });
  return ctx.json({ ok: true, ...pluginStatus() });
}, { permission: "settings.manage" });
