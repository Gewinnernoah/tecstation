import { audit, can, notify, now, q, tx, uid } from "../db";
import { bad } from "../http";
import { changed } from "../realtime";
import { intParam, parseTs } from "../domain";
import { PRIORITY_VALUES, RECURRENCES, TASK_STATUS_LABELS, TASK_STATUSES } from "../../shared/domain.js";

const TASK_PRIORITIES = PRIORITY_VALUES;
export const TASK_ATTACHMENT_EXTENSIONS = ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "md", "zip", "7z", "jpg", "jpeg", "png", "webp", "gif", "svg"];
const DEFAULT_COLUMNS = [
  [TASK_STATUS_LABELS.backlog, "backlog", "#7c857f", null],
  [TASK_STATUS_LABELS.planned, "planned", "#35678a", null],
  [TASK_STATUS_LABELS.in_progress, "in_progress", "#8a5a18", 5],
  [TASK_STATUS_LABELS.review, "review", "#6b4a9a", 3],
  [TASK_STATUS_LABELS.test, "test", "#1f5c43", 3],
  [TASK_STATUS_LABELS.done, "done", "#2a7456", null],
] as const;
const DEFAULT_LABELS = [
  ["Backend", "#35678a"],
  ["Frontend", "#6b4a9a"],
  ["Bug", "#97392d"],
  ["Feature", "#1f5c43"],
  ["Dokumentation", "#5d6660"],
  ["Schule", "#8a5a18"],
  ["Technik", "#b5652d"],
  ["Veranstaltung", "#a64b3c"],
] as const;

export function insertRow(table: string, data: Record<string, any>) {
  const keys = Object.keys(data);
  q(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...keys.map((key) => data[key]));
}

export function projectRow(id: string) {
  return q<any>(
    `SELECT p.*, u.display_name AS owner_name FROM task_projects p LEFT JOIN users u ON u.id = p.owner_id WHERE p.id = ?`
  ).get(id);
}

export function projectRole(user: any, project: any): string | null {
  if (!user || !project) return null;
  if (can(user, "tasks.manage")) return "admin";
  if (project.owner_id === user.id) return "lead";
  const member = q<any>("SELECT role FROM task_members WHERE project_id = ? AND user_id = ?").get(project.id, user.id);
  if (member) return member.role || "member";
  return project.visibility === "public" ? "guest" : null;
}

export function assertProject(user: any, projectId: string, need: "view" | "contribute" | "manage" = "view") {
  const project = projectRow(projectId);
  if (!project) throw bad("Projekt nicht gefunden.", 404, "PROJECT_NOT_FOUND");
  const role = projectRole(user, project);
  if (!role) throw bad("Sie haben keinen Zugriff auf dieses Projekt.", 403, "FORBIDDEN");
  if (need !== "view" && ["guest", "viewer"].includes(role)) {
    throw bad("Dieses Projekt ist für Sie schreibgeschützt.", 403, "READ_ONLY");
  }
  if (need === "manage" && !["admin", "lead"].includes(role)) {
    throw bad("Nur Projektleitung oder Administratoren dürfen das Projekt verwalten.", 403, "FORBIDDEN");
  }
  return { project, role };
}

export function standaloneRole(user: any, task: any): string {
  if (!user || !task) return "viewer";
  if (can(user, "tasks.manage")) return "admin";
  if (task.created_by === user.id) return "lead";
  if (task.assignee_id === user.id) return "member";
  return "viewer";
}

export function assertTask(user: any, taskId: string, need: "view" | "contribute" | "manage" = "view") {
  const task = q<any>("SELECT * FROM tasks WHERE id = ? AND archived = 0").get(taskId);
  if (!task) throw bad("Aufgabe nicht gefunden.", 404, "TASK_NOT_FOUND");
  if (task.project_id) {
    const access = assertProject(user, task.project_id, need);
    return { task, ...access };
  }
  const role = standaloneRole(user, task);
  if (need !== "view" && ["guest", "viewer"].includes(role)) {
    throw bad("Sie dürfen diese Aufgabe nur lesen.", 403, "READ_ONLY");
  }
  if (need === "manage" && !["admin", "lead"].includes(role)) {
    throw bad("Nur Ersteller oder Administratoren dürfen diese Aufgabe verwalten.", 403, "FORBIDDEN");
  }
  return { task, project: null as any, role };
}

export function accessibleProjects(user: any) {
  if (can(user, "tasks.manage")) {
    return q<any>(
      `SELECT p.*, u.display_name AS owner_name, 'admin' AS access_role
       FROM task_projects p LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.status != 'archived' ORDER BY p.updated_at DESC`
    ).all();
  }
  return q<any>(
    `SELECT p.*, u.display_name AS owner_name, COALESCE(m.role, CASE WHEN p.visibility = 'public' THEN 'guest' ELSE NULL END) AS access_role
     FROM task_projects p
     LEFT JOIN users u ON u.id = p.owner_id
     LEFT JOIN task_members m ON m.project_id = p.id AND m.user_id = ?
     WHERE p.status != 'archived' AND (m.user_id IS NOT NULL OR p.visibility = 'public')
     ORDER BY p.updated_at DESC`
  ).all(user.id);
}

