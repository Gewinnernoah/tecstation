import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { parsePluginZip, readPluginPackage, validatePluginManifest } from "../src/server/plugin-format";

/* ------------------------------------------------------------------ zip test helper */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

type ZipInput = { name: string; data: string | Buffer; mode?: number; method?: 0 | 8 };

function makeZip(entries: ZipInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const method = entry.method ?? 8;
    const compressed = method === 0 ? raw : deflateRawSync(raw);
    const checksum = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    localParts.push(local, name, compressed);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const central = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, central, eocd]);
}

function manifestEntries(
  id: string,
  version: string,
  options: { permission?: string; server?: string; client?: string; extra?: ZipInput[] } = {},
): ZipInput[] {
  const manifest: Record<string, unknown> = {
    id,
    name: `Test-Erweiterung ${id}`,
    version,
    description: "Automatischer Integrationstest",
    author: "TEC Test",
    permission: options.permission ?? "inventory.view",
  };
  if (options.server) manifest.server = options.server;
  if (options.client) manifest.client = options.client;
  return [...(options.extra || []), { name: "plugin.json", data: JSON.stringify(manifest, null, 2) }];
}

const demoServer = (version: string) => `export default function activate(api) {
  api.get("/ping", (ctx) => ctx.json({
    ok: true,
    id: "demo-helper",
    version: "${version}",
    user: ctx.user.username,
    count: api.store.get("count", 0),
  }));
  api.post("/bump", async (ctx) => {
    const body = await ctx.body();
    const next = Number(api.store.get("count", 0)) + Number(body.by || 1);
    api.store.set("count", next);
    return ctx.json({ ok: true, count: next });
  });
}
`;

const demoClient = `export default function register(host) {
  host.registerNav({ label: "Demo-Helfer", icon: "star" });
  host.registerPage({
    title: "Demo-Helfer",
    async load() { return host.api.get("/ping"); },
    render(data) { return \`<div class="page" data-demo-plugin="1"><h1>\${host.esc(data.user)}</h1></div>\`; },
  });
}
`;

const adminOnlyServer = `export default function activate(api) {
  api.get("/hello", (ctx) => ctx.json({ ok: true, version: "2.0.0", user: ctx.user.username }));
}
`;

const adminOnlyClient = `export default function register(host) {
  host.registerPage({ title: "Admin-Werkzeug", render() { return "<div>Admin</div>"; } });
  host.registerNav({ label: "Admin-Werkzeug", icon: "shield" });
}
`;

/* ------------------------------------------------------------------ pure format tests */

