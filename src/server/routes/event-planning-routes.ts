import { audit, can, notify, now, q, requirePerm, uid } from "../db";
import { bad, DEL, PATCH, POST, parseForm, saveUpload } from "../http";
import { changed } from "../realtime";
import { intParam, parseTs } from "../domain";
import {
  DOC_EXTENSIONS,
  SCHEDULE_KINDS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  eventDetail,
  insertRow,
  notifyMentions,
} from "./event-service";
import { findScheduleConflicts } from "../conflicts";

/* ------------------------------------------------------------------- tasks */

function eventTaskWouldCycle(taskId: string, dependsOnId: string): boolean {
  const seen = new Set<string>();
  const stack = [dependsOnId];
  while (stack.length) {
    const current = stack.pop()!;
    if (current === taskId) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    const row = q<any>("SELECT depends_on_id FROM event_tasks WHERE id = ?").get(current);
    if (row?.depends_on_id) stack.push(row.depends_on_id);
  }
  return false;
}

POST("/api/events/:id/tasks", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const body = await ctx.body();
  const title = String(body.title || "").trim();
  if (!title) throw bad("Bitte einen Aufgabentitel eingeben.", 400);
  if (body.assignee_id && !q<any>("SELECT id FROM users WHERE id = ? AND active = 1").get(body.assignee_id)) {
    throw bad("Person nicht gefunden.", 404, "INVALID_ASSIGNEE");
  }
  if (body.depends_on_id && !q<any>("SELECT id FROM event_tasks WHERE id = ? AND event_id = ?").get(body.depends_on_id, event.id)) {
    throw bad("Die Abhängigkeit muss zu dieser Veranstaltung gehören.", 400);
  }
  const id = uid();
  insertRow("event_tasks", {
    id,
    event_id: event.id,
    title,
    description: String(body.description || "").trim() || null,
    assignee_id: body.assignee_id || null,
    due_at: body.due_at ? parseTs(body.due_at) : null,
    done: 0,
    status: "open",
    priority: TASK_PRIORITIES.includes(body.priority) ? body.priority : "normal",
    category: String(body.category || "").trim() || null,
    sort: intParam(body.sort, 0, 0, 1000),
    depends_on_id: body.depends_on_id || null,
    created_at: now(),
  });
  if (body.assignee_id && body.assignee_id !== ctx.user.id) {
    notify({
      userId: body.assignee_id,
      kind: "event.task",
      title: `Neue Aufgabe für ${event.title}`,
      body: title,
      link: `/events/${event.id}?tab=tasks`,
      level: "info",
    });
  }
  audit(ctx.user.id, "event.task_created", "event", event.id, { task: title }, ctx.ip);
  changed("events");
  return ctx.json({ ok: true, id, event: eventDetail(event.id) }, 201);
}, { permission: "events.manage" });

