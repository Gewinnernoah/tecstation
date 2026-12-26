import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-standalone-tasks-"));
const port = 33000 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let creatorCookie = "";
let viewerCookie = "";
let creatorId = "";
let viewerId = "";

type ApiResult = { status: number; data: any; headers: Headers };

async function api(method: string, path: string, body?: any, cookie: string | null = adminCookie): Promise<ApiResult> {
  const headers: Record<string, string> = { origin: base };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") || contentType.includes("+json")
    ? await response.json()
    : await response.text();
  return { status: response.status, data, headers: response.headers };
}

async function createUser(username: string, role: string, permissions: string[] = []): Promise<string> {
  const created = await api("POST", "/api/admin/users", {
    username,
    display_name: username,
    role,
    password: "StandaloneTasks2026!",
    permissions,
    must_change_password: false,
  });
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  return created.data.id;
}

async function login(username: string, password: string): Promise<string> {
  const result = await api("POST", "/api/auth/login", { username, password }, null);
  expect(result.status).toBe(200);
  const cookie = result.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(cookie).toContain("tec_session=");
  return cookie;
}

beforeAll(async () => {
  server = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "production",
      TEC_DATA_DIR: dataDir,
      TEC_PLUGIN_DIR: join(dataDir, "plugins"),
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/healthz`)).ok) {
        ready = true;
        break;
      }
    } catch {
      /* starting */
    }
    await Bun.sleep(150);
  }
  if (!ready) {
    const stderr = server?.stderr ? await new Response(server.stderr as any).text().catch(() => "") : "";
    throw new Error(`Testserver nicht erreichbar: ${stderr.slice(-1000)}`);
  }
  const setup = await api(
    "POST",
    "/api/setup",
    {
      username: "tasks.admin",
      display_name: "Tasks Admin",
      password: "StandaloneAdmin2026!",
      school_name: "Aufgabenschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    },
    null,
  );
  expect(setup.status).toBe(200);
  adminCookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(adminCookie).toContain("tec_session=");

  creatorId = await createUser("tasks.creator", "teacher", ["tasks.view"]);
  viewerId = await createUser("tasks.viewer", "teacher", ["tasks.view"]);
  creatorCookie = await login("tasks.creator", "StandaloneTasks2026!");
  viewerCookie = await login("tasks.viewer", "StandaloneTasks2026!");
});

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already stopped */
  }
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can hold files briefly */
  }
});

describe("tasks without project", () => {
  test("creates, lists, updates and completes a standalone task", async () => {
    const created = await api("POST", "/api/tasks", {
      title: "Aufgabe ohne Projekt",
      description: "Geht auch ohne Projekt",
      priority: "high",
      assignee_id: creatorId,
      checklist: ["Erster Schritt", "Zweiter Schritt"],
    }, creatorCookie);
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.task.project).toBeNull();
    expect(created.data.task.is_standalone).toBe(true);
    expect(created.data.task.project_id).toBeNull();
    expect(created.data.task.status).toBe("backlog");
    expect(created.data.task.can_edit).toBe(true);
    expect(created.data.task.can_manage).toBe(true);
    expect(created.data.task.checklist.length).toBe(2);
    const taskId = created.data.id as string;

    const viaNone = await api("POST", "/api/tasks", { project_id: "none", title: "Über none" }, creatorCookie);
    expect(viaNone.status).toBe(201);
    expect(viaNone.data.task.project_id).toBeNull();

    const list = await api("GET", "/api/tasks?project=none", undefined, viewerCookie);
    expect(list.status).toBe(200);
    expect(list.data.tasks.map((task: any) => task.id)).toContain(taskId);
    expect(list.data.tasks.every((task: any) => task.project_id === null)).toBe(true);

    const all = await api("GET", "/api/tasks", undefined, viewerCookie);
    expect(all.status).toBe(200);
    expect(all.data.tasks.map((task: any) => task.id)).toContain(taskId);

    const updated = await api("PATCH", `/api/tasks/${taskId}`, {
      title: "Aufgabe ohne Projekt (neu)",
      status: "in_progress",
      priority: "urgent",
      due_at: Date.now() + 3600000,
    }, creatorCookie);
    expect(updated.status, JSON.stringify(updated.data)).toBe(200);
    expect(updated.data.task.title).toBe("Aufgabe ohne Projekt (neu)");
    expect(updated.data.task.status).toBe("in_progress");
    expect(updated.data.task.priority).toBe("urgent");
    expect(updated.data.task.due_at).toBeTruthy();

    const done = await api("PATCH", `/api/tasks/${taskId}`, { status: "done" }, creatorCookie);
    expect(done.status).toBe(200);
    expect(done.data.task.status).toBe("done");
    expect(done.data.task.completed_at).toBeTruthy();

    const boardAttempt = await api("PATCH", `/api/tasks/${taskId}`, { column_id: "irgendeine-spalte" }, creatorCookie);
    expect(boardAttempt.status).toBe(400);
  });

  test("supports checklist, comments, dependencies, duplicates and delete", async () => {
    const first = await api("POST", "/api/tasks", { title: "Abhängige Basis", assignee_id: creatorId }, creatorCookie);
    const second = await api("POST", "/api/tasks", { title: "Abhängige Aufgabe", assignee_id: creatorId }, creatorCookie);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const firstId = first.data.id as string;
    const secondId = second.data.id as string;

    const check = await api("POST", `/api/tasks/${firstId}/checklist`, { label: "Punkt" }, creatorCookie);
    expect(check.status).toBe(201);
    const comment = await api("POST", `/api/tasks/${firstId}/comments`, { body: "Kommentar ohne Projekt" }, adminCookie);
    expect(comment.status).toBe(201);
    expect(comment.data.task.comments.length).toBe(1);

    const dep = await api("POST", `/api/tasks/${secondId}/dependencies`, { depends_on_id: firstId }, creatorCookie);
    expect(dep.status, JSON.stringify(dep.data)).toBe(201);
    expect(dep.data.task.dependencies.map((entry: any) => entry.id)).toContain(firstId);

    const project = await api("POST", "/api/tasks/projects", { name: "Testprojekt" }, adminCookie);
    expect(project.status).toBe(201);
    const projectTask = await api("POST", "/api/tasks", { project_id: project.data.id, title: "Projektaufgabe" }, adminCookie);
    expect(projectTask.status).toBe(201);
    const crossDep = await api("POST", `/api/tasks/${secondId}/dependencies`, { depends_on_id: projectTask.data.id }, creatorCookie);
    expect(crossDep.status).toBe(400);

    const duplicate = await api("POST", `/api/tasks/${firstId}/duplicate`, {}, creatorCookie);
    expect(duplicate.status).toBe(201);
    const copy = await api("GET", `/api/tasks/${duplicate.data.id}`, undefined, creatorCookie);
    expect(copy.status).toBe(200);
    expect(copy.data.task.project_id).toBeNull();
    expect(copy.data.task.is_standalone).toBe(true);

    const removed = await api("DELETE", `/api/tasks/${duplicate.data.id}`, undefined, creatorCookie);
    expect(removed.status).toBe(200);
    const missing = await api("GET", `/api/tasks/${duplicate.data.id}`, undefined, creatorCookie);
    expect(missing.status).toBe(404);
  });

  test("enforces permissions for standalone tasks", async () => {
    const created = await api("POST", "/api/tasks", { title: "Geschützte Aufgabe", assignee_id: creatorId }, creatorCookie);
    expect(created.status).toBe(201);
    const taskId = created.data.id as string;

    const viewerRead = await api("GET", `/api/tasks/${taskId}`, undefined, viewerCookie);
    expect(viewerRead.status).toBe(200);
    expect(viewerRead.data.task.can_edit).toBe(false);
    expect(viewerRead.data.task.can_manage).toBe(false);

    const viewerEdit = await api("PATCH", `/api/tasks/${taskId}`, { title: "Unbefugt" }, viewerCookie);
    expect(viewerEdit.status).toBe(403);
    expect(viewerEdit.data.code).toBe("READ_ONLY");

    const viewerDelete = await api("DELETE", `/api/tasks/${taskId}`, undefined, viewerCookie);
    expect(viewerDelete.status).toBe(403);

    const adminEdit = await api("PATCH", `/api/tasks/${taskId}`, { priority: "low" }, adminCookie);
    expect(adminEdit.status).toBe(200);

    const reassigned = await api("PATCH", `/api/tasks/${taskId}`, { assignee_id: viewerId }, creatorCookie);
    expect(reassigned.status).toBe(200);
    const assigneeEdit = await api("PATCH", `/api/tasks/${taskId}`, { status: "in_progress" }, viewerCookie);
    expect(assigneeEdit.status).toBe(200);
    expect(assigneeEdit.data.task.status).toBe("in_progress");
  });

  test("keeps project tasks working and shows standalone tasks in the dashboard", async () => {
    const project = await api("POST", "/api/tasks/projects", { name: "Bestehendes Projekt" }, adminCookie);
    expect(project.status).toBe(201);
    const projectId = project.data.id as string;
    const task = await api("POST", "/api/tasks", { project_id: projectId, title: "Projektaufgabe mit Board" }, adminCookie);
    expect(task.status).toBe(201);
    expect(task.data.task.project_id).toBe(projectId);
    expect(task.data.task.board_id).toBeTruthy();
    expect(task.data.task.column_id).toBeTruthy();

    const moved = await api("PATCH", `/api/tasks/${task.data.id}`, { status: "in_progress" }, adminCookie);
    expect(moved.status).toBe(200);
    expect(moved.data.task.status).toBe("in_progress");

    const standalone = await api("POST", "/api/tasks", { title: "Dashboard-Aufgabe", assignee_id: creatorId }, creatorCookie);
    expect(standalone.status).toBe(201);
    const dashboard = await api("GET", "/api/tasks/dashboard", undefined, creatorCookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.data.my_tasks.map((entry: any) => entry.id)).toContain(standalone.data.id);
    expect(dashboard.data.standalone_tasks.map((entry: any) => entry.id)).toContain(standalone.data.id);
    expect(Array.isArray(dashboard.data.people)).toBe(true);
  });
});
