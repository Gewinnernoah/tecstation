import { audit, getSetting, now, q, requirePerm, tx, uid } from "../db";
import { bad, DEL, GET, PATCH, POST } from "../http";
import { changed } from "../realtime";
import { saveImageDataUrl } from "../domain";
import { localCalendarBounds } from "../time";

type MaintenanceRow = {
  id: string;
  title: string;
  description: string | null;
  interval_days: number;
  due_at: number;
  assignee_id: string | null;
  active: number;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  assignee_name?: string | null;
};

function schoolTimezone(): string {
  return String(getSetting("schedule")?.timezone || "Europe/Berlin");
}

export function decorateMaintenance(row: MaintenanceRow, ts = now(), timezone = schoolTimezone()) {
  const { start: dayStart, end: dayEnd } = localCalendarBounds(ts, timezone);
  const active = Boolean(row.active);
  const overdue = active && row.due_at < ts;
  const dueToday = active && !overdue && row.due_at >= dayStart && row.due_at < dayEnd;
  const dueState = !active ? "inactive" : overdue ? "overdue" : dueToday ? "today" : "upcoming";
  return {
    ...row,
    active,
    overdue,
    due_today: dueToday,
    due_state: dueState,
  };
}

/** Due inspection/maintenance tasks for the daily overview and team dashboard. */
export function maintenanceDueSummary(userId: string | null, ts = now(), timezone = schoolTimezone()) {
  const { weekEnd } = localCalendarBounds(ts, timezone);
  const rows = userId
    ? q<any>(
        `SELECT m.*, u.display_name AS assignee_name
         FROM maintenance_tasks m LEFT JOIN users u ON u.id = m.assignee_id
         WHERE m.active = 1 AND (m.assignee_id = ? OR m.assignee_id IS NULL) AND m.due_at < ?
         ORDER BY m.due_at ASC LIMIT 50`,
      ).all(userId, weekEnd)
    : q<any>(
        `SELECT m.*, u.display_name AS assignee_name
         FROM maintenance_tasks m LEFT JOIN users u ON u.id = m.assignee_id
         WHERE m.active = 1 AND m.due_at < ?
         ORDER BY m.due_at ASC LIMIT 50`,
      ).all(weekEnd);
  const items = rows.map((row: any) => decorateMaintenance(row, ts, timezone));
  const overdue = items.filter((item: any) => item.overdue);
  const today = items.filter((item: any) => item.due_today);
  const upcoming = items.filter((item: any) => item.due_state === "upcoming");
  return {
    overdue,
    today,
    upcoming,
    overdue_count: overdue.length,
    today_count: today.length,
    due_count: overdue.length + today.length,
    total: items.length,
  };
}

function optionalText(value: any, max: number, label: string): string | null {
  if (value === undefined) return null;
  const text = String(value ?? "").trim();
  if (text.length > max) throw bad(`${label} darf höchstens ${max} Zeichen enthalten.`, 400, "TEXT_TOO_LONG");
  return text || null;
}

function requiredTitle(value: any): string {
  const title = String(value ?? "").trim();
  if (!title) throw bad("Bitte einen Titel angeben.", 400, "MISSING_TITLE");
  if (title.length > 160) throw bad("Der Titel darf höchstens 160 Zeichen enthalten.", 400, "TITLE_TOO_LONG");
  return title;
}

function requiredInterval(value: any): number {
  const interval = Number(value);
  if (!Number.isInteger(interval) || interval < 1 || interval > 3650) {
    throw bad("Das Intervall muss eine ganze Zahl zwischen 1 und 3650 Tagen sein.", 400, "INVALID_INTERVAL");
  }
  return interval;
}

function requiredDue(value: any): number {
  const raw = String(value ?? "").trim();
  const ts = /^\d+$/.test(raw) ? Number(raw) : typeof value === "number" ? value : Date.parse(raw);
  if (!Number.isFinite(ts) || ts <= 0) {
    throw bad("Bitte eine gültige Fälligkeit angeben.", 400, "INVALID_DUE_AT");
  }
  return Math.trunc(ts);
}

