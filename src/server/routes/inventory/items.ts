import { audit, can, nextCode, now, q, requirePerm, tx, uid } from "../../db";
import { bad, GET, PATCH, POST, saveUpload } from "../../http";
import { changed } from "../../realtime";
import { assertFreshUpdate } from "../../concurrency";
import { CONDITION_LEVELS, ITEM_AUDIENCES, ITEM_STATUSES, decorateItems, intParam, logItemEvent, storageLabel } from "../../domain";
import { ITEM_EVENT_LABELS, ITEM_STATUS_LABELS } from "../../../shared/domain.js";
import { ticketListScope } from "../../ticket-scope";
import { toTimestampOrNull, itemEventOut, readAnyBody, searchItems } from "./shared";

GET(
  "/api/inventory/items",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const statusParam = ctx.query.get("status");
    const { rows, total } = searchItems({
      q: ctx.query.get("q") || undefined,
      status: statusParam ? statusParam.split(",").filter(Boolean) : undefined,
      category: ctx.query.get("category") || undefined,
      storageId: ctx.query.get("storage_id") || undefined,
      building: ctx.query.get("building") || undefined,
      charge: ctx.query.get("charge") === "1",
      includeArchived: ctx.query.get("archived") === "1",
      limit: intParam(ctx.query.get("limit"), 100, 1, 500),
      offset: intParam(ctx.query.get("offset"), 0, 0),
      sort: ctx.query.get("sort") || "name",
    });
    const statusCounts = q<any>("SELECT status, count(*) AS c FROM items WHERE archived = 0 GROUP BY status").all();
    const categories = q<any>("SELECT category, count(*) AS c FROM items WHERE archived = 0 GROUP BY category ORDER BY category").all();
    const buildings = q<any>(
      "SELECT DISTINCT building FROM storages WHERE building IS NOT NULL AND building != '' ORDER BY building"
    ).all();
    return ctx.json({ items: decorateItems(rows), total, status_counts: statusCounts, categories, buildings });
  },
  { permission: "inventory.view" }
);

GET(
  "/api/inventory/summary",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const statusCounts = q<any>("SELECT status, count(*) AS c FROM items WHERE archived = 0 GROUP BY status").all();
    const categories = q<any>("SELECT category, count(*) AS c, sum(value_cents) AS value FROM items WHERE archived = 0 GROUP BY category ORDER BY c DESC").all();
    const totalValue = q<any>("SELECT sum(value_cents) AS v FROM items WHERE archived = 0").get()?.v || 0;
    const charging = q<any>(
      "SELECT id, inv_no, name, last_charged_at, storage_id FROM items WHERE archived = 0 AND requires_charge = 1 AND (last_charged_at IS NULL OR last_charged_at < ?) ORDER BY last_charged_at ASC LIMIT 30"
    ).all(now() - 20 * 3600000);
    const maintenanceDue = q<any>(
      "SELECT id, inv_no, name, status, next_maintenance_at, maintenance_interval_days FROM items WHERE archived = 0 AND next_maintenance_at IS NOT NULL AND next_maintenance_at <= ? ORDER BY next_maintenance_at ASC LIMIT 20"
    ).all(now() + 14 * 86400000);
    const warrantyDue = q<any>(
      "SELECT id, inv_no, name, warranty_end FROM items WHERE archived = 0 AND warranty_end IS NOT NULL AND warranty_end != '' AND date(warranty_end) <= date('now', '+60 days') ORDER BY warranty_end ASC LIMIT 20"
    ).all();
    const storageCounts = q<any>(
      `SELECT s.id, s.building, s.room, s.cabinet, s.shelf, s.compartment,
              count(i.id) AS item_count,
              sum(CASE WHEN i.status = 'available' THEN 1 ELSE 0 END) AS available,
              sum(CASE WHEN i.status != 'available' THEN 1 ELSE 0 END) AS unavailable
       FROM storages s LEFT JOIN items i ON i.storage_id = s.id AND i.archived = 0
       GROUP BY s.id ORDER BY s.building, s.room, s.cabinet, coalesce(s.compartment, s.shelf)`
    ).all();
    const repairs = q<any>(
      `SELECT r.*, i.name AS item_name, i.inv_no FROM repairs r JOIN items i ON i.id = r.item_id
       WHERE r.status IN ('open','in_repair') ORDER BY r.created_at DESC LIMIT 20`
    ).all();
    return ctx.json({
      status_counts: statusCounts,
      categories,
      total_value_cents: totalValue,
      needs_charging: decorateItems(charging),
      storages: storageCounts.map((s: any) => ({ ...s, label: storageLabel(s) })),
      maintenance_due: maintenanceDue,
      warranty_due: warrantyDue,
      repairs,
    });
  },
  { permission: "inventory.view" }
);