describe("plugin package format", () => {
  test("validates manifests and accepts a single wrapper folder", () => {
    const base = {
      id: "demo-helper",
      name: "Demo",
      version: "1.0.0",
      description: "Test",
      author: "Test",
      server: "server.js",
    };
    const parsed = validatePluginManifest(base);
    expect(parsed.permission).toBe("settings.manage");
    expect(parsed.server).toBe("server.js");
    expect(() => validatePluginManifest({ ...base, id: "Bad_ID" })).toThrow("id");
    expect(() => validatePluginManifest({ ...base, version: "1.0" })).toThrow("version");
    expect(() => validatePluginManifest({ ...base, permission: "root.everything" })).toThrow("Berechtigung");
    expect(() => validatePluginManifest({ ...base, unknown: true })).toThrow("Unbekanntes Feld");
    expect(() => validatePluginManifest({ ...base, server: "../evil.js" })).toThrow();

    const wrapped = makeZip([
      { name: "my-plugin/plugin.json", data: JSON.stringify({ ...base, server: "server.js" }) },
      { name: "my-plugin/server.js", data: demoServer("1.0.0") },
    ]);
    const pkg = readPluginPackage(wrapped);
    expect(pkg.manifest.id).toBe("demo-helper");
    expect(pkg.files.map((file) => file.path).sort()).toEqual(["plugin.json", "server.js"]);

    const stored = makeZip([
      ...manifestEntries("stored-helper", "1.0.0"),
      { name: "readme.md", data: "# Gespeichert", method: 0 },
    ]);
    expect(parsePluginZip(stored).map((file) => file.path)).toContain("readme.md");
  });

  test("rejects traversal, symlinks, disallowed types, oversized and corrupt packages", () => {
    const manifest = manifestEntries("safe-plugin", "1.0.0");
    expect(() => parsePluginZip(makeZip([...manifest, { name: "../evil.js", data: "x" }]))).toThrow(/Pfadsegment|ZIP/);
    expect(() => parsePluginZip(makeZip([...manifest, { name: "/evil.js", data: "x" }]))).toThrow(/relativ|ZIP/);
    expect(() => parsePluginZip(makeZip([...manifest, { name: "link.js", data: "x", mode: 0o120777 }]))).toThrow(/Link/i);
    expect(() => parsePluginZip(makeZip([...manifest, { name: "payload.html", data: "<script>" }]))).toThrow(/Dateityp/);
    expect(() => parsePluginZip(makeZip([...manifest, { name: "large.txt", data: "0123456789" }]), { maxFileBytes: 5 })).toThrow();
    expect(() => parsePluginZip(makeZip([...manifest, { name: "data.bin", data: "x" }]))).toThrow(/Dateityp/);
    expect(() => parsePluginZip(Buffer.from("kein zip"))).toThrow(/ZIP/);
    expect(() =>
      readPluginPackage(
        makeZip([{ name: "plugin.json", data: JSON.stringify({ id: "missing-plugin", name: "X", version: "1.0.0", server: "missing.js" }) }]),
      ),
    ).toThrow(/fehlt im Archiv/);
    const valid = makeZip([...manifest, { name: "server.js", data: "export default function activate() {}" }]);
    const corrupted = Buffer.from(valid);
    corrupted[30 + Buffer.byteLength("plugin.json") + 2] ^= 0xff;
    expect(() => parsePluginZip(corrupted)).toThrow(/ZIP/);
  });
});

/* ------------------------------------------------------------------ HTTP integration */

const root = join(import.meta.dir, "..");
const baseTemp = mkdtempSync(join(tmpdir(), "tec-plugins-"));
const dataDir = join(baseTemp, "data");
const pluginsDir = join(dataDir, "plugins");
const port = 24000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let teacherCookie = "";
const adminPassword = "PluginAdmin2026!";
const teacherPassword = "PluginTeacher2026!";

async function call(method: string, path: string, body?: any, cookie = adminCookie) {
  const headers: Record<string, string> = { origin: base };
  if (cookie) headers.cookie = cookie;
  let payload: any;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(base + path, { method, headers, body: payload });
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json() : await response.text();
  return { status: response.status, data, headers: response.headers };
}

async function uploadZip(name: string, bytes: Buffer, cookie = adminCookie) {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type: "application/zip" }));
  return call("POST", "/api/plugins/upload", form, cookie);
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs = 9000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if (await check()) return true;
    } catch {
      /* keep waiting */
    }
    await Bun.sleep(150);
  }
  return false;
}

beforeAll(async () => {
  server = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "test",
      TEC_DATA_DIR: dataDir,
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "plugins-test-passphrase-2026",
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
      /* starting */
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
      username: "plugin.admin",
      display_name: "Plugin Admin",
      password: adminPassword,
      school_name: "Plugin Tests",
      timezone: "Europe/Berlin",
      load_demo: false,
    },
    "",
  );
  expect(setup.status).toBe(200);
  adminCookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(adminCookie).toContain("tec_session=");

  const created = await call("POST", "/api/admin/users", {
    username: "plugin.teacher",
    display_name: "Plugin Teacher",
    password: teacherPassword,
    role: "teacher",
  });
  expect(created.status).toBe(201);
  const login = await call("POST", "/api/auth/login", { username: "plugin.teacher", password: teacherPassword }, "");
  expect(login.status).toBe(200);
  teacherCookie = login.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(teacherCookie).toContain("tec_session=");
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