function resolveAssignee(value: any): string | null {
  if (value === undefined || value === null || value === "") return null;
  const id = String(value).trim();
  const user = q<any>("SELECT id FROM users WHERE id = ? AND active = 1").get(id);
  if (!user) throw bad("Die zuständige Person wurde nicht gefunden oder ist inaktiv.", 400, "INVALID_ASSIGNEE");
  return id;
}

function parseActive(value: any): number {
  return value === false || value === 0 || value === "0" || value === "false" ? 0 : 1;
}

function evidenceForTask(taskId: string) {
  return q<any>(
    `SELECT e.*, u.display_name AS completed_by_name
     FROM maintenance_evidence e LEFT JOIN users u ON u.id = e.completed_by
     WHERE e.task_id = ? ORDER BY e.completed_at DESC, e.created_at DESC LIMIT 20`,
  )
    .all(taskId)
    .map((entry: any) => ({
      ...entry,
      photo_url: entry.photo ? `/files/${entry.photo}` : null,
    }));
}

function taskDetail(taskId: string) {
  const row = q<any>(
    `SELECT m.*, u.display_name AS assignee_name
     FROM maintenance_tasks m LEFT JOIN users u ON u.id = m.assignee_id
     WHERE m.id = ?`,
  ).get(taskId);
  if (!row) return null;
  const evidence = evidenceForTask(taskId);
  return {
    ...decorateMaintenance(row),
    evidence,
    last_evidence: evidence[0] || null,
  };
}

GET(
  "/api/maintenance",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const includeInactive = ctx.query.get("include_inactive") === "1";
    const rows = q<any>(
      `SELECT m.*, u.display_name AS assignee_name
       FROM maintenance_tasks m LEFT JOIN users u ON u.id = m.assignee_id
       ${includeInactive ? "" : "WHERE m.active = 1"}
       ORDER BY m.active DESC, m.due_at ASC`,
    ).all();
    const ts = now();
    const tasks = rows.map((row: any) => {
      const evidence = evidenceForTask(row.id);
      return {
        ...decorateMaintenance(row, ts),
        evidence,
        last_evidence: evidence[0] || null,
      };
    });
    return ctx.json({ tasks, now: ts });
  },
  { permission: "inventory.manage" },
);

POST(
  "/api/maintenance",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const body = await ctx.body();
    const title = requiredTitle(body.title);
    const description = optionalText(body.description, 4000, "Die Beschreibung") ?? "";
    const intervalDays = requiredInterval(body.interval_days);
    if (body.due_at === undefined || body.due_at === null || body.due_at === "") {
      throw bad("Bitte eine Fälligkeit angeben.", 400, "MISSING_DUE_AT");
    }
    const dueAt = requiredDue(body.due_at);
    const assigneeId = resolveAssignee(body.assignee_id);
    const id = uid();
    const ts = now();
    q(
      `INSERT INTO maintenance_tasks
        (id, title, description, interval_days, due_at, assignee_id, active, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,1,?,?,?)`,
    ).run(id, title, description || null, intervalDays, dueAt, assigneeId, ctx.user.id, ts, ts);
    audit(ctx.user.id, "maintenance.created", "maintenance", id, { title, interval_days: intervalDays, due_at: dueAt }, ctx.ip);
    changed("maintenance");
    return ctx.json({ ok: true, task: taskDetail(id) }, 201);
  },
  { permission: "inventory.manage" },
);

