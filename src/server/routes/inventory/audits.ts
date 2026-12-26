import { audit, notify, now, q, requirePerm, tx, uid } from "../../db";
import { bad, csvResponse, GET, PATCH, POST } from "../../http";
import { changed } from "../../realtime";
import { serializeItem, storageLabel, validateSignature } from "../../domain";
import { ITEM_STATUS_LABELS } from "../../../shared/domain.js";

const REPORT_COLUMNS: [string, string][] = [
  ["report_type", "Art"],
  ["inv_no", "Inventarnummer"],
  ["scan_code", "Scan-Code"],
  ["name", "Bezeichnung"],
  ["category", "Kategorie"],
  ["expected_storage_label", "Erwarteter Lagerort"],
  ["current_storage_label", "Aktueller Lagerort"],
  ["status", "Status"],
  ["hint", "Hinweis"],
];
const AUDIT_REPORT_CSV_COLUMNS = REPORT_COLUMNS.map(([, label]) => label);

function storageParts(row: any, prefix: string) {
  return [
    row[`${prefix}_building`],
    row[`${prefix}_room`],
    row[`${prefix}_cabinet`],
    row[`${prefix}_compartment`] || row[`${prefix}_shelf`],
  ]
    .filter(Boolean)
    .join(" · ");
}

function roomNumberKey(value: any): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^r/, "");
}

/**
 * Resolve the free-text scope of an inventory audit (room number, room name,
 * storage text or device name) to the matching active devices.
 */
function auditItemsForNote(note: string) {
  const raw = note.trim();
  if (!raw) return [];
  const lower = raw.toLowerCase();
  const itemIds = new Set<string>();
  const addItems = (rows: any[]) => {
    for (const row of rows) itemIds.add(row.id);
  };
  const rooms = q<any>("SELECT id, name, number FROM rooms").all();
  const numberKey = roomNumberKey(raw);
  const matchedRooms = rooms.filter((room: any) => {
    const name = String(room.name || "").trim().toLowerCase();
    const number = String(room.number || "").trim().toLowerCase();
    if (number && (number === lower || roomNumberKey(room.number) === numberKey)) return true;
    if (name && (name === lower || name.includes(lower) || lower.includes(name))) return true;
    return false;
  });
  if (matchedRooms.length) {
    const roomIds = matchedRooms.map((room: any) => room.id);
    const roomNames = matchedRooms.map((room: any) => String(room.name || "").trim().toLowerCase()).filter(Boolean);
    const storages = q<any>("SELECT * FROM storages").all().filter((storage: any) => {
      if (storage.room_id && roomIds.includes(storage.room_id)) return true;
      const room = String(storage.room || "").trim().toLowerCase();
      return Boolean(room) && roomNames.includes(room);
    });
    if (storages.length) {
      const ids = storages.map((storage: any) => storage.id);
      addItems(
        q<any>(`SELECT * FROM items WHERE archived = 0 AND storage_id IN (${ids.map(() => "?").join(",")})`).all(...ids)
      );
    }
  }
  if (!itemIds.size) {
    const like = `%${lower}%`;
    const storages = q<any>(
      `SELECT * FROM storages WHERE lower(coalesce(code,'')) LIKE ? OR lower(coalesce(room,'')) LIKE ?
         OR lower(coalesce(building,'')) LIKE ? OR lower(coalesce(cabinet,'')) LIKE ?
         OR lower(coalesce(compartment,'')) LIKE ? OR lower(coalesce(shelf,'')) LIKE ?`
    ).all(like, like, like, like, like, like);
    if (storages.length) {
      const ids = storages.map((storage: any) => storage.id);
      addItems(
        q<any>(`SELECT * FROM items WHERE archived = 0 AND storage_id IN (${ids.map(() => "?").join(",")})`).all(...ids)
      );
    }
  }
  if (!itemIds.size) {
    const like = `%${lower}%`;
    addItems(q<any>("SELECT * FROM items WHERE archived = 0 AND (lower(name) LIKE ? OR lower(inv_no) LIKE ?)").all(like, like));
  }
  if (!itemIds.size) return [];
  const ids = [...itemIds];
  return q<any>(`SELECT * FROM items WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY name`).all(...ids);
}

