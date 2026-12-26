import { audit, getSetting, nextCode, notify, now, parseJson, q, requirePerm, uid } from "../../db";
import { bad, GET, PATCH, POST, parseForm, saveUpload } from "../../http";
import { changed } from "../../realtime";
import { intParam, logItemEvent } from "../../domain";
import { REPAIR_STATUS_LABELS, REPAIR_STATUSES } from "../../../shared/domain.js";

GET("/api/inventory/repairs", async (ctx) => {
  requirePerm(ctx.user, "inventory.view");
  const status = ctx.query.get("status");
  const rows = q<any>(
    `SELECT r.*, i.name AS item_name, i.inv_no, i.serial AS item_serial, i.category,
            u.display_name AS reporter_name,
            (SELECT count(*) FROM attachments a WHERE a.entity_type='repair' AND a.entity_id=r.id) AS photo_count
     FROM repairs r JOIN items i ON i.id = r.item_id LEFT JOIN users u ON u.id = r.reported_by
     ${status ? "WHERE r.status = ?" : ""} ORDER BY r.created_at DESC LIMIT 200`
  ).all(...(status ? [status] : []));
  return ctx.json({ repairs: rows.map((r) => ({ ...r, photos: parseJson(r.photos, []) })) });
}, { permission: "inventory.manage" });

POST(
  "/api/inventory/repairs",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage") // staff & admin via role fallback
      ;
    const ct = ctx.req.headers.get("content-type") || "";
    let fields: any;
    let files: { field: string; file: File }[] = [];
    if (ct.includes("multipart/form-data")) {
      const parsed = await parseForm(ctx.req);
      fields = parsed.fields;
      files = parsed.files;
    } else {
      fields = await ctx.body();
    }
    const item = q<any>("SELECT * FROM items WHERE id = ?").get(fields.item_id);
    if (!item) throw bad("Gerät nicht gefunden.", 404);
    if (!String(fields.issue || "").trim()) throw bad("Bitte das Problem beschreiben.", 400, "MISSING_ISSUE");
    const severity = ["minor", "major", "critical"].includes(fields.severity) ? fields.severity : "minor";
    const id = uid();
    const code = nextCode("REP", 4);
    const photos: string[] = [];
    for (const entry of files.filter((f) => f.field === "photos" || f.field === "photo")) {
      const saved = await saveUpload(entry.file, "repairs", { allowed: ["jpg", "jpeg", "png", "webp", "heic"] });
      photos.push(saved.file);
      q(
        "INSERT INTO attachments (id, entity_type, entity_id, file, name, mime, kind, size, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
      ).run(uid(), "repair", id, saved.file, saved.name, saved.mime, "photo", saved.size, ctx.user.id, now());
    }
    q(
      `INSERT INTO repairs (id, code, item_id, loan_id, reported_by, created_at, severity, issue, status, serial, inv_no, photos, cost_cents)
       VALUES (?,?,?,?,?,?,?,?, 'open', ?,?,?,0)`
    ).run(
      id,
      code,
      item.id,
      fields.loan_id || null,
      ctx.user.id,
      now(),
      severity,
      String(fields.issue).trim(),
      item.serial || null,
      item.inv_no,
      JSON.stringify(photos)
    );
    q("UPDATE items SET condition = 'damaged', status = ?, updated_at = ? WHERE id = ?").run(severity === "critical" ? "defective" : "maintenance", now(), item.id);
    audit(ctx.user.id, "repair.created", "repair", id, { item: item.inv_no, severity }, ctx.ip);
    logItemEvent({
      itemId: item.id,
      kind: "repair",
      title: `Schaden gemeldet · ${code}`,
      body: `${severity}: ${String(fields.issue).trim()}`,
      photos,
      refType: "repair",
      refId: id,
      userId: ctx.user.id,
    });
    notify({
      role: "staff",
      kind: "repair.new",
      title: `Schadensmeldung ${code}`,
      body: `${item.name} (${item.inv_no}) — ${severity}: ${String(fields.issue).slice(0, 140)}`,
      level: severity === "critical" ? "crit" : "warn",
      link: `/inventory/repairs`,
    });
    changed("inventory");
    return ctx.json({ ok: true, id, code }, 201);
  },
  { permission: "inventory.manage" }
);

