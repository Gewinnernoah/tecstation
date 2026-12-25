import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessPreviewHtml } from "../src/web/js/views/admin.js";
import { PERMISSIONS } from "../src/server/defaults";

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-access-preview-"));
const pluginsDir = join(dataDir, "plugins");
const port = 27000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";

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

function seedPluginFolder() {
  const dir = join(pluginsDir, "preview-helper");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      id: "preview-helper",
      name: "Vorschau-Helfer",
      version: "1.0.0",
      description: "Test-Erweiterung für die Rechte-Vorschau",
      author: "TEC Test",
      permission: "authenticated",
      client: "client.js",
    }),
  );
  writeFileSync(
    join(dir, "client.js"),
    `export default function register(host) {
      host.registerNav({ label: "Vorschau-Helfer", icon: "star" });
      host.registerPage({ title: "Vorschau-Helfer", load: async () => ({}), render: () => "<div>Vorschau-Helfer</div>" });
    }\n`,
  );
}

let teacherId = "";
let plainTeacherId = "";
let staffManagerId = "";
let adminId = "";
const teacherPassword = "PreviewTeacher2026!";
const plainPassword = "PreviewPlain2026!";
const managerPassword = "PreviewManager2026!";

beforeAll(async () => {
  seedPluginFolder();
  server = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "production",
      TEC_DATA_DIR: dataDir,
      TEC_PLUGIN_DIR: pluginsDir,
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "",
      TEC_PLUGIN_UPDATE_CHECK_MINUTES: "0",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* starting */
    }
    await Bun.sleep(150);
  }
  const setup = await fetch(`${base}/api/setup`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({
      username: "preview.admin",
      display_name: "Preview Admin",
      password: "PreviewAdmin2026!",
      school_name: "Testschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    }),
  });
  expect(setup.status).toBe(200);
  adminCookie = sessionCookie(setup);
  expect(adminCookie).toContain("tec_session=");

  const users = await call("GET", "/api/admin/users", undefined, adminCookie);
  expect(users.status).toBe(200);
  adminId = users.data.users.find((entry: any) => entry.username === "preview.admin").id;
  expect(users.data.meta ?? users.data.users.length).toBeGreaterThan(0);

  const meta = await call("GET", "/api/admin/meta", undefined, adminCookie);
  expect(meta.status).toBe(200);
  expect(meta.data.permissions).toContain("plugin.preview-helper.use");

  const preset = await call(
    "POST",
    "/api/admin/permission-presets",
    {
      name: "Preview-Gruppe",
      description: "Gruppe für die Rechte-Vorschau",
      permissions: ["inventory.audit", "events.manage"],
    },
    adminCookie,
  );
  expect(preset.status).toBe(201);
  const presetId = preset.data.preset.id;

  const teacher = await call(
    "POST",
    "/api/admin/users",
    {
      username: "preview.teacher",
      display_name: "Preview Teacher",
      role: "teacher",
      password: teacherPassword,
      must_change_password: false,
      permissions: ["tickets.view", "plugin.preview-helper.use"],
      denied_permissions: ["lending.request"],
      permission_preset_ids: [presetId],
    },
    adminCookie,
  );
  expect(teacher.status).toBe(201);
  teacherId = teacher.data.id;

  const plain = await call(
    "POST",
    "/api/admin/users",
    {
      username: "preview.plain",
      display_name: "Preview Plain",
      role: "teacher",
      password: plainPassword,
      must_change_password: false,
    },
    adminCookie,
  );
  expect(plain.status).toBe(201);
  plainTeacherId = plain.data.id;

  const manager = await call(
    "POST",
    "/api/admin/users",
    {
      username: "preview.manager",
      display_name: "Preview Manager",
      role: "staff",
      password: managerPassword,
      must_change_password: false,
      permissions: [
        "users.manage",
        "inventory.audit",
        "events.manage",
        "tickets.view",
        "plugin.preview-helper.use",
      ],
    },
    adminCookie,
  );
  expect(manager.status).toBe(201);
  staffManagerId = manager.data.id;
});

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already finished */
  }
  rmSync(dataDir, { recursive: true, force: true });
});

