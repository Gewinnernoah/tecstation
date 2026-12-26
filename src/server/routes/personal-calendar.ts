import { randomBytes } from "node:crypto";
import { can, getSetting, now, q } from "../db";
import { hiddenTicketNotificationsSql } from "../ticket-scope";
import { bad, DEL, GET, POST, rateLimit } from "../http";
import { schedule, scheduleState } from "../domain";
import { buildCalendarIcs, icsResponse, type IcsEntry } from "../ics";
import { readPluginStoreValue } from "../plugins";
import { zonedTimeToUtc } from "../time";
import { maintenanceDueSummary } from "./maintenance";

function taskScope(user: any) {
  if (can(user, "tasks.manage")) return { sql: "1=1", args: [] as any[] };
  return {
    sql: "(t.project_id IS NULL OR p.visibility = 'public' OR p.owner_id = ? OR EXISTS (SELECT 1 FROM task_members m WHERE m.project_id = p.id AND m.user_id = ?))",
    args: [user.id, user.id],
  };
}

function eventTitle(event: any) {
  return String(event.title || "Veranstaltung");
}

const DUTY_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DUTY_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Own shifts and taken-over substitutions from the duty roster plugin. */
function dutyEntries(user: any, from: number, to: number): IcsEntry[] {
  const raw = readPluginStoreValue("duty-roster", "entries", []);
  if (!Array.isArray(raw)) return [];
  const timezone = String(schedule().timezone || "UTC");
  const entries: IcsEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const id = typeof item.id === "string" ? item.id : "";
    const dateMatch = DUTY_DATE_PATTERN.exec(String(item.date || ""));
    const startMatch = DUTY_TIME_PATTERN.exec(String(item.start || ""));
    const endMatch = DUTY_TIME_PATTERN.exec(String(item.end || ""));
    if (!id || !dateMatch || !startMatch || !endMatch) continue;
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    if (year < 2000 || year > 2100) continue;
    const calendarDay = new Date(Date.UTC(year, month - 1, day));
    if (calendarDay.getUTCFullYear() !== year || calendarDay.getUTCMonth() !== month - 1 || calendarDay.getUTCDate() !== day) continue;
    const substituteId = typeof item.substitute_user_id === "string" && item.substitute_user_id ? item.substitute_user_id : null;
    const isSubstitute = Boolean(substituteId) && substituteId === user.id;
    const isOwner = item.user_id === user.id;
    if (!isSubstitute && !isOwner) continue;
    // A shift that someone else took over is no longer the original person's appointment.
    if (isOwner && substituteId && substituteId !== user.id) continue;
    const startsAt = zonedTimeToUtc(year, month, day, Number(startMatch[1]), Number(startMatch[2]), timezone);
    const endsAt = zonedTimeToUtc(year, month, day, Number(endMatch[1]), Number(endMatch[2]), timezone);
    if (!(endsAt > startsAt) || startsAt > to || endsAt < from) continue;
    const title = String(item.title || "Dienst").slice(0, 80) || "Dienst";
    const originalName = String(item.user_name || "Unbekannt").slice(0, 120) || "Unbekannt";
    const parts: string[] = [];
    if (isSubstitute) parts.push(`Vertretung für ${originalName}`);
    const note = String(item.note || "").slice(0, 240);
    if (note) parts.push(note);
    const reason = String(item.substitute_note || "").slice(0, 240);
    if (isSubstitute && reason) parts.push(`Grund: ${reason}`);
    entries.push({
      uid: `duty-${id}@tecstation`,
      title: `${isSubstitute ? "Vertretung" : "Dienst"}: ${title}`,
      starts_at: startsAt,
      ends_at: endsAt,
      description: parts.join(" · ") || null,
      url: "/#/plugins/duty-roster",
    });
  }
  return entries.sort((a, b) => a.starts_at - b.starts_at).slice(0, 500);
}