export function projectSummary(project: any, userId: string) {
  const counts = q<any>(
    `SELECT count(*) AS total,
            sum(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
            sum(CASE WHEN status != 'done' THEN 1 ELSE 0 END) AS open,
            sum(CASE WHEN status != 'done' AND due_at IS NOT NULL AND due_at < ? THEN 1 ELSE 0 END) AS overdue,
            sum(CASE WHEN assignee_id = ? AND status != 'done' THEN 1 ELSE 0 END) AS mine
     FROM tasks WHERE project_id = ? AND archived = 0`
  ).get(now(), userId, project.id);
  const done = Number(counts?.done || 0);
  const total = Number(counts?.total || 0);
  return {
    ...project,
    total: total,
    done: done,
    open: Number(counts?.open || 0),
    overdue: Number(counts?.overdue || 0),
    mine: Number(counts?.mine || 0),
    progress: total ? Math.round((done / total) * 100) : 0,
  };
}

export function labelsForTasks(taskIds: string[]) {
  const map = new Map<string, any[]>();
  if (!taskIds.length) return map;
  const rows = q<any>(
    `SELECT tl.task_id, l.id, l.name, l.color FROM task_label_links tl JOIN task_labels l ON l.id = tl.label_id
     WHERE tl.task_id IN (${taskIds.map(() => "?").join(",")}) ORDER BY l.name`
  ).all(...taskIds);
  for (const row of rows) {
    if (!map.has(row.task_id)) map.set(row.task_id, []);
    map.get(row.task_id)!.push({ id: row.id, name: row.name, color: row.color });
  }
  return map;
}

export function checklistForTasks(taskIds: string[]) {
  const map = new Map<string, { total: number; done: number }>();
  if (!taskIds.length) return map;
  const rows = q<any>(
    `SELECT task_id, count(*) AS total, sum(CASE WHEN done = 1 THEN 1 ELSE 0 END) AS done
     FROM task_checklist WHERE task_id IN (${taskIds.map(() => "?").join(",")}) GROUP BY task_id`
  ).all(...taskIds);
  for (const row of rows) map.set(row.task_id, { total: Number(row.total) || 0, done: Number(row.done) || 0 });
  return map;
}

export function commentCounts(taskIds: string[]) {
  const map = new Map<string, number>();
  if (!taskIds.length) return map;
  const rows = q<any>(
    `SELECT entity_id, count(*) AS c FROM comments WHERE entity_type = 'task' AND entity_id IN (${taskIds.map(() => "?").join(",")}) GROUP BY entity_id`
  ).all(...taskIds);
  for (const row of rows) map.set(row.entity_id, Number(row.c) || 0);
  return map;
}

export function dependencyInfo(taskIds: string[]) {
  const map = new Map<string, { total: number; open: number }>();
  if (!taskIds.length) return map;
  const rows = q<any>(
    `SELECT d.task_id, count(*) AS total, sum(CASE WHEN dep.status != 'done' THEN 1 ELSE 0 END) AS open
     FROM task_dependencies d JOIN tasks dep ON dep.id = d.depends_on_id
     WHERE d.task_id IN (${taskIds.map(() => "?").join(",")}) GROUP BY d.task_id`
  ).all(...taskIds);
  for (const row of rows) map.set(row.task_id, { total: Number(row.total) || 0, open: Number(row.open) || 0 });
  return map;
}

export function hydrateTasks(rows: any[]) {
  const ids = rows.map((row) => row.id);
  const labels = labelsForTasks(ids);
  const checklist = checklistForTasks(ids);
  const comments = commentCounts(ids);
  const deps = dependencyInfo(ids);
  const running = ids.length
    ? new Map(
        q<any>(
          `SELECT task_id, id, started_at FROM task_time_entries WHERE ended_at IS NULL AND task_id IN (${ids.map(() => "?").join(",")})`
        )
          .all(...ids)
          .map((entry: any) => [entry.task_id, entry])
      )
    : new Map();
  return rows.map((row) => {
    const checks = checklist.get(row.id) || { total: 0, done: 0 };
    const dependency = deps.get(row.id) || { total: 0, open: 0 };
    return {
      ...row,
      tags: parseJsonArray(row.tags),
      labels: labels.get(row.id) || [],
      checklist_total: checks.total,
      checklist_done: checks.done,
      checklist_percent: checks.total ? Math.round((checks.done / checks.total) * 100) : 0,
      comment_count: comments.get(row.id) || 0,
      dependency_count: dependency.total,
      dependency_open: dependency.open,
      timer_running: running.has(row.id),
      timer_started_at: running.get(row.id)?.started_at || null,
      overdue: row.status !== "done" && Boolean(row.due_at) && row.due_at < now(),
      done: row.status === "done",
    };
  });
}