describe("plugin folder, uploads and automatic activation", () => {
  test("protects the plugin management API and reports rejected packages", async () => {
    expect((await call("GET", "/api/plugins", undefined, "")).status).toBe(401);
    expect((await call("GET", "/api/plugins", undefined, teacherCookie)).status).toBe(403);
    expect((await call("POST", "/api/plugins/upload", new FormData(), teacherCookie)).status).toBe(403);

    const before = await call("GET", "/api/plugins");
    expect(before.status).toBe(200);
    expect(before.data.folder).toContain("plugins");
    expect(before.data.active).toEqual([]);

    const evil = makeZip([
      ...manifestEntries("evil-plugin", "1.0.0", { server: "server.js" }),
      { name: "server.js", data: "export default function activate() {}" },
      { name: "../escaped.js", data: "console.log('escape');" },
    ]);
    const rejected = await uploadZip("evil.zip", evil);
    expect(rejected.status).toBe(400);
    expect(String(rejected.data.error)).toContain("ZIP");
    expect(existsSync(join(dataDir, "escaped.js"))).toBe(false);
    expect(existsSync(join(dataDir, "plugins", "escaped.js"))).toBe(false);

    const after = await call("GET", "/api/plugins");
    expect(after.data.active).toEqual([]);
    expect(after.data.failed_packages.length).toBeGreaterThanOrEqual(1);
    expect(after.data.failed_packages[0].error).toContain("ZIP");
  });

  test("an uploaded release is active immediately with API, client, asset, storage and permission checks", async () => {
    const clientJs = demoClient;
    const zip = makeZip([
      ...manifestEntries("demo-helper", "1.0.0", { server: "server.js", client: "client.js" }),
      { name: "server.js", data: demoServer("1.0.0") },
      { name: "client.js", data: clientJs },
      { name: "info.txt", data: "Hallo Erweiterung" },
      { name: "package-logo.txt", data: "Asset" },
      { name: "nested/more/info.txt", data: "Verschachteltes Asset" },
    ]);
    const uploaded = await uploadZip("demo-helper.zip", zip);
    expect(uploaded.status, JSON.stringify(uploaded.data)).toBe(200);
    expect(uploaded.data).toMatchObject({ ok: true, action: "installed", plugin: { id: "demo-helper", version: "1.0.0" } });
    const plugin = uploaded.data.active.find((entry: any) => entry.id === "demo-helper");
    expect(plugin).toMatchObject({ version: "1.0.0", server_loaded: true, has_client: true, permission: "inventory.view" });
    expect(existsSync(join(pluginsDir, "installed", "demo-helper", "plugin.json"))).toBe(true);

    const ping = await call("GET", "/api/plugins/demo-helper/ping");
    expect(ping.status).toBe(200);
    expect(ping.data).toMatchObject({ ok: true, id: "demo-helper", version: "1.0.0", user: "plugin.admin", count: 0 });

    const bump = await call("POST", "/api/plugins/demo-helper/bump", { by: 2 });
    expect(bump.status).toBe(200);
    expect(bump.data.count).toBe(2);
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data.count).toBe(2);

    const ui = await call("GET", "/api/plugins/ui");
    expect(ui.status).toBe(200);
    expect(ui.data.plugins.map((entry: any) => entry.id)).toContain("demo-helper");
    const clientUrl = ui.data.plugins.find((entry: any) => entry.id === "demo-helper").client_url;
    expect(String(clientUrl)).toContain("/api/plugins/demo-helper/client.js?v=");
    const client = await call("GET", String(clientUrl));
    expect(client.status).toBe(200);
    expect(String(client.headers.get("content-type"))).toContain("javascript");
    expect(String(client.data)).toContain("registerNav");
    const etag = client.headers.get("etag");
    expect(etag).toBeTruthy();
    const notModified = await fetch(base + String(clientUrl), { headers: { cookie: adminCookie, "if-none-match": etag! } });
    expect(notModified.status).toBe(304);
    const jsAsset = await call("GET", "/api/plugins/demo-helper/assets/info.txt");
    expect(jsAsset.status).toBe(200);
    expect(jsAsset.data).toBe("Hallo Erweiterung");
    const nestedAsset = await call("GET", "/api/plugins/demo-helper/assets/nested/more/info.txt");
    expect(nestedAsset.status).toBe(200);
    expect(nestedAsset.data).toBe("Verschachteltes Asset");
    const forbiddenAsset = await call("GET", "/api/plugins/demo-helper/assets/client.js");
    expect(forbiddenAsset.status).toBe(404);

    // Teachers have inventory.view: the plugin is listed and its routes work for them.
    const teacherUi = await call("GET", "/api/plugins/ui", undefined, teacherCookie);
    expect(teacherUi.status).toBe(200);
    expect(teacherUi.data.plugins.map((entry: any) => entry.id)).toContain("demo-helper");
    const teacherPing = await call("GET", "/api/plugins/demo-helper/ping", undefined, teacherCookie);
    expect(teacherPing.status).toBe(200);
    expect(teacherPing.data.user).toBe("plugin.teacher");
    const teacherClient = await call("GET", String(clientUrl), undefined, teacherCookie);
    expect(teacherClient.status).toBe(200);
    expect((await call("GET", "/api/plugins/demo-helper/ping", undefined, "")).status).toBe(401);
  });

  test("enforces manifest permissions, updates plugins in place and removes them cleanly", async () => {
    const adminOnlyZip = makeZip([
      ...manifestEntries("admin-tool", "2.0.0", { server: "server.js", client: "client.js", permission: "settings.manage" }),
      { name: "server.js", data: adminOnlyServer },
      { name: "client.js", data: adminOnlyClient },
    ]);
    const uploaded = await uploadZip("admin-tool.zip", adminOnlyZip);
    expect(uploaded.status, JSON.stringify(uploaded.data)).toBe(200);
    const adminTool = uploaded.data.active.find((entry: any) => entry.id === "admin-tool");
    expect(adminTool.permission).toBe("settings.manage");

    expect((await call("GET", "/api/plugins/admin-tool/hello")).status).toBe(200);
    expect((await call("GET", "/api/plugins/admin-tool/hello", undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", "/api/plugins/admin-tool/client.js", undefined, teacherCookie)).status).toBe(403);
    const teacherUi = await call("GET", "/api/plugins/ui", undefined, teacherCookie);
    expect(teacherUi.data.plugins.map((entry: any) => entry.id)).not.toContain("admin-tool");
    expect((await call("GET", "/api/plugins/ui")).data.plugins.map((entry: any) => entry.id)).toContain("admin-tool");

    // A broken update is rejected, keeps the old version active and restores its routes.
    const brokenUpdate = makeZip([
      ...manifestEntries("demo-helper", "9.9.9", { server: "server.js", client: "client.js" }),
      { name: "server.js", data: 'export default function activate() { throw new Error("boom"); }\n' },
      { name: "client.js", data: demoClient },
    ]);
    const failingUpdate = await uploadZip("demo-helper-broken.zip", brokenUpdate);
    expect(failingUpdate.status).toBe(400);
    expect(String(failingUpdate.data.error)).toContain("konnte nicht geladen werden");
    const afterFailedUpdate = await call("GET", "/api/plugins/demo-helper/ping");
    expect(afterFailedUpdate.status).toBe(200);
    expect(afterFailedUpdate.data.version).toBe("1.0.0");
    expect(afterFailedUpdate.data.count).toBe(2);
    expect((await call("GET", "/api/plugins")).data.active.find((entry: any) => entry.id === "demo-helper").version).toBe("1.0.0");

    // A newer ZIP for the same id replaces code and routes but keeps stored data.
    const updatedZip = makeZip([
      ...manifestEntries("demo-helper", "1.1.0", { server: "server.js", client: "client.js" }),
      { name: "server.js", data: demoServer("1.1.0") },
      { name: "client.js", data: demoClient },
    ]);
    const updated = await uploadZip("demo-helper-1.1.0.zip", updatedZip);
    expect(updated.status, JSON.stringify(updated.data)).toBe(200);
    expect(updated.data.action).toBe("updated");
    expect(updated.data.active.find((entry: any) => entry.id === "demo-helper").version).toBe("1.1.0");
    const afterUpdate = await call("GET", "/api/plugins/demo-helper/ping");
    expect(afterUpdate.data.version).toBe("1.1.0");
    expect(afterUpdate.data.count).toBe(2);
    const routes = updated.data.active.find((entry: any) => entry.id === "demo-helper").routes;
    expect(routes.filter((entry: string) => entry === "GET /api/plugins/demo-helper/ping")).toHaveLength(1);
    const clientUrlAfter = updated.data.active.find((entry: any) => entry.id === "demo-helper").client_url;
    expect(String(clientUrlAfter)).toContain("?v=");

    const removed = await call("DELETE", "/api/plugins/demo-helper");
    expect(removed.status, JSON.stringify(removed.data)).toBe(200);
    expect(removed.data.active.map((entry: any) => entry.id)).not.toContain("demo-helper");
    expect(existsSync(join(pluginsDir, "installed", "demo-helper"))).toBe(false);
    expect((await call("GET", "/api/plugins/demo-helper/ping")).status).toBe(404);
    expect((await call("GET", String(clientUrlAfter))).status).toBe(404);

    // Removed plugin data is gone: re-uploading starts with a fresh store.
    const reinstalled = await uploadZip("demo-helper-again.zip", updatedZip);
    expect(reinstalled.status).toBe(200);
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data.count).toBe(0);
    expect((await call("DELETE", "/api/plugins/admin-tool")).status).toBe(200);
  });

  test("a ZIP dropped into the plugin folder is applied automatically without restart", async () => {
    const droppedZip = makeZip([
      ...manifestEntries("drop-helper", "1.0.0", { server: "server.js", permission: "authenticated" }),
      {
        name: "server.js",
        data: 'export default function activate(api) { api.get("/hello", (ctx) => ctx.json({ ok: true, user: ctx.user.username })); }\n',
      },
    ]);
    const dropPath = join(pluginsDir, "drop-helper.zip");
    const droppedAt = Date.now();
    writeFileSync(dropPath, droppedZip);

    const applied = await waitFor(async () => {
      const status = await call("GET", "/api/plugins");
      const found = status.data.active.some((entry: any) => entry.id === "drop-helper");
      return found && !existsSync(dropPath);
    }, 9000);
    const status = await call("GET", "/api/plugins");
    expect(applied, JSON.stringify(status.data)).toBe(true);
    expect(existsSync(dropPath)).toBe(false);
    const record = status.data.active.find((entry: any) => entry.id === "drop-helper");
    expect(record).toMatchObject({ version: "1.0.0", permission: "authenticated", server_loaded: true });
    expect(Date.now() - droppedAt).toBeLessThan(9000);
    expect((await call("GET", "/api/plugins/drop-helper/hello")).data).toMatchObject({ ok: true, user: "plugin.admin" });
    expect((await call("GET", "/api/plugins/drop-helper/hello", undefined, teacherCookie)).status).toBe(200);
  });

  test("a partially copied ZIP in the plugin folder waits until it is complete", async () => {
    const slowZip = makeZip([
      ...manifestEntries("slow-helper", "1.0.0", { server: "server.js" }),
      { name: "server.js", data: 'export default function activate(api) { api.get("/ok", (ctx) => ctx.json({ slow: true })); }\n' },
    ]);
    const slowPath = join(pluginsDir, "slow-helper.zip");
    writeFileSync(slowPath, slowZip.subarray(0, Math.floor(slowZip.length / 2)));
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const pending = await call("GET", "/api/plugins");
    expect(pending.status).toBe(200);
    expect(existsSync(slowPath)).toBe(true);
    expect(pending.data.active.map((entry: any) => entry.id)).not.toContain("slow-helper");
    expect(pending.data.failed_packages.some((entry: any) => String(entry.file).includes("slow-helper"))).toBe(false);

    writeFileSync(slowPath, slowZip);
    const rescan = await call("POST", "/api/plugins/rescan", {});
    expect(rescan.status).toBe(200);
    expect(rescan.data.installed.map((entry: any) => entry.id)).toContain("slow-helper");
    expect(existsSync(slowPath)).toBe(false);
    expect((await call("GET", "/api/plugins/slow-helper/ok")).data).toMatchObject({ slow: true });
    expect((await call("DELETE", "/api/plugins/slow-helper")).status).toBe(200);
  });

  test("a rejected ZIP is quarantined, reported and cleared without a retry loop", async () => {
    const beforeCount = (await call("GET", "/api/plugins")).data.failed_packages.length;
    const brokenPath = join(pluginsDir, "broken.zip");
    writeFileSync(brokenPath, Buffer.from("definitely not a zip"));
    const rejected = await call("POST", "/api/plugins/rescan", {});
    expect(rejected.status).toBe(200);
    expect(rejected.data.failed).toHaveLength(1);
    expect(existsSync(brokenPath)).toBe(false);
    expect(rejected.data.failed_packages).toHaveLength(beforeCount + 1);
    expect(rejected.data.failed_packages.some((entry: any) => String(entry.file).includes("broken") && entry.error.includes("ZIP"))).toBe(true);

    const again = await call("POST", "/api/plugins/rescan", {});
    expect(again.status).toBe(200);
    expect(again.data.failed).toEqual([]);
    expect(again.data.failed_packages).toHaveLength(beforeCount + 1);

    const checkWithErrors = await call("GET", "/api/system-check");
    expect(checkWithErrors.data.checks.find((entry: any) => entry.id === "plugins").status).toBe("warn");

    const cleared = await call("DELETE", "/api/plugins/failed");
    expect(cleared.status).toBe(200);
    expect(cleared.data.failed_packages).toEqual([]);

    const rescan = await call("POST", "/api/plugins/rescan", {});
    expect(rescan.status).toBe(200);
    expect(rescan.data).toMatchObject({ ok: true, installed: [], failed: [] });

    const check = await call("GET", "/api/system-check");
    expect(check.status).toBe(200);
    const pluginCheck = check.data.checks.find((entry: any) => entry.id === "plugins");
    expect(pluginCheck).toBeTruthy();
    expect(pluginCheck.status).toBe("ok");
    expect(pluginCheck.detail).toContain("drop-helper");

    const diagnostics = await call("GET", "/api/admin/diagnostics");
    expect(diagnostics.data.paths.plugins).toBe(pluginsDir);

    const removed = await call("DELETE", "/api/plugins/drop-helper");
    expect(removed.status).toBe(200);
    expect((await call("GET", "/api/plugins/drop-helper/hello")).status).toBe(404);
  });

  test("installed extensions and ZIPs dropped while stopped load on the next server start", async () => {
    server?.kill();
    await server?.exited;
    server = null;
    await call("GET", "/healthz").catch(() => undefined);
    // demo-helper 1.1.0 is installed on disk at this point. Add a new package
    // while the server is stopped to cover startup scanning as well.
    writeFileSync(
      join(pluginsDir, "boot-helper.zip"),
      makeZip([
        ...manifestEntries("boot-helper", "1.0.0", { server: "server.js" }),
        { name: "server.js", data: 'export default function activate(api) { api.get("/ready", (ctx) => ctx.json({ ok: true, boot: true })); }\n' },
      ]),
    );
    server = Bun.spawn({
      cmd: [process.execPath, "run", "src/server/index.ts"],
      cwd: root,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        NODE_ENV: "test",
        TEC_DATA_DIR: dataDir,
        TEC_VAULT_KEY: "",
        TEC_BACKUP_PASSPHRASE: "plugins-test-passphrase-2026",
        TEC_PLUGIN_SCAN_SECONDS: "1",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const ready = await waitFor(async () => {
      if (server?.exitCode !== null) return false;
      return (await fetch(`${base}/healthz`)).ok;
    }, 15000);
    expect(ready).toBe(true);
    const status = await call("GET", "/api/plugins");
    expect(status.status).toBe(200);
    const ids = status.data.active.map((entry: any) => entry.id);
    expect(ids).toContain("demo-helper");
    expect(ids).toContain("boot-helper");
    expect(existsSync(join(pluginsDir, "boot-helper.zip"))).toBe(false);
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data.version).toBe("1.1.0");
    expect((await call("GET", "/api/plugins/boot-helper/ready")).data).toMatchObject({ ok: true, boot: true });
  });
});