function calendarEntries(user: any, ts = now()): IcsEntry[] {
  const entries: IcsEntry[] = [];
  const from = ts - 180 * 86400000;
  const to = ts + 365 * 86400000;
  if (can(user, "events.view")) {
    const events = q<any>(
      `SELECT e.id, e.title, e.starts_at, e.ends_at, e.description, e.status, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name
       FROM events e LEFT JOIN rooms r ON r.id = e.room_id
       WHERE e.status != 'cancelled' AND e.starts_at <= ? AND e.ends_at >= ?
       ORDER BY e.starts_at LIMIT 500`
    ).all(to, from);
    for (const event of events) {
      entries.push({
        uid: `event-${event.id}@tecstation`,
        title: eventTitle(event),
        starts_at: event.starts_at,
        ends_at: event.ends_at,
        description: event.description || null,
        location: event.room_name || null,
        url: `/#/events/${event.id}`,
      });
    }
  }
  if (can(user, "tasks.view")) {
    const scope = taskScope(user);
    const tasks = q<any>(
      `SELECT t.id, t.title, t.due_at, t.status, t.priority, p.name AS project_name
       FROM tasks t LEFT JOIN task_projects p ON p.id = t.project_id
       WHERE t.archived = 0 AND t.status != 'done' AND t.due_at IS NOT NULL
         AND (t.assignee_id = ? OR t.created_by = ?) AND ${scope.sql}
       ORDER BY t.due_at LIMIT 400`
    ).all(user.id, user.id, ...scope.args);
    for (const task of tasks) {
      entries.push({
        uid: `task-${task.id}@tecstation`,
        title: `Aufgabe: ${task.title}`,
        starts_at: task.due_at,
        ends_at: task.due_at + 45 * 60000,
        description: [task.project_name, task.priority ? `Priorität: ${task.priority}` : ""].filter(Boolean).join(" · "),
        url: `/#/tasks/task/${task.id}`,
      });
    }
  }
  if (can(user, "lending.request")) {
    const viewAll = can(user, "lending.view_all") || can(user, "lending.process");
    const loans = q<any>(
      `SELECT l.id, l.code, l.purpose, l.starts_at, l.due_at, l.status, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name,
              u.display_name AS teacher_name,
              (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
       FROM loans l LEFT JOIN rooms r ON r.id = l.room_id LEFT JOIN users u ON u.id = l.teacher_id
       WHERE l.status IN ('requested','approved','issued','overdue') AND l.starts_at <= ? AND l.due_at >= ?
         ${viewAll ? "" : "AND l.teacher_id = ?"}
       ORDER BY l.starts_at LIMIT 500`
    ).all(to, from, ...(viewAll ? [] : [user.id]));
    for (const loan of loans) {
      entries.push({
        uid: `loan-${loan.id}@tecstation`,
        title: `Ausleihe ${loan.code}${loan.status === "overdue" ? " (überfällig)" : ""}`,
        starts_at: loan.starts_at,
        ends_at: loan.due_at,
        description: [loan.item_names, loan.purpose, viewAll ? loan.teacher_name : ""].filter(Boolean).join(" · "),
        location: loan.room_name || null,
        url: `/#/loans/${loan.id}`,
      });
    }
  }
  if (can(user, "prints.request")) {
    const prints = q<any>(
      `SELECT p.id, p.code, p.title, p.status, p.eta_at, p.created_at, p.pickup_location
       FROM print_jobs p WHERE p.teacher_id = ? AND p.status IN ('printing','paused','queued','approved')
       ORDER BY p.created_at LIMIT 100`
    ).all(user.id);
    for (const print of prints) {
      const start = print.eta_at && print.eta_at > ts ? print.eta_at - 1800000 : ts;
      entries.push({
        uid: `print-${print.id}@tecstation`,
        title: `3D-Druck ${print.code}: ${print.title}`,
        starts_at: start,
        ends_at: start + 1800000,
        description: "Geplante Fertigstellung / Abholung im TEC-Raum",
        location: print.pickup_location || null,
        url: `/#/prints/${print.id}`,
      });
    }
  }
  entries.push(...dutyEntries(user, from, to));
  return entries;
}

function calendarIcsFor(user: any, origin: string) {
  const school = getSetting("school")?.name || "TEC Station";
  return buildCalendarIcs(`${school} – Kalender`, calendarEntries(user), origin);
}

function ensureToken(userId: string) {
  const existing = q<any>("SELECT * FROM calendar_tokens WHERE user_id = ?").get(userId);
  if (existing) return existing.token as string;
  const token = randomBytes(24).toString("base64url");
  q("INSERT INTO calendar_tokens (user_id, token, created_at) VALUES (?,?,?)").run(userId, token, now());
  return token;
}

function tokenUrl(origin: string, token: string) {
  return `${origin}/api/calendar/${token}.ics`;
}

