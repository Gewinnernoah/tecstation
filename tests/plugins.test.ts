import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { parsePluginZip, readPluginPackage, validatePluginManifest } from "../src/server/plugin-format";
import { isPluginPermission, pluginPermissionFor, pluginPermissionLabel } from "../src/shared/plugin-permissions.js";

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
  options: { permission?: string; server?: string; client?: string; repository?: string; extra?: ZipInput[] } = {},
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
  if (options.repository) manifest.repository = options.repository;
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

/* ------------------------------------------------------------------ mock GitHub Releases */

type MockAsset = { name: string; bytes: Buffer; digest?: string | null };
type MockRelease = { tag: string; assets: MockAsset[] };
const githubReleases = new Map<string, MockRelease[]>();
const downloadHits = new Map<string, number>();
let githubServer: ReturnType<typeof Bun.serve> | null = null;
let githubBase = "";

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Publish a release to the local mock GitHub API; the newest call becomes releases/latest. */
function publishRelease(
  repo: string,
  tag: string,
  zipName: string,
  bytes: Buffer,
  extraAssets: { name: string; bytes: Buffer; digest?: string | null }[] = [],
  options: { digest?: string | null } = {},
) {
  const list = (githubReleases.get(repo) || []).filter((entry) => entry.tag !== tag);
  list.unshift({ tag, assets: [{ name: zipName, bytes, digest: options.digest }, ...extraAssets] });
  githubReleases.set(repo, list);
  return `https://github.com/Gewinnernoah/tecstation-plugin-${repo}`;
}

async function installGithubRelease(
  repo: string,
  tag: string,
  zipName: string,
  bytes: Buffer,
  cookie = adminCookie,
  options: { link?: string; extraAssets?: { name: string; bytes: Buffer }[] } = {},
) {
  const repoUrl = publishRelease(repo, tag, zipName, bytes, options.extraAssets);
  return call("POST", "/api/plugins/github", { url: options.link || repoUrl }, cookie);
}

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
    expect(pluginPermissionFor("demo-helper")).toBe("plugin.demo-helper.use");
    expect(pluginPermissionLabel("Demo-Helfer")).toBe("Erweiterung „Demo-Helfer“ nutzen");
    expect(isPluginPermission("plugin.demo-helper.use")).toBe(true);
    expect(isPluginPermission("plugin.Bad.use")).toBe(false);
    expect(isPluginPermission("inventory.view")).toBe(false);
    expect(() => validatePluginManifest({ ...base, id: "Bad_ID" })).toThrow("id");
    for (const reserved of ["failed", "tmp", "recovery", "installed"])
      expect(() => validatePluginManifest({ ...base, id: reserved })).toThrow(/reserviert/);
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
    expect(() => parsePluginZip(makeZip([...manifest, { name: "payload.svg", data: "<svg/>" }]))).toThrow(/Dateityp/);
    expect(parsePluginZip(makeZip([...manifest, { name: "info.html", data: "<!doctype html>" }])).map((file) => file.path)).toContain("info.html");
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
let teacherId = "";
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

async function setTeacherPermissions(permissions: string[]) {
  const patched = await call("PATCH", `/api/admin/users/${teacherId}`, { permissions }, adminCookie);
  expect(patched.status, JSON.stringify(patched.data)).toBe(200);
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
  githubServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts[0] === "repos" && parts[1] === "Gewinnernoah" && parts[2] && parts[3] === "releases") {
        const fullName = decodeURIComponent(parts[2]);
        const repo = fullName.startsWith("tecstation-plugin-") ? fullName.slice("tecstation-plugin-".length) : fullName;
        const releases = githubReleases.get(repo) || [];
        let release: MockRelease | undefined;
        if (parts[4] === "latest" && parts.length === 5) release = releases[0];
        else if (parts[4] === "tags" && parts[5]) {
          const tag = decodeURIComponent(parts[5]);
          release = releases.find((entry) => entry.tag === tag);
        }
        if (!release) return Response.json({ message: "Not Found" }, { status: 404 });
        return Response.json({
          tag_name: release.tag,
          name: release.tag,
          draft: false,
          prerelease: false,
          assets: release.assets.map((asset) => ({
            name: asset.name,
            size: asset.bytes.length,
            digest: asset.digest === null ? undefined : asset.digest || `sha256:${sha256Hex(asset.bytes)}`,
            browser_download_url: `${githubBase}/download/${encodeURIComponent(fullName)}/${encodeURIComponent(asset.name)}`,
          })),
        });
      }
      if (parts[0] === "download" && parts[1] && parts[2]) {
        const fullName = decodeURIComponent(parts[1]);
        const repo = fullName.startsWith("tecstation-plugin-") ? fullName.slice("tecstation-plugin-".length) : fullName;
        const name = decodeURIComponent(parts[2]);
        const asset = (githubReleases.get(repo) || []).flatMap((entry) => entry.assets).find((entry) => entry.name === name);
        if (!asset) return new Response("Not Found", { status: 404 });
        const hitKey = `${repo}/${name}`;
        downloadHits.set(hitKey, (downloadHits.get(hitKey) || 0) + 1);
        return new Response(asset.bytes as any, {
          headers: { "content-type": "application/zip", "content-length": String(asset.bytes.length) },
        });
      }
      return Response.json({ message: "Not Found" }, { status: 404 });
    },
  });
  githubBase = `http://127.0.0.1:${githubServer.port}`;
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
      TEC_PLUGIN_GITHUB_API: githubBase,
      TEC_PLUGIN_UPDATE_CHECK_MINUTES: "0",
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
  teacherId = created.data.id;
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
    githubServer?.stop(true);
  } catch {
    /* already stopped */
  }
  try {
    rmSync(baseTemp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can briefly lock files */
  }
});

