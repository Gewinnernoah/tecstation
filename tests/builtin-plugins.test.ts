import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { constants, createDecipheriv, generateKeyPairSync, publicEncrypt, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildPlugins } from "../tools/build-plugins";

/**
 * Integration test for the bundled example plugins in tools/plugin-src:
 * packaging, automatic installation from the plugin folder, API routes,
 * permissions and client-side rendering with escaped output.
 */

const root = join(import.meta.dir, "..");
const baseTemp = mkdtempSync(join(tmpdir(), "tec-builtin-plugins-"));
const dataDir = join(baseTemp, "data");
const pluginsDir = join(dataDir, "plugins");
let port = 0;
let base = "";
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let staffCookie = "";
let teacherCookie = "";
let noInventoryCookie = "";
let vaultViewCookie = "";
let defaultCookie = "";
const ALL_PLUGIN_PERMISSIONS = [
  "3d-print",
  "baukasten",
  "checklists",
  "consumable-orders",
  "duty-roster",
  "email-notify",
  "equipment-licenses",
  "erklaerung",
  "events",
  "maintenance-board",
  "network-diagnostics",
  "password-manager",
  "shift-handover",
  "stashcat",
  "today-overview",
].map((id) => `plugin.${id}.use`);

type ApiResult = { status: number; data: any; headers: Headers };

async function call(method: string, path: string, body?: any, cookie = adminCookie): Promise<ApiResult> {
  const headers: Record<string, string> = { origin: base };
  if (cookie) headers.cookie = cookie;
  let payload: any;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(base + path, { method, headers, body: payload });
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json() : await response.text();
  return { status: response.status, data, headers: response.headers };
}

async function login(username: string, password: string): Promise<string> {
  const result = await call("POST", "/api/auth/login", { username, password }, "");
  expect(result.status).toBe(200);
  const cookie = result.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(cookie).toContain("tec_session=");
  return cookie;
}

async function createUser(username: string, extra: Record<string, any> = {}): Promise<void> {
  const created = await call("POST", "/api/admin/users", {
    username,
    display_name: username,
    password: "PluginUser2026!",
    role: "teacher",
    must_change_password: false,
    ...extra,
  });
  expect(created.status).toBe(201);
}

async function loadClientModule(dir: string, pluginId: string, cookie: string) {
  const module: any = await import(pathToFileURL(join(root, "tools", "plugin-src", dir, "client.js")).href);
  const pages: any[] = [];
  const navs: any[] = [];
  const prefix = `/api/plugins/${pluginId}`;
  const apiClient = {
    get: (path: string) => call("GET", prefix + path, undefined, cookie).then(unwrap),
    post: (path: string, body: any) => call("POST", prefix + path, body, cookie).then(unwrap),
    patch: (path: string, body: any) => call("PATCH", prefix + path, body, cookie).then(unwrap),
    put: (path: string, body: any) => call("PUT", prefix + path, body, cookie).then(unwrap),
    del: (path: string, body?: any) => call("DELETE", prefix + path, body, cookie).then(unwrap),
  };
  const printed: { title: string; body: string; options: any }[] = [];
  const host = {
    plugin: { id: pluginId, name: pluginId, version: "1.0.0", description: "", author: "TEC Station", permission: "" },
    api: apiClient,
    esc: (value: any) =>
      String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;"),
    toast: () => undefined,
    printDocument: (title: string, body: string, options?: any) => printed.push({ title, body, options }),
    navigate: () => undefined,
    assetUrl: (path: string) => `${prefix}/assets/${path}`,
    registerPage: (view: any) => pages.push(view),
    registerNav: (item: any) => navs.push(item),
  };
  await module.default(host);
  expect(pages).toHaveLength(dir === "today-overview" ? 2 : 1);
  return { page: pages[0], pages, nav: navs[0], navs, host, printed, module };
}

async function loadNetworkClient(cookie: string) {
  const tempDir = mkdtempSync(join(baseTemp, "network-client-"));
  const source = readFileSync(join(root, "tools", "plugin-src", "network-diagnostics", "client.js"), "utf8")
    .replace('from "/js/views/shared.js"', 'from "./views-shared.js"')
    .replace('from "/js/ui.js"', 'from "./ui.js"');
  const uiStub = [
    "export const esc = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;').replace(/'/g, '&#39;');",
    "export const badge = (label, tone) => '<span class=\"badge\">' + esc(label) + '</span>';",
    "export const emptyState = ({ title, text }) => '<div class=\"empty\"><h4>' + esc(title) + '</h4><p>' + esc(text) + '</p></div>';",
    "export const icon = (name) => '<svg data-icon=\"' + name + '\"></svg>';",
    "export const lineChart = () => '<div class=\"chart-stub\"></div>';",
    "export const fmtTime = (ts) => new Date(ts).toISOString().slice(11, 16);",
    "export const fmtDateTime = (ts) => new Date(ts).toISOString();",
    "export const timeAgo = () => 'vor kurzem';",
    "export const traffic = (level, label) => '<span class=\"traffic traffic--' + level + '\"></span>' + (label ? esc(label) : '');",
    "export const accentColor = () => '#5be3a6';",
  ].join("\n");
  const sharedStub = "export const pageHeader = ({ title = '', sub = '', actions = '' }) => '<div class=\"page-head\"><div class=\"page-title\">' + title + '</div><div class=\"page-sub\">' + sub + '</div><div class=\"page-actions\">' + actions + '</div></div>';";
  writeFileSync(join(tempDir, "client.mjs"), source);
  writeFileSync(join(tempDir, "ui.js"), uiStub);
  writeFileSync(join(tempDir, "views-shared.js"), sharedStub);
  const module: any = await import(pathToFileURL(join(tempDir, "client.mjs")).href);
  const pages: any[] = [];
  const navs: any[] = [];
  const host = {
    api: {
      get: (path: string) => call("GET", `/api/plugins/network-diagnostics${path}`, undefined, cookie).then(unwrap),
    },
    registerPage: (view: any) => pages.push(view),
    registerNav: (item: any) => navs.push(item),
  };
  module.default(host);
  expect(pages).toHaveLength(1);
  return { page: pages[0], nav: navs[0] };
}

async function loadPasswordClient(cookie: string) {
  const tempDir = mkdtempSync(join(baseTemp, "password-client-"));
  const source = readFileSync(join(root, "tools", "plugin-src", "password-manager", "client.js"), "utf8")
    .replace('from "/js/views/shared.js"', 'from "./views-shared.js"')
    .replace('from "/js/ui.js"', 'from "./ui.js"');
  const uiStub = [
    "export const esc = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\\\"/g, '&quot;').replace(/'/g, '&#39;');",
    "export const badge = (label, tone) => '<span class=\"badge\">' + esc(label) + '</span>';",
    "export const emptyState = ({ title, text }) => '<div class=\"empty\"><h4>' + esc(title) + '</h4><p>' + esc(text) + '</p></div>';",
    "export const icon = (name) => '<svg data-icon=\"' + name + '\"></svg>';",
    "export const fmtDateTime = (ts) => new Date(ts).toISOString();",
    "export const timeAgo = () => 'vor kurzem';",
    "export const confirmDialog = async () => false;",
    "export const handleFormError = async () => undefined;",
    "export const openModal = () => undefined;",
    "export const singleFlight = (fn) => fn;",
    "export const toast = () => undefined;",
    "export const withBusy = async (_target, fn) => fn();",
  ].join("\n");
  const sharedStub = "export const pageHeader = ({ title = '', sub = '', actions = '' }) => '<div class=\"page-head\"><div class=\"page-title\">' + title + '</div><div class=\"page-sub\">' + sub + '</div><div class=\"page-actions\">' + actions + '</div></div>';";
  writeFileSync(join(tempDir, "client.mjs"), source);
  writeFileSync(join(tempDir, "ui.js"), uiStub);
  writeFileSync(join(tempDir, "views-shared.js"), sharedStub);
  const module: any = await import(pathToFileURL(join(tempDir, "client.mjs")).href);
  const pages: any[] = [];
  const navs: any[] = [];
  const host = {
    plugin: { id: "password-manager", name: "Passwortmanager", version: "1.0.0", description: "", author: "TEC Station", permission: "passwords.view" },
    api: {
      get: (path: string) => call("GET", `/api/plugins/password-manager${path}`, undefined, cookie).then(unwrap),
    },
    assetUrl: (path: string) => `/api/plugins/password-manager/assets/${path}`,
    registerPage: (view: any) => pages.push(view),
    registerNav: (item: any) => navs.push(item),
  };
  module.default(host);
  expect(pages).toHaveLength(1);
  return { page: pages[0], nav: navs[0] };
}

function unwrap(result: ApiResult) {
  if (result.status >= 400) throw new Error(String(result.data?.error || "Fehler"));
  return result.data;
}

const pad2 = (value: number) => String(value).padStart(2, "0");
const localDateKey = (date: Date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
const addLocalDays = (key: string, days: number) => {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  date.setDate(date.getDate() + days);
  return localDateKey(date);
};
const localWeekStart = (key: string) => {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return localDateKey(date);
};

beforeAll(async () => {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") });
  port = Number(probe.port);
  probe.stop(true);
  base = `http://127.0.0.1:${port}`;
  mkdirSync(dataDir, { recursive: true });
  const built = buildPlugins(join(root, "tools", "plugin-src"), pluginsDir);
  expect(built.map((entry) => entry.id).sort()).toEqual([
    "3d-print",
    "baukasten",
    "checklists",
    "consumable-orders",
    "duty-roster",
    "email-notify",
    "equipment-licenses",
    "erklaerung",
    "events",
    "maintenance-board",
    "network-diagnostics",
    "password-manager",
    "shift-handover",
    "stashcat",
    "today-overview",
  ]);

  server = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "test",
      TEC_DATA_DIR: dataDir,
      TEC_PLUGIN_DIR: pluginsDir,
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "",
      TEC_PLUGIN_SCAN_SECONDS: "1",
      TEC_STASHCAT_PASSWORD: "stashcat-test-password",
      TEC_STASHCAT_ENCRYPTION_PASSWORD: "PluginStashcatKey2026!",
      TEC_SMTP_PASSWORD: "email-test-password",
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
      /* still starting */
    }
    await Bun.sleep(150);
  }
  if (!ready) {
    const stderr = server?.stderr ? await new Response(server.stderr as any).text().catch(() => "") : "";
    throw new Error(`Testserver nicht erreichbar: ${stderr.slice(-1000)}`);
  }

  const setup = await call(
    "POST",
    "/api/setup",
    {
      username: "plugin2.admin",
      display_name: "Plugin Admin",
      password: "PluginAdmin2026!",
      school_name: "Plugin Tests",
      timezone: "Europe/Berlin",
      load_demo: false,
    },
    "",
  );
  expect(setup.status).toBe(200);
  adminCookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";

  await createUser("plugin2.staff", { role: "staff", display_name: "TEC Team", permissions: ALL_PLUGIN_PERMISSIONS });
  staffCookie = await login("plugin2.staff", "PluginUser2026!");
  await createUser("plugin2.teacher", { permissions: ALL_PLUGIN_PERMISSIONS });
  teacherCookie = await login("plugin2.teacher", "PluginUser2026!");
  await createUser("plugin2.noinventory", { denied_permissions: ["inventory.view"], permissions: ALL_PLUGIN_PERMISSIONS });
  noInventoryCookie = await login("plugin2.noinventory", "PluginUser2026!");
  await createUser("plugin2.vaultview", { role: "staff", denied_permissions: ["passwords.manage"], permissions: ALL_PLUGIN_PERMISSIONS });
  vaultViewCookie = await login("plugin2.vaultview", "PluginUser2026!");
  await createUser("plugin2.default");
  defaultCookie = await login("plugin2.default", "PluginUser2026!");
}, 60_000);

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already finished */
  }
  try {
    rmSync(baseTemp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can briefly lock files */
  }
}, 30_000);

