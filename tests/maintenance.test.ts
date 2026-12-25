import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localCalendarBounds } from "../src/server/time";

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-maintenance-"));
const port = 26000 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let staffCookie = "";
let teacherCookie = "";
let staffId = "";
let teacherId = "";

type ApiResult = { status: number; data: any; headers: Headers };

async function call(method: string, path: string, body?: any, cookie = ""): Promise<ApiResult> {
  const headers: Record<string, string> = { origin: base };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data: any = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON response */
  }
  return { status: response.status, data, headers: response.headers };
}

function sessionCookie(response: Response): string {
  return response.headers.get("set-cookie")?.split(";", 1)[0] || "";
}

async function login(username: string, password: string): Promise<string> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ username, password }),
  });
  expect(response.status).toBe(200);
  const cookie = sessionCookie(response);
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
  expect(ready).toBe(true);
  const setup = await fetch(`${base}/api/setup`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({
      username: "maint.admin",
      display_name: "Wartung Admin",
      password: "MaintenanceAdmin2026!",
      school_name: "Wartungsschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    }),
  });
  expect(setup.status).toBe(200);
  adminCookie = sessionCookie(setup);
  expect(adminCookie).toContain("tec_session=");

  const staff = await call(
    "POST",
    "/api/admin/users",
    {
      username: "maint.staff",
      display_name: "Wartung Team",
      role: "staff",
      password: "MaintenanceStaff2026!",
      must_change_password: false,
    },
    adminCookie,
  );
  expect(staff.status).toBe(201);
  staffId = staff.data.id;
  const teacher = await call(
    "POST",
    "/api/admin/users",
    {
      username: "maint.teacher",
      display_name: "Wartung Lehrkraft",
      role: "teacher",
      password: "MaintenanceTeacher2026!",
      must_change_password: false,
    },
    adminCookie,
  );
  expect(teacher.status).toBe(201);
  teacherId = teacher.data.id;
  staffCookie = await login("maint.staff", "MaintenanceStaff2026!");
  teacherCookie = await login("maint.teacher", "MaintenanceTeacher2026!");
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
    /* Windows may hold files briefly */
  }
});

