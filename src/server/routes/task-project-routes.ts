import { audit, notify, now, q, requirePerm, uid } from "../db";
import { bad, DEL, GET, PATCH, POST } from "../http";
import { changed } from "../realtime";
import { assertFreshUpdate } from "../concurrency";
import { intParam, parseTs } from "../domain";
import { PROJECT_ROLE_LABELS, PROJECT_ROLES, TASK_STATUSES } from "../../shared/domain.js";
import {
  accessibleProjects,
  addActivity,
  assertProject,
  createDefaultColumns,
  createProject,
  hydrateTasks,
  insertRow,
  listTasks,
  notifyProjectLeads,
  projectDetail,
  projectRow,
  projectSummary,
} from "./task-service";

/* ------------------------------------------------------------------ projects */

GET("/api/tasks/dashboard", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const projects = accessibleProjects(ctx.user).map((project: any) => projectSummary(project, ctx.user.id));
  const ids = projects.map((project: any) => project.id);
  const allTasks = listTasks(ctx.user, { limit: 2000 });
  const mine = allTasks.filter((task) => task.assignee_id === ctx.user.id);
  const myOpen = mine.filter((task) => task.status !== "done");
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const dueToday = myOpen.filter((task) => task.due_at && task.due_at >= todayStart.getTime() && task.due_at < todayStart.getTime() + 86400000);
  const overdue = myOpen.filter((task) => task.overdue);
  const doneWeek = mine.filter((task) => task.status === "done" && task.completed_at && task.completed_at > now() - 7 * 86400000);
  const activeSprints = q<any>(
    `SELECT s.*, p.name AS project_name, p.color AS project_color,
            (SELECT count(*) FROM tasks t WHERE t.sprint_id = s.id AND t.archived = 0) AS task_count,
            (SELECT count(*) FROM tasks t WHERE t.sprint_id = s.id AND t.status = 'done' AND t.archived = 0) AS done_count
     FROM task_sprints s JOIN task_projects p ON p.id = s.project_id
     WHERE s.status = 'active' AND s.project_id IN (${ids.length ? ids.map(() => "?").join(",") : "''"})`
  ).all(...ids);
  const openBugs = allTasks.filter(
    (task) => task.status !== "done" && task.labels.some((label: any) => ["bug", "fehler"].includes(label.name.toLowerCase()))
  ).length;
  const workloadMap = new Map<string, any>();
  for (const task of allTasks.filter((entry) => entry.status !== "done" && entry.assignee_id)) {
    if (!workloadMap.has(task.assignee_id)) {
      workloadMap.set(task.assignee_id, { user_id: task.assignee_id, name: task.assignee_name, color: task.assignee_color, avatar_file: task.assignee_avatar_file || null, open: 0, overdue: 0 });
    }
    const row = workloadMap.get(task.assignee_id);
    row.open += 1;
    if (task.overdue) row.overdue += 1;
  }
  const standaloneTasks = allTasks.filter((task) => !task.project_id && task.status !== "done");
  const people = q<any>("SELECT id, display_name, username, role, avatar_color, avatar_file FROM users WHERE active = 1 ORDER BY display_name").all();
  return ctx.json({
    projects,
    people,
    my_tasks: hydrateTasks(myOpen.slice(0, 60)),
    standalone_tasks: hydrateTasks(standaloneTasks.slice(0, 100)),
    due_today: hydrateTasks(dueToday.slice(0, 30)),
    overdue: hydrateTasks(overdue.slice(0, 30)),
    recent_done: hydrateTasks(doneWeek.slice(0, 15)),
    active_sprints: activeSprints,
    workload: [...workloadMap.values()].sort((a, b) => b.open - a.open).slice(0, 12),
    stats: {
      my_open: myOpen.length,
      my_overdue: overdue.length,
      my_due_today: dueToday.length,
      my_done_week: doneWeek.length,
      open_bugs: openBugs,
      projects: projects.length,
      standalone: standaloneTasks.length,
    },
  });
}, { permission: "tasks.view" });

GET("/api/tasks/projects", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  return ctx.json({
    projects: accessibleProjects(ctx.user).map((project: any) => projectSummary(project, ctx.user.id)),
    people: q<any>("SELECT id, display_name, username, role, avatar_color, avatar_file FROM users WHERE active = 1 ORDER BY display_name").all(),
  });
}, { permission: "tasks.view" });

POST("/api/tasks/projects", async (ctx) => {
  requirePerm(ctx.user, "tasks.manage");
  const body = await ctx.body();
  const id = createProject(ctx.user, body);
  return ctx.json({ ok: true, id, project: projectSummary(projectRow(id), ctx.user.id) }, 201);
}, { permission: "tasks.manage" });

