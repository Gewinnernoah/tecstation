import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Public branding logo: the login and setup pages need the current uploaded
 * logo without a session, while the general upload route stays protected.
 */

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-branding-"));
const port = 26000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
let server: ReturnType<typeof Bun.spawn> | null = null;
let cookie = "";

type ApiResult = { status: number; data: any; headers: Headers };

async function call(method: string, path: string, body?: any, withAuth = true): Promise<ApiResult> {
  const headers: Record<string, string> = { origin: base };
  if (withAuth && cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = response.headers.get("content-type") || "";
  const data =
    contentType.includes("application/json") || contentType.includes("+json")
      ? await response.json()
      : await response.text();
  return { status: response.status, data, headers: response.headers };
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
  const setup = await fetch(`${base}/api/setup`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({
      username: "branding.admin",
      display_name: "Branding Admin",
      password: "BrandingTest2026!",
      school_name: "Kant-Gymnasium",
      timezone: "Europe/Berlin",
      load_demo: false,
    }),
  });
  expect(setup.status).toBe(200);
  cookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(cookie).toContain("tec_session=");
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

describe("branding logo", () => {
  test("serves only the current logo publicly and keeps /files protected", async () => {
    const before = await call("GET", "/api/setup/status", undefined, false);
    expect(before.status).toBe(200);
    expect(before.data.branding.logo_url).toBe("");
    expect((await fetch(`${base}/api/branding/logo`)).status).toBe(404);

    const form = new FormData();
    form.append("file", new File([TINY_PNG], "logo.png", { type: "image/png" }));
    const upload = await fetch(`${base}/api/admin/settings/logo`, {
      method: "POST",
      headers: { origin: base, cookie },
      body: form,
    });
    expect(upload.status).toBe(201);
    const uploaded = await upload.json();
    expect(uploaded.logo).toMatch(/^uploads\/branding\/[a-z0-9-]+\.png$/i);

    const patched = await call("PATCH", "/api/admin/settings", {
      group: "branding",
      patch: { logo: uploaded.logo },
    });
    expect(patched.status).toBe(200);

    const status = await call("GET", "/api/setup/status", undefined, false);
    expect(status.status).toBe(200);
    const logoUrl = String(status.data.branding.logo_url || "");
    expect(logoUrl.startsWith("/api/branding/logo?v=")).toBe(true);

    const publicLogo = await fetch(base + logoUrl);
    expect(publicLogo.status).toBe(200);
    expect(publicLogo.headers.get("content-type") || "").toContain("image/png");
    expect(publicLogo.headers.get("cache-control")).toBe("no-store");
    expect(publicLogo.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await publicLogo.arrayBuffer()).equals(TINY_PNG)).toBe(true);

    const protectedFile = await fetch(`${base}/files/${uploaded.logo}`);
    expect(protectedFile.status).toBe(401);
    const authenticatedFile = await fetch(`${base}/files/${uploaded.logo}`, { headers: { cookie } });
    expect(authenticatedFile.status).toBe(200);

    // Legacy school.logo remains a fallback when branding.logo is empty.
    expect((await call("PATCH", "/api/admin/settings", { group: "branding", patch: { logo: "" } })).status).toBe(200);
    expect((await call("PATCH", "/api/admin/settings", { group: "school", patch: { logo: uploaded.logo } })).status).toBe(200);
    const legacyStatus = await call("GET", "/api/setup/status", undefined, false);
    expect(String(legacyStatus.data.branding.logo_url || "").startsWith("/api/branding/logo?v=")).toBe(true);
    expect((await fetch(`${base}/api/branding/logo`)).status).toBe(200);
  });
});
