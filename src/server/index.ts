import { backupPassphraseFileIssue, config, ensureDirs } from "./config";
import "./db";
import { db, can, getSetting } from "./db";
import { ensureBaseData } from "./seed";
import { resolveSession, publicUser } from "./auth";
import {
  HttpError,
  clearSessionCookie,
  clientIp,
  isSecureRequest,
  jsonResponse,
  matchRoute,
  requestOrigin,
  safeFileName,
  sameOrigin,
  serveStatic,
  serveStoredFile,
  type Ctx,
} from "./http";
import { hub, type ClientData } from "./realtime";
import { startScheduler, stopScheduler } from "./scheduler";
import { protectLegacyBackupKeys } from "./backup-verification";
import { log, tailLogs } from "./logger";
import { canAccessStoredFile } from "./file-access";
import { metricsAuthorized, recordHttpRequest, renderMetrics } from "./metrics";
import { getUpdateSettings, isServiceSupervised, updateConfigurationIssues } from "./update-format";

import "./routes/auth";
import "./routes/inventory";
import "./routes/lending";
import "./routes/tickets";
import "./routes/prints";
import "./routes/facilities";
import "./routes/insights";
import "./routes/content";
import "./routes/event-routes";
import "./routes/task-routes";
import "./routes/maintenance";
import "./routes/backup";
import "./routes/user-privacy";
import "./routes/admin";
import "./routes/vault";
import "./routes/personal-calendar";
import "./routes/workspace";
import "./routes/plugins";
import { initializePlugins, shutdownPlugins, stopPluginWatcher } from "./plugins";

ensureDirs();
ensureBaseData();
await initializePlugins();

const backupKeyMigration = protectLegacyBackupKeys();
if (backupKeyMigration.protected)
  log("info", "legacy backup keys encrypted", { count: backupKeyMigration.protected });
if (backupKeyMigration.failed)
  log("error", "legacy backup keys could not be encrypted", { count: backupKeyMigration.failed });

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "SAMEORIGIN",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "x-permitted-cross-domain-policies": "none",
  "referrer-policy": "same-origin",
      "permissions-policy": "camera=(self), microphone=(), geolocation=()",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
};

function withHeaders(res: Response, secure = false): Response {
  try {
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
      if (!res.headers.has(key)) res.headers.set(key, value);
    }
    if (secure && !res.headers.has("strict-transport-security"))
      res.headers.set("strict-transport-security", "max-age=31536000");
  } catch {
    /* immutable headers */
  }
  return res;
}

function healthResponse(): Response {
  let databaseOk = false;
  try {
    databaseOk = Boolean(db.query("SELECT 1 AS ok").get());
  } catch (error) {
    log("error", "health check database failure", { error: String(error) });
  }
  return jsonResponse(
    {
      ok: databaseOk,
      status: databaseOk ? "ok" : "degraded",
      database: databaseOk ? "ok" : "error",
      version: config.version,
      uptime_seconds: Math.round(process.uptime()),
      time: Date.now(),
    },
    databaseOk ? 200 : 503
  );
}

