import { audit, can, getSetting, notify, notifyStaff, now, parseJson, q, requirePerm, uid } from "../db";
import { bad, DEL, GET, PATCH, POST } from "../http";
import { changed } from "../realtime";
import { assertFreshUpdate } from "../concurrency";
import { findScheduleConflicts } from "../conflicts";
import { intParam, parseTs } from "../domain";
import { APPROVAL_STATUSES, EVENT_STATUSES, EVENT_TYPES, SCHEDULE_KIND_LABELS } from "../../shared/domain.js";
import {
  EVENT_PRIORITIES,
  TASK_PRIORITIES,
  applyTemplate,
  ensureTemplates,
  eventDetail,
  insertRow,
} from "./event-service";

/* ------------------------------------------------------------------ events */

GET("/api/events", async (ctx) => {
  requirePerm(ctx.user, "events.view");
  const from = ctx.query.get("from") ? parseTs(ctx.query.get("from")) : now() - 365 * 86400000;
  const to = ctx.query.get("to") ? parseTs(ctx.query.get("to")) : now() + 180 * 86400000;
  const where = ["e.starts_at <= ?", "e.ends_at >= ?"];
  const args: any[] = [to, from];
  if (ctx.query.get("status")) {
    const statuses = String(ctx.query.get("status")).split(",").filter((status) => EVENT_STATUSES.includes(status));
    if (statuses.length) {
      where.push(`e.status IN (${statuses.map(() => "?").join(",")})`);
      args.push(...statuses);
    }
  }
  if (ctx.query.get("type")) {
    where.push("e.event_type = ?");
    args.push(ctx.query.get("type"));
  }
  const events = q<any>(
    `SELECT e.*, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, u.display_name AS organizer_name,
            (SELECT count(*) FROM event_tasks t WHERE t.event_id = e.id) AS task_count,
            (SELECT count(*) FROM event_tasks t WHERE t.event_id = e.id AND t.status = 'done') AS task_done,
            (SELECT count(*) FROM event_tasks t WHERE t.event_id = e.id AND t.status != 'done' AND t.due_at < ?) AS task_overdue,
            (SELECT count(*) FROM event_equipment ee JOIN items i ON i.id = ee.item_id WHERE ee.event_id = e.id AND i.status IN ('maintenance','defective')) AS equipment_issues,
            (SELECT count(*) FROM event_equipment ee WHERE ee.event_id = e.id) AS equipment_count,
            (SELECT count(*) FROM event_crew c WHERE c.event_id = e.id) AS crew_count,
            (SELECT count(*) FROM event_materials m WHERE m.event_id = e.id) AS material_count,
            (SELECT COALESCE(sum(b.amount_cents), 0) FROM event_budget b WHERE b.event_id = e.id AND b.kind = 'expense') AS expense_cents
     FROM events e LEFT JOIN rooms r ON r.id = e.room_id LEFT JOIN users u ON u.id = e.organizer_id
     WHERE ${where.join(" AND ")} ORDER BY e.starts_at`
  ).all(now(), ...args);
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = todayStart.getTime() + 86400000;
  const stats = {
    planning: events.filter((event: any) => ["planning", "setup", "confirmed"].includes(event.status)).length,
    today: events.filter((event: any) => event.starts_at < todayEnd && event.ends_at >= todayStart.getTime() && event.status !== "cancelled").length,
    open_tasks: events.reduce((sum: number, event: any) => sum + Math.max(0, (event.task_count || 0) - (event.task_done || 0)), 0),
    overdue_tasks: events.reduce((sum: number, event: any) => sum + (event.task_overdue || 0), 0),
    equipment_issues: events.reduce((sum: number, event: any) => sum + (event.equipment_issues || 0), 0),
    crew_assignments: events.reduce((sum: number, event: any) => sum + (event.crew_count || 0), 0),
    budget_planned_cents: events.reduce((sum: number, event: any) => sum + (event.budget_cents || 0), 0),
    budget_spent_cents: events.reduce((sum: number, event: any) => sum + (event.expense_cents || 0), 0),
  };
  return ctx.json({
    events: events.map((event: any) => ({
      ...event,
      tech_requirements: parseJson(event.tech_requirements, []),
      budget_summary: { base_cents: event.budget_cents || 0, expense_cents: event.expense_cents || 0, remaining_cents: (event.budget_cents || 0) - (event.expense_cents || 0) },
    })),
    stats,
  });
}, { permission: "events.view" });

