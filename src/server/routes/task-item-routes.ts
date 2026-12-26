import { audit, can, notify, now, q, requirePerm, uid } from "../db";
import { bad, DEL, GET, PATCH, POST, parseForm, saveUpload } from "../http";
import { changed } from "../realtime";
import { assertFreshUpdate } from "../concurrency";
import { intParam, parseTs } from "../domain";
import { PRIORITY_VALUES as TASK_PRIORITIES, RECURRENCES, TASK_STATUSES, TASK_STATUS_LABELS } from "../../shared/domain.js";
import {
  TASK_ATTACHMENT_EXTENSIONS,
  addActivity,
  addDependency,
  assertProject,
  assertTask,
  columnFor,
  createRecurringNext,
  createTaskRecord,
  insertRow,
  listTasks,
  notifyMentions,
  notifyProjectLeads,
  parseJsonArray,
  projectStats,
  taskDetail,
} from "./task-service";

/* --------------------------------------------------------------------- tasks */

GET("/api/tasks", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const tasks = listTasks(ctx.user, {
    project: ctx.query.get("project") || undefined,
    board: ctx.query.get("board") || undefined,
    sprint: ctx.query.get("sprint") || undefined,
    assignee: ctx.query.get("assignee") || undefined,
    creator: ctx.query.get("creator") || undefined,
    status: ctx.query.get("status") || undefined,
    priority: ctx.query.get("priority") || undefined,
    due: ctx.query.get("due") || undefined,
    label: ctx.query.get("label") || undefined,
    event: ctx.query.get("event") || undefined,
    q: ctx.query.get("q") || undefined,
    include_done: ctx.query.get("include_done") !== "0",
    limit: ctx.query.get("limit"),
    offset: ctx.query.get("offset"),
  });
  return ctx.json({ tasks, limit: Number(ctx.query.get("limit")) || 1000, offset: Number(ctx.query.get("offset")) || 0 });
}, { permission: "tasks.view" });

POST("/api/tasks", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const body = await ctx.body();
  const rawProject = body.project_id;
  const projectId = rawProject === undefined || rawProject === null || rawProject === "" || rawProject === "none" ? null : String(rawProject);
  if (projectId) assertProject(ctx.user, projectId, "contribute");
  const id = createTaskRecord(ctx.user, projectId, body);
  changed("tasks");
  return ctx.json({ ok: true, id, task: taskDetail(ctx.user, id) }, 201);
}, { permission: "tasks.view" });

GET("/api/tasks/:id", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  return ctx.json({ task: taskDetail(ctx.user, ctx.params.id) });
}, { permission: "tasks.view" });