async function handleApi(req: Request, url: URL, ip: string): Promise<Response> {
  let match: ReturnType<typeof matchRoute>;
  try {
    match = matchRoute(req.method, url.pathname);
  } catch {
    return jsonResponse({ error: "Ungültige Anfrage.", code: "INVALID_URL" }, 400);
  }
  if (!match) return jsonResponse({ error: "Nicht gefunden.", code: "NOT_FOUND" }, 404);

  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !sameOrigin(req)) {
    return jsonResponse({ error: "Anfrage von einer anderen Website blockiert.", code: "CROSS_ORIGIN" }, 403);
  }

  const sessionInfo = resolveSession(req);
  const user = sessionInfo && "user" in sessionInfo ? sessionInfo.user : null;

  if (match.route.auth !== false && !user) {
    const reason = sessionInfo && "reason" in sessionInfo ? sessionInfo.reason : "UNAUTHENTICATED";
    return jsonResponse(
      {
        error:
          reason === "expired"
            ? "Ihre Sitzung ist wegen Inaktivität abgelaufen. Bitte melden Sie sich erneut an."
            : reason === "inactive"
              ? "Dieses Konto wurde deaktiviert."
              : "Bitte melden Sie sich an.",
        code: reason === "expired" ? "SESSION_EXPIRED" : "UNAUTHENTICATED",
      },
      401,
      { "set-cookie": clearSessionCookie(isSecureRequest(req, url)) }
    );
  }

  if (match.route.adminOnly && user && user.role !== "admin") {
    return jsonResponse({ error: "Nur Administratorinnen und Administratoren dürfen diese Aktion ausführen.", code: "ADMIN_REQUIRED" }, 403);
  }

  if (match.route.permission && user && !can(user, match.route.permission)) {
    return jsonResponse({ error: "Für diese Aktion fehlt die Berechtigung.", code: "FORBIDDEN" }, 403);
  }

  const ctx: Ctx = {
    req,
    url,
    params: match.params,
    query: url.searchParams,
    user,
    session: sessionInfo && "session" in sessionInfo ? sessionInfo.session : null,
    ip,
    origin: requestOrigin(req, url),
    json: (data, status = 200, headers) => jsonResponse(data, status, headers),
    file: (body, name, type = "application/octet-stream") =>
      new Response(body, {
        headers: {
          "content-type": type,
          "content-disposition": `inline; filename="${safeFileName(name)}"`,
          "cache-control": "private, no-store",
        },
      }),
    body: async <T = any>() => {
      const length = Number(req.headers.get("content-length") || 0);
      if (Number.isFinite(length) && length > config.maxJsonBytes) throw new HttpError(413, "Die Anfrage ist zu groß.", "TOO_LARGE");
      let text = "";
      if (req.body) {
        // Read the stream in chunks so a chunked request without a
        // Content-Length header can never buffer more than the JSON limit.
        const reader = req.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value?.byteLength) continue;
          total += value.byteLength;
          if (total > config.maxJsonBytes) {
            try {
              await reader.cancel();
            } catch {
              /* body already closed */
            }
            throw new HttpError(413, "Die Anfrage ist zu groß.", "TOO_LARGE");
          }
          chunks.push(value);
        }
        if (chunks.length) text = new TextDecoder().decode(Buffer.concat(chunks));
      }
      if (!text) return {} as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new HttpError(400, "Ungültige Anfrage.", "INVALID_JSON");
      }
    },
  };

  try {
    return await match.route.handler(ctx);
  } catch (err: any) {
    if (err instanceof HttpError) {
      return jsonResponse({ error: err.message, code: err.code, details: err.details }, err.status);
    }
    if (err?.status && typeof err.status === "number") {
      return jsonResponse({ error: err.message || "Die Anfrage ist fehlgeschlagen.", code: err.code || "ERROR" }, err.status);
    }
    const isSqlite = String(err?.message || "").includes("SQLITE");
    const requestId = crypto.randomUUID();
    log("error", `API error ${req.method} ${url.pathname}`, {
      request_id: requestId,
      error: String(err?.message || err),
      stack: isSqlite ? undefined : String(err?.stack || "").split("\n").slice(0, 8).join(" | "),
      user: user?.username,
      ip,
    });
    return jsonResponse(
      {
        error: isSqlite
          ? "Beim Zugriff auf die Datenbank ist ein Fehler aufgetreten. Details stehen im Serverprotokoll."
          : "Unerwarteter Serverfehler. Details stehen im Serverprotokoll.",
        code: "SERVER_ERROR",
        request_id: requestId,
      },
      500
    );
  }
}

async function handleRequest(req: Request, srv: any): Promise<Response | undefined> {
  const url = new URL(req.url);
  const secure = isSecureRequest(req, url);
  const ip = clientIp(req, srv.requestIP(req)?.address);

  if (url.pathname === "/ws") {
    // WebSocket handshakes are not covered by SameSite cookie rules in every
    // browser, so reject cross-origin upgrades explicitly.
    if (!sameOrigin(req))
      return withHeaders(new Response("Nicht erlaubt", { status: 403 }), secure);
    const info = resolveSession(req);
    if (!info || !("user" in info))
      return withHeaders(new Response("Anmeldung erforderlich", { status: 401 }), secure);
    const upgraded = srv.upgrade(req, { data: {} });
    return upgraded ? undefined : new Response("Verbindungsaufbau fehlgeschlagen", { status: 400 });
  }

  if (url.pathname.toLowerCase().startsWith("/assets/plans/")) {
    // Default floor plans are members-only, just like uploaded plans.
    if (!["GET", "HEAD"].includes(req.method))
      return withHeaders(new Response("Methode nicht erlaubt", { status: 405 }), secure);
    const info = resolveSession(req);
    if (!info || !("user" in info))
      return withHeaders(new Response("Anmeldung erforderlich", { status: 401 }), secure);
    if (!can(info.user, "members.view"))
      return withHeaders(new Response("Nicht gefunden", { status: 404 }), secure);
  }

  if (url.pathname.startsWith("/files/")) {
    const info = resolveSession(req);
    if (!info || !("user" in info))
      return withHeaders(new Response("Anmeldung erforderlich", { status: 401 }), secure);
    if (!["GET", "HEAD"].includes(req.method))
      return withHeaders(new Response("Methode nicht erlaubt", { status: 405 }), secure);
    const stored = url.pathname.slice("/files/".length);
    // A session is not an authorization: each file belongs to a record and
    // is only served to people who may read that record.
    if (!canAccessStoredFile(info.user, stored))
      return withHeaders(new Response("Nicht gefunden", { status: 404 }), secure);
    return withHeaders(await serveStoredFile(stored), secure);
  }

  if (url.pathname === "/metrics") {
    if (!["GET", "HEAD"].includes(req.method))
      return withHeaders(new Response("Methode nicht erlaubt", { status: 405 }), secure);
    if (!config.metricsToken)
      return withHeaders(new Response("Nicht gefunden", { status: 404 }), secure);
    if (!metricsAuthorized(req))
      return withHeaders(new Response("Nicht autorisiert", { status: 401, headers: { "www-authenticate": "Bearer" } }), secure);
    const body = renderMetrics();
    return withHeaders(
      new Response(req.method === "HEAD" ? null : body, {
        status: 200,
        headers: { "content-type": "text/plain; version=0.0.4; charset=utf-8", "cache-control": "no-store" },
      }),
      secure
    );
  }

  if (url.pathname.startsWith("/api/")) {
    return withHeaders(await handleApi(req, url, ip), secure);
  }

  if (url.pathname === "/healthz" || url.pathname === "/readyz") {
    return withHeaders(healthResponse(), secure);
  }

  if (!["GET", "HEAD"].includes(req.method)) {
    return withHeaders(new Response("Methode nicht erlaubt", { status: 405 }), secure);
  }

  return withHeaders(await serveStatic(url.pathname), secure);
}