GET("/api/event-templates", async (ctx) => {
  requirePerm(ctx.user, "events.view");
  ensureTemplates();
  const templates = q<any>("SELECT * FROM event_templates ORDER BY builtin DESC, name").all();
  return ctx.json({
    templates: templates.map((template: any) => ({
      ...template,
      tasks: parseJson(template.tasks, []),
      materials: parseJson(template.materials, []),
      schedule: parseJson(template.schedule, []),
    })),
  });
}, { permission: "events.view" });

POST("/api/event-templates", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const body = await ctx.body();
  const event = eventDetail(String(body.event_id || ""));
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const name = String(body.name || "").trim();
  if (name.length < 3) throw bad("Bitte einen Vorlagennamen eingeben.", 400);
  const id = uid();
  const tasks = event.tasks.map((task: any) => ({
    title: task.title,
    description: task.description || null,
    category: task.category || null,
    priority: task.priority || "normal",
    due_offset_days: task.due_at ? Math.round((task.due_at - event.starts_at) / 86400000) : 0,
  }));
  const materials = event.materials.map((material: any) => ({ area: material.area, name: material.name, qty: material.qty, unit: material.unit }));
  const schedule = event.schedule
    .filter((item: any) => !item.synthetic)
    .map((item: any) => ({
      kind: item.kind,
      label: item.label,
      start_offset: Math.round((item.starts_at - event.starts_at) / 60000),
      end_offset: item.ends_at ? Math.round((item.ends_at - event.starts_at) / 60000) : null,
    }));
  insertRow("event_templates", {
    id,
    name,
    event_type: event.event_type || "other",
    description: String(body.description || event.description || "").trim() || null,
    tasks: JSON.stringify(tasks),
    materials: JSON.stringify(materials),
    schedule: JSON.stringify(schedule),
    budget_cents: event.budget_cents || 0,
    builtin: 0,
    created_at: now(),
  });
  audit(ctx.user.id, "event.template_created", "event_template", id, { name, event: event.id }, ctx.ip);
  changed("events");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "events.manage" });

DEL("/api/event-templates/:id", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const template = q<any>("SELECT * FROM event_templates WHERE id = ?").get(ctx.params.id);
  if (!template) throw bad("Vorlage nicht gefunden.", 404);
  if (template.builtin) throw bad("Vorlagen des Systems können nicht gelöscht werden.", 400, "BUILTIN_TEMPLATE");
  q("DELETE FROM event_templates WHERE id = ?").run(template.id);
  audit(ctx.user.id, "event.template_deleted", "event_template", template.id, { name: template.name }, ctx.ip);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });

GET("/api/events/conflicts", async (ctx) => {
  requirePerm(ctx.user, "events.view");
  const starts = ctx.query.get("starts_at") ? parseTs(ctx.query.get("starts_at")) : 0;
  const ends = ctx.query.get("ends_at") ? parseTs(ctx.query.get("ends_at")) : 0;
  if (!starts || !ends || ends <= starts) return ctx.json({ conflicts: [] });
  const excludeId = ctx.query.get("exclude_id") || null;
  let itemIds = ctx.query.has("item_ids") ? String(ctx.query.get("item_ids") || "").split(",").filter(Boolean) : [];
  let crewIds = ctx.query.has("crew_user_ids") ? String(ctx.query.get("crew_user_ids") || "").split(",").filter(Boolean) : [];
  if (excludeId) {
    if (!ctx.query.has("item_ids")) {
      itemIds = q<any>("SELECT item_id FROM event_equipment WHERE event_id = ?").all(excludeId).map((row: any) => row.item_id);
    }
    if (!ctx.query.has("crew_user_ids")) {
      crewIds = q<any>("SELECT user_id FROM event_crew WHERE event_id = ? AND user_id IS NOT NULL").all(excludeId).map((row: any) => row.user_id);
      const organizer = q<any>("SELECT organizer_id FROM events WHERE id = ?").get(excludeId)?.organizer_id;
      if (organizer) crewIds.push(organizer);
    }
  }
  const conflicts = findScheduleConflicts({
    starts_at: starts,
    ends_at: ends,
    room_id: ctx.query.get("room_id") || null,
    item_ids: itemIds,
    crew_user_ids: crewIds,
    exclude_event_id: excludeId,
    exclude_loan_id: excludeId ? q<any>("SELECT reservation_loan_id FROM events WHERE id = ?").get(excludeId)?.reservation_loan_id || null : null,
    check_loans: ctx.query.get("check_loans") !== "0",
  });
  return ctx.json({ conflicts });
}, { permission: "events.view" });