PATCH("/api/tasks/:id", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project, role } = assertTask(ctx.user, ctx.params.id, "contribute");
  const body = await ctx.body();
  assertFreshUpdate(body, task.updated_at, "Die Aufgabe");
  const updates: string[] = [];
  const args: any[] = [];
  const changedKeys: string[] = [];
  let nextStatus = task.status;
  let nextColumnId = task.column_id;
  let columnChanged = false;
  const standalone = !task.project_id;
  if (standalone && "board_id" in body && body.board_id) throw bad("Aufgaben ohne Projekt haben kein Board.", 400, "BOARD_NOT_ALLOWED");
  if (standalone && "column_id" in body && body.column_id) throw bad("Aufgaben ohne Projekt haben keine Spalte.", 400, "COLUMN_NOT_ALLOWED");
  let nextBoardId = "board_id" in body ? (body.board_id ? String(body.board_id) : null) : task.board_id;
  if (standalone) nextBoardId = null;
  if (!standalone && "board_id" in body) {
    if (body.board_id && !q<any>("SELECT id FROM task_boards WHERE id = ? AND project_id = ?").get(nextBoardId, task.project_id)) {
      throw bad("Board nicht gefunden.", 404, "BOARD_NOT_FOUND");
    }
    if (!nextBoardId) throw bad("Board ist erforderlich.", 400, "BOARD_REQUIRED");
  }
  const boardChanged = nextBoardId !== task.board_id;

  if (standalone) {
    if ("status" in body) {
      if (!TASK_STATUSES.includes(body.status)) throw bad("Ungültiger Status.", 400);
      nextStatus = body.status;
      columnChanged = true;
    }
  } else if ("column_id" in body) {
    if (!body.column_id) throw bad("Spalte ist erforderlich.", 400);
    if (!nextBoardId) throw bad("Board ist erforderlich.", 400, "BOARD_REQUIRED");
    const column = columnFor(nextBoardId, String(body.column_id));
    const count = q<any>("SELECT count(*) AS c FROM tasks WHERE column_id = ? AND id != ? AND archived = 0").get(column.id, task.id)?.c || 0;
    if (column.wip_limit && column.category !== "done" && count >= column.wip_limit && !body.force) {
      throw bad(`WIP-Limit von ${column.name} erreicht (${count}/${column.wip_limit}).`, 409, "WIP_LIMIT");
    }
    nextColumnId = column.id;
    nextStatus = column.category;
    columnChanged = true;
    updates.push("column_id = ?");
    args.push(column.id);
  } else if ("status" in body) {
    if (!TASK_STATUSES.includes(body.status)) throw bad("Ungültiger Status.", 400);
    if (!nextBoardId) throw bad("Board ist erforderlich.", 400, "BOARD_REQUIRED");
    const column = q<any>("SELECT * FROM task_columns WHERE board_id = ? AND category = ? ORDER BY sort LIMIT 1").get(nextBoardId, body.status);
    if (!column) throw bad("Für diesen Status gibt es keine Spalte.", 400);
    const count = q<any>("SELECT count(*) AS c FROM tasks WHERE column_id = ? AND id != ? AND archived = 0").get(column.id, task.id)?.c || 0;
    if (column.wip_limit && column.category !== "done" && count >= column.wip_limit && !body.force) {
      throw bad(`WIP-Limit von ${column.name} erreicht (${count}/${column.wip_limit}).`, 409, "WIP_LIMIT");
    }
    nextColumnId = column.id;
    nextStatus = column.category;
    columnChanged = true;
    updates.push("column_id = ?");
    args.push(column.id);
  } else if (boardChanged) {
    const column =
      q<any>("SELECT * FROM task_columns WHERE board_id = ? AND category = ? ORDER BY sort LIMIT 1").get(nextBoardId, task.status) ||
      q<any>("SELECT * FROM task_columns WHERE board_id = ? ORDER BY sort LIMIT 1").get(nextBoardId);
    if (!column) throw bad("Das neue Board hat keine Spalten.", 400, "BOARD_EMPTY");
    nextColumnId = column.id;
    nextStatus = column.category;
    columnChanged = true;
    updates.push("column_id = ?");
    args.push(column.id);
  }

  if (nextStatus === "done" && task.status !== "done") {
    const openDependencies = q<any>(
      `SELECT t.title FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on_id
       WHERE d.task_id = ? AND t.status != 'done'`
    ).all(task.id);
    if (openDependencies.length) {
      throw bad(`Blockiert durch: ${openDependencies.map((entry: any) => entry.title).join(", ")}`, 409, "DEPENDENCY_OPEN");
    }
  }

  const simpleStrings = ["title", "description", "category", "recurrence"];
  for (const key of simpleStrings) {
    if (!(key in body)) continue;
    if (key === "title") {
      const title = String(body.title || "").trim();
      if (!title) throw bad("Aufgabentitel ist erforderlich.", 400);
      updates.push("title = ?");
      args.push(title);
    } else if (key === "recurrence") {
      const value = RECURRENCES.includes(body.recurrence) ? body.recurrence : "none";
      updates.push("recurrence = ?");
      args.push(value);
    } else {
      updates.push(`${key} = ?`);
      args.push(String(body[key] || "").trim() || null);
    }
    changedKeys.push(key);
  }
  if ("priority" in body) {
    if (!TASK_PRIORITIES.includes(body.priority)) throw bad("Ungültige Priorität.", 400);
    updates.push("priority = ?");
    args.push(body.priority);
    changedKeys.push("priority");
  }
  for (const key of ["assignee_id", "sprint_id", "parent_id", "event_id"]) {
    if (!(key in body)) continue;
    const value = body[key] || null;
    if (key === "assignee_id" && value && !q<any>("SELECT id FROM users WHERE id = ? AND active = 1").get(value)) throw bad("Person nicht gefunden.", 404);
    if (key === "sprint_id" && value && (!task.project_id || !q<any>("SELECT id FROM task_sprints WHERE id = ? AND project_id = ?").get(value, task.project_id))) throw bad("Sprint nicht gefunden.", 404);
    if (key === "event_id" && value && !can(ctx.user, "events.view")) throw bad("Für die Verknüpfung mit Veranstaltungen fehlt die Berechtigung.", 403, "FORBIDDEN");
    if (key === "event_id" && value && !q<any>("SELECT id FROM events WHERE id = ?").get(value)) throw bad("Veranstaltung nicht gefunden.", 404);
    if (key === "parent_id") {
      if (value === task.id) throw bad("Eine Aufgabe kann nicht ihre eigene Unteraufgabe sein.", 400);
      if (value) {
        let parent = q<any>("SELECT id, parent_id, project_id FROM tasks WHERE id = ? AND archived = 0").get(value);
        if (!parent || (parent.project_id || null) !== (task.project_id || null)) throw bad("Übergeordnete Aufgabe nicht gefunden.", 404);
        const seen = new Set<string>();
        while (parent) {
          if (parent.id === task.id) throw bad("Ungültige Hierarchie: Die Aufgabe kann nicht unter einer eigenen Unteraufgabe hängen.", 400, "HIERARCHY_CYCLE");
          if (!parent.parent_id || seen.has(parent.id)) break;
          seen.add(parent.id);
          parent = q<any>("SELECT id, parent_id, project_id FROM tasks WHERE id = ? AND archived = 0").get(parent.parent_id);
        }
      }
    }
    updates.push(`${key} = ?`);
    args.push(value);
    changedKeys.push(key);
  }
  for (const key of ["due_at", "start_at", "recurrence_until"]) {
    if (!(key in body)) continue;
    updates.push(`${key} = ?`);
    args.push(body[key] ? parseTs(body[key]) : null);
    changedKeys.push(key);
  }
  for (const key of ["estimate_minutes", "spent_minutes", "sort", "board_id"]) {
    if (!(key in body)) continue;
    if (key === "board_id") {
      if (!nextBoardId) throw bad("Board ist erforderlich.", 400, "BOARD_REQUIRED");
      updates.push("board_id = ?");
      args.push(nextBoardId);
    } else {
      updates.push(`${key} = ?`);
      args.push(key === "sort" ? intParam(body.sort, task.sort, 0, 100000) : intParam(body[key], 0, 0, 1000000));
    }
    changedKeys.push(key);
  }
  if ("tags" in body) {
    updates.push("tags = ?");
    args.push(JSON.stringify(Array.isArray(body.tags) ? body.tags.slice(0, 30) : []));
    changedKeys.push("tags");
  }
  if (columnChanged) {
    updates.push("status = ?");
    args.push(nextStatus);
    updates.push("completed_at = ?");
    args.push(nextStatus === "done" ? (task.status === "done" ? task.completed_at || now() : now()) : null);
    changedKeys.push("status");
  }
  if ("label_ids" in body) {
    q("DELETE FROM task_label_links WHERE task_id = ?").run(task.id);
    for (const labelId of Array.isArray(body.label_ids) ? body.label_ids : []) {
      if (q<any>("SELECT id FROM task_labels WHERE id = ? AND project_id = ?").get(labelId, task.project_id)) {
        q("INSERT OR IGNORE INTO task_label_links (task_id, label_id) VALUES (?,?)").run(task.id, labelId);
      }
    }
    changedKeys.push("labels");
  }
  if (!updates.length && !("label_ids" in body)) return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });

  if (updates.length) {
    updates.push("updated_at = ?");
    args.push(now(), task.id);
    q(`UPDATE tasks SET ${updates.join(", ")} WHERE id = ?`).run(...args);
  }
  if (columnChanged && nextStatus === "done" && task.status !== "done") {
    if (project) notifyProjectLeads(task.project_id, `Aufgabe erledigt: ${body.title || task.title}`, `Projekt: ${project.name}`, `/tasks/task/${task.id}`, ctx.user.id);
    if ((task.recurrence || "none") !== "none") createRecurringNext({ ...task, ...body, status: "done" }, ctx.user.id);
  }
  if (body.assignee_id !== undefined && body.assignee_id && body.assignee_id !== task.assignee_id && body.assignee_id !== ctx.user.id) {
    notify({
      userId: body.assignee_id,
      kind: "task.assigned",
      title: "Aufgabe zugewiesen",
      body: `${project ? project.key : "Ohne Projekt"} · ${body.title || task.title}`,
      link: `/tasks/task/${task.id}`,
      level: "info",
    });
  }
  if (columnChanged && nextStatus !== task.status && task.assignee_id && task.assignee_id !== ctx.user.id) {
    notify({
      userId: task.assignee_id,
      kind: "task.status",
      title: `Status geändert: ${body.title || task.title}`,
      body: `${TASK_STATUS_LABELS[task.status] || task.status} → ${TASK_STATUS_LABELS[nextStatus] || nextStatus}`,
      link: `/tasks/task/${task.id}`,
      level: "info",
    });
  }
  addActivity(task.project_id, task.id, ctx.user.id, "task.updated", { changed: changedKeys, status: nextStatus });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });
}, { permission: "tasks.view" });

