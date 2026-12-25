import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../src/server/defaults";

/**
 * Plan positions, floor plan images and the analytics report are admin-only.
 * Staff keep room maintenance (without plan coordinates) and read-only plan access.
 */

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-admin-only-"));
const port = 25000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let staffCookie = "";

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

function planForm(): FormData {
  const form = new FormData();
  form.append("floor", "eg");
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=", "base64");
  form.append("plan", new File([bytes], "plan.png", { type: "image/png" }));
  return form;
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
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null)
      break;
    try {
      if ((await fetch(`${base}/healthz`)).ok)
        break;
    } catch {
      /* starting */
    }
    await Bun.sleep(150);
  }
  const setup = await fetch(`${base}/api/setup`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({
      username: "admin.only",
      display_name: "Admin Only",
      password: "AdminOnlyTest2026!",
      school_name: "Testschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    }),
  });
  expect(setup.status).toBe(200);
  adminCookie = sessionCookie(setup);
  expect(adminCookie).toContain("tec_session=");

  const staffUser = await call("POST", "/api/admin/users", {
    username: "staff.only",
    display_name: "Staff Only",
    role: "staff",
    password: "StaffOnlyTest2026!",
    permissions: ["monitoring.view", "monitoring.manage", "insights.view"],
    must_change_password: false,
  }, adminCookie);
  expect(staffUser.status).toBe(201);

  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ username: "staff.only", password: "StaffOnlyTest2026!" }),
  });
  expect(login.status).toBe(200);
  staffCookie = sessionCookie(login);
  expect(staffCookie).toContain("tec_session=");
});

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already ended */
  }
  rmSync(dataDir, { recursive: true, force: true });
});