function auditSummary(id: string) {
  const rawRows = q<any>(
    `SELECT ae.*, i.name AS item_name, i.inv_no, i.category, i.status AS item_status,
            es.building AS es_building, es.room AS es_room, es.cabinet AS es_cabinet,
            es.shelf AS es_shelf, es.compartment AS es_compartment,
            cs.building AS cs_building, cs.room AS cs_room, cs.cabinet AS cs_cabinet,
            cs.shelf AS cs_shelf, cs.compartment AS cs_compartment
     FROM audit_entries ae
     LEFT JOIN items i ON i.id = ae.item_id
     LEFT JOIN storages es ON es.id = ae.expected_storage
     LEFT JOIN storages cs ON cs.id = i.storage_id
     WHERE ae.audit_id = ? ORDER BY ae.found ASC, i.name`
  ).all(id);
  const rows = rawRows.map((row: any) => ({
    ...row,
    expected_storage_label:
      row.expected_storage === "__unexpected__"
        ? null
        : storageParts(row, "es") || (row.item_id ? "Nicht zugewiesen" : null),
    current_storage_label: row.item_id ? storageParts(row, "cs") || "Nicht zugewiesen" : null,
  }));
  const missing = rows.filter((r: any) => !r.found && r.item_id);
  const unexpected = rows.filter((r: any) => r.found && (!r.item_id || r.expected_storage === "__unexpected__"));
  return { rows, missing, unexpected };
}

/**
 * Shared report model for the printed report and the CSV export. Both outputs
 * use the same types, hints and labels from this single source. Inventory
 * audits never store or report monetary values.
 */
function auditReportEntries(auditRow: any, summary: ReturnType<typeof auditSummary>) {
  const statusLabel = (status: any) => (ITEM_STATUS_LABELS as Record<string, string>)[status] || status || "";
  const missingTitle = auditRow.status === "finished" ? "Nicht gescannt" : "Noch nicht gescannt";
  const entries: Record<string, any>[] = [];
  for (const entry of summary.missing) {
    entries.push({
      kind: "missing",
      report_type: "Fehlt",
      inv_no: entry.inv_no || "",
      scan_code: entry.code || "",
      name: entry.item_name || "Unbekannt",
      category: entry.category || "",
      expected_storage_label: entry.expected_storage_label || "",
      current_storage_label: entry.current_storage_label || "",
      status: statusLabel(entry.item_status),
      hint: missingTitle,
    });
  }
  for (const entry of summary.unexpected) {
    const known = Boolean(entry.item_id);
    entries.push({
      kind: known ? "unexpected" : "unknown",
      report_type: known ? "Unerwartet" : "Unbekannter Code",
      inv_no: known ? entry.inv_no || "" : "",
      scan_code: entry.code || (known ? entry.inv_no || "" : ""),
      name: known ? entry.item_name || "Unbekannt" : "Unbekannter Code",
      category: known ? entry.category || "" : "",
      expected_storage_label: "",
      current_storage_label: known ? entry.current_storage_label || "" : "",
      status: known ? statusLabel(entry.item_status) : "",
      hint: known
        ? auditRow.storage_filter
          ? "Nicht im erwarteten Bestand (Lagerort-Filter)"
          : auditRow.start_note
            ? "Nicht im erwarteten Bestand (Bereich)"
            : "Nicht im erwarteten Bestand"
        : "Kein Gerät mit diesem Code im Inventar",
    });
  }
  return entries;
}

function auditReportCsvRows(entries: Record<string, any>[]) {
  return entries.map((entry) =>
    Object.fromEntries(REPORT_COLUMNS.map(([key, label]) => [label, entry[key] ?? ""]))
  );
}

function auditWithMeta(id: string) {
  const row = q<any>(
    `SELECT a.*, u.display_name AS started_by_name, su.display_name AS signed_by_name
     FROM inventory_audits a
     LEFT JOIN users u ON u.id = a.started_by
     LEFT JOIN users su ON su.id = a.signed_by
     WHERE a.id = ?`
  ).get(id);
  if (!row) return null;
  const filterStorage = row.storage_filter
    ? q<any>("SELECT * FROM storages WHERE id = ?").get(row.storage_filter)
    : null;
  const scopeLabel = row.storage_filter
    ? filterStorage
      ? storageLabel(filterStorage)
      : "Gelöschter Lagerort"
    : row.start_note
      ? String(row.start_note)
      : "Alle Lagerorte";
  return {
    ...row,
    has_signature: Boolean(row.signature_png),
    storage_filter_label: scopeLabel,
  };
}

