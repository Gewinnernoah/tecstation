import { audit, can, getSetting, nextCode, notify, notifyStaff, now, q, requirePerm, uid } from "../db";
import { bad, csvResponse, DEL, GET, PATCH, POST, parseForm, saveUpload } from "../http";
import { changed } from "../realtime";
import { audienceAllows, checkAvailability, ensureTeacherActive, intParam, parseTs } from "../domain";
import {
  DOC_EXTENSIONS,
  MATERIAL_AREAS,
  eventDetail,
  insertRow,
  notifyMentions,
  techWindow,
} from "./event-service";
import { findScheduleConflicts } from "../conflicts";

/* ---------------------------------------------------------------- equipment */

POST("/api/events/:id/equipment", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const body = await ctx.body();
  const item = q<any>("SELECT * FROM items WHERE id = ? AND archived = 0").get(body.item_id);
  if (!item) throw bad("Gerät nicht gefunden.", 404);
  if (["maintenance", "defective"].includes(item.status)) throw bad(`${item.name} ist nicht verfügbar (${item.status}).`, 409, "ITEM_UNAVAILABLE");
  const window = techWindow(event);
  const availability = checkAvailability([item.id], window.from, window.to);
  const scheduleConflicts = findScheduleConflicts({
    starts_at: window.from,
    ends_at: window.to,
    item_ids: [item.id],
    exclude_event_id: event.id,
    exclude_loan_id: event.reservation_loan_id || null,
  });
  const conflicts = scheduleConflicts.length ? scheduleConflicts : availability.ok ? [] : availability.conflicts;
  if (!availability.ok && !body.force) {
    throw bad(`${item.name} ist im Technikzeitraum bereits reserviert.`, 409, "CONFLICT", { conflicts });
  }
  if (scheduleConflicts.length && !body.force) {
    throw bad(`${item.name} ist bereits eingeplant: ${scheduleConflicts.map((entry: any) => `${entry.title} (${entry.detail})`).join("; ")}`, 409, "CONFLICT", { conflicts });
  }
  const id = uid();
  insertRow("event_equipment", {
    id,
    event_id: event.id,
    item_id: item.id,
    qty: intParam(body.qty, 1, 1, 50),
    notes: String(body.notes || "").trim() || null,
  });
  audit(ctx.user.id, "event.equipment_added", "event", event.id, { item: item.inv_no, conflict: conflicts.length > 0 }, ctx.ip);
  changed("events");
  return ctx.json({ ok: true, id, event: eventDetail(event.id), conflict: conflicts.length > 0, conflicts }, 201);
}, { permission: "events.manage" });

DEL("/api/events/:id/equipment/:eqId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (event?.reservation_loan_id) {
    const loan = q<any>("SELECT status FROM loans WHERE id = ?").get(event.reservation_loan_id);
    if (loan && ["approved", "issued", "overdue"].includes(loan.status)) {
      throw bad("Die Technik ist bereits reserviert. Bitte zuerst die Ausleihe stornieren.", 409, "ACTIVE_RESERVATION");
    }
  }
  q("DELETE FROM event_equipment WHERE id = ? AND event_id = ?").run(ctx.params.eqId, ctx.params.id);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });

/* ----------------------------------------------------------------- materials */

POST("/api/events/:id/materials", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const body = await ctx.body();
  const name = String(body.name || "").trim();
  if (!name) throw bad("Bitte einen Materialnamen eingeben.", 400);
  if (body.item_id && !q<any>("SELECT id FROM items WHERE id = ?").get(body.item_id)) throw bad("Gerät nicht gefunden.", 404);
  const id = uid();
  insertRow("event_materials", {
    id,
    event_id: event.id,
    area: MATERIAL_AREAS.includes(body.area) ? body.area : "sonstiges",
    name,
    qty: Math.max(0, Number(body.qty) || 1),
    unit: String(body.unit || "").trim() || null,
    item_id: body.item_id || null,
    notes: String(body.notes || "").trim() || null,
    sort: intParam(body.sort, 0, 0, 1000),
    created_at: now(),
  });
  changed("events");
  return ctx.json({ ok: true, id, event: eventDetail(event.id) }, 201);
}, { permission: "events.manage" });