GET("/api/tasks/projects/:id", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const data = projectDetail(ctx.user, ctx.params.id);
  return ctx.json(data);
}, { permission: "tasks.view" });

PATCH("/api/tasks/projects/:id", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  const body = await ctx.body();
  assertFreshUpdate(body, project.updated_at, "Das Projekt");
  const updates: string[] = [];
  const args: any[] = [];
  if ("name" in body) {
    const name = String(body.name || "").trim();
    if (name.length < 2) throw bad("Projektname ist erforderlich.", 400);
    updates.push("name = ?");
    args.push(name);
  }
  if ("description" in body) {
    updates.push("description = ?");
    args.push(String(body.description || "").trim() || null);
  }
  if ("color" in body) {
    const color = /^#[0-9a-f]{6}$/i.test(String(body.color || "")) ? String(body.color) : project.color;
    updates.push("color = ?");
    args.push(color);
  }
  if ("visibility" in body) {
    updates.push("visibility = ?");
    args.push(body.visibility === "public" ? "public" : "members");
  }
  if ("status" in body) {
    updates.push("status = ?");
    args.push(body.status === "archived" ? "archived" : "active");
  }
  if (!updates.length) return ctx.json({ ok: true });
  updates.push("updated_at = ?");
  args.push(now(), project.id);
  q(`UPDATE task_projects SET ${updates.join(", ")} WHERE id = ?`).run(...args);
  addActivity(project.id, null, ctx.user.id, "project.updated", body);
  changed("tasks");
  return ctx.json({ ok: true, project: projectSummary(projectRow(project.id), ctx.user.id) });
}, { permission: "tasks.view" });

DEL("/api/tasks/projects/:id", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  const taskIds = q<any>("SELECT id FROM tasks WHERE project_id = ?").all(project.id).map((task: any) => task.id);
  for (const taskId of taskIds) {
    q("DELETE FROM comments WHERE entity_type = 'task' AND entity_id = ?").run(taskId);
    q("DELETE FROM attachments WHERE entity_type = 'task' AND entity_id = ?").run(taskId);
    q("DELETE FROM task_checklist WHERE task_id = ?").run(taskId);
    q("DELETE FROM task_dependencies WHERE task_id = ? OR depends_on_id = ?").run(taskId, taskId);
    q("DELETE FROM task_label_links WHERE task_id = ?").run(taskId);
    q("DELETE FROM task_time_entries WHERE task_id = ?").run(taskId);
    q("DELETE FROM task_activity WHERE task_id = ?").run(taskId);
  }
  for (const table of ["tasks", "task_boards", "task_sprints", "task_labels", "task_members", "task_templates", "task_activity"]) {
    q(`DELETE FROM ${table} WHERE project_id = ?`).run(project.id);
  }
  q("DELETE FROM task_columns WHERE board_id NOT IN (SELECT id FROM task_boards)").run();
  q("DELETE FROM task_projects WHERE id = ?").run(project.id);
  audit(ctx.user.id, "task.project_deleted", "task_project", project.id, { name: project.name }, ctx.ip);
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

/* ------------------------------------------------------------- boards/columns */

POST("/api/tasks/projects/:id/boards", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  const body = await ctx.body();
  const name = String(body.name || "").trim();
  if (!name) throw bad("Board-Name ist erforderlich.", 400);
  const id = uid();
  insertRow("task_boards", { id, project_id: project.id, name, is_default: 0, created_at: now() });
  createDefaultColumns(id);
  addActivity(project.id, null, ctx.user.id, "board.created", { name });
  changed("tasks");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "tasks.view" });

POST("/api/tasks/boards/:boardId/columns", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const board = q<any>("SELECT * FROM task_boards WHERE id = ?").get(ctx.params.boardId);
  if (!board) throw bad("Board nicht gefunden.", 404);
  const { project } = assertProject(ctx.user, board.project_id, "manage");
  const body = await ctx.body();
  const name = String(body.name || "").trim();
  if (!name) throw bad("Spaltenname ist erforderlich.", 400);
  const category = TASK_STATUSES.includes(body.category) ? body.category : "backlog";
  const sort = q<any>("SELECT coalesce(max(sort), 0) AS s FROM task_columns WHERE board_id = ?").get(board.id)?.s || 0;
  const id = uid();
  insertRow("task_columns", {
    id,
    board_id: board.id,
    name,
    category,
    color: /^#[0-9a-f]{6}$/i.test(String(body.color || "")) ? String(body.color) : "#1f5c43",
    wip_limit: body.wip_limit ? intParam(body.wip_limit, 0, 1, 100) : null,
    sort: sort + 10,
    created_at: now(),
  });
  addActivity(project.id, null, ctx.user.id, "column.created", { board: board.name, name });
  changed("tasks");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "tasks.view" });