describe("bundled TEC Station plugins", () => {
  test("all bundled packages install from the plugin folder without errors", async () => {
    const status = await call("GET", "/api/plugins");
    expect(status.status).toBe(200);
    expect(status.data.failed_packages).toEqual([]);
    expect(status.data.load_errors).toEqual([]);
    const active = status.data.active as any[];
    expect(active.map((entry) => entry.id).sort()).toEqual([
      "3d-print",
      "baukasten",
      "checklists",
      "consumable-orders",
      "duty-roster",
      "email-notify",
      "equipment-licenses",
      "erklaerung",
      "events",
      "maintenance-board",
      "network-diagnostics",
      "password-manager",
      "shift-handover",
      "stashcat",
      "today-overview",
    ]);
    expect(active.every((entry) => entry.access_permission === `plugin.${entry.id}.use`)).toBe(true);
    const handover = active.find((entry) => entry.id === "shift-handover");
    expect(handover).toMatchObject({
      version: "1.0.0",
      permission: "authenticated",
      access_permission: "plugin.shift-handover.use",
      access_permission_label: "Erweiterung „Schichtübergabe“ nutzen",
      server_loaded: true,
      has_client: true,
    });
    const checklists = active.find((entry) => entry.id === "checklists");
    expect(checklists).toMatchObject({ version: "1.0.0", permission: "authenticated", server_loaded: true, has_client: true });
    const maintenance = active.find((entry) => entry.id === "maintenance-board");
    expect(maintenance).toMatchObject({ version: "1.0.0", permission: "inventory.view", server_loaded: false, has_client: true });
    const orders = active.find((entry) => entry.id === "consumable-orders");
    expect(orders).toMatchObject({
      version: "1.0.0",
      permission: "inventory.view",
      server_loaded: true,
      has_client: true,
    });
    const duty = active.find((entry) => entry.id === "duty-roster");
    expect(duty).toMatchObject({
      version: "1.0.0",
      permission: "authenticated",
      server_loaded: true,
      has_client: true,
    });
    const licenses = active.find((entry) => entry.id === "equipment-licenses");
    expect(licenses).toMatchObject({
      version: "1.0.0",
      permission: "inventory.view",
      server_loaded: true,
      has_client: true,
    });
    const events = active.find((entry) => entry.id === "events");
    expect(events).toMatchObject({
      version: "1.0.0",
      permission: "events.view",
      server_loaded: true,
      has_client: true,
    });
    const networkDiagnostics = active.find((entry) => entry.id === "network-diagnostics");
    expect(networkDiagnostics).toMatchObject({
      version: "1.0.0",
      permission: "monitoring.view",
      server_loaded: true,
      has_client: true,
    });
    const guide = active.find((entry) => entry.id === "erklaerung");
    expect(guide).toMatchObject({
      version: "1.0.0",
      permission: "authenticated",
      server_loaded: false,
      has_client: true,
    });
    const todayOverview = active.find((entry) => entry.id === "today-overview");
    expect(todayOverview).toMatchObject({
      version: "1.0.0",
      permission: "authenticated",
      server_loaded: true,
      has_client: true,
    });
    const passwordManager = active.find((entry) => entry.id === "password-manager");
    expect(passwordManager).toMatchObject({
      version: "1.0.0",
      permission: "passwords.view",
      server_loaded: true,
      has_client: true,
    });
    expect(readdirSync(pluginsDir).filter((name) => name.endsWith(".zip"))).toEqual([]);
    expect(existsSync(join(pluginsDir, "erklaerung", "plugin.json"))).toBe(true);
    expect(existsSync(join(pluginsDir, "installed"))).toBe(false);
  });

  test("explanation extension embeds the standalone HTML page", async () => {
    const loaded = await loadClientModule("erklaerung", "erklaerung", adminCookie);
    const html = loaded.page.render({});
    expect(html).toContain('id="erklaerung-frame"');
    expect(html).toContain('src="/api/plugins/erklaerung/assets/erklaerung.html"');
    expect(html).toContain("In neuem Tab öffnen");
    expect(html).toContain('id="erklaerung-print"');
    expect(loaded.nav).toMatchObject({ label: "Erklärung" });
    const doc = readFileSync(join(root, "tools", "plugin-src", "erklaerung", "erklaerung.html"), "utf8");
    expect(doc).toContain("<!doctype html>");
    expect(doc).not.toMatch(/<script|<link\b|\bsrc="https?:/i);
    const ids = new Set([...doc.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
    const anchors = [...doc.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
    expect(anchors.length).toBeGreaterThan(5);
    for (const anchor of anchors) expect(ids.has(anchor), `Anker #${anchor} fehlt`).toBe(true);
  });

  test("extensions are admin-only by default and grantable through their own permission", async () => {
    const defaultUi = await call("GET", "/api/plugins/ui", undefined, defaultCookie);
    expect(defaultUi.status).toBe(200);
    expect(defaultUi.data.plugins).toEqual([]);
    expect((await call("GET", "/api/plugins/erklaerung/client.js", undefined, defaultCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/erklaerung/assets/erklaerung.html", undefined, defaultCookie)).status).toBe(403);
    expect((await call("GET", "/api/auth/me", undefined, defaultCookie)).data.user.permissions).not.toContain("plugin.checklists.use");
    expect((await call("GET", "/api/plugins/checklists/client.js", undefined, defaultCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/checklists/lists", undefined, defaultCookie)).status).toBe(403);

    const adminMe = await call("GET", "/api/auth/me");
    expect(adminMe.data.user.permissions).toContain("plugin.checklists.use");
    expect(adminMe.data.user.permissions).toContain("plugin.events.use");

    const adminUi = await call("GET", "/api/plugins/ui");
    expect(adminUi.data.plugins.map((entry: any) => entry.id).sort()).toEqual(
      ["3d-print", "baukasten", "checklists", "consumable-orders", "duty-roster", "email-notify", "equipment-licenses", "erklaerung", "events", "maintenance-board", "network-diagnostics", "password-manager", "shift-handover", "stashcat", "today-overview"]
    );
    expect(adminUi.data.plugins.find((entry: any) => entry.id === "checklists")).toMatchObject({
      access_permission: "plugin.checklists.use",
      access_permission_label: "Erweiterung „Checklisten“ nutzen",
    });

    const meta = await call("GET", "/api/admin/meta");
    expect(meta.status).toBe(200);
    expect(meta.data.permissions).toContain("plugin.checklists.use");
    expect(meta.data.permission_labels["plugin.checklists.use"]).toBe("Erweiterung „Checklisten“ nutzen");
    const extensionGroup = meta.data.permission_groups.find((group: any) => group.label === "Erweiterungen");
    expect(extensionGroup?.permissions.slice().sort()).toEqual(ALL_PLUGIN_PERMISSIONS.slice().sort());

    const users = await call("GET", "/api/admin/users");
    const defaultUser = users.data.users.find((entry: any) => entry.username === "plugin2.default");
    expect(defaultUser).toBeTruthy();
    const patched = await call("PATCH", `/api/admin/users/${defaultUser.id}`, { permissions: ["plugin.checklists.use"] });
    expect(patched.status, JSON.stringify(patched.data)).toBe(200);
    expect((await call("GET", "/api/auth/me", undefined, defaultCookie)).data.user.permissions).toContain("plugin.checklists.use");

    const grantedUi = await call("GET", "/api/plugins/ui", undefined, defaultCookie);
    expect(grantedUi.data.plugins.map((entry: any) => entry.id)).toEqual(["checklists"]);
    expect((await call("GET", "/api/plugins/checklists/client.js", undefined, defaultCookie)).status).toBe(200);
    expect((await call("GET", "/api/plugins/checklists/lists", undefined, defaultCookie)).status).toBe(200);
    expect((await call("GET", "/api/plugins/shift-handover/client.js", undefined, defaultCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/shift-handover/notes", undefined, defaultCookie)).status).toBe(403);

    // The own permission alone is not enough when the manifest requires a core permission.
    const manifestLimited = await call("PATCH", `/api/admin/users/${defaultUser.id}`, {
      permissions: ["plugin.checklists.use", "plugin.password-manager.use"],
    });
    expect(manifestLimited.status, JSON.stringify(manifestLimited.data)).toBe(200);
    expect((await call("GET", "/api/plugins/ui", undefined, defaultCookie)).data.plugins.map((entry: any) => entry.id)).toEqual(["checklists"]);
    expect((await call("GET", "/api/plugins/password-manager/client.js", undefined, defaultCookie)).status).toBe(403);

    // Denied permissions win, and permission presets grant extension permissions live.
    const denied = await call("PATCH", `/api/admin/users/${defaultUser.id}`, {
      permissions: ["plugin.checklists.use"],
      denied_permissions: ["plugin.checklists.use"],
    });
    expect(denied.status, JSON.stringify(denied.data)).toBe(200);
    expect((await call("GET", "/api/plugins/ui", undefined, defaultCookie)).data.plugins).toEqual([]);
    expect((await call("GET", "/api/plugins/checklists/client.js", undefined, defaultCookie)).status).toBe(403);
    const preset = await call("POST", "/api/admin/permission-presets", {
      name: "Erweiterungstest",
      permissions: ["plugin.checklists.use"],
    });
    expect(preset.status, JSON.stringify(preset.data)).toBe(201);
    expect(preset.data.preset.permissions).toEqual(["plugin.checklists.use"]);
    const assigned = await call("PATCH", `/api/admin/users/${defaultUser.id}`, {
      permissions: [],
      denied_permissions: [],
      permission_preset_id: preset.data.preset.id,
    });
    expect(assigned.status, JSON.stringify(assigned.data)).toBe(200);
    expect((await call("GET", "/api/auth/me", undefined, defaultCookie)).data.user.permissions).toContain("plugin.checklists.use");
    expect((await call("GET", "/api/plugins/ui", undefined, defaultCookie)).data.plugins.map((entry: any) => entry.id)).toEqual(["checklists"]);
  });

  test("UI listing, client delivery and permission boundaries work", async () => {
    const teacherUi = await call("GET", "/api/plugins/ui", undefined, teacherCookie);
    expect(teacherUi.status).toBe(200);
    expect(teacherUi.data.plugins.map((entry: any) => entry.id).sort()).toEqual([
      "3d-print",
      "baukasten",
      "checklists",
      "consumable-orders",
      "duty-roster",
      "equipment-licenses",
      "erklaerung",
      "events",
      "maintenance-board",
      "shift-handover",
      "today-overview",
    ]);

    const staffUi = await call("GET", "/api/plugins/ui", undefined, staffCookie);
    expect(staffUi.status).toBe(200);
    expect(staffUi.data.plugins.map((entry: any) => entry.id).sort()).toEqual([
      "3d-print",
      "baukasten",
      "checklists",
      "consumable-orders",
      "duty-roster",
      "equipment-licenses",
      "erklaerung",
      "events",
      "maintenance-board",
      "network-diagnostics",
      "password-manager",
      "shift-handover",
      "today-overview",
    ]);

    const restrictedUi = await call("GET", "/api/plugins/ui", undefined, noInventoryCookie);
    expect(restrictedUi.status).toBe(200);
    expect(restrictedUi.data.plugins.map((entry: any) => entry.id).sort()).toEqual([
      "3d-print",
      "baukasten",
      "checklists",
      "duty-roster",
      "erklaerung",
      "events",
      "shift-handover",
      "today-overview",
    ]);
    expect((await call("GET", "/api/plugins/maintenance-board/client.js", undefined, noInventoryCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/duty-roster/client.js", undefined, noInventoryCookie)).status).toBe(200);
    expect((await call("GET", "/api/plugins/today-overview/client.js", undefined, noInventoryCookie)).status).toBe(200);
    expect((await call("GET", "/api/plugins/equipment-licenses/client.js", undefined, noInventoryCookie)).status).toBe(403);

    for (const id of ["shift-handover", "checklists", "maintenance-board", "duty-roster", "equipment-licenses", "erklaerung", "events", "today-overview", "baukasten"]) {
      const client = await call("GET", `/api/plugins/${id}/client.js`, undefined, teacherCookie);
      expect(client.status).toBe(200);
      expect(String(client.headers.get("content-type"))).toContain("javascript");
      expect(String(client.data)).toContain("registerPage");
    }
    expect((await call("GET", "/api/plugins/events/client.js", undefined, noInventoryCookie)).status).toBe(200);
    expect((await call("GET", "/api/plugins/events/proxy/events", undefined, teacherCookie)).status).toBe(200);
    expect((await call("GET", "/api/plugins/events/proxy/events", undefined, noInventoryCookie)).status).toBe(200);
    expect((await call("GET", "/api/plugins/network-diagnostics/client.js", undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/network-diagnostics/proxy/monitor", undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/network-diagnostics/client.js", undefined, noInventoryCookie)).status).toBe(403);
    const networkClient = await call("GET", "/api/plugins/network-diagnostics/client.js", undefined, staffCookie);
    expect(networkClient.status).toBe(200);
    expect(String(networkClient.headers.get("content-type"))).toContain("javascript");
    expect(String(networkClient.data)).toContain("registerPage");
    const networkProxy = await call("GET", "/api/plugins/network-diagnostics/proxy/monitor", undefined, staffCookie);
    expect(networkProxy.status).toBe(200);
    expect(networkProxy.data.summary).toBeDefined();
    expect(Array.isArray(networkProxy.data.rooms)).toBe(true);
    expect((await call("GET", "/api/plugins/network-diagnostics/proxy/settings", undefined, staffCookie)).status).toBe(404);
    expect((await call("GET", "/api/plugins/password-manager/client.js", undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/password-manager/proxy/vault", undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/password-manager/assets/vault.css", undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/password-manager/client.js", undefined, noInventoryCookie)).status).toBe(403);
    const passwordClient = await call("GET", "/api/plugins/password-manager/client.js", undefined, staffCookie);
    expect(passwordClient.status).toBe(200);
    expect(String(passwordClient.headers.get("content-type"))).toContain("javascript");
    expect(String(passwordClient.data)).toContain("registerPage");
    const passwordCss = await call("GET", "/api/plugins/password-manager/assets/vault.css", undefined, staffCookie);
    expect(passwordCss.status).toBe(200);
    expect(String(passwordCss.headers.get("content-type"))).toContain("css");
    expect(String(passwordCss.data)).toContain(".vault-entry");
    const passwordProxy = await call("GET", "/api/plugins/password-manager/proxy/vault", undefined, staffCookie);
    expect(passwordProxy.status).toBe(200);
    expect(Array.isArray(passwordProxy.data.entries)).toBe(true);
    expect((await call("GET", "/api/plugins/password-manager/proxy/admin/users", undefined, staffCookie)).status).toBe(404);
    expect((await call("GET", "/api/plugins/password-manager/proxy/vault/%2e%2e/admin/users", undefined, staffCookie)).status).toBe(404);
    expect((await call("GET", "/api/plugins/password-manager/proxy/vault%2f..%2fadmin%2fusers", undefined, staffCookie)).status).toBe(404);
    expect([404, 405]).toContain((await call("PUT", "/api/plugins/password-manager/proxy/vault", {}, staffCookie)).status);
    const viewClient = await call("GET", "/api/plugins/password-manager/client.js", undefined, vaultViewCookie);
    expect(viewClient.status).toBe(200);
    const viewList = await call("GET", "/api/plugins/password-manager/proxy/vault", undefined, vaultViewCookie);
    expect(viewList.status).toBe(200);
    expect(Array.isArray(viewList.data.entries)).toBe(true);
    expect((await call("POST", "/api/plugins/password-manager/proxy/vault", { name: "Nur Lesen", password: "x" }, vaultViewCookie)).status).toBe(403);

    for (const cookie of [staffCookie, teacherCookie]) {
      const guidePage = await call("GET", "/api/plugins/erklaerung/assets/erklaerung.html", undefined, cookie);
      expect(guidePage.status).toBe(200);
      expect(String(guidePage.headers.get("content-type"))).toContain("text/html");
      expect(String(guidePage.data)).toContain("Alle Tools und Funktionen verständlich erklärt");
      expect(String(guidePage.data)).toContain('id="einbinden"');
      expect(String(guidePage.data)).not.toContain("<script");
      const ordersClient = await call("GET", "/api/plugins/consumable-orders/client.js", undefined, cookie);
      expect(ordersClient.status).toBe(200);
      expect(String(ordersClient.headers.get("content-type"))).toContain("javascript");
      expect(String(ordersClient.data)).toContain("registerPage");
    }
    expect((await call("GET", "/api/plugins/consumable-orders/client.js", undefined, noInventoryCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/consumable-orders/orders", undefined, noInventoryCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/equipment-licenses/client.js", undefined, noInventoryCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/equipment-licenses/records", undefined, noInventoryCookie)).status).toBe(403);

    const printClient = await call("GET", "/api/plugins/3d-print/client.js", undefined, teacherCookie);
    expect(printClient.status).toBe(200);
    expect(String(printClient.headers.get("content-type"))).toContain("javascript");
    expect(String(printClient.data)).toContain('const PLUGIN_PAGE = "/plugins/3d-print"');
    expect(String(printClient.data)).toContain("registerPage");
    expect(String(printClient.data)).toContain('assetUrl("print.css")');
    const printCss = await call("GET", "/api/plugins/3d-print/assets/print.css", undefined, teacherCookie);
    expect(printCss.status).toBe(200);
    expect(String(printCss.headers.get("content-type"))).toContain("css");
    expect(String(printCss.data)).toContain(".model-wrap");
    expect((await call("GET", "/api/plugins/erklaerung/assets/erklaerung.html", undefined, "")).status).toBe(401);
    expect((await call("GET", "/api/plugins/3d-print/assets/print.css", undefined, "")).status).toBe(401);
    expect((await call("GET", "/api/plugins/3d-print/proxy/prints", undefined, "")).status).toBe(401);
    const printProxy = await call("GET", "/api/plugins/3d-print/proxy/prints", undefined, teacherCookie);
    expect(printProxy.status).toBe(200);
    expect(Array.isArray(printProxy.data.jobs)).toBe(true);
    expect((await call("GET", "/api/plugins/3d-print/proxy/filaments", undefined, teacherCookie)).status).toBe(200);
    expect((await call("GET", "/api/plugins/3d-print/proxy/vault", undefined, teacherCookie)).status).toBe(404);
    expect((await call("GET", "/api/plugins/3d-print/proxy/prints/%2e%2e/admin/users", undefined, teacherCookie)).status).toBe(404);

    const stl = `solid cube\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid cube\n`;
    const printForm = new FormData();
    printForm.append("title", "Proxy-Würfel");
    printForm.append("file", new File([stl], "cube.stl", { type: "model/stl" }));
    const uploadedPrint = await call("POST", "/api/plugins/3d-print/proxy/prints", printForm, teacherCookie);
    expect(uploadedPrint.status, JSON.stringify(uploadedPrint.data)).toBe(201);
    const printJobId = uploadedPrint.data.id;
    expect(uploadedPrint.data.job.file_url).toBe(`/api/prints/${printJobId}/file`);
    const printFile = await call("GET", `/api/plugins/3d-print/proxy/prints/${printJobId}/file`, undefined, teacherCookie);
    expect(printFile.status).toBe(200);
    expect(String(printFile.data)).toContain("solid cube");
    expect(String(printFile.headers.get("content-disposition") || "")).toContain("cube.stl");
    expect((await call("GET", `/api/plugins/3d-print/proxy/prints/${printJobId}/file`, undefined, "")).status).toBe(401);
    const printProxyAfter = await call("GET", "/api/plugins/3d-print/proxy/prints", undefined, teacherCookie);
    expect(printProxyAfter.data.jobs.some((job: any) => job.id === printJobId && job.file_url === `/api/prints/${printJobId}/file`)).toBe(true);
  });

  test("network-diagnostics client renders escaped monitoring data", async () => {
    const client = await loadNetworkClient(staffCookie);
    expect(client.nav).toEqual({ label: "Netzwerk", icon: "activity", path: "/plugins/network-diagnostics" });
    expect(client.page).toMatchObject({
      path: "/plugins/network-diagnostics",
      title: "Netzwerk",
      refreshOn: ["network", "rooms", "tickets"],
    });
    const loaded = await client.page.load();
    expect(loaded.summary).toBeDefined();
    const html = client.page.render({
      ...loaded,
      updated_at: "2026-12-20T10:00:00.000Z",
      latest_probe: { ts: "2026-12-20T10:00:00.000Z", latency_ms: 12, down_mbps: 100, loss_pct: 0 },
      rooms: [
        {
          room_id: "r<1>",
          name: 'Raum <img src=x onerror="alert(1)">',
          building: "EG & <b>",
          score: 42,
          level: "crit",
          sample: { latency_ms: 150, down_mbps: 5, loss_pct: 2, ts: Date.now() },
        },
      ],
      poor_rooms: [
        {
          room_id: "r<1>",
          name: 'Raum <img src=x onerror="alert(1)">',
          score: 42,
          level: "crit",
          reasons: ["Latenz <script>alert(1)</script>"],
        },
      ],
      tickets_by_room: [{ room_id: "r<1>", c: 2 }],
      outages: [
        {
          room_id: "r<1>",
          room_name: 'Raum <img src=x onerror="alert(1)">',
          open: true,
          severity: "major",
          started_at: "2026-12-20T09:00:00.000Z",
          cause: "Switch <svg onload=alert(1)>",
        },
      ],
      probes: [{ ts: Date.now(), latency_ms: 20, down_mbps: 50 }],
    });
    expect(html).toContain("Raumqualität");
    expect(html).toContain("Handlungsbedarf");
    expect(html).toContain("Messverlauf");
    expect(html).toContain("Ausfälle");
    expect(html).toContain("42/100");
    expect(html).toContain("data-room=\"r&lt;1&gt;\"");
    expect(html).toContain("Erheblich");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<svg onload");
  });

  test("events plugin proxy forwards reads, mutations and uploads", async () => {
    const startsAt = Date.now() + 86400000;
    const created = await call("POST", "/api/plugins/events/proxy/events", {
      title: "Proxy Testkonzert",
      starts_at: startsAt,
      ends_at: startsAt + 3600000,
    });
    expect(created.status).toBe(201);
    const eventId = created.data.id as string;
    const updated = await call("PATCH", `/api/plugins/events/proxy/events/${eventId}`, {
      title: "Proxy Testkonzert geändert",
      updated_at: created.data.event.updated_at,
    });
    expect(updated.status).toBe(200);
    expect(updated.data.event.title).toBe("Proxy Testkonzert geändert");

    const form = new FormData();
    form.append("kind", "document");
    form.append("file", new File(["Hallo Erweiterung"], "notiz.txt", { type: "text/plain" }));
    const uploaded = await call("POST", `/api/plugins/events/proxy/events/${eventId}/attachments`, form);
    expect(uploaded.status).toBe(200);
    const attachment = uploaded.data.event.attachments.find((entry: any) => entry.name === "notiz.txt");
    expect(attachment).toBeTruthy();
    expect(
      (await call("DELETE", `/api/plugins/events/proxy/events/${eventId}/attachments/${attachment.id}`)).status,
    ).toBe(200);

    expect(
      (
        await call(
          "POST",
          "/api/plugins/events/proxy/events",
          { title: "Lehrkraft verboten", starts_at: startsAt, ends_at: startsAt + 3600000 },
          teacherCookie,
        )
      ).status,
    ).toBe(403);
    expect((await call("GET", "/api/plugins/events/proxy/admin/users")).status).toBe(404);
    expect((await call("DELETE", `/api/plugins/events/proxy/events/${eventId}`)).status).toBe(200);
  });

  test("password-manager client renders escaped vault data through the proxy", async () => {
    const created = await call(
      "POST",
      "/api/plugins/password-manager/proxy/vault",
      {
        name: 'Schulverwaltung <img src=x onerror="alert(1)">',
        category: "external",
        username: "admin<script>",
        password: "client-geheim-99",
        url: "https://example.invalid/login",
        notes: "Notiz <b>fett</b>",
      },
      staffCookie,
    );
    expect(created.status).toBe(201);
    const id = created.data.id as string;
    try {
      const client = await loadPasswordClient(staffCookie);
      expect(client.nav).toEqual({ label: "Passwörter", icon: "key", path: "/plugins/password-manager" });
      expect(client.page).toMatchObject({
        path: "/plugins/password-manager",
        title: "Passwortmanager",
        refreshOn: ["vault"],
      });
      const data = await client.page.load({});
      const entry = data.entries.find((item: any) => item.id === id);
      expect(entry).toBeTruthy();
      expect(entry.password).toBeUndefined();
      const html = client.page.render(data, {
        has: (permission: string) => permission === "passwords.manage",
        userName: () => "TEC Team",
      });
      expect(html).toContain("Passwortmanager");
      expect(html).toContain("Eintrag anlegen");
      expect(html).toContain("Zugangsdaten");
      expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
      expect(html).not.toContain("<img src=x");
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("client-geheim-99");
      const readOnly = client.page.render(data, { has: () => false, userName: () => "TEC Team" });
      expect(readOnly).not.toContain("id=\"new-vault\"");
    } finally {
      expect((await call("DELETE", `/api/plugins/password-manager/proxy/vault/${id}`, undefined, staffCookie)).status).toBe(200);
    }
  });

  test("password-manager plugin proxy forwards vault reads, reveal and mutations", async () => {
    const created = await call(
      "POST",
      "/api/plugins/password-manager/proxy/vault",
      {
        name: "Proxy Eintrag <script>alert(1)</script>",
        category: "service",
        username: "svc-user",
        password: "geheim-1234",
        url: "https://example.invalid/app",
        notes: "Proxy Notiz",
      },
      staffCookie,
    );
    expect(created.status).toBe(201);
    expect(typeof created.data.id).toBe("string");
    const id = created.data.id as string;

    const list = await call("GET", "/api/plugins/password-manager/proxy/vault", undefined, staffCookie);
    expect(list.status).toBe(200);
    const entry = list.data.entries.find((item: any) => item.id === id);
    expect(entry).toBeTruthy();
    expect(entry.has_password).toBe(true);
    expect(entry.password).toBeUndefined();
    const filtered = await call(
      "GET",
      "/api/plugins/password-manager/proxy/vault?q=" + encodeURIComponent("Proxy Eintrag"),
      undefined,
      staffCookie,
    );
    expect(filtered.status).toBe(200);
    expect(filtered.data.entries.some((item: any) => item.id === id)).toBe(true);
    expect(filtered.data.entries.every((item: any) => /proxy eintrag/i.test(item.name))).toBe(true);
    expect((await call("GET", "/api/plugins/password-manager/proxy/vault?q=kein-treffer-xyz", undefined, staffCookie)).data.entries).toEqual([]);
    expect(
      (
        await call(
          "PATCH",
          `/api/plugins/password-manager/proxy/vault/${id}`,
          { name: "Nur Lesen verboten", updated_at: entry.updated_at },
          vaultViewCookie,
        )
      ).status,
    ).toBe(403);
    expect((await call("DELETE", `/api/plugins/password-manager/proxy/vault/${id}`, undefined, vaultViewCookie)).status).toBe(403);

    const patched = await call(
      "PATCH",
      `/api/plugins/password-manager/proxy/vault/${id}`,
      {
        name: "Proxy Eintrag geändert",
        category: "service",
        username: "svc-user",
        url: "https://example.invalid/app",
        updated_at: entry.updated_at,
      },
      staffCookie,
    );
    expect(patched.status).toBe(200);

    const reveal = await call(
      "POST",
      `/api/plugins/password-manager/proxy/vault/${id}/reveal`,
      { password: "PluginUser2026!" },
      staffCookie,
    );
    expect(reveal.status).toBe(200);
    expect(reveal.data.password).toBe("geheim-1234");
    expect(String(reveal.headers.get("cache-control"))).toContain("no-store");
    expect(String(reveal.headers.get("pragma"))).toContain("no-cache");

    expect(
      (await call("POST", "/api/plugins/password-manager/proxy/vault/unlock", { password: "PluginUser2026!" }, teacherCookie)).status,
    ).toBe(403);
    expect((await call("DELETE", `/api/plugins/password-manager/proxy/vault/${id}`, undefined, teacherCookie)).status).toBe(403);
    expect((await call("DELETE", `/api/plugins/password-manager/proxy/vault/${id}`, undefined, staffCookie)).status).toBe(200);
    expect((await call("GET", `/api/plugins/password-manager/proxy/vault/${id}`, undefined, staffCookie)).status).toBe(404);
  });

  test("shift handover notes support lifecycle, moderation and output escaping", async () => {
    const empty = await call("GET", "/api/plugins/shift-handover/notes", undefined, teacherCookie);
    expect(empty.status).toBe(200);
    expect(empty.data.notes).toEqual([]);
    expect(empty.data.viewer.can_clear).toBe(false);

    expect((await call("POST", "/api/plugins/shift-handover/notes", { text: "   " }, teacherCookie)).status).toBe(400);
    const created = await call(
      "POST",
      "/api/plugins/shift-handover/notes",
      { text: 'Beamer B204 prüfen <img src=x onerror="alert(1)">', important: true },
      teacherCookie,
    );
    expect(created.status).toBe(201);
    const noteId = created.data.note.id;
    expect(created.data.note).toMatchObject({ important: true, done: false, created_by_name: "plugin2.teacher" });

    const done = await call("PATCH", `/api/plugins/shift-handover/notes/${noteId}`, { done: true }, teacherCookie);
    expect(done.status).toBe(200);
    expect(done.data.note.done).toBe(true);
    expect(done.data.note.done_by_name).toBe("plugin2.teacher");

    const forbiddenClear = await call("POST", "/api/plugins/shift-handover/notes/clear-done", {}, teacherCookie);
    expect(forbiddenClear.status).toBe(403);

    const adminNote = await call("POST", "/api/plugins/shift-handover/notes", { text: "Admin-Hinweis" });
    expect(adminNote.status).toBe(201);
    const forbiddenDelete = await call(
      "DELETE",
      `/api/plugins/shift-handover/notes/${adminNote.data.note.id}`,
      undefined,
      teacherCookie,
    );
    expect(forbiddenDelete.status).toBe(403);

    const client = await loadClientModule("shift-handover", "shift-handover", teacherCookie);
    expect(client.nav).toMatchObject({ label: "Schichtübergabe" });
    const data = await client.page.load({});
    const html = client.page.render(data);
    expect(html).toContain("Schichtübergabe");
    expect(html).toContain("&lt;img src=x");
    expect(html).not.toContain("<img src=x");
    const fakeRoot = { querySelector: () => null, addEventListener: () => undefined };
    client.page.mount(fakeRoot, data, { refresh: () => undefined });

    const ownDelete = await call(
      "DELETE",
      `/api/plugins/shift-handover/notes/${noteId}`,
      undefined,
      teacherCookie,
    );
    expect(ownDelete.status).toBe(200);
    const cleared = await call("POST", "/api/plugins/shift-handover/notes/clear-done", {});
    expect(cleared.status).toBe(200);
    expect(cleared.data.removed).toBe(0);
  });

  test("checklists support lists, items, reset and delete permissions", async () => {
    expect((await call("POST", "/api/plugins/checklists/lists", { title: "X" }, teacherCookie)).status).toBe(400);
    const created = await call(
      "POST",
      "/api/plugins/checklists/lists",
      { title: "Abbau Bühne", items: ["Beamer abbauen", "Kabel aufwickeln"] },
      teacherCookie,
    );
    expect(created.status).toBe(201);
    const listId = created.data.list.id;
    expect(created.data.list.items).toHaveLength(2);

    const added = await call(
      "POST",
      `/api/plugins/checklists/lists/${listId}/items`,
      { text: "Mikrofone zählen" },
      teacherCookie,
    );
    expect(added.status).toBe(201);
    expect(added.data.list.items).toHaveLength(3);
    expect((await call("POST", `/api/plugins/checklists/lists/${listId}/items`, { text: "" }, teacherCookie)).status).toBe(400);

    const firstItem = added.data.list.items[0];
    const toggled = await call(
      "PATCH",
      `/api/plugins/checklists/lists/${listId}/items/${firstItem.id}`,
      { done: true },
      teacherCookie,
    );
    expect(toggled.status).toBe(200);
    expect(toggled.data.item.done).toBe(true);
    expect(
      (await call("PATCH", `/api/plugins/checklists/lists/${listId}/items/${firstItem.id}`, { text: "" }, teacherCookie))
        .status,
    ).toBe(400);

    const reset = await call("POST", `/api/plugins/checklists/lists/${listId}/reset`, {}, teacherCookie);
    expect(reset.status).toBe(200);
    expect(reset.data.list.items.every((item: any) => item.done === false)).toBe(true);

    const removedItem = await call(
      "DELETE",
      `/api/plugins/checklists/lists/${listId}/items/${added.data.item.id}`,
      undefined,
      teacherCookie,
    );
    expect(removedItem.status).toBe(200);

    const client = await loadClientModule("checklists", "checklists", teacherCookie);
    expect(client.nav).toMatchObject({ label: "Checklisten" });
    const data = await client.page.load({});
    const html = client.page.render(data);
    expect(html).toContain("Abbau Bühne");
    expect(html).toContain("Beamer abbauen");
    const fakeRoot = { querySelector: () => null, addEventListener: () => undefined };
    client.page.mount(fakeRoot, data, { refresh: () => undefined });

    const adminList = await call("POST", "/api/plugins/checklists/lists", { title: "Admin-Liste" });
    expect(adminList.status).toBe(201);
    expect(
      (await call("DELETE", `/api/plugins/checklists/lists/${adminList.data.list.id}`, undefined, teacherCookie)).status,
    ).toBe(403);
    expect((await call("DELETE", `/api/plugins/checklists/lists/${adminList.data.list.id}`)).status).toBe(200);
    expect((await call("DELETE", `/api/plugins/checklists/lists/${listId}`, undefined, teacherCookie)).status).toBe(200);
  });

  test("client listeners are cleaned up on refresh and do not stack", async () => {
    const createEmitter = (extra: Record<string, any> = {}) => {
      const listeners = new Map<string, Set<Function>>();
      return {
        addEventListener(type: string, handler: Function) {
          const set = listeners.get(type) || new Set();
          set.add(handler);
          listeners.set(type, set);
        },
        removeEventListener(type: string, handler: Function) {
          listeners.get(type)?.delete(handler);
        },
        emit(type: string, event: any = {}) {
          for (const handler of [...(listeners.get(type) || [])]) handler(event);
        },
        listenerCount(type: string) {
          return listeners.get(type)?.size || 0;
        },
        ...extra,
      };
    };
    const tick = () => Bun.sleep(0);

    const handover = await loadClientModule("shift-handover", "shift-handover", teacherCookie);
    const handoverCalls: string[] = [];
    handover.host.api.post = async (path: string) => {
      handoverCalls.push(`post:${path}`);
      return { ok: true, removed: 0 };
    };
    handover.host.api.patch = async (path: string) => {
      handoverCalls.push(`patch:${path}`);
      return { ok: true };
    };
    let handoverRefreshes = 0;
    const form = createEmitter({ querySelector: () => null });
    const textEl = { value: "Neue Notiz" };
    const importantEl = { checked: false };
    const pageEl = createEmitter({
      querySelector(selector: string) {
        if (selector === "#handover-form") return form;
        if (selector === "#handover-text") return textEl;
        if (selector === "#handover-important") return importantEl;
        return null;
      },
    });
    const root = { querySelector: (selector: string) => (selector === "#shift-handover-page" ? pageEl : null) };
    const cleanup = handover.page.mount(root, {}, { refresh: () => (handoverRefreshes += 1) });
    expect(typeof cleanup).toBe("function");
    expect((root as any).listenerCount?.("change") || 0).toBe(0);
    expect(pageEl.listenerCount("change")).toBe(1);
    form.emit("submit", { preventDefault() {}, target: form });
    await tick();
    expect(handoverCalls).toEqual(["post:/notes"]);
    expect(handoverRefreshes).toBe(1);

    cleanup();
    expect(form.listenerCount("submit")).toBe(0);
    expect(pageEl.listenerCount("change")).toBe(0);
    form.emit("submit", { preventDefault() {}, target: form });
    await tick();
    expect(handoverCalls).toEqual(["post:/notes"]);

    const checkbox = {
      checked: true,
      disabled: false,
      closest: (selector: string) => (selector === "[data-handover-toggle]" ? checkbox : null),
      getAttribute: () => "note-1",
    };
    const pageEl2 = createEmitter({ querySelector: () => null });
    const cleanup2 = handover.page.mount(
      { querySelector: (selector: string) => (selector === "#shift-handover-page" ? pageEl2 : null) },
      {},
      { refresh: () => (handoverRefreshes += 1) },
    );
    pageEl2.emit("change", { target: checkbox });
    await tick();
    expect(handoverCalls.filter((call) => call.startsWith("patch:"))).toEqual(["patch:/notes/note-1"]);
    cleanup2();
    expect(pageEl2.listenerCount("change")).toBe(0);

    const checklists = await loadClientModule("checklists", "checklists", teacherCookie);
    const checklistCalls: string[] = [];
    checklists.host.api.post = async (path: string) => {
      checklistCalls.push(`post:${path}`);
      return { ok: true };
    };
    checklists.host.api.patch = async (path: string) => {
      checklistCalls.push(`patch:${path}`);
      return { ok: true };
    };
    checklists.host.api.del = async (path: string) => {
      checklistCalls.push(`del:${path}`);
      return { ok: true };
    };
    let checklistRefreshes = 0;
    const addForm = createEmitter({
      id: "",
      className: "checklist-add-form row",
      getAttribute: (name: string) => (name === "data-list-id" ? "list-1" : null),
      querySelector: (selector: string) => (selector === 'input[name="text"]' ? { value: "Punkt" } : null),
    });
    const checklistPage = createEmitter();
    const checklistCleanup = checklists.page.mount(
      { querySelector: (selector: string) => (selector === "#checklists-page" ? checklistPage : null) },
      {},
      { refresh: () => (checklistRefreshes += 1) },
    );
    expect(checklistPage.listenerCount("submit")).toBe(1);
    checklistPage.emit("submit", { preventDefault() {}, target: addForm });
    await tick();
    expect(checklistCalls).toEqual(["post:/lists/list-1/items"]);
    expect(checklistRefreshes).toBe(1);

    checklistCleanup();
    expect(checklistPage.listenerCount("submit")).toBe(0);
    checklistPage.emit("submit", { preventDefault() {}, target: addForm });
    await tick();
    expect(checklistCalls).toEqual(["post:/lists/list-1/items"]);

    const checklistBox = {
      checked: true,
      disabled: false,
      closest: (selector: string) => (selector === "[data-checklist-toggle]" ? checklistBox : null),
      getAttribute: (name: string) => (name === "data-list-id" ? "list-1" : "item-1"),
    };
    const checklistPage2 = createEmitter({ querySelector: () => null });
    const checklistCleanup2 = checklists.page.mount(
      { querySelector: (selector: string) => (selector === "#checklists-page" ? checklistPage2 : null) },
      {},
      { refresh: () => (checklistRefreshes += 1) },
    );
    checklistPage2.emit("change", { target: checklistBox });
    await tick();
    expect(checklistCalls.filter((call) => call.startsWith("patch:"))).toEqual(["patch:/lists/list-1/items/item-1"]);
    checklistCleanup2();
    expect(checklistPage2.listenerCount("change")).toBe(0);
  });

  test("consumable orders use live stock data, enforce validation and book deliveries into inventory", async () => {
    const teacherRead = await call("GET", "/api/plugins/consumable-orders/orders", undefined, teacherCookie);
    expect(teacherRead.status).toBe(200);
    expect(teacherRead.data.viewer).toMatchObject({ role: "teacher", can_manage: false });
    expect(
      (await call("POST", "/api/plugins/consumable-orders/orders", { consumable_id: "x" }, teacherCookie)).status,
    ).toBe(403);
    expect(
      (await call("POST", "/api/plugins/consumable-orders/orders/fehlt/receiving", {}, teacherCookie)).status,
    ).toBe(403);
    expect((await call("POST", "/api/plugins/consumable-orders/orders/clear-delivered", {}, teacherCookie)).status).toBe(
      403,
    );

    const createConsumable = async (body: Record<string, any>) => {
      const created = await call("POST", "/api/inventory/consumables", body, staffCookie);
      expect(created.status).toBe(201);
      return created.data.id as string;
    };
    const tapeId = await createConsumable({
      name: "Gewebeband 50 mm",
      category: "tape",
      unit: "Rolle",
      qty: 2,
      min_qty: 5,
      reorder_qty: 10,
      supplier: "Bürobedarf <b>Test</b>",
      price_cents: 650,
    });
    const cableId = await createConsumable({
      name: "Kabelbinder <script>alert(1)</script>",
      category: "cable",
      unit: "Pack",
      qty: 1,
      min_qty: 4,
      reorder_qty: 6,
      supplier: "Kabel & Co",
      price_cents: 125,
    });
    const adapterId = await createConsumable({
      name: "HDMI-Adapter",
      category: "adapter",
      unit: "Stück",
      qty: 0,
      min_qty: 2,
      reorder_qty: 4,
      supplier: "Adapter GmbH",
      price_cents: 900,
    });
    const batteryId = await createConsumable({
      name: "Batterien AA",
      category: "battery",
      unit: "Stück",
      qty: 20,
      min_qty: 5,
      reorder_qty: 12,
      supplier: "Energiequelle",
      price_cents: 80,
    });

    const stockBefore = await call("GET", "/api/inventory/consumables", undefined, staffCookie);
    expect(stockBefore.status).toBe(200);
    expect(stockBefore.data.consumables.find((entry: any) => entry.id === tapeId)).toMatchObject({
      low: true,
      qty: 2,
      min_qty: 5,
      suggested_order: 10,
    });
    expect(stockBefore.data.consumables.find((entry: any) => entry.id === batteryId).low).toBe(false);
    expect(stockBefore.data.low_count).toBeGreaterThanOrEqual(3);

    const valid = {
      consumable_id: tapeId,
      name: "Gewebeband 50 mm",
      unit: "Rolle",
      supplier: "Bürobedarf <b>Test</b>",
      price_cents: 650,
      quantity: 10,
      note: 'Bei Sammelbestellung <img src=x onerror="alert(1)">',
    };
    const invalidBodies = [
      {},
      { ...valid, consumable_id: "" },
      { ...valid, consumable_id: "../falsch" },
      { ...valid, name: "   " },
      { ...valid, name: "x".repeat(121) },
      { ...valid, unit: "x".repeat(25) },
      { ...valid, supplier: "x".repeat(121) },
      { ...valid, note: "x".repeat(241) },
      { ...valid, price_cents: -1 },
      { ...valid, price_cents: 1.5 },
      { ...valid, price_cents: "kein-preis" },
      { ...valid, quantity: 0 },
      { ...valid, quantity: -1 },
      { ...valid, quantity: 1.5 },
      { ...valid, quantity: 1000001 },
    ];
    for (const body of invalidBodies) {
      expect((await call("POST", "/api/plugins/consumable-orders/orders", body, staffCookie)).status).toBe(400);
    }

    const emptyState = await call("GET", "/api/plugins/consumable-orders/orders", undefined, staffCookie);
    expect(emptyState.status).toBe(200);
    expect(emptyState.data.orders).toEqual([]);
    expect(emptyState.data.viewer).toMatchObject({ display_name: "TEC Team", role: "staff", can_manage: true });
    expect(emptyState.data.stats).toEqual({ open: 0, delivered: 0 });
    expect(emptyState.data.limits).toMatchObject({ max_open: 80, max_orders: 200, max_note: 240, max_quantity: 1000000 });

    const created = await call("POST", "/api/plugins/consumable-orders/orders", valid, staffCookie);
    expect(created.status).toBe(201);
    const tapeOrder = created.data.order;
    expect(tapeOrder).toMatchObject({
      consumable_id: tapeId,
      name: "Gewebeband 50 mm",
      unit: "Rolle",
      supplier: "Bürobedarf <b>Test</b>",
      price_cents: 650,
      quantity: 10,
      status: "ordered",
      ordered_by_name: "TEC Team",
      delivered_at: null,
    });
    expect(tapeOrder.id).toBeTruthy();
    expect(tapeOrder.ordered_at).toBeGreaterThan(0);
    expect(tapeOrder.note).toContain("<img src=x");
    expect((await call("POST", "/api/plugins/consumable-orders/orders", { ...valid, quantity: 5 }, staffCookie)).status).toBe(
      409,
    );

    const cableOrderResponse = await call(
      "POST",
      "/api/plugins/consumable-orders/orders",
      {
        consumable_id: cableId,
        name: "Kabelbinder <script>alert(1)</script>",
        unit: "Pack",
        supplier: "Kabel & Co",
        price_cents: 125,
        quantity: 6,
        note: "Dringend",
      },
      staffCookie,
    );
    expect(cableOrderResponse.status).toBe(201);
    const cableOrderId = cableOrderResponse.data.order.id;

    const batteryOrder = await call(
      "POST",
      "/api/plugins/consumable-orders/orders",
      {
        consumable_id: batteryId,
        name: "Batterien AA",
        unit: "Stück",
        supplier: "Energiequelle",
        price_cents: 80,
        quantity: 12,
        note: "Ersatz",
      },
      staffCookie,
    );
    expect(batteryOrder.status).toBe(201);
    expect(
      (
        await call(
          "DELETE",
          `/api/plugins/consumable-orders/orders/${batteryOrder.data.order.id}`,
          undefined,
          staffCookie,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          "DELETE",
          `/api/plugins/consumable-orders/orders/${batteryOrder.data.order.id}`,
          undefined,
          staffCookie,
        )
      ).status,
    ).toBe(404);

    const listed = await call("GET", "/api/plugins/consumable-orders/orders", undefined, staffCookie);
    expect(listed.status).toBe(200);
    expect(listed.data.stats).toEqual({ open: 2, delivered: 0 });
    expect(listed.data.orders.map((entry: any) => entry.id).sort()).toEqual([tapeOrder.id, cableOrderId].sort());

    const client = await loadClientModule("consumable-orders", "consumable-orders", staffCookie);
    expect(client.nav).toMatchObject({ label: "Nachbestellungen", icon: "box" });
    const loadPageData = async (page: any, cookie: string) => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = ((input: any, init: any = {}) => {
        const url = typeof input === "string" && input.startsWith("/") ? base + input : input;
        const headers = new Headers(init.headers || {});
        headers.set("cookie", cookie);
        return originalFetch(url, { ...init, headers });
      }) as typeof fetch;
      try {
        return await page.load({});
      } finally {
        globalThis.fetch = originalFetch;
      }
    };

    const clientData = await loadPageData(client.page, staffCookie);
    expect(clientData.viewer).toMatchObject({ can_manage: true });
    expect(clientData.consumables.map((entry: any) => entry.id)).toEqual(
      expect.arrayContaining([tapeId, cableId, adapterId, batteryId]),
    );
    expect(clientData.orders.map((entry: any) => entry.id).sort()).toEqual([tapeOrder.id, cableOrderId].sort());
    expect(clientData.consumables.filter((entry: any) => entry.low).length).toBeGreaterThanOrEqual(3);
    const html = client.page.render(clientData);
    expect(html).toContain("Nachbestellungen");
    expect(html).toContain("Gewebeband 50 mm");
    expect(html).toContain("Kabelbinder &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("Bürobedarf &lt;b&gt;Test&lt;/b&gt;");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain(`data-reorder-receive="${tapeOrder.id}"`);
    expect(html).toContain(`data-reorder-receive="${cableOrderId}"`);
    expect(html).toContain("Bestellt: 10 Rolle");
    expect(html).toContain(`data-reorder-pick="${adapterId}"`);
    expect(html).not.toContain(`data-reorder-pick="${tapeId}"`);
    expect(html).toContain(`value="${adapterId}"`);
    expect(html).toContain(`value="${batteryId}"`);
    expect(html).not.toContain(`value="${tapeId}"`);
    expect(html).not.toContain(`value="${cableId}"`);
    expect(html).toMatch(/id="reorder-qty"[^>]*value="4"/);
    expect(html).toContain("Geschätzter Bestellwert");
    const fakeRoot = { querySelector: () => null };
    client.page.mount(fakeRoot, clientData, { refresh: () => undefined });

    expect(
      (await call("POST", `/api/plugins/consumable-orders/orders/${tapeOrder.id}/received`, {}, staffCookie)).status,
    ).toBe(409);
    const claim = await call(
      "POST",
      `/api/plugins/consumable-orders/orders/${tapeOrder.id}/receiving`,
      {},
      staffCookie,
    );
    expect(claim.status).toBe(200);
    expect(claim.data.order).toMatchObject({ status: "receiving", delivery_by_name: "TEC Team" });
    expect(typeof claim.data.order.delivery_started_at).toBe("number");
    expect(
      (await call("POST", `/api/plugins/consumable-orders/orders/${tapeOrder.id}/receiving`, {}, staffCookie)).status,
    ).toBe(409);
    expect(
      (await call("DELETE", `/api/plugins/consumable-orders/orders/${tapeOrder.id}`, undefined, staffCookie)).status,
    ).toBe(409);
    const afterClaim = await call("GET", "/api/plugins/consumable-orders/orders", undefined, staffCookie);
    expect(afterClaim.data.stats).toEqual({ open: 2, delivered: 0 });
    const htmlWhileReceiving = client.page.render(await loadPageData(client.page, staffCookie));
    expect(htmlWhileReceiving).toContain("Wird gebucht");
    expect(htmlWhileReceiving).toContain(`data-reorder-complete="${tapeOrder.id}"`);
    expect(htmlWhileReceiving).toContain(`data-reorder-release="${tapeOrder.id}"`);
    expect(htmlWhileReceiving).not.toContain(`data-reorder-receive="${tapeOrder.id}"`);
    expect(htmlWhileReceiving).toContain(`data-reorder-receive="${cableOrderId}"`);
    const stockWhileReceiving = await call("GET", "/api/inventory/consumables", undefined, staffCookie);
    expect(stockWhileReceiving.data.consumables.find((entry: any) => entry.id === tapeId).qty).toBe(2);

    const adjust = await call(
      "POST",
      `/api/inventory/consumables/${tapeId}/adjust`,
      { delta: tapeOrder.quantity, reason: "Nachbestellung" },
      staffCookie,
    );
    expect(adjust.status).toBe(200);
    expect(adjust.data.qty).toBe(12);

    const received = await call(
      "POST",
      `/api/plugins/consumable-orders/orders/${tapeOrder.id}/received`,
      {},
      staffCookie,
    );
    expect(received.status).toBe(200);
    expect(received.data.order).toMatchObject({ status: "delivered", delivered_by_name: "TEC Team" });
    expect(typeof received.data.order.delivered_at).toBe("number");
    expect(
      (await call("POST", `/api/plugins/consumable-orders/orders/${tapeOrder.id}/received`, {}, staffCookie)).status,
    ).toBe(409);
    expect(
      (await call("POST", `/api/plugins/consumable-orders/orders/${tapeOrder.id}/release`, {}, staffCookie)).status,
    ).toBe(409);
    expect((await call("POST", "/api/plugins/consumable-orders/orders/fehlt/received", {}, staffCookie)).status).toBe(
      404,
    );

    const stockAfter = await call("GET", "/api/inventory/consumables", undefined, staffCookie);
    const tapeAfter = stockAfter.data.consumables.find((entry: any) => entry.id === tapeId);
    expect(tapeAfter).toMatchObject({ qty: 12, low: false });
    expect(stockAfter.data.consumables.find((entry: any) => entry.id === batteryId).qty).toBe(20);
    expect(stockAfter.data.moves.find((move: any) => move.consumable_id === tapeId && move.delta === 10)).toMatchObject({
      reason: "Nachbestellung",
      user_name: "TEC Team",
      balance: 12,
    });

    const afterDelivery = await call("GET", "/api/plugins/consumable-orders/orders", undefined, staffCookie);
    expect(afterDelivery.data.stats).toEqual({ open: 1, delivered: 1 });
    expect(afterDelivery.data.orders.find((entry: any) => entry.id === tapeOrder.id).status).toBe("delivered");

    const cableClaim = await call(
      "POST",
      `/api/plugins/consumable-orders/orders/${cableOrderId}/receiving`,
      {},
      staffCookie,
    );
    expect(cableClaim.status).toBe(200);
    const cableRelease = await call(
      "POST",
      `/api/plugins/consumable-orders/orders/${cableOrderId}/release`,
      {},
      staffCookie,
    );
    expect(cableRelease.status).toBe(200);
    expect(cableRelease.data.order).toMatchObject({ status: "ordered", delivery_started_at: null });

    const teacherClient = await loadClientModule("consumable-orders", "consumable-orders", teacherCookie);
    const teacherData = await loadPageData(teacherClient.page, teacherCookie);
    expect(teacherData.viewer).toMatchObject({ can_manage: false });
    expect(teacherData.orders).toHaveLength(2);
    const teacherHtml = teacherClient.page.render(teacherData);
    expect(teacherHtml).toContain("Nur zur Ansicht");
    expect(teacherHtml).toContain("Kabelbinder");
    expect(teacherHtml).toContain("Gewebeband 50 mm");
    expect(teacherHtml).not.toContain("reorder-create-form");
    expect(teacherHtml).not.toContain("data-reorder-receive=");
    expect(teacherHtml).not.toContain("data-reorder-complete=");
    expect(teacherHtml).not.toContain("data-reorder-cancel=");
    expect(teacherHtml).not.toContain("reorder-clear-delivered");

    const clientDataAfter = await loadPageData(client.page, staffCookie);
    const htmlAfter = client.page.render(clientDataAfter);
    expect(htmlAfter).toContain("Erledigt");
    expect(htmlAfter).toContain("Geliefert");
    expect(htmlAfter).toContain("Bestand jetzt: 12 Rolle");
    expect(htmlAfter).toContain(`data-reorder-receive="${cableOrderId}"`);
    expect(htmlAfter).not.toContain(`data-reorder-receive="${tapeOrder.id}"`);
    expect(htmlAfter).not.toContain("Bestellt: 10 Rolle");
    expect(htmlAfter).toContain("id=\"reorder-clear-delivered\"");

    const cleared = await call("POST", "/api/plugins/consumable-orders/orders/clear-delivered", {}, staffCookie);
    expect(cleared.status).toBe(200);
    expect(cleared.data.removed).toBe(1);
    const afterClear = await call("GET", "/api/plugins/consumable-orders/orders", undefined, staffCookie);
    expect(afterClear.data.stats).toEqual({ open: 1, delivered: 0 });
    expect(afterClear.data.orders.map((entry: any) => entry.id)).toEqual([cableOrderId]);
    expect(
      (await call("POST", "/api/plugins/consumable-orders/orders/clear-delivered", {}, staffCookie)).data.removed,
    ).toBe(0);

    expect(
      (await call("DELETE", `/api/plugins/consumable-orders/orders/${cableOrderId}`, undefined, staffCookie)).status,
    ).toBe(200);
    const finalStock = await call("GET", "/api/inventory/consumables", undefined, staffCookie);
    expect(finalStock.data.consumables.find((entry: any) => entry.id === cableId).qty).toBe(1);
    const finalOrders = await call("GET", "/api/plugins/consumable-orders/orders", undefined, staffCookie);
    expect(finalOrders.data.orders).toEqual([]);
    expect(finalOrders.data.stats).toEqual({ open: 0, delivered: 0 });
  });

  test("consumable orders client wires create, delivery and cleanup without stacking", async () => {
    const client = await loadClientModule("consumable-orders", "consumable-orders", staffCookie);
    const tick = () => Bun.sleep(0);
    const listeners = new Map<string, Set<Function>>();
    const selectEl: any = { value: "tape-2" };
    const qtyEl: any = { value: "6", focus: () => undefined };
    const noteEl: any = { value: "Bitte mitbestellen" };
    const itemHintEl: any = { textContent: "" };
    const costHintEl: any = { textContent: "" };
    const createCardEl: any = { scrollIntoView: () => undefined };
    const pageEl: any = {
      addEventListener(type: string, handler: Function) {
        const set = listeners.get(type) || new Set();
        set.add(handler);
        listeners.set(type, set);
      },
      removeEventListener(type: string, handler: Function) {
        listeners.get(type)?.delete(handler);
      },
      emit(type: string, event: any = {}) {
        for (const handler of [...(listeners.get(type) || [])]) handler(event);
      },
      listenerCount(type: string) {
        return listeners.get(type)?.size || 0;
      },
      querySelector(selector: string) {
        if (selector === "#reorder-item") return selectEl;
        if (selector === "#reorder-qty") return qtyEl;
        if (selector === "#reorder-note") return noteEl;
        if (selector === "#reorder-item-hint") return itemHintEl;
        if (selector === "#reorder-cost-hint") return costHintEl;
        if (selector === "#reorder-create-card") return createCardEl;
        return null;
      },
    };
    const tape = {
      id: "tape-1",
      name: "Gewebeband",
      unit: "Rolle",
      qty: 2,
      min_qty: 5,
      reorder_qty: 10,
      suggested_order: 10,
      price_cents: 650,
      supplier: "Shop",
      active: 1,
      low: true,
    };
    const cable = {
      id: "tape-2",
      name: "Kabelbinder",
      unit: "Pack",
      qty: 1,
      min_qty: 4,
      reorder_qty: 6,
      suggested_order: 6,
      price_cents: 125,
      supplier: "",
      active: 1,
      low: true,
    };
    const data = {
      viewer: { can_manage: true },
      consumables: [tape, cable],
      orders: [
        {
          id: "order-1",
          consumable_id: "tape-1",
          name: "Gewebeband",
          unit: "Rolle",
          quantity: 10,
          price_cents: 650,
          supplier: "Shop",
          note: "Notiz",
          status: "ordered",
          ordered_by_name: "TEC Team",
          ordered_at: Date.now(),
        },
      ],
    };
    const calls: any[] = [];
    const sequence: string[] = [];
    let createBody: any = null;
    let refreshes = 0;
    client.host.api.post = async (path: string, body: any) => {
      calls.push(["post", path, body]);
      sequence.push(`post:${path}`);
      if (path === "/orders") createBody = body;
      return path === "/orders/clear-delivered" ? { ok: true, removed: 2 } : { ok: true };
    };
    client.host.api.del = async (path: string) => {
      calls.push(["del", path]);
      sequence.push(`del:${path}`);
      return { ok: true };
    };
    const cleanup = client.page.mount(
      { querySelector: (selector: string) => (selector === "#consumable-orders-page" ? pageEl : null) },
      data,
      { refresh: () => (refreshes += 1) },
    );
    expect(typeof cleanup).toBe("function");
    expect(pageEl.listenerCount("submit")).toBe(1);
    expect(pageEl.listenerCount("change")).toBe(1);
    expect(pageEl.listenerCount("input")).toBe(1);
    expect(pageEl.listenerCount("click")).toBe(1);

    const submitButton = { disabled: false };
    const form: any = {
      id: "reorder-create-form",
      querySelector: (selector: string) => (selector === 'button[type="submit"]' ? submitButton : null),
    };
    pageEl.emit("submit", { preventDefault: () => undefined, target: form });
    await tick();
    expect(createBody).toEqual({
      consumable_id: "tape-2",
      name: "Kabelbinder",
      unit: "Pack",
      supplier: "",
      price_cents: 125,
      quantity: 6,
      note: "Bitte mitbestellen",
    });
    expect(refreshes).toBe(1);
    expect(submitButton.disabled).toBe(true);

    const pickButton: any = {
      closest: (selector: string) => (selector === "[data-reorder-pick]" ? pickButton : null),
      getAttribute: (name: string) => (name === "data-reorder-pick" ? "tape-2" : null),
    };
    selectEl.value = "";
    qtyEl.value = "1";
    pageEl.emit("click", { target: pickButton });
    expect(selectEl.value).toBe("tape-2");
    expect(qtyEl.value).toBe("6");
    expect(itemHintEl.textContent).toContain("Bestand: 1 Pack");
    expect(costHintEl.textContent).toContain("Geschätzter Bestellwert");

    const selectChange: any = { closest: (selector: string) => (selector === "#reorder-item" ? selectChange : null) };
    pageEl.emit("change", { target: selectChange });
    expect(qtyEl.value).toBe("6");
    qtyEl.value = "3";
    const qtyInput: any = { closest: (selector: string) => (selector === "#reorder-qty" ? qtyInput : null) };
    pageEl.emit("input", { target: qtyInput });
    expect(costHintEl.textContent).toContain("3,75");

    const originalFetch = globalThis.fetch;
    let adjustRequest: any = null;
    let fetchCalls = 0;
    let fetchMode: "success" | "notFound" | "serverError" = "success";
    globalThis.fetch = (async (input: any, init: any = {}) => {
      fetchCalls += 1;
      sequence.push("fetch:adjust");
      adjustRequest = { url: String(input), method: init.method, body: JSON.parse(String(init.body || "{}")) };
      if (fetchMode === "notFound") {
        return new Response(JSON.stringify({ error: "Verbrauchsmaterial nicht gefunden." }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      if (fetchMode === "serverError") {
        return new Response(JSON.stringify({ error: "Bestand konnte nicht gespeichert werden." }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true, qty: 12 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const receiveButton: any = {
        disabled: false,
        closest: (selector: string) => (selector === "[data-reorder-receive]" ? receiveButton : null),
        getAttribute: (name: string) => (name === "data-reorder-receive" ? "order-1" : null),
      };
      const beforeReceive = refreshes;
      const beforeReceiveSequence = sequence.length;
      pageEl.emit("click", { target: receiveButton });
      await Bun.sleep(10);
      expect(adjustRequest).toEqual({
        url: "/api/inventory/consumables/tape-1/adjust",
        method: "POST",
        body: { delta: 10, reason: "Nachbestellung" },
      });
      expect(sequence.slice(beforeReceiveSequence)).toEqual([
        "post:/orders/order-1/receiving",
        "fetch:adjust",
        "post:/orders/order-1/received",
      ]);
      expect(refreshes).toBe(beforeReceive + 1);
      expect(fetchCalls).toBe(1);
      expect(receiveButton.disabled).toBe(true);

      const completeButton: any = {
        disabled: false,
        closest: (selector: string) => (selector === "[data-reorder-complete]" ? completeButton : null),
        getAttribute: (name: string) => (name === "data-reorder-complete" ? "order-1" : null),
      };
      const beforeComplete = refreshes;
      pageEl.emit("click", { target: completeButton });
      await Bun.sleep(5);
      expect(calls.filter((entry) => entry[0] === "post" && entry[1] === "/orders/order-1/received")).toHaveLength(2);
      expect(fetchCalls).toBe(1);
      expect(refreshes).toBe(beforeComplete + 1);

      const releaseButton: any = {
        disabled: false,
        closest: (selector: string) => (selector === "[data-reorder-release]" ? releaseButton : null),
        getAttribute: (name: string) => (name === "data-reorder-release" ? "order-1" : null),
      };
      const beforeRelease = refreshes;
      pageEl.emit("click", { target: releaseButton });
      await Bun.sleep(5);
      expect(calls.some((entry) => entry[0] === "post" && entry[1] === "/orders/order-1/release")).toBe(true);
      expect(refreshes).toBe(beforeRelease + 1);

      fetchMode = "notFound";
      const failedReceive: any = {
        disabled: false,
        closest: (selector: string) => (selector === "[data-reorder-receive]" ? failedReceive : null),
        getAttribute: (name: string) => (name === "data-reorder-receive" ? "order-1" : null),
      };
      const beforeFailure = refreshes;
      const beforeFailureSequence = sequence.length;
      pageEl.emit("click", { target: failedReceive });
      await Bun.sleep(10);
      expect(sequence.slice(beforeFailureSequence)).toEqual([
        "post:/orders/order-1/receiving",
        "fetch:adjust",
        "post:/orders/order-1/release",
      ]);
      expect(fetchCalls).toBe(2);
      expect(calls.filter((entry) => entry[0] === "post" && entry[1] === "/orders/order-1/received")).toHaveLength(2);
      expect(refreshes).toBe(beforeFailure + 1);

      fetchMode = "serverError";
      const serverErrorReceive: any = {
        disabled: false,
        closest: (selector: string) => (selector === "[data-reorder-receive]" ? serverErrorReceive : null),
        getAttribute: (name: string) => (name === "data-reorder-receive" ? "order-1" : null),
      };
      const beforeServerError = refreshes;
      const beforeServerErrorSequence = sequence.length;
      pageEl.emit("click", { target: serverErrorReceive });
      await Bun.sleep(10);
      expect(sequence.slice(beforeServerErrorSequence)).toEqual([
        "post:/orders/order-1/receiving",
        "fetch:adjust",
      ]);
      expect(fetchCalls).toBe(3);
      expect(calls.filter((entry) => entry[0] === "post" && entry[1] === "/orders/order-1/received")).toHaveLength(2);
      expect(refreshes).toBe(beforeServerError + 1);

      const cancelButton: any = {
        disabled: false,
        closest: (selector: string) => (selector === "[data-reorder-cancel]" ? cancelButton : null),
        getAttribute: (name: string) => (name === "data-reorder-cancel" ? "order-1" : null),
      };
      const beforeCancel = refreshes;
      pageEl.emit("click", { target: cancelButton });
      await Bun.sleep(5);
      expect(calls.some((entry) => entry[0] === "del" && entry[1] === "/orders/order-1")).toBe(true);
      expect(refreshes).toBe(beforeCancel + 1);

      const clearButton: any = {
        disabled: false,
        closest: (selector: string) => (selector === "#reorder-clear-delivered" ? clearButton : null),
      };
      const beforeClear = refreshes;
      pageEl.emit("click", { target: clearButton });
      await Bun.sleep(5);
      expect(calls.some((entry) => entry[0] === "post" && entry[1] === "/orders/clear-delivered")).toBe(true);
      expect(refreshes).toBe(beforeClear + 1);

      const refreshButton: any = {
        closest: (selector: string) => (selector === "#reorder-refresh" ? refreshButton : null),
      };
      const beforeRefresh = refreshes;
      pageEl.emit("click", { target: refreshButton });
      expect(refreshes).toBe(beforeRefresh + 1);

      const callsBeforeCleanup = calls.length;
      cleanup();
      expect(pageEl.listenerCount("submit")).toBe(0);
      expect(pageEl.listenerCount("change")).toBe(0);
      expect(pageEl.listenerCount("input")).toBe(0);
      expect(pageEl.listenerCount("click")).toBe(0);
      pageEl.emit("submit", { preventDefault: () => undefined, target: form });
      await tick();
      expect(calls.length).toBe(callsBeforeCleanup);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("consumable orders server enforces permissions, open limit and history pruning", async () => {
    const serverModule: any = await import(
      pathToFileURL(join(root, "tools", "plugin-src", "consumable-orders", "server.js")).href
    );
    const handlers = new Map<string, Function>();
    let orders: any[] = [];
    const api = {
      store: {
        get(key: string, fallback: any) {
          return key === "orders" ? structuredClone(orders) : fallback;
        },
        set(key: string, value: any) {
          if (key !== "orders") throw new Error(`Unerwarteter Speicherschlüssel: ${key}`);
          orders = structuredClone(value);
        },
      },
      changed: () => undefined,
      log: () => undefined,
      get: (path: string, handler: Function) => handlers.set(`GET ${path}`, handler),
      post: (path: string, handler: Function) => handlers.set(`POST ${path}`, handler),
      del: (path: string, handler: Function) => handlers.set(`DELETE ${path}`, handler),
      patch: (path: string, handler: Function) => handlers.set(`PATCH ${path}`, handler),
      put: (path: string, handler: Function) => handlers.set(`PUT ${path}`, handler),
    };
    serverModule.default(api);
    const viewer = {
      id: "u-view",
      username: "viewer",
      display_name: "Nur Ansicht",
      role: "teacher",
      permissions: "[]",
      denied_permissions: "[]",
    };
    const manager = {
      id: "u-manage",
      username: "manager",
      display_name: "TEC Team",
      role: "staff",
      permissions: "[]",
      denied_permissions: "[]",
    };
    const grantedTeacher = { ...viewer, permissions: JSON.stringify(["inventory.manage"]) };
    const deniedStaff = { ...manager, denied_permissions: JSON.stringify(["inventory.manage"]) };
    const run = async (
      method: string,
      path: string,
      params: Record<string, string> = {},
      body: any = {},
      user: any = manager,
    ) => {
      const handler = handlers.get(`${method} ${path}`);
      if (!handler) throw new Error(`Route fehlt: ${method} ${path}`);
      return handler({
        params,
        user,
        json: (data: any, status = 200) => ({ status, data }),
        body: async () => body,
      });
    };
    const orderBody = (index: number) => ({
      consumable_id: `item-${index}`,
      name: `Artikel ${index}`,
      unit: "Stück",
      supplier: "Testlieferant",
      price_cents: 100,
      quantity: 1,
      note: "",
    });
    const deliver = async (id: string) => {
      expect((await run("POST", "/orders/:id/receiving", { id })).status).toBe(200);
      expect((await run("POST", "/orders/:id/received", { id })).status).toBe(200);
    };

    const readAsViewer = await run("GET", "/orders", {}, {}, viewer);
    expect(readAsViewer.status).toBe(200);
    expect(readAsViewer.data.viewer).toMatchObject({ can_manage: false });
    expect((await run("POST", "/orders", {}, orderBody(1), viewer)).status).toBe(403);
    expect((await run("POST", "/orders", {}, orderBody(1), deniedStaff)).status).toBe(403);
    expect((await run("POST", "/orders/clear-delivered", {}, {}, viewer)).status).toBe(403);
    const granted = await run("POST", "/orders", {}, orderBody(1), grantedTeacher);
    expect(granted.status).toBe(201);
    expect((await run("POST", "/orders/:id/receiving", { id: granted.data.order.id }, {}, viewer)).status).toBe(403);
    expect((await run("DELETE", "/orders/:id", { id: granted.data.order.id }, {}, viewer)).status).toBe(403);

    orders = [];
    const createdIds: string[] = [];
    for (let index = 0; index < 80; index += 1) {
      const created = await run("POST", "/orders", {}, orderBody(index));
      expect(created.status).toBe(201);
      createdIds.push(created.data.order.id);
    }
    const overflow = await run("POST", "/orders", {}, orderBody(80));
    expect(overflow.status).toBe(409);
    expect(overflow.data.error).toContain("80 offene Bestellungen");

    expect((await run("POST", "/orders/:id/receiving", { id: createdIds[0] }, {}, manager)).status).toBe(200);
    expect((await run("DELETE", "/orders/:id", { id: createdIds[0] }, {}, manager)).status).toBe(409);
    expect((await run("POST", "/orders/:id/receiving", { id: createdIds[0] }, {}, manager)).status).toBe(409);
    expect((await run("POST", "/orders/:id/release", { id: createdIds[0] }, {}, manager)).status).toBe(200);
    expect((await run("DELETE", "/orders/:id", { id: createdIds[0] }, {}, manager)).status).toBe(200);
    expect((await run("POST", "/orders", {}, orderBody(80), manager)).status).toBe(201);
    expect((await run("POST", "/orders", {}, orderBody(81), manager)).status).toBe(409);

    orders = [];
    let firstDeliveredId = "";
    for (let index = 0; index < 200; index += 1) {
      const created = await run("POST", "/orders", {}, orderBody(index));
      expect(created.status).toBe(201);
      if (index === 0) firstDeliveredId = created.data.order.id;
      await deliver(created.data.order.id);
    }
    expect(orders).toHaveLength(200);
    expect(orders.some((order) => order.id === firstDeliveredId)).toBe(true);
    const extra = await run("POST", "/orders", {}, orderBody(201), manager);
    expect(extra.status).toBe(201);
    expect(orders).toHaveLength(200);
    expect(orders.some((order) => order.id === firstDeliveredId)).toBe(false);
    expect(orders.some((order) => order.id === extra.data.order.id)).toBe(true);
    expect(orders.filter((order) => order.status === "ordered")).toHaveLength(1);
    expect(orders.filter((order) => order.status === "delivered")).toHaveLength(199);
  });

  test("duty roster serves weekly plan, today view, substitutions and read-only access", async () => {
    await createUser("plugin2.duty.anna", { display_name: "Anna Dienst" });
    await createUser("plugin2.duty.ben", { display_name: "Ben Vertretung" });
    const refs = await call("GET", "/api/refs", undefined, staffCookie);
    expect(refs.status).toBe(200);
    const anna = refs.data.users.find((user: any) => user.username === "plugin2.duty.anna");
    const ben = refs.data.users.find((user: any) => user.username === "plugin2.duty.ben");
    const staffUser = refs.data.users.find((user: any) => user.username === "plugin2.staff");
    expect(anna).toMatchObject({ display_name: "Anna Dienst", role: "teacher" });
    expect(ben).toMatchObject({ display_name: "Ben Vertretung", role: "teacher" });
    expect(staffUser?.display_name).toBe("TEC Team");
    const annaCookie = await login("plugin2.duty.anna", "PluginUser2026!");
    const benCookie = await login("plugin2.duty.ben", "PluginUser2026!");
    const calendarFeedFor = async (cookie: string) => {
      const token = await call("POST", "/api/calendar/token", {}, cookie);
      expect(token.status).toBe(200);
      const feed = await call("GET", `/api/calendar/${token.data.token}.ics`, undefined, "");
      expect(feed.status).toBe(200);
      expect(String(feed.headers.get("content-type"))).toContain("text/calendar");
      return String(feed.data);
    };

    const empty = await call("GET", "/api/plugins/duty-roster/entries", undefined, teacherCookie);
    expect(empty.status).toBe(200);
    expect(empty.data.entries).toEqual([]);
    expect(empty.data.viewer).toMatchObject({ role: "teacher", can_manage: false });
    expect(empty.data.limits).toEqual({ max_entries: 500, max_title: 80, max_note: 240 });
    const restricted = await call("GET", "/api/plugins/duty-roster/entries", undefined, noInventoryCookie);
    expect(restricted.status).toBe(200);
    expect(restricted.data.viewer.can_manage).toBe(false);

    const today = localDateKey(new Date());
    const weekStart = localWeekStart(today);
    const weekEntryDate = today === weekStart ? addLocalDays(today, 1) : weekStart;
    const nextWeekDate = addLocalDays(weekStart, 7);
    const baseEntry = {
      date: today,
      start: "07:45",
      end: "08:00",
      title: "Frühdienst",
      user_id: anna.id,
      user_name: "Anna Dienst",
      note: 'Treffpunkt <img src=x onerror="alert(1)">',
    };
    const invalidEntries = [
      {},
      { ...baseEntry, date: "" },
      { ...baseEntry, date: "2026-02-30" },
      { ...baseEntry, date: "18.12.2026" },
      { ...baseEntry, date: "1999-12-31" },
      { ...baseEntry, start: "24:00" },
      { ...baseEntry, start: "8:00" },
      { ...baseEntry, end: "08:60" },
      { ...baseEntry, start: "10:00", end: "10:00" },
      { ...baseEntry, start: "11:00", end: "10:00" },
      { ...baseEntry, title: "x".repeat(81) },
      { ...baseEntry, user_id: "" },
      { ...baseEntry, user_id: "../falsch" },
      { ...baseEntry, user_name: "   " },
      { ...baseEntry, user_name: "x".repeat(121) },
      { ...baseEntry, note: "x".repeat(241) },
    ];
    for (const body of invalidEntries) {
      expect((await call("POST", "/api/plugins/duty-roster/entries", body, staffCookie)).status).toBe(400);
    }
    expect((await call("POST", "/api/plugins/duty-roster/entries", baseEntry, teacherCookie)).status).toBe(403);
    expect((await call("POST", "/api/plugins/duty-roster/entries", baseEntry, noInventoryCookie)).status).toBe(403);

    const createdToday = await call("POST", "/api/plugins/duty-roster/entries", baseEntry, staffCookie);
    expect(createdToday.status).toBe(201);
    const todayEntry = createdToday.data.entry;
    expect(todayEntry).toMatchObject({
      date: today,
      start: "07:45",
      end: "08:00",
      title: "Frühdienst",
      user_id: anna.id,
      user_name: "Anna Dienst",
      created_by_name: "TEC Team",
      substitute_user_id: null,
      substitute_name: null,
    });
    expect(todayEntry.id).toBeTruthy();
    expect(todayEntry.note).toContain("<img src=x");

    const createdToday2 = await call(
      "POST",
      "/api/plugins/duty-roster/entries",
      { date: today, start: "11:30", end: "12:00", title: "Pause", user_id: staffUser.id, user_name: "TEC Team", note: "" },
      staffCookie,
    );
    expect(createdToday2.status).toBe(201);
    const todayEntry2 = createdToday2.data.entry;

    const createdWeek = await call(
      "POST",
      "/api/plugins/duty-roster/entries",
      { date: weekEntryDate, start: "09:30", end: "09:45", title: "", user_id: anna.id, user_name: "Anna Dienst" },
      staffCookie,
    );
    expect(createdWeek.status).toBe(201);
    expect(createdWeek.data.entry.title).toBe("Dienst");
    const weekEntry = createdWeek.data.entry;

    const createdNext = await call(
      "POST",
      "/api/plugins/duty-roster/entries",
      { date: nextWeekDate, start: "08:00", end: "08:30", title: "Folgewoche Spezial", user_id: ben.id, user_name: "Ben Vertretung" },
      staffCookie,
    );
    expect(createdNext.status).toBe(201);
    const nextEntry = createdNext.data.entry;

    const missingUserEntry = await call(
      "POST",
      "/api/plugins/duty-roster/entries",
      { date: today, start: "13:00", end: "13:15", title: "Gastdienst", user_id: "missing-user", user_name: 'Gast <img src=x onerror="alert(1)">', note: "" },
      staffCookie,
    );
    expect(missingUserEntry.status).toBe(201);
    const missingEntry = missingUserEntry.data.entry;

    const listed = await call("GET", "/api/plugins/duty-roster/entries", undefined, staffCookie);
    expect(listed.status).toBe(200);
    expect(listed.data.viewer).toMatchObject({ display_name: "TEC Team", can_manage: true });
    const listedIds = listed.data.entries.map((entry: any) => entry.id);
    expect(listedIds).toEqual(expect.arrayContaining([todayEntry.id, todayEntry2.id, weekEntry.id, nextEntry.id, missingEntry.id]));
    const sortedKeys = listed.data.entries.map((entry: any) => `${entry.date} ${entry.start}`);
    expect([...sortedKeys].sort()).toEqual(sortedKeys);

    expect((await call("POST", `/api/plugins/duty-roster/entries/${todayEntry.id}/substitute`, { substitute_user_id: ben.id, substitute_name: "Ben Vertretung", note: "Krankheit" }, teacherCookie)).status).toBe(403);
    expect((await call("POST", "/api/plugins/duty-roster/entries/does-not-exist/substitute", { substitute_user_id: ben.id, substitute_name: "Ben Vertretung" }, staffCookie)).status).toBe(404);
    const invalidSubstitutes = [
      { substitute_user_id: anna.id, substitute_name: "Anna Dienst", note: "" },
      { substitute_user_id: "", substitute_name: "Ben Vertretung" },
      { substitute_user_id: ben.id, substitute_name: "" },
      { substitute_user_id: "../falsch", substitute_name: "Ben Vertretung" },
      { substitute_user_id: ben.id, substitute_name: "Ben Vertretung", note: "x".repeat(241) },
    ];
    for (const body of invalidSubstitutes) {
      expect((await call("POST", `/api/plugins/duty-roster/entries/${todayEntry.id}/substitute`, body, staffCookie)).status).toBe(400);
    }
    const substituted = await call(
      "POST",
      `/api/plugins/duty-roster/entries/${todayEntry.id}/substitute`,
      { substitute_user_id: ben.id, substitute_name: "Ben Vertretung", note: "Krankheit" },
      staffCookie,
    );
    expect(substituted.status).toBe(200);
    expect(substituted.data.entry).toMatchObject({
      substitute_user_id: ben.id,
      substitute_name: "Ben Vertretung",
      substitute_note: "Krankheit",
      substitute_set_by_name: "TEC Team",
    });

    const benNotices = await call("GET", "/api/notifications", undefined, benCookie);
    const substituteNotices = benNotices.data.notifications.filter((notice: any) => notice.kind === "duty.substitute");
    expect(substituteNotices).toHaveLength(1);
    expect(substituteNotices[0]).toMatchObject({
      user_id: ben.id,
      kind: "duty.substitute",
      title: "Neue Vertretung im TEC-Dienstplan",
      level: "info",
      link: "/plugins/duty-roster",
    });
    expect(String(substituteNotices[0].body)).toContain("Frühdienst am ");
    expect(String(substituteNotices[0].body)).toContain("Vertretung für Anna Dienst");
    expect(String(substituteNotices[0].body)).toContain("Grund: Krankheit");
    const annaNotices = await call("GET", "/api/notifications", undefined, annaCookie);
    expect(annaNotices.data.notifications.filter((notice: any) => notice.kind === "duty.substitute")).toEqual([]);
    const repeatedSubstitute = await call(
      "POST",
      `/api/plugins/duty-roster/entries/${todayEntry.id}/substitute`,
      { substitute_user_id: ben.id, substitute_name: "Ben Vertretung", note: "Krankheit" },
      staffCookie,
    );
    expect(repeatedSubstitute.status).toBe(200);
    expect(
      (await call("GET", "/api/notifications", undefined, benCookie)).data.notifications.filter(
        (notice: any) => notice.kind === "duty.substitute",
      ),
    ).toHaveLength(1);

    const benFeed = await calendarFeedFor(benCookie);
    expect(benFeed).toContain(`UID:duty-${todayEntry.id}@tecstation`);
    expect(benFeed).toContain("SUMMARY:Vertretung: Frühdienst");
    expect(benFeed).toContain("DESCRIPTION:Vertretung für Anna Dienst");
    expect(benFeed).toContain("Grund: Krankheit");
    expect(benFeed).toContain("/#/plugins/duty-roster");
    expect(benFeed).toContain(`UID:duty-${nextEntry.id}@tecstation`);
    expect(benFeed).toContain("SUMMARY:Dienst: Folgewoche Spezial");
    const annaFeed = await calendarFeedFor(annaCookie);
    expect(annaFeed).not.toContain(`UID:duty-${todayEntry.id}@tecstation`);
    expect(annaFeed).toContain(`UID:duty-${weekEntry.id}@tecstation`);
    expect(annaFeed).toContain("SUMMARY:Dienst: Dienst");

    const loadDutyData = async (page: any, cookie: string) => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = ((input: any, init: any = {}) => {
        const url = typeof input === "string" && input.startsWith("/") ? base + input : input;
        const headers = new Headers(init.headers || {});
        headers.set("cookie", cookie);
        return originalFetch(url, { ...init, headers });
      }) as typeof fetch;
      try {
        return await page.load({});
      } finally {
        globalThis.fetch = originalFetch;
      }
    };
    const client = await loadClientModule("duty-roster", "duty-roster", staffCookie);
    expect(client.nav).toMatchObject({ label: "TEC-Dienstplan", icon: "calendar" });
    expect(client.page.refreshOn).toEqual(["plugin:duty-roster", "users"]);
    expect(client.page.mount({ querySelector: () => null }, { viewer: { can_manage: false }, users: [], entries: [] }, { refresh: () => undefined })).toBeUndefined();
    const clientData = await loadDutyData(client.page, staffCookie);
    expect(clientData.viewer).toMatchObject({ can_manage: true });
    expect(clientData.limits).toEqual({ max_entries: 500, max_title: 80, max_note: 240 });
    expect(clientData.schedule).toMatchObject({ timezone: "Europe/Berlin" });
    expect(clientData.schedule.local_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(clientData.schedule.local_time).toMatch(/^\d{2}:\d{2}$/);
    expect(typeof clientData.schedule.received_at).toBe("number");
    expect(clientData.users.map((user: any) => user.id)).toEqual(expect.arrayContaining([anna.id, ben.id, staffUser.id]));
    expect(clientData.entries.map((entry: any) => entry.id)).toEqual(expect.arrayContaining([todayEntry.id, nextEntry.id]));
    const html = client.page.render(clientData);
    expect(html).toContain("TEC-Dienstplan");
    expect(html).toContain("Heute im Dienst");
    expect(html).toContain("Wochenplan");
    expect(html).toContain("Frühdienst");
    expect(html).toContain("Anna Dienst");
    expect(html).toContain("Ben Vertretung");
    expect(html).toContain("Vertretung für Anna Dienst");
    expect(html).toContain("Krankheit");
    expect(html).not.toContain("Anna Dienst · Lehrkraft");
    expect(html).toContain("TEC Team · Ausleihteam / AG");
    expect(html).toContain('id="duty-today-card"');
    expect(html).toContain('id="duty-week-card"');
    expect(html).toContain('id="duty-week-range"');
    expect(html).toContain('id="duty-entry-form"');
    expect(html).toContain('min="2000-01-01"');
    expect(html).toContain('max="2100-12-31"');
    expect(html).toContain('id="duty-title" maxlength="80"');
    expect(html).toContain('id="duty-note" maxlength="240"');
    expect(html).toContain('id="duty-substitute-note" maxlength="240"');
    expect(html).toContain('id="duty-substitute-form"');
    expect(html).toContain(`data-duty-pick-substitute="${todayEntry.id}"`);
    expect(html).toContain(`data-duty-remove-substitute="${todayEntry.id}"`);
    expect(html).toContain(`data-duty-delete="${todayEntry.id}"`);
    for (let offset = 0; offset < 7; offset += 1) {
      expect(html).toContain(`data-duty-day="${addLocalDays(weekStart, offset)}"`);
    }
    expect(html).toContain("Treffpunkt &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("Gast &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("Folgewoche Spezial");
    expect(html).not.toContain(nextEntry.id);

    const teacherClient = await loadClientModule("duty-roster", "duty-roster", teacherCookie);
    const teacherData = await loadDutyData(teacherClient.page, teacherCookie);
    expect(teacherData.viewer).toMatchObject({ can_manage: false });
    const teacherHtml = teacherClient.page.render(teacherData);
    expect(teacherHtml).toContain("Nur zur Ansicht. Dienste und Vertretungen bearbeitet das TEC-Team.");
    expect(teacherHtml).toContain("Ben Vertretung");
    expect(teacherHtml).toContain("Frühdienst");
    expect(teacherHtml).toContain("Krankheit");
    expect(teacherHtml).not.toContain('id="duty-entry-form"');
    expect(teacherHtml).not.toContain('id="duty-substitute-form"');
    expect(teacherHtml).not.toContain("data-duty-pick-substitute=");
    expect(teacherHtml).not.toContain("data-duty-remove-substitute=");
    expect(teacherHtml).not.toContain("data-duty-delete=");
    expect(client.page.render({ viewer: { can_manage: true }, users: [], entries: [] })).toContain("Heute sind keine Dienste eingetragen.");

    const changedSubstitute = await call(
      "POST",
      `/api/plugins/duty-roster/entries/${todayEntry.id}/substitute`,
      { substitute_user_id: staffUser.id, substitute_name: "TEC Team", note: "Fortbildung" },
      staffCookie,
    );
    expect(changedSubstitute.status).toBe(200);
    expect(changedSubstitute.data.entry).toMatchObject({
      substitute_user_id: staffUser.id,
      substitute_name: "TEC Team",
      substitute_note: "Fortbildung",
      substitute_set_by_name: "TEC Team",
    });
    const staffSubstituteNotices = (await call("GET", "/api/notifications", undefined, staffCookie)).data.notifications.filter(
      (notice: any) => notice.kind === "duty.substitute",
    );
    expect(staffSubstituteNotices).toHaveLength(1);
    expect(String(staffSubstituteNotices[0].body)).toContain("Vertretung für Anna Dienst");
    expect(String(staffSubstituteNotices[0].body)).toContain("Grund: Fortbildung");
    const benNoticesAfterChange = (await call("GET", "/api/notifications", undefined, benCookie)).data.notifications.filter(
      (notice: any) => notice.kind === "duty.substitute",
    );
    expect(benNoticesAfterChange).toHaveLength(2);
    expect(benNoticesAfterChange[0]).toMatchObject({
      title: "Vertretung im TEC-Dienstplan entfallen",
      link: "/plugins/duty-roster",
      user_id: ben.id,
    });
    expect(String(benNoticesAfterChange[0].body)).toContain("Du bist nicht mehr als Vertretung eingetragen.");
    const benFeedChanged = await calendarFeedFor(benCookie);
    expect(benFeedChanged).not.toContain(`UID:duty-${todayEntry.id}@tecstation`);
    const staffFeed = await calendarFeedFor(staffCookie);
    expect(staffFeed).toContain(`UID:duty-${todayEntry.id}@tecstation`);
    expect(staffFeed).toContain("SUMMARY:Vertretung: Frühdienst");

    expect((await call("DELETE", `/api/plugins/duty-roster/entries/${todayEntry.id}/substitute`, undefined, teacherCookie)).status).toBe(403);
    const removedSubstitute = await call("DELETE", `/api/plugins/duty-roster/entries/${todayEntry.id}/substitute`, undefined, staffCookie);
    expect(removedSubstitute.status).toBe(200);
    expect(removedSubstitute.data.entry).toMatchObject({ substitute_user_id: null, substitute_name: null, substitute_note: "" });
    const staffNoticesAfterRemoval = (await call("GET", "/api/notifications", undefined, staffCookie)).data.notifications.filter(
      (notice: any) => notice.kind === "duty.substitute",
    );
    expect(staffNoticesAfterRemoval).toHaveLength(2);
    expect(staffNoticesAfterRemoval[0]).toMatchObject({ title: "Vertretung im TEC-Dienstplan entfallen", link: "/plugins/duty-roster" });
    expect(String(staffNoticesAfterRemoval[0].body)).toContain("Frühdienst am ");
    expect(String(staffNoticesAfterRemoval[0].body)).toContain("Du bist nicht mehr als Vertretung eingetragen.");
    expect(
      (await call("GET", "/api/notifications", undefined, benCookie)).data.notifications.filter(
        (notice: any) => notice.kind === "duty.substitute",
      ),
    ).toHaveLength(2);
    const annaFeedRestored = await calendarFeedFor(annaCookie);
    expect(annaFeedRestored).toContain(`UID:duty-${todayEntry.id}@tecstation`);
    expect(annaFeedRestored).toContain("SUMMARY:Dienst: Frühdienst");
    const staffFeedRemoved = await calendarFeedFor(staffCookie);
    expect(staffFeedRemoved).not.toContain(`UID:duty-${todayEntry.id}@tecstation`);
    expect((await call("DELETE", `/api/plugins/duty-roster/entries/${todayEntry.id}/substitute`, undefined, staffCookie)).status).toBe(404);

    expect((await call("DELETE", `/api/plugins/duty-roster/entries/${todayEntry.id}`, undefined, teacherCookie)).status).toBe(403);
    for (const id of [todayEntry.id, todayEntry2.id, weekEntry.id, nextEntry.id, missingEntry.id]) {
      expect((await call("DELETE", `/api/plugins/duty-roster/entries/${id}`, undefined, staffCookie)).status).toBe(200);
    }
    expect((await call("DELETE", `/api/plugins/duty-roster/entries/${todayEntry.id}`, undefined, staffCookie)).status).toBe(404);
    const finalList = await call("GET", "/api/plugins/duty-roster/entries", undefined, staffCookie);
    expect(finalList.data.entries).toEqual([]);
  });

  test("duty roster client wires create, substitute, navigation and cleanup without stacking", async () => {
    const client = await loadClientModule("duty-roster", "duty-roster", staffCookie);
    const tick = () => Bun.sleep(0);
    const listeners = new Map<string, Set<Function>>();
    const today = localDateKey(new Date());
    const weekStart = localWeekStart(today);
    const nextWeekStart = addLocalDays(weekStart, 7);
    const users = [
      { id: "anna", display_name: "Anna Dienst", username: "anna", role: "teacher" },
      { id: "ben", display_name: "Ben Vertretung", username: "ben", role: "teacher" },
    ];
    const todayEntry = {
      id: "entry-today",
      date: today,
      start: "08:00",
      end: "08:15",
      title: "Frühdienst",
      user_id: "anna",
      user_name: "Anna Dienst",
      note: "",
      substitute_user_id: null,
      substitute_name: null,
      substitute_note: "",
      created_at: 1,
    };
    const nextEntry = {
      id: "entry-next",
      date: nextWeekStart,
      start: "09:00",
      end: "09:15",
      title: "Folgewoche Spezial",
      user_id: "ben",
      user_name: "Ben Vertretung",
      note: "",
      substitute_user_id: null,
      substitute_name: null,
      substitute_note: "",
      created_at: 2,
    };
    const data = { viewer: { can_manage: true }, users, entries: [todayEntry, nextEntry] };
    const weekPart = (html: string) => {
      const start = html.indexOf('id="duty-week-card"');
      const end = html.indexOf('id="duty-create-card"', start);
      return html.slice(start, end > start ? end : undefined);
    };
    const todayPart = (html: string) => {
      const start = html.indexOf('id="duty-today-card"');
      const end = html.indexOf('id="duty-week-card"', start);
      return html.slice(start, end > start ? end : undefined);
    };
    const fixedEntries = [
      {
        id: "fixed-mon",
        date: "2030-01-07",
        start: "08:00",
        end: "09:00",
        title: "Montagsdienst",
        user_id: "anna",
        user_name: "Anna Dienst",
        note: "",
        substitute_user_id: null,
        substitute_name: null,
        substitute_note: "",
        created_at: 1,
      },
      {
        id: "fixed-tue",
        date: "2030-01-08",
        start: "08:00",
        end: "09:00",
        title: "Dienstagdienst",
        user_id: "ben",
        user_name: "Ben Vertretung",
        note: "",
        substitute_user_id: null,
        substitute_name: null,
        substitute_note: "",
        created_at: 2,
      },
    ];
    const fixedData = {
      viewer: { can_manage: true },
      users,
      entries: fixedEntries,
      schedule: { timezone: "Pacific/Kiritimati", local_date: "2030-01-07", local_time: "08:30" },
    };
    const fixedHtml = client.page.render(fixedData);
    expect(todayPart(fixedHtml)).toContain("Montag, 07.01.2030");
    expect(todayPart(fixedHtml)).toContain("Montagsdienst");
    expect(todayPart(fixedHtml)).not.toContain("Dienstagdienst");
    expect(todayPart(fixedHtml)).toContain("Jetzt im Dienst");
    for (let offset = 0; offset < 7; offset += 1) {
      expect(weekPart(fixedHtml)).toContain(`data-duty-day="${addLocalDays("2030-01-07", offset)}"`);
    }
    expect(weekPart(fixedHtml)).toContain("Montagsdienst");
    expect(weekPart(fixedHtml)).toContain("Dienstagdienst");
    const rolloverHtml = client.page.render({
      ...fixedData,
      schedule: {
        timezone: "Pacific/Kiritimati",
        local_date: "2030-01-07",
        local_time: "23:55",
        received_at: Date.now() - 10 * 60 * 1000,
      },
    });
    expect(todayPart(rolloverHtml)).toContain("Dienstag, 08.01.2030");
    expect(todayPart(rolloverHtml)).toContain("Dienstagdienst");
    expect(todayPart(rolloverHtml)).not.toContain("Montagsdienst");
    expect(todayPart(rolloverHtml)).not.toContain("Jetzt im Dienst");
    const customLimitsHtml = client.page.render({
      ...data,
      limits: { max_entries: 10, max_title: 4, max_note: 6 },
    });
    expect(customLimitsHtml).toContain('id="duty-title" maxlength="4"');
    expect(customLimitsHtml).toContain('id="duty-note" maxlength="6"');
    expect(customLimitsHtml).toContain('id="duty-substitute-note" maxlength="6"');
    expect(weekPart(client.page.render(data))).toContain("Frühdienst");
    expect(weekPart(client.page.render(data))).not.toContain("Folgewoche Spezial");

    const dateEl: any = { value: today };
    const startEl: any = { value: "09:00" };
    const endEl: any = { value: "09:30" };
    const titleEl: any = { value: "Pause" };
    const userEl: any = { value: "anna" };
    const noteEl: any = { value: "Bitte pünktlich" };
    const substituteEntryEl: any = { value: "entry-today" };
    const substituteUserEl: any = { value: "", focus: () => undefined };
    const substituteNoteEl: any = { value: "Krankheit" };
    const substituteHintEl: any = { textContent: "" };
    const substituteCardEl: any = { scrollIntoView: () => undefined };
    const pageEl: any = {
      addEventListener(type: string, handler: Function) {
        const set = listeners.get(type) || new Set();
        set.add(handler);
        listeners.set(type, set);
      },
      removeEventListener(type: string, handler: Function) {
        listeners.get(type)?.delete(handler);
      },
      emit(type: string, event: any = {}) {
        for (const handler of [...(listeners.get(type) || [])]) handler(event);
      },
      listenerCount(type: string) {
        return listeners.get(type)?.size || 0;
      },
      querySelector(selector: string) {
        if (selector === "#duty-date") return dateEl;
        if (selector === "#duty-start") return startEl;
        if (selector === "#duty-end") return endEl;
        if (selector === "#duty-title") return titleEl;
        if (selector === "#duty-user") return userEl;
        if (selector === "#duty-note") return noteEl;
        if (selector === "#duty-substitute-entry") return substituteEntryEl;
        if (selector === "#duty-substitute-user") return substituteUserEl;
        if (selector === "#duty-substitute-note") return substituteNoteEl;
        if (selector === "#duty-substitute-hint") return substituteHintEl;
        if (selector === "#duty-substitute-card") return substituteCardEl;
        return null;
      },
    };
    const calls: any[] = [];
    let refreshes = 0;
    client.host.api.post = async (path: string, body: any) => {
      calls.push(["post", path, body]);
      return { ok: true };
    };
    client.host.api.del = async (path: string) => {
      calls.push(["del", path]);
      return { ok: true };
    };
    const toasts: any[] = [];
    (client.host as any).toast = (message: string, type?: string) => toasts.push({ message, type });
    const cleanup = client.page.mount(
      { querySelector: (selector: string) => (selector === "#duty-roster-page" ? pageEl : null) },
      data,
      { refresh: () => (refreshes += 1) },
    );
    expect(typeof cleanup).toBe("function");
    expect(pageEl.listenerCount("submit")).toBe(1);
    expect(pageEl.listenerCount("change")).toBe(1);
    expect(pageEl.listenerCount("click")).toBe(1);

    const entryButton = { disabled: false };
    const entryForm: any = {
      id: "duty-entry-form",
      querySelector: (selector: string) => (selector === 'button[type="submit"]' ? entryButton : null),
    };
    dateEl.value = "2026-02-30";
    pageEl.emit("submit", { preventDefault: () => undefined, target: entryForm });
    await tick();
    expect(calls).toEqual([]);
    expect(toasts.at(-1)?.message).toContain("gültiges Datum");
    expect(entryButton.disabled).toBe(false);
    dateEl.value = today;
    pageEl.emit("submit", { preventDefault: () => undefined, target: entryForm });
    await tick();
    expect(calls).toContainEqual([
      "post",
      "/entries",
      { date: today, start: "09:00", end: "09:30", title: "Pause", user_id: "anna", user_name: "Anna Dienst", note: "Bitte pünktlich" },
    ]);
    expect(refreshes).toBe(1);
    expect(entryButton.disabled).toBe(true);

    const callsBeforeInvalid = calls.length;
    endEl.value = "09:00";
    pageEl.emit("submit", { preventDefault: () => undefined, target: entryForm });
    await tick();
    expect(calls.length).toBe(callsBeforeInvalid);
    expect(toasts.at(-1)?.message).toContain("Das Ende muss nach dem Beginn liegen.");
    endEl.value = "09:30";

    const substituteButton = { disabled: false };
    const substituteForm: any = {
      id: "duty-substitute-form",
      querySelector: (selector: string) => (selector === 'button[type="submit"]' ? substituteButton : null),
    };
    substituteUserEl.value = "anna";
    pageEl.emit("submit", { preventDefault: () => undefined, target: substituteForm });
    await tick();
    expect(calls.length).toBe(callsBeforeInvalid);
    expect(toasts.at(-1)?.message).toContain("andere Person");

    substituteUserEl.value = "ben";
    pageEl.emit("submit", { preventDefault: () => undefined, target: substituteForm });
    await tick();
    expect(calls).toContainEqual(["post", "/entries/entry-today/substitute", { substitute_user_id: "ben", substitute_name: "Ben Vertretung", note: "Krankheit" }]);
    expect(refreshes).toBe(2);
    expect(substituteButton.disabled).toBe(true);

    const pickButton: any = {
      closest: (selector: string) => (selector === "[data-duty-pick-substitute]" ? pickButton : null),
      getAttribute: (name: string) => (name === "data-duty-pick-substitute" ? "entry-today" : null),
    };
    substituteEntryEl.value = "";
    substituteUserEl.value = "ben";
    pageEl.emit("click", { target: pickButton });
    expect(substituteEntryEl.value).toBe("entry-today");
    expect(substituteUserEl.value).toBe("");
    expect(substituteHintEl.textContent).toContain("08:00–08:15");
    expect(substituteHintEl.textContent).toContain("Eingeteilt: Anna Dienst");

    const changeTarget: any = { closest: (selector: string) => (selector === "#duty-substitute-entry" ? changeTarget : null) };
    substituteHintEl.textContent = "";
    pageEl.emit("change", { target: changeTarget });
    expect(substituteHintEl.textContent).toContain("Eingeteilt: Anna Dienst");

    const originalWindow = (globalThis as any).window;
    (globalThis as any).window = { confirm: () => false };
    try {
      const cancelRemove: any = {
        disabled: false,
        closest: (selector: string) => (selector === "[data-duty-remove-substitute]" ? cancelRemove : null),
        getAttribute: (name: string) => (name === "data-duty-remove-substitute" ? "entry-today" : null),
      };
      const cancelDelete: any = {
        disabled: false,
        closest: (selector: string) => (selector === "[data-duty-delete]" ? cancelDelete : null),
        getAttribute: (name: string) => (name === "data-duty-delete" ? "entry-today" : null),
      };
      const callsBeforeCancel = calls.length;
      const refreshesBeforeCancel = refreshes;
      pageEl.emit("click", { target: cancelRemove });
      await tick();
      pageEl.emit("click", { target: cancelDelete });
      await tick();
      expect(calls.length).toBe(callsBeforeCancel);
      expect(refreshes).toBe(refreshesBeforeCancel);
      expect(cancelRemove.disabled).toBe(false);
      expect(cancelDelete.disabled).toBe(false);
    } finally {
      if (originalWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = originalWindow;
    }

    const removeButton: any = {
      disabled: false,
      closest: (selector: string) => (selector === "[data-duty-remove-substitute]" ? removeButton : null),
      getAttribute: (name: string) => (name === "data-duty-remove-substitute" ? "entry-today" : null),
    };
    pageEl.emit("click", { target: removeButton });
    await tick();
    expect(calls).toContainEqual(["del", "/entries/entry-today/substitute"]);
    expect(refreshes).toBe(3);
    expect(removeButton.disabled).toBe(true);

    const deleteButton: any = {
      disabled: false,
      closest: (selector: string) => (selector === "[data-duty-delete]" ? deleteButton : null),
      getAttribute: (name: string) => (name === "data-duty-delete" ? "entry-today" : null),
    };
    pageEl.emit("click", { target: deleteButton });
    await tick();
    expect(calls).toContainEqual(["del", "/entries/entry-today"]);
    expect(refreshes).toBe(4);
    expect(deleteButton.disabled).toBe(true);

    const navTarget = (selector: string): any => ({ closest: (candidate: string) => (candidate === selector ? navTarget(selector) : null) });
    let target: any = navTarget("#duty-next-week");
    pageEl.emit("click", { target });
    expect(refreshes).toBe(5);
    let weekHtml = weekPart(client.page.render(data));
    expect(weekHtml).toContain("Folgewoche Spezial");
    expect(weekHtml).not.toContain("Frühdienst");
    expect(weekHtml).toContain(`data-duty-day="${nextWeekStart}"`);

    pageEl.emit("click", { target: navTarget("#duty-prev-week") });
    expect(refreshes).toBe(6);
    weekHtml = weekPart(client.page.render(data));
    expect(weekHtml).toContain("Frühdienst");
    expect(weekHtml).not.toContain("Folgewoche Spezial");

    pageEl.emit("click", { target: navTarget("#duty-next-week") });
    expect(weekPart(client.page.render(data))).toContain("Folgewoche Spezial");
    pageEl.emit("click", { target: navTarget("#duty-current-week") });
    expect(refreshes).toBe(8);
    expect(weekPart(client.page.render(data))).toContain("Frühdienst");

    pageEl.emit("click", { target: navTarget("#duty-today") });
    expect(refreshes).toBe(9);
    pageEl.emit("click", { target: navTarget("#duty-refresh") });
    expect(refreshes).toBe(10);

    const callsBeforeCleanup = calls.length;
    cleanup();
    expect(pageEl.listenerCount("submit")).toBe(0);
    expect(pageEl.listenerCount("change")).toBe(0);
    expect(pageEl.listenerCount("click")).toBe(0);
    pageEl.emit("submit", { preventDefault: () => undefined, target: entryForm });
    await tick();
    expect(calls.length).toBe(callsBeforeCleanup);
  });

  test("duty roster server enforces permissions, validation, capacities and oldest-entry pruning", async () => {
    const serverModule: any = await import(pathToFileURL(join(root, "tools", "plugin-src", "duty-roster", "server.js")).href);
    const handlers = new Map<string, Function>();
    let entries: any[] = [];
    let changedCount = 0;
    const logs: any[] = [];
    const notifications: any[] = [];
    const api = {
      store: {
        get(key: string, fallback: any) {
          return key === "entries" ? structuredClone(entries) : fallback;
        },
        set(key: string, value: any) {
          if (key !== "entries") throw new Error(`Unerwarteter Speicherschlüssel: ${key}`);
          entries = structuredClone(value);
        },
      },
      notify: (input: any) => {
        notifications.push(input);
        return "notification-id";
      },
      changed: () => (changedCount += 1),
      log: (level: string, message: string, data: any) => logs.push({ level, message, data }),
      get: (path: string, handler: Function) => handlers.set(`GET ${path}`, handler),
      post: (path: string, handler: Function) => handlers.set(`POST ${path}`, handler),
      del: (path: string, handler: Function) => handlers.set(`DELETE ${path}`, handler),
      patch: (path: string, handler: Function) => handlers.set(`PATCH ${path}`, handler),
      put: (path: string, handler: Function) => handlers.set(`PUT ${path}`, handler),
    };
    serverModule.default(api);
    const student = { id: "u-student", username: "student", display_name: "Schüler", role: "student", permissions: "[]", denied_permissions: "[]" };
    const teacher = { id: "u-teacher", username: "teacher", display_name: "Lehrkraft", role: "teacher", permissions: "[]", denied_permissions: "[]" };
    const staffUser = { id: "u-staff", username: "staff", display_name: "TEC Team", role: "staff", permissions: "[]", denied_permissions: "[]" };
    const admin = { id: "u-admin", username: "admin", display_name: "Admin", role: "admin", permissions: "[]", denied_permissions: "[]" };
    const run = async (
      method: string,
      path: string,
      params: Record<string, string> = {},
      body: any = {},
      user: any = staffUser,
    ) => {
      const handler = handlers.get(`${method} ${path}`);
      if (!handler) throw new Error(`Route fehlt: ${method} ${path}`);
      return handler({
        params,
        user,
        json: (data: any, status = 200) => ({ status, data }),
        body: async () => body,
      });
    };
    const entryBody = (date: string, index = 0) => ({
      date,
      start: "08:00",
      end: "08:15",
      title: index ? `Dienst ${index}` : "",
      user_id: `u-${index}`,
      user_name: `Person ${index}`,
      note: "",
    });

    for (const user of [student, teacher]) {
      const read = await run("GET", "/entries", {}, {}, user);
      expect(read.status).toBe(200);
      expect(read.data.viewer).toMatchObject({ id: user.id, can_manage: false });
      expect((await run("POST", "/entries", {}, entryBody("2026-12-14"), user)).status).toBe(403);
      expect((await run("DELETE", "/entries/:id", { id: "fehlt" }, {}, user)).status).toBe(403);
    }
    expect((await run("GET", "/entries", {}, {}, admin)).data.viewer.can_manage).toBe(true);
    expect((await run("GET", "/entries", {}, {}, staffUser)).data.viewer).toMatchObject({ display_name: "TEC Team", can_manage: true });

    const invalidBodies = [
      entryBody("2025-02-29"),
      entryBody("2101-01-01"),
      { ...entryBody("2026-12-14"), start: "7:00" },
      { ...entryBody("2026-12-14"), end: "08:00" },
      { ...entryBody("2026-12-14"), end: "07:59" },
      { ...entryBody("2026-12-14"), title: "x".repeat(81) },
      { ...entryBody("2026-12-14"), user_id: "falsche Kennung" },
      { ...entryBody("2026-12-14"), user_name: "x".repeat(121) },
      { ...entryBody("2026-12-14"), note: "x".repeat(241) },
    ];
    for (const body of invalidBodies) {
      expect((await run("POST", "/entries", {}, body)).status).toBe(400);
    }

    const created = await run("POST", "/entries", {}, entryBody("2026-12-14"));
    expect(created.status).toBe(201);
    expect(created.data.entry).toMatchObject({
      date: "2026-12-14",
      start: "08:00",
      end: "08:15",
      title: "Dienst",
      user_id: "u-0",
      created_by: "u-staff",
      created_by_name: "TEC Team",
      substitute_user_id: null,
    });
    expect(changedCount).toBe(1);
    const createdId = created.data.entry.id;
    expect((await run("POST", "/entries", {}, { ...entryBody("2026-12-14"), title: "   " })).status).toBe(201);

    expect((await run("POST", "/entries/:id/substitute", { id: "unbekannt" }, { substitute_user_id: "u-ben", substitute_name: "Ben" })).status).toBe(404);
    expect((await run("POST", "/entries/:id/substitute", { id: createdId }, { substitute_user_id: "u-0", substitute_name: "Person 0" })).status).toBe(400);
    expect((await run("POST", "/entries/:id/substitute", { id: createdId }, { substitute_user_id: "u-ben", substitute_name: "Ben", note: "x".repeat(241) })).status).toBe(400);
    const substituted = await run("POST", "/entries/:id/substitute", { id: createdId }, { substitute_user_id: "u-ben", substitute_name: "Ben", note: "Krank" });
    expect(substituted.status).toBe(200);
    expect(substituted.data.entry).toMatchObject({
      substitute_user_id: "u-ben",
      substitute_name: "Ben",
      substitute_note: "Krank",
      substitute_set_by: "u-staff",
      substitute_set_by_name: "TEC Team",
    });
    expect(substituted.data.entry.substitute_set_at).toBeGreaterThan(0);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      userId: "u-ben",
      kind: "duty.substitute",
      title: "Neue Vertretung im TEC-Dienstplan",
      level: "info",
      link: "/plugins/duty-roster",
    });
    expect(notifications[0].body).toContain("Dienst am 14.12.2026, 08:00–08:15");
    expect(notifications[0].body).toContain("Vertretung für Person 0");
    expect(notifications[0].body).toContain("Grund: Krank");
    const repeated = await run("POST", "/entries/:id/substitute", { id: createdId }, { substitute_user_id: "u-ben", substitute_name: "Ben", note: "Krank" });
    expect(repeated.status).toBe(200);
    expect(notifications).toHaveLength(1);
    const changed = await run("POST", "/entries/:id/substitute", { id: createdId }, { substitute_user_id: "u-cara", substitute_name: "Cara", note: "Tausch" });
    expect(changed.status).toBe(200);
    expect(notifications).toHaveLength(3);
    expect(notifications[1]).toMatchObject({ userId: "u-ben", kind: "duty.substitute", title: "Vertretung im TEC-Dienstplan entfallen", link: "/plugins/duty-roster" });
    expect(notifications[1].body).toContain("Dienst am 14.12.2026, 08:00–08:15");
    expect(notifications[1].body).toContain("Du bist nicht mehr als Vertretung eingetragen.");
    expect(notifications[2]).toMatchObject({ userId: "u-cara", title: "Neue Vertretung im TEC-Dienstplan" });
    expect(notifications[2].body).toContain("Vertretung für Person 0");
    expect(notifications[2].body).toContain("Grund: Tausch");
    const removed = await run("DELETE", "/entries/:id/substitute", { id: createdId });
    expect(removed.status).toBe(200);
    expect(notifications).toHaveLength(4);
    expect(notifications[3]).toMatchObject({ userId: "u-cara", title: "Vertretung im TEC-Dienstplan entfallen" });
    expect(removed.status).toBe(200);
    expect(removed.data.entry).toMatchObject({
      substitute_user_id: null,
      substitute_name: null,
      substitute_note: "",
      substitute_set_by: null,
      substitute_set_by_name: null,
      substitute_set_at: null,
    });
    expect((await run("DELETE", "/entries/:id/substitute", { id: createdId })).status).toBe(404);
    expect((await run("DELETE", "/entries/:id", { id: createdId })).status).toBe(200);
    expect((await run("DELETE", "/entries/:id", { id: createdId })).status).toBe(404);
    expect(logs.some((log) => log.message === "duty substitute set")).toBe(true);
    expect(logs.some((log) => log.message === "duty substitute removed")).toBe(true);
    expect(logs.some((log) => log.message === "duty entry deleted")).toBe(true);

    entries = [
      {
        id: "bad-time",
        date: "2026-12-14",
        start: "10:00",
        end: "09:00",
        title: "Ungültig",
        user_id: "u-a",
        user_name: "A",
        note: "",
        substitute_user_id: null,
        substitute_name: null,
        substitute_note: "",
        created_at: 1,
      },
      {
        id: "same-sub",
        date: "2026-12-14",
        start: "08:00",
        end: "08:15",
        title: "Gleiche Person",
        user_id: "u-a",
        user_name: "A",
        note: "",
        substitute_user_id: "u-a",
        substitute_name: "A",
        substitute_note: "x",
        substitute_set_by: "u-staff",
        substitute_set_by_name: "TEC Team",
        substitute_set_at: 5,
        created_at: 2,
      },
      {
        id: "good-entry",
        date: "2026-12-14",
        start: "08:30",
        end: "08:45",
        title: "Gültig",
        user_id: "u-a",
        user_name: "A",
        note: "",
        substitute_user_id: null,
        substitute_name: null,
        substitute_note: "",
        created_at: 3,
      },
    ];
    const normalized = await run("GET", "/entries", {}, {}, student);
    expect(normalized.status).toBe(200);
    expect(normalized.data.entries.map((entry: any) => entry.id)).toEqual(["same-sub", "good-entry"]);
    expect(normalized.data.entries[0]).toMatchObject({
      substitute_user_id: null,
      substitute_name: null,
      substitute_note: "",
      substitute_set_by: null,
      substitute_set_by_name: null,
      substitute_set_at: null,
    });

    entries = [];
    let firstId = "";
    for (let index = 0; index < 500; index += 1) {
      const date = new Date(Date.UTC(2025, 0, 1 + index)).toISOString().slice(0, 10);
      const result = await run("POST", "/entries", {}, entryBody(date, index));
      expect(result.status).toBe(201);
      if (index === 0) firstId = result.data.entry.id;
    }
    expect(entries).toHaveLength(500);
    expect(entries.some((entry) => entry.id === firstId)).toBe(true);
    const extra = await run("POST", "/entries", {}, entryBody("2030-01-01", 999));
    expect(extra.status).toBe(201);
    expect(entries).toHaveLength(500);
    expect(entries.some((entry) => entry.id === firstId)).toBe(false);
    expect(entries.some((entry) => entry.id === extra.data.entry.id)).toBe(true);
  });

  test("equipment licenses manage records, display statuses, quick check and read-only access", async () => {
    await createUser("plugin2.license.anna", { display_name: "Anna Einweisung" });
    await createUser("plugin2.license.ben", { display_name: "Ben Technik" });
    const refs = await call("GET", "/api/refs", undefined, staffCookie);
    expect(refs.status).toBe(200);
    const anna = refs.data.users.find((user: any) => user.username === "plugin2.license.anna");
    const ben = refs.data.users.find((user: any) => user.username === "plugin2.license.ben");
    expect(anna).toMatchObject({ display_name: "Anna Einweisung", role: "teacher" });
    expect(ben).toMatchObject({ display_name: "Ben Technik", role: "teacher" });
    const today = refs.data.schedule.local_date as string;
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const addDays = (days: number) => addLocalDays(today, days);

    const printerResponse = await call("POST", "/api/inventory/items", { name: "3D-Drucker Prusa", category: "3d-printer" }, staffCookie);
    expect(printerResponse.status).toBe(201);
    const printerItem = printerResponse.data.item;
    const laserResponse = await call(
      "POST",
      "/api/inventory/items",
      { name: 'Laser Cutter <img src=x onerror="alert(1)">', category: "laser" },
      staffCookie
    );
    expect(laserResponse.status).toBe(201);
    const laserItem = laserResponse.data.item;
    expect(laserItem.name).toContain("<img src=x");

    const empty = await call("GET", "/api/plugins/equipment-licenses/records", undefined, teacherCookie);
    expect(empty.status).toBe(200);
    expect(empty.data.records).toEqual([]);
    expect(empty.data.viewer).toMatchObject({ role: "teacher", can_manage: false });
    expect(empty.data.limits).toMatchObject({
      max_records: 500,
      max_item_name: 160,
      max_inv_no: 60,
      max_category: 80,
      max_user_name: 120,
      max_issuer: 120,
      max_note: 240,
    });
    expect((await call("GET", "/api/plugins/equipment-licenses/records", undefined, staffCookie)).data.viewer).toMatchObject({
      display_name: "TEC Team",
      can_manage: true,
    });

    const baseRecord = {
      kind: "license",
      item_id: printerItem.id,
      item_name: printerItem.name,
      item_inv_no: printerItem.inv_no || "",
      item_category: printerItem.category,
      user_id: anna.id,
      user_name: "Anna Einweisung",
      issued_on: addDays(-30),
      valid_until: addDays(60),
      issuer: "Herr Müller",
      note: 'Sicherheitsunterweisung <script>alert(1)</script>',
    };
    const invalidRecords = [
      {},
      { ...baseRecord, kind: "" },
      { ...baseRecord, kind: "other" },
      { ...baseRecord, item_id: "" },
      { ...baseRecord, item_id: "../falsch" },
      { ...baseRecord, item_name: "" },
      { ...baseRecord, item_name: "x".repeat(161) },
      { ...baseRecord, item_inv_no: "x".repeat(61) },
      { ...baseRecord, item_category: "x".repeat(81) },
      { ...baseRecord, user_id: "" },
      { ...baseRecord, user_id: "falsche Person" },
      { ...baseRecord, user_name: "" },
      { ...baseRecord, user_name: "x".repeat(121) },
      { ...baseRecord, issued_on: "" },
      { ...baseRecord, issued_on: "18.12.2026" },
      { ...baseRecord, issued_on: "2026-02-30" },
      { ...baseRecord, issued_on: "1999-12-31" },
      { ...baseRecord, valid_until: "2026-02-30" },
      { ...baseRecord, valid_until: addDays(-31) },
      { ...baseRecord, issuer: "x".repeat(121) },
      { ...baseRecord, note: "x".repeat(241) },
    ];
    for (const body of invalidRecords) {
      expect((await call("POST", "/api/plugins/equipment-licenses/records", body, staffCookie)).status).toBe(400);
    }
    expect((await call("POST", "/api/plugins/equipment-licenses/records", baseRecord, teacherCookie)).status).toBe(403);
    expect((await call("POST", "/api/plugins/equipment-licenses/records", baseRecord, noInventoryCookie)).status).toBe(403);

    const createdLicense = await call("POST", "/api/plugins/equipment-licenses/records", baseRecord, staffCookie);
    expect(createdLicense.status).toBe(201);
    const licenseRecord = createdLicense.data.record;
    expect(licenseRecord).toMatchObject({
      kind: "license",
      item_id: printerItem.id,
      item_name: "3D-Drucker Prusa",
      item_inv_no: printerItem.inv_no,
      item_category: "3d-printer",
      user_id: anna.id,
      user_name: "Anna Einweisung",
      issued_on: addDays(-30),
      valid_until: addDays(60),
      issuer: "Herr Müller",
      created_by_name: "TEC Team",
      revoked_at: null,
    });
    expect(licenseRecord.id).toBeTruthy();
    expect(licenseRecord.note).toContain("<script>alert(1)</script>");

    const instructionCreated = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { ...baseRecord, kind: "instruction", valid_until: addDays(10), issuer: "TEC Team", note: 'Bald fällig <img src=x onerror="alert(1)">' },
      staffCookie
    );
    expect(instructionCreated.status).toBe(201);
    const instructionRecord = instructionCreated.data.record;
    const expiredCreated = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { ...baseRecord, user_id: ben.id, user_name: "Ben Technik", issued_on: addDays(-400), valid_until: addDays(-5), note: "Abgelaufen" },
      staffCookie
    );
    expect(expiredCreated.status).toBe(201);
    const expiredRecord = expiredCreated.data.record;
    const unboundedCreated = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { ...baseRecord, item_id: laserItem.id, item_name: laserItem.name, item_inv_no: laserItem.inv_no || "", item_category: laserItem.category, valid_until: null, issuer: "", note: "" },
      staffCookie
    );
    expect(unboundedCreated.status).toBe(201);
    const unboundedRecord = unboundedCreated.data.record;
    expect(unboundedRecord.valid_until).toBeNull();
    const benInstructionCreated = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { ...baseRecord, kind: "instruction", item_id: laserItem.id, item_name: laserItem.name, item_inv_no: laserItem.inv_no || "", item_category: laserItem.category, user_id: ben.id, user_name: "Ben Technik", issued_on: addDays(-20), valid_until: addDays(40), issuer: "TEC Team", note: "Laser" },
      staffCookie
    );
    expect(benInstructionCreated.status).toBe(201);
    const benInstruction = benInstructionCreated.data.record;
    const missingCreated = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { kind: "license", item_id: "missing-item", item_name: 'Gerät <img src=x onerror="alert(1)">', item_inv_no: "X-1", item_category: "test", user_id: "missing-user", user_name: 'Person <img src=x onerror="alert(1)">', issued_on: today, valid_until: null, issuer: "", note: "" },
      staffCookie
    );
    expect(missingCreated.status).toBe(201);
    const missingRecord = missingCreated.data.record;

    const duplicate = await call("POST", "/api/plugins/equipment-licenses/records", baseRecord, staffCookie);
    expect(duplicate.status).toBe(409);
    expect(duplicate.data.error).toContain("Geräteführerschein");
    const duplicateInstruction = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { ...baseRecord, kind: "instruction", valid_until: addDays(20) },
      staffCookie
    );
    expect(duplicateInstruction.status).toBe(409);
    expect(duplicateInstruction.data.error).toContain("Einweisung");

    expect((await call("PATCH", `/api/plugins/equipment-licenses/records/${licenseRecord.id}`, baseRecord, teacherCookie)).status).toBe(403);
    expect((await call("PATCH", "/api/plugins/equipment-licenses/records/does-not-exist", baseRecord, staffCookie)).status).toBe(404);
    const updated = await call(
      "PATCH",
      `/api/plugins/equipment-licenses/records/${licenseRecord.id}`,
      { valid_until: addDays(90), issuer: "Frau Becker", note: "Verlängert" },
      staffCookie
    );
    expect(updated.status).toBe(200);
    expect(updated.data.record).toMatchObject({
      kind: "license",
      item_id: printerItem.id,
      user_id: anna.id,
      issued_on: addDays(-30),
      valid_until: addDays(90),
      issuer: "Frau Becker",
      note: "Verlängert",
    });
    const duplicatePatch = await call(
      "PATCH",
      `/api/plugins/equipment-licenses/records/${missingRecord.id}`,
      { kind: "license", item_id: printerItem.id, item_name: printerItem.name, item_inv_no: printerItem.inv_no || "", item_category: printerItem.category, user_id: anna.id, user_name: "Anna Einweisung" },
      staffCookie
    );
    expect(duplicatePatch.status).toBe(409);
    expect(duplicatePatch.data.error).toContain("Geräteführerschein");

    expect((await call("POST", `/api/plugins/equipment-licenses/records/${benInstruction.id}/revoke`, {}, teacherCookie)).status).toBe(403);
    expect((await call("POST", "/api/plugins/equipment-licenses/records/does-not-exist/revoke", {}, staffCookie)).status).toBe(404);
    const revoked = await call("POST", `/api/plugins/equipment-licenses/records/${benInstruction.id}/revoke`, {}, staffCookie);
    expect(revoked.status).toBe(200);
    expect(revoked.data.record).toMatchObject({ revoked_by_name: "TEC Team" });
    expect(revoked.data.record.revoked_at).toBeGreaterThan(0);
    expect((await call("POST", `/api/plugins/equipment-licenses/records/${benInstruction.id}/revoke`, {}, staffCookie)).status).toBe(409);
    expect((await call("DELETE", `/api/plugins/equipment-licenses/records/${benInstruction.id}/revoke`, undefined, teacherCookie)).status).toBe(403);
    expect((await call("DELETE", `/api/plugins/equipment-licenses/records/${licenseRecord.id}/revoke`, undefined, staffCookie)).status).toBe(404);
    const restored = await call("DELETE", `/api/plugins/equipment-licenses/records/${benInstruction.id}/revoke`, undefined, staffCookie);
    expect(restored.status).toBe(200);
    expect(restored.data.record).toMatchObject({ revoked_at: null, revoked_by: null, revoked_by_name: null });
    const revokedAgain = await call("POST", `/api/plugins/equipment-licenses/records/${benInstruction.id}/revoke`, {}, staffCookie);
    expect(revokedAgain.status).toBe(200);

    const listed = await call("GET", "/api/plugins/equipment-licenses/records", undefined, staffCookie);
    expect(listed.status).toBe(200);
    expect(listed.data.records.map((record: any) => record.id)).toEqual(
      expect.arrayContaining([licenseRecord.id, instructionRecord.id, expiredRecord.id, unboundedRecord.id, benInstruction.id, missingRecord.id])
    );

    const loadLicensesData = async (page: any, cookie: string) => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = ((input: any, init: any = {}) => {
        const url = typeof input === "string" && input.startsWith("/") ? base + input : input;
        const headers = new Headers(init.headers || {});
        headers.set("cookie", cookie);
        return originalFetch(url, { ...init, headers });
      }) as typeof fetch;
      try {
        return await page.load({});
      } finally {
        globalThis.fetch = originalFetch;
      }
    };
    const client = await loadClientModule("equipment-licenses", "equipment-licenses", staffCookie);
    expect(client.nav).toMatchObject({ label: "Nachweise", icon: "shield" });
    expect(client.page.refreshOn).toEqual(["plugin:equipment-licenses", "users", "inventory"]);
    expect(client.page.mount({ querySelector: () => null }, { viewer: { can_manage: false }, users: [], items: [], records: [] }, { refresh: () => undefined })).toBeUndefined();
    const clientData = await loadLicensesData(client.page, staffCookie);
    expect(clientData.viewer).toMatchObject({ can_manage: true });
    expect(clientData.limits).toMatchObject({ max_records: 500, max_note: 240 });
    expect(clientData.schedule).toMatchObject({ timezone: "Europe/Berlin" });
    expect(clientData.schedule.local_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof clientData.schedule.received_at).toBe("number");
    expect(clientData.items.map((item: any) => item.id)).toEqual(expect.arrayContaining([printerItem.id, laserItem.id]));
    expect(clientData.users.map((user: any) => user.id)).toEqual(expect.arrayContaining([anna.id, ben.id]));
    expect(clientData.records.map((record: any) => record.id)).toEqual(expect.arrayContaining([licenseRecord.id, benInstruction.id]));

    const html = client.page.render(clientData);
    expect(html).toContain("Nachweise");
    expect(html).toContain("Schnellprüfung: Person und Gerät");
    expect(html).toContain('data-license-view="list"');
    expect(html).toContain('data-license-view="people"');
    expect(html).toContain('id="license-status-filter"');
    expect(html).toContain("Alle Status");
    expect(html).toContain("Übersicht drucken");
    expect(html).toContain('id="license-print-overview"');
    expect(html).toContain("3D-Drucker Prusa");
    expect(html).toContain("Anna Einweisung");
    expect(html).toContain("Geräteführerschein");
    expect(html).toContain("Einweisung");
    expect(html).toContain("Läuft bald ab");
    expect(html).toContain("Abgelaufen");
    expect(html).toContain("Widerrufen");
    expect(html).toContain("läuft in 10 Tagen ab");
    expect(html).toContain('id="license-check-card"');
    expect(html).toContain('id="license-check-result"');
    expect(html).toMatch(/data-check-result="(ok|none-valid|none)"/);
    expect(html).toContain("Anna Einweisung · Lehrkraft");
    expect(html).toContain('id="license-create-card"');
    expect(html).toContain('id="license-entry-form"');
    expect(html).toContain(`data-license-row="${licenseRecord.id}"`);
    expect(html).toContain(`data-license-edit="${licenseRecord.id}"`);
    expect(html).toContain(`data-license-revoke="${licenseRecord.id}"`);
    expect(html).toContain(`data-license-restore="${benInstruction.id}"`);
    expect(html).toContain(`data-license-delete="${expiredRecord.id}"`);
    expect(html).toContain(`href="#/inventory/${printerItem.id}"`);
    expect(html).toContain('min="2000-01-01"');
    expect(html).toContain('max="2100-12-31"');
    expect(html).toContain('id="license-issuer" maxlength="120"');
    expect(html).toContain('id="license-note" maxlength="240"');
    expect(html).toContain("Bald fällig &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("Gerät &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("Person &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>alert(1)</script>");
    const order = [expiredRecord.id, instructionRecord.id, licenseRecord.id, benInstruction.id].map((id) => html.indexOf(`data-license-row="${id}"`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    const teacherClient = await loadClientModule("equipment-licenses", "equipment-licenses", teacherCookie);
    const teacherData = await loadLicensesData(teacherClient.page, teacherCookie);
    expect(teacherData.viewer).toMatchObject({ can_manage: false });
    const teacherHtml = teacherClient.page.render(teacherData);
    expect(teacherHtml).toContain("Nur zur Ansicht");
    expect(teacherHtml).toContain("3D-Drucker Prusa");
    expect(teacherHtml).toContain("Anna Einweisung");
    expect(teacherHtml).toContain('data-license-view="people"');
    expect(teacherHtml).toContain('id="license-status-filter"');
    expect(teacherHtml).toContain('id="license-print-overview"');
    expect(teacherHtml).toContain('id="license-check-card"');
    expect(teacherHtml).not.toContain('id="license-create-card"');
    expect(teacherHtml).not.toContain('id="license-entry-form"');
    for (const attribute of ["data-license-edit=", "data-license-revoke=", "data-license-restore=", "data-license-delete="]) {
      expect(teacherHtml).not.toContain(attribute);
    }
    const emptyManagerHtml = client.page.render({ viewer: { can_manage: true }, users: [], items: [], records: [], limits: null });
    expect(emptyManagerHtml).toContain("Noch keine Nachweise eingetragen.");
    expect(emptyManagerHtml).toContain("Zum Anlegen eines Nachweises werden mindestens ein aktives Gerät im Inventar und eine Person benötigt.");
    expect(emptyManagerHtml).not.toContain('id="license-entry-form"');

    expect((await call("DELETE", `/api/plugins/equipment-licenses/records/${missingRecord.id}`, undefined, teacherCookie)).status).toBe(403);
    for (const id of [licenseRecord.id, instructionRecord.id, expiredRecord.id, unboundedRecord.id, benInstruction.id, missingRecord.id]) {
      expect((await call("DELETE", `/api/plugins/equipment-licenses/records/${id}`, undefined, staffCookie)).status).toBe(200);
    }
    expect((await call("DELETE", `/api/plugins/equipment-licenses/records/${licenseRecord.id}`, undefined, staffCookie)).status).toBe(404);
    expect((await call("GET", "/api/plugins/equipment-licenses/records", undefined, staffCookie)).data.records).toEqual([]);
  });

  test("equipment licenses client wires create, edit, quick check, actions and cleanup", async () => {
    const client = await loadClientModule("equipment-licenses", "equipment-licenses", staffCookie);
    const tick = () => Bun.sleep(0);
    const users = [
      { id: "anna", display_name: "Anna Dienst", username: "anna", role: "teacher" },
      { id: "ben", display_name: "Ben Technik", username: "ben", role: "teacher" },
    ];
    const items = [
      { id: "printer", name: "3D-Drucker", inv_no: "INV-1", category: "3d", archived: false },
      { id: "laser", name: "Laser Cutter", inv_no: "INV-2", category: "laser", archived: false },
      { id: "old-printer", name: "Alter Drucker", inv_no: "INV-OLD", category: "3d", archived: true },
    ];
    const baseRecord = {
      item_name: "3D-Drucker",
      item_inv_no: "INV-1",
      item_category: "3d",
      issued_on: "2030-01-01",
      issuer: "Herr Müller",
      note: "",
      revoked_at: null,
      revoked_by: null,
      revoked_by_name: null,
      created_by_name: "TEC Team",
      created_at: 1,
      updated_at: 1,
    };
    const records = [
      { ...baseRecord, id: "rec-license", kind: "license", item_id: "printer", user_id: "anna", user_name: "Anna Dienst", valid_until: "2030-06-01", created_at: 1 },
      { ...baseRecord, id: "rec-instr", kind: "instruction", item_id: "printer", user_id: "anna", user_name: "Anna Dienst", valid_until: "2030-02-16", created_at: 2 },
      { ...baseRecord, id: "rec-revoked", kind: "license", item_id: "printer", user_id: "ben", user_name: "Ben Technik", valid_until: "2030-05-01", revoked_at: 1700000000000, revoked_by_name: "TEC Team", created_at: 3 },
      { ...baseRecord, id: "rec-expired", kind: "instruction", item_id: "laser", item_name: "Laser Cutter", item_inv_no: "INV-2", item_category: "laser", user_id: "ben", user_name: "Ben Technik", valid_until: "2030-02-10", created_at: 4 },
      { ...baseRecord, id: "rec-missing", kind: "license", item_id: "gone-item", item_name: 'Altgerät <img src=x onerror="alert(1)">', item_inv_no: "ALT-1", item_category: "alt", user_id: "gone-user", user_name: 'Gast <img src=x onerror="alert(1)">', valid_until: null, created_at: 5 },
    ];
    const data = {
      viewer: { can_manage: true },
      users,
      items,
      records,
      limits: { max_records: 500, max_item_name: 160, max_inv_no: 60, max_category: 80, max_user_name: 120, max_issuer: 120, max_note: 240 },
      schedule: { timezone: "Pacific/Kiritimati", local_date: "2030-02-15", local_time: "09:00" },
    };
    const calls: any[] = [];
    const toasts: any[] = [];
    let refreshes = 0;
    client.host.api.post = async (path: string, body: any) => {
      calls.push(["post", path, body]);
      return { ok: true };
    };
    client.host.api.patch = async (path: string, body: any) => {
      calls.push(["patch", path, body]);
      return { ok: true };
    };
    client.host.api.del = async (path: string) => {
      calls.push(["del", path]);
      return { ok: true };
    };
    (client.host as any).toast = (message: string, type?: string) => toasts.push({ message, type });

    const baseHtml = client.page.render(data);
    const rowIndex = (id: string) => baseHtml.indexOf(`data-license-row="${id}"`);
    expect(rowIndex("rec-expired")).toBeGreaterThan(-1);
    expect(rowIndex("rec-expired")).toBeLessThan(rowIndex("rec-instr"));
    expect(rowIndex("rec-instr")).toBeLessThan(rowIndex("rec-license"));
    expect(rowIndex("rec-license")).toBeLessThan(rowIndex("rec-revoked"));
    expect(baseHtml).toContain("läuft morgen ab");
    expect(baseHtml).toContain("abgelaufen seit 5 Tagen");
    expect(baseHtml).toContain('data-check-result="ok"');
    expect(baseHtml).toContain("Gültiger Nachweis vorhanden");
    expect(baseHtml).not.toContain("Alter Drucker");
    expect(baseHtml).toContain("Altgerät &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(baseHtml).toContain("Gast &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(baseHtml).not.toContain("<img src=x");
    const rolloverHtml = client.page.render({
      ...data,
      schedule: { timezone: "Pacific/Kiritimati", local_date: "2030-02-15", local_time: "23:55", received_at: Date.now() - 10 * 60 * 1000 },
    });
    expect(rolloverHtml).toContain("läuft heute ab");
    expect(rolloverHtml).not.toContain("läuft morgen ab");
    expect(rolloverHtml).toContain("abgelaufen seit 6 Tagen");
    const limitedHtml = client.page.render({ ...data, limits: { ...data.limits, max_issuer: 5, max_note: 6 } });
    expect(limitedHtml).toContain('id="license-issuer" maxlength="5"');
    expect(limitedHtml).toContain('id="license-note" maxlength="6"');

    const createPage = (overrides: Record<string, any> = {}) => {
      const listeners = new Map<string, Set<Function>>();
      const elements: Record<string, any> = {
        "#license-kind": { value: "license" },
        "#license-item": { value: "printer" },
        "#license-user": { value: "anna" },
        "#license-issued": { value: "2030-02-15" },
        "#license-valid-until": { value: "" },
        "#license-issuer": { value: "TEC Team" },
        "#license-note": { value: "Bitte beachten" },
        "#license-item-hint": { textContent: "" },
        "#license-check-user": { value: "anna" },
        "#license-check-item": { value: "printer" },
        "#license-check-result": { innerHTML: "" },
        ...overrides,
      };
      const pageEl: any = {
        addEventListener(type: string, handler: Function) {
          const set = listeners.get(type) || new Set();
          set.add(handler);
          listeners.set(type, set);
        },
        removeEventListener(type: string, handler: Function) {
          listeners.get(type)?.delete(handler);
        },
        emit(type: string, event: any = {}) {
          for (const handler of [...(listeners.get(type) || [])]) handler(event);
        },
        listenerCount(type: string) {
          return listeners.get(type)?.size || 0;
        },
        querySelector(selector: string) {
          return elements[selector] || null;
        },
      };
      return { pageEl, elements };
    };
    const mountPage = (pageEl: any) =>
      client.page.mount(
        { querySelector: (selector: string) => (selector === "#equipment-licenses-page" ? pageEl : null) },
        data,
        { refresh: () => (refreshes += 1) }
      );
    const changeTarget = (selector: string): any => {
      const target: any = { closest: (candidate: string) => (candidate === selector ? target : null) };
      return target;
    };
    const clickTarget = (selector: string, attrName?: string, attrValue?: string): any => {
      const target: any = {
        disabled: false,
        getAttribute: (name: string) => (attrName && name === attrName ? attrValue ?? null : null),
        closest: (candidate: string) => (candidate === selector ? target : null),
      };
      return target;
    };
    const formFor = (button: any): any => ({
      id: "license-entry-form",
      querySelector: (selector: string) => (selector === 'button[type="submit"]' ? button : null),
    });

    const { pageEl: page1, elements: el1 } = createPage();
    const cleanup1 = mountPage(page1);
    expect(typeof cleanup1).toBe("function");
    expect(page1.listenerCount("submit")).toBe(1);
    expect(page1.listenerCount("change")).toBe(1);
    expect(page1.listenerCount("click")).toBe(1);

    el1["#license-check-user"].value = "ben";
    page1.emit("change", { target: changeTarget("#license-check-user") });
    expect(el1["#license-check-result"].innerHTML).toContain('data-check-result="none-valid"');
    expect(el1["#license-check-result"].innerHTML).toContain("Kein gültiger Nachweis");
    expect(el1["#license-check-result"].innerHTML).toContain("Widerrufen");
    expect(el1["#license-check-result"].innerHTML).toContain("Nicht vorhanden");
    el1["#license-check-user"].value = "anna";
    page1.emit("change", { target: changeTarget("#license-check-user") });
    expect(el1["#license-check-result"].innerHTML).toContain('data-check-result="ok"');
    expect(el1["#license-check-result"].innerHTML).toContain("Gültiger Nachweis vorhanden");
    expect(el1["#license-check-result"].innerHTML).toContain("läuft morgen ab");

    el1["#license-item"].value = "laser";
    page1.emit("change", { target: changeTarget("#license-item") });
    expect(el1["#license-item-hint"].textContent).toContain("Inventarnr. INV-2");
    expect(el1["#license-item-hint"].textContent).toContain("Kategorie: laser");
    el1["#license-item"].value = "printer";

    const submit1 = { disabled: false };
    const form1 = formFor(submit1);
    el1["#license-issued"].value = "2030-02-30";
    page1.emit("submit", { preventDefault: () => undefined, target: form1 });
    await tick();
    expect(calls).toEqual([]);
    expect(toasts.at(-1)?.message).toContain("gültiges Ausstellungsdatum");
    expect(submit1.disabled).toBe(false);
    el1["#license-issued"].value = "2030-02-15";

    el1["#license-valid-until"].value = "2030-02-14";
    page1.emit("submit", { preventDefault: () => undefined, target: form1 });
    await tick();
    expect(calls).toEqual([]);
    expect(toasts.at(-1)?.message).toContain("am oder nach dem Ausstellungsdatum");
    el1["#license-valid-until"].value = "2030-03-01";

    el1["#license-note"].value = "x".repeat(241);
    page1.emit("submit", { preventDefault: () => undefined, target: form1 });
    await tick();
    expect(calls).toEqual([]);
    expect(toasts.at(-1)?.message).toContain("höchstens 240 Zeichen");
    el1["#license-note"].value = "Bitte beachten";

    el1["#license-kind"].value = "instruction";
    page1.emit("submit", { preventDefault: () => undefined, target: form1 });
    await tick();
    expect(calls).toEqual([
      [
        "post",
        "/records",
        {
          kind: "instruction",
          item_id: "printer",
          item_name: "3D-Drucker",
          item_inv_no: "INV-1",
          item_category: "3d",
          user_id: "anna",
          user_name: "Anna Dienst",
          issued_on: "2030-02-15",
          valid_until: "2030-03-01",
          issuer: "TEC Team",
          note: "Bitte beachten",
        },
      ],
    ]);
    expect(refreshes).toBe(1);
    expect(submit1.disabled).toBe(true);

    page1.emit("click", { target: clickTarget("[data-license-edit]", "data-license-edit", "rec-license") });
    expect(refreshes).toBe(2);
    cleanup1();
    expect(page1.listenerCount("submit")).toBe(0);
    expect(page1.listenerCount("change")).toBe(0);
    expect(page1.listenerCount("click")).toBe(0);
    const editingHtml = client.page.render(data);
    expect(editingHtml).toContain("Nachweis bearbeiten");
    expect(editingHtml).toContain('id="license-cancel-edit"');
    expect(editingHtml).toContain('value="Herr Müller"');
    expect(editingHtml).toContain('value="2030-06-01"');
    expect(editingHtml).toContain('id="license-item" value="printer"');
    expect(editingHtml).toContain('id="license-user" value="anna"');

    const { pageEl: page2 } = createPage({
      "#license-issued": { value: "2030-01-01" },
      "#license-valid-until": { value: "2030-07-01" },
      "#license-issuer": { value: "Herr Müller" },
      "#license-note": { value: "Verlängert" },
    });
    const cleanup2 = mountPage(page2);
    const submit2 = { disabled: false };
    page2.emit("submit", { preventDefault: () => undefined, target: formFor(submit2) });
    await tick();
    expect(calls.at(-1)).toEqual([
      "patch",
      "/records/rec-license",
      {
        kind: "license",
        item_id: "printer",
        item_name: "3D-Drucker",
        item_inv_no: "INV-1",
        item_category: "3d",
        user_id: "anna",
        user_name: "Anna Dienst",
        issued_on: "2030-01-01",
        valid_until: "2030-07-01",
        issuer: "Herr Müller",
        note: "Verlängert",
      },
    ]);
    expect(refreshes).toBe(3);
    expect(submit2.disabled).toBe(true);
    cleanup2();
    expect(client.page.render(data)).toContain("Neuer Nachweis");

    const { pageEl: page3 } = createPage();
    const cleanup3 = mountPage(page3);
    page3.emit("click", { target: clickTarget("[data-license-edit]", "data-license-edit", "rec-missing") });
    expect(refreshes).toBe(4);
    const missingEditHtml = client.page.render(data);
    expect(missingEditHtml).toContain("Altgerät &lt;img src=x onerror=&quot;alert(1)&quot;&gt; (nicht im Inventar)");
    expect(missingEditHtml).toContain("Gast &lt;img src=x onerror=&quot;alert(1)&quot;&gt; (nicht in der Benutzerliste)");
    expect(missingEditHtml).toContain('id="license-item" value="gone-item"');
    expect(missingEditHtml).toContain('id="license-user" value="gone-user"');
    page3.emit("click", { target: clickTarget("#license-cancel-edit") });
    expect(refreshes).toBe(5);
    expect(client.page.render(data)).toContain("Neuer Nachweis");

    const originalWindow = (globalThis as any).window;
    (globalThis as any).window = { confirm: () => false };
    try {
      const cancelRevoke = clickTarget("[data-license-revoke]", "data-license-revoke", "rec-license");
      const cancelRestore = clickTarget("[data-license-restore]", "data-license-restore", "rec-revoked");
      const cancelDelete = clickTarget("[data-license-delete]", "data-license-delete", "rec-expired");
      const callsBeforeCancel = calls.length;
      const refreshesBeforeCancel = refreshes;
      page3.emit("click", { target: cancelRevoke });
      page3.emit("click", { target: cancelRestore });
      page3.emit("click", { target: cancelDelete });
      await tick();
      expect(calls.length).toBe(callsBeforeCancel);
      expect(refreshes).toBe(refreshesBeforeCancel);
      expect(cancelRevoke.disabled).toBe(false);
      expect(cancelRestore.disabled).toBe(false);
      expect(cancelDelete.disabled).toBe(false);
    } finally {
      if (originalWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = originalWindow;
    }

    const revokeButton = clickTarget("[data-license-revoke]", "data-license-revoke", "rec-license");
    page3.emit("click", { target: revokeButton });
    await tick();
    expect(calls.at(-1)).toEqual(["post", "/records/rec-license/revoke", {}]);
    expect(toasts.at(-1)?.message).toBe("Nachweis widerrufen");
    expect(revokeButton.disabled).toBe(true);
    expect(refreshes).toBe(6);

    const restoreButton = clickTarget("[data-license-restore]", "data-license-restore", "rec-revoked");
    page3.emit("click", { target: restoreButton });
    await tick();
    expect(calls.at(-1)).toEqual(["del", "/records/rec-revoked/revoke"]);
    expect(toasts.at(-1)?.message).toBe("Widerruf aufgehoben");
    expect(restoreButton.disabled).toBe(true);
    expect(refreshes).toBe(7);

    const deleteButton = clickTarget("[data-license-delete]", "data-license-delete", "rec-expired");
    page3.emit("click", { target: deleteButton });
    await tick();
    expect(calls.at(-1)).toEqual(["del", "/records/rec-expired"]);
    expect(toasts.at(-1)?.message).toBe("Nachweis gelöscht");
    expect(deleteButton.disabled).toBe(true);
    expect(refreshes).toBe(8);

    page3.emit("click", { target: clickTarget("#license-refresh") });
    expect(refreshes).toBe(9);
    client.host.api.post = async (path: string, body: any) => {
      calls.push(["post", path, body]);
      throw new Error("Serverfehler");
    };
    const failingRevoke = clickTarget("[data-license-revoke]", "data-license-revoke", "rec-license");
    page3.emit("click", { target: failingRevoke });
    await tick();
    expect(failingRevoke.disabled).toBe(false);
    expect(toasts.at(-1)).toEqual({ message: "Serverfehler", type: "error" });
    expect(refreshes).toBe(9);
    const callsBeforeCleanup = calls.length;
    cleanup3();
    expect(page3.listenerCount("submit")).toBe(0);
    expect(page3.listenerCount("change")).toBe(0);
    expect(page3.listenerCount("click")).toBe(0);
    page3.emit("submit", { preventDefault: () => undefined, target: formFor({ disabled: false }) });
    await tick();
    expect(calls.length).toBe(callsBeforeCleanup);

    const { pageEl: page4 } = createPage();
    const cleanup4 = mountPage(page4);
    page4.emit("click", { target: clickTarget("[data-license-edit]", "data-license-edit", "rec-license") });
    expect(refreshes).toBe(10);
    cleanup4();
    expect(client.page.render(data)).toContain("Nachweis bearbeiten");
    await Bun.sleep(10);
    expect(client.page.render(data)).toContain("Neuer Nachweis");

    const originalSetInterval = globalThis.setInterval;
    const originalClearInterval = globalThis.clearInterval;
    const originalDateNow = Date.now;
    let timerCallback: Function | null = null;
    let timerCleared = 0;
    try {
      (globalThis as any).setInterval = (fn: Function) => {
        timerCallback = fn;
        return { unref() {} };
      };
      (globalThis as any).clearInterval = () => {
        timerCleared += 1;
      };
      Date.now = () => 1000;
      const timerData = { ...data, schedule: { ...data.schedule, local_time: "09:00", received_at: 1000 } };
      const { pageEl: timerPage } = createPage();
      const timerCleanup = client.page.mount(
        { querySelector: (selector: string) => (selector === "#equipment-licenses-page" ? timerPage : null) },
        timerData,
        { refresh: () => (refreshes += 1) }
      );
      expect(typeof timerCallback).toBe("function");
      const refreshesBeforeTimer = refreshes;
      (timerCallback as any)();
      expect(refreshes).toBe(refreshesBeforeTimer);
      Date.now = () => 1000 + 2 * 86400000;
      (timerCallback as any)();
      expect(refreshes).toBe(refreshesBeforeTimer + 1);
      (timerCallback as any)();
      expect(refreshes).toBe(refreshesBeforeTimer + 1);
      timerCleanup();
      expect(timerCleared).toBe(1);
    } finally {
      globalThis.setInterval = originalSetInterval;
      globalThis.clearInterval = originalClearInterval;
      Date.now = originalDateNow;
    }
  });

  test("equipment licenses client switches to people view, filters by status and prints documents", async () => {
    const client = await loadClientModule("equipment-licenses", "equipment-licenses", staffCookie);
    const users = [
      { id: "anna", display_name: "Anna Dienst", username: "anna", role: "teacher" },
      { id: "ben", display_name: "Ben Technik", username: "ben", role: "teacher" },
    ];
    const items = [
      { id: "printer", name: "3D-Drucker", inv_no: "INV-1", category: "3d", archived: false },
      { id: "laser", name: "Laser Cutter", inv_no: "INV-2", category: "laser", archived: false },
    ];
    const baseRecord = {
      item_name: "3D-Drucker",
      item_inv_no: "INV-1",
      item_category: "3d",
      issued_on: "2030-01-01",
      issuer: "Herr Müller",
      note: "",
      revoked_at: null,
      revoked_by: null,
      revoked_by_name: null,
      created_by_name: "TEC Team",
      created_at: 1,
      updated_at: 1,
    };
    const records = [
      { ...baseRecord, id: "rec-license", kind: "license", item_id: "printer", user_id: "anna", user_name: "Anna Dienst", valid_until: "2030-06-01" },
      { ...baseRecord, id: "rec-instr", kind: "instruction", item_id: "printer", user_id: "anna", user_name: "Anna Dienst", valid_until: "2030-02-16", note: "Bald <b>fällig</b>" },
      { ...baseRecord, id: "rec-revoked", kind: "license", item_id: "printer", user_id: "ben", user_name: "Ben Technik", valid_until: "2030-05-01", revoked_at: 1700000000000, revoked_by_name: "TEC Team" },
      { ...baseRecord, id: "rec-expired", kind: "instruction", item_id: "laser", item_name: "Laser Cutter", item_inv_no: "INV-2", item_category: "laser", user_id: "ben", user_name: "Ben Technik", valid_until: "2030-02-10" },
      { ...baseRecord, id: "rec-missing", kind: "license", item_id: "gone-item", item_name: 'Altgerät <img src=x onerror="alert(1)">', item_inv_no: "ALT-1", item_category: "alt", user_id: "gone-user", user_name: "Gast", valid_until: null },
    ];
    const data = {
      viewer: { can_manage: true },
      users,
      items,
      records,
      limits: { max_records: 500, max_item_name: 160, max_inv_no: 60, max_category: 80, max_user_name: 120, max_issuer: 120, max_note: 240 },
      schedule: { timezone: "Pacific/Kiritimati", local_date: "2030-02-15", local_time: "09:00" },
    };
    const listeners = new Map<string, Set<Function>>();
    const filterEl: any = { value: "all" };
    const pageEl: any = {
      addEventListener(type: string, handler: Function) {
        const set = listeners.get(type) || new Set();
        set.add(handler);
        listeners.set(type, set);
      },
      removeEventListener(type: string, handler: Function) {
        listeners.get(type)?.delete(handler);
      },
      emit(type: string, event: any = {}) {
        for (const handler of [...(listeners.get(type) || [])]) handler(event);
      },
      listenerCount(type: string) {
        return listeners.get(type)?.size || 0;
      },
      querySelector(selector: string) {
        return selector === "#license-status-filter" ? filterEl : null;
      },
    };
    let refreshes = 0;
    const cleanup = client.page.mount(
      { querySelector: (selector: string) => (selector === "#equipment-licenses-page" ? pageEl : null) },
      data,
      { refresh: () => (refreshes += 1) }
    );
    expect(typeof cleanup).toBe("function");

    const defaultHtml = client.page.render(data);
    expect(defaultHtml).toContain('data-license-view="list"');
    expect(defaultHtml).toContain('data-license-view="people"');
    expect(defaultHtml).toContain('id="license-status-filter"');
    expect(defaultHtml).toContain("Alle Status");
    expect(defaultHtml).toContain("5 Nachweise");
    expect(defaultHtml).toContain('id="license-print-overview"');

    const viewTarget = (view: string): any => {
      const target: any = {
        getAttribute: (name: string) => (name === "data-license-view" ? view : null),
        closest: (selector: string) => (selector === "[data-license-view]" ? target : null),
      };
      return target;
    };
    const printTarget = (attribute: string, value: string): any => {
      const target: any = {
        getAttribute: (name: string) => (name === attribute ? value : null),
        closest: (selector: string) => (selector === `[${attribute}]` ? target : null),
      };
      return target;
    };

    pageEl.emit("click", { target: viewTarget("people") });
    expect(refreshes).toBe(1);
    const peopleHtml = client.page.render(data);
    expect(peopleHtml).toContain('id="license-people-view"');
    expect(peopleHtml).toContain("Nachweise pro Person");
    expect(peopleHtml).toContain("3 Personen");
    expect(peopleHtml).toContain('data-license-person="anna"');
    expect(peopleHtml).toContain('data-license-person="ben"');
    expect(peopleHtml).toContain('data-license-person="gone-user"');
    expect(peopleHtml).toContain('data-license-print-person="anna"');
    expect(peopleHtml).toContain("2 gültig");
    expect(peopleHtml).toContain("1 läuft bald ab");
    expect(peopleHtml).toContain("1 abgelaufen");
    expect(peopleHtml).toContain('data-license-edit="rec-license"');
    const annaStart = peopleHtml.indexOf('data-license-person="anna"');
    const benStart = peopleHtml.indexOf('data-license-person="ben"');
    const annaBlock = peopleHtml.slice(annaStart, benStart > annaStart ? benStart : undefined);
    expect(annaBlock).toContain('data-license-row="rec-license"');
    expect(annaBlock).toContain('data-license-row="rec-instr"');
    expect(annaBlock).not.toContain('data-license-row="rec-expired"');

    pageEl.emit("click", { target: printTarget("data-license-print-person", "anna") });
    expect(client.printed).toHaveLength(1);
    expect(client.printed[0].title).toBe("Nachweise Anna Dienst");
    expect(client.printed[0].body).toContain("Nachweisübersicht");
    expect(client.printed[0].body).toContain("3D-Drucker");
    expect(client.printed[0].body).toContain("Bald &lt;b&gt;fällig&lt;/b&gt;");
    expect(client.printed[0].body).not.toContain("<b>fällig</b>");
    expect(client.printed[0].body).toContain("Läuft bald ab (läuft morgen ab)");
    expect(client.printed[0].body).toContain("Datum, Unterschrift TEC-Team");
    expect(client.printed[0].body).toContain("2");
    pageEl.emit("click", { target: printTarget("data-license-print-person", "gone-user") });
    expect(client.printed).toHaveLength(2);
    expect(client.printed[1].title).toBe("Nachweise Gast");
    expect(client.printed[1].body).toContain("Altgerät &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(client.printed[1].body).not.toContain("<img src=x");
    expect(client.printed[1].body).toContain("Unbefristet");

    filterEl.value = "expired";
    const filterChange: any = { closest: (selector: string) => (selector === "#license-status-filter" ? filterChange : null) };
    pageEl.emit("change", { target: filterChange });
    expect(refreshes).toBe(2);
    const expiredHtml = client.page.render(data);
    expect(expiredHtml).toContain("1 von 5 Nachweisen");
    expect(expiredHtml).toContain("1 Person");
    expect(expiredHtml).toContain('data-license-row="rec-expired"');
    expect(expiredHtml).not.toContain('data-license-row="rec-license"');
    expect(expiredHtml).toContain('data-license-person="ben"');
    expect(expiredHtml).not.toContain('data-license-person="anna"');
    expect(expiredHtml).not.toContain('data-license-print-person="anna"');

    const overviewTarget: any = { closest: (selector: string) => (selector === "#license-print-overview" ? overviewTarget : null) };
    pageEl.emit("click", { target: overviewTarget });
    expect(client.printed).toHaveLength(3);
    expect(client.printed[2].title).toBe("Nachweisübersicht");
    expect(client.printed[2].body).toContain("Filter: Abgelaufen");
    expect(client.printed[2].body).toContain("1 Nachweis");
    expect(client.printed[2].body).toContain("Laser Cutter");
    expect(client.printed[2].body).not.toContain("3D-Drucker");

    filterEl.value = "all";
    pageEl.emit("change", { target: filterChange });
    expect(refreshes).toBe(3);
    pageEl.emit("click", { target: viewTarget("list") });
    expect(refreshes).toBe(4);
    const listAgainHtml = client.page.render(data);
    expect(listAgainHtml).toContain("5 Nachweise");
    expect(listAgainHtml).toContain('data-license-row="rec-license"');
    expect(listAgainHtml).not.toContain('id="license-people-view"');
    const emptyFilterHtml = client.page.render({ ...data, viewer: { can_manage: true }, records: [records[3]] });
    expect(emptyFilterHtml).toContain('data-license-row="rec-expired"');
    filterEl.value = "valid";
    pageEl.emit("change", { target: filterChange });
    expect(refreshes).toBe(5);
    expect(client.page.render({ ...data, records: [records[3]] })).toContain("Keine Nachweise für diesen Filter.");

    cleanup();
    expect(pageEl.listenerCount("submit")).toBe(0);
    expect(pageEl.listenerCount("change")).toBe(0);
    expect(pageEl.listenerCount("click")).toBe(0);
    await Bun.sleep(10);
    const resetHtml = client.page.render(data);
    expect(resetHtml).toContain("5 Nachweise");
    expect(resetHtml).not.toContain("Nachweise pro Person");
    expect(resetHtml).toContain('data-license-row="rec-license"');
  });

  test("equipment licenses server enforces permissions, validation, capacities and hardened reads", async () => {
    const serverModule: any = await import(
      pathToFileURL(join(root, "tools", "plugin-src", "equipment-licenses", "server.js")).href
    );
    const handlers = new Map<string, Function>();
    let records: any[] = [];
    let changedCount = 0;
    const logs: any[] = [];
    const api = {
      store: {
        get(key: string, fallback: any) {
          return key === "records" ? structuredClone(records) : fallback;
        },
        set(key: string, value: any) {
          if (key !== "records") throw new Error(`Unerwarteter Speicherschlüssel: ${key}`);
          records = structuredClone(value);
        },
      },
      changed: () => (changedCount += 1),
      log: (level: string, message: string, data: any) => logs.push({ level, message, data }),
      get: (path: string, handler: Function) => handlers.set(`GET ${path}`, handler),
      post: (path: string, handler: Function) => handlers.set(`POST ${path}`, handler),
      del: (path: string, handler: Function) => handlers.set(`DELETE ${path}`, handler),
      patch: (path: string, handler: Function) => handlers.set(`PATCH ${path}`, handler),
      put: (path: string, handler: Function) => handlers.set(`PUT ${path}`, handler),
    };
    serverModule.default(api);
    const student = { id: "u-student", username: "student", display_name: "Schüler", role: "student", permissions: "[]", denied_permissions: "[]" };
    const teacher = { id: "u-teacher", username: "teacher", display_name: "Lehrkraft", role: "teacher", permissions: "[]", denied_permissions: "[]" };
    const staffUser = { id: "u-staff", username: "staff", display_name: "TEC Team", role: "staff", permissions: "[]", denied_permissions: "[]" };
    const admin = { id: "u-admin", username: "admin", display_name: "Admin", role: "admin", permissions: "[]", denied_permissions: "[]" };
    const grantedTeacher = { ...teacher, id: "u-granted", username: "granted", display_name: "Herr Müller", permissions: JSON.stringify(["inventory.manage"]) };
    const deniedStaff = { ...staffUser, id: "u-denied", username: "denied", display_name: "Gesperrt", denied_permissions: JSON.stringify(["inventory.manage"]) };
    const run = async (
      method: string,
      path: string,
      params: Record<string, string> = {},
      body: any = {},
      user: any = staffUser
    ) => {
      const handler = handlers.get(`${method} ${path}`);
      if (!handler) throw new Error(`Route fehlt: ${method} ${path}`);
      return handler({
        params,
        user,
        json: (data: any, status = 200) => ({ status, data }),
        body: async () => body,
      });
    };

    for (const user of [student, teacher]) {
      const read = await run("GET", "/records", {}, {}, user);
      expect(read.status).toBe(200);
      expect(read.data.viewer).toMatchObject({ id: user.id, can_manage: false });
      expect((await run("POST", "/records", {}, {}, user)).status).toBe(403);
      expect((await run("PATCH", "/records/:id", { id: "fehlt" }, {}, user)).status).toBe(403);
      expect((await run("DELETE", "/records/:id", { id: "fehlt" }, {}, user)).status).toBe(403);
      expect((await run("POST", "/records/:id/revoke", { id: "fehlt" }, {}, user)).status).toBe(403);
      expect((await run("DELETE", "/records/:id/revoke", { id: "fehlt" }, {}, user)).status).toBe(403);
    }
    expect((await run("GET", "/records", {}, {}, admin)).data.viewer.can_manage).toBe(true);
    expect((await run("GET", "/records", {}, {}, grantedTeacher)).data.viewer).toMatchObject({ display_name: "Herr Müller", can_manage: true });
    expect((await run("GET", "/records", {}, {}, deniedStaff)).data.viewer).toMatchObject({ display_name: "Gesperrt", can_manage: false });

    const baseBody = {
      kind: "license",
      item_id: "item-a",
      item_name: "3D-Drucker",
      item_inv_no: "INV-1",
      item_category: "3d",
      user_id: "user-a",
      user_name: "Anna",
      issued_on: "2026-01-10",
      valid_until: "2027-01-10",
      issuer: "TEC Team",
      note: "",
    };
    const invalidBodies = [
      {},
      { ...baseBody, kind: "" },
      { ...baseBody, kind: "other" },
      { ...baseBody, item_id: "" },
      { ...baseBody, item_id: "../falsch" },
      { ...baseBody, item_id: "x".repeat(101) },
      { ...baseBody, item_name: "" },
      { ...baseBody, item_name: "x".repeat(161) },
      { ...baseBody, item_inv_no: "x".repeat(61) },
      { ...baseBody, item_category: "x".repeat(81) },
      { ...baseBody, user_id: "" },
      { ...baseBody, user_id: "falsche Person" },
      { ...baseBody, user_name: "" },
      { ...baseBody, user_name: "x".repeat(121) },
      { ...baseBody, issued_on: "2026-02-30" },
      { ...baseBody, issued_on: "1999-12-31" },
      { ...baseBody, valid_until: "2027-02-30" },
      { ...baseBody, valid_until: "2025-12-31" },
      { ...baseBody, issuer: "x".repeat(121) },
      { ...baseBody, note: "x".repeat(241) },
    ];
    for (const body of invalidBodies) {
      expect((await run("POST", "/records", {}, body, staffUser)).status).toBe(400);
    }
    expect((await run("POST", "/records", {}, baseBody, deniedStaff)).status).toBe(403);
    const granted = await run("POST", "/records", {}, { ...baseBody, item_id: "item-g", user_id: "user-g", valid_until: null }, grantedTeacher);
    expect(granted.status).toBe(201);
    expect(granted.data.record.valid_until).toBeNull();
    expect(granted.data.record.created_by).toBe("u-granted");

    const created = await run("POST", "/records", {}, { ...baseBody, item_name: "  3D-Drucker  ", valid_until: "" }, staffUser);
    expect(created.status).toBe(201);
    expect(created.data.record).toMatchObject({
      kind: "license",
      item_id: "item-a",
      item_name: "3D-Drucker",
      item_inv_no: "INV-1",
      item_category: "3d",
      user_id: "user-a",
      user_name: "Anna",
      issued_on: "2026-01-10",
      valid_until: null,
      issuer: "TEC Team",
      note: "",
      revoked_at: null,
      revoked_by: null,
      revoked_by_name: null,
      created_by: "u-staff",
      created_by_name: "TEC Team",
    });
    expect(created.data.record.id).toBeTruthy();
    expect(changedCount).toBe(2);
    const createdId = created.data.record.id;

    const duplicate = await run("POST", "/records", {}, baseBody, staffUser);
    expect(duplicate.status).toBe(409);
    expect(duplicate.data.error).toContain("Geräteführerschein");
    const instruction = await run("POST", "/records", {}, { ...baseBody, kind: "instruction" }, staffUser);
    expect(instruction.status).toBe(201);
    const instructionId = instruction.data.record.id;
    const duplicateInstruction = await run("POST", "/records", {}, { ...baseBody, kind: "instruction" }, staffUser);
    expect(duplicateInstruction.status).toBe(409);
    expect(duplicateInstruction.data.error).toContain("Einweisung");

    expect((await run("PATCH", "/records/:id", { id: "unbekannt" }, baseBody, staffUser)).status).toBe(404);
    expect((await run("PATCH", "/records/:id", { id: createdId }, { valid_until: "2025-12-31" }, staffUser)).status).toBe(400);
    const patched = await run("PATCH", "/records/:id", { id: createdId }, { valid_until: "2027-06-30", note: "Verlängert" }, staffUser);
    expect(patched.status).toBe(200);
    expect(patched.data.record).toMatchObject({
      kind: "license",
      item_id: "item-a",
      item_name: "3D-Drucker",
      issued_on: "2026-01-10",
      valid_until: "2027-06-30",
      issuer: "TEC Team",
      note: "Verlängert",
    });
    const selfPatch = await run("PATCH", "/records/:id", { id: createdId }, { note: "Erneut" }, staffUser);
    expect(selfPatch.status).toBe(200);
    const duplicatePatch = await run("PATCH", "/records/:id", { id: instructionId }, { kind: "license" }, staffUser);
    expect(duplicatePatch.status).toBe(409);
    expect(duplicatePatch.data.error).toContain("Geräteführerschein");

    const itemIdOnly = await run("PATCH", "/records/:id", { id: createdId }, { item_id: "item-b" }, staffUser);
    expect(itemIdOnly.status).toBe(400);
    expect(itemIdOnly.data.error).toContain("Beim Wechsel des Geräts");
    const itemNameOnly = await run("PATCH", "/records/:id", { id: createdId }, { item_id: "item-b", item_name: "Laser Cutter" }, staffUser);
    expect(itemNameOnly.status).toBe(400);
    const movedItem = await run(
      "PATCH",
      "/records/:id",
      { id: createdId },
      { item_id: "item-b", item_name: "Laser Cutter", item_inv_no: "INV-2", item_category: "laser" },
      staffUser
    );
    expect(movedItem.status).toBe(200);
    expect(movedItem.data.record).toMatchObject({ item_id: "item-b", item_name: "Laser Cutter", item_inv_no: "INV-2", item_category: "laser" });
    const userIdOnly = await run("PATCH", "/records/:id", { id: createdId }, { user_id: "user-b" }, staffUser);
    expect(userIdOnly.status).toBe(400);
    expect(userIdOnly.data.error).toContain("Beim Wechsel der Person");
    const movedUser = await run("PATCH", "/records/:id", { id: createdId }, { user_id: "user-b", user_name: "Ben" }, staffUser);
    expect(movedUser.status).toBe(200);
    expect(movedUser.data.record).toMatchObject({ user_id: "user-b", user_name: "Ben" });

    expect((await run("POST", "/records/:id/revoke", { id: "unbekannt" }, {}, staffUser)).status).toBe(404);
    const revoked = await run("POST", "/records/:id/revoke", { id: instructionId }, {}, staffUser);
    expect(revoked.status).toBe(200);
    expect(revoked.data.record).toMatchObject({ revoked_by: "u-staff", revoked_by_name: "TEC Team" });
    expect(revoked.data.record.revoked_at).toBeGreaterThan(0);
    expect((await run("POST", "/records/:id/revoke", { id: instructionId }, {}, staffUser)).status).toBe(409);
    expect((await run("DELETE", "/records/:id/revoke", { id: createdId }, {}, staffUser)).status).toBe(404);
    const restored = await run("DELETE", "/records/:id/revoke", { id: instructionId }, {}, staffUser);
    expect(restored.status).toBe(200);
    expect(restored.data.record).toMatchObject({ revoked_at: null, revoked_by: null, revoked_by_name: null });
    expect((await run("DELETE", "/records/:id/revoke", { id: instructionId }, {}, staffUser)).status).toBe(404);

    expect((await run("DELETE", "/records/:id", { id: "unbekannt" }, {}, staffUser)).status).toBe(404);
    expect((await run("DELETE", "/records/:id", { id: instructionId }, {}, staffUser)).status).toBe(200);
    expect((await run("DELETE", "/records/:id", { id: instructionId }, {}, staffUser)).status).toBe(404);
    expect(logs.some((log) => log.message === "equipment record created")).toBe(true);
    expect(logs.some((log) => log.message === "equipment record updated")).toBe(true);
    expect(logs.some((log) => log.message === "equipment record revoked")).toBe(true);
    expect(logs.some((log) => log.message === "equipment record restored")).toBe(true);
    expect(logs.some((log) => log.message === "equipment record deleted")).toBe(true);

    records = [
      { id: "bad-range", kind: "license", item_id: "item-a", user_id: "user-a", issued_on: "2026-02-01", valid_until: "2026-01-01", item_name: "X", user_name: "Y", created_at: 1 },
      { id: "bad-kind", kind: "other", item_id: "item-a", user_id: "user-a", issued_on: "2026-01-01", valid_until: null, item_name: "X", user_name: "Y", created_at: 2 },
      { id: "bad-id", kind: "license", item_id: "../bad", user_id: "user-a", issued_on: "2026-01-01", valid_until: null, item_name: "X", user_name: "Y", created_at: 3 },
      { id: "good-empty", kind: "instruction", item_id: "item-a", item_name: "  3D-Drucker  ", item_inv_no: "", item_category: "", user_id: "user-a", user_name: "  Anna  ", issued_on: "2026-01-01", valid_until: "", issuer: "", note: "", revoked_at: "kaputt", revoked_by: "u-x", revoked_by_name: "X", created_at: 4 },
    ];
    const normalized = await run("GET", "/records", {}, {}, student);
    expect(normalized.status).toBe(200);
    expect(normalized.data.records.map((record: any) => record.id)).toEqual(["good-empty"]);
    expect(normalized.data.records[0]).toMatchObject({
      item_name: "3D-Drucker",
      user_name: "Anna",
      valid_until: null,
      revoked_at: null,
      revoked_by: null,
      revoked_by_name: null,
    });

    records = [];
    const capacityBody = (index: number) => ({
      kind: "license",
      item_id: `item-${index}`,
      item_name: `Gerät ${index}`,
      item_inv_no: "INV",
      item_category: "Test",
      user_id: `user-${index}`,
      user_name: `Person ${index}`,
      issued_on: "2026-01-01",
      valid_until: "2030-12-31",
      issuer: "",
      note: "",
    });
    let firstCapacityId = "";
    for (let index = 0; index < 500; index += 1) {
      const result = await run("POST", "/records", {}, capacityBody(index), staffUser);
      expect(result.status).toBe(201);
      if (index === 0) firstCapacityId = result.data.record.id;
    }
    expect(records).toHaveLength(500);
    expect(records.some((record) => record.id === firstCapacityId)).toBe(true);
    const overflow = await run("POST", "/records", {}, capacityBody(500), staffUser);
    expect(overflow.status).toBe(409);
    expect(overflow.data.error).toContain("500 Nachweise");
    expect(records).toHaveLength(500);
    expect(records.some((record) => record.id === firstCapacityId)).toBe(true);
    expect(records.some((record) => record.user_id === "user-500")).toBe(false);

    records = [];
    const hugeBody = (index: number) => ({
      kind: "instruction",
      item_id: `item-${index}`,
      item_name: `G${index}`.padEnd(160, "x"),
      item_inv_no: "I".repeat(60),
      item_category: "K".repeat(80),
      user_id: `user-${index}`,
      user_name: `P${index}`.padEnd(120, "y"),
      issued_on: "2026-01-01",
      valid_until: "2030-12-31",
      issuer: "A".repeat(120),
      note: "N".repeat(240),
    });
    let storageRejected = false;
    let storedBeforeReject = -1;
    for (let index = 0; index < 400; index += 1) {
      const result = await run("POST", "/records", {}, hugeBody(index), staffUser);
      if (result.status === 413) {
        storageRejected = true;
        storedBeforeReject = records.length;
        expect(result.data.error).toContain("Nachweisspeicher ist voll");
        break;
      }
      expect(result.status).toBe(201);
    }
    expect(storageRejected).toBe(true);
    expect(storedBeforeReject).toBeGreaterThan(0);
    expect(storedBeforeReject).toBeLessThan(500);
    expect(records).toHaveLength(storedBeforeReject);
    expect(records.some((record) => record.user_id === "user-0")).toBe(true);
  });

  test("today overview collects data from all extensions and hides inventory areas without permission", async () => {
    const refs = await call("GET", "/api/refs", undefined, staffCookie);
    const anna = refs.data.users.find((user: any) => user.username === "plugin2.license.anna");
    const ben = refs.data.users.find((user: any) => user.username === "plugin2.license.ben");
    const staffUser = refs.data.users.find((user: any) => user.username === "plugin2.staff");
    expect(anna).toBeTruthy();
    expect(ben).toBeTruthy();
    const today = refs.data.schedule.local_date as string;
    const addDays = (days: number) => addLocalDays(today, days);

    const itemResponse = await call("POST", "/api/inventory/items", { name: "Heute-TEC Drucker", category: "3d-printer" }, staffCookie);
    expect(itemResponse.status).toBe(201);
    const item = itemResponse.data.item;
    const baseRecord = {
      kind: "license",
      item_id: item.id,
      item_name: item.name,
      item_inv_no: item.inv_no || "",
      item_category: item.category,
      user_id: anna.id,
      user_name: "Anna Einweisung",
      issued_on: addDays(-30),
      valid_until: addDays(60),
      issuer: "TEC Team",
      note: "",
    };
    const expiring = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { ...baseRecord, kind: "instruction", valid_until: addDays(5), issued_on: addDays(-30) },
      staffCookie,
    );
    expect(expiring.status).toBe(201);
    const expired = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { ...baseRecord, kind: "license", user_id: ben.id, user_name: "Ben Technik", valid_until: addDays(-3), issued_on: addDays(-365) },
      staffCookie,
    );
    expect(expired.status).toBe(201);
    const validRecord = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { ...baseRecord, kind: "license", valid_until: addDays(200), issued_on: addDays(-30) },
      staffCookie,
    );
    expect(validRecord.status).toBe(201);
    const revokedRecord = await call(
      "POST",
      "/api/plugins/equipment-licenses/records",
      { ...baseRecord, kind: "instruction", user_id: ben.id, user_name: "Ben Technik", valid_until: addDays(10), issued_on: addDays(-30) },
      staffCookie,
    );
    expect(revokedRecord.status).toBe(201);
    expect(
      (await call("POST", `/api/plugins/equipment-licenses/records/${revokedRecord.data.record.id}/revoke`, {}, staffCookie)).status,
    ).toBe(200);

    const dutyToday = await call(
      "POST",
      "/api/plugins/duty-roster/entries",
      { date: today, start: "00:00", end: "23:59", title: "Ganztagsdienst", user_id: anna.id, user_name: "Anna Einweisung", note: "Heute-TEC Notiz" },
      staffCookie,
    );
    expect(dutyToday.status).toBe(201);
    const dutySub = await call(
      "POST",
      "/api/plugins/duty-roster/entries",
      { date: today, start: "09:00", end: "10:00", title: "Vertretungsdienst", user_id: staffUser.id, user_name: "TEC Team", note: "" },
      staffCookie,
    );
    expect(dutySub.status).toBe(201);
    expect(
      (
        await call(
          "POST",
          `/api/plugins/duty-roster/entries/${dutySub.data.entry.id}/substitute`,
          { substitute_user_id: ben.id, substitute_name: "Ben Technik", note: "Krank" },
          staffCookie,
        )
      ).status,
    ).toBe(200);
    const dutyTomorrow = await call(
      "POST",
      "/api/plugins/duty-roster/entries",
      { date: addDays(1), start: "08:00", end: "08:15", title: "Morgen-Dienst", user_id: anna.id, user_name: "Anna Einweisung" },
      staffCookie,
    );
    expect(dutyTomorrow.status).toBe(201);

    const importantNote = await call(
      "POST",
      "/api/plugins/shift-handover/notes",
      { text: 'Heute-TEC <img src=x onerror="alert(1)">', important: true },
      teacherCookie,
    );
    expect(importantNote.status).toBe(201);
    const normalNote = await call("POST", "/api/plugins/shift-handover/notes", { text: "Heute-TEC Kabel prüfen" }, staffCookie);
    expect(normalNote.status).toBe(201);

    const consumable1 = await call(
      "POST",
      "/api/inventory/consumables",
      { name: "Heute-TEC <b>Klebeband</b>", category: "tape", unit: "Rolle", qty: 2, min_qty: 5, reorder_qty: 10, supplier: "Bürobedarf" },
      staffCookie,
    );
    expect(consumable1.status).toBe(201);
    const consumable2 = await call(
      "POST",
      "/api/inventory/consumables",
      { name: "Heute-TEC Kabelbinder", category: "cable", unit: "Pack", qty: 1, min_qty: 4, reorder_qty: 6, supplier: "Kabel & Co" },
      staffCookie,
    );
    expect(consumable2.status).toBe(201);
    const order1 = await call(
      "POST",
      "/api/plugins/consumable-orders/orders",
      { consumable_id: consumable1.data.id, name: "Heute-TEC <b>Klebeband</b>", unit: "Rolle", supplier: "Bürobedarf", price_cents: 500, quantity: 10, note: "" },
      staffCookie,
    );
    expect(order1.status).toBe(201);
    const order2 = await call(
      "POST",
      "/api/plugins/consumable-orders/orders",
      { consumable_id: consumable2.data.id, name: "Heute-TEC Kabelbinder", unit: "Pack", supplier: "Kabel & Co", price_cents: 125, quantity: 6, note: "" },
      staffCookie,
    );
    expect(order2.status).toBe(201);
    expect((await call("POST", `/api/plugins/consumable-orders/orders/${order2.data.order.id}/receiving`, {}, staffCookie)).status).toBe(200);

    const openList = await call(
      "POST",
      "/api/plugins/checklists/lists",
      { title: "Heute-TEC Abbau", items: ["Beamer abbauen", "Kabel aufwickeln"] },
      teacherCookie,
    );
    expect(openList.status).toBe(201);
    const firstItem = openList.data.list.items[0];
    expect(
      (await call("PATCH", `/api/plugins/checklists/lists/${openList.data.list.id}/items/${firstItem.id}`, { done: true }, teacherCookie)).status,
    ).toBe(200);
    const doneList = await call("POST", "/api/plugins/checklists/lists", { title: "Heute-TEC Erledigt", items: ["Fertig"] }, teacherCookie);
    expect(doneList.status).toBe(201);
    expect(
      (
        await call(
          "PATCH",
          `/api/plugins/checklists/lists/${doneList.data.list.id}/items/${doneList.data.list.items[0].id}`,
          { done: true },
          teacherCookie,
        )
      ).status,
    ).toBe(200);

    expect((await call("GET", "/api/plugins/today-overview/overview", undefined, "")).status).toBe(401);
    const staffOverview = await call("GET", "/api/plugins/today-overview/overview", undefined, staffCookie);
    expect(staffOverview.status).toBe(200);
    expect(staffOverview.data.viewer).toMatchObject({ display_name: "TEC Team", role: "staff" });
    expect(staffOverview.data.permissions).toEqual({ inventory: true });
    expect(staffOverview.data.duty.entries.map((entry: any) => entry.id)).toEqual(
      expect.arrayContaining([dutyToday.data.entry.id, dutySub.data.entry.id, dutyTomorrow.data.entry.id]),
    );
    const overviewNotes = staffOverview.data.handovers.notes as any[];
    expect(overviewNotes.map((note) => note.id)).toEqual(expect.arrayContaining([importantNote.data.note.id, normalNote.data.note.id]));
    expect(overviewNotes.findIndex((note) => note.id === importantNote.data.note.id)).toBeLessThan(
      overviewNotes.findIndex((note) => note.id === normalNote.data.note.id),
    );
    expect(overviewNotes.some((note) => note.done)).toBe(false);
    expect(staffOverview.data.licenses.available).toBe(true);
    expect(staffOverview.data.licenses.records.map((record: any) => record.id)).toEqual(
      expect.arrayContaining([expiring.data.record.id, expired.data.record.id, validRecord.data.record.id, revokedRecord.data.record.id]),
    );
    expect(staffOverview.data.orders.available).toBe(true);
    expect(staffOverview.data.orders.orders.map((order: any) => order.id).sort()).toEqual(
      [order1.data.order.id, order2.data.order.id].sort(),
    );
    expect(staffOverview.data.orders.orders.find((order: any) => order.id === order2.data.order.id)).toMatchObject({
      status: "receiving",
      delivery_by_name: "TEC Team",
    });
    expect(staffOverview.data.checklists.lists.map((list: any) => list.id)).toContain(openList.data.list.id);
    expect(staffOverview.data.checklists.lists.map((list: any) => list.id)).not.toContain(doneList.data.list.id);

    const restrictedOverview = await call("GET", "/api/plugins/today-overview/overview", undefined, noInventoryCookie);
    expect(restrictedOverview.status).toBe(200);
    expect(restrictedOverview.data.permissions).toEqual({ inventory: false });
    expect(restrictedOverview.data.licenses).toEqual({ available: false, records: [] });
    expect(restrictedOverview.data.orders).toEqual({ available: false, orders: [] });
    expect(restrictedOverview.data.duty.entries.length).toBeGreaterThanOrEqual(3);
    expect(restrictedOverview.data.handovers.notes.length).toBeGreaterThanOrEqual(2);
    expect(restrictedOverview.data.checklists.lists.map((list: any) => list.id)).toContain(openList.data.list.id);

    const loadOverviewData = async (page: any, cookie: string) => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = ((input: any, init: any = {}) => {
        const url = typeof input === "string" && input.startsWith("/") ? base + input : input;
        const headers = new Headers(init.headers || {});
        headers.set("cookie", cookie);
        return originalFetch(url, { ...init, headers });
      }) as typeof fetch;
      try {
        return await page.load({});
      } finally {
        globalThis.fetch = originalFetch;
      }
    };
    const client = await loadClientModule("today-overview", "today-overview", staffCookie);
    expect(client.nav).toMatchObject({ label: "Tagesübersicht", icon: "activity" });
    expect(client.pages.map((entry: any) => entry.path)).toEqual(expect.arrayContaining(["/plugins/today-overview/display"]));
    expect(client.page.refreshOn).toEqual(
      expect.arrayContaining([
        "plugin:duty-roster",
        "plugin:shift-handover",
        "plugin:equipment-licenses",
        "plugin:consumable-orders",
        "plugin:checklists",
        "users",
        "inventory",
      ]),
    );
    const clientData = await loadOverviewData(client.page, staffCookie);
    expect(clientData.permissions.inventory).toBe(true);
    expect(clientData.schedule).toMatchObject({ timezone: "Europe/Berlin" });
    expect(clientData.schedule.local_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const html = client.page.render(clientData);
    expect(html).toContain("Tagesübersicht");
    expect(html).toContain("Auf eigenem Display öffnen");
    expect(html).toContain('id="today-duty-card"');
    expect(html).toContain("Ganztagsdienst");
    expect(html).toContain("Vertretungsdienst");
    expect(html).toContain("Ben Technik");
    expect(html).toContain("Vertretung für TEC Team");
    expect(html).not.toContain("Morgen-Dienst");
    expect(html).toContain('id="today-handover-card"');
    expect(html).toContain("Heute-TEC &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("Heute-TEC Kabel prüfen");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain('id="today-licenses-card"');
    expect(html).toContain(`data-today-license="${expiring.data.record.id}"`);
    expect(html).toContain(`data-today-license="${expired.data.record.id}"`);
    expect(html).not.toContain(`data-today-license="${validRecord.data.record.id}"`);
    expect(html).not.toContain(`data-today-license="${revokedRecord.data.record.id}"`);
    expect(html).toContain("Läuft in 5 Tagen ab");
    expect(html).toContain("Abgelaufen seit 3 Tagen");
    expect(html).toContain("Heute-TEC Drucker");
    expect(html).toContain('id="today-orders-card"');
    expect(html).toContain(`data-today-order="${order1.data.order.id}"`);
    expect(html).toContain(`data-today-order="${order2.data.order.id}"`);
    expect(html).toContain("Heute-TEC &lt;b&gt;Klebeband&lt;/b&gt;");
    expect(html).not.toContain("<b>Klebeband</b>");
    expect(html).toContain("Bestellt");
    expect(html).toContain("Wird gebucht");
    expect(html).toContain("Gebucht von TEC Team");
    expect(html).toContain('id="today-checklists-card"');
    expect(html).toContain("Heute-TEC Abbau");
    expect(html).toContain("1 von 2 offen");
    expect(html).toContain("Nächster Punkt: Kabel aufwickeln");
    expect(html).not.toContain("Heute-TEC Erledigt");
    for (const href of [
      "#/plugins/duty-roster",
      "#/plugins/shift-handover",
      "#/plugins/equipment-licenses",
      "#/plugins/consumable-orders",
      "#/plugins/checklists",
      "#/dashboard",
    ]) {
      expect(html).toContain(`href="${href}"`);
    }

    const restrictedClient = await loadClientModule("today-overview", "today-overview", noInventoryCookie);
    const restrictedData = await loadOverviewData(restrictedClient.page, noInventoryCookie);
    expect(restrictedData.permissions.inventory).toBe(false);
    const restrictedHtml = restrictedClient.page.render(restrictedData);
    expect(restrictedHtml).toContain('id="today-duty-card"');
    expect(restrictedHtml).toContain('id="today-handover-card"');
    expect(restrictedHtml).toContain('id="today-checklists-card"');
    expect(restrictedHtml).not.toContain('id="today-licenses-card"');
    expect(restrictedHtml).not.toContain('id="today-orders-card"');
    expect(restrictedHtml).not.toContain("#/plugins/equipment-licenses");
    expect(restrictedHtml).not.toContain("#/plugins/consumable-orders");
    expect(restrictedHtml).not.toContain("Heute-TEC Drucker");
    expect(restrictedHtml).not.toContain("Heute-TEC Kabelbinder");

    for (const record of [expiring, expired, validRecord, revokedRecord]) {
      expect((await call("DELETE", `/api/plugins/equipment-licenses/records/${record.data.record.id}`, undefined, staffCookie)).status).toBe(200);
    }
    expect((await call("POST", `/api/plugins/consumable-orders/orders/${order2.data.order.id}/release`, {}, staffCookie)).status).toBe(200);
    expect((await call("DELETE", `/api/plugins/consumable-orders/orders/${order1.data.order.id}`, undefined, staffCookie)).status).toBe(200);
    expect((await call("DELETE", `/api/plugins/consumable-orders/orders/${order2.data.order.id}`, undefined, staffCookie)).status).toBe(200);
    expect((await call("DELETE", `/api/plugins/checklists/lists/${openList.data.list.id}`, undefined, teacherCookie)).status).toBe(200);
    expect((await call("DELETE", `/api/plugins/checklists/lists/${doneList.data.list.id}`, undefined, teacherCookie)).status).toBe(200);
    expect((await call("DELETE", `/api/plugins/shift-handover/notes/${importantNote.data.note.id}`, undefined, teacherCookie)).status).toBe(200);
    expect((await call("DELETE", `/api/plugins/shift-handover/notes/${normalNote.data.note.id}`, undefined, staffCookie)).status).toBe(200);
    for (const entry of [dutyToday, dutySub, dutyTomorrow]) {
      expect((await call("DELETE", `/api/plugins/duty-roster/entries/${entry.data.entry.id}`, undefined, staffCookie)).status).toBe(200);
    }
  });

  test("today overview client renders sections, follows the school day and cleans up listeners", async () => {
    const client = await loadClientModule("today-overview", "today-overview", teacherCookie);
    const base = {
      viewer: { id: "u1" },
      permissions: { inventory: true },
      users: [
        { id: "anna", display_name: "Anna Live", username: "anna" },
        { id: "ben", display_name: "Ben Live", username: "ben" },
      ],
      duty: {
        entries: [
          { id: "duty-today", date: "2030-02-15", start: "08:00", end: "09:00", title: "Frühdienst", user_id: "anna", user_name: "Anna Alt", note: "Treffpunkt <b>B204</b>", substitute_user_id: null, substitute_name: null, substitute_note: "" },
          { id: "duty-sub", date: "2030-02-15", start: "07:30", end: "08:00", title: "Vertretung", user_id: "anna", user_name: "Anna Alt", note: "", substitute_user_id: "ben", substitute_name: "Ben Alt", substitute_note: "Krank" },
          { id: "duty-other-day", date: "2030-02-16", start: "08:00", end: "09:00", title: "Morgen", user_id: "anna", user_name: "Anna Alt", note: "", substitute_user_id: null, substitute_name: null, substitute_note: "" },
        ],
      },
      handovers: {
        notes: [
          { id: "note-normal", text: "Normaler Hinweis", important: false, done: false, created_by_name: "TEC", created_at: 1000 },
          { id: "note-important", text: "Wichtiger Hinweis", important: true, done: false, created_by_name: "TEC", created_at: 2000 },
          { id: "note-done", text: "Erledigt", important: true, done: true, created_by_name: "TEC", created_at: 3000 },
        ],
      },
      licenses: {
        available: true,
        records: [
          { id: "lic-expired", kind: "license", item_id: "i1", item_name: "Drucker", item_inv_no: "INV-1", user_id: "anna", user_name: "Anna Alt", issued_on: "2029-01-01", valid_until: "2030-02-12", revoked_at: null },
          { id: "lic-expiring", kind: "instruction", item_id: "i2", item_name: "Laser", item_inv_no: "INV-2", user_id: "ben", user_name: "Ben Alt", issued_on: "2030-01-01", valid_until: "2030-03-01", revoked_at: null },
          { id: "lic-valid", kind: "license", item_id: "i3", item_name: "Gültig-Gerät", item_inv_no: "INV-3", user_id: "ben", user_name: "Ben Alt", issued_on: "2030-01-01", valid_until: "2030-12-31", revoked_at: null },
          { id: "lic-revoked", kind: "instruction", item_id: "i4", item_name: "Widerrufen-Gerät", item_inv_no: "INV-4", user_id: "ben", user_name: "Ben Alt", issued_on: "2030-01-01", valid_until: "2030-02-20", revoked_at: 1700000000000 },
          { id: "lic-unbounded", kind: "license", item_id: "i5", item_name: "Unbefristet-Gerät", item_inv_no: "INV-5", user_id: "ben", user_name: "Ben Alt", issued_on: "2030-01-01", valid_until: null, revoked_at: null },
        ],
      },
      orders: {
        available: true,
        orders: [
          { id: "order-ordered", name: "Klebeband", unit: "Rolle", quantity: 10, supplier: "Shop", status: "ordered", ordered_by_name: "TEC Team", ordered_at: 1700000000000, delivery_started_at: null, delivery_by_name: null },
          { id: "order-receiving", name: "Kabelbinder", unit: "Pack", quantity: 6, supplier: "", status: "receiving", ordered_by_name: "TEC Team", ordered_at: 1700000000000, delivery_started_at: 1700000100000, delivery_by_name: "TEC Team" },
          { id: "order-delivered", name: "Geliefert-Artikel", unit: "Stück", quantity: 1, supplier: "", status: "delivered", ordered_by_name: "TEC Team", ordered_at: 1700000000000, delivery_started_at: null, delivery_by_name: null },
        ],
      },
      checklists: {
        lists: [
          { id: "list-open", title: "Abbau", updated_at: 2000, items: [{ id: "a", text: "Beamer", done: true }, { id: "b", text: "Kabel", done: false }] },
          { id: "list-done", title: "Fertig", updated_at: 3000, items: [{ id: "c", text: "Alles", done: true }] },
        ],
      },
      schedule: { timezone: "Europe/Berlin", local_date: "2030-02-15", local_time: "08:30", received_at: Date.now() },
    };
    const html = client.page.render(base);
    expect(html).toContain("Tagesübersicht");
    expect(html).toContain("Frühdienst");
    expect(html).toContain("Anna Live");
    expect(html).not.toContain("Anna Alt");
    expect(html).toContain("Ben Live");
    expect(html).toContain("Vertretung für Anna Live");
    expect(html).toContain("Grund: Krank");
    expect(html).toContain("Treffpunkt &lt;b&gt;B204&lt;/b&gt;");
    expect(html).not.toContain("<b>B204</b>");
    const todayDutyStart = html.indexOf('data-today-duty="duty-today"');
    const subDutyStart = html.indexOf('data-today-duty="duty-sub"');
    const todayDutyBlock = html.slice(todayDutyStart, subDutyStart > todayDutyStart ? subDutyStart : undefined);
    expect(todayDutyBlock).toContain("Jetzt im Dienst");
    expect(html).not.toContain('data-today-duty="duty-other-day"');
    expect(html).toContain("Wichtiger Hinweis");
    expect(html).toContain("Normaler Hinweis");
    expect(html.indexOf('data-today-handover="note-important"')).toBeLessThan(html.indexOf('data-today-handover="note-normal"'));
    expect(html).not.toContain('data-today-handover="note-done"');
    expect(html).toContain('data-today-license="lic-expired"');
    expect(html).toContain('data-today-license="lic-expiring"');
    expect(html).not.toContain('data-today-license="lic-valid"');
    expect(html).not.toContain('data-today-license="lic-revoked"');
    expect(html).not.toContain('data-today-license="lic-unbounded"');
    expect(html).toContain("Abgelaufen seit 3 Tagen");
    expect(html).toContain("Läuft in 14 Tagen ab");
    expect(html).not.toContain("Gültig-Gerät");
    expect(html).not.toContain("Widerrufen-Gerät");
    expect(html).not.toContain("Unbefristet-Gerät");
    expect(html).toContain('data-today-order="order-ordered"');
    expect(html).toContain('data-today-order="order-receiving"');
    expect(html).not.toContain("Geliefert-Artikel");
    expect(html).toContain("Bestellt");
    expect(html).toContain("Wird gebucht");
    expect(html).toContain("Gebucht von TEC Team");
    expect(html).toContain('data-today-checklist="list-open"');
    expect(html).not.toContain('data-today-checklist="list-done"');
    expect(html).toContain("1 von 2 offen");
    expect(html).toContain("Nächster Punkt: Kabel");

    const rolloverHtml = client.page.render({
      ...base,
      schedule: {
        timezone: "Europe/Berlin",
        local_date: "2030-02-15",
        local_time: "23:55",
        received_at: Date.now() - 10 * 60 * 1000,
      },
    });
    expect(rolloverHtml).toContain("Morgen");
    expect(rolloverHtml).toContain('data-today-duty="duty-other-day"');
    expect(rolloverHtml).not.toContain('data-today-duty="duty-today"');
    expect(rolloverHtml).toContain("Abgelaufen seit 4 Tagen");
    expect(rolloverHtml).toContain("Läuft in 13 Tagen ab");

    const restrictedHtml = client.page.render({
      ...base,
      permissions: { inventory: false },
      licenses: { available: false, records: [] },
      orders: { available: false, orders: [] },
    });
    expect(restrictedHtml).toContain('id="today-duty-card"');
    expect(restrictedHtml).toContain('id="today-handover-card"');
    expect(restrictedHtml).toContain('id="today-checklists-card"');
    expect(restrictedHtml).not.toContain('id="today-licenses-card"');
    expect(restrictedHtml).not.toContain('id="today-orders-card"');
    expect(restrictedHtml).not.toContain("Drucker");
    expect(restrictedHtml).not.toContain("Klebeband");

    const emptyHtml = client.page.render({
      ...base,
      duty: { entries: [] },
      handovers: { notes: [] },
      licenses: { available: true, records: [] },
      orders: { available: true, orders: [] },
      checklists: { lists: [] },
    });
    expect(emptyHtml).toContain("Heute sind keine Dienste eingetragen.");
    expect(emptyHtml).toContain("Keine offenen Übergaben.");
    expect(emptyHtml).toContain("Keine abgelaufenen oder bald ablaufenden Nachweise.");
    expect(emptyHtml).toContain("Keine offenen Bestellungen.");
    expect(emptyHtml).toContain("Keine offenen Checklisten.");

    expect(client.page.mount({ querySelector: () => null }, base, { refresh: () => undefined })).toBeUndefined();
    const listeners = new Map<string, Set<Function>>();
    const pageEl: any = {
      addEventListener(type: string, handler: Function) {
        const set = listeners.get(type) || new Set();
        set.add(handler);
        listeners.set(type, set);
      },
      removeEventListener(type: string, handler: Function) {
        listeners.get(type)?.delete(handler);
      },
      emit(type: string, event: any = {}) {
        for (const handler of [...(listeners.get(type) || [])]) handler(event);
      },
      listenerCount(type: string) {
        return listeners.get(type)?.size || 0;
      },
    };
    let refreshes = 0;
    const cleanup = client.page.mount(
      { querySelector: (selector: string) => (selector === "#today-overview-page" ? pageEl : null) },
      base,
      { refresh: () => (refreshes += 1) },
    );
    expect(typeof cleanup).toBe("function");
    expect(pageEl.listenerCount("click")).toBe(1);
    const refreshTarget: any = { closest: (selector: string) => (selector === "#today-refresh" ? refreshTarget : null) };
    pageEl.emit("click", { target: refreshTarget });
    expect(refreshes).toBe(1);
    cleanup();
    expect(pageEl.listenerCount("click")).toBe(0);
    pageEl.emit("click", { target: refreshTarget });
    expect(refreshes).toBe(1);

    const originalSetInterval = globalThis.setInterval;
    const originalClearInterval = globalThis.clearInterval;
    const originalDateNow = Date.now;
    let timerCallback: Function | null = null;
    let timerCleared = 0;
    try {
      (globalThis as any).setInterval = (fn: Function) => {
        timerCallback = fn;
        return { unref() {} };
      };
      (globalThis as any).clearInterval = () => {
        timerCleared += 1;
      };
      Date.now = () => 1000;
      const timerData = {
        ...base,
        schedule: { timezone: "Europe/Berlin", local_date: "2030-02-15", local_time: "08:30", received_at: 1000 },
      };
      const timerPage: any = {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      const timerCleanup = client.page.mount(
        { querySelector: (selector: string) => (selector === "#today-overview-page" ? timerPage : null) },
        timerData,
        { refresh: () => (refreshes += 1) },
      );
      expect(typeof timerCallback).toBe("function");
      const refreshesBeforeTimer = refreshes;
      (timerCallback as any)();
      expect(refreshes).toBe(refreshesBeforeTimer);
      Date.now = () => 1000 + 86400000;
      (timerCallback as any)();
      expect(refreshes).toBe(refreshesBeforeTimer + 1);
      (timerCallback as any)();
      expect(refreshes).toBe(refreshesBeforeTimer + 1);
      timerCleanup();
      expect(timerCleared).toBe(1);
    } finally {
      globalThis.setInterval = originalSetInterval;
      globalThis.clearInterval = originalClearInterval;
      Date.now = originalDateNow;
    }
  });

  test("build tool replaces stale package versions and skips helper folders", () => {
    const scratch = mkdtempSync(join(tmpdir(), "tec-plugin-build-"));
    try {
      const source = join(scratch, "src");
      const out = join(scratch, "out");
      cpSync(join(root, "tools", "plugin-src", "maintenance-board"), join(source, "maintenance-board"), { recursive: true });
      mkdirSync(join(source, "shared-helper"), { recursive: true });
      writeFileSync(join(source, "shared-helper", "note.txt"), "Hilfsordner ohne Manifest");
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "maintenance-board-0.9.0.zip"), "alte Version");
      writeFileSync(join(out, "keep-me.txt"), "bleibt");
      const built = buildPlugins(source, out);
      expect(built.map((entry) => entry.file)).toEqual(["maintenance-board-1.0.0.zip"]);
      expect(existsSync(join(out, "maintenance-board-0.9.0.zip"))).toBe(false);
      expect(existsSync(join(out, "maintenance-board-1.0.0.zip"))).toBe(true);
      expect(existsSync(join(out, "keep-me.txt"))).toBe(true);
      expect(readdirSync(out).sort()).toEqual(["keep-me.txt", "maintenance-board-1.0.0.zip"]);
    } finally {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  test("maintenance board loads inventory data and renders its client page", async () => {
    const nextMaintenance = Date.now() + 2 * 86400000;
    const warrantyEnd = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
    const item = await call("POST", "/api/inventory/items", {
      name: "Wartungsprojektor",
      category: "Beamer",
      next_maintenance_at: nextMaintenance,
      warranty_end: warrantyEnd,
      requires_charge: true,
    });
    expect(item.status).toBe(201);

    const client = await loadClientModule("maintenance-board", "maintenance-board", teacherCookie);
    expect(client.nav).toMatchObject({ label: "Wartung & Garantie" });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: any, init: any = {}) => {
      const url = typeof input === "string" && input.startsWith("/") ? base + input : input;
      const headers = new Headers(init.headers || {});
      headers.set("cookie", teacherCookie);
      return originalFetch(url, { ...init, headers });
    }) as typeof fetch;
    let data: any;
    try {
      data = await client.page.load({});
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(data.maintenance.some((entry: any) => entry.id === item.data.item.id)).toBe(true);
    expect(data.warranty.some((entry: any) => entry.id === item.data.item.id)).toBe(true);
    expect(data.charging.some((entry: any) => entry.id === item.data.item.id)).toBe(true);
    const html = client.page.render(data);
    expect(html).toContain("Wartung &amp; Garantie");
    expect(html).toContain("Wartungsprojektor");
    expect(html).toContain(`#/inventory/${item.data.item.id}`);
    const fakeRoot = { querySelector: () => null };
    client.page.mount(fakeRoot, data, { refresh: () => undefined });
  });

  test("baukasten stores and applies customization and restricts editing", async () => {
    const client = await loadClientModule("baukasten", "baukasten", adminCookie);
    expect(client.nav).toMatchObject({ label: "Baukasten", section: "Anpassung" });
    const adminData = await client.page.load({});
    expect(adminData.can_manage).toBe(true);
    expect(adminData.config.theme.accent).toBe("");
    const html = client.page.render(adminData);
    expect(html).toContain("Baukasten");
    expect(html).toContain("Hoher Kontrast");
    expect(html).toContain('data-k="theme.accent"');
    expect(html).toContain("Speichern");

    const teacherClient = await loadClientModule("baukasten", "baukasten", teacherCookie);
    expect(teacherClient.navs).toHaveLength(0);
    const teacherData = await teacherClient.page.load({});
    expect(teacherData.can_manage).toBe(false);
    expect(teacherClient.navs).toHaveLength(0);
    expect(teacherClient.page.render(teacherData)).toContain("Kein Zugriff");

    const payload = {
      ...adminData.config,
      theme: { ...adminData.config.theme, accent: "#ff0066", radius: "sharp", density: "compact", font_size: "compact" },
      brand: { title: "Medienzentrum", sidebar_note: "Öffnungszeiten beachten" },
      banner: { enabled: true, tone: "warn", text: "Heute früher geschlossen", link_label: "Infos", link_href: "/tickets", dismissible: true },
      navigation: { hidden: ["/inventory"], links: [{ label: "Tickets", href: "/tickets" }, { label: "Extern", href: "https://example.org" }] },
      custom_css: ".card { outline: 1px solid red; }",
    };
    const denied = await call("POST", "/api/plugins/baukasten/config", { config: payload }, teacherCookie);
    expect(denied.status).toBe(403);
    const invalid = await call("POST", "/api/plugins/baukasten/config", { config: { ...payload, theme: { ...payload.theme, accent: "rot" } } });
    expect(invalid.status).toBe(400);
    const notObject = await call("POST", "/api/plugins/baukasten/config", { config: [] });
    expect(notObject.status).toBe(400);
    const unknownField = await call("POST", "/api/plugins/baukasten/config", { config: { ...payload, unbekannt: true } });
    expect(unknownField.status).toBe(400);
    const badLink = await call("POST", "/api/plugins/baukasten/config", { config: { ...payload, navigation: { hidden: [], links: [{ label: "Skript", href: "javascript:alert(1)" }] } } });
    expect(badLink.status).toBe(400);

    const saved = await call("POST", "/api/plugins/baukasten/config", { config: payload });
    expect(saved.status).toBe(200);
    expect(saved.data.config.theme.radius).toBe("sharp");
    expect(saved.data.config.navigation.links).toHaveLength(2);
    const fresh = await call("GET", "/api/plugins/baukasten/config", undefined, teacherCookie);
    expect(fresh.data.config.brand.title).toBe("Medienzentrum");
    expect(fresh.data.config.navigation.hidden).toEqual(["/inventory"]);
    expect(fresh.data.config.banner.text).toBe("Heute früher geschlossen");
    expect(fresh.data.can_manage).toBe(false);

    const themeCss = client.module.buildThemeCss(saved.data.config);
    expect(themeCss).toContain("--accent: #ff0066 !important");
    expect(themeCss).toContain("--accent-btn-top:");
    expect(themeCss).toContain("--accent-btn-hover:");
    expect(themeCss).toContain("--accent-btn-border:");
    expect(themeCss).toContain("--radius: 4px !important");
    expect(themeCss).toContain("font-size");
    expect(client.module.buildThemeCss({ ...saved.data.config, enabled: false })).toBe("");
    expect(client.module.normalizeConfig({ navigation: { links: [{ label: "Skript", href: "javascript:alert(1)" }] } }).navigation.links).toHaveLength(0);

    const reset = await call("POST", "/api/plugins/baukasten/reset", {});
    expect(reset.status).toBe(200);
    expect(reset.data.config.brand.title).toBe("");
    expect(reset.data.config.navigation.links).toHaveLength(0);
    expect(reset.data.config.custom_css).toBe("");
  });

  test("stashcat sends encrypted and plain test and notification messages", async () => {
    const keyPassphrase = "PluginStashcatKey2026!";
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const privatePem = privateKey
      .export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: keyPassphrase })
      .toString();
    const channelKey = randomBytes(32);
    const requests: { path: string; fields: Record<string, string> }[] = [];
    const sent: string[] = [];
    const errorResponse = (message: string) => Response.json({ status: { value: "ERROR", message } });
    const okResponse = (payload: any) => Response.json({ status: { value: "OK", message: "ok" }, payload });
    const mock = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const fields = Object.fromEntries(new URLSearchParams(await req.text())) as Record<string, string>;
        requests.push({ path: url.pathname, fields });
        if (url.pathname === "/auth/login") {
          if (fields.password !== "stashcat-test-password" || fields.device_id !== "tecstation") return errorResponse("invalid credentials");
          return okResponse({ client_key: "mock-client-key", userinfo: { id: "user-1" } });
        }
        if (url.pathname === "/security/get_private_key") {
          if (fields.client_key !== "mock-client-key" || fields.device_id !== "tecstation") return errorResponse("bad auth");
          return okResponse({ keys: { private_key: JSON.stringify({ private: privatePem }) } });
        }
        if (url.pathname === "/channels/info") {
          if (fields.client_key !== "mock-client-key" || fields.channel_id !== "channel-abc" || fields.without_members !== "true") {
            return errorResponse("bad channel request");
          }
          const wrapped = publicEncrypt(
            { key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha1" },
            channelKey
          ).toString("base64");
          return okResponse({ channels: { key: wrapped } });
        }
        if (url.pathname === "/message/send") {
          if (
            fields.client_key !== "mock-client-key" ||
            fields.target !== "channel" ||
            fields.channel_id !== "channel-abc" ||
            fields.type !== "text" ||
            fields.files !== "[]" ||
            fields.url !== "[]" ||
            fields.is_forwarded !== "false"
          ) {
            return errorResponse("bad message request");
          }
          let plain = fields.text || "";
          if (fields.encrypted === "true") {
            if (!/^[0-9a-f]{32}$/.test(fields.iv || "")) return errorResponse("bad iv");
            const decipher = createDecipheriv("aes-256-cbc", channelKey, Buffer.from(fields.iv, "hex"));
            plain = Buffer.concat([decipher.update(Buffer.from(fields.text, "hex")), decipher.final()]).toString("utf8");
          }
          sent.push(plain);
          return okResponse({ message: { id: sent.length } });
        }
        return errorResponse("not found");
      },
    });
    const readOutbox = () => {
      const database = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
      try {
        return database
          .query("SELECT channel, target, payload, status, error FROM external_notifications WHERE channel = 'plugin:stashcat' ORDER BY created_at")
          .all() as any[];
      } finally {
        database.close();
      }
    };
    try {
      const baseUrl = `http://127.0.0.1:${mock.port}`;
      const initial = await call("GET", "/api/plugins/stashcat/config");
      expect(initial.status, JSON.stringify(initial.data)).toBe(200);
      expect(initial.data.config).toMatchObject({
        enabled: false,
        min_level: "warn",
        base_url: "https://api.stashcat.com",
        device_id: "tecstation",
        encrypted: true,
      });
      expect(initial.data.env).toEqual({ password_set: true, encryption_password_set: true, encryption_required: true });
      expect(JSON.stringify(initial.data)).not.toContain("stashcat-test-password");
      expect(JSON.stringify(initial.data)).not.toContain(keyPassphrase);

      expect((await call("GET", "/api/plugins/stashcat/config", undefined, teacherCookie)).status).toBe(403);
      expect((await call("POST", "/api/plugins/stashcat/config", { config: {} }, teacherCookie)).status).toBe(403);
      expect((await call("POST", "/api/plugins/stashcat/test", {}, teacherCookie)).status).toBe(403);
      expect((await call("GET", "/api/plugins/stashcat/client.js", undefined, teacherCookie)).status).toBe(403);
      const ui = await call("GET", "/api/plugins/ui");
      expect(ui.data.plugins.map((entry: any) => entry.id)).toContain("stashcat");

      const payload = {
        enabled: true,
        min_level: "info",
        base_url: baseUrl,
        email: "tec@example.org",
        channel_id: "channel-abc",
        device_id: "tecstation",
        encrypted: true,
      };
      expect((await call("POST", "/api/plugins/stashcat/config", { config: [] })).status).toBe(400);
      expect((await call("POST", "/api/plugins/stashcat/config", { config: { ...payload, base_url: "http://example.org" } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/stashcat/config", { config: { ...payload, email: "kein-mail" } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/stashcat/config", { config: { ...payload, min_level: "debug" } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/stashcat/config", { config: { ...payload, channel_id: "bad channel" } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/stashcat/config", { config: { ...payload, unbekannt: true } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/stashcat/config", { config: { ...payload, email: "" } })).status).toBe(400);

      const draft = await call("POST", "/api/plugins/stashcat/config", { config: { ...payload, enabled: false } });
      expect(draft.status, JSON.stringify(draft.data)).toBe(200);
      expect(JSON.stringify(draft.data)).not.toContain("stashcat-test-password");
      const draftTest = await call("POST", "/api/plugins/stashcat/test", {});
      expect(draftTest.status, JSON.stringify(draftTest.data)).toBe(200);
      expect(draftTest.data.ok).toBe(true);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("Testbenachrichtigung von TEC Station");
      expect(requests.some((entry) => entry.path === "/security/get_private_key")).toBe(true);
      expect(requests.some((entry) => entry.path === "/channels/info")).toBe(true);
      const encryptedLogin = requests.find((entry) => entry.path === "/auth/login");
      expect(encryptedLogin?.fields).toMatchObject({ email: "tec@example.org", encrypted: "true", callable: "true", app_name: "TEC Station" });
      expect(encryptedLogin?.fields.password).toBe("stashcat-test-password");

      const disabledEvent = await call("POST", "/api/events", {
        title: "Stashcat Deaktiviert",
        starts_at: Date.now() + 3600000,
        ends_at: Date.now() + 7200000,
      });
      expect(disabledEvent.status, JSON.stringify(disabledEvent.data)).toBe(201);
      expect(readOutbox()).toHaveLength(0);

      const saved = await call("POST", "/api/plugins/stashcat/config", { config: payload });
      expect(saved.status, JSON.stringify(saved.data)).toBe(200);
      expect(saved.data.config).toMatchObject({ enabled: true, min_level: "info", base_url: baseUrl, channel_id: "channel-abc" });
      expect(JSON.stringify(saved.data.config)).not.toContain("password");

      const beforeEvent = readOutbox().length;
      const event = await call("POST", "/api/events", {
        title: "Stashcat Testevent",
        starts_at: Date.now() + 3600000,
        ends_at: Date.now() + 7200000,
      });
      expect(event.status, JSON.stringify(event.data)).toBe(201);
      const queued = readOutbox().slice(beforeEvent);
      expect(queued).toHaveLength(1);
      expect(queued[0].target).toBe("tec@example.org:channel-abc");
      expect(String(queued[0].payload)).toContain("Veranstaltung geplant: Stashcat Testevent");
      expect(String(queued[0].payload)).toContain('"level":"info"');

      const testMessagesBefore = sent.filter((message) => message.includes("Testbenachrichtigung von TEC Station")).length;
      const adminTest = await call("POST", "/api/admin/notifications/test", {});
      expect(adminTest.status, JSON.stringify(adminTest.data)).toBe(200);
      expect(adminTest.data.channels).toContain("plugin:stashcat");
      expect(adminTest.data.ok).toBe(true);
      expect(adminTest.data.failed).toBe(0);
      expect(sent.filter((message) => message.includes("Testbenachrichtigung von TEC Station")).length).toBeGreaterThan(testMessagesBefore);
      expect(sent.some((message) => message.includes("Veranstaltung geplant: Stashcat Testevent"))).toBe(true);
      const delivered = readOutbox();
      expect(delivered.length).toBeGreaterThan(0);
      expect(delivered.every((row) => row.status === "sent" && !row.error)).toBe(true);

      const crit = await call("POST", "/api/plugins/stashcat/config", { config: { ...payload, min_level: "crit" } });
      expect(crit.status, JSON.stringify(crit.data)).toBe(200);
      const beforeFiltered = readOutbox().length;
      const filteredEvent = await call("POST", "/api/events", {
        title: "Stashcat Info Filter",
        starts_at: Date.now() + 3600000,
        ends_at: Date.now() + 7200000,
      });
      expect(filteredEvent.status, JSON.stringify(filteredEvent.data)).toBe(201);
      expect(readOutbox().length).toBe(beforeFiltered);

      const plain = await call("POST", "/api/plugins/stashcat/config", { config: { ...payload, encrypted: false } });
      expect(plain.status, JSON.stringify(plain.data)).toBe(200);
      expect(plain.data.env).toEqual({ password_set: true, encryption_password_set: true, encryption_required: false });
      const keyRequestsBefore = requests.filter((entry) => entry.path === "/security/get_private_key").length;
      const channelRequestsBefore = requests.filter((entry) => entry.path === "/channels/info").length;
      sent.length = 0;
      const plainTest = await call("POST", "/api/plugins/stashcat/test", {});
      expect(plainTest.status, JSON.stringify(plainTest.data)).toBe(200);
      expect(sent[0]).toContain("Testbenachrichtigung von TEC Station");
      expect(requests.filter((entry) => entry.path === "/security/get_private_key").length).toBe(keyRequestsBefore);
      expect(requests.filter((entry) => entry.path === "/channels/info").length).toBe(channelRequestsBefore);
      const lastLogin = requests.filter((entry) => entry.path === "/auth/login").at(-1);
      expect(lastLogin?.fields.encrypted).toBe("true");
      const lastMessage = requests.filter((entry) => entry.path === "/message/send").at(-1);
      expect(lastMessage?.fields.encrypted).toBe("false");
      expect(lastMessage?.fields.iv).toBeUndefined();

      const client = await loadClientModule("stashcat", "stashcat", adminCookie);
      expect(client.nav).toMatchObject({ label: "schul.cloud (Stashcat)", section: "Benachrichtigungen" });
      const clientData = await client.page.load({});
      expect(clientData.can_manage).toBe(true);
      expect(clientData.config.channel_id).toBe("channel-abc");
      const html = client.page.render(clientData);
      expect(html).toContain("schul.cloud (Stashcat)");
      expect(html).toContain('name="channel_id"');
      expect(html).toContain('name="encrypted"');
      expect(html).toContain("TEC_STASHCAT_PASSWORD: gesetzt");
      expect(html).toContain("TEC_STASHCAT_ENCRYPTION_PASSWORD: gesetzt");
      expect(html).toContain("Die Testnachricht verwendet die gespeicherte Konfiguration");
      expect(html).not.toContain("stashcat-test-password");
      const encryptionOffHtml = client.page.render({
        ...clientData,
        config: { ...clientData.config, encrypted: false },
        env: { password_set: true, encryption_password_set: false },
      });
      expect(encryptionOffHtml).toContain("TEC_STASHCAT_ENCRYPTION_PASSWORD: nicht erforderlich");
      const encryptionOnHtml = client.page.render({
        ...clientData,
        config: { ...clientData.config, encrypted: true },
        env: { password_set: true, encryption_password_set: false },
      });
      expect(encryptionOnHtml).toContain("TEC_STASHCAT_ENCRYPTION_PASSWORD: fehlt");
      expect(client.page.mount({ querySelector: () => null }, clientData, { refresh: () => undefined })).toBeUndefined();
    } finally {
      mock.stop(true);
    }
  });

  test("email-notify sends test and notification mails through SMTP", async () => {
    const stash = await call("GET", "/api/plugins/stashcat/config");
    if (stash.status === 200) {
      expect((await call("POST", "/api/plugins/stashcat/config", { config: { ...stash.data.config, enabled: false } })).status).toBe(200);
    }

    const mailboxes: { from: string; to: string[]; raw: string; auth: string }[] = [];
    let authFailures = 0;
    const sockets = new Set<any>();
    const smtpServer = createNetServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.setEncoding("utf8");
      let buffer = "";
      let mode: "command" | "data" | "auth-user" | "auth-pass" = "command";
      let from = "";
      let to: string[] = [];
      let auth = "";
      let authUser = "";
      let dataLines: string[] = [];
      const write = (line: string) => socket.write(line + "\r\n");
      write("220 mock.local ESMTP");
      const handleLine = (line: string) => {
        if (mode === "data") {
          if (line === ".") {
            mailboxes.push({ from, to, raw: dataLines.join("\r\n"), auth });
            mode = "command";
            dataLines = [];
            write("250 2.0.0 OK");
            return;
          }
          dataLines.push(line.startsWith("..") ? line.slice(1) : line);
          return;
        }
        if (mode === "auth-user") {
          authUser = Buffer.from(line, "base64").toString("utf8");
          mode = "auth-pass";
          write("334 UGFzc3dvcmQ6");
          return;
        }
        if (mode === "auth-pass") {
          const password = Buffer.from(line, "base64").toString("utf8");
          if (authUser !== "mailuser" || password !== "email-test-password") {
            authFailures += 1;
            mode = "command";
            write("535 5.7.8 Authentication failed");
            return;
          }
          auth = authUser;
          mode = "command";
          write("235 2.7.0 Authentication successful");
          return;
        }
        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO")) {
          write("250-mock.local");
          write("250 AUTH LOGIN");
          return;
        }
        if (upper === "STARTTLS") {
          write("454 TLS not available");
          return;
        }
        if (upper === "AUTH LOGIN") {
          mode = "auth-user";
          write("334 VXNlcm5hbWU6");
          return;
        }
        if (upper.startsWith("MAIL FROM:")) {
          from = line.slice(line.indexOf(":") + 1).replace(/[<>]/g, "").trim();
          to = [];
          write("250 OK");
          return;
        }
        if (upper.startsWith("RCPT TO:")) {
          to.push(line.slice(line.indexOf(":") + 1).replace(/[<>]/g, "").trim());
          write("250 OK");
          return;
        }
        if (upper === "DATA") {
          mode = "data";
          dataLines = [];
          write("354 End data with <CR><LF>.<CR><LF>");
          return;
        }
        if (upper === "QUIT") {
          write("221 Bye");
          socket.end();
          return;
        }
        write("250 OK");
      };
      socket.on("data", (chunk: string) => {
        buffer += chunk;
        let index: number;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, "");
          buffer = buffer.slice(index + 1);
          handleLine(line);
        }
      });
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve, reject) => {
      smtpServer.once("error", reject);
      smtpServer.listen(0, "127.0.0.1", () => resolve());
    });
    const smtpPort = Number((smtpServer.address() as any).port);
    const decodeMail = (raw: string) => {
      const split = raw.indexOf("\r\n\r\n");
      const body = split >= 0 ? raw.slice(split + 4) : raw;
      return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
    };
    const readOutbox = () => {
      const database = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
      try {
        return database
          .query("SELECT channel, target, payload, status, error FROM external_notifications WHERE channel = 'plugin:email-notify' ORDER BY created_at")
          .all() as any[];
      } finally {
        database.close();
      }
    };
    const createEvent = (title: string) =>
      call("POST", "/api/events", {
        title,
        starts_at: Date.now() + 3600000,
        ends_at: Date.now() + 7200000,
      });
    try {
      const initial = await call("GET", "/api/plugins/email-notify/config");
      expect(initial.status, JSON.stringify(initial.data)).toBe(200);
      expect(initial.data.config).toMatchObject({
        enabled: false,
        min_level: "warn",
        smtp_host: "",
        smtp_port: 587,
        smtp_secure: false,
        smtp_user: "",
        smtp_from: "",
        email_to: "",
      });
      expect(initial.data.env).toEqual({ password_set: true });
      expect(JSON.stringify(initial.data)).not.toContain("email-test-password");

      expect((await call("GET", "/api/plugins/email-notify/config", undefined, teacherCookie)).status).toBe(403);
      expect((await call("POST", "/api/plugins/email-notify/config", { config: {} }, teacherCookie)).status).toBe(403);
      expect((await call("POST", "/api/plugins/email-notify/test", {}, teacherCookie)).status).toBe(403);
      expect((await call("GET", "/api/plugins/email-notify/client.js", undefined, teacherCookie)).status).toBe(403);
      const ui = await call("GET", "/api/plugins/ui");
      expect(ui.data.plugins.map((entry: any) => entry.id)).toContain("email-notify");

      const payload = {
        enabled: true,
        min_level: "info",
        smtp_host: "127.0.0.1",
        smtp_port: smtpPort,
        smtp_secure: false,
        smtp_user: "mailuser",
        smtp_from: "versand@example.org",
        email_to: "empfang@example.org; technik@example.org",
      };
      expect((await call("POST", "/api/plugins/email-notify/config", { config: [] })).status).toBe(400);
      expect((await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, smtp_host: "smtp://example.org" } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, smtp_port: 70000 } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, smtp_from: "kein-mail" } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, email_to: "kein-mail" } })).status).toBe(400);
      expect(
        (
          await call("POST", "/api/plugins/email-notify/config", {
            config: { ...payload, email_to: Array.from({ length: 11 }, (_, index) => `user${index}@example.org`).join(",") },
          })
        ).status
      ).toBe(400);
      expect((await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, min_level: "debug" } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, unbekannt: true } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, smtp_host: "" } })).status).toBe(400);
      expect((await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, email_to: "" } })).status).toBe(400);

      const draft = await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, enabled: false } });
      expect(draft.status, JSON.stringify(draft.data)).toBe(200);
      expect(draft.data.config).toMatchObject({
        enabled: false,
        smtp_host: "127.0.0.1",
        smtp_port: smtpPort,
        email_to: "empfang@example.org, technik@example.org",
      });
      expect(draft.data.env).toEqual({ password_set: true });
      expect(JSON.stringify(draft.data)).not.toContain("email-test-password");

      const draftTest = await call("POST", "/api/plugins/email-notify/test", {});
      expect(draftTest.status, JSON.stringify(draftTest.data)).toBe(200);
      expect(draftTest.data.ok).toBe(true);
      expect(mailboxes).toHaveLength(1);
      expect(mailboxes[0].from).toBe("versand@example.org");
      expect(mailboxes[0].to).toEqual(["empfang@example.org", "technik@example.org"]);
      expect(mailboxes[0].auth).toBe("mailuser");
      expect(authFailures).toBe(0);
      expect(mailboxes[0].raw).toContain("Subject:");
      expect(decodeMail(mailboxes[0].raw)).toContain("Testbenachrichtigung von TEC Station");
      expect(decodeMail(mailboxes[0].raw)).toContain("E-Mail-Versand");

      const disabledEvent = await createEvent("E-Mail Deaktiviert");
      expect(disabledEvent.status, JSON.stringify(disabledEvent.data)).toBe(201);
      expect(readOutbox()).toHaveLength(0);

      const saved = await call("POST", "/api/plugins/email-notify/config", { config: payload });
      expect(saved.status, JSON.stringify(saved.data)).toBe(200);
      expect(saved.data.config).toMatchObject({ enabled: true, min_level: "info", email_to: "empfang@example.org, technik@example.org" });

      const beforeEvent = readOutbox().length;
      const event = await createEvent("E-Mail Testevent");
      expect(event.status, JSON.stringify(event.data)).toBe(201);
      const queued = readOutbox().slice(beforeEvent);
      expect(queued).toHaveLength(1);
      expect(queued[0].target).toBe("empfang@example.org, technik@example.org");
      expect(String(queued[0].payload)).toContain("Veranstaltung geplant: E-Mail Testevent");
      expect(String(queued[0].payload)).toContain('"level":"info"');

      const testMailsBefore = mailboxes.filter((mail) => decodeMail(mail.raw).includes("Testbenachrichtigung von TEC Station")).length;
      const adminTest = await call("POST", "/api/admin/notifications/test", {});
      expect(adminTest.status, JSON.stringify(adminTest.data)).toBe(200);
      expect(adminTest.data.channels).toContain("plugin:email-notify");
      expect(adminTest.data.ok).toBe(true);
      expect(adminTest.data.failed).toBe(0);
      expect(mailboxes.filter((mail) => decodeMail(mail.raw).includes("Testbenachrichtigung von TEC Station")).length).toBeGreaterThan(testMailsBefore);
      expect(mailboxes.some((mail) => decodeMail(mail.raw).includes("Veranstaltung geplant: E-Mail Testevent"))).toBe(true);
      expect(authFailures).toBe(0);
      const delivered = readOutbox();
      expect(delivered.length).toBeGreaterThan(0);
      expect(delivered.every((row) => row.status === "sent" && !row.error)).toBe(true);

      const crit = await call("POST", "/api/plugins/email-notify/config", { config: { ...payload, min_level: "crit" } });
      expect(crit.status, JSON.stringify(crit.data)).toBe(200);
      const beforeFiltered = readOutbox().length;
      const filteredEvent = await createEvent("E-Mail Info Filter");
      expect(filteredEvent.status, JSON.stringify(filteredEvent.data)).toBe(201);
      expect(readOutbox().length).toBe(beforeFiltered);

      const fragmentAttempts: string[] = [];
      const fragmentSockets = new Set<any>();
      const fragmentServer = createNetServer((socket) => {
        fragmentSockets.add(socket);
        socket.on("close", () => fragmentSockets.delete(socket));
        socket.setEncoding("utf8");
        let buffer = "";
        socket.write("220 split.local ESMTP\r\n");
        socket.on("data", (chunk: string) => {
          buffer += chunk;
          let index: number;
          while ((index = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, index).replace(/\r$/, "");
            buffer = buffer.slice(index + 1);
            const upper = line.toUpperCase();
            if (upper.startsWith("EHLO")) {
              // Split the multiline EHLO response so STARTTLS is in an earlier TCP chunk.
              socket.write("250-split.local\r\n250-STARTTLS\r\n");
              setTimeout(() => socket.write("250 AUTH LOGIN\r\n"), 25);
            } else if (upper === "STARTTLS") {
              fragmentAttempts.push("STARTTLS");
              socket.write("454 4.7.0 TLS not available\r\n");
            } else if (upper === "AUTH LOGIN") {
              fragmentAttempts.push("AUTH_PLAINTEXT");
              socket.write("535 5.7.8 Authentication failed\r\n");
            } else if (upper === "QUIT") {
              socket.write("221 Bye\r\n");
              socket.end();
            } else {
              socket.write("250 OK\r\n");
            }
          }
        });
        socket.on("error", () => undefined);
      });
      await new Promise<void>((resolve, reject) => {
        fragmentServer.once("error", reject);
        fragmentServer.listen(0, "127.0.0.1", () => resolve());
      });
      try {
        const splitPort = Number((fragmentServer.address() as any).port);
        const splitSave = await call("POST", "/api/plugins/email-notify/config", {
          config: { ...payload, enabled: false, smtp_port: splitPort },
        });
        expect(splitSave.status, JSON.stringify(splitSave.data)).toBe(200);
        const failedTest = await call("POST", "/api/plugins/email-notify/test", {});
        expect(failedTest.status, JSON.stringify(failedTest.data)).toBe(502);
        expect(fragmentAttempts).toContain("STARTTLS");
        expect(fragmentAttempts).not.toContain("AUTH_PLAINTEXT");
        expect(authFailures).toBe(0);
      } finally {
        for (const socket of fragmentSockets) socket.destroy();
        await new Promise<void>((resolve) => fragmentServer.close(() => resolve()));
      }

      const restored = await call("POST", "/api/plugins/email-notify/config", { config: payload });
      expect(restored.status, JSON.stringify(restored.data)).toBe(200);
      const systemCheck = await call("GET", "/api/system-check");
      expect(systemCheck.status).toBe(200);
      const channelCheck = systemCheck.data.checks.find((entry: any) => entry.id === "plugin-notification-channels");
      expect(channelCheck?.status).toBe("ok");
      expect(channelCheck?.detail).toContain("Aktiv: E-Mail");

      const client = await loadClientModule("email-notify", "email-notify", adminCookie);
      expect(client.nav).toMatchObject({ label: "E-Mail", section: "Benachrichtigungen" });
      const clientData = await client.page.load({});
      expect(clientData.can_manage).toBe(true);
      expect(clientData.config.smtp_host).toBe("127.0.0.1");
      const html = client.page.render(clientData);
      expect(html).toContain("E-Mail-Benachrichtigungen");
      expect(html).toContain('name="smtp_host"');
      expect(html).toContain('name="email_to"');
      expect(html).toContain("TEC_SMTP_PASSWORD: gesetzt");
      expect(html).toContain("Die Testnachricht verwendet die gespeicherte Konfiguration");
      expect(html).not.toContain("email-test-password");
      const noAuthHtml = client.page.render({
        ...clientData,
        config: { ...clientData.config, smtp_user: "" },
        env: { password_set: false },
      });
      expect(noAuthHtml).toContain("TEC_SMTP_PASSWORD: nicht erforderlich");
      const missingPasswordHtml = client.page.render({
        ...clientData,
        config: { ...clientData.config, smtp_user: "mailuser" },
        env: { password_set: false },
      });
      expect(missingPasswordHtml).toContain("TEC_SMTP_PASSWORD: fehlt");

      const makeNode = (value = "", checked = false) => {
        const listeners = new Map<string, Function[]>();
        return {
          value,
          checked,
          disabled: false,
          textContent: "",
          addEventListener(type: string, handler: Function) {
            const list = listeners.get(type) || [];
            list.push(handler);
            listeners.set(type, list);
          },
          async emit(type: string, event: any = {}) {
            for (const handler of [...(listeners.get(type) || [])]) await handler(event);
          },
        };
      };
      const nodes: Record<string, any> = {
        "[data-email-form]": makeNode(),
        "[data-email-status]": makeNode(),
        "[data-save]": makeNode(),
        "[data-test]": makeNode(),
      };
      const fieldValues: Record<string, string> = {
        min_level: "info",
        smtp_host: "127.0.0.1",
        smtp_port: String(smtpPort),
        smtp_user: "mailuser",
        smtp_from: "versand@example.org",
        email_to: "empfang@example.org; technik@example.org",
      };
      for (const [name, value] of Object.entries(fieldValues)) {
        const node = makeNode(value);
        nodes[`[name="${name}"]`] = node;
      }
      nodes['[name="enabled"]'] = makeNode("", true);
      nodes['[name="smtp_secure"]'] = makeNode("", false);
      const fakeRoot = {
        querySelector: (selector: string) => nodes[selector] ?? null,
        querySelectorAll: (selector: string) =>
          selector === "[data-save]" ? [nodes["[data-save]"]] : selector === "[data-test]" ? [nodes["[data-test]"]] : [],
      };
      let refreshes = 0;
      expect(client.page.mount(fakeRoot, clientData, { refresh: async () => { refreshes += 1; } })).toBeUndefined();
      let prevented = false;
      await nodes["[data-email-form]"].emit("submit", { preventDefault: () => { prevented = true; } });
      expect(prevented).toBe(true);
      const mailsBeforeClick = mailboxes.length;
      await nodes["[data-test]"].emit("click");
      expect(mailboxes.length).toBeGreaterThan(mailsBeforeClick);
      expect(nodes["[data-email-status]"].textContent).toContain("Testnachricht");
      expect(nodes["[data-test]"].disabled).toBe(false);
      await nodes["[data-save]"].emit("click");
      expect(nodes["[data-email-status]"].textContent).toBe("Gespeichert.");
      expect(refreshes).toBe(1);
      expect(nodes["[data-save]"].disabled).toBe(false);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => smtpServer.close(() => resolve()));
    }
  });

  test("email-notify requires SMTP password only when a user is set", async () => {
    const routes = new Map<string, Function>();
    const store = new Map<string, any>();
    let channel: any = null;
    const apiStub = {
      registerNotificationChannel(entry: any) {
        channel = entry;
      },
      get(path: string, handler: Function) {
        routes.set(`GET ${path}`, handler);
      },
      post(path: string, handler: Function) {
        routes.set(`POST ${path}`, handler);
      },
      store: {
        get: (key: string, fallback?: any) => (store.has(key) ? store.get(key) : fallback),
        set: (key: string, value: any) => store.set(key, value),
        delete: (key: string) => store.delete(key),
        getFrom: () => undefined,
      },
      can: () => true,
      changed: () => undefined,
      log: () => undefined,
    };
    const pluginModule: any = await import(pathToFileURL(join(root, "tools", "plugin-src", "email-notify", "server.js")).href);
    pluginModule.default(apiStub);
    const invoke = async (method: string, path: string, body?: any) => {
      const handler = routes.get(`${method} ${path}`);
      expect(typeof handler).toBe("function");
      let status = 200;
      const data = await (handler as any)({
        user: { username: "admin" },
        body: async () => body,
        json: (payload: any, code = 200) => {
          status = code;
          return payload;
        },
      });
      return { status, data };
    };
    const savedPassword = process.env.TEC_SMTP_PASSWORD;
    const savedFallback = process.env.TEC_SMTP_PASS;
    delete process.env.TEC_SMTP_PASSWORD;
    delete process.env.TEC_SMTP_PASS;
    try {
      const base = {
        enabled: true,
        min_level: "info",
        smtp_host: "127.0.0.1",
        smtp_port: 587,
        smtp_secure: false,
        smtp_user: "mailuser",
        smtp_from: "versand@example.org",
        email_to: "empfang@example.org",
      };
      const rejected = await invoke("POST", "/config", { config: base });
      expect(rejected.status).toBe(400);
      expect(String(rejected.data.error)).toContain("TEC_SMTP_PASSWORD");
      const draft = await invoke("POST", "/config", { config: { ...base, enabled: false } });
      expect(draft.status, JSON.stringify(draft.data)).toBe(200);
      expect(draft.data.env).toEqual({ password_set: false });
      expect(channel.isEnabled()).toBe(false);
      expect(channel.warning?.()).toBeNull();
      store.set("config", { ...draft.data.config, enabled: true, smtp_user: "mailuser" });
      expect(channel.isEnabled()).toBe(false);
      expect(channel.warning?.()).toContain("TEC_SMTP_PASSWORD");
      const testDenied = await invoke("POST", "/test", {});
      expect(testDenied.status).toBe(400);
      expect(String(testDenied.data.error)).toContain("TEC_SMTP_PASSWORD");
      const noAuth = await invoke("POST", "/config", { config: { ...base, smtp_user: "" } });
      expect(noAuth.status, JSON.stringify(noAuth.data)).toBe(200);
      expect(channel.isEnabled()).toBe(true);
      expect(channel.warning?.()).toBeNull();
      expect(noAuth.data.env).toEqual({ password_set: false });
      process.env.TEC_SMTP_PASS = "fallback-secret";
      const fallback = await invoke("GET", "/config");
      expect(fallback.status).toBe(200);
      expect(fallback.data.env).toEqual({ password_set: true });
      expect(JSON.stringify(fallback.data)).not.toContain("fallback-secret");
    } finally {
      if (savedPassword === undefined) delete process.env.TEC_SMTP_PASSWORD;
      else process.env.TEC_SMTP_PASSWORD = savedPassword;
      if (savedFallback === undefined) delete process.env.TEC_SMTP_PASS;
      else process.env.TEC_SMTP_PASS = savedFallback;
    }
  });
});