export function parseJsonArray(value: any): any[] {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function taskSelect() {
  return `SELECT t.*, p.name AS project_name, p.key AS project_key, p.color AS project_color,
                 b.name AS board_name, c.name AS column_name, c.category AS column_category,
                 s.name AS sprint_name, s.status AS sprint_status,
                 u.display_name AS assignee_name, u.avatar_color AS assignee_color, u.avatar_file AS assignee_avatar_file,
                 cu.display_name AS creator_name, e.title AS event_title, parent.title AS parent_title
          FROM tasks t
          LEFT JOIN task_projects p ON p.id = t.project_id
          LEFT JOIN task_boards b ON b.id = t.board_id
          LEFT JOIN task_columns c ON c.id = t.column_id
          LEFT JOIN task_sprints s ON s.id = t.sprint_id
          LEFT JOIN users u ON u.id = t.assignee_id
          LEFT JOIN users cu ON cu.id = t.created_by
          LEFT JOIN events e ON e.id = t.event_id
          LEFT JOIN tasks parent ON parent.id = t.parent_id`;
}

export function taskRow(id: string) {
  return q<any>(`${taskSelect()} WHERE t.id = ? AND t.archived = 0`).get(id);
}

export function listTasks(user: any, filters: Record<string, any> = {}) {
  const ids = new Set(accessibleProjects(user).map((project: any) => project.id));
  if (filters.project && filters.project !== "none" && !ids.has(filters.project)) throw bad("Projekt nicht gefunden.", 404, "PROJECT_NOT_FOUND");
  const where = ["t.archived = 0"];
  const args: any[] = [];
  if (filters.project === "none") {
    where.push("t.project_id IS NULL");
  } else if (filters.project) {
    where.push("t.project_id = ?");
    args.push(filters.project);
  } else if (ids.size) {
    const projectIds = [...ids];
    where.push(`(t.project_id IS NULL OR t.project_id IN (${projectIds.map(() => "?").join(",")}))`);
    args.push(...projectIds);
  } else {
    where.push("t.project_id IS NULL");
  }
  if (filters.board) {
    where.push("t.board_id = ?");
    args.push(filters.board);
  }
  if (filters.sprint === "none") where.push("t.sprint_id IS NULL");
  else if (filters.sprint) {
    where.push("t.sprint_id = ?");
    args.push(filters.sprint);
  }
  if (filters.assignee === "none") where.push("t.assignee_id IS NULL");
  else if (filters.assignee) {
    where.push("t.assignee_id = ?");
    args.push(filters.assignee);
  }
  if (filters.creator) {
    where.push("t.created_by = ?");
    args.push(filters.creator);
  }
  if (filters.status) {
    const statuses = String(filters.status).split(",").filter((status) => TASK_STATUSES.includes(status));
    if (statuses.length) {
      where.push(`t.status IN (${statuses.map(() => "?").join(",")})`);
      args.push(...statuses);
    }
  }
  if (filters.priority) {
    const priorities = String(filters.priority).split(",").filter((priority) => TASK_PRIORITIES.includes(priority));
    if (priorities.length) {
      where.push(`t.priority IN (${priorities.map(() => "?").join(",")})`);
      args.push(...priorities);
    }
  }
  if (filters.due === "overdue") where.push("t.status != 'done' AND t.due_at IS NOT NULL AND t.due_at < " + now());
  if (filters.due === "today") {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    where.push("t.due_at >= ? AND t.due_at < ?");
    args.push(start.getTime(), start.getTime() + 86400000);
  }
  if (filters.due === "week") {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    where.push("t.due_at >= ? AND t.due_at < ?");
    args.push(start.getTime(), start.getTime() + 7 * 86400000);
  }
  if (filters.event) {
    where.push("t.event_id = ?");
    args.push(filters.event);
  }
  if (filters.q) {
    where.push("(lower(t.title) LIKE ? OR lower(coalesce(t.description,'')) LIKE ? OR lower(coalesce(t.tags,'')) LIKE ?)");
    const like = `%${String(filters.q).toLowerCase()}%`;
    args.push(like, like, like);
  }
  if (filters.label) {
    where.push("EXISTS (SELECT 1 FROM task_label_links tl WHERE tl.task_id = t.id AND tl.label_id = ?)");
    args.push(filters.label);
  }
  if (filters.include_done === false) where.push("t.status != 'done'");
  const limit = Math.max(1, Math.min(2000, Number(filters.limit) || 1000));
  const offset = Math.max(0, Math.min(100000, Number(filters.offset) || 0));
  const rows = q<any>(
    `${taskSelect()} WHERE ${where.join(" AND ")}
     ORDER BY CASE t.status WHEN 'done' THEN 3 ELSE 0 END,
              CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
              CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END, t.due_at, t.sort, t.created_at
     LIMIT ${limit} OFFSET ${offset}`
  ).all(...args);
  const hydrated = hydrateTasks(rows);
  if (can(user, "events.view")) return hydrated;
  return hydrated.map((task: any) => ({ ...task, event_title: null, event_id: null }));
}

export function addActivity(projectId: string | null, taskId: string | null, userId: string | null, action: string, details?: any) {
  insertRow("task_activity", {
    id: uid(),
    project_id: projectId,
    task_id: taskId,
    user_id: userId,
    action,
    details: details ? JSON.stringify(details) : null,
    created_at: now(),
  });
}

export function notifyMentions(text: string, task: any, authorId: string) {
  const handles = [...String(text).matchAll(/@([a-zA-Z0-9._-]{2,40})/g)].map((match) => match[1].toLowerCase());
  for (const handle of new Set(handles)) {
    const user = q<any>("SELECT id, username FROM users WHERE lower(username) = ? AND active = 1").get(handle);
    if (user && user.id !== authorId) {
      notify({
        userId: user.id,
        kind: "task.mention",
        title: `Erwähnung in Aufgabe: ${task.title}`,
        body: text.slice(0, 240),
        link: `/tasks/task/${task.id}`,
        level: "info",
      });
    }
  }
}

export function notifyProjectLeads(projectId: string, title: string, body: string, link: string, excludeUserId?: string) {
  const leads = q<any>(
    `SELECT DISTINCT user_id FROM task_members WHERE project_id = ? AND role = 'lead'
     UNION SELECT owner_id AS user_id FROM task_projects WHERE id = ? AND owner_id IS NOT NULL`
  ).all(projectId, projectId);
  for (const lead of leads) {
    if (lead.user_id && lead.user_id !== excludeUserId) {
      notify({ userId: lead.user_id, kind: "task.project", title, body, link, level: "info" });
    }
  }
}

export function columnFor(boardId: string, columnId: string) {
  const column = q<any>("SELECT * FROM task_columns WHERE id = ? AND board_id = ?").get(columnId, boardId);
  if (!column) throw bad("Spalte nicht gefunden.", 404, "COLUMN_NOT_FOUND");
  return column;
}

export function defaultBoard(projectId: string) {
  return q<any>("SELECT * FROM task_boards WHERE project_id = ? ORDER BY is_default DESC, created_at LIMIT 1").get(projectId);
}

export function createDefaultColumns(boardId: string) {
  for (const [index, item] of DEFAULT_COLUMNS.entries()) {
    insertRow("task_columns", {
      id: uid(),
      board_id: boardId,
      name: item[0],
      category: item[1],
      color: item[2],
      wip_limit: item[3],
      sort: index * 10,
      created_at: now(),
    });
  }
}

export function makeProjectKey(value: string): string {
  let base = String(value || "PROJ")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 8) || "PROJ";
  if (!/^[A-Z]/.test(base)) base = `P${base}`;
  let key = base;
  let counter = 2;
  while (q<any>("SELECT id FROM task_projects WHERE key = ?").get(key)) {
    key = `${base.slice(0, 7)}${counter}`;
    counter += 1;
  }
  return key;
}