GET(
  "/api/inventory/items/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const row = q<any>("SELECT i.* FROM items i WHERE i.id = ?").get(ctx.params.id);
    if (!row) throw bad("Gerät nicht gefunden.", 404, "NOT_FOUND");
    const item = decorateItems([row])[0];
    const loans = q<any>(
      `SELECT l.id, l.code, l.status, l.starts_at, l.due_at, l.issued_at, l.returned_at, l.condition_in,
              u.display_name AS teacher_name, li.condition_out
       FROM loan_items li JOIN loans l ON l.id = li.loan_id
       LEFT JOIN users u ON u.id = l.teacher_id
       WHERE li.item_id = ? ORDER BY l.created_at DESC LIMIT 15`
    ).all(row.id);
    const repairs = q<any>(
      `SELECT r.*, u.display_name AS reporter_name FROM repairs r LEFT JOIN users u ON u.id = r.reported_by
       WHERE r.item_id = ? ORDER BY r.created_at DESC`
    ).all(row.id);
    const canSeeInternal = can(ctx.user, "inventory.manage");
    const comments = q<any>(
      `SELECT c.*, u.display_name AS author_name FROM comments c LEFT JOIN users u ON u.id = c.author_id
       WHERE c.entity_type = 'item' AND c.entity_id = ? ${canSeeInternal ? "" : "AND c.internal = 0"} ORDER BY c.created_at ASC`
    ).all(row.id);
    const kb = q<any>(
      "SELECT id, title, slug, category FROM knowledge_articles WHERE published = 1 AND (item_category = ? OR item_category IS NULL) ORDER BY item_category DESC LIMIT 5"
    ).all(row.category);
    const events = q<any>(
      `SELECT e.*, u.display_name AS user_name FROM item_events e LEFT JOIN users u ON u.id = e.user_id
       WHERE e.item_id = ? ORDER BY e.created_at DESC LIMIT 120`
    ).all(row.id).map(itemEventOut);
    const roomId = item.storage?.room_id || null;
    const tickets = can(ctx.user, "tickets.view")
      ? (() => {
          const ticketScope = ticketListScope(can(ctx.user, "tickets.view_all"), ctx.user.id, "tickets");
          return q<any>(
            `SELECT id, code, title, status, priority, created_at FROM tickets
             WHERE (item_id = ? ${roomId ? "OR room_id = ?" : ""}) AND ${ticketScope.where}
             ORDER BY created_at DESC LIMIT 20`
          ).all(row.id, ...(roomId ? [roomId] : []), ...ticketScope.args);
        })()
      : [];
    const repairCosts = q<any>("SELECT coalesce(sum(cost_cents), 0) AS cents FROM repairs WHERE item_id = ?").get(row.id)?.cents || 0;
    return ctx.json({
      item,
      loans,
      repairs,
      comments,
      kb,
      events,
      tickets,
      costs: { repair_cents: repairCosts },
      history_labels: ITEM_EVENT_LABELS,
    });
  },
  { permission: "inventory.view" }
);