describe("inspection and maintenance tasks", () => {
  test("team creates, updates and validates recurring maintenance tasks", async () => {
    expect((await call("GET", "/api/maintenance", undefined, teacherCookie)).status).toBe(403);
    expect((await call("POST", "/api/maintenance", { title: "x" }, teacherCookie)).status).toBe(403);

    const missingTitle = await call(
      "POST",
      "/api/maintenance",
      { interval_days: 30, due_at: Date.now() + 3600000 },
      staffCookie,
    );
    expect(missingTitle.status).toBe(400);
    expect(missingTitle.data.code).toBe("MISSING_TITLE");

    const badInterval = await call(
      "POST",
      "/api/maintenance",
      { title: "Filter", interval_days: 0, due_at: Date.now() + 3600000 },
      staffCookie,
    );
    expect(badInterval.status).toBe(400);
    expect(badInterval.data.code).toBe("INVALID_INTERVAL");

    const badAssignee = await call(
      "POST",
      "/api/maintenance",
      { title: "Filter", interval_days: 30, due_at: Date.now() + 3600000, assignee_id: "missing-user" },
      staffCookie,
    );
    expect(badAssignee.status).toBe(400);
    expect(badAssignee.data.code).toBe("INVALID_ASSIGNEE");

    const missingDue = await call("POST", "/api/maintenance", { title: "Filter", interval_days: 30 }, staffCookie);
    expect(missingDue.status).toBe(400);
    expect(missingDue.data.code).toBe("MISSING_DUE_AT");

    const created = await call(
      "POST",
      "/api/maintenance",
      {
        title: "Beamer-Filter reinigen",
        description: "Filter in Raum 204 prüfen und absaugen.",
        interval_days: 30,
        due_at: Date.now() + 3600000,
        assignee_id: staffId,
      },
      staffCookie,
    );
    expect(created.status).toBe(201);
    expect(created.data.task).toMatchObject({
      title: "Beamer-Filter reinigen",
      interval_days: 30,
      assignee_id: staffId,
      assignee_name: "Wartung Team",
      active: true,
      due_state: "today",
      evidence: [],
    });

    const updated = await call(
      "PATCH",
      `/api/maintenance/${created.data.task.id}`,
      { title: "Beamer-Filter tauschen", interval_days: 45 },
      staffCookie,
    );
    expect(updated.status).toBe(200);
    expect(updated.data.task).toMatchObject({ title: "Beamer-Filter tauschen", interval_days: 45 });
    expect(updated.data.task.due_at).toBe(created.data.task.due_at);
  });

  test("completion requires proof, advances the due date and keeps evidence", async () => {
    const created = await call(
      "POST",
      "/api/maintenance",
      {
        title: "Feuerlöscher prüfen",
        interval_days: 14,
        due_at: Date.now() - 86400000,
        assignee_id: staffId,
      },
      staffCookie,
    );
    expect(created.status).toBe(201);
    const id = created.data.task.id;
    expect(created.data.task.due_state).toBe("overdue");

    const missingProof = await call("POST", `/api/maintenance/${id}/complete`, { note: " " }, staffCookie);
    expect(missingProof.status).toBe(400);
    expect(missingProof.data.code).toBe("PROOF_REQUIRED");

    const invalidPhoto = await call(
      "POST",
      `/api/maintenance/${id}/complete`,
      { note: "Geprüft", photo: "data:image/png;base64,AAAA" },
      staffCookie,
    );
    expect(invalidPhoto.status).toBe(400);

    const before = Date.now();
    const completed = await call(
      "POST",
      `/api/maintenance/${id}/complete`,
      { note: "Sichtprüfung und Plombierung kontrolliert." },
      staffCookie,
    );
    expect(completed.status).toBe(200);
    expect(completed.data.next_due_at).toBeGreaterThanOrEqual(before + 14 * 86400000);
    expect(completed.data.next_due_at).toBeLessThanOrEqual(Date.now() + 14 * 86400000);
    expect(completed.data.task.due_at).toBe(completed.data.next_due_at);
    expect(completed.data.task.evidence).toHaveLength(1);
    expect(completed.data.task.last_evidence).toMatchObject({
      note: "Sichtprüfung und Plombierung kontrolliert.",
      completed_by: staffId,
      completed_by_name: "Wartung Team",
      photo: null,
      next_due_at: completed.data.next_due_at,
    });

    const inactive = await call("PATCH", `/api/maintenance/${id}`, { active: false }, staffCookie);
    expect(inactive.status).toBe(200);
    expect(inactive.data.task.active).toBe(false);
    expect(inactive.data.task.due_state).toBe("inactive");

    const completeInactive = await call("POST", `/api/maintenance/${id}/complete`, { note: "Nochmals" }, staffCookie);
    expect(completeInactive.status).toBe(409);
    expect(completeInactive.data.code).toBe("INACTIVE");
  });

  test("daily overview and team dashboard show due maintenance tasks", async () => {
    const todayTask = await call(
      "POST",
      "/api/maintenance",
      {
        title: "Lüftung prüfen",
        interval_days: 90,
        due_at: Date.now() + 1800000,
        assignee_id: staffId,
      },
      staffCookie,
    );
    expect(todayTask.status).toBe(201);
    const overdueTask = await call(
      "POST",
      "/api/maintenance",
      {
        title: "Notausgang prüfen",
        interval_days: 30,
        due_at: Date.now() - 2 * 86400000,
        assignee_id: staffId,
      },
      staffCookie,
    );
    expect(overdueTask.status).toBe(201);
    const futureTask = await call(
      "POST",
      "/api/maintenance",
      {
        title: "Jahresprüfung",
        interval_days: 365,
        due_at: Date.now() + 20 * 86400000,
      },
      staffCookie,
    );
    expect(futureTask.status).toBe(201);

    const myDay = await call("GET", "/api/my-day", undefined, staffCookie);
    expect(myDay.status).toBe(200);
    expect(myDay.data.maintenance.overdue.map((task: any) => task.title)).toContain("Notausgang prüfen");
    expect(myDay.data.maintenance.today.map((task: any) => task.title)).toContain("Lüftung prüfen");
    expect(myDay.data.maintenance.upcoming.map((task: any) => task.title)).not.toContain("Jahresprüfung");
    expect(myDay.data.maintenance.due_count).toBeGreaterThanOrEqual(2);

    const dashboard = await call("GET", "/api/dashboard", undefined, staffCookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.data.maintenance.overdue.map((task: any) => task.title)).toContain("Notausgang prüfen");
    expect(dashboard.data.maintenance.today.map((task: any) => task.title)).toContain("Lüftung prüfen");
    expect(dashboard.data.stats.maintenance_due).toBeGreaterThanOrEqual(2);

    const teacherDashboard = await call("GET", "/api/dashboard", undefined, teacherCookie);
    expect(teacherDashboard.status).toBe(200);
    expect(teacherDashboard.data.maintenance).toBeNull();
    expect(teacherDashboard.data.stats.maintenance_due).toBe(0);
    const teacherMyDay = await call("GET", "/api/my-day", undefined, teacherCookie);
    expect(teacherMyDay.status).toBe(200);
    expect(teacherMyDay.data.maintenance).toBeNull();

    const list = await call("GET", "/api/maintenance?include_inactive=1", undefined, staffCookie);
    expect(list.status).toBe(200);
    expect(list.data.tasks.map((task: any) => task.title)).toContain("Jahresprüfung");

    const removed = await call("DELETE", `/api/maintenance/${futureTask.data.task.id}`, undefined, staffCookie);
    expect(removed.status).toBe(200);
    const gone = await call("DELETE", `/api/maintenance/${futureTask.data.task.id}`, undefined, staffCookie);
    expect(gone.status).toBe(404);
  });

  test("maintenance day boundaries follow the configured school timezone", () => {
    const bounds = localCalendarBounds(Date.UTC(2026, 5, 1, 22, 30), "Europe/Berlin");
    expect(new Date(bounds.start).toISOString()).toBe("2026-06-01T22:00:00.000Z");
    expect(new Date(bounds.end).toISOString()).toBe("2026-06-02T22:00:00.000Z");
    expect(new Date(bounds.weekEnd).toISOString()).toBe("2026-06-08T22:00:00.000Z");
  });
});
