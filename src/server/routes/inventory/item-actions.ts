import QRCode from "qrcode";
import { audit, can, getSetting, now, q, requirePerm, uid } from "../../db";
import { bad, GET, POST, parseForm, saveUpload } from "../../http";
import { changed } from "../../realtime";
import { ITEM_STATUSES, decorateItems, intParam, logItemEvent } from "../../domain";
import { ITEM_STATUS_LABELS, LABEL_TEMPLATE_KEYS, LABEL_TEMPLATES } from "../../../shared/domain.js";
import { toTimestampOrNull } from "./shared";

POST(
  "/api/inventory/items/:id/photo",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM items WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Gerät nicht gefunden.", 404, "NOT_FOUND");
    const { files } = await parseForm(ctx.req);
    const file = files.find((f) => f.field === "photo");
    if (!file) throw bad("Kein Foto hochgeladen.", 400, "NO_FILE");
    const saved = await saveUpload(file.file, "items", { allowed: ["jpg", "jpeg", "png", "webp"] });
    q("UPDATE items SET photo = ?, updated_at = ? WHERE id = ?").run(saved.file, now(), row.id);
    audit(ctx.user.id, "item.photo", "item", row.id, { file: saved.file }, ctx.ip);
    logItemEvent({ itemId: row.id, kind: "updated", title: "Foto aktualisiert", photos: [saved.file], refType: "item", refId: row.id, userId: ctx.user.id });
    changed("inventory", { id: row.id });
    return ctx.json({ ok: true, photo: saved.file });
  },
  { permission: "inventory.manage" }
);

POST(
  "/api/inventory/items/:id/status",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM items WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Gerät nicht gefunden.", 404, "NOT_FOUND");
    const body = await ctx.body();
    if (!ITEM_STATUSES.includes(body.status)) throw bad("Ungültiger Status.", 400, "INVALID_STATUS");
    q("UPDATE items SET status = ?, updated_at = ? WHERE id = ?").run(body.status, now(), row.id);
    audit(ctx.user.id, "item.status_changed", "item", row.id, { from: row.status, to: body.status, note: body.note }, ctx.ip);
    logItemEvent({
      itemId: row.id,
      kind: "status",
      title: `Status: ${ITEM_STATUS_LABELS[row.status] || row.status} → ${ITEM_STATUS_LABELS[body.status] || body.status}`,
      body: body.note ? String(body.note) : null,
      refType: "item",
      refId: row.id,
      userId: ctx.user.id,
    });
    if (body.note) {
      q("INSERT INTO comments (id, entity_type, entity_id, author_id, body, internal, created_at) VALUES (?,?,?,?,?,1,?)").run(
        uid(),
        "item",
        row.id,
        ctx.user.id,
        `Status → ${body.status}: ${body.note}`,
        now()
      );
    }
    changed("inventory", { id: row.id });
    return ctx.json({ ok: true });
  },
  { permission: "inventory.manage" }
);

POST(
  "/api/inventory/items/:id/charge",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage") // falls back to staff/admin via can()
      ;
    const row = q<any>("SELECT * FROM items WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Gerät nicht gefunden.", 404, "NOT_FOUND");
    q("UPDATE items SET last_charged_at = ?, updated_at = ? WHERE id = ?").run(now(), now(), row.id);
    audit(ctx.user.id, "item.charged", "item", row.id, {}, ctx.ip);
    logItemEvent({ itemId: row.id, kind: "updated", title: "Als geladen markiert", refType: "item", refId: row.id, userId: ctx.user.id });
    return ctx.json({ ok: true, last_charged_at: now() });
  }
);

POST(
  "/api/inventory/items/:id/maintenance",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM items WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Gerät nicht gefunden.", 404, "NOT_FOUND");
    const body = await ctx.body();
    const ts = now();
    const note = String(body.note || "").trim();
    const vendor = String(body.vendor || "").trim();
    const cost = intParam(body.cost_cents, 0, 0, 100000000);
    const interval =
      body.maintenance_interval_days === undefined || body.maintenance_interval_days === ""
        ? row.maintenance_interval_days
        : intParam(body.maintenance_interval_days, 180, 1, 3650);
    let nextMaintenance = toTimestampOrNull(body.next_maintenance_at);
    if (nextMaintenance === null && interval) nextMaintenance = ts + Number(interval) * 86400000;
    q(
      `UPDATE items SET last_maintenance_at = ?, next_maintenance_at = ?, maintenance_interval_days = ?, updated_at = ? WHERE id = ?`
    ).run(ts, nextMaintenance, interval ?? null, ts, row.id);
    const details = [note, vendor ? `Werkstatt: ${vendor}` : "", cost ? `Kosten: ${(cost / 100).toFixed(2)} €` : ""].filter(Boolean).join(" · ");
    logItemEvent({
      itemId: row.id,
      kind: "maintenance",
      title: body.title ? String(body.title).trim() : "Wartung durchgeführt",
      body: details || null,
      refType: "item",
      refId: row.id,
      userId: ctx.user.id,
    });
    audit(ctx.user.id, "item.maintained", "item", row.id, { note, vendor, cost_cents: cost, next_maintenance_at: nextMaintenance }, ctx.ip);
    changed("inventory", { id: row.id });
    return ctx.json({ ok: true, last_maintenance_at: ts, next_maintenance_at: nextMaintenance, item: decorateItems([q<any>("SELECT * FROM items WHERE id = ?").get(row.id)])[0] });
  },
  { permission: "inventory.manage" }
);

