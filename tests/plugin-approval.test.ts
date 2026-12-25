import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";

/* ------------------------------------------------------------------ zip helper */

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

const PLUGIN_ID = "approval-helper";
const REPO = `Gewinnernoah/tecstation-plugin-${PLUGIN_ID}`;
const REPO_URL = `https://github.com/${REPO}`;
const PLUGIN_SERVER =
  'export default function activate(api) { api.get("/ping", (ctx) => ctx.json({ ok: true, id: "approval-helper" })); }\n';

function pluginZip(version: string): Buffer {
  return makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        id: PLUGIN_ID,
        name: "Freigabe-Test",
        version,
        description: "Test für ausdrücklich freigegebene Updates",
        author: "TEC Test",
        permission: "authenticated",
        server: "server.js",
        repository: REPO_URL,
      }),
    },
    { name: "server.js", data: PLUGIN_SERVER },
  ]);
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/* ------------------------------------------------------------------ mock GitHub */

type MockAsset = { name: string; bytes: Buffer; digest?: string | null };
type MockRelease = { tag: string; assets: MockAsset[] };
const releases = new Map<string, MockRelease[]>();
const downloadHits = new Map<string, number>();
let githubServer: ReturnType<typeof Bun.serve> | null = null;
let githubBase = "";

/** Publish a release; digest undefined = real SHA-256 from GitHub, null = no digest. */
function publish(tag: string, name: string, bytes: Buffer, digest?: string | null): void {
  const assetDigest = digest === undefined ? `sha256:${sha256Hex(bytes)}` : digest;
  const list = (releases.get(PLUGIN_ID) || []).filter((entry) => entry.tag !== tag);
  list.unshift({ tag, assets: [{ name, bytes, digest: assetDigest }] });
  releases.set(PLUGIN_ID, list);
}

/* ------------------------------------------------------------------ app server */

const root = join(import.meta.dir, "..");
const baseTemp = mkdtempSync(join(tmpdir(), "tec-plugin-approval-"));
const dataDir = join(baseTemp, "data");
const pluginsDir = join(dataDir, "plugins");
const port = 27000 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";