PATCH(
  "/api/maintenance/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const row = q<any>("SELECT * FROM maintenance_tasks WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Wartungsaufgabe nicht gefunden.", 404, "NOT_FOUND");
    const body = await ctx.body();
    const title = body.title === undefined ? row.title : requiredTitle(body.title);
    const description = body.description === undefined ? row.description : optionalText(body.description, 4000, "Die Beschreibung");
    const intervalDays = body.interval_days === undefined ? row.interval_days : requiredInterval(body.interval_days);
    const dueAt = body.due_at === undefined ? row.due_at : requiredDue(body.due_at);
    const assigneeId = body.assignee_id === undefined ? row.assignee_id : resolveAssignee(body.assignee_id);
    const active = body.active === undefined ? row.active : parseActive(body.active);
    const ts = now();
    q(
      `UPDATE maintenance_tasks
       SET title = ?, description = ?, interval_days = ?, due_at = ?, assignee_id = ?, active = ?, updated_at = ?
       WHERE id = ?`,
    ).run(title, description, intervalDays, dueAt, assigneeId, active, ts, row.id);
    audit(
      ctx.user.id,
      "maintenance.updated",
      "maintenance",
      row.id,
      { fields: Object.keys(body).filter((key) => ["title", "description", "interval_days", "due_at", "assignee_id", "active"].includes(key)) },
      ctx.ip,
    );
    changed("maintenance");
    return ctx.json({ ok: true, task: taskDetail(row.id) });
  },
  { permission: "inventory.manage" },
);

POST(
  "/api/maintenance/:id/complete",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const task = q<any>("SELECT * FROM maintenance_tasks WHERE id = ?").get(ctx.params.id);
    if (!task) throw bad("Wartungsaufgabe nicht gefunden.", 404, "NOT_FOUND");
    if (!task.active) throw bad("Diese Wartungsaufgabe ist inaktiv.", 409, "INACTIVE");
    const body = await ctx.body();
    const note = String(body.note ?? "").trim();
    if (note.length < 2) throw bad("Bitte einen Nachweis mit mindestens 2 Zeichen angeben.", 400, "PROOF_REQUIRED");
    if (note.length > 2000) throw bad("Der Nachweis darf höchstens 2000 Zeichen enthalten.", 400, "NOTE_TOO_LONG");
    const completedAt = now();
    let photo: string | null = null;
    if (body.photo) {
      const saved = await saveImageDataUrl(String(body.photo), "maintenance", `maintenance-${task.id}`);
      photo = saved.file;
    }
    const nextDueAt = completedAt + Number(task.interval_days) * 86400000;
    const evidenceId = uid();
    tx(() => {
      q(
        `INSERT INTO maintenance_evidence (id, task_id, completed_by, completed_at, note, photo, next_due_at, created_at)
         VALUES (?,?,?,?,?,?,?,?)`,
      ).run(evidenceId, task.id, ctx.user.id, completedAt, note, photo, nextDueAt, completedAt);
      q("UPDATE maintenance_tasks SET due_at = ?, updated_at = ? WHERE id = ?").run(nextDueAt, completedAt, task.id);
    });
    audit(ctx.user.id, "maintenance.completed", "maintenance", task.id, { evidence_id: evidenceId, next_due_at: nextDueAt }, ctx.ip);
    changed("maintenance");
    return ctx.json({ ok: true, task: taskDetail(task.id), evidence_id: evidenceId, next_due_at: nextDueAt });
  },
  { permission: "inventory.manage" },
);

DEL(
  "/api/maintenance/:id",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const task = q<any>("SELECT * FROM maintenance_tasks WHERE id = ?").get(ctx.params.id);
    if (!task) throw bad("Wartungsaufgabe nicht gefunden.", 404, "NOT_FOUND");
    q("DELETE FROM maintenance_evidence WHERE task_id = ?").run(task.id);
    q("DELETE FROM maintenance_tasks WHERE id = ?").run(task.id);
    audit(ctx.user.id, "maintenance.deleted", "maintenance", task.id, { title: task.title }, ctx.ip);
    changed("maintenance");
    return ctx.json({ ok: true });
  },
  { permission: "inventory.manage" },
);