PATCH("/api/events/:id/materials/:materialId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const material = q<any>("SELECT * FROM event_materials WHERE id = ? AND event_id = ?").get(ctx.params.materialId, ctx.params.id);
  if (!material) throw bad("Material nicht gefunden.", 404);
  const body = await ctx.body();
  q("UPDATE event_materials SET area=?, name=?, qty=?, unit=?, item_id=?, notes=?, sort=? WHERE id=?").run(
    MATERIAL_AREAS.includes(body.area) ? body.area : material.area,
    body.name === undefined ? material.name : String(body.name || "").trim() || material.name,
    body.qty === undefined ? material.qty : Math.max(0, Number(body.qty) || 0),
    body.unit === undefined ? material.unit : String(body.unit || "").trim() || null,
    body.item_id === undefined ? material.item_id : body.item_id || null,
    body.notes === undefined ? material.notes : String(body.notes || "").trim() || null,
    body.sort === undefined ? material.sort : intParam(body.sort, material.sort, 0, 1000),
    material.id
  );
  changed("events");
  return ctx.json({ ok: true, event: eventDetail(ctx.params.id) });
}, { permission: "events.manage" });

DEL("/api/events/:id/materials/:materialId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  q("DELETE FROM event_materials WHERE id = ? AND event_id = ?").run(ctx.params.materialId, ctx.params.id);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });

/* ------------------------------------------------------------------- budget */

POST("/api/events/:id/budget", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const body = await ctx.body();
  const label = String(body.label || "").trim();
  if (!label) throw bad("Bitte eine Bezeichnung für den Budgetposten eingeben.", 400);
  const id = uid();
  insertRow("event_budget", {
    id,
    event_id: event.id,
    kind: body.kind === "income" ? "income" : "expense",
    label,
    category: String(body.category || "").trim() || null,
    amount_cents: intParam(body.amount_cents, 0, 0, 1000000000),
    incurred_at: body.incurred_at ? parseTs(body.incurred_at) : now(),
    notes: String(body.notes || "").trim() || null,
    created_at: now(),
    created_by: ctx.user.id,
  });
  changed("events");
  return ctx.json({ ok: true, id, event: eventDetail(event.id) }, 201);
}, { permission: "events.manage" });

PATCH("/api/events/:id/budget/:budgetLineId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const line = q<any>("SELECT * FROM event_budget WHERE id = ? AND event_id = ?").get(ctx.params.budgetLineId, ctx.params.id);
  if (!line) throw bad("Budgetposten nicht gefunden.", 404);
  const body = await ctx.body();
  q("UPDATE event_budget SET kind=?, label=?, category=?, amount_cents=?, incurred_at=?, notes=? WHERE id=?").run(
    body.kind === "income" ? "income" : body.kind === "expense" ? "expense" : line.kind,
    body.label === undefined ? line.label : String(body.label || "").trim() || line.label,
    body.category === undefined ? line.category : String(body.category || "").trim() || null,
    body.amount_cents === undefined ? line.amount_cents : intParam(body.amount_cents, line.amount_cents, 0, 1000000000),
    body.incurred_at ? parseTs(body.incurred_at) : line.incurred_at,
    body.notes === undefined ? line.notes : String(body.notes || "").trim() || null,
    line.id
  );
  changed("events");
  return ctx.json({ ok: true, event: eventDetail(ctx.params.id) });
}, { permission: "events.manage" });

DEL("/api/events/:id/budget/:budgetLineId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  q("DELETE FROM event_budget WHERE id = ? AND event_id = ?").run(ctx.params.budgetLineId, ctx.params.id);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });

/* ----------------------------------------------------------- documents / log */

POST("/api/events/:id/attachments", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const { fields, files } = await parseForm(ctx.req);
  if (!files.length) throw bad("Keine Datei hochgeladen.", 400);
  for (const entry of files) {
    const saved = await saveUpload(entry.file, "events", { allowed: DOC_EXTENSIONS });
    insertRow("attachments", {
      id: uid(),
      entity_type: "event",
      entity_id: event.id,
      file: saved.file,
      name: saved.name,
      mime: saved.mime,
      kind: String(fields.kind || "document"),
      size: saved.size,
      uploaded_by: ctx.user.id,
      created_at: now(),
    });
  }
  changed("events");
  return ctx.json({ ok: true, event: eventDetail(event.id) });
}, { permission: "events.manage" });