GET("/api/events/:id", async (ctx) => {
  requirePerm(ctx.user, "events.view");
  ensureTemplates();
  const event = eventDetail(ctx.params.id, ctx.user);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const conflicts = findScheduleConflicts({
    starts_at: event.starts_at,
    ends_at: event.ends_at,
    room_id: event.room_id,
    item_ids: (event.equipment || []).map((entry: any) => entry.item_id),
    crew_user_ids: [...(event.crew || []).map((entry: any) => entry.user_id).filter(Boolean), event.organizer_id].filter(Boolean) as string[],
    exclude_event_id: event.id,
    exclude_loan_id: event.reservation_loan_id || null,
  });
  const canManage = can(ctx.user, "events.manage");
  const staff = q<any>(
    `SELECT id, display_name, role, ${canManage ? "email, " : ""}subject, class_code FROM users WHERE active = 1 ORDER BY display_name`
  ).all();
  const items = can(ctx.user, "inventory.view")
    ? q<any>("SELECT id, inv_no, name, category, status, audience FROM items WHERE archived = 0 ORDER BY category, name LIMIT 500").all()
    : [];
  return ctx.json({
    event,
    conflicts,
    staff,
    items,
    templates: q<any>("SELECT * FROM event_templates ORDER BY builtin DESC, name").all().map((template: any) => ({
      ...template,
      tasks: parseJson(template.tasks, []),
      materials: parseJson(template.materials, []),
      schedule: parseJson(template.schedule, []),
    })),
    school: getSetting("school"),
  });
}, { permission: "events.view" });

POST("/api/events", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  ensureTemplates();
  const body = await ctx.body();
  const title = String(body.title || "").trim();
  if (title.length < 3) throw bad("Bitte einen Veranstaltungstitel eingeben.", 400);
  const starts = parseTs(body.starts_at);
  const ends = parseTs(body.ends_at, starts + 2 * 3600000);
  if (ends <= starts) throw bad("Das Ende muss nach dem Beginn liegen.", 400);
  const template = body.template_id ? q<any>("SELECT * FROM event_templates WHERE id = ?").get(body.template_id) : null;
  if (body.template_id && !template) throw bad("Vorlage nicht gefunden.", 404);
  const id = uid();
  const status = EVENT_STATUSES.includes(body.status) ? body.status : "planning";
  insertRow("events", {
    id,
    title,
    description: String(body.description || template?.description || "").trim() || null,
    event_type: EVENT_TYPES.includes(body.event_type) ? body.event_type : template?.event_type && EVENT_TYPES.includes(template.event_type) ? template.event_type : "other",
    priority: EVENT_PRIORITIES.includes(body.priority) ? body.priority : "normal",
    room_id: body.room_id || null,
    organizer_id: body.organizer_id || ctx.user.id,
    starts_at: starts,
    ends_at: ends,
    rehearsal_at: body.rehearsal_at ? parseTs(body.rehearsal_at) : null,
    setup_at: body.setup_at ? parseTs(body.setup_at) : null,
    soundcheck_at: body.soundcheck_at ? parseTs(body.soundcheck_at) : null,
    doors_at: body.doors_at ? parseTs(body.doors_at) : null,
    teardown_at: body.teardown_at ? parseTs(body.teardown_at) : null,
    status,
    tech_requirements: JSON.stringify(Array.isArray(body.tech_requirements) ? body.tech_requirements : []),
    stage_plan: String(body.stage_plan || "").trim() || null,
    notes: String(body.notes || "").trim() || null,
    budget_cents: intParam(body.budget_cents, template?.budget_cents || 0, 0, 1000000000),
    safety_plan: String(body.safety_plan || "").trim() || null,
    first_aid: String(body.first_aid || "").trim() || null,
    emergency_contacts: String(body.emergency_contacts || "").trim() || null,
    evacuation: String(body.evacuation || "").trim() || null,
    weather_risk: String(body.weather_risk || "").trim() || null,
    approval_status: APPROVAL_STATUSES.includes(body.approval_status) ? body.approval_status : "pending",
    template_id: template?.id || null,
    created_at: now(),
    updated_at: now(),
  });
  if (template) applyTemplate(template, id, starts);
  for (const task of body.tasks || []) {
    if (!String(task.title || "").trim()) continue;
    insertRow("event_tasks", {
      id: uid(),
      event_id: id,
      title: String(task.title).trim(),
      description: String(task.description || "").trim() || null,
      assignee_id: task.assignee_id || null,
      due_at: task.due_at ? parseTs(task.due_at) : null,
      done: 0,
      status: "open",
      priority: TASK_PRIORITIES.includes(task.priority) ? task.priority : "normal",
      category: task.category || null,
      sort: intParam(task.sort, 0, 0, 1000),
      created_at: now(),
    });
  }
  if (!template) {
    for (const schedule of [
      ["setup", SCHEDULE_KIND_LABELS.setup, body.setup_at ? parseTs(body.setup_at) : null, starts],
      ["soundcheck", SCHEDULE_KIND_LABELS.soundcheck, body.soundcheck_at ? parseTs(body.soundcheck_at) : null, null],
      ["doors", SCHEDULE_KIND_LABELS.doors, body.doors_at ? parseTs(body.doors_at) : null, starts],
      ["start", SCHEDULE_KIND_LABELS.start, starts, ends],
      ["teardown", SCHEDULE_KIND_LABELS.teardown, body.teardown_at ? parseTs(body.teardown_at) : null, null],
    ]) {
      if (!schedule[2]) continue;
      insertRow("event_schedule", {
        id: uid(),
        event_id: id,
        kind: schedule[0],
        label: schedule[1],
        starts_at: schedule[2],
        ends_at: schedule[3],
        notes: null,
        sort: 0,
      });
    }
  }
  audit(ctx.user.id, "event.created", "event", id, { title, starts, ends, template: template?.name || null }, ctx.ip);
  notifyStaff("event.new", `Veranstaltung geplant: ${title}`, `${new Date(starts).toLocaleString()}${body.room_id ? "" : " · noch kein Raum"}`, `/events/${id}`, "info", `event:${id}`);
  changed("events");
  const conflicts = findScheduleConflicts({ starts_at: starts, ends_at: ends, room_id: body.room_id || null, exclude_event_id: id });
  return ctx.json({ ok: true, id, event: eventDetail(id), conflicts }, 201);
}, { permission: "events.manage" });