export function createProject(user: any, body: any) {
  const name = String(body.name || "").trim();
  if (name.length < 2) throw bad("Projektname ist erforderlich.", 400);
  const id = uid();
  const key = makeProjectKey(body.key || name);
  const color = /^#[0-9a-f]{6}$/i.test(String(body.color || "")) ? String(body.color) : "#1f5c43";
  const visibility = body.visibility === "public" ? "public" : "members";
  tx(() => {
    insertRow("task_projects", {
      id,
      key,
      name,
      description: String(body.description || "").trim() || null,
      color,
      owner_id: user.id,
      visibility,
      status: "active",
      created_at: now(),
      updated_at: now(),
    });
    insertRow("task_members", { project_id: id, user_id: user.id, role: "lead", created_at: now() });
    const boardId = uid();
    insertRow("task_boards", { id: boardId, project_id: id, name: "Board", is_default: 1, created_at: now() });
    createDefaultColumns(boardId);
    for (const [label, labelColor] of DEFAULT_LABELS) {
      insertRow("task_labels", { id: uid(), project_id: id, name: label, color: labelColor, created_at: now() });
    }
  });
  addActivity(id, null, user.id, "project.created", { name });
  audit(user.id, "task.project_created", "task_project", id, { name, key });
  changed("tasks");
  return id;
}

