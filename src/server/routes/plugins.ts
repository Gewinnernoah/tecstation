import { readFileSync } from "node:fs";
import { config } from "../config";
import { audit } from "../db";
import { bad, DEL, GET, POST } from "../http";
import { log } from "../logger";
import {
  clearFailedPackages,
  getActivePlugin,
  installPluginFromGithub,
  listPluginsForUser,
  pluginPermissionAllows,
  pluginStatus,
  PluginUpdateError,
  readPluginAsset,
  readPluginClient,
  removePlugin,
  runPluginUpdateCheck,
  scanPluginsNow,
  updatePluginFromGithub,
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

POST("/api/plugins/github", async (ctx) => {
  let body: any;
  try {
    body = await ctx.body();
  } catch {
    throw bad("Der GitHub-Link konnte nicht gelesen werden.", 400, "INVALID_BODY");
  }
  const link = typeof body?.url === "string" ? body.url.trim() : "";
  if (!link) throw bad("Bitte einen GitHub-Link angeben.", 400, "URL_REQUIRED");
  if (link.length > 500) throw bad("Der GitHub-Link ist zu lang (maximal 500 Zeichen).", 400, "URL_TOO_LONG");
  try {
    const result = await installPluginFromGithub(link, { actorId: ctx.user.id, ip: ctx.ip });
    log("info", "plugin installed from github via admin", {
      id: result.plugin.id,
      version: result.plugin.version,
      action: result.action,
      repo: result.release.repo,
      by: ctx.user.username,
    });
    return ctx.json({ ok: true, ...result, ...pluginStatus() });
  } catch (error: any) {
    const message = String(error?.message || error);
    const upstream = /GitHub ist nicht erreichbar|GitHub-Download fehlgeschlagen|Rate-Limit|HTTP \d+/.test(message);
    throw bad(message, upstream ? 502 : 400, upstream ? "GITHUB_ERROR" : "PLUGIN_INVALID");
  }
}, { permission: "settings.manage" });

POST("/api/plugins/check-updates", async (ctx) => {
  const results = await runPluginUpdateCheck({ actorId: ctx.user.id, ip: ctx.ip, automatic: false });
  for (const entry of results) {
    if (entry.status === "available") {
      log("info", "plugin update available; approval required", {
        id: entry.id,
        version: entry.latest_version || entry.tag,
        by: ctx.user.username,
      });
    }
  }
  return ctx.json({ ok: true, results, ...pluginStatus() });
}, { permission: "settings.manage" });

POST("/api/plugins/:id/update", async (ctx) => {
  let body: any = {};
  try {
    body = await ctx.body();
  } catch {
    body = {};
  }
  try {
    const result = await updatePluginFromGithub(ctx.params.id, {
      actorId: ctx.user.id,
      ip: ctx.ip,
      approved: body?.approve === true,
      expectedTag: typeof body?.tag === "string" ? body.tag : undefined,
      expectedAsset: typeof body?.asset === "string" ? body.asset : undefined,
      expectedDigest: typeof body?.digest === "string" ? body.digest : undefined,
    });
    if (result.status === "updated") {
      log("info", "plugin updated via admin with approval", {
        id: ctx.params.id,
        version: result.to_version,
        tag: result.tag,
        asset: result.asset,
        by: ctx.user.username,
      });
    }
    return ctx.json({ ok: result.status !== "error", result, ...pluginStatus() });
  } catch (error: any) {
    if (error instanceof PluginUpdateError) throw bad(error.message, error.status, error.code);
    const message = String(error?.message || error);
    if (message.includes("nicht gefunden")) throw bad(message, 404, "NOT_FOUND");
    throw bad(message, 400, "NO_SOURCE");
  }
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