PATCH("/api/events/:id/tasks/:taskId", async (ctx) => {
  requirePerm(ctx.user, "events.view");
  const task = q<any>("SELECT * FROM event_tasks WHERE id = ? AND event_id = ?").get(ctx.params.taskId, ctx.params.id);
  if (!task) throw bad("Aufgabe nicht gefunden.", 404);
  const body = await ctx.body();
  const canEdit = can(ctx.user, "events.manage");
  const allowed = ["done", "status"];
  if (!canEdit && Object.keys(body).some((key) => !allowed.includes(key))) {
    throw bad("Sie dürfen nur den Aufgabenstatus ändern.", 403, "FORBIDDEN");
  }
  const status = body.status ? (TASK_STATUSES.includes(body.status) ? body.status : task.status) : body.done === undefined ? task.status : body.done ? "done" : "open";
  if (task.depends_on_id && status === "done") {
    const dependency = q<any>("SELECT status FROM event_tasks WHERE id = ?").get(task.depends_on_id);
    if (dependency && dependency.status !== "done") throw bad("Die abhängige Aufgabe ist noch nicht erledigt.", 409, "DEPENDENCY_OPEN");
  }
  const updates = ["status = ?", "done = ?", "completed_at = ?"];
  const args: any[] = [status, status === "done" ? 1 : 0, status === "done" ? now() : null];
  if (canEdit) {
    for (const [key, value] of Object.entries(body)) {
      if (["title", "description", "assignee_id", "due_at", "priority", "category", "sort", "depends_on_id"].includes(key)) {
        if (key === "title" && !String(value || "").trim()) throw bad("Bitte einen Aufgabentitel eingeben.", 400);
        if (key === "priority" && !TASK_PRIORITIES.includes(String(value))) throw bad("Ungültige Priorität.", 400);
        if (key === "depends_on_id" && value === task.id) throw bad("Eine Aufgabe kann nicht von sich selbst abhängen.", 400);
        if (key === "depends_on_id" && value && !q<any>("SELECT id FROM event_tasks WHERE id = ? AND event_id = ?").get(value, ctx.params.id)) {
          throw bad("Die Abhängigkeit muss zu dieser Veranstaltung gehören.", 400);
        }
        if (key === "depends_on_id" && value && eventTaskWouldCycle(task.id, String(value))) {
          throw bad("Diese Abhängigkeit erzeugt einen Zyklus.", 409, "DEPENDENCY_CYCLE");
        }
        if (key === "assignee_id" && value && !q<any>("SELECT id FROM users WHERE id = ? AND active = 1").get(value)) {
          throw bad("Person nicht gefunden.", 404, "INVALID_ASSIGNEE");
        }
        updates.push(`${key} = ?`);
        args.push(key === "due_at" ? (value ? parseTs(value) : null) : key === "assignee_id" || key === "depends_on_id" ? value || null : key === "sort" ? intParam(value, task.sort, 0, 1000) : value);
      }
    }
  }
  args.push(task.id);
  q(`UPDATE event_tasks SET ${updates.join(", ")} WHERE id = ?`).run(...args);
  if (canEdit && body.assignee_id && body.assignee_id !== task.assignee_id && body.assignee_id !== ctx.user.id) {
    const event = q<any>("SELECT title FROM events WHERE id = ?").get(ctx.params.id);
    notify({
      userId: body.assignee_id,
      kind: "event.task_assigned",
      title: `Aufgabe zugewiesen: ${event?.title || ""}`,
      body: String(body.title || task.title),
      link: `/events/${ctx.params.id}?tab=tasks`,
      level: "info",
    });
  }
  audit(ctx.user.id, "event.task_updated", "event", ctx.params.id, { task: task.title, status }, ctx.ip);
  changed("events");
  return ctx.json({ ok: true, event: eventDetail(ctx.params.id, ctx.user) });
}, { permission: "events.view" });

DEL("/api/events/:id/tasks/:taskId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  q("DELETE FROM comments WHERE entity_type = 'event_task' AND entity_id = ?").run(ctx.params.taskId);
  q("DELETE FROM attachments WHERE entity_type = 'event_task' AND entity_id = ?").run(ctx.params.taskId);
  q("DELETE FROM event_tasks WHERE id = ? AND event_id = ?").run(ctx.params.taskId, ctx.params.id);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });

POST("/api/events/:id/tasks/:taskId/comments", async (ctx) => {
  requirePerm(ctx.user, "events.view");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  const task = q<any>("SELECT * FROM event_tasks WHERE id = ? AND event_id = ?").get(ctx.params.taskId, ctx.params.id);
  if (!event || !task) throw bad("Aufgabe nicht gefunden.", 404);
  const body = await ctx.body();
  const text = String(body.body || "").trim();
  if (!text) throw bad("Der Kommentar darf nicht leer sein.", 400);
  insertRow("comments", { id: uid(), entity_type: "event_task", entity_id: task.id, author_id: ctx.user.id, body: text, internal: 0, created_at: now() });
  notifyMentions(text, event, ctx.user.id);
  if (task.assignee_id && task.assignee_id !== ctx.user.id) {
    notify({ userId: task.assignee_id, kind: "event.task_comment", title: `Kommentar zu ${task.title}`, body: text.slice(0, 240), link: `/events/${event.id}?tab=tasks`, level: "info" });
  }
  changed("events");
  return ctx.json({ ok: true, event: eventDetail(event.id, ctx.user) });
}, { permission: "events.view" });

