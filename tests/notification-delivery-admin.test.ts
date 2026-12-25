import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-notify-admin-"));
const port = 28000 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let receiver: ReturnType<typeof Bun.serve> | null = null;
let adminCookie = "";
let staffCookie = "";
const received: { path: string; body: any }[] = [];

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

beforeAll(async () => {
  receiver = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const body = await request.json().catch(() => ({}));
      received.push({ path: url.pathname, body });
      if (url.pathname.startsWith("/failing")) return new Response("kaputt", { status: 500 });
      return new Response("ok");
    },
  });
  const workingWebhook = `http://127.0.0.1:${receiver.port}/working`;
  const failingWebhook = `http://127.0.0.1:${receiver.port}/failing`;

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
      TEC_METRICS_TOKEN: "",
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
      username: "notify.admin",
      display_name: "Notify Admin",
      password: "NotifyAdminTest2026!",
      school_name: "Testschule",
      timezone: "Europe/Berlin",
      load_demo: false,
      settings: {
        notifications: {
          external_enabled: true,
          webhook_url: workingWebhook,
          webhook_min_level: "info",
          channel_rules: {
            webhook: {
              enabled: true,
              categories: ["loans", "inventory", "tickets", "prints", "events", "tasks", "system"],
              quiet_start: "",
              quiet_end: "",
              digest_minutes: 1440,
            },
          },
        },
      },
    }),
  });
  expect(setup.status).toBe(200);
  adminCookie = sessionCookie(setup);
  expect(adminCookie).toContain("tec_session=");

  const staffUser = await call("POST", "/api/admin/users", {
    username: "notify.staff",
    display_name: "Notify Staff",
    role: "staff",
    password: "NotifyStaffTest2026!",
    permissions: ["settings.manage"],
    must_change_password: false,
  }, adminCookie);
  expect(staffUser.status).toBe(201);
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ username: "notify.staff", password: "NotifyStaffTest2026!" }),
  });
  expect(login.status).toBe(200);
  staffCookie = sessionCookie(login);
  expect(staffCookie).toContain("tec_session=");

  const nowTs = Date.now();
  const db = new Database(join(dataDir, "tecstation.sqlite"));
  db.exec("PRAGMA busy_timeout = 5000");
  const insert = db.query(
    "INSERT INTO external_notifications (id, notification_id, channel, target, payload, status, attempts, error, created_at, sent_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
  );
  insert.run(
    "api-failed",
    null,
    "webhook",
    `${failingWebhook}?token=super-secret`,
    JSON.stringify({ kind: "backup.failed", title: "Sicherung fehlgeschlagen", body: "Geheimer Inhalt", level: "crit" }),
    "failed",
    3,
    "Webhook antwortet mit HTTP 500.",
    nowTs - 60000,
    null,
  );
  insert.run(
    "api-pending",
    null,
    "webhook",
    workingWebhook,
    JSON.stringify({ kind: "backup.failed", title: "Wartet auf Versand", body: "Geheimer Inhalt", level: "warn" }),
    "pending",
    0,
    "Webhook antwortet mit HTTP 503.",
    nowTs - 30000,
    null,
  );
  insert.run(
    "api-sent",
    null,
    "webhook",
    workingWebhook,
    JSON.stringify({ kind: "ticket.created", title: "Bereits gesendet", body: "Inhalt", level: "info" }),
    "sent",
    1,
    null,
    nowTs - 120000,
    nowTs - 119000,
  );
  insert.run(
    "api-filtered",
    null,
    "webhook",
    workingWebhook,
    JSON.stringify({ kind: "ticket.created", title: "Gefiltert", body: "Inhalt", level: "info" }),
    "filtered",
    0,
    "Kategorie ist für diesen Kanal nicht freigegeben.",
    nowTs - 90000,
    null,
  );
  db.close();
});

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already ended */
  }
  try {
    receiver?.stop(true);
  } catch {
    /* already stopped */
  }
  rmSync(dataDir, { recursive: true, force: true });
});