GET("/api/my-day", async (ctx) => {
  const user = ctx.user;
  const ts = now();
  const dayStart = new Date(ts);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = dayStart.getTime() + 86400000;
  const weekEnd = dayEnd + 7 * 86400000;

  let tasks: any[] = [];
  if (can(user, "tasks.view")) {
    const scope = taskScope(user);
    tasks = q<any>(
      `SELECT t.id, t.title, t.status, t.priority, t.due_at, t.project_id, p.name AS project_name, p.key AS project_key, p.color AS project_color
       FROM tasks t LEFT JOIN task_projects p ON p.id = t.project_id
       WHERE t.archived = 0 AND t.status != 'done' AND t.assignee_id = ? AND ${scope.sql}
       ORDER BY CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END, t.due_at LIMIT 150`
    ).all(user.id, ...scope.args).map((task: any) => ({
      ...task,
      project_name: task.project_name || (task.project_id ? task.project_name : "Ohne Projekt"),
      overdue: Boolean(task.due_at && task.due_at < ts),
      href: `/tasks/task/${task.id}`,
    }));
  }
  const openTasks = tasks.filter((task) => !task.due_at || task.due_at < weekEnd);
  const overdueTasks = tasks.filter((task) => task.overdue);
  const todayTasks = tasks.filter((task) => task.due_at && task.due_at >= dayStart.getTime() && task.due_at < dayEnd);

  const events = can(user, "events.view")
    ? q<any>(
        `SELECT e.id, e.title, e.starts_at, e.ends_at, e.setup_at, e.teardown_at, e.status, e.room_id, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name,
                (SELECT c.role FROM event_crew c WHERE c.event_id = e.id AND c.user_id = ? LIMIT 1) AS crew_role,
                (SELECT c.starts_at FROM event_crew c WHERE c.event_id = e.id AND c.user_id = ? AND c.starts_at IS NOT NULL ORDER BY c.starts_at LIMIT 1) AS shift_starts_at,
                (SELECT c.ends_at FROM event_crew c WHERE c.event_id = e.id AND c.user_id = ? AND c.ends_at IS NOT NULL ORDER BY c.ends_at DESC LIMIT 1) AS shift_ends_at,
                (SELECT count(*) FROM event_tasks et WHERE et.event_id = e.id AND et.assignee_id = ? AND et.status != 'done') AS my_open_tasks
         FROM events e LEFT JOIN rooms r ON r.id = e.room_id
         WHERE e.status != 'cancelled' AND e.ends_at >= ? AND e.starts_at <= ?
           AND (e.organizer_id = ? OR EXISTS (SELECT 1 FROM event_crew c WHERE c.event_id = e.id AND c.user_id = ?))
         ORDER BY e.starts_at LIMIT 30`
      ).all(user.id, user.id, user.id, user.id, dayStart.getTime(), weekEnd, user.id, user.id)
    : [];
  const eventTasks = can(user, "events.view")
    ? q<any>(
        `SELECT et.id, et.title, et.status, et.priority, et.due_at, e.id AS event_id, e.title AS event_title, e.starts_at
         FROM event_tasks et JOIN events e ON e.id = et.event_id
         WHERE et.assignee_id = ? AND et.status != 'done' AND e.status != 'cancelled' AND e.ends_at >= ?
         ORDER BY CASE WHEN et.due_at IS NULL THEN 1 ELSE 0 END, et.due_at LIMIT 30`
      ).all(user.id, dayStart.getTime())
    : [];

  const mineLoans = can(user, "lending.request")
    ? q<any>(
        `SELECT l.id, l.code, l.status, l.starts_at, l.due_at, l.room_id, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name,
                (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
         FROM loans l LEFT JOIN rooms r ON r.id = l.room_id
         WHERE l.teacher_id = ? AND l.status IN ('requested','approved','issued','overdue')
         ORDER BY l.due_at LIMIT 30`
      ).all(user.id)
    : [];
  const canProcess = can(user, "lending.process");
  const staffLoans = canProcess
    ? {
        pickups: q<any>(
          `SELECT l.id, l.code, l.status, l.starts_at, l.due_at, u.display_name AS teacher_name,
                  (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
           FROM loans l LEFT JOIN users u ON u.id = l.teacher_id
           WHERE l.status = 'approved' AND l.issued_at IS NULL AND l.starts_at <= ?
           ORDER BY l.starts_at LIMIT 15`
        ).all(ts + 2 * 3600000),
        returns: q<any>(
          `SELECT l.id, l.code, l.status, l.due_at, u.display_name AS teacher_name,
                  (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
           FROM loans l LEFT JOIN users u ON u.id = l.teacher_id
           WHERE l.status IN ('issued','overdue') ORDER BY l.due_at LIMIT 15`
        ).all(),
        overdue_count: q<any>("SELECT count(*) AS c FROM loans WHERE status = 'overdue'").get()?.c || 0,
      }
    : { pickups: [], returns: [], overdue_count: 0 };

  const prints = can(user, "prints.request")
    ? q<any>(
        `SELECT p.id, p.code, p.title, p.status, p.progress, p.eta_at, p.pickup_code, p.pickup_location, p.completed_at
         FROM print_jobs p WHERE p.teacher_id = ? AND (
           p.status IN ('printing','paused','queued','approved') OR (p.status = 'completed' AND p.picked_up_at IS NULL)
         ) ORDER BY CASE WHEN p.status = 'completed' THEN 0 ELSE 1 END, p.created_at LIMIT 30`
      ).all(user.id)
    : [];

  const notifications = q<any>(
    `SELECT n.* FROM notifications n WHERE (n.user_id = ? OR (n.user_id IS NULL AND n.role IN (?, 'all')))${hiddenTicketNotificationsSql(can(user, "tickets.view"))}
     AND NOT EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = ?)
     ORDER BY n.created_at DESC LIMIT 8`
  ).all(user.id, user.role, user.id);
  const maintenance = can(user, "inventory.manage") ? maintenanceDueSummary(user.id, ts) : null;

  // Compact "today" summary for the start page: what is due and what already
  // happened today. Every number follows the same scope as the pages behind it.
  const timezone = String(schedule().timezone || "Europe/Berlin");
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
  let duties: any[] = [];
  try {
    const rawDuties = readPluginStoreValue("duty-roster", "entries", []);
    if (Array.isArray(rawDuties)) {
      for (const item of rawDuties) {
        if (!item || typeof item !== "object") continue;
        if (String(item.date || "") !== todayKey) continue;
        const substituteId = typeof item.substitute_user_id === "string" && item.substitute_user_id ? item.substitute_user_id : null;
        const isSubstitute = Boolean(substituteId) && substituteId === user.id;
        const isOwner = item.user_id === user.id;
        if (!isSubstitute && !isOwner) continue;
        if (isOwner && substituteId && substituteId !== user.id) continue;
        duties.push({
          id: String(item.id || `${item.date}-${item.start || ""}`),
          title: String(item.title || "Dienst").slice(0, 80) || "Dienst",
          start: String(item.start || ""),
          end: String(item.end || ""),
          substitute: isSubstitute,
          note: String(item.note || "").slice(0, 160),
        });
      }
      duties.sort((a, b) => a.start.localeCompare(b.start));
      duties = duties.slice(0, 8);
    }
  } catch {
    duties = [];
  }
  const canLoan = can(user, "lending.request") || canProcess;
  const viewAllLoans = can(user, "lending.view_all") || canProcess;
  const loanScope = viewAllLoans ? "" : "AND teacher_id = ?";
  const loanArgs = viewAllLoans ? [] : [user.id];
  const todayLoans = canLoan
    ? {
        issued: Number(q<any>(`SELECT count(*) AS c FROM loans WHERE issued_at >= ? AND issued_at < ? ${loanScope}`).get(dayStart.getTime(), dayEnd, ...loanArgs)?.c || 0),
        returned: Number(q<any>(`SELECT count(*) AS c FROM loans WHERE returned_at >= ? AND returned_at < ? ${loanScope}`).get(dayStart.getTime(), dayEnd, ...loanArgs)?.c || 0),
        due: Number(q<any>(`SELECT count(*) AS c FROM loans WHERE status IN ('issued','overdue') AND due_at >= ? AND due_at < ? ${loanScope}`).get(dayStart.getTime(), dayEnd, ...loanArgs)?.c || 0),
        overdue: Number(q<any>(`SELECT count(*) AS c FROM loans WHERE status = 'overdue' ${loanScope}`).get(...loanArgs)?.c || 0),
        pickups: canProcess
          ? Number(q<any>("SELECT count(*) AS c FROM loans WHERE status = 'approved' AND issued_at IS NULL AND starts_at <= ?").get(dayEnd)?.c || 0)
          : 0,
        requested: canProcess
          ? Number(q<any>("SELECT count(*) AS c FROM loans WHERE status = 'requested'").get()?.c || 0)
          : Number(q<any>("SELECT count(*) AS c FROM loans WHERE teacher_id = ? AND status IN ('requested','approved')").get(user.id)?.c || 0),
        scope: viewAllLoans ? "all" : "own",
      }
    : { issued: 0, returned: 0, due: 0, overdue: 0, pickups: 0, requested: 0, scope: "own" };
  const canViewTasks = can(user, "tasks.view");
  const taskSummaryToday = canViewTasks
    ? {
        due: Number(q<any>("SELECT count(*) AS c FROM tasks WHERE archived = 0 AND assignee_id = ? AND status != 'done' AND due_at >= ? AND due_at < ?").get(user.id, dayStart.getTime(), dayEnd)?.c || 0),
        overdue: Number(q<any>("SELECT count(*) AS c FROM tasks WHERE archived = 0 AND assignee_id = ? AND status != 'done' AND due_at IS NOT NULL AND due_at < ?").get(user.id, ts)?.c || 0),
        completed: Number(q<any>("SELECT count(*) AS c FROM tasks WHERE archived = 0 AND assignee_id = ? AND status = 'done' AND completed_at >= ? AND completed_at < ?").get(user.id, dayStart.getTime(), dayEnd)?.c || 0),
        open: Number(q<any>("SELECT count(*) AS c FROM tasks WHERE archived = 0 AND assignee_id = ? AND status != 'done'").get(user.id)?.c || 0),
      }
    : null;
  const todayEvents = events.filter((event: any) => event.starts_at < dayEnd && event.ends_at >= dayStart.getTime());
  const todayEventTasks = eventTasks.filter((task: any) => !task.due_at || (task.due_at >= dayStart.getTime() && task.due_at < dayEnd));

  return ctx.json({
    now: ts,
    today: {
      date: todayKey,
      duties,
      events: todayEvents,
      event_tasks: todayEventTasks,
      loans: todayLoans,
      tasks: taskSummaryToday,
    },
    schedule: scheduleState(ts),
    tasks: {
      list: openTasks.slice(0, 40),
      overdue: overdueTasks,
      today: todayTasks,
      open_count: tasks.length,
    },
    events,
    event_tasks: eventTasks,
    loans: { mine: mineLoans, ...staffLoans },
    prints,
    notifications,
    maintenance,
  });
});