PATCH("/api/events/:id", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const body = await ctx.body();
  assertFreshUpdate(body, event.updated_at, "Die Veranstaltung");
  const updates: string[] = [];
  const args: any[] = [];
  const changes: string[] = [];
  const simple = ["title", "description", "room_id", "organizer_id", "status", "stage_plan", "notes", "safety_plan", "first_aid", "emergency_contacts", "evacuation", "weather_risk", "approval_status", "priority", "event_type", "review_notes"];
  for (const key of simple) {
    if (!(key in body)) continue;
    let value = body[key];
    if (key === "title") {
      value = String(value || "").trim();
      if (value.length < 3) throw bad("Bitte einen Veranstaltungstitel eingeben.", 400);
    } else if (key === "status" && !EVENT_STATUSES.includes(value)) throw bad("Ungültiger Status.", 400, "INVALID_STATUS");
    else if (key === "priority" && !EVENT_PRIORITIES.includes(value)) throw bad("Ungültige Priorität.", 400, "INVALID_PRIORITY");
    else if (key === "event_type" && !EVENT_TYPES.includes(value)) throw bad("Ungültiger Veranstaltungstyp.", 400, "INVALID_EVENT_TYPE");
    else if (key === "approval_status" && !APPROVAL_STATUSES.includes(value)) throw bad("Ungültiger Genehmigungsstatus.", 400);
    else if (["description", "stage_plan", "notes", "safety_plan", "first_aid", "emergency_contacts", "evacuation", "weather_risk", "room_id", "organizer_id", "review_notes"].includes(key)) value = String(value || "").trim() || null;
    updates.push(`${key} = ?`);
    args.push(value);
    changes.push(key);
  }
  for (const key of ["starts_at", "ends_at", "rehearsal_at", "setup_at", "soundcheck_at", "doors_at", "teardown_at"]) {
    if (!(key in body)) continue;
    updates.push(`${key} = ?`);
    args.push(body[key] ? parseTs(body[key]) : null);
    changes.push(key);
  }
  if ("budget_cents" in body) {
    updates.push("budget_cents = ?");
    args.push(intParam(body.budget_cents, event.budget_cents || 0, 0, 1000000000));
    changes.push("budget_cents");
  }
  if ("actual_budget_cents" in body) {
    updates.push("actual_budget_cents = ?");
    args.push(body.actual_budget_cents === null || body.actual_budget_cents === "" ? null : intParam(body.actual_budget_cents, 0, 0, 1000000000));
    changes.push("actual_budget_cents");
  }
  if ("attendance" in body) {
    updates.push("attendance = ?");
    args.push(body.attendance === null || body.attendance === "" ? null : intParam(body.attendance, 0, 0, 1000000));
    changes.push("attendance");
  }
  if (["review_notes", "actual_budget_cents", "attendance"].some((key) => key in body)) {
    updates.push("reviewed_at = ?", "reviewed_by = ?");
    args.push(now(), ctx.user.id);
  }
  if ("tech_requirements" in body) {
    updates.push("tech_requirements = ?");
    args.push(JSON.stringify(Array.isArray(body.tech_requirements) ? body.tech_requirements : []));
    changes.push("tech_requirements");
  }
  if (!updates.length) return ctx.json({ ok: true, event: eventDetail(event.id) });
  const nextStart = body.starts_at ? parseTs(body.starts_at) : event.starts_at;
  const nextEnd = body.ends_at ? parseTs(body.ends_at) : event.ends_at;
  if (nextEnd <= nextStart) throw bad("Das Ende muss nach dem Beginn liegen.", 400);
  updates.push("updated_at = ?");
  args.push(now(), event.id);
  q(`UPDATE events SET ${updates.join(", ")} WHERE id = ?`).run(...args);
  if (changes.some((key) => ["starts_at", "ends_at", "room_id", "status", "priority"].includes(key))) {
    notifyStaff(
      "event.changed",
      `Veranstaltung geändert: ${body.title || event.title}`,
      `${changes.join(", ")} · ${new Date(nextStart).toLocaleString()}`,
      `/events/${event.id}`,
      body.status === "cancelled" ? "warn" : "info",
      `event-change:${event.id}:${now()}`
    );
  }
  if (event.organizer_id) {
    notify({
      userId: event.organizer_id,
      kind: "event.changed",
      title: `Veranstaltung aktualisiert: ${body.title || event.title}`,
      body: "Zeitplan, Raum oder Status wurden geändert.",
      link: `/events/${event.id}`,
      level: "info",
    });
  }
  audit(ctx.user.id, "event.updated", "event", event.id, body, ctx.ip);
  changed("events");
  const updatedEvent = eventDetail(event.id);
  const conflicts = findScheduleConflicts({
    starts_at: updatedEvent.starts_at,
    ends_at: updatedEvent.ends_at,
    room_id: updatedEvent.room_id,
    item_ids: (updatedEvent.equipment || []).map((entry: any) => entry.item_id),
    crew_user_ids: (updatedEvent.crew || []).map((entry: any) => entry.user_id).filter(Boolean),
    exclude_event_id: updatedEvent.id,
    exclude_loan_id: updatedEvent.reservation_loan_id || null,
  });
  return ctx.json({ ok: true, event: updatedEvent, conflicts });
}, { permission: "events.manage" });