DEL("/api/tasks/:id", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project, role } = assertTask(ctx.user, ctx.params.id, "contribute");
  if (!["admin", "lead"].includes(role) && task.created_by !== ctx.user.id) {
    throw bad("Nur Projektleitung oder Ersteller dürfen diese Aufgabe löschen.", 403, "FORBIDDEN");
  }
  q("UPDATE tasks SET parent_id = NULL WHERE parent_id = ?").run(task.id);
  q("DELETE FROM comments WHERE entity_type = 'task' AND entity_id = ?").run(task.id);
  q("DELETE FROM attachments WHERE entity_type = 'task' AND entity_id = ?").run(task.id);
  q("DELETE FROM task_checklist WHERE task_id = ?").run(task.id);
  q("DELETE FROM task_dependencies WHERE task_id = ? OR depends_on_id = ?").run(task.id, task.id);
  q("DELETE FROM task_label_links WHERE task_id = ?").run(task.id);
  q("DELETE FROM task_time_entries WHERE task_id = ?").run(task.id);
  q("DELETE FROM task_activity WHERE task_id = ?").run(task.id);
  q("DELETE FROM tasks WHERE id = ?").run(task.id);
  addActivity(project?.id ?? null, null, ctx.user.id, "task.deleted", { title: task.title });
  audit(ctx.user.id, "task.deleted", "task", task.id, { title: task.title }, ctx.ip);
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