describe("admin-only analytics and plan editing", () => {
  test("removes analytics from grantable staff permissions", () => {
    expect(PERMISSIONS).not.toContain("analytics.view");
    expect(ROLE_PERMISSIONS.staff).not.toContain("analytics.view");
    expect(ROLE_PERMISSIONS.admin).not.toContain("analytics.view");
    expect(PERMISSIONS).not.toContain("diagnostics.view");
  });

  test("protects diagnostics and system check with the admin role", async () => {
    for (const path of ["/api/system-check", "/api/admin/diagnostics"]) {
      const denied = await call("GET", path, undefined, staffCookie);
      expect(denied.status).toBe(403);
      expect(denied.data.code).toBe("ADMIN_REQUIRED");
      const allowed = await call("GET", path, undefined, adminCookie);
      expect(allowed.status).toBe(200);
    }
    const dashboard = await call("GET", "/api/dashboard", undefined, staffCookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.data.system).not.toHaveProperty("db_bytes");
    const adminDashboard = await call("GET", "/api/dashboard", undefined, adminCookie);
    expect(adminDashboard.data.system).toHaveProperty("db_bytes");
  });

  test("allows fingerprint registration only for staff and administrators", async () => {
    const created = await call("POST", "/api/admin/users", {
      username: "teacher.passkey",
      display_name: "Teacher Passkey",
      role: "teacher",
      password: "TeacherPasskey2026!",
      must_change_password: false,
    }, adminCookie);
    expect(created.status).toBe(201);
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ username: "teacher.passkey", password: "TeacherPasskey2026!" }),
    });
    expect(login.status).toBe(200);
    const teacherCookie = sessionCookie(login);
    const denied = await call("POST", "/api/auth/webauthn/registration-options", {}, teacherCookie);
    expect(denied.status).toBe(403);
    expect(denied.data.code).toBe("FORBIDDEN");
    const passkeys = await call("GET", "/api/auth/passkeys", undefined, teacherCookie);
    expect(passkeys.status).toBe(200);
    expect(passkeys.data.passkeys).toEqual([]);
    const loginOptions = await call("POST", "/api/auth/webauthn/login-options", { username: "teacher.passkey" }, "");
    expect(loginOptions.status).toBe(200);
    expect(loginOptions.data.options.publicKey.allowCredentials).toEqual([]);
    const staffOptionsWithoutPassword = await call("POST", "/api/auth/webauthn/registration-options", {}, staffCookie);
    expect(staffOptionsWithoutPassword.status).toBe(400);
    expect(staffOptionsWithoutPassword.data.code).toBe("WRONG_PASSWORD");
    const staffOptions = await call(
      "POST",
      "/api/auth/webauthn/registration-options",
      { password: "StaffOnlyTest2026!" },
      staffCookie
    );
    expect(staffOptions.status).toBe(200);
    const registerWithoutChallenge = await call("POST", "/api/auth/webauthn/register", {}, staffCookie);
    expect(registerWithoutChallenge.status).toBe(400);
    expect(registerWithoutChallenge.data.code).toBe("WEBAUTHN_FAILED");
    const deleteWithoutPassword = await call("DELETE", "/api/auth/passkeys/does-not-exist", {}, staffCookie);
    expect(deleteWithoutPassword.status).toBe(400);
    expect(deleteWithoutPassword.data.code).toBe("WRONG_PASSWORD");
  });

  test("hides inventory and task search results from teachers without tasks.view", async () => {
    const created = await call("POST", "/api/admin/users", {
      username: "teacher.search",
      display_name: "Teacher Search",
      role: "teacher",
      password: "TeacherSearch2026!",
      must_change_password: false,
    }, adminCookie);
    expect(created.status).toBe(201);
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ username: "teacher.search", password: "TeacherSearch2026!" }),
    });
    expect(login.status).toBe(200);
    const teacherCookie = sessionCookie(login);
    const item = await call("POST", "/api/inventory/items", { name: "Lehrer-Suchgerät", category: "Beamer" }, adminCookie);
    expect(item.status).toBe(201);
    const project = await call("POST", "/api/tasks/projects", { name: "Lehrer-Suchprojekt" }, adminCookie);
    expect(project.status).toBe(201);
    const task = await call("POST", "/api/tasks", { project_id: project.data.id, title: "Lehrer-Suchaufgabe" }, adminCookie);
    expect(task.status).toBe(201);
    const adminSearch = await call("GET", "/api/search?q=Lehrer-Such", undefined, adminCookie);
    expect(adminSearch.status).toBe(200);
    expect(adminSearch.data.results.items.length).toBe(1);
    expect(adminSearch.data.results.tasks.length).toBe(1);
    const teacherSearch = await call("GET", "/api/search?q=Lehrer-Such", undefined, teacherCookie);
    expect(teacherSearch.status).toBe(200);
    expect(teacherSearch.data.results.items).toEqual([]);
    expect(teacherSearch.data.results.tasks).toEqual([]);
    const teacherTasks = await call("GET", "/api/tasks/dashboard", undefined, teacherCookie);
    expect(teacherTasks.status).toBe(403);
  });

  test("opens the task API for teachers with tasks.view while keeping inventory hidden", async () => {
    expect(ROLE_PERMISSIONS.teacher).not.toContain("tasks.view");
    expect(PERMISSIONS).toContain("tasks.view");
    const created = await call("POST", "/api/admin/users", {
      username: "teacher.tasks",
      display_name: "Teacher Tasks",
      role: "teacher",
      password: "TeacherTasks2026!",
      permissions: ["tasks.view"],
      must_change_password: false,
    }, adminCookie);
    expect(created.status).toBe(201);
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ username: "teacher.tasks", password: "TeacherTasks2026!" }),
    });
    expect(login.status).toBe(200);
    const teacherCookie = sessionCookie(login);
    const me = await call("GET", "/api/auth/me", undefined, teacherCookie);
    expect(me.status).toBe(200);
    expect(me.data.user.permissions).toContain("tasks.view");
    const dashboard = await call("GET", "/api/tasks/dashboard", undefined, teacherCookie);
    expect(dashboard.status).toBe(200);
    const projects = await call("GET", "/api/tasks/projects", undefined, teacherCookie);
    expect(projects.status).toBe(200);
    const project = await call("POST", "/api/tasks/projects", { name: "Lehrer-Offen-Projekt", visibility: "public" }, adminCookie);
    expect(project.status).toBe(201);
    const task = await call("POST", "/api/tasks", { project_id: project.data.id, title: "Lehrer-Offen-Aufgabe" }, adminCookie);
    expect(task.status).toBe(201);
    const search = await call("GET", "/api/search?q=Lehrer-Offen", undefined, teacherCookie);
    expect(search.status).toBe(200);
    expect(search.data.results.items).toEqual([]);
    expect(search.data.results.tasks.length).toBe(1);
  });

  test("keeps support tickets away from teachers unless tickets.view is granted", async () => {
    expect(PERMISSIONS).toContain("tickets.view");
    expect(ROLE_PERMISSIONS.teacher).not.toContain("tickets.view");
    expect(ROLE_PERMISSIONS.staff).toContain("tickets.view");
    expect(ROLE_PERMISSIONS.student).toContain("tickets.view");
    const categories = await call("GET", "/api/tickets/categories");
    expect(categories.status).toBe(200);
    const category = (categories.data.categories || []).find((entry: any) => entry.enabled && !entry.requires_room);
    expect(category).toBeTruthy();
    const adminTicket = await call("POST", "/api/tickets", {
      category: category.key,
      title: "Ticket ohne Lehrkraftzugriff",
      description: "Dieses Ticket bleibt für Lehrkräfte ohne eigene Ticketberechtigung unsichtbar.",
    }, adminCookie);
    expect(adminTicket.status).toBe(201);
    const ticketId = adminTicket.data.id;

    for (const [username, role, password] of [
      ["teacher.no-tickets", "teacher", "TeacherTickets2026!"],
      ["student.tickets", "student", "StudentTickets2026!"],
    ] as const) {
      const created = await call("POST", "/api/admin/users", {
        username,
        display_name: username,
        role,
        password,
        must_change_password: false,
      }, adminCookie);
      expect(created.status).toBe(201);
    }
    const login = async (username: string, password: string) => {
      const response = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base },
        body: JSON.stringify({ username, password }),
      });
      expect(response.status).toBe(200);
      return sessionCookie(response);
    };
    const teacherCookie = await login("teacher.no-tickets", "TeacherTickets2026!");
    const studentCookie = await login("student.tickets", "StudentTickets2026!");

    const teacherList = await call("GET", "/api/tickets", undefined, teacherCookie);
    expect(teacherList.status).toBe(403);
    expect(teacherList.data.code).toBe("FORBIDDEN");
    expect((await call("GET", `/api/tickets/${ticketId}`, undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", `/api/tickets/${ticketId}/report`, undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", "/api/tickets/suggestions?q=Ticket", undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", "/api/ticket-templates", undefined, teacherCookie)).status).toBe(403);
    expect((await call("POST", "/api/tickets", {
      category: category.key,
      title: "Verbotenes Lehrkraftticket",
      description: "Ohne tickets.view darf kein Ticket erstellt werden.",
    }, teacherCookie)).status).toBe(403);
    expect((await call("POST", `/api/tickets/${ticketId}/comments`, { body: "Verbotener Kommentar" }, teacherCookie)).status).toBe(403);
    const teacherDashboard = await call("GET", "/api/dashboard", undefined, teacherCookie);
    expect(teacherDashboard.status).toBe(200);
    expect(teacherDashboard.data.tickets.list).toEqual([]);
    expect(teacherDashboard.data.stats.open_tickets).toBe(0);
    const teacherBadges = await call("GET", "/api/badges", undefined, teacherCookie);
    expect(teacherBadges.status).toBe(200);
    expect(teacherBadges.data.tickets_open).toBe(0);
    expect(teacherBadges.data.tickets_assigned).toBe(0);
    expect(teacherBadges.data.tickets_unassigned).toBe(0);

    const staffList = await call("GET", "/api/tickets", undefined, staffCookie);
    expect(staffList.status).toBe(200);
    const studentList = await call("GET", "/api/tickets", undefined, studentCookie);
    expect(studentList.status).toBe(200);
    const studentTicket = await call("POST", "/api/tickets", {
      category: category.key,
      title: "Schülerticket",
      description: "Schülerinnen und Schüler dürfen weiterhin eigene Tickets melden.",
    }, studentCookie);
    expect(studentTicket.status).toBe(201);

    const optIn = await call("POST", "/api/admin/users", {
      username: "teacher.tickets",
      display_name: "Teacher Tickets",
      role: "teacher",
      password: "TeacherTickets2026!",
      permissions: ["tickets.view"],
      must_change_password: false,
    }, adminCookie);
    expect(optIn.status).toBe(201);
    const optInCookie = await login("teacher.tickets", "TeacherTickets2026!");
    const me = await call("GET", "/api/auth/me", undefined, optInCookie);
    expect(me.status).toBe(200);
    expect(me.data.user.permissions).toContain("tickets.view");
    expect((await call("GET", "/api/tickets", undefined, optInCookie)).status).toBe(200);
    expect((await call("GET", "/api/ticket-templates", undefined, optInCookie)).status).toBe(200);
    const own = await call("POST", "/api/tickets", {
      category: category.key,
      title: "Eigenes Lehrkraftticket",
      description: "Mit ausdrücklicher Berechtigung darf die Lehrkraft ein Ticket melden.",
    }, optInCookie);
    expect(own.status).toBe(201);
    expect((await call("GET", `/api/tickets/${own.data.id}`, undefined, optInCookie)).status).toBe(200);
    expect((await call("POST", `/api/tickets/${own.data.id}/comments`, { body: "Zusatzinfo" }, optInCookie)).status).toBe(200);
    expect((await call("GET", `/api/tickets/${ticketId}`, undefined, optInCookie)).status).toBe(403);
  });

  test("protects analytics with the admin role", async () => {
    const staff = await call("GET", "/api/analytics", undefined, staffCookie);
    expect(staff.status).toBe(403);
    expect(staff.data.code).toBe("ADMIN_REQUIRED");

    const admin = await call("GET", "/api/analytics", undefined, adminCookie);
    expect(admin.status).toBe(200);
    expect(admin.data.kpis).toBeTruthy();
    expect(admin.data.range.days).toBeGreaterThan(0);
  });

  test("allows staff room maintenance but rejects plan coordinates", async () => {
    const deniedCreate = await call("POST", "/api/rooms", {
      name: "Verbotener Planraum",
      building: "Schule",
      floor: "EG",
      plan_x: 10,
      plan_y: 20,
    }, staffCookie);
    expect(deniedCreate.status).toBe(403);
    expect(deniedCreate.data.code).toBe("ADMIN_REQUIRED");

    const staffCreate = await call("POST", "/api/rooms", {
      name: "Staff-Raum",
      building: "Schule",
      floor: "EG",
    }, staffCookie);
    expect(staffCreate.status).toBe(201);
    const staffRoomId = staffCreate.data.id;

    const adminCreate = await call("POST", "/api/rooms", {
      name: "Admin-Raum",
      building: "Schule",
      floor: "EG",
      plan_x: 12.5,
      plan_y: 34.5,
    }, adminCookie);
    expect(adminCreate.status).toBe(201);
    const adminRoomId = adminCreate.data.id;

    const deniedPatch = await call("PATCH", `/api/rooms/${adminRoomId}`, { plan_x: 60 }, staffCookie);
    expect(deniedPatch.status).toBe(403);
    expect(deniedPatch.data.code).toBe("ADMIN_REQUIRED");

    const deniedY = await call("PATCH", `/api/rooms/${adminRoomId}`, { plan_y: null }, staffCookie);
    expect(deniedY.status).toBe(403);

    const staffPatch = await call("PATCH", `/api/rooms/${adminRoomId}`, { name: "Admin-Raum neu", status: "maintenance" }, staffCookie);
    expect(staffPatch.status).toBe(200);
    const afterStaffPatch = await call("GET", `/api/rooms/${adminRoomId}`, undefined, adminCookie);
    expect(afterStaffPatch.status).toBe(200);
    expect(afterStaffPatch.data.room.name).toBe("Admin-Raum neu");
    expect(afterStaffPatch.data.room.plan_x).toBe(12.5);
    expect(afterStaffPatch.data.room.plan_y).toBe(34.5);

    const adminPatch = await call("PATCH", `/api/rooms/${staffRoomId}`, { plan_x: 20, plan_y: 40 }, adminCookie);
    expect(adminPatch.status).toBe(200);
    const afterAdminPatch = await call("GET", `/api/rooms/${staffRoomId}`, undefined, adminCookie);
    expect(afterAdminPatch.data.room.plan_x).toBe(20);
    expect(afterAdminPatch.data.room.plan_y).toBe(40);
  });

  test("protects plan upload and reset with the admin role", async () => {
    const staffView = await call("GET", "/api/facilities/plan", undefined, staffCookie);
    expect(staffView.status).toBe(200);

    const deniedUpload = await fetch(`${base}/api/facilities/plan`, {
      method: "POST",
      headers: { origin: base, cookie: staffCookie },
      body: planForm(),
    });
    expect(deniedUpload.status).toBe(403);
    expect((await deniedUpload.json()).code).toBe("ADMIN_REQUIRED");

    const deniedReset = await call("DELETE", "/api/facilities/plan?floor=eg", undefined, staffCookie);
    expect(deniedReset.status).toBe(403);
    expect(deniedReset.data.code).toBe("ADMIN_REQUIRED");

    const adminUpload = await fetch(`${base}/api/facilities/plan`, {
      method: "POST",
      headers: { origin: base, cookie: adminCookie },
      body: planForm(),
    });
    expect(adminUpload.status).toBe(200);

    const adminReset = await call("DELETE", "/api/facilities/plan?floor=eg", undefined, adminCookie);
    expect(adminReset.status).toBe(200);
  });
});
