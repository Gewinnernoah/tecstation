import { audit, notify, now, q, requirePerm, uid } from "../../db";
import { bad, GET, PATCH, POST } from "../../http";
import { changed } from "../../realtime";
import { intParam } from "../../domain";
import { CONSUMABLE_CONSUME_REASON, CONSUMABLE_INITIAL_REASON, CONSUMABLE_RESTOCK_REASON } from "../../../shared/domain.js";

function consumablesWithUsage() {
  const rows = q<any>("SELECT c.*, s.building, s.room, s.cabinet, s.shelf FROM consumables c LEFT JOIN storages s ON s.id = c.storage_id ORDER BY c.category, c.name").all();
  const since = now() - 90 * 86400000;
  for (const row of rows) {
    const usage = q<any>(
      "SELECT sum(CASE WHEN delta < 0 THEN -delta ELSE 0 END) AS used, count(*) AS moves FROM consumable_moves WHERE consumable_id = ? AND ts > ?"
    ).get(row.id, since);
    const used = usage?.used || 0;
    const daily = used / 90;
    row.used_90d = used;
    row.daily_usage = Math.round(daily * 100) / 100;
    row.days_left = daily > 0.01 ? Math.round(row.qty / daily) : null;
    row.low = row.qty <= row.min_qty;
    row.suggested_order = row.low
      ? Math.max(Math.ceil(row.reorder_qty || row.min_qty * 2), Math.ceil(daily * 30))
      : 0;
    row.storage_label = [row.building, row.room, row.cabinet, row.shelf].filter(Boolean).join(" · ") || "—";
  }
  return rows;
}

GET("/api/inventory/consumables", async (ctx) => {
  requirePerm(ctx.user, "inventory.view");
  const rows = consumablesWithUsage();
  return ctx.json({
    consumables: rows,
    low_count: rows.filter((r) => r.low).length,
    moves: q<any>(
      `SELECT m.*, c.name AS consumable_name, u.display_name AS user_name FROM consumable_moves m
       JOIN consumables c ON c.id = m.consumable_id LEFT JOIN users u ON u.id = m.user_id
       ORDER BY m.ts DESC LIMIT 40`
    ).all(),
  });
});

POST(
  "/api/inventory/consumables",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const body = await ctx.body();
    if (!String(body.name || "").trim()) throw bad("Bitte einen Namen eingeben.", 400);
    const id = uid();
    q(
      "INSERT INTO consumables (id, name, category, unit, qty, min_qty, reorder_qty, supplier, storage_id, price_cents, notes, active, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)"
    ).run(
      id,
      String(body.name).trim(),
      String(body.category || "other"),
      String(body.unit || "pcs"),
      Number(body.qty) || 0,
      Number(body.min_qty) || 0,
      Number(body.reorder_qty) || 0,
      String(body.supplier || "").trim() || null,
      body.storage_id || null,
      intParam(body.price_cents, 0, 0, 100000000),
      String(body.notes || "").trim() || null,
      now()
    );
    if (Number(body.qty) > 0) {
      q("INSERT INTO consumable_moves (id, consumable_id, ts, delta, reason, user_id, balance) VALUES (?,?,?,?,?,?,?)").run(
        uid(),
        id,
        now(),
        Number(body.qty),
        CONSUMABLE_INITIAL_REASON,
        ctx.user.id,
        Number(body.qty)
      );
    }
    audit(ctx.user.id, "consumable.created", "consumable", id, { name: body.name }, ctx.ip);
    return ctx.json({ ok: true, id }, 201);
  },
  { permission: "inventory.manage" }
);

PATCH(
  "/api/inventory/consumables/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM consumables WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Verbrauchsmaterial nicht gefunden.", 404);
    const b = await ctx.body();
    q(
      "UPDATE consumables SET name=?, category=?, unit=?, min_qty=?, reorder_qty=?, supplier=?, storage_id=?, price_cents=?, notes=?, active=? WHERE id=?"
    ).run(
      b.name ?? row.name,
      b.category ?? row.category,
      b.unit ?? row.unit,
      b.min_qty === undefined ? row.min_qty : Number(b.min_qty),
      b.reorder_qty === undefined ? row.reorder_qty : Number(b.reorder_qty),
      b.supplier ?? row.supplier,
      b.storage_id ?? row.storage_id,
      b.price_cents === undefined ? row.price_cents : intParam(b.price_cents, 0, 0, 100000000),
      b.notes ?? row.notes,
      b.active === undefined ? row.active : b.active ? 1 : 0,
      row.id
    );
    audit(ctx.user.id, "consumable.updated", "consumable", row.id, b, ctx.ip);
    return ctx.json({ ok: true });
  },
  { permission: "inventory.manage" }
);

POST(
  "/api/inventory/consumables/:id/adjust",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM consumables WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Verbrauchsmaterial nicht gefunden.", 404);
    const body = await ctx.body();
    const delta = Number(body.delta);
    if (!Number.isFinite(delta) || delta === 0) throw bad("Bitte einen Betrag ungleich null eingeben.", 400, "INVALID_DELTA");
    const balance = Math.max(0, Number(row.qty) + delta);
    q("UPDATE consumables SET qty = ?, last_restocked = CASE WHEN ? > 0 THEN ? ELSE last_restocked END WHERE id = ?").run(
      balance,
      delta,
      now(),
      row.id
    );
    q("INSERT INTO consumable_moves (id, consumable_id, ts, delta, reason, user_id, balance) VALUES (?,?,?,?,?,?,?)").run(
      uid(),
      row.id,
      now(),
      delta,
      String(body.reason || (delta > 0 ? CONSUMABLE_RESTOCK_REASON : CONSUMABLE_CONSUME_REASON)),
      ctx.user.id,
      balance
    );
    audit(ctx.user.id, "consumable.adjusted", "consumable", row.id, { delta, balance, reason: body.reason }, ctx.ip);
    if (balance <= Number(row.min_qty)) {
      notify({
        role: "staff",
        kind: "stock.low",
        title: `Niedriger Bestand: ${row.name}`,
        body: `${balance} ${row.unit} übrig (Mindestbestand ${row.min_qty}). Nachbestellmenge empfohlen: ${Math.max(row.reorder_qty, row.min_qty * 2)} ${row.unit}.`,
        level: "warn",
        link: `/inventory?tab=consumables`,
        dedupeKey: `stock:${row.id}`,
        dedupeHours: 48,
      });
    }
    changed("consumables");
    return ctx.json({ ok: true, qty: balance });
  },
  { permission: "inventory.manage" }
);

/* -------------------------------------------------------------------- repairs */