export function createTaskRecord(user: any, projectId: string | null, body: any) {
  const title = String(body.title || "").trim();
  if (!title) throw bad("Aufgabentitel ist erforderlich.", 400);
  const pid = projectId || null;
  const project = pid ? projectRow(pid) : null;
  if (pid && !project) throw bad("Projekt nicht gefunden.", 404);
  let board: any = null;
  let column: any = null;
  let status = TASK_STATUSES.includes(body.status) ? body.status : "backlog";
  if (pid) {
    board = body.board_id
      ? q<any>("SELECT * FROM task_boards WHERE id = ? AND project_id = ?").get(body.board_id, pid)
      : defaultBoard(pid);
    if (!board) throw bad("Board nicht gefunden.", 404, "BOARD_NOT_FOUND");
    column = body.column_id ? columnFor(board.id, body.column_id) : null;
    if (!column) {
      column =
        q<any>("SELECT * FROM task_columns WHERE board_id = ? AND category = ? ORDER BY sort LIMIT 1").get(board.id, status) ||
        q<any>("SELECT * FROM task_columns WHERE board_id = ? ORDER BY sort LIMIT 1").get(board.id);
    }
    if (!column) throw bad("Board hat keine Spalten.", 400);
    status = column.category;
    if (body.sprint_id && !q<any>("SELECT id FROM task_sprints WHERE id = ? AND project_id = ?").get(body.sprint_id, pid)) {
      throw bad("Sprint nicht gefunden.", 404, "SPRINT_NOT_FOUND");
    }
  } else {
    if (body.board_id || body.column_id) throw bad("Aufgaben ohne Projekt haben kein Board.", 400, "BOARD_NOT_ALLOWED");
    if (body.sprint_id) throw bad("Sprint nicht gefunden.", 404, "SPRINT_NOT_FOUND");
  }
  if (body.assignee_id && !q<any>("SELECT id FROM users WHERE id = ? AND active = 1").get(body.assignee_id)) {
    throw bad("Verantwortliche Person nicht gefunden.", 404);
  }
  if (body.event_id && !can(user, "events.view")) {
    throw bad("Für die Verknüpfung mit Veranstaltungen fehlt die Berechtigung.", 403, "FORBIDDEN");
  }
  if (body.event_id && !q<any>("SELECT id FROM events WHERE id = ?").get(body.event_id)) {
    throw bad("Verknüpfte Veranstaltung nicht gefunden.", 404);
  }
  const parentId = body.parent_id || null;
  if (parentId) {
    const parent = q<any>("SELECT id, project_id FROM tasks WHERE id = ? AND archived = 0").get(parentId);
    if (!parent || (parent.project_id || null) !== pid) throw bad("Übergeordnete Aufgabe nicht gefunden.", 404);
  }
  const id = uid();
  const dueAt = body.due_at ? parseTs(body.due_at) : null;
  insertRow("tasks", {
    id,
    project_id: pid,
    board_id: board?.id || null,
    column_id: column?.id || null,
    sprint_id: body.sprint_id || null,
    parent_id: parentId,
    title,
    description: String(body.description || "").trim() || null,
    status,
    priority: TASK_PRIORITIES.includes(body.priority) ? body.priority : "normal",
    assignee_id: body.assignee_id || null,
    created_by: user.id,
    due_at: dueAt,
    start_at: body.start_at ? parseTs(body.start_at) : null,
    estimate_minutes: intParam(body.estimate_minutes, 0, 0, 100000),
    spent_minutes: intParam(body.spent_minutes, 0, 0, 1000000),
    category: String(body.category || "").trim() || null,
    tags: JSON.stringify(Array.isArray(body.tags) ? body.tags.slice(0, 30) : []),
    event_id: body.event_id || null,
    source: String(body.source || "manual").slice(0, 30),
    source_id: body.source_id || null,
    recurrence: RECURRENCES.includes(body.recurrence) ? body.recurrence : "none",
    recurrence_until: body.recurrence_until ? parseTs(body.recurrence_until) : null,
    recurrence_parent_id: body.recurrence_parent_id || null,
    sort: intParam(body.sort, 0, 0, 100000),
    completed_at: status === "done" ? now() : null,
    created_at: now(),
    updated_at: now(),
  });
  if (Array.isArray(body.checklist)) {
    for (const [index, raw] of body.checklist.slice(0, 200).entries()) {
      const item = typeof raw === "string" ? { label: raw } : raw || {};
      const label = String(item.label || "").trim();
      if (label) insertRow("task_checklist", { id: uid(), task_id: id, label, done: item.done ? 1 : 0, sort: index, created_at: now() });
    }
  }
  if (pid && Array.isArray(body.label_ids)) {
    for (const labelId of body.label_ids) {
      if (q<any>("SELECT id FROM task_labels WHERE id = ? AND project_id = ?").get(labelId, pid)) {
        q("INSERT OR IGNORE INTO task_label_links (task_id, label_id) VALUES (?,?)").run(id, labelId);
      }
    }
  }
  const dependencyIds = Array.isArray(body.depends_on_ids) ? body.depends_on_ids : body.depends_on_id ? [body.depends_on_id] : [];
  for (const dependencyId of dependencyIds) {
    addDependency(id, dependencyId, pid);
  }
  addActivity(pid, id, user.id, "task.created", { title });
  if (body.assignee_id && body.assignee_id !== user.id) {
    notify({
      userId: body.assignee_id,
      kind: "task.assigned",
      title: "Neue Aufgabe zugewiesen",
      body: `${project ? project.key : "Ohne Projekt"} · ${title}`,
      link: `/tasks/task/${id}`,
      level: "info",
    });
  }
  if (project) notifyProjectLeads(pid!, `Neue Aufgabe in ${project.name}`, title, `/tasks/task/${id}`, user.id);
  return id;
}

export function addDependency(taskId: string, dependsOnId: string, projectId: string | null) {
  if (taskId === dependsOnId) throw bad("Eine Aufgabe kann nicht von sich selbst abhängen.", 400, "SELF_DEPENDENCY");
  const dependency = q<any>("SELECT id, project_id, title FROM tasks WHERE id = ? AND archived = 0").get(dependsOnId);
  if (!dependency || (dependency.project_id || null) !== (projectId || null)) throw bad("Abhängige Aufgabe muss zur selben Projektzuordnung gehören.", 400);
  if (wouldCycle(taskId, dependsOnId)) throw bad("Diese Abhängigkeit erzeugt einen Zyklus.", 409, "DEPENDENCY_CYCLE");
  q("INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_id, created_at) VALUES (?,?,?)").run(taskId, dependsOnId, now());
}

export function wouldCycle(taskId: string, dependsOnId: string) {
  const seen = new Set<string>();
  const stack = [dependsOnId];
  while (stack.length) {
    const current = stack.pop()!;
    if (current === taskId) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    const parents = q<any>("SELECT depends_on_id FROM task_dependencies WHERE task_id = ?").all(current);
    for (const parent of parents) stack.push(parent.depends_on_id);
  }
  return false;
}