PATCH(
  "/api/inventory/repairs/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM repairs WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Meldung nicht gefunden.", 404);
    const b = await ctx.body();
    const status = REPAIR_STATUSES.includes(b.status) ? b.status : row.status;
    const cost = b.cost_cents === undefined ? row.cost_cents : intParam(b.cost_cents, 0, 0, 100000000);
    const resolution = b.resolution ?? row.resolution;
    const vendor = b.vendor ?? row.vendor;
    const ts = now();
    q("UPDATE repairs SET status=?, resolution=?, cost_cents=?, vendor=?, resolved_at=? WHERE id=?").run(
      status,
      resolution,
      cost,
      vendor,
      ["done", "unrepairable"].includes(status) ? ts : row.resolved_at,
      row.id
    );
    if (status === "done") {
      const otherOpen = q<any>(
        "SELECT count(*) AS c FROM repairs WHERE item_id = ? AND id != ? AND status IN ('open','in_repair')"
      ).get(row.item_id, row.id)?.c || 0;
      if (!otherOpen) {
        const itemRow = q<any>("SELECT maintenance_interval_days FROM items WHERE id = ?").get(row.item_id);
        const interval = itemRow?.maintenance_interval_days;
        q(
          "UPDATE items SET status = 'available', condition = 'good', last_maintenance_at = ?, next_maintenance_at = CASE WHEN maintenance_interval_days IS NOT NULL THEN ? ELSE next_maintenance_at END, updated_at = ? WHERE id = ? AND status IN ('maintenance','defective')"
        ).run(ts, interval ? ts + Number(interval) * 86400000 : null, ts, row.item_id);
      }
    }
    logItemEvent({
      itemId: row.item_id,
      kind: "repair",
      title: `Reparatur ${REPAIR_STATUS_LABELS[status] || status} · ${row.code}`,
      body: [resolution, vendor ? `Werkstatt: ${vendor}` : "", cost ? `Kosten: ${(cost / 100).toFixed(2)} €` : ""].filter(Boolean).join(" · ") || null,
      refType: "repair",
      refId: row.id,
      userId: ctx.user.id,
    });
    if (status === "unrepairable") {
      q("UPDATE items SET status = 'defective', updated_at = ? WHERE id = ?").run(now(), row.item_id);
    }
    if (b.status === "in_repair") {
      q("UPDATE items SET status = 'maintenance', updated_at = ? WHERE id = ?").run(now(), row.item_id);
    }
    audit(ctx.user.id, "repair.updated", "repair", row.id, { status }, ctx.ip);
    changed("inventory");
    return ctx.json({ ok: true });
  },
  { permission: "inventory.manage" }
);

GET(
  "/api/inventory/repairs/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const row = q<any>(
      `SELECT r.*, i.name AS item_name, i.inv_no, i.serial AS item_serial, i.category, i.manufacturer, i.model,
              u.display_name AS reporter_name, s.building, s.room, s.cabinet, s.shelf, s.compartment
       FROM repairs r JOIN items i ON i.id = r.item_id LEFT JOIN users u ON u.id = r.reported_by
       LEFT JOIN storages s ON s.id = i.storage_id WHERE r.id = ?`
    ).get(ctx.params.id);
    if (!row) throw bad("Meldung nicht gefunden.", 404);
    const photos = q<any>("SELECT * FROM attachments WHERE entity_type = 'repair' AND entity_id = ?").all(row.id);
    return ctx.json({ repair: { ...row, photos: photos.length ? photos : parseJson(row.photos, []) }, school: getSetting("school") });
  },
  { permission: "inventory.view" }
);

/* --------------------------------------------------------------------- audits */