POST("/api/tasks/:id/duplicate", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task } = assertTask(ctx.user, ctx.params.id, "contribute");
  const body = await ctx.body();
  const id = createTaskRecord(ctx.user, task.project_id || null, {
    title: `${task.title} (Kopie)`,
    description: task.description,
    board_id: task.board_id || null,
    column_id: task.column_id || null,
    sprint_id: body.sprint_id || task.sprint_id || null,
    parent_id: task.parent_id,
    priority: task.priority,
    assignee_id: body.assignee_id || task.assignee_id,
    due_at: body.due_at || task.due_at,
    estimate_minutes: task.estimate_minutes,
    category: task.category,
    tags: parseJsonArray(task.tags),
    event_id: task.event_id,
    label_ids: q<any>("SELECT label_id FROM task_label_links WHERE task_id = ?").all(task.id).map((row: any) => row.label_id),
    checklist: q<any>("SELECT label, done FROM task_checklist WHERE task_id = ? ORDER BY sort").all(task.id),
    depends_on_ids: q<any>("SELECT depends_on_id FROM task_dependencies WHERE task_id = ?").all(task.id).map((row: any) => row.depends_on_id),
  });
  changed("tasks");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "tasks.view" });

/* ------------------------------------------------------- checklist/comments/files */

POST("/api/tasks/:id/checklist", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project } = assertTask(ctx.user, ctx.params.id, "contribute");
  const body = await ctx.body();
  const label = String(body.label || "").trim();
  if (!label) throw bad("Checklistenpunkt ist erforderlich.", 400);
  const sort = q<any>("SELECT coalesce(max(sort), -1) AS s FROM task_checklist WHERE task_id = ?").get(task.id)?.s ?? -1;
  const id = uid();
  insertRow("task_checklist", { id, task_id: task.id, label, done: 0, sort: sort + 1, created_at: now() });
  addActivity(project?.id ?? null, task.id, ctx.user.id, "checklist.added", { label });
  changed("tasks");
  return ctx.json({ ok: true, id, task: taskDetail(ctx.user, task.id) }, 201);
}, { permission: "tasks.view" });