POST(
  "/api/inventory/items",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const { fields, files } = await readAnyBody(ctx);
    const name = String(fields.name || "").trim();
    const category = String(fields.category || "").trim();
    if (!name) throw bad("Bitte einen Gerätenamen eingeben.", 400, "INVALID_NAME");
    if (!category) throw bad("Bitte eine Kategorie wählen.", 400, "INVALID_CATEGORY");
    const invNo = String(fields.inv_no || "").trim() || nextCode("INV", 4);
    const exists = q<any>("SELECT id FROM items WHERE lower(inv_no) = lower(?)").get(invNo);
    if (exists) throw bad(`Die Inventarnummer ${invNo} ist bereits vergeben.`, 409, "DUPLICATE_INV_NO");
    const nfc = String(fields.nfc_uid || "").trim().toUpperCase() || null;
    if (nfc && q<any>("SELECT id FROM items WHERE upper(nfc_uid) = ?").get(nfc)) {
      throw bad("Dieser NFC-Tag ist bereits mit einem anderen Gerät verknüpft.", 409, "DUPLICATE_NFC");
    }
    if (fields.storage_id && !q<any>("SELECT id FROM storages WHERE id = ?").get(fields.storage_id)) {
      throw bad("Lagerort nicht gefunden.", 400, "INVALID_STORAGE");
    }
    const status = ITEM_STATUSES.includes(fields.status) ? fields.status : "available";
    const nextMaintenance = toTimestampOrNull(fields.next_maintenance_at);
    const maintenanceInterval =
      fields.maintenance_interval_days === undefined || fields.maintenance_interval_days === ""
        ? null
        : intParam(fields.maintenance_interval_days, 180, 1, 3650);
    const truthy = (value: any) => value === true || value === "true" || value === "1" || value === 1;
    const requiresLicense = truthy(fields.requires_license) ? 1 : 0;
    const requiresInstruction = truthy(fields.requires_instruction) ? 1 : 0;
    const id = uid();
    const ts = now();
    let photo: string | null = null;
    const photoFile = files.find((f) => f.field === "photo");
    if (photoFile) {
      const saved = await saveUpload(photoFile.file, "items", { allowed: ["jpg", "jpeg", "png", "webp"] });
      photo = saved.file;
    }
    q(
      `INSERT INTO items (id, inv_no, name, category, manufacturer, model, serial, barcode, nfc_uid, status, condition, audience,
        storage_id, value_cents, purchase_date, warranty_end, next_maintenance_at, last_maintenance_at, maintenance_interval_days,
        notes, requires_charge, requires_license, requires_instruction, photo, archived, created_at, updated_at)
       VALUES (${new Array(27).fill("?").join(",")})`
    ).run(
      id,
      invNo,
      name,
      category,
      String(fields.manufacturer || "").trim() || null,
      String(fields.model || "").trim() || null,
      String(fields.serial || "").trim() || null,
      String(fields.barcode || "").trim() || invNo.toUpperCase(),
      nfc,
      status,
      CONDITION_LEVELS.includes(fields.condition) ? fields.condition : "new",
      ITEM_AUDIENCES.includes(fields.audience) ? fields.audience : "all",
      fields.storage_id || null,
      intParam(fields.value_cents, 0, 0, 100000000),
      String(fields.purchase_date || "").trim() || null,
      String(fields.warranty_end || "").trim() || null,
      nextMaintenance,
      null,
      maintenanceInterval,
      String(fields.notes || "").trim() || null,
      fields.requires_charge === true || fields.requires_charge === "true" || fields.requires_charge === "1" ? 1 : 0,
      requiresLicense,
      requiresInstruction,
      photo,
      0,
      ts,
      ts
    );
    audit(ctx.user.id, "item.created", "item", id, { inv_no: invNo, name }, ctx.ip);
    logItemEvent({ itemId: id, kind: "created", title: "Gerät angelegt", body: `${name} (${invNo})`, refType: "item", refId: id, userId: ctx.user.id });
    changed("inventory");
    const row = q<any>("SELECT * FROM items WHERE id = ?").get(id);
    return ctx.json({ item: decorateItems([row])[0] }, 201);
  },
  { permission: "inventory.manage" }
);