const server = Bun.serve<ClientData>({
  hostname: config.host,
  port: config.port,
  maxRequestBodySize: config.maxUploadBytes + 2 * 1024 * 1024,
  async fetch(req, srv) {
    const startedAt = performance.now();
    let statusCode = 500;
    try {
      const response = await handleRequest(req, srv);
      statusCode = response?.status ?? 101;
      return response;
    } finally {
      recordHttpRequest(performance.now() - startedAt, statusCode);
    }
  },
  error(error) {
    log("error", "unhandled server error", {
      error: String((error as any)?.stack || error),
    });
    return withHeaders(
      jsonResponse(
        {
          error: "Unerwarteter Serverfehler. Einzelheiten stehen im Serverprotokoll.",
          code: "SERVER_ERROR",
        },
        500
      )
    );
  },
  websocket: {
    idleTimeout: 255,
    open(ws) {
      hub.add(ws);
      ws.send(JSON.stringify({ type: "hello", payload: { connected: true, at: Date.now() } }));
    },
    message(ws, raw) {
      if (String(raw) === "ping") ws.send(JSON.stringify({ type: "pong", at: Date.now() }));
    },
    close(ws) {
      hub.remove(ws);
    },
  },
});

if (config.isProduction) {
  try {
    if (!config.backupPassphrase)
      log("warn", "TEC_BACKUP_PASSPHRASE is not set; scheduled backups will not contain a restorable vault key");
  } catch (error) {
    log("error", "backup passphrase file could not be read", { error: String(error) });
  }
  const passphraseFileProblem = backupPassphraseFileIssue();
  if (passphraseFileProblem) log("warn", passphraseFileProblem);
  if (config.vaultKeyFromEnv)
    log("warn", "TEC_VAULT_KEY is set; unset it for normal operation so the file key in the data directory stays authoritative");
  if (!config.metricsToken)
    log("info", "TEC_METRICS_TOKEN is not set; /metrics is disabled");
  const updateIssueList = updateConfigurationIssues();
  if (updateIssueList.length)
    log("warn", "update configuration incomplete", { issues: updateIssueList });
  if (getUpdateSettings().auto && !isServiceSupervised())
    log("warn", "TEC_UPDATE_AUTO is set but the server was not started by tools/service.ts; automatic updates are inactive");
  if (!config.trustProxy && !["127.0.0.1", "localhost", "::1"].includes(config.host)) {
    log("warn", "listening beyond loopback without TEC_TRUST_PROXY; forwarded headers and Secure cookies are disabled");
  }
}

startScheduler();

log("info", `${config.appName} listening`, {
  url: `http://${config.host}:${config.port}`,
  data: config.dataDir,
  version: config.version,
});

console.log(`
  ┌────────────────────────────────────────────────────────┐
  │  TEC Station ${config.version.padEnd(41)}│
  │  Inventory · Lending · 3D print · Support · Monitoring  │
  ├────────────────────────────────────────────────────────┤
  │  http://${config.host}:${String(config.port).padEnd(44)}│
  │  data: ${config.dataDir.slice(-48).padEnd(48)}│
  └────────────────────────────────────────────────────────┘
`);

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  log("info", `shutting down (${signal})`, { exit_code: exitCode });
  stopPluginWatcher();
  stopScheduler();

  // Do not let a hung socket block a service restart indefinitely.
  const forceExit = setTimeout(() => process.exit(exitCode || 1), 5000);
  forceExit.unref?.();

  try {
    // Stop accepting requests and let in-flight responses finish. The force
    // timer above bounds the wait for stuck or idle WebSocket connections.
    await server.stop();
  } catch (error) {
    log("warn", "error while stopping HTTP server", { error: String(error) });
  }
  try {
    await shutdownPlugins();
  } catch (error) {
    log("warn", "error while stopping plugins", { error: String(error) });
  }
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  } catch (error) {
    log("warn", "error while closing database", { error: String(error) });
  }

  clearTimeout(forceExit);
  process.exit(exitCode);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("uncaughtException", (err) => {
  log("error", "uncaught exception", { error: String(err?.stack || err) });
  // Continuing after an uncaught exception risks serving from corrupt state.
  void shutdown("uncaughtException", 1);
});
process.on("unhandledRejection", (reason) => {
  log("error", "unhandled rejection", { error: String(reason) });
});