DEL("/api/events/:id/attachments/:attachmentId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  q("DELETE FROM attachments WHERE id = ? AND entity_type = 'event' AND entity_id = ?").run(ctx.params.attachmentId, ctx.params.id);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });

POST("/api/events/:id/logs", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const { fields, files } = await parseForm(ctx.req);
  const body = String(fields.body || "").trim();
  if (!body) throw bad("Bitte einen Protokolltext eingeben.", 400);
  let photo: string | null = null;
  const photoFile = files.find((entry) => entry.field === "photo" || entry.field === "photos");
  if (photoFile) {
    const saved = await saveUpload(photoFile.file, "events", { allowed: ["jpg", "jpeg", "png", "webp", "heic"] });
    photo = saved.file;
  }
  const id = uid();
  insertRow("event_logs", {
    id,
    event_id: event.id,
    kind: ["problem", "change", "photo", "retro", "note"].includes(fields.kind) ? fields.kind : "note",
    title: String(fields.title || "").trim() || null,
    body,
    photo,
    created_by: ctx.user.id,
    created_at: now(),
  });
  notifyStaff("event.log", `Protokoll: ${event.title}`, body.slice(0, 240), `/events/${event.id}?tab=protocol`, fields.kind === "problem" ? "warn" : "info", `event-log:${id}`);
  changed("events");
  return ctx.json({ ok: true, id, event: eventDetail(event.id) }, 201);
}, { permission: "events.manage" });

DEL("/api/events/:id/logs/:logId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  q("DELETE FROM event_logs WHERE id = ? AND event_id = ?").run(ctx.params.logId, ctx.params.id);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });

/* ------------------------------------------------------------ comments / loan */

POST("/api/events/:id/comments", async (ctx) => {
  requirePerm(ctx.user, "events.view");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const body = await ctx.body();
  const text = String(body.body || "").trim();
  if (!text) throw bad("Der Kommentar darf nicht leer sein.", 400);
  insertRow("comments", { id: uid(), entity_type: "event", entity_id: event.id, author_id: ctx.user.id, body: text, internal: 0, created_at: now() });
  notifyMentions(text, event, ctx.user.id);
  if (event.organizer_id && event.organizer_id !== ctx.user.id) {
    notify({ userId: event.organizer_id, kind: "event.comment", title: `Neuer Kommentar: ${event.title}`, body: text.slice(0, 240), link: `/events/${event.id}`, level: "info" });
  }
  changed("events");
  return ctx.json({ ok: true, event: eventDetail(event.id) });
}, { permission: "events.view" });

POST("/api/events/:id/reserve-equipment", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  if (event.reservation_loan_id) {
    const existing = q<any>("SELECT id, code, status FROM loans WHERE id = ?").get(event.reservation_loan_id);
    if (existing && !["cancelled", "returned"].includes(existing.status)) {
      throw bad(`Für diese Veranstaltung existiert bereits die Reservierung ${existing.code}.`, 409, "ALREADY_RESERVED");
    }
  }
  const equipment = q<any>(
    `SELECT ee.item_id, i.name, i.inv_no, i.status, i.audience FROM event_equipment ee JOIN items i ON i.id = ee.item_id WHERE ee.event_id = ?`
  ).all(event.id);
  if (!equipment.length) throw bad("Für diese Veranstaltung wurde noch keine Technik hinterlegt.", 400, "NO_EQUIPMENT");
  const organizer = ensureTeacherActive(event.organizer_id || ctx.user.id);
  const blocked = equipment.filter((entry: any) => !audienceAllows(entry, organizer.role));
  if (blocked.length) throw bad(`Gerät nicht für diese Rolle freigegeben: ${blocked.map((entry: any) => entry.name).join(", ")}`, 403, "AUDIENCE_RESTRICTED");
  const unavailable = equipment.filter((entry: any) => ["maintenance", "defective"].includes(entry.status));
  if (unavailable.length) throw bad(`Gerät nicht verfügbar: ${unavailable.map((entry: any) => entry.name).join(", ")}`, 409, "ITEM_UNAVAILABLE");
  const settings = getSetting("lending");
  const itemIds = [...new Set(equipment.map((entry: any) => entry.item_id))];
  if (itemIds.length > (Number(settings.max_items_per_request) || 50)) throw bad("Zu viele Geräte für eine Reservierung.", 400, "TOO_MANY_ITEMS");
  const window = techWindow(event);
  const conflicts = checkAvailability(itemIds, window.from, window.to);
  if (!conflicts.ok) {
    throw bad(`Im Technikzeitraum bereits reserviert: ${conflicts.conflicts.map((entry: any) => `${entry.name} (${entry.code})`).join(", ")}`, 409, "DOUBLE_BOOKED");
  }
  const status = can(ctx.user, "lending.approve") ? "approved" : "requested";
  const loanId = uid();
  const code = nextCode("L", 4);
  insertRow("loans", {
    id: loanId,
    code,
    teacher_id: organizer.id,
    requested_by: ctx.user.id,
    approved_by: status === "approved" ? ctx.user.id : null,
    status,
    purpose: `Technik: ${event.title}`,
    room_id: event.room_id || null,
    starts_at: window.from,
    due_at: window.to,
    notes: `Automatisch aus Veranstaltung ${event.title} erzeugt.`,
    overrides: "[]",
    created_at: now(),
    updated_at: now(),
  });
  for (const itemId of itemIds) {
    insertRow("loan_items", { id: uid(), loan_id: loanId, item_id: itemId, returned: 0 });
  }
  q("UPDATE events SET reservation_loan_id = ?, updated_at = ? WHERE id = ?").run(loanId, now(), event.id);
  audit(ctx.user.id, "event.technik_reserved", "event", event.id, { loan: code, items: itemIds.length }, ctx.ip);
  notify({
    userId: organizer.id,
    kind: "event.reserved",
    title: `Technik reserviert: ${event.title}`,
    body: `${code} · ${itemIds.length} Geräte · ${new Date(window.from).toLocaleString()}–${new Date(window.to).toLocaleTimeString()}`,
    link: `/loans/${loanId}`,
    level: "success",
  });
  changed("events");
  return ctx.json({ ok: true, loan: { id: loanId, code, status, item_count: itemIds.length }, event: eventDetail(event.id) }, 201);
}, { permission: "events.manage" });

