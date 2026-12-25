import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Regression tests for the third hardening pass: privilege escalation through
 * users.manage, scoped event/item data, cycle checks, storage/consumable rules,
 * ticket reopening, loan approval guards and printer heartbeat isolation.
 */

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-security-round3-"));
const port = 25000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";

type ApiResult = { status: number; data: any; headers: Headers };

async function api(
  method: string,
  path: string,
  body?: any,
  cookie: string | null = adminCookie,
): Promise<ApiResult> {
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

async function login(username: string, password: string): Promise<string> {
  const result = await api("POST", "/api/auth/login", { username, password }, null);
  expect(result.status).toBe(200);
  const cookie = result.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(cookie).toContain("tec_session=");
  return cookie;
}

async function createUser(username: string, role: string, extra: Record<string, any> = {}): Promise<string> {
  const password = "Round3Test2026!";
  const created = await api("POST", "/api/admin/users", {
    username,
    display_name: username,
    role,
    password,
    must_change_password: false,
    ...extra,
  });
  expect(created.status).toBe(201);
  return created.data.id;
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
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* starting */
    }
    await Bun.sleep(150);
  }
  const setup = await api(
    "POST",
    "/api/setup",
    {
      username: "round3.admin",
      display_name: "Round3 Admin",
      password: "Round3Admin2026!",
      school_name: "Testschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    },
    null,
  );
  expect(setup.status).toBe(200);
  adminCookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(adminCookie).toContain("tec_session=");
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

describe("security hardening round 3", () => {
  test("users.manage cannot escalate roles, permissions, presets or admin accounts", async () => {
    const adminMeta = await api("GET", "/api/admin/meta");
    expect(adminMeta.status).toBe(200);

    const managers = await api("GET", "/api/admin/users");
    const admin = managers.data.users.find((entry: any) => entry.username === "round3.admin");
    expect(admin).toBeTruthy();

    const managerId = await createUser("limited.manager", "teacher", { permissions: ["users.manage"] });
    const otherId = await createUser("plain.teacher", "teacher");
    const managerCookie = await login("limited.manager", "Round3Test2026!");

    const createAdmin = await api(
      "POST",
      "/api/admin/users",
      { username: "evil.admin", display_name: "Evil", role: "admin", password: "StrongPass2026!" },
      managerCookie,
    );
    expect(createAdmin.status).toBe(403);

    const grantForeign = await api(
      "POST",
      "/api/admin/users",
      { username: "evil.staff", display_name: "Evil", role: "teacher", permissions: ["tickets.manage"], password: "StrongPass2026!" },
      managerCookie,
    );
    expect(grantForeign.status).toBe(403);

    const touchAdmin = await api("PATCH", `/api/admin/users/${admin.id}`, { display_name: "Changed" }, managerCookie);
    expect(touchAdmin.status).toBe(403);

    const selfEscalate = await api("PATCH", `/api/admin/users/${managerId}`, { permissions: ["tickets.manage"] }, managerCookie);
    expect(selfEscalate.status).toBe(403);

    const promoteOther = await api("PATCH", `/api/admin/users/${otherId}`, { role: "admin" }, managerCookie);
    expect(promoteOther.status).toBe(403);

    const preset = await api(
      "POST",
      "/api/admin/permission-presets",
      { name: "Eskalation", permissions: ["tickets.manage"] },
      managerCookie,
    );
    expect(preset.status).toBe(403);

    const foreignGroup = await api("POST", "/api/admin/permission-presets", {
      name: "Fremdgruppe",
      permissions: ["tickets.manage"],
    });
    expect(foreignGroup.status).toBe(201);
    const assignForeignGroup = await api(
      "POST",
      "/api/admin/users",
      { username: "evil.group", display_name: "Evil Group", role: "teacher", password: "StrongPass2026!", permission_preset_id: foreignGroup.data.preset.id },
      managerCookie,
    );
    expect(assignForeignGroup.status).toBe(403);
    const patchForeignGroup = await api(
      "PATCH",
      `/api/admin/users/${otherId}`,
      { permission_preset_id: foreignGroup.data.preset.id },
      managerCookie,
    );
    expect(patchForeignGroup.status).toBe(403);

    const ownGroup = await api(
      "POST",
      "/api/admin/permission-presets",
      { name: "Manager-Gruppe", permissions: ["users.manage"] },
      managerCookie,
    );
    expect(ownGroup.status).toBe(201);
    const escalateGroup = await api(
      "PATCH",
      `/api/admin/permission-presets/${ownGroup.data.preset.id}`,
      { permissions: ["users.manage", "tickets.manage"] },
      managerCookie,
    );
    expect(escalateGroup.status).toBe(403);
    const selfGroup = await api(
      "PATCH",
      `/api/admin/users/${managerId}`,
      { permission_preset_id: ownGroup.data.preset.id },
      managerCookie,
    );
    expect(selfGroup.status).toBe(403);
    const selfGroupList = await api(
      "PATCH",
      `/api/admin/users/${managerId}`,
      { permission_preset_ids: [ownGroup.data.preset.id] },
      managerCookie,
    );
    expect(selfGroupList.status).toBe(403);
    const mixedForeignGroup = await api(
      "PATCH",
      `/api/admin/users/${otherId}`,
      { permission_preset_ids: [ownGroup.data.preset.id, foreignGroup.data.preset.id] },
      managerCookie,
    );
    expect(mixedForeignGroup.status).toBe(403);
    const createMixedForeignGroup = await api(
      "POST",
      "/api/admin/users",
      {
        username: "evil.mixedgroup",
        display_name: "Evil Mixed Group",
        role: "teacher",
        password: "StrongPass2026!",
        permission_preset_ids: [ownGroup.data.preset.id, foreignGroup.data.preset.id],
      },
      managerCookie,
    );
    expect(createMixedForeignGroup.status).toBe(403);

    const foreignMemberId = await createUser("group.member", "teacher");
    const assignForeignMember = await api("PATCH", `/api/admin/users/${foreignMemberId}`, {
      permission_preset_id: foreignGroup.data.preset.id,
    });
    expect(assignForeignMember.status).toBe(200);
    const deleteForeignGroup = await api(
      "DELETE",
      `/api/admin/permission-presets/${foreignGroup.data.preset.id}`,
      undefined,
      managerCookie,
    );
    expect(deleteForeignGroup.status).toBe(403);

    const createStaff = await api(
      "POST",
      "/api/admin/users",
      { username: "evil.staff2", display_name: "Evil Staff", role: "staff", password: "StrongPass2026!" },
      managerCookie,
    );
    expect(createStaff.status).toBe(403);

    const promoteStaff = await api("PATCH", `/api/admin/users/${otherId}`, { role: "staff" }, managerCookie);
    expect(promoteStaff.status).toBe(403);

    const staffId = await createUser("staff.target", "staff");
    const resetStaff = await api(
      "POST",
      `/api/admin/users/${staffId}/password`,
      { password: "ChangedPass2026!" },
      managerCookie,
    );
    expect(resetStaff.status).toBe(403);

    const csvForm = new FormData();
    csvForm.append("entity", "users");
    csvForm.append("file", new File(["username,display_name,role\ncsv.staff,CSV Staff,staff\n"], "users.csv", { type: "text/csv" }));
    const analyze = await fetch(`${base}/api/imports/analyze`, {
      method: "POST",
      headers: { origin: base, cookie: managerCookie },
      body: csvForm,
    });
    expect(analyze.status).toBe(404);
    const commit = await api("POST", "/api/imports/commit", { token: "x", mapping: {} }, managerCookie);
    expect(commit.status).toBe(404);
    const undo = await api("POST", "/api/imports/batches/any/undo", {}, managerCookie);
    expect(undo.status).toBe(404);
  });

  test("internal item comments stay hidden and cannot be created without inventory.manage", async () => {
    const item = await api("POST", "/api/inventory/items", { name: "Kommentarprojektor", category: "Beamer" });
    expect(item.status).toBe(201);
    const itemId = item.data.item.id;

    const internal = await api("POST", `/api/inventory/items/${itemId}/comments`, {
      body: "Nur für das Team",
      internal: true,
    });
    expect(internal.status).toBe(200);

    await createUser("comment.teacher", "teacher");
    const teacherCookie = await login("comment.teacher", "Round3Test2026!");

    const teacherView = await api("GET", `/api/inventory/items/${itemId}`, undefined, teacherCookie);
    expect(teacherView.status).toBe(200);
    expect(teacherView.data.comments.some((comment: any) => comment.body === "Nur für das Team")).toBe(false);

    const teacherComment = await api(
      "POST",
      `/api/inventory/items/${itemId}/comments`,
      { body: "Öffentlicher Hinweis", internal: true },
      teacherCookie,
    );
    expect(teacherComment.status).toBe(200);

    const adminView = await api("GET", `/api/inventory/items/${itemId}`);
    const stored = adminView.data.comments.find((comment: any) => comment.body === "Öffentlicher Hinweis");
    expect(stored).toBeTruthy();
    expect(stored.internal).toBe(0);
  });

  test("storages in use by consumables are protected and adjustments record real deltas", async () => {
    const storage = await api("POST", "/api/inventory/storages", { building: "Testgebäude", room: "R1" });
    expect(storage.status).toBe(201);
    const storageId = storage.data.id;

    const consumable = await api("POST", "/api/inventory/consumables", {
      name: "Kabelbinder",
      qty: 5,
      min_qty: 1,
      storage_id: storageId,
    });
    expect(consumable.status).toBe(201);

    const removeStorage = await api("DELETE", `/api/inventory/storages/${storageId}`);
    expect(removeStorage.status).toBe(409);

    const negativeCreate = await api("POST", "/api/inventory/consumables", {
      name: "Negativbestand",
      qty: -10,
    });
    expect(negativeCreate.status).toBe(201);

    const listBefore = await api("GET", "/api/inventory/consumables");
    expect(listBefore.data.consumables.find((row: any) => row.id === negativeCreate.data.id).qty).toBe(0);

    const adjust = await api("POST", `/api/inventory/consumables/${consumable.data.id}/adjust`, { delta: -999 });
    expect(adjust.status).toBe(200);
    expect(adjust.data.qty).toBe(0);

    const listAfter = await api("GET", "/api/inventory/consumables");
    const row = listAfter.data.consumables.find((entry: any) => entry.id === consumable.data.id);
    expect(row.qty).toBe(0);
    const move = listAfter.data.moves.find((entry: any) => entry.consumable_id === consumable.data.id && entry.delta < 0);
    expect(move).toBeTruthy();
    expect(move.delta).toBe(-5);
  });

  test("ticket reopen clears resolved and closed timestamps", async () => {
    const tickets = await api("GET", "/api/tickets");
    const category = (tickets.data.categories || []).find((entry: any) => entry.enabled && !entry.requires_room) || tickets.data.categories?.[0];
    expect(category).toBeTruthy();
    const created = await api("POST", "/api/tickets", {
      category: category.key,
      title: "Wiedereröffnungstest",
      description: "Ein ausreichend langer Beschreibungstext für den Test.",
    });
    expect(created.status).toBe(201);
    const ticketId = created.data.id;

    const resolved = await api("PATCH", `/api/tickets/${ticketId}`, { status: "resolved", resolution: "Erledigt" });
    expect(resolved.status).toBe(200);
    expect(resolved.data.ticket.resolved_at).toBeTruthy();

    const closed = await api("PATCH", `/api/tickets/${ticketId}`, { status: "closed" });
    expect(closed.status).toBe(200);
    expect(closed.data.ticket.closed_at).toBeTruthy();

    const reopened = await api("PATCH", `/api/tickets/${ticketId}`, { status: "open" });
    expect(reopened.status).toBe(200);
    expect(reopened.data.ticket.resolved_at).toBeNull();
    expect(reopened.data.ticket.closed_at).toBeNull();
  });

  test("event detail hides staff email and event task dependencies reject cycles", async () => {
    const starts = Date.now() + 3 * 86400000;
    const event = await api("POST", "/api/events", {
      title: "Zyklustest",
      starts_at: starts,
      ends_at: starts + 3600000,
    });
    expect(event.status).toBe(201);
    const eventId = event.data.id;

    const first = await api("POST", `/api/events/${eventId}/tasks`, { title: "Aufgabe A" });
    expect(first.status).toBe(201);
    const second = await api("POST", `/api/events/${eventId}/tasks`, { title: "Aufgabe B", depends_on_id: first.data.id });
    expect(second.status).toBe(201);

    const cycle = await api("PATCH", `/api/events/${eventId}/tasks/${first.data.id}`, {
      depends_on_id: second.data.id,
    });
    expect(cycle.status).toBe(409);

    const crew = await api("POST", `/api/events/${eventId}/crew`, {
      name: "Crew Test",
      phone: "012345",
      email: "crew@test.local",
      starts_at: starts,
      ends_at: starts + 3600000,
    });
    expect(crew.status).toBe(201);

    await createUser("event.teacher", "teacher");
    const teacherCookie = await login("event.teacher", "Round3Test2026!");
    const detail = await api("GET", `/api/events/${eventId}`, undefined, teacherCookie);
    expect(detail.status).toBe(200);
    expect(detail.data.staff.length).toBeGreaterThan(0);
    expect(detail.data.staff.every((member: any) => !("email" in member))).toBe(true);
    expect(detail.data.event.crew.length).toBeGreaterThan(0);
    expect(detail.data.event.crew.every((member: any) => !("email" in member) && !("phone" in member))).toBe(true);

    const report = await api("GET", `/api/events/${eventId}/report`, undefined, teacherCookie);
    expect(report.status).toBe(200);
    expect(report.data.event.crew.every((member: any) => !("email" in member) && !("phone" in member))).toBe(true);

    const noInventoryId = await createUser("event.noinv", "teacher", { denied_permissions: ["inventory.view"] });
    expect(noInventoryId).toBeTruthy();
    const noInventoryCookie = await login("event.noinv", "Round3Test2026!");
    const scoped = await api("GET", `/api/events/${eventId}`, undefined, noInventoryCookie);
    expect(scoped.status).toBe(200);
    expect(scoped.data.event.equipment).toEqual([]);
    expect(scoped.data.event.materials).toEqual([]);
    expect(scoped.data.items).toEqual([]);
  });

  test("task hierarchy rejects cycles and board moves repair the column", async () => {
    const project = await api("POST", "/api/tasks/projects", { name: "Sicherheitsprojekt" });
    expect(project.status).toBe(201);
    const projectId = project.data.id;

    const parent = await api("POST", "/api/tasks", { project_id: projectId, title: "Elternaufgabe" });
    expect(parent.status).toBe(201);
    const child = await api("POST", "/api/tasks", {
      project_id: projectId,
      title: "Unteraufgabe",
      parent_id: parent.data.id,
    });
    expect(child.status).toBe(201);

    const cycle = await api("PATCH", `/api/tasks/${parent.data.id}`, { parent_id: child.data.id });
    expect(cycle.status).toBe(400);

    const board = await api("POST", `/api/tasks/projects/${projectId}/boards`, { name: "Zweitboard" });
    expect(board.status).toBe(201);
    const before = await api("GET", `/api/tasks/${parent.data.id}`);
    expect(before.status).toBe(200);
    const moved = await api("PATCH", `/api/tasks/${parent.data.id}`, { board_id: board.data.id });
    expect(moved.status).toBe(200);
    const after = await api("GET", `/api/tasks/${parent.data.id}`);
    expect(after.data.task.board_id).toBe(board.data.id);
    expect(after.data.task.column_id).not.toBe(before.data.task.column_id);
  });

  test("loan approval validates windows and item state", async () => {
    const item = await api("POST", "/api/inventory/items", { name: "Ausleihprojektor", category: "Beamer" });
    expect(item.status).toBe(201);
    const itemId = item.data.item.id;

    await createUser("loan.teacher", "teacher");
    const teacherCookie = await login("loan.teacher", "Round3Test2026!");
    const starts = Date.now() + 86400000;
    const requested = await api(
      "POST",
      "/api/lending/loans",
      { items: [itemId], starts_at: starts, due_at: starts + 3600000 },
      teacherCookie,
    );
    expect(requested.status).toBe(201);
    const loanId = requested.data.loan.id;

    const badWindow = await api("POST", `/api/lending/loans/${loanId}/approve`, { due_at: starts });
    expect(badWindow.status).toBe(400);

    const maintenance = await api("PATCH", `/api/inventory/items/${itemId}`, { status: "maintenance" });
    expect(maintenance.status).toBe(200);
    const unavailable = await api("POST", `/api/lending/loans/${loanId}/approve`, { due_at: starts + 7200000 });
    expect(unavailable.status).toBe(409);
  });

  test("printer listings hide tokens and heartbeats cannot advance foreign jobs", async () => {
    const first = await api("POST", "/api/printers", { name: "Drucker Eins", bed: "220x220x250" });
    expect(first.status).toBe(201);
    const second = await api("POST", "/api/printers", { name: "Drucker Zwei", bed: "220x220x250" });
    expect(second.status).toBe(201);

    const printers = await api("GET", "/api/printers");
    expect(printers.status).toBe(200);
    expect(printers.data.printers.every((printer: any) => !("api_token" in printer))).toBe(true);

    const stl = `solid cube
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 10 0 0
vertex 0 10 0
endloop
endfacet
endsolid cube
`;
    const form = new FormData();
    form.append("title", "Testwürfel");
    form.append("layer_height", "99");
    form.append("file", new File([stl], "cube.stl", { type: "model/stl" }));
    const upload = await fetch(`${base}/api/prints`, {
      method: "POST",
      headers: { origin: base, cookie: adminCookie },
      body: form,
    });
    const uploaded: any = await upload.json();
    expect(upload.status).toBe(201);
    expect(uploaded.job.layer_height).toBeLessThanOrEqual(1.2);
    const jobId = uploaded.id;

    const approved = await api("POST", `/api/prints/${jobId}/approve`, { grams: 25 });
    expect(approved.status).toBe(200);
    const started = await api("POST", `/api/prints/${jobId}/start`, { printer_id: first.data.id });
    expect(started.status).toBe(200);

    const heartbeat = await fetch(`${base}/api/printer/heartbeat`, {
      method: "POST",
      headers: { origin: base, "content-type": "application/json", "x-printer-token": second.data.token },
      body: JSON.stringify({ job_id: jobId, progress: 50, status: "printing" }),
    });
    const heartbeatData: any = await heartbeat.json();
    expect(heartbeat.status).toBe(200);
    expect(heartbeatData.job).toBeNull();

    const job = await api("GET", `/api/prints/${jobId}`);
    expect(job.status).toBe(200);
    expect(job.data.job.progress).toBe(0);

    await createUser("print.teacher", "teacher");
    const printCookie = await login("print.teacher", "Round3Test2026!");
    const ownList = await api("GET", "/api/prints", undefined, printCookie);
    expect(ownList.status).toBe(200);
    expect(ownList.data.jobs).toEqual([]);
    expect(ownList.data.filament_transactions).toEqual([]);
    const visiblePrinter = ownList.data.printers.find((printer: any) => printer.id === first.data.id);
    expect(visiblePrinter).toBeTruthy();
    expect(visiblePrinter.job_title ?? null).toBeNull();
  });

  test("malformed session cookies are ignored instead of failing the request", async () => {
    const response = await fetch(`${base}/api/auth/sessions`, {
      headers: { cookie: "tec_session=%E0%A4%A", origin: base },
    });
    expect(response.status).toBe(401);
  });
});