GET("/api/calendar/token", async (ctx) => {
  const token = ensureToken(ctx.user.id);
  return ctx.json({ token, url: tokenUrl(ctx.origin, token), path: `/api/calendar/${token}.ics` });
});

POST("/api/calendar/token", async (ctx) => {
  const token = randomBytes(24).toString("base64url");
  q(
    "INSERT INTO calendar_tokens (user_id, token, created_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET token=excluded.token, created_at=excluded.created_at"
  ).run(ctx.user.id, token, now());
  return ctx.json({ ok: true, token, url: tokenUrl(ctx.origin, token), path: `/api/calendar/${token}.ics` });
});

DEL("/api/calendar/token", async (ctx) => {
  q("DELETE FROM calendar_tokens WHERE user_id = ?").run(ctx.user.id);
  return ctx.json({ ok: true });
});

GET("/api/calendar/export.ics", async (ctx) => {
  const school = getSetting("school")?.name || "TEC Station";
  return icsResponse(calendarIcsFor(ctx.user, ctx.origin), `tecstation-kalender.ics`);
});

GET("/api/calendar/:file", async (ctx) => {
  const file = String(ctx.params.file || "");
  if (!file.endsWith(".ics")) throw bad("Kalender nicht gefunden.", 404, "NOT_FOUND");
  if (!rateLimit(`calendar-feed:${ctx.ip}`, 240, 60000)) throw bad("Zu viele Anfragen.", 429, "RATE_LIMITED");
  const token = file.slice(0, -4);
  const row = q<any>("SELECT user_id FROM calendar_tokens WHERE token = ?").get(token);
  if (!row) throw bad("Kalender nicht gefunden.", 404, "NOT_FOUND");
  const user = q<any>("SELECT * FROM users WHERE id = ? AND active = 1").get(row.user_id);
  if (!user) throw bad("Kalender nicht gefunden.", 404, "NOT_FOUND");
  return icsResponse(calendarIcsFor(user, ctx.origin), "tecstation.ics");
}, { auth: false });
