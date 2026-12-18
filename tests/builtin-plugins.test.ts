import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
const port = 26000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let teacherCookie = "";
let noInventoryCookie = "";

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
    navigate: () => undefined,
    assetUrl: (path: string) => `${prefix}/assets/${path}`,
    registerPage: (view: any) => pages.push(view),
    registerNav: (item: any) => navs.push(item),
  };
  module.default(host);
  expect(pages).toHaveLength(1);
  return { page: pages[0], nav: navs[0], host };
}

function unwrap(result: ApiResult) {
  if (result.status >= 400) throw new Error(String(result.data?.error || "Fehler"));
  return result.data;
}

beforeAll(async () => {
  mkdirSync(dataDir, { recursive: true });
  const built = buildPlugins(join(root, "tools", "plugin-src"), pluginsDir);
  expect(built.map((entry) => entry.id).sort()).toEqual(["checklists", "maintenance-board", "shift-handover"]);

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
    const stderr = server?.stderr ? await new Response(server.stderr).text().catch(() => "") : "";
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

  await createUser("plugin2.teacher");
  teacherCookie = await login("plugin2.teacher", "PluginUser2026!");
  await createUser("plugin2.noinventory", { denied_permissions: ["inventory.view"] });
  noInventoryCookie = await login("plugin2.noinventory", "PluginUser2026!");
});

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
});

describe("bundled TEC Station plugins", () => {
  test("all three packages install from the plugin folder without errors", async () => {
    const status = await call("GET", "/api/plugins");
    expect(status.status).toBe(200);
    expect(status.data.failed_packages).toEqual([]);
    expect(status.data.load_errors).toEqual([]);
    const active = status.data.active as any[];
    expect(active.map((entry) => entry.id).sort()).toEqual(["checklists", "maintenance-board", "shift-handover"]);
    const handover = active.find((entry) => entry.id === "shift-handover");
    expect(handover).toMatchObject({ version: "1.0.0", permission: "authenticated", server_loaded: true, has_client: true });
    const checklists = active.find((entry) => entry.id === "checklists");
    expect(checklists).toMatchObject({ version: "1.0.0", permission: "authenticated", server_loaded: true, has_client: true });
    const maintenance = active.find((entry) => entry.id === "maintenance-board");
    expect(maintenance).toMatchObject({ version: "1.0.0", permission: "inventory.view", server_loaded: false, has_client: true });
    expect(readdirSync(pluginsDir).filter((name) => name.endsWith(".zip"))).toEqual([]);
  });

  test("UI listing, client delivery and permission boundaries work", async () => {
    const teacherUi = await call("GET", "/api/plugins/ui", undefined, teacherCookie);
    expect(teacherUi.status).toBe(200);
    expect(teacherUi.data.plugins.map((entry: any) => entry.id).sort()).toEqual([
      "checklists",
      "maintenance-board",
      "shift-handover",
    ]);

    const restrictedUi = await call("GET", "/api/plugins/ui", undefined, noInventoryCookie);
    expect(restrictedUi.status).toBe(200);
    expect(restrictedUi.data.plugins.map((entry: any) => entry.id).sort()).toEqual(["checklists", "shift-handover"]);
    expect((await call("GET", "/api/plugins/maintenance-board/client.js", undefined, noInventoryCookie)).status).toBe(403);

    for (const id of ["shift-handover", "checklists", "maintenance-board"]) {
      const client = await call("GET", `/api/plugins/${id}/client.js`, undefined, teacherCookie);
      expect(client.status).toBe(200);
      expect(String(client.headers.get("content-type"))).toContain("javascript");
      expect(String(client.data)).toContain("registerPage");
    }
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
    expect(root.listenerCount?.("change") || 0).toBe(0);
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
});