POST("/api/events/:id/copy", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const source = eventDetail(ctx.params.id);
  if (!source) throw bad("Veranstaltung nicht gefunden.", 404);
  const body = await ctx.body();
  const starts = body.starts_at ? parseTs(body.starts_at) : source.starts_at + 7 * 86400000;
  const duration = Math.max(60000, source.ends_at - source.starts_at);
  const ends = body.ends_at ? parseTs(body.ends_at) : starts + duration;
  if (ends <= starts) throw bad("Das Ende muss nach dem Beginn liegen.", 400);
  const delta = starts - source.starts_at;
  const shift = (value: number | null) => (value ? value + delta : null);
  const id = uid();
  const title = String(body.title || "").trim() || `${source.title} (Kopie)`;
  insertRow("events", {
    id,
    title,
    description: source.description || null,
    event_type: source.event_type || "other",
    priority: source.priority || "normal",
    room_id: source.room_id || null,
    organizer_id: body.organizer_id || source.organizer_id || ctx.user.id,
    starts_at: starts,
    ends_at: ends,
    rehearsal_at: shift(source.rehearsal_at),
    setup_at: shift(source.setup_at),
    soundcheck_at: shift(source.soundcheck_at),
    doors_at: shift(source.doors_at),
    teardown_at: shift(source.teardown_at),
    status: "planning",
    tech_requirements: JSON.stringify(source.tech_requirements || []),
    stage_plan: source.stage_plan || null,
    notes: source.notes || null,
    budget_cents: source.budget_cents || 0,
    safety_plan: source.safety_plan || null,
    first_aid: source.first_aid || null,
    emergency_contacts: source.emergency_contacts || null,
    evacuation: source.evacuation || null,
    weather_risk: source.weather_risk || null,
    approval_status: "pending",
    template_id: source.template_id || null,
    reservation_loan_id: null,
    created_at: now(),
    updated_at: now(),
  });
  for (const task of source.tasks || []) {
    insertRow("event_tasks", {
      id: uid(),
      event_id: id,
      title: task.title,
      description: task.description || null,
      assignee_id: task.assignee_id || null,
      due_at: shift(task.due_at),
      done: 0,
      status: "open",
      priority: task.priority || "normal",
      category: task.category || null,
      sort: task.sort || 0,
      depends_on_id: null,
      created_at: now(),
    });
  }
  for (const schedule of (source.schedule || []).filter((entry: any) => !entry.synthetic)) {
    insertRow("event_schedule", {
      id: uid(),
      event_id: id,
      kind: schedule.kind,
      label: schedule.label,
      starts_at: schedule.starts_at + delta,
      ends_at: schedule.ends_at ? schedule.ends_at + delta : null,
      notes: schedule.notes || null,
      sort: schedule.sort || 0,
    });
  }
  for (const member of source.crew || []) {
    insertRow("event_crew", {
      id: uid(),
      event_id: id,
      user_id: member.user_id || null,
      name: member.name,
      role: member.role || null,
      qualification: member.qualification || null,
      phone: member.phone || null,
      email: member.email || null,
      starts_at: shift(member.starts_at),
      ends_at: shift(member.ends_at),
      notes: member.notes || null,
      created_at: now(),
    });
  }
  for (const material of source.materials || []) {
    insertRow("event_materials", {
      id: uid(),
      event_id: id,
      area: material.area,
      name: material.name,
      qty: material.qty,
      unit: material.unit || null,
      item_id: material.item_id || null,
      notes: material.notes || null,
      sort: material.sort || 0,
      created_at: now(),
    });
  }
  for (const equipment of source.equipment || []) {
    insertRow("event_equipment", { id: uid(), event_id: id, item_id: equipment.item_id, qty: equipment.qty || 1, notes: equipment.notes || null });
  }
  audit(ctx.user.id, "event.copied", "event", id, { source: source.id, title }, ctx.ip);
  notifyStaff("event.new", `Veranstaltung kopiert: ${title}`, `${new Date(starts).toLocaleString()}`, `/events/${id}`, "info", `event-copy:${id}`);
  changed("events");
  const conflicts = findScheduleConflicts({
    starts_at: starts,
    ends_at: ends,
    room_id: source.room_id,
    item_ids: (source.equipment || []).map((entry: any) => entry.item_id),
    crew_user_ids: (source.crew || []).map((entry: any) => entry.user_id).filter(Boolean),
    exclude_event_id: id,
  });
  return ctx.json({ ok: true, id, event: eventDetail(id), conflicts }, 201);
}, { permission: "events.manage" });