PATCH(
  "/api/inventory/items/bulk",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const body = await ctx.body();
    const snapshots = Array.isArray(body.snapshots)
      ? body.snapshots.slice(0, 500).map((entry: any) => ({
          id: String(entry.id || ""),
          status: ITEM_STATUSES.includes(entry.status) ? entry.status : undefined,
          storage_id: entry.storage_id === undefined ? undefined : entry.storage_id || null,
          category: entry.category === undefined ? undefined : String(entry.category || "").trim() || undefined,
          archived: entry.archived !== undefined ? (entry.archived ? 1 : 0) : undefined,
          kit_ids: Array.isArray(entry.kit_ids) ? [...new Set(entry.kit_ids.map(String).filter(Boolean))] : undefined,
        }))
      : null;
    let ids: string[];
    let fields: Record<string, any> = {};
    if (snapshots) {
      ids = [...new Set<string>(snapshots.map((entry: any) => String(entry.id || "")).filter(Boolean))];
      if (!ids.length) throw bad("Keine Geräte für die Wiederherstellung angegeben.", 400, "NO_IDS");
    } else {
      ids = [...new Set<string>((Array.isArray(body.ids) ? body.ids : []).map(String).filter(Boolean))].slice(0, 500);
      if (!ids.length) throw bad("Bitte mindestens ein Gerät auswählen.", 400, "NO_IDS");
      if ("status" in body) {
        if (!ITEM_STATUSES.includes(body.status)) throw bad("Ungültiger Status.", 400, "INVALID_STATUS");
        fields.status = body.status;
      }
      if ("storage_id" in body) {
        if (body.storage_id && !q<any>("SELECT id FROM storages WHERE id = ?").get(body.storage_id))
          throw bad("Lagerort nicht gefunden.", 400, "INVALID_STORAGE");
        fields.storage_id = body.storage_id || null;
      }
      if ("category" in body) {
        const category = String(body.category || "").trim();
        if (!category) throw bad("Die Kategorie darf nicht leer sein.", 400, "INVALID_CATEGORY");
        fields.category = category;
      }
      if ("archived" in body) fields.archived = body.archived ? 1 : 0;
      if ("kit_id" in body) {
        const kitId = body.kit_id ? String(body.kit_id) : null;
        if (kitId && !q<any>("SELECT id FROM kits WHERE id = ?").get(kitId)) throw bad("Set nicht gefunden.", 400, "INVALID_KIT");
        fields.kit_id = kitId;
      }
      if (!Object.keys(fields).length) throw bad("Bitte mindestens eine Änderung auswählen.", 400, "NO_CHANGES");
    }
    const rows = q<any>(`SELECT * FROM items WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids);
    if (rows.length !== ids.length) throw bad("Mindestens ein Gerät wurde nicht gefunden.", 404, "NOT_FOUND");
    const storageIdsToCheck = new Set<string>();
    if (fields.storage_id) storageIdsToCheck.add(String(fields.storage_id));
    for (const entry of snapshots || []) if (entry.storage_id) storageIdsToCheck.add(String(entry.storage_id));
    for (const storageId of storageIdsToCheck) {
      if (!q<any>("SELECT id FROM storages WHERE id = ?").get(storageId)) throw bad("Lagerort nicht gefunden.", 400, "INVALID_STORAGE");
    }
    const previous = rows.map((row) => ({
      id: row.id,
      status: row.status,
      storage_id: row.storage_id ?? null,
      category: row.category,
      archived: row.archived ? 1 : 0,
      kit_ids: q<any>("SELECT kit_id FROM kit_items WHERE item_id = ?").all(row.id).map((entry: any) => entry.kit_id),
    }));
    let updated = 0;
    tx(() => {
    for (const row of rows) {
      const patch = snapshots ? snapshots.find((entry: any) => entry.id === row.id) || {} : fields;
      const entries = Object.entries(patch).filter(([key, value]) => !["id", "kit_id", "kit_ids"].includes(key) && value !== undefined);
      const restoreKits = snapshots ? patch.kit_ids : undefined;
      const setKit = !snapshots && "kit_id" in patch ? patch.kit_id : undefined;
      if (!entries.length && restoreKits === undefined && setKit === undefined) continue;
      const changes: string[] = [];
      if (entries.length) {
        const sql = entries.map(([key]) => `${key} = ?`).join(", ");
        const args = entries.map(([, value]) => value);
        q(`UPDATE items SET ${sql}, updated_at = ? WHERE id = ?`).run(...args, now(), row.id);
        changes.push(...entries.map(([key, value]) => `${key}: ${row[key] ?? "—"} → ${value ?? "—"}`));
      }
      if (Array.isArray(restoreKits)) {
        q("DELETE FROM kit_items WHERE item_id = ?").run(row.id);
        for (const kitId of restoreKits) {
          if (!q<any>("SELECT id FROM kits WHERE id = ?").get(kitId)) continue;
          q("INSERT INTO kit_items (id, kit_id, item_id, qty, optional) VALUES (?,?,?,?,0)").run(uid(), kitId, row.id, 1);
        }
        changes.push("Sets wiederhergestellt");
      } else if (!snapshots && setKit !== undefined) {
        q("DELETE FROM kit_items WHERE item_id = ?").run(row.id);
        if (setKit) {
          q("INSERT INTO kit_items (id, kit_id, item_id, qty, optional) VALUES (?,?,?,?,0)").run(uid(), setKit, row.id, 1);
        }
        changes.push(setKit ? `Set: ${setKit}` : "Aus Sets entfernt");
      }
      logItemEvent({
        itemId: row.id,
        kind: snapshots ? "updated" : patch.status && patch.status !== row.status ? "status" : "updated",
        title: snapshots ? "Sammelbearbeitung rückgängig gemacht" : "Sammelbearbeitung",
        body: changes.join(" · "),
        refType: "item",
        refId: row.id,
        userId: ctx.user.id,
      });
      updated += 1;
    }
    });
    audit(ctx.user.id, snapshots ? "items.bulk_restored" : "items.bulk_updated", "item", null, { ids, fields, snapshots: snapshots ? snapshots.length : undefined }, ctx.ip);
    changed("inventory");
    return ctx.json({ ok: true, updated, previous });
  },
  { permission: "inventory.manage" }
);


PATCH(
  "/api/inventory/items/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM items WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Gerät nicht gefunden.", 404, "NOT_FOUND");
    const body = await ctx.body();
    assertFreshUpdate(body, row.updated_at, "Das Gerät");
    const allowed = [
      "name",
      "category",
      "manufacturer",
      "model",
      "serial",
      "barcode",
      "nfc_uid",
      "storage_id",
      "notes",
      "purchase_date",
      "warranty_end",
      "next_maintenance_at",
      "last_maintenance_at",
      "maintenance_interval_days",
      "condition",
      "audience",
      "status",
      "value_cents",
      "requires_charge",
      "requires_license",
      "requires_instruction",
    ];
    const updates: string[] = [];
    const args: any[] = [];
    const changes: Record<string, any> = {};
    for (const key of allowed) {
      if (!(key in body)) continue;
      let value = body[key];
      if (["requires_charge", "requires_license", "requires_instruction"].includes(key)) value = value ? 1 : 0;
      if (key === "value_cents") value = intParam(value, 0, 0, 100000000);
      if (key === "nfc_uid") {
        value = String(value || "").trim().toUpperCase() || null;
        if (value && q<any>("SELECT id FROM items WHERE upper(nfc_uid) = ? AND id != ?").get(value, row.id)) {
          throw bad("Dieser NFC-Tag ist bereits mit einem anderen Gerät verknüpft.", 409, "DUPLICATE_NFC");
        }
      }
      if (key === "storage_id" && value && !q<any>("SELECT id FROM storages WHERE id = ?").get(value)) {
        throw bad("Lagerort nicht gefunden.", 400, "INVALID_STORAGE");
      }
      if (key === "next_maintenance_at" || key === "last_maintenance_at") value = toTimestampOrNull(value);
      if (key === "maintenance_interval_days") value = value === null || value === "" ? null : intParam(value, 180, 1, 3650);
      if (key === "status" && !ITEM_STATUSES.includes(value)) throw bad("Ungültiger Status.", 400, "INVALID_STATUS");
      if (key === "condition" && !CONDITION_LEVELS.includes(value)) throw bad("Ungültiger Zustand.", 400, "INVALID_CONDITION");
      if (key === "audience" && !ITEM_AUDIENCES.includes(value)) throw bad("Ungültige Zielgruppe.", 400, "INVALID_AUDIENCE");
      if (["name", "category"].includes(key) && !String(value || "").trim()) {
        throw bad(`${key === "name" ? "Der Gerätename" : "Die Kategorie"} darf nicht leer sein.`, 400);
      }
      if (value !== row[key]) changes[key] = value;
      updates.push(`${key} = ?`);
      args.push(value === "" ? null : value);
    }
    if (!updates.length) return ctx.json({ ok: true, item: decorateItems([row])[0] });
    updates.push("updated_at = ?");
    args.push(now(), row.id);
    q(`UPDATE items SET ${updates.join(", ")} WHERE id = ?`).run(...args);
    audit(ctx.user.id, "item.updated", "item", row.id, changes, ctx.ip);
    if (Object.keys(changes).length) {
      const labelFor = (key: string) =>
        ({
          name: "Name",
          category: "Kategorie",
          manufacturer: "Hersteller",
          model: "Modell",
          serial: "Seriennummer",
          barcode: "Barcode",
          nfc_uid: "NFC-Tag",
          storage_id: "Lagerort",
          notes: "Notizen",
          purchase_date: "Kaufdatum",
          warranty_end: "Garantieende",
          next_maintenance_at: "Nächste Wartung",
          last_maintenance_at: "Letzte Wartung",
          maintenance_interval_days: "Wartungsintervall",
          condition: "Zustand",
          audience: "Zielgruppe",
          status: "Status",
          value_cents: "Wert",
          requires_charge: "Ladepflicht",
          requires_license: "Geräteführerschein erforderlich",
          requires_instruction: "Einweisung erforderlich",
        } as Record<string, string>)[key] || key;
      const changedKeys = Object.keys(changes);
      if (changes.status !== undefined) {
        logItemEvent({
          itemId: row.id,
          kind: "status",
          title: `Status: ${ITEM_STATUS_LABELS[row.status] || row.status} → ${ITEM_STATUS_LABELS[changes.status] || changes.status}`,
          refType: "item",
          refId: row.id,
          userId: ctx.user.id,
        });
      }
      if (changes.condition !== undefined) {
        logItemEvent({
          itemId: row.id,
          kind: "condition",
          title: `Zustand geändert: ${row.condition || "—"} → ${changes.condition || "—"}`,
          refType: "item",
          refId: row.id,
          userId: ctx.user.id,
        });
      }
      const otherKeys = changedKeys.filter((key) => key !== "status" && key !== "condition");
      if (otherKeys.length) {
        logItemEvent({
          itemId: row.id,
          kind: "updated",
          title: "Gerät geändert",
          body: otherKeys.map(labelFor).join(", "),
          refType: "item",
          refId: row.id,
          userId: ctx.user.id,
        });
      }
    }
    changed("inventory", { id: row.id });
    return ctx.json({ ok: true, item: decorateItems([q<any>("SELECT * FROM items WHERE id = ?").get(row.id)])[0] });
  },
  { permission: "inventory.manage" }
);

