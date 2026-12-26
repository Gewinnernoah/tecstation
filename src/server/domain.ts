import { audit, getSetting, notify, now, parseJson, q, uid } from "./db";
import { bad, saveUpload } from "./http";
import { inspectSignatureDataUrl } from "./signature";
import { currentPeriod, nextBreakWindow, type ScheduleSettings, breakWindows } from "./time";

export const LOAN_OPEN_STATUSES = ["requested", "approved", "issued", "overdue"];
export const LOAN_BLOCKING_STATUSES = ["approved", "issued", "overdue"];
export { ITEM_STATUSES } from "../shared/domain.js";
import { roomText } from "../shared/domain.js";
export const ITEM_AUDIENCES = ["all", "teachers", "staff"] as const;

/** Which borrower roles may take a device, based on the device's audience setting. */
export function audienceAllows(item: any, role: string | null | undefined): boolean {
  const audience = item?.audience || "all";
  if (audience === "all") return true;
  if (role === "admin" || role === "staff") return true;
  if (audience === "teachers") return role === "teacher";
  return false;
}

export function userById(id: string | null | undefined) {
  if (!id) return null;
  const row = q<any>("SELECT id, username, display_name, role, email, subject, avatar_color, avatar_file FROM users WHERE id = ?").get(id) || null;
  return row ? { ...row, avatar_url: row.avatar_file ? `/files/${row.avatar_file}` : null } : null;
}

export function userName(id: string | null | undefined): string {
  return userById(id)?.display_name || "—";
}

export function storageOf(id: string | null | undefined) {
  if (!id) return null;
  return q<any>("SELECT * FROM storages WHERE id = ?").get(id) || null;
}

export function storageLabel(s: any): string {
  if (!s) return "Nicht zugewiesen";
  return [s.building, roomText(s.room), s.cabinet, s.compartment || s.shelf].filter(Boolean).join(" · ");
}

export function roomOf(id: string | null | undefined) {
  if (!id) return null;
  return q<any>("SELECT * FROM rooms WHERE id = ?").get(id) || null;
}

/** Resolve a storage location's room by its name and building. */
export function resolveRoomId(building: string | null | undefined, room: string | null | undefined): string | null {
  const roomName = String(room || "").trim();
  if (!roomName) return null;
  const buildingName = String(building || "").trim();
  const exact = q<any>(
    `SELECT id FROM rooms
     WHERE lower(trim(name)) = lower(?) AND lower(trim(coalesce(building,''))) = lower(?)
     ORDER BY rowid LIMIT 1`
  ).get(roomName, buildingName);
  if (exact) return exact.id;
  if (buildingName) return null;
  const matches = q<any>(
    "SELECT id FROM rooms WHERE lower(trim(name)) = lower(?) ORDER BY rowid LIMIT 2"
  ).all(roomName);
  return matches.length === 1 ? matches[0].id : null;
}

export function serializeItem(row: any, extras: { loan?: any; storage?: any } = {}) {
  const storage = extras.storage ?? (row.storage_id ? storageOf(row.storage_id) : null);
  return {
    ...row,
    requires_charge: Boolean(row.requires_charge),
    requires_license: Boolean(row.requires_license),
    requires_instruction: Boolean(row.requires_instruction),
    archived: Boolean(row.archived),
    storage,
    storage_label: storageLabel(storage),
    shelf_label: storage ? [storage.cabinet, storage.compartment || storage.shelf].filter(Boolean).join(" ") : "—",
    active_loan: extras.loan || null,
    qr_payload: `TEC:${row.inv_no}`,
  };
}