POST("/api/events/:id/tasks/:taskId/attachments", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const task = q<any>("SELECT * FROM event_tasks WHERE id = ? AND event_id = ?").get(ctx.params.taskId, ctx.params.id);
  if (!task) throw bad("Aufgabe nicht gefunden.", 404);
  const { files } = await parseForm(ctx.req);
  if (!files.length) throw bad("Keine Datei hochgeladen.", 400);
  for (const entry of files) {
    const saved = await saveUpload(entry.file, "events", { allowed: DOC_EXTENSIONS });
    insertRow("attachments", {
      id: uid(),
      entity_type: "event_task",
      entity_id: task.id,
      file: saved.file,
      name: saved.name,
      mime: saved.mime,
      kind: "document",
      size: saved.size,
      uploaded_by: ctx.user.id,
      created_at: now(),
    });
  }
  changed("events");
  return ctx.json({ ok: true, event: eventDetail(ctx.params.id) });
}, { permission: "events.manage" });

/* --------------------------------------------------------- schedule / program */

POST("/api/events/:id/schedule", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const body = await ctx.body();
  const label = String(body.label || "").trim();
  if (!label) throw bad("Bitte eine Bezeichnung für den Ablauf eingeben.", 400);
  const starts = body.starts_at ? parseTs(body.starts_at) : event.starts_at;
  const ends = body.ends_at ? parseTs(body.ends_at) : null;
  if (ends && ends < starts) throw bad("Das Ende muss nach dem Beginn liegen.", 400);
  const id = uid();
  insertRow("event_schedule", {
    id,
    event_id: event.id,
    kind: SCHEDULE_KINDS.includes(body.kind) ? body.kind : "custom",
    label,
    starts_at: starts,
    ends_at: ends,
    notes: String(body.notes || "").trim() || null,
    sort: intParam(body.sort, 0, 0, 1000),
  });
  audit(ctx.user.id, "event.schedule_added", "event", event.id, { label, starts }, ctx.ip);
  changed("events");
  return ctx.json({ ok: true, id, event: eventDetail(event.id) }, 201);
}, { permission: "events.manage" });

PATCH("/api/events/:id/schedule/:entryId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const entry = q<any>("SELECT * FROM event_schedule WHERE id = ? AND event_id = ?").get(ctx.params.entryId, ctx.params.id);
  if (!entry) throw bad("Ablaufeintrag nicht gefunden.", 404);
  const body = await ctx.body();
  const nextStarts = body.starts_at ? parseTs(body.starts_at) : entry.starts_at;
  const nextEnds = body.ends_at === undefined ? entry.ends_at : body.ends_at ? parseTs(body.ends_at) : null;
  if (nextEnds !== null && nextEnds < nextStarts) throw bad("Das Ende muss nach dem Beginn liegen.", 400, "INVALID_WINDOW");
  q("UPDATE event_schedule SET kind=?, label=?, starts_at=?, ends_at=?, notes=?, sort=? WHERE id=?").run(
    SCHEDULE_KINDS.includes(body.kind) ? body.kind : entry.kind,
    body.label === undefined ? entry.label : String(body.label || "").trim() || entry.label,
    nextStarts,
    nextEnds,
    body.notes === undefined ? entry.notes : String(body.notes || "").trim() || null,
    body.sort === undefined ? entry.sort : intParam(body.sort, entry.sort, 0, 1000),
    entry.id
  );
  changed("events");
  return ctx.json({ ok: true, event: eventDetail(ctx.params.id) });
}, { permission: "events.manage" });