export function nextDueFor(task: any) {
  const base = new Date(task.due_at || now());
  if (task.recurrence === "daily") base.setDate(base.getDate() + 1);
  else if (task.recurrence === "weekly") base.setDate(base.getDate() + 7);
  else if (task.recurrence === "biweekly") base.setDate(base.getDate() + 14);
  else if (task.recurrence === "monthly") base.setMonth(base.getMonth() + 1);
  else return null;
  if (task.recurrence_until && base.getTime() > task.recurrence_until) return null;
  return base.getTime();
}

export function createRecurringNext(task: any, userId: string) {
  if (!task.recurrence || task.recurrence === "none") return null;
  const dueAt = nextDueFor(task);
  if (!dueAt) return null;
  let board: any = null;
  let column: any = null;
  let status = "backlog";
  if (task.project_id) {
    board = q<any>("SELECT * FROM task_boards WHERE id = ?").get(task.board_id) || defaultBoard(task.project_id);
    if (!board) return null;
    column =
      q<any>("SELECT * FROM task_columns WHERE board_id = ? AND category != 'done' ORDER BY sort LIMIT 1").get(board.id) ||
      q<any>("SELECT * FROM task_columns WHERE board_id = ? ORDER BY sort LIMIT 1").get(board.id);
    if (!column) return null;
    status = column.category;
  }
  const id = uid();
  insertRow("tasks", {
    id,
    project_id: task.project_id || null,
    board_id: board?.id || null,
    column_id: column?.id || null,
    sprint_id: null,
    parent_id: task.parent_id || null,
    title: task.title,
    description: task.description,
    status,
    priority: task.priority,
    assignee_id: task.assignee_id,
    created_by: userId,
    due_at: dueAt,
    start_at: null,
    estimate_minutes: task.estimate_minutes || 0,
    spent_minutes: 0,
    category: task.category,
    tags: task.tags || "[]",
    event_id: task.event_id || null,
    source: "recurring",
    source_id: task.id,
    recurrence: task.recurrence,
    recurrence_until: task.recurrence_until,
    recurrence_parent_id: task.id,
    sort: task.sort || 0,
    completed_at: null,
    created_at: now(),
    updated_at: now(),
  });
  const checks = q<any>("SELECT label, sort FROM task_checklist WHERE task_id = ? ORDER BY sort").all(task.id);
  for (const check of checks) {
    insertRow("task_checklist", { id: uid(), task_id: id, label: check.label, done: 0, sort: check.sort, created_at: now() });
  }
  const labels = q<any>("SELECT label_id FROM task_label_links WHERE task_id = ?").all(task.id);
  for (const label of labels) q("INSERT OR IGNORE INTO task_label_links (task_id, label_id) VALUES (?,?)").run(id, label.label_id);
  addActivity(task.project_id, id, userId, "task.recurred", { from: task.id, due_at: dueAt });
  if (task.assignee_id && task.assignee_id !== userId) {
    notify({
      userId: task.assignee_id,
      kind: "task.recurring",
      title: "Wiederkehrende Aufgabe erstellt",
      body: `${task.title} · fällig ${new Date(dueAt).toLocaleDateString("de-DE")}`,
      link: `/tasks/task/${id}`,
      level: "info",
    });
  }
  return id;
}