GET("/api/events/:id/report", async (ctx) => {
  requirePerm(ctx.user, "events.view");
  const event = eventDetail(ctx.params.id, ctx.user);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  return ctx.json({ event, school: getSetting("school"), generated_at: now() });
}, { permission: "events.view" });

GET("/api/events-export", async (ctx) => {
  requirePerm(ctx.user, "export.data");
  requirePerm(ctx.user, "events.view");
  const rows = q<any>(
    `SELECT e.title, e.event_type, e.priority, e.status, e.starts_at, e.ends_at, e.setup_at, e.teardown_at,
            r.name AS room, u.display_name AS organizer, e.actual_budget_cents, e.attendance, e.review_notes,
            (SELECT count(*) FROM event_tasks t WHERE t.event_id = e.id AND t.status != 'done') AS open_tasks,
            (SELECT count(*) FROM event_tasks t WHERE t.event_id = e.id AND t.status != 'done' AND t.due_at < ?) AS overdue_tasks,
            (SELECT count(*) FROM event_equipment ee WHERE ee.event_id = e.id) AS equipment,
            (SELECT count(*) FROM event_crew c WHERE c.event_id = e.id) AS crew,
            e.budget_cents,
            (SELECT COALESCE(sum(b.amount_cents),0) FROM event_budget b WHERE b.event_id = e.id AND b.kind = 'expense') AS expense_cents
     FROM events e LEFT JOIN rooms r ON r.id = e.room_id LEFT JOIN users u ON u.id = e.organizer_id ORDER BY e.starts_at DESC`
  ).all(now());
  return csvResponse(
    rows.map((row: any) => ({ ...row, starts_at: new Date(row.starts_at).toISOString(), ends_at: new Date(row.ends_at).toISOString() })),
    "veranstaltungen.csv"
  );
}, { permission: "export.data" });