async function call(method: string, path: string, body?: any, cookie = adminCookie) {
  const headers: Record<string, string> = { origin: base };
  if (cookie) headers.cookie = cookie;
  let payload: any;
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(base + path, { method, headers, body: payload });
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json() : await response.text();
  return { status: response.status, data, headers: response.headers };
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs = 12000) {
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
        const list = releases.get(repo) || [];
        let release: MockRelease | undefined;
        if (parts[4] === "latest" && parts.length === 5) release = list[0];
        else if (parts[4] === "tags" && parts[5]) release = list.find((entry) => entry.tag === decodeURIComponent(parts[5]));
        if (!release) return Response.json({ message: "Not Found" }, { status: 404 });
        return Response.json({
          tag_name: release.tag,
          name: release.tag,
          draft: false,
          prerelease: false,
          assets: release.assets.map((asset) => ({
            name: asset.name,
            size: asset.bytes.length,
            digest: asset.digest || undefined,
            browser_download_url: `${githubBase}/download/${encodeURIComponent(fullName)}/${encodeURIComponent(asset.name)}`,
          })),
        });
      }
      if (parts[0] === "download" && parts[1] && parts[2]) {
        const fullName = decodeURIComponent(parts[1]);
        const repo = fullName.startsWith("tecstation-plugin-") ? fullName.slice("tecstation-plugin-".length) : fullName;
        const name = decodeURIComponent(parts[2]);
        const asset = (releases.get(repo) || []).flatMap((entry) => entry.assets).find((entry) => entry.name === name);
        if (!asset) return new Response("Not Found", { status: 404 });
        const key = `${repo}/${name}`;
        downloadHits.set(key, (downloadHits.get(key) || 0) + 1);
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
      TEC_BACKUP_PASSPHRASE: "plugin-approval-test-2026",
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
  if (!ready) {
    const stderr = server?.stderr ? await new Response(server.stderr as any).text().catch(() => "") : "";
    throw new Error(`Testserver nicht erreichbar: ${stderr.slice(-1000)}`);
  }
  const setup = await call(
    "POST",
    "/api/setup",
    {
      username: "approval.admin",
      display_name: "Approval Admin",
      password: "ApprovalAdmin2026!",
      school_name: "Freigabeschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    },
    "",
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

const installedManifestVersion = () =>
  JSON.parse(readFileSync(join(pluginsDir, PLUGIN_ID, "plugin.json"), "utf8")).version as string;

describe("extension update approval", () => {
  test("installing records provenance and update checks never download or install", async () => {
    const v1 = pluginZip("1.0.0");
    publish("v1.0.0", `${PLUGIN_ID}-1.0.0.zip`, v1);
    const installed = await call("POST", "/api/plugins/github", { url: REPO_URL });
    expect(installed.status, JSON.stringify(installed.data)).toBe(200);
    expect(installed.data.action).toBe("installed");
    const source = installed.data.active.find((entry: any) => entry.id === PLUGIN_ID).source;
    expect(source).toMatchObject({
      repo: REPO,
      release_tag: "v1.0.0",
      release_url: `${REPO_URL}/releases/tag/v1.0.0`,
      asset: `${PLUGIN_ID}-1.0.0.zip`,
      installed_version: "1.0.0",
      installed_sha256: sha256Hex(v1),
      latest_digest: `sha256:${sha256Hex(v1)}`,
      update_available: false,
    });
    expect(source.approved_at).toBeGreaterThan(0);
    expect(source.approved_by).toBeTruthy();
    const status = await call("GET", "/api/plugins");
    expect(status.data.update_install_policy).toBe("explicit-approval");

    const v11 = pluginZip("1.1.0");
    publish("v1.1.0", `${PLUGIN_ID}-1.1.0.zip`, v11);
    const key = `${PLUGIN_ID}/${PLUGIN_ID}-1.1.0.zip`;
    const hitsBefore = downloadHits.get(key) || 0;

    // Same code path as the periodic watcher, but triggered through the admin endpoint.
    const checked = await call("POST", "/api/plugins/check-updates", {});
    expect(checked.status, JSON.stringify(checked.data)).toBe(200);
    expect(checked.data.results.find((entry: any) => entry.id === PLUGIN_ID)).toMatchObject({
      id: PLUGIN_ID,
      status: "available",
      from_version: "1.0.0",
      latest_version: "1.1.0",
      tag: "v1.1.0",
      asset: `${PLUGIN_ID}-1.1.0.zip`,
      approval_required: true,
    });
    expect(downloadHits.get(key) || 0).toBe(hitsBefore);
    expect(installedManifestVersion()).toBe("1.0.0");
    const afterCheck = await call("GET", "/api/plugins");
    const pending = afterCheck.data.active.find((entry: any) => entry.id === PLUGIN_ID);
    expect(pending.version).toBe("1.0.0");
    expect(pending.update_available).toBe(true);
    expect(pending.source).toMatchObject({
      release_tag: "v1.0.0",
      installed_version: "1.0.0",
      installed_sha256: sha256Hex(v1),
      latest_version: "1.1.0",
      latest_tag: "v1.1.0",
      latest_asset: `${PLUGIN_ID}-1.1.0.zip`,
      latest_release_url: `${REPO_URL}/releases/tag/v1.1.0`,
      latest_digest: `sha256:${sha256Hex(v11)}`,
      update_available: true,
    });
  });

  test("approval is mandatory, pinned metadata is enforced and a matching approval installs", async () => {
    const key = `${PLUGIN_ID}/${PLUGIN_ID}-1.1.0.zip`;
    const hitsBefore = downloadHits.get(key) || 0;
    const unapproved = await call("POST", `/api/plugins/${PLUGIN_ID}/update`, {});
    expect(unapproved.status).toBe(400);
    expect(unapproved.data.code).toBe("APPROVAL_REQUIRED");
    expect(installedManifestVersion()).toBe("1.0.0");

    const wrongTag = await call("POST", `/api/plugins/${PLUGIN_ID}/update`, {
      approve: true,
      tag: "v1.0.0",
      asset: `${PLUGIN_ID}-1.1.0.zip`,
    });
    expect(wrongTag.status).toBe(409);
    expect(wrongTag.data.code).toBe("RELEASE_CHANGED");

    const wrongAsset = await call("POST", `/api/plugins/${PLUGIN_ID}/update`, {
      approve: true,
      tag: "v1.1.0",
      asset: `${PLUGIN_ID}-wrong.zip`,
    });
    expect(wrongAsset.status).toBe(409);
    expect(wrongAsset.data.code).toBe("RELEASE_CHANGED");

    const wrongDigest = await call("POST", `/api/plugins/${PLUGIN_ID}/update`, {
      approve: true,
      tag: "v1.1.0",
      asset: `${PLUGIN_ID}-1.1.0.zip`,
      digest: `sha256:${"0".repeat(64)}`,
    });
    expect(wrongDigest.status).toBe(409);
    expect(wrongDigest.data.code).toBe("RELEASE_CHANGED");
    expect(downloadHits.get(key) || 0).toBe(hitsBefore);
    expect(installedManifestVersion()).toBe("1.0.0");

    // The release changes between check and approval: the old approval must not install the new tag.
    const v111 = pluginZip("1.1.1");
    publish("v1.1.1", `${PLUGIN_ID}-1.1.1.zip`, v111);
    const changedRelease = await call("POST", `/api/plugins/${PLUGIN_ID}/update`, {
      approve: true,
      tag: "v1.1.0",
      asset: `${PLUGIN_ID}-1.1.0.zip`,
    });
    expect(changedRelease.status).toBe(409);
    expect(changedRelease.data.code).toBe("RELEASE_CHANGED");
    expect(installedManifestVersion()).toBe("1.0.0");
    expect(downloadHits.get(key) || 0).toBe(hitsBefore);

    const recheck = await call("POST", "/api/plugins/check-updates", {});
    expect(recheck.data.results.find((entry: any) => entry.id === PLUGIN_ID)).toMatchObject({
      status: "available",
      latest_version: "1.1.1",
      tag: "v1.1.1",
      asset: `${PLUGIN_ID}-1.1.1.zip`,
    });
    const approved = await call("POST", `/api/plugins/${PLUGIN_ID}/update`, {
      approve: true,
      tag: "v1.1.1",
      asset: `${PLUGIN_ID}-1.1.1.zip`,
      digest: `sha256:${sha256Hex(v111)}`,
    });
    expect(approved.status, JSON.stringify(approved.data)).toBe(200);
    expect(approved.data.result).toMatchObject({
      id: PLUGIN_ID,
      status: "updated",
      from_version: "1.0.0",
      to_version: "1.1.1",
    });
    expect(installedManifestVersion()).toBe("1.1.1");
    const updated = approved.data.active.find((entry: any) => entry.id === PLUGIN_ID);
    expect(updated).toMatchObject({ version: "1.1.1", update_available: false });
    expect(updated.source).toMatchObject({
      repo: REPO,
      release_tag: "v1.1.1",
      release_url: `${REPO_URL}/releases/tag/v1.1.1`,
      asset: `${PLUGIN_ID}-1.1.1.zip`,
      installed_version: "1.1.1",
      installed_sha256: sha256Hex(v111),
      latest_version: "1.1.1",
      latest_tag: "v1.1.1",
      latest_asset: `${PLUGIN_ID}-1.1.1.zip`,
      latest_digest: `sha256:${sha256Hex(v111)}`,
      update_available: false,
      last_error: null,
    });
    expect(updated.source.approved_at).toBeGreaterThan(0);
    expect(updated.source.updated_at).toBeGreaterThan(0);
    expect(updated.source.approved_by).toBeTruthy();

    const audit = await call("GET", "/api/admin/audit?limit=50");
    const entry = (audit.data.audit || []).find(
      (row: any) => row.action === "plugin.installed" && row.entity_id === PLUGIN_ID && row.details?.version === "1.1.1",
    );
    expect(entry).toBeTruthy();
    expect(entry.details).toMatchObject({
      previous_version: "1.0.0",
      version: "1.1.1",
      source: "github",
      repo: REPO,
      tag: "v1.1.1",
      asset: `${PLUGIN_ID}-1.1.1.zip`,
      release_url: `${REPO_URL}/releases/tag/v1.1.1`,
      sha256: sha256Hex(v111),
      approved: true,
      automatic: false,
    });
  });

  test("approval cannot be spoofed via client IP and requires a pending release", async () => {
    // Current release: no pending update metadata, so bare approval must not reinstall anything.
    await call("POST", "/api/plugins/check-updates", {});
    const noPending = await call("POST", `/api/plugins/${PLUGIN_ID}/update`, { approve: true });
    expect(noPending.status).toBe(409);
    expect(noPending.data.code).toBe("NO_PENDING_UPDATE");

    // A spoofed CLI-looking address never replaces explicit approval, even behind a proxy header.
    const spoofed = await fetch(`${base}/api/plugins/${PLUGIN_ID}/update`, {
      method: "POST",
      headers: {
        origin: base,
        cookie: adminCookie,
        "content-type": "application/json",
        "x-forwarded-for": "cli",
      },
      body: JSON.stringify({}),
    });
    expect(spoofed.status).toBe(400);
    expect((await spoofed.json()).code).toBe("APPROVAL_REQUIRED");
    expect(installedManifestVersion()).toBe("1.1.1");
  });

  test("a GitHub digest mismatch blocks installation until the release is corrected", async () => {
    const v12 = pluginZip("1.2.0");
    const wrongDigest = `sha256:${"f".repeat(64)}`;
    publish("v1.2.0", `${PLUGIN_ID}-1.2.0.zip`, v12, wrongDigest);
    const firstCheck = await call("POST", "/api/plugins/check-updates", {});
    const pending = firstCheck.data.active.find((entry: any) => entry.id === PLUGIN_ID);
    expect(pending.version).toBe("1.1.1");
    expect(pending.source).toMatchObject({
      latest_version: "1.2.0",
      latest_tag: "v1.2.0",
      latest_digest: wrongDigest,
      update_available: true,
    });

    const rejected = await call("POST", `/api/plugins/${PLUGIN_ID}/update`, {
      approve: true,
      tag: "v1.2.0",
      asset: `${PLUGIN_ID}-1.2.0.zip`,
      digest: wrongDigest,
    });
    expect(rejected.status).toBe(409);
    expect(rejected.data.code).toBe("CHECKSUM_MISMATCH");
    expect(installedManifestVersion()).toBe("1.1.1");
    const afterReject = await call("GET", "/api/plugins");
    const blocked = afterReject.data.active.find((entry: any) => entry.id === PLUGIN_ID);
    expect(blocked.version).toBe("1.1.1");
    expect(blocked.update_available).toBe(true);
    expect(String(blocked.source.last_error)).toContain("SHA-256");

    publish("v1.2.0", `${PLUGIN_ID}-1.2.0.zip`, v12);
    const fixedCheck = await call("POST", "/api/plugins/check-updates", {});
    expect(fixedCheck.data.active.find((entry: any) => entry.id === PLUGIN_ID).source).toMatchObject({
      latest_version: "1.2.0",
      latest_digest: `sha256:${sha256Hex(v12)}`,
      update_available: true,
      last_error: null,
    });
    const installed = await call("POST", `/api/plugins/${PLUGIN_ID}/update`, {
      approve: true,
      tag: "v1.2.0",
      asset: `${PLUGIN_ID}-1.2.0.zip`,
      digest: `sha256:${sha256Hex(v12)}`,
    });
    expect(installed.status, JSON.stringify(installed.data)).toBe(200);
    expect(installed.data.result).toMatchObject({ status: "updated", from_version: "1.1.1", to_version: "1.2.0" });
    expect(installedManifestVersion()).toBe("1.2.0");
    expect(installed.data.active.find((entry: any) => entry.id === PLUGIN_ID).source).toMatchObject({
      installed_version: "1.2.0",
      installed_sha256: sha256Hex(v12),
      update_available: false,
      last_error: null,
    });
  });
});
