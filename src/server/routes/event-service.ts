import { can, notify, now, parseJson, q, uid } from "../db";
import { checkAvailability } from "../domain";
import { DEFAULT_EVENT_TEMPLATES } from "../defaults";
import {
  EVENT_TASK_STATUSES,
  MATERIAL_AREAS,
  PRIORITY_VALUES,
  SCHEDULE_KIND_LABELS,
  SCHEDULE_KINDS,
} from "../../shared/domain.js";

export const EVENT_PRIORITIES = PRIORITY_VALUES;
export const TASK_PRIORITIES = PRIORITY_VALUES;
export const TASK_STATUSES = EVENT_TASK_STATUSES;
export { MATERIAL_AREAS, SCHEDULE_KINDS };
export const DOC_EXTENSIONS = [
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "txt",
  "csv",
  "jpg",
  "jpeg",
  "png",
  "webp",
  "svg",
];

export function insertRow(table: string, data: Record<string, any>) {
  const keys = Object.keys(data);
  q(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(
    ...keys.map((key) => data[key])
  );
}

export function ensureTemplates() {
  for (const template of DEFAULT_EVENT_TEMPLATES) {
    q(
      "INSERT OR IGNORE INTO event_templates (id, name, event_type, description, tasks, materials, schedule, budget_cents, builtin, created_at) VALUES (?,?,?,?,?,?,?,?,1,?)"
    ).run(
      template.id,
      template.name,
      template.event_type,
      template.description,
      JSON.stringify(template.tasks),
      JSON.stringify(template.materials),
      JSON.stringify(template.schedule),
      template.budget_cents,
      now()
    );
  }
}

export function eventRow(id: string) {
  return q<any>(
    `SELECT e.*, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, r.building AS room_building, u.display_name AS organizer_name
     FROM events e LEFT JOIN rooms r ON r.id = e.room_id LEFT JOIN users u ON u.id = e.organizer_id WHERE e.id = ?`
  ).get(id);
}

export function techWindow(event: any) {
  const from = event.setup_at || event.starts_at - 2 * 3600000;
  const to = event.teardown_at || event.ends_at + 3600000;
  return { from, to };
}

export function milestoneSchedule(event: any) {
  return [
    ["setup", SCHEDULE_KIND_LABELS.setup, event.setup_at, event.starts_at],
    ["soundcheck", SCHEDULE_KIND_LABELS.soundcheck, event.soundcheck_at, null],
    ["rehearsal", SCHEDULE_KIND_LABELS.rehearsal, event.rehearsal_at, null],
    ["doors", SCHEDULE_KIND_LABELS.doors, event.doors_at, event.starts_at],
    ["start", SCHEDULE_KIND_LABELS.start, event.starts_at, event.ends_at],
    ["teardown", SCHEDULE_KIND_LABELS.teardown, event.teardown_at, null],
  ]
    .filter((entry) => entry[2])
    .map((entry, index) => ({
      id: `milestone-${entry[0]}`,
      synthetic: true,
      kind: entry[0],
      label: entry[1],
      starts_at: entry[2],
      ends_at: entry[3] || null,
      sort: index,
      notes: null,
    }));
}

export function eventDetail(id: string, viewer?: any) {
  const event = eventRow(id);
  if (!event) return null;
  event.tech_requirements = parseJson(event.tech_requirements, []);
  event.tasks = q<any>(
    `SELECT t.*, u.display_name AS assignee_name, dep.title AS depends_on_title
     FROM event_tasks t LEFT JOIN users u ON u.id = t.assignee_id
     LEFT JOIN event_tasks dep ON dep.id = t.depends_on_id
     WHERE t.event_id = ? ORDER BY CASE t.status WHEN 'in_progress' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, t.sort ASC, t.created_at ASC`
  ).all(id);
  for (const task of event.tasks) {
    task.done = task.status === "done" || task.done === 1 ? 1 : 0;
    task.comments = [];
    task.attachments = [];
  }
  const taskIds = event.tasks.map((task: any) => task.id);
  event.equipment = q<any>(
    `SELECT ee.*, i.name, i.inv_no, i.category, i.status, i.audience FROM event_equipment ee JOIN items i ON i.id = ee.item_id
     WHERE ee.event_id = ? ORDER BY i.category, i.name`
  ).all(id);
  const conflicts = checkAvailability(event.equipment.map((entry: any) => entry.item_id), techWindow(event).from, techWindow(event).to);
  const conflictIds = new Set((conflicts.conflicts || []).map((entry: any) => entry.item_id));
  for (const entry of event.equipment) {
    entry.availability_conflict = conflictIds.has(entry.item_id);
    entry.issue = entry.availability_conflict || ["maintenance", "defective"].includes(entry.status);
  }
  event.schedule = q<any>("SELECT * FROM event_schedule WHERE event_id = ? ORDER BY starts_at, sort").all(id);
  if (!event.schedule.length) event.schedule = milestoneSchedule(event);
  event.materials = q<any>(
    `SELECT m.*, i.inv_no FROM event_materials m LEFT JOIN items i ON i.id = m.item_id WHERE m.event_id = ? ORDER BY m.area, m.sort, m.created_at`
  ).all(id);
  event.crew = q<any>(
    `SELECT c.*, COALESCE(u.display_name, c.name) AS display_name FROM event_crew c LEFT JOIN users u ON u.id = c.user_id
     WHERE c.event_id = ? ORDER BY c.starts_at, c.name`
  ).all(id);
  const crewUserIds = event.crew.map((member: any) => member.user_id).filter(Boolean);
  event.crew_conflicts = crewUserIds.length
    ? q<any>(
        `SELECT c.user_id, c.starts_at, c.ends_at, e.id AS event_id, e.title,
                COALESCE(u.display_name, c.name) AS display_name
         FROM event_crew c JOIN events e ON e.id = c.event_id LEFT JOIN users u ON u.id = c.user_id
         WHERE c.user_id IN (${crewUserIds.map(() => "?").join(",")}) AND c.event_id != ?
           AND e.status != 'cancelled' AND c.starts_at < ? AND c.ends_at > ?`
      ).all(...crewUserIds, event.id, event.ends_at, event.starts_at)
    : [];
  event.budget = q<any>(
    `SELECT b.*, u.display_name AS created_by_name FROM event_budget b LEFT JOIN users u ON u.id = b.created_by
     WHERE b.event_id = ? ORDER BY b.incurred_at DESC, b.created_at DESC`
  ).all(id);
  const income = event.budget.filter((entry: any) => entry.kind === "income").reduce((sum: number, entry: any) => sum + (entry.amount_cents || 0), 0);
  const expense = event.budget.filter((entry: any) => entry.kind === "expense").reduce((sum: number, entry: any) => sum + (entry.amount_cents || 0), 0);
  event.budget_summary = {
    base_cents: event.budget_cents || 0,
    income_cents: income,
    expense_cents: expense,
    remaining_cents: (event.budget_cents || 0) + income - expense,
  };
  event.logs = q<any>(
    `SELECT l.*, u.display_name AS author_name FROM event_logs l LEFT JOIN users u ON u.id = l.created_by
     WHERE l.event_id = ? ORDER BY l.created_at DESC`
  ).all(id);
  event.comments = q<any>(
    `SELECT c.*, u.display_name AS author_name FROM comments c LEFT JOIN users u ON u.id = c.author_id
     WHERE c.entity_type = 'event' AND c.entity_id = ? ORDER BY c.created_at`
  ).all(id);
  event.attachments = q<any>(
    `SELECT a.*, u.display_name AS uploaded_by_name FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
     WHERE a.entity_type = 'event' AND a.entity_id = ? ORDER BY a.created_at DESC`
  ).all(id);
  if (taskIds.length) {
    const comments = q<any>(
      `SELECT c.*, u.display_name AS author_name FROM comments c LEFT JOIN users u ON u.id = c.author_id
       WHERE c.entity_type = 'event_task' AND c.entity_id IN (${taskIds.map(() => "?").join(",")}) ORDER BY c.created_at`
    ).all(...taskIds);
    const attachments = q<any>(
      `SELECT a.*, u.display_name AS uploaded_by_name FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
       WHERE a.entity_type = 'event_task' AND a.entity_id IN (${taskIds.map(() => "?").join(",")}) ORDER BY a.created_at`
    ).all(...taskIds);
    for (const task of event.tasks) {
      task.comments = comments.filter((comment: any) => comment.entity_id === task.id);
      task.attachments = attachments.filter((attachment: any) => attachment.entity_id === task.id);
    }
  }
  event.loan = event.reservation_loan_id
    ? q<any>(
        `SELECT l.id, l.code, l.status, l.starts_at, l.due_at, l.issued_at, l.returned_at,
                (SELECT count(*) FROM loan_items li WHERE li.loan_id = l.id) AS item_count
         FROM loans l WHERE l.id = ?`
      ).get(event.reservation_loan_id) || null
    : null;
  if (viewer) {
    if (!can(viewer, "events.manage")) {
      event.crew = event.crew.map(({ email: _email, phone: _phone, ...member }: any) => member);
    }
    if (!can(viewer, "inventory.view")) {
      event.equipment = [];
      event.materials = [];
    }
  }
  const open = event.tasks.filter((task: any) => task.status !== "done");
  event.summary = {
    task_count: event.tasks.length,
    task_done: event.tasks.length - open.length,
    task_open: open.length,
    task_overdue: open.filter((task: any) => task.due_at && task.due_at < now()).length,
    equipment_count: event.equipment.length,
    equipment_issues: event.equipment.filter((entry: any) => entry.issue).length,
    crew_count: event.crew.length,
    material_count: event.materials.length,
    document_count: event.attachments.length,
    log_count: event.logs.length,
  };
  return event;
}

export function applyTemplate(template: any, eventId: string, startsAt: number) {
  for (const task of parseJson<any[]>(template.tasks, [])) {
    const due = task.due_offset_days === undefined || task.due_offset_days === null ? null : startsAt + Number(task.due_offset_days) * 86400000;
    insertRow("event_tasks", {
      id: uid(),
      event_id: eventId,
      title: String(task.title || "").trim(),
      description: task.description || null,
      assignee_id: null,
      due_at: due,
      done: 0,
      status: "open",
      priority: TASK_PRIORITIES.includes(task.priority) ? task.priority : "normal",
      category: task.category || null,
      sort: 0,
      created_at: now(),
    });
  }
  for (const material of parseJson<any[]>(template.materials, [])) {
    if (!String(material.name || "").trim()) continue;
    insertRow("event_materials", {
      id: uid(),
      event_id: eventId,
      area: MATERIAL_AREAS.includes(material.area) ? material.area : "sonstiges",
      name: String(material.name).trim(),
      qty: Number(material.qty) || 1,
      unit: material.unit || null,
      item_id: null,
      notes: null,
      sort: 0,
      created_at: now(),
    });
  }
  for (const item of parseJson<any[]>(template.schedule, [])) {
    insertRow("event_schedule", {
      id: uid(),
      event_id: eventId,
      kind: SCHEDULE_KINDS.includes(item.kind) ? item.kind : "custom",
      label: String(item.label || "Programmpunkt"),
      starts_at: startsAt + (Number(item.start_offset) || 0) * 60000,
      ends_at: startsAt + (Number(item.end_offset) || 0) * 60000,
      notes: null,
      sort: 0,
    });
  }
}

export function notifyMentions(text: string, event: any, authorId: string) {
  const handles = [...String(text).matchAll(/@([a-zA-Z0-9._-]{2,40})/g)].map((match) => match[1].toLowerCase());
  for (const handle of new Set(handles)) {
    const user = q<any>("SELECT id, username FROM users WHERE lower(username) = ? AND active = 1").get(handle);
    if (user && user.id !== authorId) {
      notify({
        userId: user.id,
        kind: "event.mention",
        title: `Erwähnung in ${event.title}`,
        body: text.slice(0, 240),
        link: `/events/${event.id}`,
        level: "info",
      });
    }
  }
}