GET("/api/inventory/maintenance-due", async (ctx) => {
  requirePerm(ctx.user, "inventory.view");
  const horizon = now() + 14 * 86400000;
  const maintenance = q<any>(
    `SELECT i.*, s.building AS st_building FROM items i LEFT JOIN storages s ON s.id = i.storage_id
     WHERE i.archived = 0 AND i.next_maintenance_at IS NOT NULL AND i.next_maintenance_at <= ? ORDER BY i.next_maintenance_at ASC`
  ).all(horizon);
  const warranty = q<any>(
    `SELECT i.*, s.building AS st_building FROM items i LEFT JOIN storages s ON s.id = i.storage_id
     WHERE i.archived = 0 AND i.warranty_end IS NOT NULL AND i.warranty_end != '' AND date(i.warranty_end) <= date('now', '+60 days') ORDER BY i.warranty_end ASC`
  ).all();
  return ctx.json({ maintenance: decorateItems(maintenance), warranty: decorateItems(warranty) });
}, { permission: "inventory.view" });

POST(
  "/api/inventory/items/:id/comments",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const row = q<any>("SELECT id FROM items WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Gerät nicht gefunden.", 404, "NOT_FOUND");
    const body = await ctx.body();
    const text = String(body.body || "").trim();
    if (!text) throw bad("Der Kommentar darf nicht leer sein.", 400, "EMPTY_COMMENT");
    const id = uid();
    const internal = body.internal && can(ctx.user, "inventory.manage") ? 1 : 0;
    q("INSERT INTO comments (id, entity_type, entity_id, author_id, body, internal, created_at) VALUES (?,?,?,?,?,?,?)").run(
      id,
      "item",
      row.id,
      ctx.user.id,
      text,
      internal,
      now()
    );
    return ctx.json({ ok: true, id });
  },
  { permission: "inventory.view" }
);

GET(
  "/api/inventory/lookup",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const raw = String(ctx.query.get("code") || "").trim();
    if (!raw) throw bad("Bitte einen Scan-Code eingeben.", 400, "NO_CODE");
    const code = raw.replace(/^TEC:/i, "").trim();
    const row =
      q<any>("SELECT * FROM items WHERE inv_no = ? COLLATE NOCASE").get(code) ||
      q<any>("SELECT * FROM items WHERE barcode = ? COLLATE NOCASE").get(code) ||
      q<any>("SELECT * FROM items WHERE nfc_uid = ? COLLATE NOCASE").get(code.toUpperCase());
    if (!row) throw bad(`Kein Gerät passt zu „${code}“.`, 404, "NOT_FOUND");
    const item = decorateItems([row])[0];
    const repairs = q<any>("SELECT * FROM repairs WHERE item_id = ? AND status IN ('open','in_repair')").all(row.id);
    return ctx.json({ item, repairs, storage: item.storage });
  },
  { permission: "inventory.view" }
);

GET(
  "/api/inventory/items/:id/qr.svg",
  async (ctx) => {
    const row = q<any>("SELECT inv_no FROM items WHERE id = ?").get(ctx.params.id);
    if (!row) return new Response("Nicht gefunden", { status: 404 });
    const svg = await QRCode.toString(`TEC:${row.inv_no}`, {
      type: "svg",
      margin: 1,
      width: 240,
      errorCorrectionLevel: "M",
      color: { dark: "#0b1210", light: "#ffffff" },
    });
    return new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "private, max-age=600" } });
  },
  { permission: "inventory.view" }
);

GET(
  "/api/inventory/labels",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const ids = String(ctx.query.get("ids") || "")
      .split(",")
      .filter(Boolean)
      .slice(0, 500);
    if (!ids.length) throw bad("Keine Geräte ausgewählt.", 400, "NO_IDS");
    const rows = q<any>(`SELECT * FROM items WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids);
    const requestedTemplate = String(ctx.query.get("template") || getSetting("inventory")?.label_template || "medium");
    const templateKey = LABEL_TEMPLATE_KEYS.includes(requestedTemplate) ? requestedTemplate : "medium";
    const template = LABEL_TEMPLATES[templateKey];
    const qrWidth = templateKey === "small" ? 140 : templateKey === "large" ? 280 : 200;
    const labels: any[] = [];
    for (const item of decorateItems(rows)) {
      const svg = await QRCode.toString(`TEC:${item.inv_no}`, {
        type: "svg",
        margin: 0,
        width: qrWidth,
        errorCorrectionLevel: "M",
        color: { dark: "#000000", light: "#ffffff" },
      });
      labels.push({ ...item, qr_svg: svg });
    }
    return ctx.json({ labels, school: getSetting("school").name, template_key: templateKey, templates: LABEL_TEMPLATES });
  },
  { permission: "inventory.view" }
);

/* ------------------------------------------------------------------ storages */