PATCH("/api/tasks/checklist/:itemId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const item = q<any>("SELECT * FROM task_checklist WHERE id = ?").get(ctx.params.itemId);
  if (!item) throw bad("Checklistenpunkt nicht gefunden.", 404);
  const { task, project } = assertTask(ctx.user, item.task_id, "contribute");
  const body = await ctx.body();
  q("UPDATE task_checklist SET label=?, done=?, sort=? WHERE id=?").run(
    body.label === undefined ? item.label : String(body.label || "").trim() || item.label,
    body.done === undefined ? item.done : body.done ? 1 : 0,
    body.sort === undefined ? item.sort : intParam(body.sort, item.sort, 0, 10000),
    item.id
  );
  addActivity(project?.id ?? null, task.id, ctx.user.id, "checklist.updated", { label: item.label, done: body.done ? 1 : 0 });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });
}, { permission: "tasks.view" });

DEL("/api/tasks/checklist/:itemId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const item = q<any>("SELECT * FROM task_checklist WHERE id = ?").get(ctx.params.itemId);
  if (!item) throw bad("Checklistenpunkt nicht gefunden.", 404);
  const { task, project } = assertTask(ctx.user, item.task_id, "contribute");
  q("DELETE FROM task_checklist WHERE id = ?").run(item.id);
  addActivity(project?.id ?? null, task.id, ctx.user.id, "checklist.deleted", { label: item.label });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });
}, { permission: "tasks.view" });

POST("/api/tasks/:id/comments", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project } = assertTask(ctx.user, ctx.params.id, "contribute");
  const body = await ctx.body();
  const text = String(body.body || "").trim();
  if (!text) throw bad("Kommentar darf nicht leer sein.", 400);
  insertRow("comments", {
    id: uid(),
    entity_type: "task",
    entity_id: task.id,
    author_id: ctx.user.id,
    body: text,
    internal: 0,
    created_at: now(),
  });
  notifyMentions(text, task, ctx.user.id);
  if (task.assignee_id && task.assignee_id !== ctx.user.id) {
    notify({
      userId: task.assignee_id,
      kind: "task.comment",
      title: `Kommentar zu ${task.title}`,
      body: text.slice(0, 240),
      link: `/tasks/task/${task.id}`,
      level: "info",
    });
  }
  addActivity(project?.id ?? null, task.id, ctx.user.id, "comment.added", { preview: text.slice(0, 120) });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) }, 201);
}, { permission: "tasks.view" });

