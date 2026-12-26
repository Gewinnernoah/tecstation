import QRCode from "qrcode";
import { audit, getSetting, now, q, requirePerm, uid } from "../../db";
import { bad, DEL, GET, PATCH, POST } from "../../http";
import { changed } from "../../realtime";
import { decorateItems, logItemEvent, resolveRoomId, storageLabel } from "../../domain";

function storagePayload(id: string) {
  return `TEC:STORAGE:${id}`;
}

function clipText(value: any, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

/** Resolve the optional room link so building and room always match the room list. */
function storageRoomLink(body: any) {
  const roomIdInput = String(body.room_id || "").trim();
  if (roomIdInput) {
    const room = q<any>("SELECT id, name, building FROM rooms WHERE id = ?").get(roomIdInput);
    if (!room) throw bad("Raum nicht gefunden.", 400, "INVALID_ROOM");
    return { roomId: room.id as string, building: clipText(room.building, 120), room: clipText(room.name, 120) || null };
  }
  const building = clipText(body.building, 120);
  const room = clipText(body.room, 120) || null;
  if (!building && !room) throw bad("Bitte einen Raum auswählen.", 400, "INVALID_BUILDING");
  return { roomId: resolveRoomId(building, room), building, room };
}

function serializeStorage(row: any) {
  return { ...row, label: storageLabel(row), qr_payload: storagePayload(row.id) };
}

async function storageQrSvg(payload: string, width = 220, margin = 0) {
  return QRCode.toString(payload, {
    type: "svg",
    margin,
    width,
    errorCorrectionLevel: "M",
    color: { dark: "#000000", light: "#ffffff" },
  });
}

/** Resolve a scanned shelf/cabinet label (TEC:STORAGE:<id>, raw id, or unambiguous storage code). */
function resolveStorageScanCode(rawValue: string) {
  const raw = String(rawValue || "").trim();
  if (!raw) throw bad("Bitte einen Lagerort-Code eingeben.", 400, "NO_CODE");
  const code = raw.replace(/^TEC:/i, "").trim();
  const tagged = /^STORAGE:(.+)$/i.exec(code);
  let row = tagged ? q<any>("SELECT * FROM storages WHERE id = ?").get(tagged[1].trim()) : null;
  if (!row) row = q<any>("SELECT * FROM storages WHERE id = ?").get(code);
  if (!row) {
    const matches = q<any>("SELECT * FROM storages WHERE lower(trim(coalesce(code, ''))) = lower(?) ORDER BY id").all(code);
    if (matches.length > 1) {
      throw bad(
        `Mehrere Lagerorte tragen den Code „${code}“. Bitte das Standort-Etikett (QR-Code) scannen.`,
        409,
        "AMBIGUOUS_STORAGE",
      );
    }
    row = matches[0] || null;
  }
  if (!row) throw bad(`Kein Lagerort passt zu „${raw}“.`, 404, "NOT_FOUND");
  return row;
}

GET("/api/inventory/storages", async (ctx) => {
  requirePerm(ctx.user, "inventory.view");
  const rows = q<any>(
    `SELECT s.*, count(i.id) AS item_count FROM storages s LEFT JOIN items i ON i.storage_id = s.id AND i.archived = 0
     GROUP BY s.id ORDER BY s.building, s.room, s.cabinet, coalesce(s.compartment, s.shelf)`
  ).all();
  return ctx.json({ storages: rows.map(serializeStorage) });
});

GET(
  "/api/inventory/storages/lookup",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const row = resolveStorageScanCode(String(ctx.query.get("code") || ""));
    return ctx.json({ storage: serializeStorage(row), code: storagePayload(row.id) });
  },
  { permission: "inventory.view" }
);

GET(
  "/api/inventory/storages/:id/qr.svg",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const row = q<any>("SELECT id FROM storages WHERE id = ?").get(ctx.params.id);
    if (!row) return new Response("Nicht gefunden", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    const svg = await storageQrSvg(storagePayload(row.id), 260, 1);
    return new Response(svg, {
      headers: { "content-type": "image/svg+xml", "cache-control": "private, max-age=600" },
    });
  },
  { permission: "inventory.view" }
);