describe("access preview for user administration", () => {
  test("admin preview explains role, group, extra and denied permissions plus pages and actions", async () => {
    const preview = await call("GET", `/api/admin/users/${teacherId}/access-preview`, undefined, adminCookie);
    expect(preview.status).toBe(200);
    const data = preview.data;
    expect(data.user).toMatchObject({
      id: teacherId,
      username: "preview.teacher",
      display_name: "Preview Teacher",
      role: "teacher",
      role_label: "Lehrkraft",
      active: true,
    });
    expect(JSON.stringify(data)).not.toContain("password_hash");
    expect(JSON.stringify(data)).not.toContain("passwordHash");

    expect(data.role.permissions).toContain("inventory.view");
    expect(data.role.permissions).toContain("lending.request");
    expect(data.groups).toEqual([
      expect.objectContaining({
        name: "Preview-Gruppe",
        permissions: expect.arrayContaining(["inventory.audit", "events.manage"]),
      }),
    ]);
    expect(data.extra_permissions).toEqual(expect.arrayContaining(["tickets.view", "plugin.preview-helper.use"]));
    expect(data.denied_permissions).toContain("lending.request");

    const detail = (permission: string) => data.permission_details.find((entry: any) => entry.permission === permission);
    expect(detail("inventory.view")).toMatchObject({
      effective: true,
      denied: false,
      reasons: expect.arrayContaining(["Rolle: Lehrkraft"]),
    });
    expect(detail("inventory.audit")).toMatchObject({
      effective: true,
      granted_by: ["Gruppe „Preview-Gruppe“"],
    });
    expect(detail("tickets.view")).toMatchObject({
      effective: true,
      granted_by: ["Zusatzrecht"],
    });
    expect(detail("lending.request")).toMatchObject({
      effective: false,
      denied: true,
      granted_by: ["Rolle: Lehrkraft"],
      denied_by: ["Verbot: ausdrücklich entzogen"],
    });
    expect(detail("lending.request").reasons.join(" ")).toContain("Verbot");
    expect(detail("prints.request")).toMatchObject({
      effective: true,
      granted_by: ["Rolle: Lehrkraft"],
    });
    expect(data.effective_permissions).toContain("inventory.audit");
    expect(data.effective_permissions).toContain("tickets.view");
    expect(data.effective_permissions).toContain("plugin.preview-helper.use");
    expect(data.effective_permissions).not.toContain("lending.request");
    expect(data.effective_permissions).not.toContain("inventory.manage");

    const page = (path: string) => data.pages.find((entry: any) => entry.path === path);
    expect(page("/calendar")).toMatchObject({ visible: true });
    expect(page("/calendar").reasons.join(" ")).toContain("Rolle: Lehrkraft");
    expect(page("/inventory")).toMatchObject({ visible: false });
    expect(page("/inventory").hidden_reason).toContain("ausgeblendet");
    expect(page("/my-day").visible).toBe(false);
    expect(page("/loans")).toMatchObject({ visible: false });
    expect(page("/loans").hidden_reason).toContain("lending.request");
    expect(page("/loans").hidden_reason).toContain("Verbot");
    expect(page("/inventory/repairs")).toMatchObject({ visible: false });
    expect(page("/inventory/repairs").hidden_reason).toContain("inventory.manage");
    expect(page("/admin/users").visible).toBe(false);
    expect(page("/dashboard").visible).toBe(true);
    expect(page("/analytics").visible).toBe(false);
    expect(page("/analytics").hidden_reason).toContain("Administrator");
    expect(data.visible_pages.every((entry: any) => entry.visible)).toBe(true);
    expect(data.hidden_pages.every((entry: any) => !entry.visible)).toBe(true);
    expect(data.summary.visible_page_count).toBe(data.visible_pages.length);
    expect(data.summary.hidden_page_count).toBe(data.hidden_pages.length);

    const action = (id: string) => data.actions.find((entry: any) => entry.id === id);
    expect(action("inventory.audit")).toMatchObject({ visible: true });
    expect(action("inventory.audit").reasons.join(" ")).toContain("Preview-Gruppe");
    expect(action("tickets.create")).toMatchObject({ visible: true });
    expect(action("tickets.create").reasons.join(" ")).toContain("Zusatzrecht");
    expect(action("loans.request")).toMatchObject({ visible: false });
    expect(action("loans.request").hidden_reason).toContain("Verbot");
    expect(action("inventory.edit")).toMatchObject({ visible: false });
    expect(action("inventory.edit").hidden_reason).toContain("inventory.manage");
    expect(data.visible_actions.every((entry: any) => entry.visible)).toBe(true);
    expect(data.hidden_actions.every((entry: any) => !entry.visible)).toBe(true);

    const pluginPage = page("/plugins/preview-helper");
    expect(pluginPage).toMatchObject({ visible: true, kind: "plugin", plugin_id: "preview-helper" });
    expect(pluginPage.group).toBe("Erweiterungen");
    expect(pluginPage.reasons.join(" ")).toContain("Zusatzrecht");
    expect(action("plugin.preview-helper.use")).toMatchObject({ visible: true, kind: "plugin" });
  });

  test("admin preview lists every permission with reason Administrator and hides nothing", async () => {
    const preview = await call("GET", `/api/admin/users/${adminId}/access-preview`, undefined, adminCookie);
    expect(preview.status).toBe(200);
    for (const permission of PERMISSIONS) {
      const detail = preview.data.permission_details.find((entry: any) => entry.permission === permission);
      expect(detail).toMatchObject({
        effective: true,
        admin: true,
        granted_by: ["Administrator"],
        reasons: ["Administrator"],
      });
    }
    const pluginDetail = preview.data.permission_details.find((entry: any) => entry.permission === "plugin.preview-helper.use");
    expect(pluginDetail).toMatchObject({ effective: true, reasons: ["Administrator"] });
    expect(preview.data.hidden_pages).toEqual([]);
    expect(preview.data.pages.every((entry: any) => entry.visible)).toBe(true);
    const analytics = preview.data.pages.find((entry: any) => entry.path === "/analytics");
    expect(analytics.reasons).toContain("Administrator");
    const pluginPage = preview.data.pages.find((entry: any) => entry.path === "/plugins/preview-helper");
    expect(pluginPage.visible).toBe(true);
  });

  test("plain teacher sees the plugin page listed as hidden with the missing extension permission", async () => {
    const preview = await call("GET", `/api/admin/users/${plainTeacherId}/access-preview`, undefined, adminCookie);
    expect(preview.status).toBe(200);
    const pluginPage = preview.data.pages.find((entry: any) => entry.path === "/plugins/preview-helper");
    expect(pluginPage.visible).toBe(false);
    expect(pluginPage.hidden_reason).toContain("plugin.preview-helper.use");
    expect(pluginPage.hidden_reason).toContain("Fehlende Berechtigung");
    expect(preview.data.effective_permissions).not.toContain("plugin.preview-helper.use");
    expect(preview.data.actions.find((entry: any) => entry.id === "plugin.preview-helper.use").visible).toBe(false);
  });

  test("staff with users.manage can open the preview for a manageable teacher", async () => {
    const login = await call("POST", "/api/auth/login", { username: "preview.manager", password: managerPassword }, "");
    expect(login.status).toBe(200);
    const managerCookie = login.headers.get("set-cookie")?.split(";", 1)[0] || "";
    expect(managerCookie).toContain("tec_session=");
    const preview = await call("GET", `/api/admin/users/${teacherId}/access-preview`, undefined, managerCookie);
    expect(preview.status).toBe(200);
    expect(preview.data.user.id).toBe(teacherId);
    const own = await call("GET", `/api/admin/users/${staffManagerId}/access-preview`, undefined, adminCookie);
    expect(own.status).toBe(200);
    expect(own.data.extra_permissions).toContain("users.manage");
  });

  test("teacher is rejected with 403 and unknown users return 404", async () => {
    const login = await call("POST", "/api/auth/login", { username: "preview.teacher", password: teacherPassword }, "");
    expect(login.status).toBe(200);
    const teacherCookie = login.headers.get("set-cookie")?.split(";", 1)[0] || "";
    expect(teacherCookie).toContain("tec_session=");
    const forbidden = await call("GET", `/api/admin/users/${plainTeacherId}/access-preview`, undefined, teacherCookie);
    expect(forbidden.status).toBe(403);
    expect(forbidden.data.code).toBe("FORBIDDEN");

    const missing = await call("GET", "/api/admin/users/does-not-exist/access-preview", undefined, adminCookie);
    expect(missing.status).toBe(404);
    expect(missing.data.code).toBe("NOT_FOUND");

    const anonymous = await call("GET", `/api/admin/users/${teacherId}/access-preview`);
    expect(anonymous.status).toBe(401);
  });

  test("preview HTML escapes names, labels and reasons", () => {
    const html = accessPreviewHtml({
      user: { display_name: "<img src=x onerror=alert(1)>", username: "evil", role: "teacher", active: true },
      role: { label: "<b>Rolle</b>", permissions: ["inventory.view"] },
      groups: [{ id: "g1", name: "<script>alert(1)</script>", permissions: ["inventory.audit"] }],
      extra_permissions: ["tickets.view"],
      denied_permissions: ["lending.request"],
      effective_permissions: ["inventory.view"],
      permission_labels: { "inventory.view": "<i>Inventar</i>" },
      permission_details: [
        {
          permission: "lending.request",
          label: "Reservieren <u>gesperrt</u>",
          effective: false,
          denied: true,
          granted_by: ["Rolle: Lehrkraft"],
          reasons: ["Verbot: <script>alert(1)</script>"],
        },
      ],
      pages: [
        {
          path: "/dashboard",
          label: "<svg onload=alert(1)>",
          group: "<b>Gruppe</b>",
          visible: true,
          reasons: ["<script>Grund</script>"],
        },
      ],
      visible_pages: [
        {
          path: "/dashboard",
          label: "<svg onload=alert(1)>",
          group: "<b>Gruppe</b>",
          visible: true,
          reasons: ["<script>Grund</script>"],
        },
      ],
      hidden_pages: [],
      actions: [],
      visible_actions: [
        {
          id: "test",
          area: "<b>Bereich</b>",
          label: "<img src=x onerror=alert(1)>",
          visible: true,
          reasons: ["<script>Grund</script>"],
        },
      ],
      hidden_actions: [],
    });
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<svg onload");
    expect(html).not.toContain("<b>Gruppe</b>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;Gruppe&lt;/b&gt;");
    expect(html).toContain("Verbot:");
  });
});