GET(
  "/api/inventory/audits",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.audit");
    const audits = q<any>(
      `SELECT a.*, u.display_name AS started_by_name FROM inventory_audits a LEFT JOIN users u ON u.id = a.started_by ORDER BY a.started_at DESC LIMIT 50`
    ).all();
    return ctx.json({ audits });
  },
  { permission: "inventory.audit" }
);

POST(
  "/api/inventory/audits",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.audit");
    const body = await ctx.body();
    const storageId = body.storage_id ? String(body.storage_id).trim() : null;
    const startNote = String(body.start_note ?? body.note ?? "").trim().slice(0, 200) || null;
    let items: any[];
    if (storageId) {
      items = q<any>("SELECT * FROM items WHERE storage_id = ? AND archived = 0").all(storageId);
    } else if (startNote) {
      items = auditItemsForNote(startNote);
    } else {
      items = q<any>("SELECT * FROM items WHERE archived = 0").all();
    }
    if (!items.length) {
      throw bad(
        startNote
          ? `Für „${startNote}“ wurden keine passenden aktiven Geräte gefunden.`
          : "In diesem Bereich gibt es keine Geräte für die Inventur.",
        400,
        "NOTHING_TO_AUDIT"
      );
    }
    const id = uid();
    tx(() => {
      q(
        "INSERT INTO inventory_audits (id, started_by, started_at, status, expected_count, storage_filter, start_note) VALUES (?,?,?,'running',?,?,?)"
      ).run(id, ctx.user.id, now(), items.length, storageId, startNote);
      for (const item of items) {
        q("INSERT INTO audit_entries (id, audit_id, item_id, found, expected_storage) VALUES (?,?,?,0,?)").run(
          uid(),
          id,
          item.id,
          item.storage_id
        );
      }
    });
    audit(ctx.user.id, "audit.started", "audit", id, { expected: items.length, storageId, startNote }, ctx.ip);
    return ctx.json({ ok: true, audit: q<any>("SELECT * FROM inventory_audits WHERE id = ?").get(id) }, 201);
  },
  { permission: "inventory.audit" }
);

GET(
  "/api/inventory/audits/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.audit");
    const row = auditWithMeta(ctx.params.id);
    if (!row) throw bad("Inventur nicht gefunden.", 404);
    const summary = auditSummary(row.id);
    const finished = row.status === "finished";
    return ctx.json({
      audit: row,
      entries: summary.rows,
      missing: summary.missing,
      unexpected: summary.unexpected,
      report: finished ? auditReportEntries(row, summary) : [],
    });
  },
  { permission: "inventory.audit" }
);

GET(
  "/api/inventory/audits/:id/export.csv",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.audit");
    requirePerm(ctx.user, "export.data");
    const row = auditWithMeta(ctx.params.id);
    if (!row) throw bad("Inventur nicht gefunden.", 404);
    if (row.status !== "finished") {
      throw bad("Der Inventurbericht ist erst nach Abschluss der Inventur verfügbar.", 409, "REPORT_NOT_READY");
    }
    const summary = auditSummary(row.id);
    return csvResponse(
      auditReportCsvRows(auditReportEntries(row, summary)),
      `inventur-${String(row.id).slice(0, 8)}.csv`,
      AUDIT_REPORT_CSV_COLUMNS
    );
  },
  { permission: "inventory.audit" }
);