export function taskDetail(user: any, id: string) {
  const task = taskRow(id);
  if (!task) throw bad("Aufgabe nicht gefunden.", 404, "TASK_NOT_FOUND");
  const access = task.project_id
    ? assertProject(user, task.project_id, "view")
    : { project: null as any, role: standaloneRole(user, task) };
  if (!can(user, "events.view")) {
    task.event_id = null;
    task.event_title = null;
  }
  task.tags = parseJsonArray(task.tags);
  task.labels = labelsForTasks([task.id]).get(task.id) || [];
  task.checklist = q<any>("SELECT * FROM task_checklist WHERE task_id = ? ORDER BY sort, created_at").all(task.id);
  task.comments = q<any>(
    `SELECT c.*, u.display_name AS author_name, u.avatar_color, u.avatar_file AS author_avatar_file FROM comments c LEFT JOIN users u ON u.id = c.author_id
     WHERE c.entity_type = 'task' AND c.entity_id = ? ORDER BY c.created_at`
  ).all(task.id);
  task.attachments = q<any>(
    `SELECT a.*, u.display_name AS uploaded_by_name FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
     WHERE a.entity_type = 'task' AND a.entity_id = ? ORDER BY a.created_at DESC`
  ).all(task.id);
  task.dependencies = q<any>(
    `SELECT d.depends_on_id AS id, t.title, t.status, t.priority, t.due_at, u.display_name AS assignee_name
     FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on_id LEFT JOIN users u ON u.id = t.assignee_id
     WHERE d.task_id = ? ORDER BY t.title`
  ).all(task.id);
  task.dependents = q<any>(
    `SELECT d.task_id AS id, t.title, t.status, t.priority, u.display_name AS assignee_name
     FROM task_dependencies d JOIN tasks t ON t.id = d.task_id LEFT JOIN users u ON u.id = t.assignee_id
     WHERE d.depends_on_id = ? ORDER BY t.title`
  ).all(task.id);
  task.children = q<any>("SELECT id, title, status, priority FROM tasks WHERE parent_id = ? AND archived = 0 ORDER BY created_at").all(task.id);
  task.time_entries = q<any>(
    `SELECT te.*, u.display_name FROM task_time_entries te LEFT JOIN users u ON u.id = te.user_id
     WHERE te.task_id = ? ORDER BY te.started_at DESC LIMIT 100`
  ).all(task.id);
  task.activity = q<any>(
    `SELECT a.*, u.display_name FROM task_activity a LEFT JOIN users u ON u.id = a.user_id
     WHERE a.task_id = ? ORDER BY a.created_at DESC LIMIT 100`
  ).all(task.id);
  const running = q<any>("SELECT * FROM task_time_entries WHERE task_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1").get(task.id);
  task.timer_running = Boolean(running);
  task.timer_started_at = running?.started_at || null;
  task.checklist_total = task.checklist.length;
  task.checklist_done = task.checklist.filter((item: any) => item.done).length;
  task.checklist_percent = task.checklist_total ? Math.round((task.checklist_done / task.checklist_total) * 100) : 0;
  task.overdue = task.status !== "done" && Boolean(task.due_at) && task.due_at < now();
  task.done = task.status === "done";
  task.access_role = access.role;
  task.can_edit = !["guest", "viewer"].includes(access.role);
  task.can_manage = ["admin", "lead"].includes(access.role);
  const project = task.project_id ? projectRow(task.project_id) : null;
  task.project = project;
  task.is_standalone = !task.project_id;
  task.boards = task.project_id
    ? q<any>("SELECT * FROM task_boards WHERE project_id = ? ORDER BY is_default DESC, created_at").all(task.project_id)
    : [];
  task.columns = task.project_id
    ? q<any>(
        `SELECT c.* FROM task_columns c JOIN task_boards b ON b.id = c.board_id WHERE b.project_id = ? ORDER BY c.sort`
      ).all(task.project_id)
    : [];
  for (const board of task.boards) {
    board.columns = task.columns.filter((column: any) => column.board_id === board.id);
  }
  task.sprints = task.project_id
    ? q<any>("SELECT * FROM task_sprints WHERE project_id = ? ORDER BY starts_at DESC").all(task.project_id)
    : [];
  task.members = task.project_id
    ? q<any>(
        `SELECT m.user_id, m.role, u.display_name, u.username, u.avatar_color, u.avatar_file FROM task_members m JOIN users u ON u.id = m.user_id
         WHERE m.project_id = ? ORDER BY CASE m.role WHEN 'lead' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, u.display_name`
      ).all(task.project_id)
    : [];
  task.labels_all = task.project_id
    ? q<any>("SELECT * FROM task_labels WHERE project_id = ? ORDER BY name").all(task.project_id)
    : [];
  task.comments_count = task.comments.length;
  return task;
}

