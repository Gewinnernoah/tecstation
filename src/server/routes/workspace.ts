import { now, q, uid } from "../db";
import { bad, DEL, GET, POST, type Ctx } from "../http";
import { audit } from "../db";

const SCOPES = new Set(["inventory", "tickets", "tasks", "events", "loans", "prints"]);
const MAX_VIEWS = 20;

function assertScope(value: any): string {
  const scope = String(value || "").trim().toLowerCase();
  if (!SCOPES.has(scope)) throw bad("Unbekannter Bereich für gespeicherte Ansichten.", 400, "INVALID_SCOPE");
  return scope;
}

function viewRow(row: any) {
  return {
    id: row.id,
    scope: row.scope,
    name: row.name,
    query: row.query || "",
    created_at: row.created_at,
  };
}

/* ------------------------------------------------------------ saved views */

GET("/api/saved-views", async (ctx: Ctx) => {
  const scope = ctx.query.get("scope") ? assertScope(ctx.query.get("scope")) : null;
  const rows = scope
    ? q<any>("SELECT * FROM saved_views WHERE user_id = ? AND scope = ? ORDER BY name COLLATE NOCASE").all(ctx.user.id, scope)
    : q<any>("SELECT * FROM saved_views WHERE user_id = ? ORDER BY scope, name COLLATE NOCASE").all(ctx.user.id);
  return ctx.json({ views: rows.map(viewRow) });
});

POST("/api/saved-views", async (ctx: Ctx) => {
  const body = await ctx.body();
  const scope = assertScope(body.scope);
  const name = String(body.name || "").trim().replace(/\s+/g, " ");
  if (name.length < 1) throw bad("Bitte einen Namen für die Ansicht eingeben.", 400, "MISSING_NAME");
  if (name.length > 60) throw bad("Der Name darf höchstens 60 Zeichen lang sein.", 400, "NAME_TOO_LONG");
  // Saved views store filters, not transient paging or dialog state. The
  // client cleans the query too, but the API keeps direct callers honest.
  const params = new URLSearchParams(String(body.query || "").replace(/^\?/, ""));
  for (const key of ["new", "offset", "template_id", "from"]) params.delete(key);
  if (scope === "inventory" && params.get("tab") === "devices") params.delete("tab");
  const query = params.toString().slice(0, 2000);
  const existing = q<any>("SELECT * FROM saved_views WHERE user_id = ? AND scope = ? AND lower(name) = lower(?)").get(
    ctx.user.id,
    scope,
    name
  );
  if (existing) {
    q("UPDATE saved_views SET name = ?, query = ? WHERE id = ?").run(name, query, existing.id);
    const updated = viewRow(q<any>("SELECT * FROM saved_views WHERE id = ?").get(existing.id));
    return ctx.json({ ok: true, view: updated, updated: true });
  }
  const count = q<any>("SELECT count(*) AS c FROM saved_views WHERE user_id = ?").get(ctx.user.id)?.c || 0;
  if (count >= MAX_VIEWS) throw bad(`Es können höchstens ${MAX_VIEWS} Ansichten gespeichert werden.`, 409, "TOO_MANY_VIEWS");
  const id = uid();
  q("INSERT INTO saved_views (id, user_id, scope, name, query, created_at) VALUES (?,?,?,?,?,?)").run(
    id,
    ctx.user.id,
    scope,
    name,
    query,
    now()
  );
  audit(ctx.user.id, "saved_view.created", "saved_view", id, { scope, name }, ctx.ip);
  return ctx.json({ ok: true, view: viewRow(q<any>("SELECT * FROM saved_views WHERE id = ?").get(id)) }, 201);
});

DEL("/api/saved-views/:id", async (ctx: Ctx) => {
  const row = q<any>("SELECT * FROM saved_views WHERE id = ? AND user_id = ?").get(ctx.params.id, ctx.user.id);
  if (!row) throw bad("Ansicht nicht gefunden.", 404, "NOT_FOUND");
  q("DELETE FROM saved_views WHERE id = ? AND user_id = ?").run(row.id, ctx.user.id);
  audit(ctx.user.id, "saved_view.deleted", "saved_view", row.id, { scope: row.scope, name: row.name }, ctx.ip);
  return ctx.json({ ok: true });
});