PATCH("/api/tasks/columns/:columnId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const column = q<any>("SELECT * FROM task_columns WHERE id = ?").get(ctx.params.columnId);
  if (!column) throw bad("Spalte nicht gefunden.", 404);
  const board = q<any>("SELECT * FROM task_boards WHERE id = ?").get(column.board_id);
  if (!board) throw bad("Board nicht gefunden.", 404, "BOARD_NOT_FOUND");
  const { project } = assertProject(ctx.user, board.project_id, "manage");
  const body = await ctx.body();
  const name = body.name === undefined ? column.name : String(body.name || "").trim() || column.name;
  const category = body.category && TASK_STATUSES.includes(body.category) ? body.category : column.category;
  const wip = body.wip_limit === undefined ? column.wip_limit : body.wip_limit ? intParam(body.wip_limit, 1, 1, 100) : null;
  q("UPDATE task_columns SET name=?, category=?, color=?, wip_limit=?, sort=? WHERE id=?").run(
    name,
    category,
    body.color && /^#[0-9a-f]{6}$/i.test(String(body.color)) ? body.color : column.color,
    wip,
    body.sort === undefined ? column.sort : intParam(body.sort, column.sort, 0, 100000),
    column.id
  );
  if (category !== column.category) {
    q("UPDATE tasks SET status = ?, updated_at = ? WHERE column_id = ?").run(category, now(), column.id);
  }
  addActivity(project.id, null, ctx.user.id, "column.updated", { name, category });
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

DEL("/api/tasks/columns/:columnId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const column = q<any>("SELECT * FROM task_columns WHERE id = ?").get(ctx.params.columnId);
  if (!column) throw bad("Spalte nicht gefunden.", 404);
  const board = q<any>("SELECT * FROM task_boards WHERE id = ?").get(column.board_id);
  if (!board) throw bad("Board nicht gefunden.", 404, "BOARD_NOT_FOUND");
  const { project } = assertProject(ctx.user, board.project_id, "manage");
  const count = q<any>("SELECT count(*) AS c FROM tasks WHERE column_id = ? AND archived = 0").get(column.id)?.c || 0;
  if (count) throw bad("Spalte enthält noch Aufgaben. Bitte zuerst verschieben.", 409, "COLUMN_NOT_EMPTY");
  const total = q<any>("SELECT count(*) AS c FROM task_columns WHERE board_id = ?").get(column.board_id)?.c || 0;
  if (total <= 1) throw bad("Das Board braucht mindestens eine Spalte.", 400);
  q("DELETE FROM task_columns WHERE id = ?").run(column.id);
  addActivity(project.id, null, ctx.user.id, "column.deleted", { name: column.name });
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

/* ------------------------------------------------------------------- sprints */

POST("/api/tasks/projects/:id/sprints", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  const body = await ctx.body();
  const name = String(body.name || "").trim();
  if (!name) throw bad("Sprintname ist erforderlich.", 400);
  const id = uid();
  insertRow("task_sprints", {
    id,
    project_id: project.id,
    name,
    goal: String(body.goal || "").trim() || null,
    starts_at: body.starts_at ? parseTs(body.starts_at) : null,
    ends_at: body.ends_at ? parseTs(body.ends_at) : null,
    status: "planned",
    created_at: now(),
    updated_at: now(),
  });
  addActivity(project.id, null, ctx.user.id, "sprint.created", { name });
  changed("tasks");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "tasks.view" });

PATCH("/api/tasks/sprints/:sprintId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const sprint = q<any>("SELECT * FROM task_sprints WHERE id = ?").get(ctx.params.sprintId);
  if (!sprint) throw bad("Sprint nicht gefunden.", 404);
  const { project } = assertProject(ctx.user, sprint.project_id, "manage");
  const body = await ctx.body();
  const status = ["planned", "active", "completed"].includes(body.status) ? body.status : sprint.status;
  if (status === "active" && sprint.status !== "active") {
    const active = q<any>("SELECT id FROM task_sprints WHERE project_id = ? AND status = 'active' AND id != ?").get(project.id, sprint.id);
    if (active && !body.force) throw bad("Es läuft bereits ein Sprint. Bitte zuerst abschließen.", 409, "SPRINT_ACTIVE");
    if (active) q("UPDATE task_sprints SET status='completed', updated_at=? WHERE id=?").run(now(), active.id);
  }
  q("UPDATE task_sprints SET name=?, goal=?, starts_at=?, ends_at=?, status=?, updated_at=? WHERE id=?").run(
    body.name === undefined ? sprint.name : String(body.name || "").trim() || sprint.name,
    body.goal === undefined ? sprint.goal : String(body.goal || "").trim() || null,
    body.starts_at === undefined ? sprint.starts_at : body.starts_at ? parseTs(body.starts_at) : null,
    body.ends_at === undefined ? sprint.ends_at : body.ends_at ? parseTs(body.ends_at) : null,
    status,
    now(),
    sprint.id
  );
  addActivity(project.id, null, ctx.user.id, "sprint.updated", { name: sprint.name, status });
  if (status === "active") {
    notifyProjectLeads(project.id, `Sprint gestartet: ${sprint.name}`, "Der Sprint ist jetzt aktiv.", `/tasks?project=${project.id}&view=sprints`, ctx.user.id);
  }
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

DEL("/api/tasks/sprints/:sprintId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const sprint = q<any>("SELECT * FROM task_sprints WHERE id = ?").get(ctx.params.sprintId);
  if (!sprint) throw bad("Sprint nicht gefunden.", 404);
  const { project } = assertProject(ctx.user, sprint.project_id, "manage");
  q("UPDATE tasks SET sprint_id = NULL, updated_at = ? WHERE sprint_id = ?").run(now(), sprint.id);
  q("DELETE FROM task_sprints WHERE id = ?").run(sprint.id);
  addActivity(project.id, null, ctx.user.id, "sprint.deleted", { name: sprint.name });
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

/* -------------------------------------------------------------------- labels */

POST("/api/tasks/projects/:id/labels", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  const body = await ctx.body();
  const name = String(body.name || "").trim();
  if (!name) throw bad("Label-Name ist erforderlich.", 400);
  const id = uid();
  try {
    insertRow("task_labels", {
      id,
      project_id: project.id,
      name,
      color: /^#[0-9a-f]{6}$/i.test(String(body.color || "")) ? String(body.color) : "#1f5c43",
      created_at: now(),
    });
  } catch {
    throw bad("Dieses Label gibt es bereits.", 409, "LABEL_EXISTS");
  }
  changed("tasks");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "tasks.view" });

DEL("/api/tasks/labels/:labelId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const label = q<any>("SELECT * FROM task_labels WHERE id = ?").get(ctx.params.labelId);
  if (!label) throw bad("Label nicht gefunden.", 404);
  assertProject(ctx.user, label.project_id, "manage");
  q("DELETE FROM task_label_links WHERE label_id = ?").run(label.id);
  q("DELETE FROM task_labels WHERE id = ?").run(label.id);
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

/* ------------------------------------------------------------------- members */

POST("/api/tasks/projects/:id/members", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  const body = await ctx.body();
  const userId = String(body.user_id || "");
  const user = q<any>("SELECT id, display_name FROM users WHERE id = ? AND active = 1").get(userId);
  if (!user) throw bad("Person nicht gefunden.", 404);
  const role = PROJECT_ROLES.includes(body.role) ? body.role : "member";
  q("INSERT INTO task_members (project_id, user_id, role, created_at) VALUES (?,?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role").run(
    project.id,
    user.id,
    role,
    now()
  );
  addActivity(project.id, null, ctx.user.id, "member.added", { user: user.display_name, role });
  notify({
    userId: user.id,
    kind: "task.project_member",
    title: `Zum Projekt hinzugefügt: ${project.name}`,
    body: `Rolle: ${PROJECT_ROLE_LABELS[role] || role}`,
    link: `/tasks?project=${project.id}`,
    level: "info",
  });
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

PATCH("/api/tasks/projects/:id/members/:userId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  const body = await ctx.body();
  const role = PROJECT_ROLES.includes(body.role) ? body.role : "member";
  q("UPDATE task_members SET role = ? WHERE project_id = ? AND user_id = ?").run(role, project.id, ctx.params.userId);
  addActivity(project.id, null, ctx.user.id, "member.updated", { user: ctx.params.userId, role });
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });

DEL("/api/tasks/projects/:id/members/:userId", async (ctx) => {
  requirePerm(ctx.user, "tasks.view");
  const { project } = assertProject(ctx.user, ctx.params.id, "manage");
  if (ctx.params.userId === project.owner_id) throw bad("Die Projektleitung kann nicht entfernt werden.", 409, "OWNER_PROTECTED");
  q("DELETE FROM task_members WHERE project_id = ? AND user_id = ?").run(project.id, ctx.params.userId);
  addActivity(project.id, null, ctx.user.id, "member.removed", { user: ctx.params.userId });
  changed("tasks");
  return ctx.json({ ok: true });
}, { permission: "tasks.view" });