describe("plugin folder, GitHub installs and automatic activation", () => {
  test("protects the plugin management API, rejects browser uploads and validates GitHub installs", async () => {
    expect((await call("GET", "/api/plugins", undefined, "")).status).toBe(401);
    expect((await call("GET", "/api/plugins", undefined, teacherCookie)).status).toBe(403);
    expect((await call("POST", "/api/plugins/github", { url: "https://github.com/Gewinnernoah/tecstation-plugin-demo-helper" }, teacherCookie)).status).toBe(403);
    const legacyUpload = await call("POST", "/api/plugins/upload", new FormData());
    expect([404, 405]).toContain(legacyUpload.status);

    const before = await call("GET", "/api/plugins");
    expect(before.status).toBe(200);
    expect(before.data.folder).toContain("plugins");
    expect(before.data.active).toEqual([]);
    expect(before.data.update_check_minutes).toBe(0);

    expect((await call("POST", "/api/plugins/github", { url: "" })).status).toBe(400);
    const badHost = await call("POST", "/api/plugins/github", { url: "https://example.com/plugin" });
    expect(badHost.status).toBe(400);
    expect(String(badHost.data.error)).toContain("github.com");
    const missing = await call("POST", "/api/plugins/github", { url: "https://github.com/Gewinnernoah/tecstation-plugin-missing" });
    expect(missing.status).toBe(400);
    expect(String(missing.data.error)).toContain("nicht gefunden");

    const evil = makeZip([
      ...manifestEntries("evil-plugin", "1.0.0", { server: "server.js" }),
      { name: "server.js", data: "export default function activate() {}" },
      { name: "../escaped.js", data: "console.log('escape');" },
    ]);
    const rejected = await installGithubRelease("evil-plugin", "v1.0.0", "evil-plugin-1.0.0.zip", evil);
    expect(rejected.status).toBe(400);
    expect(String(rejected.data.error)).toContain("ZIP");
    expect(existsSync(join(dataDir, "escaped.js"))).toBe(false);
    expect(existsSync(join(dataDir, "plugins", "escaped.js"))).toBe(false);

    const after = await call("GET", "/api/plugins");
    expect(after.data.active).toEqual([]);
    expect(after.data.failed_packages).toEqual([]);
  });

  test("a GitHub release is active immediately with API, client, asset, storage and permission checks", async () => {
    const clientJs = demoClient;
    const zip = makeZip([
      ...manifestEntries("demo-helper", "1.0.0", { server: "server.js", client: "client.js" }),
      { name: "server.js", data: demoServer("1.0.0") },
      { name: "client.js", data: clientJs },
      { name: "info.txt", data: "Hallo Erweiterung" },
      { name: "package-logo.txt", data: "Asset" },
      { name: "nested/more/info.txt", data: "Verschachteltes Asset" },
    ]);
    const uploaded = await installGithubRelease("demo-helper", "v1.0.0", "demo-helper-1.0.0.zip", zip);
    expect(uploaded.status, JSON.stringify(uploaded.data)).toBe(200);
    expect(uploaded.data).toMatchObject({
      ok: true,
      action: "installed",
      plugin: { id: "demo-helper", version: "1.0.0" },
      release: { repo: "Gewinnernoah/tecstation-plugin-demo-helper", tag: "v1.0.0", asset: "demo-helper-1.0.0.zip" },
    });
    const plugin = uploaded.data.active.find((entry: any) => entry.id === "demo-helper");
    expect(plugin).toMatchObject({
      version: "1.0.0",
      server_loaded: true,
      has_client: true,
      permission: "inventory.view",
      access_permission: "plugin.demo-helper.use",
      update_available: false,
      repository_url: "https://github.com/Gewinnernoah/tecstation-plugin-demo-helper",
      source: {
        type: "github",
        repo: "Gewinnernoah/tecstation-plugin-demo-helper",
        release_tag: "v1.0.0",
        asset: "demo-helper-1.0.0.zip",
        installed_version: "1.0.0",
        latest_version: "1.0.0",
      },
    });
    expect(existsSync(join(pluginsDir, "demo-helper", "plugin.json"))).toBe(true);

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

    // New extensions are admin-only until the extension permission is granted.
    const teacherUi = await call("GET", "/api/plugins/ui", undefined, teacherCookie);
    expect(teacherUi.status).toBe(200);
    expect(teacherUi.data.plugins.map((entry: any) => entry.id)).not.toContain("demo-helper");
    expect((await call("GET", "/api/plugins/demo-helper/ping", undefined, teacherCookie)).status).toBe(403);
    expect((await call("GET", String(clientUrl), undefined, teacherCookie)).status).toBe(403);
    const meta = await call("GET", "/api/admin/meta");
    expect(meta.data.permissions).toContain("plugin.demo-helper.use");
    expect(meta.data.permission_labels["plugin.demo-helper.use"]).toBe("Erweiterung „Test-Erweiterung demo-helper“ nutzen");
    expect(meta.data.permission_groups.find((group: any) => group.label === "Erweiterungen")?.permissions).toContain("plugin.demo-helper.use");

    await setTeacherPermissions(["plugin.demo-helper.use"]);
    const grantedUi = await call("GET", "/api/plugins/ui", undefined, teacherCookie);
    expect(grantedUi.data.plugins.map((entry: any) => entry.id)).toContain("demo-helper");
    const grantedPing = await call("GET", "/api/plugins/demo-helper/ping", undefined, teacherCookie);
    expect(grantedPing.status).toBe(200);
    expect(grantedPing.data.user).toBe("plugin.teacher");
    expect((await call("GET", String(clientUrl), undefined, teacherCookie)).status).toBe(200);
    expect((await call("GET", "/api/plugins/demo-helper/ping", undefined, "")).status).toBe(401);
  });

  test("enforces manifest permissions, updates plugins in place and removes them cleanly", async () => {
    const adminOnlyZip = makeZip([
      ...manifestEntries("admin-tool", "2.0.0", { server: "server.js", client: "client.js", permission: "settings.manage" }),
      { name: "server.js", data: adminOnlyServer },
      { name: "client.js", data: adminOnlyClient },
    ]);
    publishRelease("admin-tool", "v2.0.0", "admin-tool-2.0.0.zip", adminOnlyZip);
    // Direct release-download links select the exact tag and ZIP asset.
    const uploaded = await call("POST", "/api/plugins/github", {
      url: "https://github.com/Gewinnernoah/tecstation-plugin-admin-tool/releases/download/v2.0.0/admin-tool-2.0.0.zip",
    });
    expect(uploaded.status, JSON.stringify(uploaded.data)).toBe(200);
    expect(uploaded.data.release).toMatchObject({ tag: "v2.0.0", asset: "admin-tool-2.0.0.zip" });
    const adminTool = uploaded.data.active.find((entry: any) => entry.id === "admin-tool");
    expect(adminTool.permission).toBe("settings.manage");
    expect(adminTool.source).toMatchObject({
      link: "https://github.com/Gewinnernoah/tecstation-plugin-admin-tool",
      repo: "Gewinnernoah/tecstation-plugin-admin-tool",
      release_tag: "v2.0.0",
      asset: "admin-tool-2.0.0.zip",
    });

    // A check only reports the newer release; installation requires explicit approval.
    const adminZipUpdate = makeZip([
      ...manifestEntries("admin-tool", "2.1.0", { server: "server.js", client: "client.js", permission: "settings.manage" }),
      { name: "server.js", data: adminOnlyServer },
      { name: "client.js", data: adminOnlyClient },
    ]);
    publishRelease("admin-tool", "v2.1.0", "admin-tool-2.1.0.zip", adminZipUpdate);
    const adminCheck = await call("POST", "/api/plugins/check-updates", {});
    expect(adminCheck.status).toBe(200);
    expect(adminCheck.data.results.find((entry: any) => entry.id === "admin-tool")).toMatchObject({
      id: "admin-tool",
      status: "available",
      from_version: "2.0.0",
      latest_version: "2.1.0",
      tag: "v2.1.0",
      asset: "admin-tool-2.1.0.zip",
      approval_required: true,
    });
    const pendingAdmin = adminCheck.data.active.find((entry: any) => entry.id === "admin-tool");
    expect(pendingAdmin.version).toBe("2.0.0");
    expect(pendingAdmin.update_available).toBe(true);
    expect(pendingAdmin.source).toMatchObject({
      latest_version: "2.1.0",
      latest_tag: "v2.1.0",
      latest_asset: "admin-tool-2.1.0.zip",
      latest_digest: `sha256:${sha256Hex(adminZipUpdate)}`,
      update_available: true,
    });
    const notApproved = await call("POST", "/api/plugins/admin-tool/update", {});
    expect(notApproved.status).toBe(400);
    expect(notApproved.data.code).toBe("APPROVAL_REQUIRED");
    expect((await call("GET", "/api/plugins/admin-tool/hello")).status).toBe(200);
    expect((await call("GET", "/api/plugins")).data.active.find((entry: any) => entry.id === "admin-tool").version).toBe("2.0.0");

    const adminUpdate = await call("POST", "/api/plugins/admin-tool/update", {
      approve: true,
      tag: "v2.1.0",
      asset: "admin-tool-2.1.0.zip",
      digest: `sha256:${sha256Hex(adminZipUpdate)}`,
    });
    expect(adminUpdate.status, JSON.stringify(adminUpdate.data)).toBe(200);
    expect(adminUpdate.data.result).toMatchObject({
      id: "admin-tool",
      status: "updated",
      from_version: "2.0.0",
      to_version: "2.1.0",
    });
    expect(adminUpdate.data.active.find((entry: any) => entry.id === "admin-tool").source).toMatchObject({
      link: "https://github.com/Gewinnernoah/tecstation-plugin-admin-tool",
      release_tag: "v2.1.0",
      release_url: "https://github.com/Gewinnernoah/tecstation-plugin-admin-tool/releases/tag/v2.1.0",
      latest_tag: "v2.1.0",
      installed_version: "2.1.0",
      installed_sha256: sha256Hex(adminZipUpdate),
      latest_digest: `sha256:${sha256Hex(adminZipUpdate)}`,
      update_available: false,
    });
    expect(adminUpdate.data.active.find((entry: any) => entry.id === "admin-tool").source.approved_at).toBeGreaterThan(0);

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
    const failingUpdate = await installGithubRelease("demo-helper", "v9.9.9", "demo-helper-9.9.9.zip", brokenUpdate);
    expect(failingUpdate.status).toBe(400);
    expect(String(failingUpdate.data.error)).toContain("konnte nicht geladen werden");
    const afterFailedUpdate = await call("GET", "/api/plugins/demo-helper/ping");
    expect(afterFailedUpdate.status).toBe(200);
    expect(afterFailedUpdate.data.version).toBe("1.0.0");
    expect(afterFailedUpdate.data.count).toBe(2);
    const keptAfterFailure = (await call("GET", "/api/plugins")).data.active.find((entry: any) => entry.id === "demo-helper");
    expect(keptAfterFailure.version).toBe("1.0.0");
    expect(keptAfterFailure.source.release_tag).toBe("v1.0.0");

    // A newer release for the same id replaces code and routes but keeps stored data.
    const updatedZip = makeZip([
      ...manifestEntries("demo-helper", "1.1.0", { server: "server.js", client: "client.js" }),
      { name: "server.js", data: demoServer("1.1.0") },
      { name: "client.js", data: demoClient },
    ]);
    const updated = await installGithubRelease("demo-helper", "v1.1.0", "demo-helper-1.1.0.zip", updatedZip);
    expect(updated.status, JSON.stringify(updated.data)).toBe(200);
    expect(updated.data.action).toBe("updated");
    const updatedPlugin = updated.data.active.find((entry: any) => entry.id === "demo-helper");
    expect(updatedPlugin.version).toBe("1.1.0");
    expect(updatedPlugin.source).toMatchObject({ release_tag: "v1.1.0", installed_version: "1.1.0", update_available: false });
    const afterUpdate = await call("GET", "/api/plugins/demo-helper/ping");
    expect(afterUpdate.data.version).toBe("1.1.0");
    expect(afterUpdate.data.count).toBe(2);
    const routes = updatedPlugin.routes;
    expect(routes.filter((entry: string) => entry === "GET /api/plugins/demo-helper/ping")).toHaveLength(1);
    const clientUrlAfter = updatedPlugin.client_url;
    expect(String(clientUrlAfter)).toContain("?v=");

    // A check only reports a broken release; approving it fails and keeps the old version active.
    publishRelease("demo-helper", "v9.9.9", "demo-helper-9.9.9.zip", brokenUpdate);
    const failedCheck = await call("POST", "/api/plugins/check-updates", {});
    expect(failedCheck.status).toBe(200);
    const failedResult = failedCheck.data.results.find((entry: any) => entry.id === "demo-helper");
    expect(failedResult).toMatchObject({
      id: "demo-helper",
      status: "available",
      from_version: "1.1.0",
      latest_version: "9.9.9",
      tag: "v9.9.9",
      asset: "demo-helper-9.9.9.zip",
      approval_required: true,
    });
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data).toMatchObject({ version: "1.1.0", count: 2 });
    const pendingFailed = failedCheck.data.active.find((entry: any) => entry.id === "demo-helper");
    expect(pendingFailed.version).toBe("1.1.0");
    expect(pendingFailed.update_available).toBe(true);
    expect(pendingFailed.source).toMatchObject({
      release_tag: "v1.1.0",
      latest_version: "9.9.9",
      latest_tag: "v9.9.9",
      latest_asset: "demo-helper-9.9.9.zip",
    });
    const failedApproval = await call("POST", "/api/plugins/demo-helper/update", {
      approve: true,
      tag: "v9.9.9",
      asset: "demo-helper-9.9.9.zip",
    });
    expect(failedApproval.status, JSON.stringify(failedApproval.data)).toBe(200);
    expect(failedApproval.data.ok).toBe(false);
    expect(failedApproval.data.result).toMatchObject({ id: "demo-helper", status: "error" });
    expect(String(failedApproval.data.result.error)).toContain("konnte nicht geladen werden");
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data).toMatchObject({ version: "1.1.0", count: 2 });
    const failedSource = failedApproval.data.active.find((entry: any) => entry.id === "demo-helper");
    expect(failedSource.version).toBe("1.1.0");
    expect(failedSource.update_available).toBe(true);
    expect(failedSource.source).toMatchObject({ release_tag: "v1.1.0", latest_version: "9.9.9", latest_tag: "v9.9.9" });
    expect(String(failedSource.source.last_error)).toContain("konnte nicht geladen werden");

    // A check for the next good release clears the error; explicit approval installs it.
    const nextZip = makeZip([
      ...manifestEntries("demo-helper", "1.2.0", { server: "server.js", client: "client.js" }),
      { name: "server.js", data: demoServer("1.2.0") },
      { name: "client.js", data: demoClient },
    ]);
    publishRelease("demo-helper", "v1.2.0", "demo-helper-1.2.0.zip", nextZip);
    const nextCheck = await call("POST", "/api/plugins/check-updates", {});
    expect(nextCheck.status).toBe(200);
    expect(nextCheck.data.results.find((entry: any) => entry.id === "demo-helper")).toMatchObject({
      id: "demo-helper",
      status: "available",
      from_version: "1.1.0",
      latest_version: "1.2.0",
      tag: "v1.2.0",
      asset: "demo-helper-1.2.0.zip",
    });
    expect(nextCheck.data.active.find((entry: any) => entry.id === "demo-helper").version).toBe("1.1.0");
    expect(nextCheck.data.active.find((entry: any) => entry.id === "demo-helper").source.last_error).toBeNull();
    const manualUpdate = await call("POST", "/api/plugins/demo-helper/update", {
      approve: true,
      tag: "v1.2.0",
      asset: "demo-helper-1.2.0.zip",
    });
    expect(manualUpdate.status, JSON.stringify(manualUpdate.data)).toBe(200);
    expect(manualUpdate.data.result).toMatchObject({
      id: "demo-helper",
      status: "updated",
      from_version: "1.1.0",
      to_version: "1.2.0",
    });
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data).toMatchObject({ version: "1.2.0", count: 2 });
    const afterManual = manualUpdate.data.active.find((entry: any) => entry.id === "demo-helper");
    expect(afterManual.update_available).toBe(false);
    expect(afterManual.source).toMatchObject({ release_tag: "v1.2.0", latest_version: "1.2.0", last_error: null });
    expect(afterManual.source.updated_at).toBeGreaterThan(0);

    // The regular check reports available updates for all GitHub sources without installing them.
    const latestZip = makeZip([
      ...manifestEntries("demo-helper", "1.3.0", { server: "server.js", client: "client.js" }),
      { name: "server.js", data: demoServer("1.3.0") },
      { name: "client.js", data: demoClient },
    ]);
    publishRelease("demo-helper", "v1.3.0", "demo-helper-1.3.0.zip", latestZip);
    const checked = await call("POST", "/api/plugins/check-updates", {});
    expect(checked.status).toBe(200);
    expect(checked.data.results.find((entry: any) => entry.id === "demo-helper")).toMatchObject({
      id: "demo-helper",
      status: "available",
      from_version: "1.2.0",
      latest_version: "1.3.0",
      tag: "v1.3.0",
      asset: "demo-helper-1.3.0.zip",
      approval_required: true,
    });
    expect(checked.data.results.find((entry: any) => entry.id === "admin-tool")).toMatchObject({ id: "admin-tool", status: "current" });
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data).toMatchObject({ version: "1.2.0", count: 2 });
    const pendingChecked = checked.data.active.find((entry: any) => entry.id === "demo-helper");
    expect(pendingChecked.version).toBe("1.2.0");
    expect(pendingChecked.update_available).toBe(true);
    expect(pendingChecked.source).toMatchObject({
      release_tag: "v1.2.0",
      latest_tag: "v1.3.0",
      latest_version: "1.3.0",
      latest_asset: "demo-helper-1.3.0.zip",
      update_available: true,
    });
    expect(checked.data.last_update_check_at).toBeGreaterThan(0);
    const checkedInstall = await call("POST", "/api/plugins/demo-helper/update", {
      approve: true,
      tag: "v1.3.0",
      asset: "demo-helper-1.3.0.zip",
    });
    expect(checkedInstall.status, JSON.stringify(checkedInstall.data)).toBe(200);
    expect(checkedInstall.data.result).toMatchObject({ id: "demo-helper", status: "updated", from_version: "1.2.0", to_version: "1.3.0" });
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data).toMatchObject({ version: "1.3.0", count: 2 });
    const checkedPlugin = checkedInstall.data.active.find((entry: any) => entry.id === "demo-helper");
    expect(checkedPlugin.source).toMatchObject({
      release_tag: "v1.3.0",
      latest_tag: "v1.3.0",
      installed_sha256: sha256Hex(latestZip),
      update_available: false,
    });
    expect((await call("POST", "/api/plugins/check-updates", {})).data.results.every((entry: any) => entry.status === "current")).toBe(true);

    // A new release tag whose package still has the installed version is downloaded once on approval.
    publishRelease("demo-helper", "v1.3.1", "demo-helper-1.3.1.zip", latestZip);
    const hitKey = "demo-helper/demo-helper-1.3.1.zip";
    const hitsBefore = downloadHits.get(hitKey) || 0;
    const sameVersion = await call("POST", "/api/plugins/check-updates", {});
    expect(sameVersion.status).toBe(200);
    expect(sameVersion.data.results.find((entry: any) => entry.id === "demo-helper")).toMatchObject({
      id: "demo-helper",
      status: "available",
      from_version: "1.3.0",
      latest_version: "1.3.1",
      tag: "v1.3.1",
      asset: "demo-helper-1.3.1.zip",
    });
    expect(downloadHits.get(hitKey) || 0).toBe(hitsBefore);
    const sameVersionApproval = await call("POST", "/api/plugins/demo-helper/update", {
      approve: true,
      tag: "v1.3.1",
      asset: "demo-helper-1.3.1.zip",
    });
    expect(sameVersionApproval.status, JSON.stringify(sameVersionApproval.data)).toBe(200);
    expect(sameVersionApproval.data.result).toMatchObject({
      id: "demo-helper",
      status: "current",
      latest_version: "1.3.0",
      tag: "v1.3.1",
    });
    expect(downloadHits.get(hitKey) || 0).toBe(hitsBefore + 1);
    expect(sameVersionApproval.data.active.find((entry: any) => entry.id === "demo-helper").version).toBe("1.3.0");
    const sameVersionAgain = await call("POST", "/api/plugins/check-updates", {});
    expect(sameVersionAgain.status).toBe(200);
    expect(sameVersionAgain.data.results.find((entry: any) => entry.id === "demo-helper")).toMatchObject({ id: "demo-helper", status: "current" });
    expect(downloadHits.get(hitKey) || 0).toBe(hitsBefore + 1);
    expect(sameVersionAgain.data.active.find((entry: any) => entry.id === "demo-helper").source).toMatchObject({
      latest_tag: "v1.3.1",
      latest_version: "1.3.0",
      update_available: false,
    });

    const presetCreated = await call("POST", "/api/admin/permission-presets", {
      name: "Demo-Erweiterung",
      permissions: ["plugin.demo-helper.use"],
    });
    expect(presetCreated.status, JSON.stringify(presetCreated.data)).toBe(201);
    const presetId = presetCreated.data.preset.id;
    expect(presetCreated.data.preset.permissions).toEqual(["plugin.demo-helper.use"]);

    const removed = await call("DELETE", "/api/plugins/demo-helper");
    expect(removed.status, JSON.stringify(removed.data)).toBe(200);
    expect(removed.data.active.map((entry: any) => entry.id)).not.toContain("demo-helper");
    expect(existsSync(join(pluginsDir, "demo-helper"))).toBe(false);
    expect((await call("GET", "/api/plugins/demo-helper/ping")).status).toBe(404);
    expect((await call("GET", String(clientUrlAfter))).status).toBe(404);
    const teacherMeAfterRemoval = await call("GET", "/api/auth/me", undefined, teacherCookie);
    expect(teacherMeAfterRemoval.data.user.permissions).not.toContain("plugin.demo-helper.use");
    const usersAfterRemoval = await call("GET", "/api/admin/users");
    expect(usersAfterRemoval.data.users.find((entry: any) => entry.id === teacherId).permissions).not.toContain("plugin.demo-helper.use");
    const presetsAfterRemoval = await call("GET", "/api/admin/permission-presets");
    expect(presetsAfterRemoval.data.presets.find((entry: any) => entry.id === presetId).permissions).toEqual([]);

    // Removed plugin data, grants and source metadata are gone: reinstalling starts fresh.
    const reinstalled = await call("POST", "/api/plugins/github", {
      url: "https://github.com/Gewinnernoah/tecstation-plugin-demo-helper",
    });
    expect(reinstalled.status, JSON.stringify(reinstalled.data)).toBe(200);
    expect(reinstalled.data.action).toBe("installed");
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data).toMatchObject({ version: "1.3.0", count: 0 });
    expect((await call("GET", "/api/plugins/ui", undefined, teacherCookie)).data.plugins.map((entry: any) => entry.id)).not.toContain("demo-helper");
    expect((await call("GET", "/api/plugins/demo-helper/ping", undefined, teacherCookie)).status).toBe(403);
    expect((await call("DELETE", "/api/plugins/admin-tool")).status).toBe(200);
  });

  test("a ZIP dropped into the plugin folder is applied automatically without restart", async () => {
    const dropRepo = "https://github.com/Gewinnernoah/tecstation-plugin-drop-helper";
    const droppedZip = makeZip([
      ...manifestEntries("drop-helper", "1.0.0", { server: "server.js", permission: "authenticated", repository: dropRepo }),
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
    expect(record).toMatchObject({
      version: "1.0.0",
      permission: "authenticated",
      access_permission: "plugin.drop-helper.use",
      server_loaded: true,
    });
    expect(Date.now() - droppedAt).toBeLessThan(9000);
    expect((await call("GET", "/api/plugins/drop-helper/hello")).data).toMatchObject({ ok: true, user: "plugin.admin" });
    expect((await call("GET", "/api/plugins/drop-helper/hello", undefined, teacherCookie)).status).toBe(403);
    await setTeacherPermissions(["plugin.demo-helper.use", "plugin.drop-helper.use"]);
    expect((await call("GET", "/api/plugins/drop-helper/hello", undefined, teacherCookie)).status).toBe(200);

    // Folder-installed packages with a repository manifest are linked to GitHub; updates still need approval.
    expect(record.source).toMatchObject({
      link: dropRepo,
      repo: "Gewinnernoah/tecstation-plugin-drop-helper",
      installed_version: "1.0.0",
      release_tag: "",
      asset: "",
      update_available: false,
    });
    const droppedUpdateZip = makeZip([
      ...manifestEntries("drop-helper", "1.1.0", { server: "server.js", permission: "authenticated", repository: dropRepo }),
      {
        name: "server.js",
        data: 'export default function activate(api) { api.get("/hello", (ctx) => ctx.json({ ok: true, version: "1.1.0", user: ctx.user.username })); }\n',
      },
    ]);
    publishRelease("drop-helper", "v1.1.0", "drop-helper-1.1.0.zip", droppedUpdateZip);
    const dropCheck = await call("POST", "/api/plugins/check-updates", {});
    expect(dropCheck.data.results.find((entry: any) => entry.id === "drop-helper")).toMatchObject({
      id: "drop-helper",
      status: "available",
      latest_version: "1.1.0",
      tag: "v1.1.0",
    });
    expect(dropCheck.data.active.find((entry: any) => entry.id === "drop-helper").version).toBe("1.0.0");
    const dropUpdate = await call("POST", "/api/plugins/drop-helper/update", {
      approve: true,
      tag: "v1.1.0",
      asset: "drop-helper-1.1.0.zip",
    });
    expect(dropUpdate.status, JSON.stringify(dropUpdate.data)).toBe(200);
    expect(dropUpdate.data.result).toMatchObject({
      id: "drop-helper",
      status: "updated",
      from_version: "1.0.0",
      to_version: "1.1.0",
    });
    expect((await call("GET", "/api/plugins/drop-helper/hello")).data).toMatchObject({ ok: true, version: "1.1.0" });
    expect(dropUpdate.data.active.find((entry: any) => entry.id === "drop-helper").source).toMatchObject({
      link: dropRepo,
      release_tag: "v1.1.0",
      latest_tag: "v1.1.0",
      installed_version: "1.1.0",
      update_available: false,
    });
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
    // demo-helper 1.3.0 is installed on disk at this point. Add a new package
    // while the server is stopped to cover startup scanning as well.
    writeFileSync(
      join(pluginsDir, "boot-helper.zip"),
      makeZip([
        ...manifestEntries("boot-helper", "1.0.0", { server: "server.js" }),
        { name: "server.js", data: 'export default function activate(api) { api.get("/ready", (ctx) => ctx.json({ ok: true, boot: true })); }\n' },
      ]),
    );
    // Legacy layout: plugin folders nested below installed/ plus stale runtime copies.
    const legacyDir = join(pluginsDir, "installed", "legacy-helper");
    mkdirSync(join(pluginsDir, "installed", ".runs", "stale"), { recursive: true });
    mkdirSync(legacyDir, { recursive: true });
    writeFileSync(join(pluginsDir, "installed", ".runs", "stale", "old.js"), "export default function () {}\n");
    writeFileSync(
      join(legacyDir, "plugin.json"),
      JSON.stringify({
        id: "legacy-helper",
        name: "Legacy-Helfer",
        version: "1.0.0",
        description: "Test der alten Ordnerstruktur",
        author: "TEC Test",
        permission: "authenticated",
        server: "server.js",
      }),
    );
    writeFileSync(
      join(legacyDir, "server.js"),
      'export default function activate(api) { api.get("/ready", (ctx) => ctx.json({ ok: true, legacy: true })); }\n',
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
        TEC_PLUGIN_GITHUB_API: githubBase,
        TEC_PLUGIN_UPDATE_CHECK_MINUTES: "0",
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
    expect(ids).toContain("legacy-helper");
    expect(existsSync(join(pluginsDir, "boot-helper.zip"))).toBe(false);
    expect((await call("GET", "/api/plugins/demo-helper/ping")).data.version).toBe("1.3.0");
    expect((await call("GET", "/api/plugins/boot-helper/ready")).data).toMatchObject({ ok: true, boot: true });
    expect((await call("GET", "/api/plugins/legacy-helper/ready")).data).toMatchObject({ ok: true, legacy: true });
    expect(existsSync(join(pluginsDir, "legacy-helper", "plugin.json"))).toBe(true);
    expect(existsSync(join(pluginsDir, "installed"))).toBe(false);
    expect(existsSync(join(pluginsDir, ".runs"))).toBe(true);
  });

  test("the CLI installs and updates GitHub-sourced extensions while the server is stopped", async () => {
    server?.kill();
    await server?.exited;
    server = null;
    const cliEnv = {
      ...process.env,
      TEC_DATA_DIR: dataDir,
      TEC_PLUGIN_DIR: pluginsDir,
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "plugins-test-passphrase-2026",
      TEC_PLUGIN_GITHUB_API: githubBase,
      TEC_PLUGIN_UPDATE_CHECK_MINUTES: "0",
    };
    const runCli = async (args: string[]) => {
      const proc = Bun.spawn([process.execPath, "run", "tools/plugin.ts", ...args], {
        cwd: root,
        env: cliEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { exitCode, output: `${stdout}${stderr}` };
    };
    const nextZip = makeZip([
      ...manifestEntries("demo-helper", "1.4.0", { server: "server.js", client: "client.js" }),
      { name: "server.js", data: demoServer("1.4.0") },
      { name: "client.js", data: demoClient },
    ]);
    publishRelease("demo-helper", "v1.4.0", "demo-helper-1.4.0.zip", nextZip);
    const update = await runCli(["update", "demo-helper"]);
    expect(update.exitCode, update.output).toBe(0);
    expect(update.output).toContain("Aktualisiert: demo-helper 1.3.0 → 1.4.0");
    expect(JSON.parse(readFileSync(join(pluginsDir, "demo-helper", "plugin.json"), "utf8")).version).toBe("1.4.0");

    const cliZip = makeZip([
      ...manifestEntries("cli-helper", "1.0.0", { server: "server.js", permission: "authenticated" }),
      { name: "server.js", data: 'export default function activate(api) { api.get("/ready", (ctx) => ctx.json({ ok: true })); }\n' },
    ]);
    const repoUrl = publishRelease("cli-helper", "v1.0.0", "cli-helper-1.0.0.zip", cliZip);
    const install = await runCli(["install", repoUrl]);
    expect(install.exitCode, install.output).toBe(0);
    expect(install.output).toContain("Installiert: Test-Erweiterung cli-helper (cli-helper) v1.0.0");
    expect(JSON.parse(readFileSync(join(pluginsDir, "cli-helper", "plugin.json"), "utf8")).version).toBe("1.0.0");

    const list = await runCli(["list"]);
    expect(list.exitCode, list.output).toBe(0);
    expect(list.output).toContain("demo-helper");
    expect(list.output).toContain("tecstation-plugin-demo-helper");
    expect(list.output).toContain("cli-helper");
  }, 30000);

  test("legacy migration lets conflicting and reserved folders untouched", async () => {
    server?.kill();
    await server?.exited;
    server = null;
    await call("GET", "/healthz").catch(() => undefined);
    const legacyRoot = join(pluginsDir, "installed");
    mkdirSync(join(legacyRoot, "demo-helper"), { recursive: true });
    writeFileSync(join(legacyRoot, "demo-helper", "keep.txt"), "alte Kollision");
    mkdirSync(join(legacyRoot, "failed"), { recursive: true });
    writeFileSync(join(legacyRoot, "failed", "keep.txt"), "reserviert");
    const migratable = join(legacyRoot, "migrate-ok");
    mkdirSync(migratable, { recursive: true });
    writeFileSync(
      join(migratable, "plugin.json"),
      JSON.stringify({
        id: "migrate-ok",
        name: "Migrierbar",
        version: "1.0.0",
        description: "Alte Ablage ohne Konflikt",
        author: "TEC Test",
        permission: "authenticated",
        server: "server.js",
      }),
    );
    writeFileSync(
      join(migratable, "server.js"),
      'export default function activate(api) { api.get("/ready", (ctx) => ctx.json({ ok: true })); }\n',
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
        TEC_PLUGIN_GITHUB_API: githubBase,
        TEC_PLUGIN_UPDATE_CHECK_MINUTES: "0",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const ready = await waitFor(async () => {
      if (server?.exitCode !== null) return false;
      return (await fetch(`${base}/healthz`)).ok;
    }, 15000);
    expect(ready).toBe(true);
    expect(existsSync(join(pluginsDir, "migrate-ok", "plugin.json"))).toBe(true);
    expect(existsSync(join(legacyRoot, "migrate-ok"))).toBe(false);
    expect(readFileSync(join(legacyRoot, "demo-helper", "keep.txt"), "utf8")).toBe("alte Kollision");
    expect(readFileSync(join(legacyRoot, "failed", "keep.txt"), "utf8")).toBe("reserviert");
    expect(existsSync(join(pluginsDir, "demo-helper", "plugin.json"))).toBe(true);
    const status = await call("GET", "/api/plugins");
    expect(status.status).toBe(200);
    expect(status.data.active.map((entry: any) => entry.id)).toContain("migrate-ok");
    const log = readFileSync(join(dataDir, "logs", "app.log"), "utf8");
    expect(log).toContain("legacy plugin folder skipped because the target folder already exists");
    expect(log).toContain("legacy plugin folder uses a reserved name and was left untouched");
  }, 30000);
});