DEL("/api/tasks/comments/:commentId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const comment = q<any>("SELECT * FROM comments WHERE id = ? AND entity_type = 'task'").get(ctx.params.commentId);
  if (!comment) throw bad("Kommentar nicht gefunden.", 404);
  const { task, role } = assertTask(ctx.user, comment.entity_id, "view");
  if (comment.author_id !== ctx.user.id && !["admin", "lead"].includes(role)) throw bad("Diesen Kommentar dürfen Sie nicht löschen.", 403);
  q("DELETE FROM comments WHERE id = ?").run(comment.id);
  addActivity(task.project_id, task.id, ctx.user.id, "comment.deleted", {});
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

POST("/api/tasks/:id/attachments", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project } = assertTask(ctx.user, ctx.params.id, "contribute");
  const { files } = await parseForm(ctx.req);
  if (!files.length) throw bad("Keine Datei hochgeladen.", 400);
  for (const entry of files) {
    const saved = await saveUpload(entry.file, "tasks", { allowed: TASK_ATTACHMENT_EXTENSIONS });
    insertRow("attachments", {
      id: uid(),
      entity_type: "task",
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
  addActivity(project?.id ?? null, task.id, ctx.user.id, "attachment.added", { count: files.length });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) }, 201);
}, { permission: "tasks.view" });

DEL("/api/tasks/:id/attachments/:attachmentId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project, role } = assertTask(ctx.user, ctx.params.id, "contribute");
  const attachment = q<any>("SELECT * FROM attachments WHERE id = ? AND entity_type = 'task' AND entity_id = ?").get(ctx.params.attachmentId, task.id);
  if (!attachment) throw bad("Anhang nicht gefunden.", 404);
  if (attachment.uploaded_by !== ctx.user.id && !["admin", "lead"].includes(role)) throw bad("Diesen Anhang dürfen Sie nicht löschen.", 403);
  q("DELETE FROM attachments WHERE id = ?").run(attachment.id);
  addActivity(project?.id ?? null, task.id, ctx.user.id, "attachment.deleted", { name: attachment.name });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });
}, { permission: "tasks.view" });

/* --------------------------------------------------------------- dependencies */

POST("/api/tasks/:id/dependencies", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project } = assertTask(ctx.user, ctx.params.id, "contribute");
  const body = await ctx.body();
  const dependsOnId = String(body.depends_on_id || "");
  if (!dependsOnId) throw bad("Bitte eine Aufgabe auswählen.", 400);
  addDependency(task.id, dependsOnId, task.project_id);
  addActivity(project?.id ?? null, task.id, ctx.user.id, "dependency.added", { depends_on_id: dependsOnId });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) }, 201);
}, { permission: "tasks.view" });

DEL("/api/tasks/:id/dependencies/:dependsOnId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project } = assertTask(ctx.user, ctx.params.id, "contribute");
  q("DELETE FROM task_dependencies WHERE task_id = ? AND depends_on_id = ?").run(task.id, ctx.params.dependsOnId);
  addActivity(project?.id ?? null, task.id, ctx.user.id, "dependency.removed", { depends_on_id: ctx.params.dependsOnId });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });
}, { permission: "tasks.view" });

/* --------------------------------------------------------------------- time */