export function decorateItems(rows: any[]) {
  if (!rows.length) return [];
  const storageIds = [...new Set(rows.map((r) => r.storage_id).filter(Boolean))];
  const storages = new Map<string, any>();
  if (storageIds.length) {
    const list = q<any>(
      `SELECT * FROM storages WHERE id IN (${storageIds.map(() => "?").join(",")})`
    ).all(...storageIds);
    for (const s of list) storages.set(s.id, s);
  }
  const ids = rows.map((r) => r.id);
  const loans = new Map<string, any>();
  const active = q<any>(
    `SELECT l.id, l.code, l.status, l.due_at, l.teacher_id, l.room_id, li.item_id, u.display_name AS teacher_name
     FROM loan_items li JOIN loans l ON l.id = li.loan_id
     LEFT JOIN users u ON u.id = l.teacher_id
     WHERE li.returned = 0 AND l.status IN ('issued','overdue','approved') AND li.item_id IN (${ids.map(() => "?").join(",")})
     ORDER BY l.starts_at DESC`
  ).all(...ids);
  for (const l of active) if (!loans.has(l.item_id)) loans.set(l.item_id, l);

  const repairs = new Map<string, number>();
  const openRepairs = q<any>(
    `SELECT item_id, count(*) AS c FROM repairs WHERE status IN ('open','in_repair') AND item_id IN (${ids.map(() => "?").join(",")}) GROUP BY item_id`
  ).all(...ids);
  for (const r of openRepairs) repairs.set(r.item_id, r.c);

  return rows.map((r) =>
    serializeItem(r, { loan: loans.get(r.id) || null, storage: r.storage_id ? storages.get(r.storage_id) : null }) as any
  );
}

export function refreshItemStatuses() {
  const ts = now();
  q(
    `UPDATE items SET status = 'borrowed', updated_at = ?
     WHERE status = 'available' AND id IN (
       SELECT li.item_id FROM loan_items li JOIN loans l ON l.id = li.loan_id
       WHERE li.returned = 0 AND l.status IN ('issued','overdue')
     )`
  ).run(ts);
  q(
    `UPDATE items SET status = 'available', updated_at = ?
     WHERE status = 'borrowed' AND id NOT IN (
       SELECT li.item_id FROM loan_items li JOIN loans l ON l.id = li.loan_id
       WHERE li.returned = 0 AND l.status IN ('issued','overdue')
     )`
  ).run(ts);
}

export function refreshOverdueLoans() {
  const lending = getSetting("lending");
  const grace = (Number(lending.overdue_grace_minutes) || 0) * 60000;
  const ts = now();
  const updated = q(
    "UPDATE loans SET status = 'overdue', updated_at = ? WHERE status = 'issued' AND due_at + ? < ?"
  ).run(ts, grace, ts);
  if (updated.changes > 0) refreshItemStatuses();
  return updated.changes;
}

