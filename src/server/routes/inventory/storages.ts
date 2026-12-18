import { audit, q, requirePerm, uid } from "../../db";
import { bad, DEL, GET, PATCH, POST } from "../../http";
import { resolveRoomId, storageLabel } from "../../domain";

GET("/api/inventory/storages", async (ctx) => {
  requirePerm(ctx.user, "inventory.view");
  const rows = q<any>(
    `SELECT s.*, count(i.id) AS item_count FROM storages s LEFT JOIN items i ON i.storage_id = s.id AND i.archived = 0
     GROUP BY s.id ORDER BY s.building, s.room, s.cabinet, s.shelf`
  ).all();
  return ctx.json({ storages: rows.map((r) => ({ ...r, label: storageLabel(r) })) });
});

GET(
  "/api/inventory/map",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const storages = q<any>("SELECT * FROM storages ORDER BY building, room, cabinet, shelf").all();
    const items = q<any>("SELECT id, inv_no, name, category, status, storage_id FROM items WHERE archived = 0").all();
    const byBuilding: Record<string, any> = {};
    for (const s of storages) {
      const b = s.building || "Unassigned";
      byBuilding[b] ||= { building: b, rooms: {} };
      const rk = s.room || "—";
      byBuilding[b].rooms[rk] ||= { room: rk, cabinets: {} };
      const ck = s.cabinet || "—";
      byBuilding[b].rooms[rk].cabinets[ck] ||= { cabinet: ck, shelves: [] };
      byBuilding[b].rooms[rk].cabinets[ck].shelves.push({
        storage: s,
        label: storageLabel(s),
        items: items.filter((i) => i.storage_id === s.id),
      });
    }
    return ctx.json({
      buildings: Object.values(byBuilding).map((b: any) => ({
        building: b.building,
        rooms: Object.values(b.rooms).map((r: any) => ({ room: r.room, cabinets: Object.values(r.cabinets) })),
      })),
      unassigned: items.filter((i) => !i.storage_id).length,
    });
  },
  { permission: "inventory.view" }
);

POST(
  "/api/inventory/storages",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const body = await ctx.body();
    if (!String(body.building || "").trim()) throw bad("Bitte ein Gebäude angeben.", 400, "INVALID_BUILDING");
    const id = uid();
    const building = String(body.building).trim();
    const room = String(body.room || "").trim() || null;
    const roomId = resolveRoomId(building, room);
    const label = [building, room, body.cabinet, body.shelf].filter(Boolean).join(" · ");
    q("INSERT INTO storages (id, building, room, room_id, cabinet, shelf, code, notes) VALUES (?,?,?,?,?,?,?,?)").run(
      id,
      building,
      room,
      roomId,
      String(body.cabinet || "").trim() || null,
      String(body.shelf || "").trim() || null,
      String(body.code || label).trim(),
      String(body.notes || "").trim() || null
    );
    audit(ctx.user.id, "storage.created", "storage", id, { label }, ctx.ip);
    return ctx.json({ ok: true, id, label, room_id: roomId }, 201);
  },
  { permission: "inventory.manage" }
);

PATCH(
  "/api/inventory/storages/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM storages WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Lagerort nicht gefunden.", 404, "NOT_FOUND");
    const body = await ctx.body();
    const building = String(body.building ?? row.building ?? "").trim();
    if (!building) throw bad("Bitte ein Gebäude angeben.", 400, "INVALID_BUILDING");
    const room = body.room === undefined ? row.room : String(body.room || "").trim() || null;
    const textChanged = building !== row.building || room !== row.room;
    // Keep an existing link when only unrelated fields change; re-resolve when
    // the location text is edited.
    const roomId = textChanged ? resolveRoomId(building, room) : row.room_id || resolveRoomId(building, room);
    q("UPDATE storages SET building = ?, room = ?, room_id = ?, cabinet = ?, shelf = ?, code = ?, notes = ? WHERE id = ?").run(
      building,
      room,
      roomId,
      body.cabinet ?? row.cabinet,
      body.shelf ?? row.shelf,
      body.code ?? row.code,
      body.notes ?? row.notes,
      row.id
    );
    audit(ctx.user.id, "storage.updated", "storage", row.id, body, ctx.ip);
    return ctx.json({ ok: true });
  },
  { permission: "inventory.manage" }
);

DEL(
  "/api/inventory/storages/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const count = q<any>("SELECT count(*) AS c FROM items WHERE storage_id = ?").get(ctx.params.id)?.c || 0;
    if (count > 0) throw bad(`An diesem Lagerort liegen noch ${count} Gerät${count === 1 ? "" : "e"}. Bitte zuerst umlagern.`, 409, "STORAGE_IN_USE");
    const consumableCount = q<any>("SELECT count(*) AS c FROM consumables WHERE storage_id = ?").get(ctx.params.id)?.c || 0;
    if (consumableCount > 0) {
      throw bad("Dieser Lagerort wird noch von Verbrauchsmaterial verwendet. Bitte zuerst umlagern.", 409, "STORAGE_IN_USE");
    }
    q("DELETE FROM storages WHERE id = ?").run(ctx.params.id);
    audit(ctx.user.id, "storage.deleted", "storage", ctx.params.id, {}, ctx.ip);
    return ctx.json({ ok: true });
  },
  { permission: "inventory.manage" }
);

/* ---------------------------------------------------------------------- kits */