POST("/api/tasks/:id/time/start", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project } = assertTask(ctx.user, ctx.params.id, "contribute");
  const running = q<any>("SELECT * FROM task_time_entries WHERE task_id = ? AND user_id = ? AND ended_at IS NULL").get(task.id, ctx.user.id);
  if (running) return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });
  const other = q<any>("SELECT * FROM task_time_entries WHERE user_id = ? AND ended_at IS NULL").get(ctx.user.id);
  if (other) {
    const minutes = Math.max(1, Math.round((now() - other.started_at) / 60000));
    q("UPDATE task_time_entries SET ended_at=?, minutes=? WHERE id=?").run(now(), minutes, other.id);
    q("UPDATE tasks SET spent_minutes = coalesce(spent_minutes,0) + ?, updated_at=? WHERE id=?").run(minutes, now(), other.task_id);
  }
  insertRow("task_time_entries", {
    id: uid(),
    task_id: task.id,
    user_id: ctx.user.id,
    started_at: now(),
    ended_at: null,
    minutes: null,
    note: null,
    created_at: now(),
  });
  addActivity(project?.id ?? null, task.id, ctx.user.id, "timer.started", {});
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });
}, { permission: "tasks.view" });

POST("/api/tasks/:id/time/stop", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project } = assertTask(ctx.user, ctx.params.id, "contribute");
  const running = q<any>("SELECT * FROM task_time_entries WHERE task_id = ? AND user_id = ? AND ended_at IS NULL").get(task.id, ctx.user.id);
  if (!running) return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });
  const minutes = Math.max(1, Math.round((now() - running.started_at) / 60000));
  q("UPDATE task_time_entries SET ended_at=?, minutes=? WHERE id=?").run(now(), minutes, running.id);
  q("UPDATE tasks SET spent_minutes = coalesce(spent_minutes,0) + ?, updated_at=? WHERE id=?").run(minutes, now(), task.id);
  addActivity(project?.id ?? null, task.id, ctx.user.id, "timer.stopped", { minutes });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) });
}, { permission: "tasks.view" });

POST("/api/tasks/:id/time", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { task, project } = assertTask(ctx.user, ctx.params.id, "contribute");
  const body = await ctx.body();
  const minutes = intParam(body.minutes, 0, 1, 100000);
  const id = uid();
  insertRow("task_time_entries", {
    id,
    task_id: task.id,
    user_id: ctx.user.id,
    started_at: body.started_at ? parseTs(body.started_at) : now() - minutes * 60000,
    ended_at: body.started_at ? now() : now(),
    minutes,
    note: String(body.note || "").trim() || null,
    created_at: now(),
  });
  q("UPDATE tasks SET spent_minutes = coalesce(spent_minutes,0) + ?, updated_at=? WHERE id=?").run(minutes, now(), task.id);
  addActivity(project?.id ?? null, task.id, ctx.user.id, "time.logged", { minutes });
  changed("tasks");
  return ctx.json({ ok: true, task: taskDetail(ctx.user, task.id) }, 201);
}, { permission: "tasks.view" });

/* ----------------------------------------------------------------- templates */

POST("/api/tasks/projects/:id/templates", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  const body = await ctx.body();
  const name = String(body.name || "").trim();
  if (!name) throw bad("Vorlagename ist erforderlich.", 400);
  const ids = Array.isArray(body.task_ids) ? body.task_ids : [];
  const rows = ids.length
    ? listTasks(ctx.user, { project: project.id, limit: 500 }).filter((task: any) => ids.includes(task.id))
    : listTasks(ctx.user, { project: project.id, limit: 500 });
  const snapshot = rows.map((task: any) => ({
    title: task.title,
    description: task.description,
    priority: task.priority,
    estimate_minutes: task.estimate_minutes,
    category: task.category,
    tags: task.tags,
    labels: task.labels.map((label: any) => label.name),
    checklist: q<any>("SELECT label FROM task_checklist WHERE task_id = ? ORDER BY sort").all(task.id).map((item: any) => item.label),
  }));
  const id = uid();
  insertRow("task_templates", {
    id,
    project_id: project.id,
    name,
    description: String(body.description || "").trim() || null,
    tasks: JSON.stringify(snapshot),
    created_at: now(),
  });
  addActivity(project.id, null, ctx.user.id, "template.created", { name, tasks: snapshot.length });
  changed("tasks");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "tasks.view" });