GET(
  "/api/inventory/storage-labels",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const ids = [...new Set(String(ctx.query.get("ids") || "").split(",").map((id) => id.trim()).filter(Boolean))].slice(0, 500);
    if (!ids.length) throw bad("Keine Lagerorte ausgewählt.", 400, "NO_IDS");
    const rows = q<any>(`SELECT * FROM storages WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids);
    const byId = new Map(rows.map((row: any) => [row.id, row]));
    const labels: any[] = [];
    for (const id of ids) {
      const row = byId.get(id);
      if (!row) continue;
      const payload = storagePayload(row.id);
      labels.push({ ...serializeStorage(row), qr_svg: await storageQrSvg(payload, 220) });
    }
    return ctx.json({ labels, school: getSetting("school")?.name || "" });
  },
  { permission: "inventory.view" }
);

POST(
  "/api/inventory/items/:id/relocate",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM items WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Gerät nicht gefunden.", 404, "NOT_FOUND");
    if (row.archived) throw bad("Archivierte Geräte können nicht umgelagert werden.", 409, "ITEM_ARCHIVED");
    const body = await ctx.body();
    const storageId = body?.storage_id === undefined || body?.storage_id === null ? "" : String(body.storage_id).trim();
    const storageCode = String(body?.storage_code ?? body?.code ?? body?.scan_code ?? "").trim();
    let target: any = null;
    if (storageId) {
      target = q<any>("SELECT * FROM storages WHERE id = ?").get(storageId);
    } else if (storageCode) {
      target = resolveStorageScanCode(storageCode);
    } else {
      throw bad("Bitte einen Lagerort scannen oder angeben.", 400, "NO_STORAGE");
    }
    if (!target) throw bad("Lagerort nicht gefunden.", 404, "NOT_FOUND");

    const activeLoan = q<any>(
      `SELECT l.id, l.code, l.status FROM loan_items li JOIN loans l ON l.id = li.loan_id
       WHERE li.item_id = ? AND li.returned = 0 AND l.status IN ('issued','overdue','approved')
       ORDER BY l.starts_at DESC LIMIT 1`
    ).get(row.id);
    if (row.status === "borrowed" || activeLoan) {
      throw bad(
        activeLoan
          ? `Das Gerät ist über die Ausleihe ${activeLoan.code} ausgeliehen oder reserviert und kann nicht umgelagert werden.`
          : "Das Gerät ist ausgeliehen und kann nicht umgelagert werden.",
        409,
        "ITEM_ON_LOAN",
      );
    }

    const previous = row.storage_id ? q<any>("SELECT * FROM storages WHERE id = ?").get(row.storage_id) : null;
    if (row.storage_id === target.id) {
      const item = decorateItems([q<any>("SELECT * FROM items WHERE id = ?").get(row.id)])[0];
      return ctx.json({
        ok: true,
        unchanged: true,
        item,
        storage: serializeStorage(target),
        message: `${item.name} liegt bereits im Lagerort „${storageLabel(target)}“.`,
      });
    }

    const ts = now();
    q("UPDATE items SET storage_id = ?, updated_at = ? WHERE id = ?").run(target.id, ts, row.id);
    const fromLabel = storageLabel(previous);
    const toLabel = storageLabel(target);
    logItemEvent({
      itemId: row.id,
      kind: "updated",
      title: "Standort geändert (Scan)",
      body: `${fromLabel} → ${toLabel}`,
      refType: "item",
      refId: row.id,
      userId: ctx.user.id,
    });
    audit(
      ctx.user.id,
      "item.relocated",
      "item",
      row.id,
      {
        from_storage_id: row.storage_id || null,
        to_storage_id: target.id,
        from: fromLabel,
        to: toLabel,
        via: "scan",
      },
      ctx.ip,
    );
    changed("inventory", { id: row.id });
    const item = decorateItems([q<any>("SELECT * FROM items WHERE id = ?").get(row.id)])[0];
    return ctx.json({ ok: true, unchanged: false, item, storage: serializeStorage(target) });
  },
  { permission: "inventory.manage" }
);

GET(
  "/api/inventory/map",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const storages = q<any>("SELECT * FROM storages ORDER BY building, room, cabinet, coalesce(compartment, shelf)").all();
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
    const id = uid();
    const link = storageRoomLink(body);
    const cabinet = clipText(body.cabinet, 80) || null;
    const compartment = clipText(body.compartment ?? body.fach, 40) || null;
    const shelf = clipText(body.shelf, 80) || null;
    const label = storageLabel({ building: link.building, room: link.room, cabinet, compartment, shelf });
    q("INSERT INTO storages (id, building, room, room_id, cabinet, shelf, compartment, code, notes) VALUES (?,?,?,?,?,?,?,?,?)").run(
      id,
      link.building,
      link.room,
      link.roomId,
      cabinet,
      shelf,
      compartment,
      clipText(body.code, 160) || label,
      clipText(body.notes, 500) || null
    );
    audit(ctx.user.id, "storage.created", "storage", id, { label }, ctx.ip);
    return ctx.json({ ok: true, id, label, room_id: link.roomId }, 201);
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
    let link;
    if (body.room_id) {
      link = storageRoomLink(body);
    } else {
      const building = clipText(body.building ?? row.building, 120);
      const room = body.room === undefined ? row.room : clipText(body.room, 120) || null;
      if (!building && !room) throw bad("Bitte einen Raum auswählen.", 400, "INVALID_BUILDING");
      const textChanged = building !== row.building || room !== row.room;
      // Keep an existing link when only unrelated fields change; re-resolve when
      // the location text is edited.
      const roomId = textChanged ? resolveRoomId(building, room) : row.room_id || resolveRoomId(building, room);
      link = { roomId, building, room };
    }
    const cabinet = body.cabinet === undefined ? row.cabinet : clipText(body.cabinet, 80) || null;
    const compartment = body.compartment === undefined && body.fach === undefined
      ? row.compartment ?? null
      : clipText(body.compartment ?? body.fach, 40) || null;
    const shelf = body.shelf === undefined ? row.shelf : clipText(body.shelf, 80) || null;
    const label = storageLabel({ building: link.building, room: link.room, cabinet, compartment, shelf });
    q("UPDATE storages SET building = ?, room = ?, room_id = ?, cabinet = ?, shelf = ?, compartment = ?, code = ?, notes = ? WHERE id = ?").run(
      link.building,
      link.room,
      link.roomId,
      cabinet,
      shelf,
      compartment,
      body.code === undefined ? row.code : clipText(body.code, 160) || label,
      body.notes === undefined ? row.notes : clipText(body.notes, 500) || null,
      row.id
    );
    audit(ctx.user.id, "storage.updated", "storage", row.id, { ...body, label }, ctx.ip);
    return ctx.json({ ok: true, label, room_id: link.roomId });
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