export function recommendForRoom(roomId: string | null, startsAt: number, dueAt: number, limit = 8, viewerRole?: string) {
  const room = roomId ? roomOf(roomId) : null;
  const items = q<any>(
    `SELECT i.* FROM items i WHERE i.archived = 0 AND i.status = 'available' ORDER BY i.category, i.name`
  )
    .all()
    .filter((i: any) => viewerRole === undefined || audienceAllows(i, viewerRole));
  const busyIds = new Set(
    q<any>(
      `SELECT DISTINCT li.item_id FROM loan_items li JOIN loans l ON l.id = li.loan_id
       WHERE li.returned = 0 AND l.status IN ('approved','issued','overdue') AND l.starts_at < ? AND l.due_at > ?`
    )
      .all(dueAt, startsAt)
      .map((r) => r.item_id)
  );

  // Historical usage for the room and globally.
  const roomUsage = new Map<string, number>();
  if (roomId) {
    const rows = q<any>(
      `SELECT li.item_id, count(*) AS c FROM loan_items li JOIN loans l ON l.id = li.loan_id
       WHERE l.room_id = ? AND l.created_at > ? GROUP BY li.item_id`
    ).all(roomId, now() - 120 * 86400000);
    for (const r of rows) roomUsage.set(r.item_id, r.c);
  }
  const globalUsage = new Map<string, number>();
  for (const r of q<any>(
    `SELECT li.item_id, count(*) AS c FROM loan_items li JOIN loans l ON l.id = li.loan_id
     WHERE l.created_at > ? GROUP BY li.item_id`
  ).all(now() - 120 * 86400000)) {
    globalUsage.set(r.item_id, r.c);
  }

  const adapterNeed = (room?.requires_adapter || "").toUpperCase();
  const adapterMatch = (item: any) => {
    if (!adapterNeed) return false;
    const text = `${item.name} ${item.category} ${item.model || ""}`.toUpperCase();
    if (adapterNeed === "HDMI") return text.includes("HDMI");
    if (adapterNeed === "VGA") return text.includes("VGA");
    if (adapterNeed === "USB-C") return text.includes("USB-C") || text.includes("USB C");
    return text.includes(adapterNeed);
  };

  const scored = items
    .filter((i) => !busyIds.has(i.id))
    .map((item) => {
      const reasons: string[] = [];
      let score = 0;
      if (adapterMatch(item)) {
        score += 60;
        reasons.push(`Raum benötigt ${adapterNeed} — dieser Adapter passt`);
      }
      const cat = (item.category || "").toLowerCase();
      if (cat.includes("projector") || cat.includes("beamer")) {
        score += 24;
        reasons.push("Häufig für Präsentationen genutzt");
      }
      if (cat.includes("speaker")) {
        score += 12;
        reasons.push("Ton für den Raum");
      }
      if (cat.includes("presenter") || cat.includes("clicker")) {
        score += 8;
        reasons.push("Freihändiges Präsentieren");
      }
      if (cat.includes("cable") || cat.includes("extension")) {
        score += 6;
        reasons.push("Ersatzkabel");
      }
      if (cat.includes("adapter")) {
        score += 2;
        reasons.push("Anschlussadapter");
      }
      const roomHits = roomUsage.get(item.id) || 0;
      const globalHits = globalUsage.get(item.id) || 0;
      if (roomHits) {
        score += Math.min(30, roomHits * 4);
        reasons.push(`${roomHits}× zuletzt in ${room?.name || "diesem Raum"} genutzt`);
      }
      if (globalHits) score += Math.min(12, globalHits);
      return { item, score, reasons };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return {
    room,
    adapter_required: adapterNeed || null,
    suggestions: scored.map((s) => ({
      item: serializeItem(s.item),
      score: s.score,
      reasons: s.reasons,
    })),
  };
}

export function availability(items: any[], from: number, to: number) {
  const ids = items.map((i) => i.id);
  if (!ids.length) return [];
  const bookings = q<any>(
    `SELECT li.item_id, l.id AS loan_id, l.code, l.status, l.starts_at, l.due_at, l.teacher_id
     FROM loan_items li JOIN loans l ON l.id = li.loan_id
     WHERE li.returned = 0 AND l.status IN ('approved','issued','overdue')
       AND l.starts_at < ? AND l.due_at > ?
       AND li.item_id IN (${ids.map(() => "?").join(",")})`
  ).all(to, from, ...ids);
  const map = new Map<string, any[]>();
  for (const b of bookings) {
    if (!map.has(b.item_id)) map.set(b.item_id, []);
    map.get(b.item_id)!.push(b);
  }
  return items.map((item) => {
    const conflicts = map.get(item.id) || [];
    return {
      item_id: item.id,
      available: conflicts.length === 0 && item.status === "available" && !item.archived,
      conflicts,
      status: item.status,
    };
  });
}

export function checkAvailability(itemIds: string[], from: number, to: number, ignoreLoanId?: string) {
  if (!itemIds.length) return { ok: true, conflicts: [] as any[] };
  const rows = q<any>(
    `SELECT li.item_id, l.id AS loan_id, l.code, l.status, l.starts_at, l.due_at, i.name, i.inv_no
     FROM loan_items li JOIN loans l ON l.id = li.loan_id JOIN items i ON i.id = li.item_id
     WHERE li.returned = 0 AND l.status IN ('approved','issued','overdue')
       AND l.starts_at < ? AND l.due_at > ? AND l.id != ?
       AND li.item_id IN (${itemIds.map(() => "?").join(",")})`
  ).all(to, from, ignoreLoanId || "", ...itemIds);
  return { ok: rows.length === 0, conflicts: rows };
}

export function loanDetail(loanId: string) {
  const loan = q<any>(
    `SELECT l.*, t.display_name AS teacher_name, t.username AS teacher_username,
            rb.display_name AS requested_by_name, ab.display_name AS approved_by_name,
            ib.display_name AS issued_by_name, retb.display_name AS returned_by_name,
            CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, r.building AS room_building
     FROM loans l
     LEFT JOIN users t ON t.id = l.teacher_id
     LEFT JOIN users rb ON rb.id = l.requested_by
     LEFT JOIN users ab ON ab.id = l.approved_by
     LEFT JOIN users ib ON ib.id = l.issued_by
     LEFT JOIN users retb ON retb.id = l.returned_by
     LEFT JOIN rooms r ON r.id = l.room_id
     WHERE l.id = ?`
  ).get(loanId);
  if (!loan) return null;
  const items = q<any>(
    `SELECT li.id AS loan_item_id, li.condition_out, li.condition_in, li.returned, li.note,
            li.return_requested_at, li.return_requested_by, li.return_request_note,
            li.return_confirmed_at, li.return_confirmed_by,
            rru.display_name AS return_requested_by_name, rcu.display_name AS return_confirmed_by_name,
            i.id, i.inv_no, i.name, i.category, i.serial, i.status, i.barcode, i.nfc_uid, i.requires_charge,
            s.building, s.room, s.cabinet, s.shelf, s.compartment
     FROM loan_items li JOIN items i ON i.id = li.item_id
     LEFT JOIN users rru ON rru.id = li.return_requested_by
     LEFT JOIN users rcu ON rcu.id = li.return_confirmed_by
     LEFT JOIN storages s ON s.id = i.storage_id
     WHERE li.loan_id = ?`
  ).all(loanId);
  return {
    ...loan,
    overrides: parseJson(loan.overrides, []),
    items: items.map((i) => ({
      ...i,
      storage_label: [i.building, roomText(i.room), i.cabinet, i.compartment || i.shelf].filter(Boolean).join(" · "),
    })),
    comments: q<any>(
      `SELECT c.*, u.display_name AS author_name FROM comments c LEFT JOIN users u ON u.id = c.author_id
       WHERE c.entity_type = 'loan' AND c.entity_id = ? ORDER BY c.created_at ASC`
    ).all(loanId),
  };
}

export function ticketsForItem(itemId: string, limit = 5) {
  return q<any>(
    `SELECT id, code, title, status, priority, created_at FROM tickets WHERE description LIKE ? ORDER BY created_at DESC LIMIT ?`
  ).all(`%${itemId}%`, limit);
}

/* --------------------------------------------------------------- signatures */

/**
 * A signature only confirms the current handover or return. It is validated
 * (PNG with visible strokes, never a blank canvas) and then discarded; no
 * image is written to disk or stored in the database.
 */
export function validateSignature(dataUrl: unknown): void {
  const result = inspectSignatureDataUrl(dataUrl);
  if (!result.ok) throw bad(result.message, result.status, result.code);
}

export const CONDITION_LEVELS = ["new", "good", "used", "worn", "damaged"] as const;

/** Record an entry in a device's condition, loan, repair, or maintenance history. */
export function logItemEvent(input: {
  itemId: string;
  kind: string;
  title: string;
  body?: string | null;
  photos?: string[];
  refType?: string | null;
  refId?: string | null;
  userId?: string | null;
}) {
  try {
    const id = uid();
    q(
      `INSERT INTO item_events (id, item_id, kind, title, body, photos, ref_type, ref_id, user_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      input.itemId,
      input.kind,
      input.title,
      input.body || null,
      JSON.stringify(input.photos || []),
      input.refType || null,
      input.refId || null,
      input.userId || null,
      now()
    );
    return id;
  } catch {
    return null;
  }
}

/** Decode a browser-captured image data URL and store it as a regular upload. */
export async function saveImageDataUrl(dataUrl: string, subdir: string, prefix = "photo") {
  if (!dataUrl || typeof dataUrl !== "string") throw bad("Bilddaten fehlen.", 400, "IMAGE_REQUIRED");
  const match = dataUrl.match(/^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) throw bad("Das Foto muss ein PNG-, JPG- oder WebP-Bild sein.", 400, "IMAGE_INVALID");
  const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > 8 * 1024 * 1024) throw bad("Das Foto darf höchstens 8 MB groß sein.", 413, "IMAGE_TOO_LARGE");
  if (buffer.length < 50) throw bad("Das Foto ist leer.", 400, "IMAGE_EMPTY");
  const file = new File([buffer], `${prefix}.${ext}`, { type: `image/${ext === "jpg" ? "jpeg" : ext}` });
  return saveUpload(file, subdir, { allowed: ["png", "jpg", "jpeg", "webp"], maxBytes: 8 * 1024 * 1024, name: `${prefix}.${ext}` });
}

/* ------------------------------------------------------------------ misc */

export function intParam(value: any, fallback: number, min = 0, max = 100000): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function boolParam(value: any): boolean {
  return value === true || value === "true" || value === "1" || value === 1;
}

export function parseTs(value: any, fallback = now()): number {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "number") return value;
  const asNumber = Number(value);
  if (Number.isFinite(asNumber) && String(value).length <= 14) return asNumber;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function schedule(): ScheduleSettings {
  return getSetting("schedule") as ScheduleSettings;
}

export function scheduleState(ts = now()) {
  const s = schedule();
  const { period, parts, schoolDay } = currentPeriod(s, ts);
  const breaks = breakWindows(s, ts, s.break_grace_minutes);
  const activeBreak = breaks.find((b) => b.activeNow) || null;
  return {
    timezone: s.timezone,
    school_day: schoolDay,
    current_period: period,
    current_break: activeBreak,
    next_break: nextBreakWindow(s, ts),
    breaks: breaks.map(({ key, label, start, end, activeNow }) => ({ key, label, start, end, activeNow })),
    pickup_in_breaks_only: s.pickup_in_breaks_only,
    local_date: parts.dateKey,
    local_time: parts.timeKey,
    periods: (s.periods || []).map((period) => ({
      key: period.key,
      label: period.label,
      start: period.start,
      end: period.end,
      break: Boolean(period.break),
    })),
    lesson_presets: s.lesson_presets,
  };
}

export function logActivity(userId: string | null, action: string, entityType: string, entityId: string | null, details: any, ip = "") {
  audit(userId, action, entityType, entityId, details, ip);
}

/** Read the equipment-license plugin records without requiring the plugin module. */
export function licenseRecords(): any[] {
  try {
    const row = q<{ value: string }>("SELECT value FROM meta WHERE key = 'plugin:equipment-licenses:records'").get();
    const parsed = row?.value ? JSON.parse(row.value) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Missing license/instruction requirements for a borrower and a set of items. */
export function itemRequirementWarnings(userId: string | null | undefined, items: any[]): any[] {
  if (!userId) return [];
  const today = scheduleState().local_date;
  const records = licenseRecords().filter((record) => {
    if (!record || record.user_id !== userId || record.revoked_at) return false;
    if (record.valid_until && String(record.valid_until) < today) return false;
    return record.kind === "license" || record.kind === "instruction";
  });
  const warnings: any[] = [];
  for (const item of items || []) {
    const missing: string[] = [];
    const hasKind = (kind: string) => records.some((record) => record.kind === kind && record.item_id === item.id);
    if (item.requires_license && !hasKind("license")) missing.push("Geräteführerschein");
    if (item.requires_instruction && !hasKind("instruction")) missing.push("Einweisung");
    if (missing.length) warnings.push({ item_id: item.id, item_name: item.name, missing });
  }
  return warnings;
}

export function ensureTeacherActive(userId: string) {
  const teacher = q<any>("SELECT * FROM users WHERE id = ?").get(userId);
  if (!teacher) throw bad("Lehrkraft nicht gefunden.", 404, "NOT_FOUND");
  if (!teacher.active) throw bad("Dieses Konto ist deaktiviert.", 400, "INACTIVE_USER");
  return teacher;
}

/** Items that are due back within the next `minutes`. */
export function dueSoon(minutes: number) {
  const ts = now();
  return q<any>(
    `SELECT l.*, u.display_name AS teacher_name FROM loans l LEFT JOIN users u ON u.id = l.teacher_id
     WHERE l.status IN ('issued','overdue') AND l.due_at BETWEEN ? AND ? ORDER BY l.due_at ASC`
  ).all(ts, ts + minutes * 60000);
}

export function lowStock() {
  const consumables = q<any>("SELECT * FROM consumables WHERE active = 1 AND qty <= min_qty").all();
  const filaments = q<any>("SELECT * FROM filaments WHERE active = 1 AND remaining_g <= low_g").all();
  return { consumables, filaments };
}