POST("/api/tasks/templates/:templateId/apply", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const template = q<any>("SELECT * FROM task_templates WHERE id = ?").get(ctx.params.templateId);
  if (!template) throw bad("Vorlage nicht gefunden.", 404);
  assertProject(ctx.user, template.project_id, "view");
  const body = await ctx.body();
  const projectId = String(body.project_id || template.project_id || "");
  const { project } = assertProject(ctx.user, projectId, "contribute");
  const created: string[] = [];
  for (const item of parseJsonArray(template.tasks)) {
    const labelIds = q<any>("SELECT id, name FROM task_labels WHERE project_id = ?").all(project.id)
      .filter((label: any) => (item.labels || []).includes(label.name))
      .map((label: any) => label.id);
    created.push(
      createTaskRecord(ctx.user, project.id, {
        title: item.title,
        description: item.description,
        priority: item.priority,
        estimate_minutes: item.estimate_minutes,
        category: item.category,
        tags: item.tags,
        checklist: (item.checklist || []).map((label: string) => ({ label })),
        label_ids: labelIds,
        source: "template",
        source_id: template.id,
        sprint_id: body.sprint_id || null,
        due_at: body.due_at || null,
      })
    );
  }
  addActivity(project.id, null, ctx.user.id, "template.applied", { name: template.name, count: created.length });
  changed("tasks");
  return ctx.json({ ok: true, ids: created, count: created.length }, 201);
}, { permission: "tasks.view" });

DEL("/api/tasks/templates/:templateId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const template = q<any>("SELECT * FROM task_templates WHERE id = ?").get(ctx.params.templateId);
  if (!template) throw bad("Vorlage nicht gefunden.", 404);
  assertProject(ctx.user, template.project_id, "manage");
  q("DELETE FROM task_templates WHERE id = ?").run(template.id);
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

/* ------------------------------------------------------------ event bridge */

POST("/api/tasks/projects/:id/import-event", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  requirePerm(ctx.user, "events.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  const body = await ctx.body();
  const event = q<any>("SELECT * FROM events WHERE id = ?").get(body.event_id);
  if (!event) throw bad("Veranstaltung nicht gefunden.", 404);
  const eventTasks = q<any>("SELECT * FROM event_tasks WHERE event_id = ? ORDER BY sort, created_at").all(event.id);
  let created = 0;
  for (const eventTask of eventTasks) {
    const exists = q<any>("SELECT id FROM tasks WHERE project_id = ? AND source = 'event' AND source_id = ?").get(project.id, eventTask.id);
    if (exists) continue;
    const id = createTaskRecord(ctx.user, project.id, {
      title: eventTask.title,
      description: eventTask.description,
      priority: TASK_PRIORITIES.includes(eventTask.priority) ? eventTask.priority : "normal",
      assignee_id: eventTask.assignee_id,
      due_at: eventTask.due_at,
      status: eventTask.status === "done" ? "done" : "backlog",
      category: eventTask.category,
      event_id: event.id,
      source: "event",
      source_id: eventTask.id,
    });
    if (eventTask.status === "done") {
      q("UPDATE tasks SET completed_at = ? WHERE id = ?").run(eventTask.completed_at || now(), id);
    }
    created += 1;
  }
  addActivity(project.id, null, ctx.user.id, "event.imported", { event: event.title, count: created });
  changed("tasks");
  return ctx.json({ ok: true, count: created, event: { id: event.id, title: event.title } });
}, { permission: "tasks.view" });

/* --------------------------------------------------------------------- stats */

GET("/api/tasks/projects/:id/stats", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const access = assertProject(ctx.user, ctx.params.id, "view");
  const tasks = listTasks(ctx.user, { project: access.project.id, limit: 2000 });
  return ctx.json({ stats: projectStats(access.project.id, tasks) });
}, { permission: "tasks.view" });