DEL("/api/events/:id", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  if (event.reservation_loan_id) {
    const loan = q<any>("SELECT status FROM loans WHERE id = ?").get(event.reservation_loan_id);
    if (loan && ["approved", "issued", "overdue"].includes(loan.status)) {
      throw bad("Diese Veranstaltung hat eine aktive Technikreservierung. Bitte zuerst die Ausleihe stornieren oder zurückgeben.", 409, "ACTIVE_RESERVATION");
    }
  }
  const taskIds = q<any>("SELECT id FROM event_tasks WHERE event_id = ?").all(event.id).map((task: any) => task.id);
  for (const taskId of taskIds) {
    q("DELETE FROM comments WHERE entity_type = 'event_task' AND entity_id = ?").run(taskId);
    q("DELETE FROM attachments WHERE entity_type = 'event_task' AND entity_id = ?").run(taskId);
  }
  for (const table of ["event_tasks", "event_equipment", "event_schedule", "event_materials", "event_crew", "event_budget", "event_logs"]) {
    q(`DELETE FROM ${table} WHERE event_id = ?`).run(event.id);
  }
  q("DELETE FROM comments WHERE entity_type = 'event' AND entity_id = ?").run(event.id);
  q("DELETE FROM attachments WHERE entity_type = 'event' AND entity_id = ?").run(event.id);
  q("DELETE FROM events WHERE id = ?").run(event.id);
  audit(ctx.user.id, "event.deleted", "event", event.id, { title: event.title }, ctx.ip);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });
