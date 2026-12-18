import { audit, now, q, requirePerm, uid } from "../../db";
import { bad, DEL, GET, PATCH, POST } from "../../http";
import { intParam } from "../../domain";

function kitsWithItems() {
  const kits = q<any>("SELECT * FROM kits ORDER BY name").all();
  for (const kit of kits) {
    kit.items = q<any>(
      `SELECT ki.id AS kit_item_id, ki.qty, ki.optional, i.id, i.inv_no, i.name, i.category, i.status
       FROM kit_items ki JOIN items i ON i.id = ki.item_id WHERE ki.kit_id = ? ORDER BY i.category, i.name`
    ).all(kit.id);
  }
  return kits;
}

GET("/api/inventory/kits", async (ctx) => {
  requirePerm(ctx.user, "inventory.view");
  return ctx.json({ kits: kitsWithItems() });
});

POST(
  "/api/inventory/kits",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const body = await ctx.body();
    if (!String(body.name || "").trim()) throw bad("Bitte einen Set-Namen eingeben.", 400);
    const id = uid();
    q("INSERT INTO kits (id, name, description, room_type, active, created_at) VALUES (?,?,?,?,1,?)").run(
      id,
      String(body.name).trim(),
      String(body.description || "").trim() || null,
      String(body.room_type || "").trim() || null,
      now()
    );
    for (const entry of body.items || []) {
      if (!entry.item_id) continue;
      q("INSERT INTO kit_items (id, kit_id, item_id, qty, optional) VALUES (?,?,?,?,?)").run(
        uid(),
        id,
        entry.item_id,
        intParam(entry.qty, 1, 1, 50),
        entry.optional ? 1 : 0
      );
    }
    audit(ctx.user.id, "kit.created", "kit", id, { name: body.name }, ctx.ip);
    return ctx.json({ ok: true, id }, 201);
  },
  { permission: "inventory.manage" }
);

PATCH(
  "/api/inventory/kits/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const kit = q<any>("SELECT * FROM kits WHERE id = ?").get(ctx.params.id);
    if (!kit) throw bad("Set nicht gefunden.", 404);
    const body = await ctx.body();
    q("UPDATE kits SET name = ?, description = ?, room_type = ?, active = ? WHERE id = ?").run(
      body.name ?? kit.name,
      body.description ?? kit.description,
      body.room_type ?? kit.room_type,
      body.active === undefined ? kit.active : body.active ? 1 : 0,
      kit.id
    );
    if (Array.isArray(body.items)) {
      q("DELETE FROM kit_items WHERE kit_id = ?").run(kit.id);
      for (const entry of body.items) {
        if (!entry.item_id) continue;
        q("INSERT INTO kit_items (id, kit_id, item_id, qty, optional) VALUES (?,?,?,?,?)").run(
          uid(),
          kit.id,
          entry.item_id,
          intParam(entry.qty, 1, 1, 50),
          entry.optional ? 1 : 0
        );
      }
    }
    audit(ctx.user.id, "kit.updated", "kit", kit.id, body, ctx.ip);
    return ctx.json({ ok: true });
  },
  { permission: "inventory.manage" }
);

DEL(
  "/api/inventory/kits/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    q("DELETE FROM kit_items WHERE kit_id = ?").run(ctx.params.id);
    q("DELETE FROM kits WHERE id = ?").run(ctx.params.id);
    audit(ctx.user.id, "kit.deleted", "kit", ctx.params.id, {}, ctx.ip);
    return ctx.json({ ok: true });
  },
  { permission: "inventory.manage" }
);

function kitCheck(kitId: string, rawCodes: string[]) {
  const kit = q<any>("SELECT * FROM kits WHERE id = ?").get(kitId);
  if (!kit) throw bad("Set nicht gefunden.", 404, "NOT_FOUND");
  const expectedRows = q<any>(
    `SELECT ki.id AS kit_item_id, ki.qty, ki.optional, i.id, i.inv_no, i.barcode, i.nfc_uid, i.name, i.category, i.status, i.archived
     FROM kit_items ki JOIN items i ON i.id = ki.item_id WHERE ki.kit_id = ? ORDER BY i.category, i.name`
  ).all(kit.id);
  const expectedIds = new Set(expectedRows.map((row) => row.id));
  const activeLoanItem = q<any>(
    `SELECT li.item_id, l.code FROM loan_items li JOIN loans l ON l.id = li.loan_id
     WHERE li.returned = 0 AND l.status IN ('issued','overdue') AND li.item_id IN (${expectedRows.map(() => "?").join(",") || "''"})`
  ).all(...expectedRows.map((row) => row.id));
  const loanByItem = new Map(activeLoanItem.map((row) => [row.item_id, row.code]));
  const scanned = new Map<string, number>();
  const extras: any[] = [];
  const codes = rawCodes.map((value) => String(value || "").trim().replace(/^TEC:/i, "")).filter(Boolean).slice(0, 300);
  for (const code of codes) {
    const item =
      q<any>("SELECT id, name, inv_no FROM items WHERE inv_no = ? COLLATE NOCASE").get(code) ||
      q<any>("SELECT id, name, inv_no FROM items WHERE barcode = ? COLLATE NOCASE").get(code) ||
      q<any>("SELECT id, name, inv_no FROM items WHERE nfc_uid = ? COLLATE NOCASE").get(code.toUpperCase());
    if (!item) {
      extras.push({ code, name: null, reason: "Unbekannter Code" });
      continue;
    }
    if (!expectedIds.has(item.id)) {
      extras.push({ code, name: item.name, inv_no: item.inv_no, reason: "Gehört nicht zum Set" });
      continue;
    }
    scanned.set(item.id, (scanned.get(item.id) || 0) + 1);
  }
  const expected = expectedRows.map((row) => ({
    item_id: row.id,
    kit_item_id: row.kit_item_id,
    inv_no: row.inv_no,
    name: row.name,
    category: row.category,
    qty: row.qty,
    optional: Boolean(row.optional),
    status: row.status,
    archived: Boolean(row.archived),
    scanned_qty: scanned.get(row.id) || 0,
    available: row.status === "available" && !row.archived && !loanByItem.has(row.id),
    active_loan: loanByItem.get(row.id) || null,
  }));
  const missing = expected
    .filter((row) => !row.optional && row.scanned_qty < row.qty)
    .map((row) => ({ ...row, missing_qty: row.qty - row.scanned_qty }));
  const optionalMissing = expected.filter((row) => row.optional && row.scanned_qty < row.qty);
  const requiredTotal = expected.filter((row) => !row.optional).reduce((sum, row) => sum + row.qty, 0);
  const requiredScanned = expected.filter((row) => !row.optional).reduce((sum, row) => sum + Math.min(row.qty, row.scanned_qty), 0);
  return {
    kit: { id: kit.id, name: kit.name, description: kit.description },
    expected,
    missing,
    optional_missing: optionalMissing,
    extras,
    scanned_count: codes.length,
    complete: missing.length === 0,
    completeness_pct: requiredTotal ? Math.round((requiredScanned / requiredTotal) * 100) : 100,
    available_now: expected.filter((row) => !row.optional).every((row) => row.available),
  };
}

GET(
  "/api/inventory/kits/:id/check",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const codes = String(ctx.query.get("codes") || "").split(",").filter(Boolean);
    return ctx.json(kitCheck(ctx.params.id, codes));
  },
  { permission: "inventory.view" }
);

POST(
  "/api/inventory/kits/:id/scan",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const body = await ctx.body();
    const codes = Array.isArray(body.codes) ? body.codes : body.code ? [body.code] : [];
    return ctx.json(kitCheck(ctx.params.id, codes));
  },
  { permission: "inventory.view" }
);

/* --------------------------------------------------------------- consumables */