POST(
  "/api/inventory/audits/:id/scan",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.audit");
    const auditRow = q<any>("SELECT * FROM inventory_audits WHERE id = ?").get(ctx.params.id);
    if (!auditRow) throw bad("Inventur nicht gefunden.", 404);
    if (auditRow.status !== "running") throw bad("Diese Inventur ist bereits abgeschlossen.", 409, "AUDIT_CLOSED");
    const body = await ctx.body();
    const raw = String(body.code || "").replace(/^TEC:/i, "").trim();
    if (!raw) throw bad("Bitte einen Scan-Code eingeben.", 400);
    const lowerRaw = raw.toLowerCase();
    const item =
      q<any>("SELECT * FROM items WHERE inv_no = ? COLLATE NOCASE").get(raw) ||
      q<any>("SELECT * FROM items WHERE barcode = ? COLLATE NOCASE").get(raw) ||
      q<any>("SELECT * FROM items WHERE nfc_uid = ? COLLATE NOCASE").get(raw.toUpperCase()) ||
      q<any>("SELECT * FROM items WHERE lower(name) = ? AND archived = 0 ORDER BY inv_no LIMIT 1").get(lowerRaw) ||
      q<any>(
        "SELECT * FROM items WHERE archived = 0 AND (lower(name) LIKE ? OR lower(inv_no) LIKE ?) ORDER BY name LIMIT 1"
      ).get(`%${lowerRaw}%`, `%${lowerRaw}%`);
    if (!item) {
      const existing = q<any>(
        "SELECT id FROM audit_entries WHERE audit_id = ? AND item_id IS NULL AND code = ? COLLATE NOCASE"
      ).get(auditRow.id, raw);
      if (existing) {
        q("UPDATE audit_entries SET scanned_at = ? WHERE id = ?").run(now(), existing.id);
      } else {
        q("INSERT INTO audit_entries (id, audit_id, item_id, code, found, scanned_at) VALUES (?,?,NULL,?,1,?)").run(
          uid(),
          auditRow.id,
          raw,
          now()
        );
      }
    } else {
      const entry = q<any>("SELECT * FROM audit_entries WHERE audit_id = ? AND item_id = ?").get(auditRow.id, item.id);
      if (entry) {
        q("UPDATE audit_entries SET found = 1, scanned_at = ? WHERE id = ?").run(now(), entry.id);
      } else {
        q("INSERT INTO audit_entries (id, audit_id, item_id, code, found, scanned_at, expected_storage) VALUES (?,?,?,?,1,?,'__unexpected__')").run(
          uid(),
          auditRow.id,
          item.id,
          raw,
          now()
        );
      }
    }
    const found = q<any>("SELECT count(*) AS c FROM audit_entries WHERE audit_id = ? AND found = 1").get(auditRow.id)?.c || 0;
    q("UPDATE inventory_audits SET found_count = ? WHERE id = ?").run(found, auditRow.id);
    if (!item) return ctx.json({ ok: true, unexpected: true, code: raw });
    return ctx.json({ ok: true, item: serializeItem(item), found, expected: auditRow.expected_count });
  },
  { permission: "inventory.audit" }
);

POST(
  "/api/inventory/audits/:id/finish",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.audit");
    const row = q<any>("SELECT * FROM inventory_audits WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Inventur nicht gefunden.", 404);
    if (row.status === "finished") return ctx.json({ ok: true, missing: row.missing_count, unexpected: row.unexpected_count });
    const body = await ctx.body();
    validateSignature(body.signature);
    const summary = auditSummary(row.id);
    const ts = now();
    q(
      `UPDATE inventory_audits SET status = 'finished', finished_at = ?, found_count = ?, missing_count = ?,
       unexpected_count = ?, notes = ?, signature_png = ?, signed_at = ?, signed_by = ? WHERE id = ?`
    ).run(
      ts,
      summary.rows.filter((r) => r.found).length,
      summary.missing.length,
      summary.unexpected.length,
      String(body.notes || "").trim() || null,
      String(body.signature),
      ts,
      ctx.user.id,
      row.id
    );
    audit(
      ctx.user.id,
      "audit.finished",
      "audit",
      row.id,
      { missing: summary.missing.length, unexpected: summary.unexpected.length },
      ctx.ip
    );
    if (summary.missing.length) {
      notify({
        role: "staff",
        kind: "audit.missing",
        title: `Inventur: ${summary.missing.length} fehlende(s) Gerät(e)`,
        body: summary.missing
          .map((m: any) => `${m.item_name} (${m.inv_no})`)
          .join(", ")
          .slice(0, 400),
        level: "warn",
        link: `/inventory?tab=audits`,
      });
    }
    changed("inventory");
    return ctx.json({ ok: true, missing: summary.missing.length, unexpected: summary.unexpected.length });
  },
  { permission: "inventory.audit" }
);

PATCH(
  "/api/inventory/audits/:id/signature",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.audit");
    const row = q<any>("SELECT * FROM inventory_audits WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Inventur nicht gefunden.", 404);
    if (row.status !== "finished") {
      throw bad("Die Unterschrift kann erst nach Abschluss der Inventur gespeichert werden.", 409, "AUDIT_NOT_FINISHED");
    }
    const body = await ctx.body();
    validateSignature(body.signature);
    const ts = now();
    q("UPDATE inventory_audits SET signature_png = ?, signed_at = ?, signed_by = ? WHERE id = ?").run(
      String(body.signature),
      ts,
      ctx.user.id,
      row.id
    );
    audit(ctx.user.id, "audit.signed", "audit", row.id, { updated: Boolean(row.signature_png) }, ctx.ip);
    changed("inventory");
    return ctx.json({ ok: true, audit: auditWithMeta(row.id) });
  },
  { permission: "inventory.audit" }
);