export function projectStats(projectId: string, tasks: any[]) {
  const total = tasks.length;
  const done = tasks.filter((task) => task.status === "done").length;
  const open = total - done;
  const nowTs = now();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const overdue = tasks.filter((task) => task.status !== "done" && task.due_at && task.due_at < nowTs).length;
  const dueToday = tasks.filter(
    (task) => task.status !== "done" && task.due_at && task.due_at >= todayStart.getTime() && task.due_at < todayStart.getTime() + 86400000
  ).length;
  const completed = tasks.filter((task) => task.status === "done" && task.completed_at);
  const avgCompletionHours = completed.length
    ? Math.round((completed.reduce((sum, task) => sum + Math.max(0, (task.completed_at || 0) - task.created_at), 0) / completed.length / 3600000) * 10) / 10
    : 0;
  const assignees = new Map<string, any>();
  for (const task of tasks) {
    const key = task.assignee_id || "unassigned";
    if (!assignees.has(key)) {
      assignees.set(key, {
        user_id: task.assignee_id || null,
        name: task.assignee_name || "Nicht zugewiesen",
        color: task.assignee_color || "#5f7d70",
        avatar_file: task.assignee_avatar_file || null,
        open: 0,
        done: 0,
        overdue: 0,
        estimate_minutes: 0,
        spent_minutes: 0,
      });
    }
    const row = assignees.get(key);
    if (task.status === "done") row.done += 1;
    else row.open += 1;
    if (task.overdue) row.overdue += 1;
    row.estimate_minutes += task.estimate_minutes || 0;
    row.spent_minutes += task.spent_minutes || 0;
  }
  const sprints = q<any>("SELECT * FROM task_sprints WHERE project_id = ? ORDER BY starts_at DESC", ).all(projectId);
  const sprintRows = sprints.map((sprint: any) => {
    const sprintTasks = tasks.filter((task) => task.sprint_id === sprint.id);
    const sprintDone = sprintTasks.filter((task) => task.status === "done").length;
    const estimate = sprintTasks.reduce((sum, task) => sum + (task.estimate_minutes || 0), 0);
    const remaining = sprintTasks.filter((task) => task.status !== "done").reduce((sum, task) => sum + (task.estimate_minutes || 0), 0);
    return {
      ...sprint,
      task_count: sprintTasks.length,
      done_count: sprintDone,
      open_count: sprintTasks.length - sprintDone,
      estimate_minutes: estimate,
      remaining_minutes: remaining,
      progress: sprintTasks.length ? Math.round((sprintDone / sprintTasks.length) * 100) : 0,
    };
  });
  const activeSprint = sprintRows.find((sprint: any) => sprint.status === "active") || null;
  let burndown: any[] = [];
  if (activeSprint) {
    const start = activeSprint.starts_at || now();
    const end = activeSprint.ends_at || start + 14 * 86400000;
    const days = Math.max(1, Math.min(60, Math.ceil((end - start) / 86400000) + 1));
    const sprintTasks = tasks.filter((task) => task.sprint_id === activeSprint.id);
    const totalMinutes = sprintTasks.reduce((sum, task) => sum + (task.estimate_minutes || 60), 0);
    for (let index = 0; index < days; index += 1) {
      const at = start + index * 86400000;
      const remaining = sprintTasks
        .filter((task) => task.created_at <= at + 86400000 && (!task.completed_at || task.completed_at > at + 86400000))
        .reduce((sum, task) => sum + (task.estimate_minutes || 60), 0);
      burndown.push({
        date: at,
        remaining_minutes: remaining,
        ideal_minutes: Math.max(0, Math.round(totalMinutes * (1 - index / Math.max(1, days - 1)))),
      });
    }
  }
  const velocity = sprintRows
    .filter((sprint: any) => sprint.status !== "planned")
    .slice(0, 6)
    .reverse()
    .map((sprint: any) => ({ name: sprint.name, done: sprint.done_count, total: sprint.task_count, estimate_minutes: sprint.estimate_minutes }));
  const bugLabelIds = new Set(
    q<any>("SELECT id FROM task_labels WHERE project_id = ? AND lower(name) IN ('bug','fehler')").all(projectId).map((label: any) => label.id)
  );
  const openBugs = tasks.filter(
    (task) => task.status !== "done" && task.labels.some((label: any) => bugLabelIds.has(label.id))
  ).length;
  return {
    total,
    done,
    open,
    overdue,
    due_today: dueToday,
    progress: total ? Math.round((done / total) * 100) : 0,
    avg_completion_hours: avgCompletionHours,
    open_bugs: openBugs,
    by_status: Object.fromEntries(TASK_STATUSES.map((status) => [status, tasks.filter((task) => task.status === status).length])),
    by_priority: Object.fromEntries(TASK_PRIORITIES.map((priority) => [priority, tasks.filter((task) => task.priority === priority).length])),
    workload: [...assignees.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name)),
    sprints: sprintRows,
    active_sprint: activeSprint,
    burndown,
    velocity,
  };
}

export function projectDetail(user: any, projectId: string) {
  const access = assertProject(user, projectId, "view");
  const project = projectRow(projectId);
  const tasks = listTasks(user, { project: projectId, limit: 2000 });
  const boards = q<any>("SELECT * FROM task_boards WHERE project_id = ? ORDER BY is_default DESC, created_at", ).all(projectId);
  for (const board of boards) {
    board.columns = q<any>(
      `SELECT c.*, (SELECT count(*) FROM tasks t WHERE t.column_id = c.id AND t.archived = 0) AS task_count
       FROM task_columns c WHERE c.board_id = ? ORDER BY c.sort, c.created_at`
    ).all(board.id);
    board.task_count = q<any>("SELECT count(*) AS c FROM tasks WHERE board_id = ? AND archived = 0").get(board.id)?.c || 0;
  }
  const members = q<any>(
    `SELECT m.user_id, m.role, u.display_name, u.username, u.avatar_color, u.avatar_file FROM task_members m JOIN users u ON u.id = m.user_id
     WHERE m.project_id = ? ORDER BY CASE m.role WHEN 'lead' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, u.display_name`
  ).all(projectId);
  const labels = q<any>("SELECT * FROM task_labels WHERE project_id = ? ORDER BY name").all(projectId);
  const sprints = q<any>("SELECT * FROM task_sprints WHERE project_id = ? ORDER BY starts_at DESC", ).all(projectId);
  const stats = projectStats(projectId, tasks);
  const activity = q<any>(
    `SELECT a.*, u.display_name, t.title AS task_title FROM task_activity a LEFT JOIN users u ON u.id = a.user_id
     LEFT JOIN tasks t ON t.id = a.task_id WHERE a.project_id = ? ORDER BY a.created_at DESC LIMIT 40`
  ).all(projectId);
  const templates = q<any>("SELECT * FROM task_templates WHERE project_id = ? ORDER BY created_at DESC").all(projectId).map((template: any) => ({
    ...template,
    task_count: parseJsonArray(template.tasks).length,
  }));
  const events = can(user, "events.view")
    ? q<any>("SELECT id, title, starts_at, status FROM events WHERE status != 'cancelled' ORDER BY starts_at DESC LIMIT 100").all()
    : [];
  project.access_role = access.role;
  project.can_manage = ["admin", "lead"].includes(access.role);
  project.can_contribute = !["guest", "viewer"].includes(access.role);
  return { project, tasks, boards, members, labels, sprints, stats, activity, templates, events };
}
