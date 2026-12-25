const DEFAULT_PORT = 8787;

/**
 * Keep the proxy request inside the local server even behind a reverse proxy,
 * where ctx.origin is the public HTTPS address. The port and bind host mirror
 * the server configuration (PORT/HOST); wildcard binds use loopback.
 */
function internalOrigin() {
  const rawPort = process.env.PORT ? Number(process.env.PORT) : DEFAULT_PORT;
  const port = Number.isFinite(rawPort) ? Math.min(65535, Math.max(1, Math.trunc(rawPort))) : DEFAULT_PORT;
  let host = String(process.env.HOST || "127.0.0.1").trim();
  if (!host || host === "0.0.0.0" || host === "::" || host === "[::]") host = "127.0.0.1";
  if (host.includes(":") && !host.startsWith("[")) host = `[${host}]`;
  return `http://${host}:${port}`;
}

/**
 * The monitoring page is a plugin, while rooms, floor plans, the dashboard,
 * analytics, insights and the network scheduler keep using the core tables
 * and `/api/facilities/monitor`. This narrow read-only proxy keeps the page
 * inside the plugin permission check.
 */
export default function activate(api) {
  const localOrigin = internalOrigin();

  api.get("/proxy/monitor", async (ctx) => {
    const headers = new Headers();
    const cookie = ctx.req.headers.get("cookie");
    if (cookie) headers.set("cookie", cookie);
    const accept = ctx.req.headers.get("accept");
    if (accept) headers.set("accept", accept);
    // Match the internal request origin for the core same-origin check. Keep
    // the original client address for audit logs when the core trusts proxies.
    headers.set("origin", localOrigin);
    if (ctx.ip) headers.set("x-forwarded-for", String(ctx.ip));
    try {
      const upstream = await fetch(`${localOrigin}/api/facilities/monitor`, {
        method: "GET",
        headers,
        redirect: "manual",
      });
      const outHeaders = new Headers();
      for (const name of ["content-type", "cache-control"]) {
        const value = upstream.headers.get(name);
        if (value) outHeaders.set(name, value);
      }
      if (upstream.status === 204 || upstream.status === 304) {
        return new Response(null, { status: upstream.status, headers: outHeaders });
      }
      return new Response(await upstream.arrayBuffer(), { status: upstream.status, headers: outHeaders });
    } catch (error) {
      api.log("error", "Überwachungs-API nicht erreichbar", { error: String(error?.message || error) });
      return ctx.json({ error: "Überwachungs-API nicht erreichbar." }, 502);
    }
  });
}