DEL("/api/events/:id/schedule/:entryId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  q("DELETE FROM event_schedule WHERE id = ? AND event_id = ?").run(ctx.params.entryId, ctx.params.id);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });

/* --------------------------------------------------------------------- crew */

POST("/api/events/:id/crew", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(ctx.params.id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const body = await ctx.body();
  const user = body.user_id ? q<any>("SELECT * FROM users WHERE id = ? AND active = 1").get(body.user_id) : null;
  const name = String(body.name || user?.display_name || "").trim();
  if (!name) throw bad("Bitte einen Namen für die Crew eingeben.", 400);
  const starts = body.starts_at ? parseTs(body.starts_at) : event.starts_at;
  const ends = body.ends_at ? parseTs(body.ends_at) : event.ends_at;
  if (ends <= starts) throw bad("Das Schichtende muss nach dem Beginn liegen.", 400);
  const conflicts = user
    ? findScheduleConflicts({
        starts_at: starts,
        ends_at: ends,
        crew_user_ids: [user.id],
        exclude_event_id: event.id,
        check_loans: false,
      })
    : [];
  if (conflicts.length && !body.force) {
    throw bad(`Person ist bereits eingeplant: ${conflicts.map((entry: any) => `${entry.title} (${entry.detail})`).join("; ")}`, 409, "CREW_CONFLICT", { conflicts });
  }
  const id = uid();
  insertRow("event_crew", {
    id,
    event_id: event.id,
    user_id: user?.id || null,
    name,
    role: String(body.role || "").trim() || null,
    qualification: String(body.qualification || "").trim() || null,
    phone: String(body.phone || "").trim() || null,
    email: String(body.email || user?.email || "").trim() || null,
    starts_at: starts,
    ends_at: ends,
    notes: String(body.notes || "").trim() || null,
    created_at: now(),
  });
  if (user && user.id !== ctx.user.id) {
    notify({
      userId: user.id,
      kind: "event.crew",
      title: `Schicht für ${event.title}`,
      body: `${new Date(starts).toLocaleString()}–${new Date(ends).toLocaleTimeString()}${body.role ? ` · ${body.role}` : ""}`,
      link: `/events/${event.id}?tab=crew`,
      level: "info",
    });
  }
  changed("events");
  return ctx.json({ ok: true, id, event: eventDetail(event.id), conflicts }, 201);
}, { permission: "events.manage" });

PATCH("/api/events/:id/crew/:crewId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  const crew = q<any>("SELECT * FROM event_crew WHERE id = ? AND event_id = ?").get(ctx.params.crewId, ctx.params.id);
  if (!crew) throw bad("Crew-Eintrag nicht gefunden.", 404);
  const body = await ctx.body();
  const user = body.user_id ? q<any>("SELECT * FROM users WHERE id = ? AND active = 1").get(body.user_id) : null;
  const nextStarts = body.starts_at ? parseTs(body.starts_at) : crew.starts_at;
  const nextEnds = body.ends_at ? parseTs(body.ends_at) : crew.ends_at;
  if (nextEnds <= nextStarts) throw bad("Das Schichtende muss nach dem Beginn liegen.", 400, "INVALID_WINDOW");
  q("UPDATE event_crew SET user_id=?, name=?, role=?, qualification=?, phone=?, email=?, starts_at=?, ends_at=?, notes=? WHERE id=?").run(
    body.user_id === undefined ? crew.user_id : user?.id || null,
    body.name === undefined ? crew.name : String(body.name || user?.display_name || "").trim() || crew.name,
    body.role === undefined ? crew.role : String(body.role || "").trim() || null,
    body.qualification === undefined ? crew.qualification : String(body.qualification || "").trim() || null,
    body.phone === undefined ? crew.phone : String(body.phone || "").trim() || null,
    body.email === undefined ? crew.email : String(body.email || user?.email || "").trim() || null,
    nextStarts,
    nextEnds,
    body.notes === undefined ? crew.notes : String(body.notes || "").trim() || null,
    crew.id
  );
  changed("events");
  return ctx.json({ ok: true, event: eventDetail(ctx.params.id) });
}, { permission: "events.manage" });

DEL("/api/events/:id/crew/:crewId", async (ctx) => {
  requirePerm(ctx.user, "events.manage");
  q("DELETE FROM event_crew WHERE id = ? AND event_id = ?").run(ctx.params.crewId, ctx.params.id);
  changed("events");
  return ctx.json({ ok: true });
}, { permission: "events.manage" });
