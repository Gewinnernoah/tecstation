import { audit, notify, now, q, requirePerm, uid } from "../../db";
import { bad, GET, PATCH, POST } from "../../http";
import { changed } from "../../realtime";
import { intParam } from "../../domain";
import { CONSUMABLE_CONSUME_REASON, CONSUMABLE_INITIAL_REASON, CONSUMABLE_RESTOCK_REASON } from "../../../shared/domain.js";

function consumablesWithUsage() {
  const rows = q<any>("SELECT c.*, s.building, s.room, s.cabinet, s.shelf, s.compartment FROM consumables c LEFT JOIN storages s ON s.id = c.storage_id ORDER BY c.category, c.name").all();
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
    row.storage_label = [row.building, row.room, row.cabinet, row.compartment || row.shelf].filter(Boolean).join(" · ") || "—";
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
    const name = String(body.name || "").trim();
    if (!name) throw bad("Bitte einen Namen eingeben.", 400);
    const storageId = body.storage_id ? String(body.storage_id) : null;
    if (storageId && !q<any>("SELECT id FROM storages WHERE id = ?").get(storageId)) {
      throw bad("Lagerort nicht gefunden.", 400, "INVALID_STORAGE");
    }
    const qty = intParam(body.qty, 0, 0, 10000000);
    const minQty = intParam(body.min_qty, 0, 0, 10000000);
    const reorderQty = intParam(body.reorder_qty, 0, 0, 10000000);
    const id = uid();
    q(
      "INSERT INTO consumables (id, name, category, unit, qty, min_qty, reorder_qty, supplier, storage_id, price_cents, notes, active, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)"
    ).run(
      id,
      name,
      String(body.category || "other"),
      String(body.unit || "pcs"),
      qty,
      minQty,
      reorderQty,
      String(body.supplier || "").trim() || null,
      storageId,
      intParam(body.price_cents, 0, 0, 100000000),
      String(body.notes || "").trim() || null,
      now()
    );
    if (qty > 0) {
      q("INSERT INTO consumable_moves (id, consumable_id, ts, delta, reason, user_id, balance) VALUES (?,?,?,?,?,?,?)").run(
        uid(),
        id,
        now(),
        qty,
        CONSUMABLE_INITIAL_REASON,
        ctx.user.id,
        qty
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
    const name = b.name === undefined ? row.name : String(b.name || "").trim();
    if (!name) throw bad("Bitte einen Namen eingeben.", 400, "INVALID_NAME");
    const storageId = b.storage_id === undefined ? row.storage_id : b.storage_id ? String(b.storage_id) : null;
    if (storageId && !q<any>("SELECT id FROM storages WHERE id = ?").get(storageId)) {
      throw bad("Lagerort nicht gefunden.", 400, "INVALID_STORAGE");
    }
    q(
      "UPDATE consumables SET name=?, category=?, unit=?, min_qty=?, reorder_qty=?, supplier=?, storage_id=?, price_cents=?, notes=?, active=? WHERE id=?"
    ).run(
      name,
      b.category === undefined ? row.category : String(b.category || "other"),
      b.unit === undefined ? row.unit : String(b.unit || "pcs"),
      b.min_qty === undefined ? row.min_qty : intParam(b.min_qty, Number(row.min_qty) || 0, 0, 10000000),
      b.reorder_qty === undefined ? row.reorder_qty : intParam(b.reorder_qty, Number(row.reorder_qty) || 0, 0, 10000000),
      b.supplier === undefined ? row.supplier : String(b.supplier || "").trim() || null,
      storageId,
      b.price_cents === undefined ? row.price_cents : intParam(b.price_cents, 0, 0, 100000000),
      b.notes === undefined ? row.notes : String(b.notes || "").trim() || null,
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
    const requestedDelta = Number(body.delta);
    if (!Number.isFinite(requestedDelta) || requestedDelta === 0) throw bad("Bitte einen Betrag ungleich null eingeben.", 400, "INVALID_DELTA");
    const delta = Math.max(-10000000, Math.min(10000000, requestedDelta));
    const previous = Number(row.qty) || 0;
    const balance = Math.max(0, previous + delta);
    const actualDelta = balance - previous;
    if (actualDelta === 0) return ctx.json({ ok: true, qty: balance });
    q("UPDATE consumables SET qty = ?, last_restocked = CASE WHEN ? > 0 THEN ? ELSE last_restocked END WHERE id = ?").run(
      balance,
      actualDelta,
      now(),
      row.id
    );
    q("INSERT INTO consumable_moves (id, consumable_id, ts, delta, reason, user_id, balance) VALUES (?,?,?,?,?,?,?)").run(
      uid(),
      row.id,
      now(),
      actualDelta,
      String(body.reason || (actualDelta > 0 ? CONSUMABLE_RESTOCK_REASON : CONSUMABLE_CONSUME_REASON)),
      ctx.user.id,
      balance
    );
    audit(ctx.user.id, "consumable.adjusted", "consumable", row.id, { delta: actualDelta, balance, reason: body.reason }, ctx.ip);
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