describe("admin notification delivery queue", () => {
  test("lists status, error and safe targets and only allows administrators", async () => {
    const deniedList = await call("GET", "/api/admin/notifications/deliveries", undefined, staffCookie);
    expect(deniedList.status).toBe(403);
    expect(deniedList.data.code).toBe("ADMIN_REQUIRED");
    const deniedRetry = await call("POST", "/api/admin/notifications/deliveries/api-failed/retry", {}, staffCookie);
    expect(deniedRetry.status).toBe(403);
    expect(deniedRetry.data.code).toBe("ADMIN_REQUIRED");

    const listed = await call("GET", "/api/admin/notifications/deliveries?limit=10", undefined, adminCookie);
    expect(listed.status).toBe(200);
    expect(listed.data.counts).toEqual({ pending: 1, failed: 1, sent: 1, filtered: 1 });
    const deliveries = listed.data.deliveries as any[];
    expect(deliveries.map((entry) => entry.status).slice(0, 2)).toEqual(["failed", "pending"]);
    const failed = deliveries.find((entry) => entry.id === "api-failed");
    expect(failed).toMatchObject({
      channel: "webhook",
      status: "failed",
      attempts: 3,
      error: "Webhook antwortet mit HTTP 500.",
      title: "Sicherung fehlgeschlagen",
      kind: "backup.failed",
      level: "crit",
      can_retry: true,
    });
    expect(failed.target).toBe(`http://127.0.0.1:${receiver!.port}/…`);
    expect(failed).not.toHaveProperty("body");
    const pending = deliveries.find((entry) => entry.id === "api-pending");
    expect(pending).toMatchObject({
      status: "pending",
      error: "Webhook antwortet mit HTTP 503.",
      can_retry: false,
    });
    expect(JSON.stringify(listed.data)).not.toContain("super-secret");
    expect(JSON.stringify(listed.data)).not.toContain("Geheimer Inhalt");
    expect(listed.data.page).toMatchObject({ limit: 10, offset: 0, unresolved_total: 2, has_more: false, next_offset: 2, history: true });

    const firstPage = await call("GET", "/api/admin/notifications/deliveries?limit=1&history=0", undefined, adminCookie);
    expect(firstPage.status).toBe(200);
    expect(firstPage.data.deliveries.map((entry: any) => entry.status)).toEqual(["failed"]);
    expect(firstPage.data.page).toMatchObject({ limit: 1, offset: 0, unresolved_total: 2, has_more: true, next_offset: 1, history: false });

    const secondPage = await call("GET", "/api/admin/notifications/deliveries?limit=1&offset=1&history=0", undefined, adminCookie);
    expect(secondPage.status).toBe(200);
    expect(secondPage.data.deliveries.map((entry: any) => entry.status)).toEqual(["pending"]);
    expect(secondPage.data.page).toMatchObject({ unresolved_total: 2, has_more: false, next_offset: 2 });
  }, 30000);

  test("retries a failed delivery immediately and rejects non-failed rows", async () => {
    received.length = 0;
    const unknown = await call("POST", "/api/admin/notifications/deliveries/does-not-exist/retry", {}, adminCookie);
    expect(unknown.status).toBe(404);
    expect(unknown.data.code).toBe("DELIVERY_NOT_FOUND");

    const pending = await call("POST", "/api/admin/notifications/deliveries/api-pending/retry", {}, adminCookie);
    expect(pending.status).toBe(409);
    expect(pending.data.code).toBe("NOT_FAILED");
    const sent = await call("POST", "/api/admin/notifications/deliveries/api-sent/retry", {}, adminCookie);
    expect(sent.status).toBe(409);
    expect(sent.data.code).toBe("NOT_FAILED");
    expect(received).toHaveLength(0);

    const retried = await call("POST", "/api/admin/notifications/deliveries/api-failed/retry", {}, adminCookie);
    expect(retried.status).toBe(200);
    expect(retried.data.ok).toBe(true);
    expect(retried.data.error).toBeNull();
    expect(retried.data.delivery).toMatchObject({
      id: "api-failed",
      status: "sent",
      attempts: 4,
      error: null,
      can_retry: false,
      target: `http://127.0.0.1:${receiver!.port}/…`,
    });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      path: "/working",
      body: { title: "Sicherung fehlgeschlagen", body: "Geheimer Inhalt" },
    });

    const duplicate = await call("POST", "/api/admin/notifications/deliveries/api-failed/retry", {}, adminCookie);
    expect(duplicate.status).toBe(409);
    expect(duplicate.data.code).toBe("NOT_FAILED");
    expect(received).toHaveLength(1);

    const listed = await call("GET", "/api/admin/notifications/deliveries?limit=10", undefined, adminCookie);
    expect(listed.status).toBe(200);
    expect(listed.data.counts).toEqual({ pending: 1, failed: 0, sent: 2, filtered: 1 });
    expect(listed.data.deliveries.find((entry: any) => entry.id === "api-failed")).toMatchObject({ status: "sent", can_retry: false });

    const db = new Database(join(dataDir, "tecstation.sqlite"));
    db.exec("PRAGMA busy_timeout = 5000");
    const stored = db.query("SELECT status, attempts, target, error FROM external_notifications WHERE id = ?").get("api-failed") as any;
    const audit = db.query("SELECT action, entity_id, details FROM audit_log WHERE action = 'notifications.retried' ORDER BY ts DESC LIMIT 1").get() as any;
    db.close();
    expect(stored).toMatchObject({
      status: "sent",
      attempts: 4,
      target: `http://127.0.0.1:${receiver!.port}/working`,
      error: null,
    });
    expect(audit).toMatchObject({ action: "notifications.retried", entity_id: "api-failed" });
  }, 30000);
});
