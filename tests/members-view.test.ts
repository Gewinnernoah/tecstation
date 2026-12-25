import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PERMISSIONS, PERMISSION_PRESETS, ROLE_PERMISSIONS } from "../src/server/defaults";

/**
 * "Räume & Plan" and the e-mail line on the account page belong to the
 * members area (members.view). Network monitoring stays on monitoring.view.
 */

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-members-view-"));
const port = 27200 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let plainCookie = "";
let memberCookie = "";
let staffCookie = "";
let roomId = "";
let planFile = "";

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

async function createUser(body: Record<string, any>) {
  const result = await call("POST", "/api/admin/users", {
    must_change_password: false,
    ...body,
  }, adminCookie);
  expect(result.status).toBe(201);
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
      username: "members.admin",
      display_name: "Members Admin",
      password: "MembersAdminTest2026!",
      school_name: "Testschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    }),
  });
  expect(setup.status).toBe(200);
  adminCookie = sessionCookie(setup);
  expect(adminCookie).toContain("tec_session=");

  await createUser({
    username: "teacher.plain",
    display_name: "Lehrkraft Ohne",
    role: "teacher",
    password: "TeacherPlain2026!",
    email: "plain@example.test",
  });
  await createUser({
    username: "teacher.member",
    display_name: "Lehrkraft Mitglied",
    role: "teacher",
    password: "TeacherMember2026!",
    email: "member@example.test",
    permissions: ["members.view"],
  });
  await createUser({
    username: "staff.member",
    display_name: "Ausleihteam",
    role: "staff",
    password: "StaffMember2026!",
    email: "staff@example.test",
  });
  plainCookie = await login("teacher.plain", "TeacherPlain2026!");
  memberCookie = await login("teacher.member", "TeacherMember2026!");
  staffCookie = await login("staff.member", "StaffMember2026!");

  const room = await call("POST", "/api/rooms", { name: "Mitgliederraum", building: "Hauptbau", floor: "EG" }, adminCookie);
  expect(room.status).toBe(201);
  roomId = room.data.id;

  const form = new FormData();
  form.append("floor", "eg");
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=", "base64");
  form.append("plan", new File([bytes], "plan.png", { type: "image/png" }));
  const upload = await fetch(`${base}/api/facilities/plan`, {
    method: "POST",
    headers: { origin: base, cookie: adminCookie },
    body: form,
  });
  expect(upload.status).toBe(200);
  const planData = await upload.json();
  expect(planData.plan).toBeTruthy();
  const plan = await call("GET", "/api/facilities/plan", undefined, adminCookie);
  planFile = plan.data.plans.find((entry: any) => entry.key === "eg")?.url || "";
  expect(planFile).toStartWith("/files/uploads/plan/");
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

describe("members.view permission", () => {
  test("defines members.view for staff and the Hausmeister preset only", () => {
    expect(PERMISSIONS).toContain("members.view");
    expect(ROLE_PERMISSIONS.staff).toContain("members.view");
    expect(ROLE_PERMISSIONS.teacher).not.toContain("members.view");
    expect(ROLE_PERMISSIONS.student).not.toContain("members.view");
    expect(PERMISSION_PRESETS.find((preset) => preset.name === "Hausmeister")?.permissions).toContain("members.view");
    expect(PERMISSION_PRESETS.find((preset) => preset.name === "Medien-Scouts")?.permissions).not.toContain("members.view");
  });

  test("hides e-mail, rooms, plan and room files without members.view", async () => {
    const me = await call("GET", "/api/auth/me", undefined, plainCookie);
    expect(me.status).toBe(200);
    expect(me.data.user.email).toBeNull();

    for (const path of [
      "/api/rooms",
      `/api/rooms/${roomId}`,
      `/api/rooms/${roomId}/qr.svg`,
      "/api/facilities/plan",
      "/api/facilities/heatmap",
    ]) {
      const result = await call("GET", path, undefined, plainCookie);
      expect(result.status).toBe(403);
    }

    const search = await call("GET", "/api/search?q=Mitgliederraum", undefined, plainCookie);
    expect(search.status).toBe(200);
    expect(search.data.results.rooms).toEqual([]);

    const refs = await call("GET", "/api/refs", undefined, plainCookie);
    expect(refs.status).toBe(200);
    const refRoom = refs.data.rooms.find((room: any) => room.id === roomId);
    expect(refRoom).toBeTruthy();
    expect(refRoom.plan_x).toBeNull();
    expect(refRoom.plan_y).toBeNull();

    const file = await fetch(base + planFile, { headers: { cookie: plainCookie } });
    expect([403, 404]).toContain(file.status);
  });

  test("opens rooms and plan, own e-mail and room files with members.view", async () => {
    const me = await call("GET", "/api/auth/me", undefined, memberCookie);
    expect(me.status).toBe(200);
    expect(me.data.user.email).toBe("member@example.test");

    for (const path of [
      "/api/rooms",
      `/api/rooms/${roomId}`,
      `/api/rooms/${roomId}/qr.svg`,
      "/api/facilities/plan",
      "/api/facilities/heatmap",
    ]) {
      const result = await call("GET", path, undefined, memberCookie);
      expect(result.status).toBe(200);
    }

    const search = await call("GET", "/api/search?q=Mitgliederraum", undefined, memberCookie);
    expect(search.status).toBe(200);
    expect(search.data.results.rooms.some((room: any) => room.id === roomId)).toBe(true);

    const file = await fetch(base + planFile, { headers: { cookie: memberCookie } });
    expect(file.status).toBe(200);

    const monitor = await call("GET", "/api/facilities/monitor", undefined, memberCookie);
    expect(monitor.status).toBe(403);
    const createRoom = await call("POST", "/api/rooms", { name: "Verboten" }, memberCookie);
    expect(createRoom.status).toBe(403);
  });

  test("protects default plan images under /assets/plans with members.view", async () => {
    const anonymous = await fetch(`${base}/assets/plans/erdgeschoss.webp`);
    expect(anonymous.status).toBe(401);
    const plain = await fetch(`${base}/assets/plans/erdgeschoss.webp`, { headers: { cookie: plainCookie } });
    expect(plain.status).toBe(404);
    const member = await fetch(`${base}/assets/plans/erdgeschoss.webp`, { headers: { cookie: memberCookie } });
    expect(member.status).toBe(200);
    expect(member.headers.get("content-type")).toContain("image/webp");
  });

  test("keeps members.view and network monitoring in the staff role", async () => {
    const me = await call("GET", "/api/auth/me", undefined, staffCookie);
    expect(me.status).toBe(200);
    expect(me.data.user.email).toBe("staff@example.test");
    expect(me.data.user.permissions).toContain("members.view");

    const rooms = await call("GET", "/api/rooms", undefined, staffCookie);
    expect(rooms.status).toBe(200);
    const monitor = await call("GET", "/api/facilities/monitor", undefined, staffCookie);
    expect(monitor.status).toBe(200);
    const file = await fetch(base + planFile, { headers: { cookie: staffCookie } });
    expect(file.status).toBe(200);
  });
});
