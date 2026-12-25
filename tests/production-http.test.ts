import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";

/**
 * Production-facing HTTP contract: health checks must reflect the database,
 * responses must carry the security policy, and state-changing requests from
 * another origin must be rejected before any handler runs.
 */

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-production-http-"));
const port = 20000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie: string | null = null;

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
      TEC_BACKUP_PASSPHRASE: "production-http-test-passphrase-2026",
      TEC_METRICS_TOKEN: "production-http-metrics-token-2026",
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  for (let attempt = 0; attempt < 80; attempt++) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/healthz`)).ok) return;
    } catch {
      /* still starting */
    }
    await Bun.sleep(250);
  }
  const diagnostics = server.exitCode === null ? "" : (await new Response(server.stderr as any).text()).slice(-800);
  throw new Error(`server did not become ready on ${base}: ${diagnostics}`);
});

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already gone */
  }
  rmSync(dataDir, { recursive: true, force: true });
});

describe("production HTTP contract", () => {
  test("installs the 66 Lintorf baseline rooms on a fresh data directory", () => {
    const database = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const total = database.query("SELECT count(*) AS c FROM rooms WHERE building = ?").get("Schulzentrum Lintorf") as any;
    const positioned = database.query("SELECT count(*) AS c FROM rooms WHERE building = ? AND plan_x IS NOT NULL AND plan_y IS NOT NULL").get("Schulzentrum Lintorf") as any;
    const demo = database.query("SELECT count(*) AS c FROM rooms WHERE is_demo = 1").get() as any;
    const seeded = database.query("SELECT count(*) AS c, count(DISTINCT seed_key) AS keys FROM rooms WHERE seed_key IS NOT NULL").get() as any;
    const archived = database.query("SELECT count(*) AS c FROM rooms WHERE archived = 1").get() as any;
    database.close();
    expect(total.c).toBe(66);
    expect(positioned.c).toBe(66);
    expect(demo.c).toBe(0);
    expect(seeded).toMatchObject({ c: 66, keys: 66 });
    expect(archived.c).toBe(0);
  });

  test("reports database-backed liveness and readiness", async () => {
    for (const path of ["/healthz", "/readyz"]) {
      const response = await fetch(base + path);
      expect(response.status).toBe(200);
      const body: any = await response.json();
      expect(body.ok).toBe(true);
      expect(body.database).toBe("ok");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    const api = await fetch(`${base}/api/health`);
    expect(api.status).toBe(200);
    expect((await api.json()).status).toBe("ok");
  });

  test("exposes metrics only with the configured bearer token", async () => {
    const withoutAuth = await fetch(`${base}/metrics`);
    expect(withoutAuth.status).toBe(401);
    const wrongAuth = await fetch(`${base}/metrics`, { headers: { authorization: "Bearer wrong-token" } });
    expect(wrongAuth.status).toBe(401);

    const response = await fetch(`${base}/metrics`, {
      headers: { authorization: "Bearer production-http-metrics-token-2026" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).toContain("tecstation_up 1");
    expect(text).toContain('tecstation_database_size_bytes{kind="main"}');
    expect(text).toContain("tecstation_sessions_active ");
    expect(text).toContain("tecstation_backup_verification_ok ");
    expect(text).toContain("tecstation_http_requests_total ");
    expect(text).toContain("tecstation_scheduler_running ");
  });

  test("sends the security policy on app and health responses", async () => {
    for (const path of ["/", "/healthz"]) {
      const response = await fetch(base + path);
      expect(response.status).toBe(200);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("content-security-policy")).toContain("script-src 'self'");
      expect(response.headers.get("content-security-policy")).toContain("object-src 'none'");
      expect(response.headers.get("content-security-policy")).toContain("frame-src 'self'");
      // Plain HTTP must not advertise HSTS.
      expect(response.headers.get("strict-transport-security")).toBeNull();
    }
  });

  test("blocks cross-origin state changes before authentication", async () => {
    const response = await fetch(`${base}/api/setup`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://evil.example" },
      body: "{}",
    });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("CROSS_ORIGIN");
  });

  test("rejects an Origin with a different scheme even on the same host", async () => {
    const response = await fetch(`${base}/api/setup`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base.replace("http://", "https://") },
      body: "{}",
    });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("CROSS_ORIGIN");
  });

  test("does not ship CSP-blocked inline event handlers", async () => {
    const response = await fetch(`${base}/js/app.js`);
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain("onclick=");
  });

  test("keeps the Lintorf baseline when demo data is purged", async () => {
    const headers = { "content-type": "application/json", origin: base };
    const setup = await fetch(`${base}/api/setup`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        username: "admin.lintorf",
        display_name: "Lintorf Admin",
        password: "TecStation2026!",
        school_name: "Schulzentrum Lintorf",
        timezone: "Europe/Berlin",
        load_demo: true,
      }),
    });
    expect(setup.status).toBe(200);
    const cookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
    expect(cookie).toContain("tec_session=");
    adminCookie = cookie ?? null;

    const afterLoad = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    expect((afterLoad.query("SELECT count(*) AS c FROM rooms WHERE building = ?").get("Schulzentrum Lintorf") as any).c).toBe(66);
    expect((afterLoad.query("SELECT count(*) AS c FROM rooms WHERE is_demo = 1").get() as any).c).toBe(8);
    const demoItem = afterLoad.query("SELECT id, created_at FROM items ORDER BY id LIMIT 1").get() as any;
    afterLoad.close();

    // Any record created after the demo seed must block the purge instead of being deleted.
    const mutate = new Database(join(dataDir, "tecstation.sqlite"));
    mutate.query("UPDATE items SET created_at = ? WHERE id = ?").run(Date.now() + 5000, demoItem.id);
    mutate.close();
    const blockedPurge = await fetch(`${base}/api/admin/demo/purge`, {
      method: "POST",
      headers: { ...headers, cookie },
      body: JSON.stringify({ confirm: "PURGE" }),
    });
    expect(blockedPurge.status).toBe(409);
    expect((await blockedPurge.json()).code).toBe("NON_DEMO_DATA");
    const restoreTime = new Database(join(dataDir, "tecstation.sqlite"));
    restoreTime.query("UPDATE items SET created_at = ? WHERE id = ?").run(demoItem.created_at, demoItem.id);
    restoreTime.close();

    const purge = await fetch(`${base}/api/admin/demo/purge`, {
      method: "POST",
      headers: { ...headers, cookie },
      body: JSON.stringify({ confirm: "PURGE" }),
    });
    expect(purge.status).toBe(200);

    const secondPurge = await fetch(`${base}/api/admin/demo/purge`, {
      method: "POST",
      headers: { ...headers, cookie },
      body: JSON.stringify({ confirm: "PURGE" }),
    });
    expect(secondPurge.status).toBe(409);
    expect((await secondPurge.json()).code).toBe("NO_DEMO_DATA");

    const afterPurge = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    expect((afterPurge.query("SELECT count(*) AS c FROM rooms WHERE building = ?").get("Schulzentrum Lintorf") as any).c).toBe(66);
    expect((afterPurge.query("SELECT count(*) AS c FROM rooms WHERE is_demo = 1").get() as any).c).toBe(0);
    expect((afterPurge.query("SELECT count(*) AS c FROM items").get() as any).c).toBe(0);
    afterPurge.close();

    const planResponse = await fetch(`${base}/api/facilities/plan`, { headers: { cookie } });
    expect(planResponse.status).toBe(200);
    const plan = await planResponse.json();
    expect(plan.plans).toHaveLength(4);
    const baselineRooms = plan.rooms.filter((room: any) => room.building === "Schulzentrum Lintorf");
    expect(baselineRooms).toHaveLength(66);
    expect(baselineRooms.every((room: any) => room.plan_x != null && room.plan_y != null)).toBe(true);
  });

  test("archives a baseline room, hides it from view-only users, and restores it", async () => {
    const database = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const room = database.query("SELECT id FROM rooms WHERE seed_key = 'lintorf:102'").get() as any;
    database.close();
    expect(room).not.toBeNull();
    const cookieHeader = adminCookie;
    if (!cookieHeader)
      throw new Error("admin session missing");

    const headers = { "content-type": "application/json", origin: base, cookie: cookieHeader };
    const response = await fetch(`${base}/api/rooms/${room.id}`, { method: "DELETE", headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, archived: true });

    const archivedDb = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const archived = archivedDb.query("SELECT archived, seed_key FROM rooms WHERE id = ?").get(room.id) as any;
    const count = archivedDb.query("SELECT count(*) AS c FROM rooms WHERE building = ?").get("Schulzentrum Lintorf") as any;
    archivedDb.close();
    expect(archived).toMatchObject({ archived: 1, seed_key: "lintorf:102" });
    expect(count.c).toBe(66);

    const planResponse = await fetch(`${base}/api/facilities/plan`, { headers: { cookie: cookieHeader } });
    expect(planResponse.status).toBe(200);
    const plan: any = await planResponse.json();
    expect(plan.rooms.some((entry: any) => entry.id === room.id)).toBe(false);

    const archivedListResponse = await fetch(`${base}/api/rooms`, { headers: { cookie: cookieHeader } });
    expect(archivedListResponse.status).toBe(200);
    const archivedList: any = await archivedListResponse.json();
    expect(archivedList.rooms.some((entry: any) => entry.id === room.id)).toBe(false);
    expect(archivedList.archived_rooms.find((entry: any) => entry.id === room.id)).toMatchObject({ seed_key: "lintorf:102" });

    const createViewer = await fetch(`${base}/api/admin/users`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        username: "archive.viewer",
        display_name: "Archive Viewer",
        role: "teacher",
        password: "ViewerArchive2026!",
        permissions: ["members.view"],
        must_change_password: false,
      }),
    });
    expect(createViewer.status).toBe(201);

    const viewerLogin = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ username: "archive.viewer", password: "ViewerArchive2026!" }),
    });
    expect(viewerLogin.status).toBe(200);
    const viewerCookie = viewerLogin.headers.get("set-cookie")?.split(";")[0] || "";
    expect(viewerCookie).not.toBe("");

    const viewerListResponse = await fetch(`${base}/api/rooms`, { headers: { cookie: viewerCookie } });
    expect(viewerListResponse.status).toBe(200);
    const viewerList: any = await viewerListResponse.json();
    expect(viewerList.archived_rooms).toEqual([]);
    expect(viewerList.rooms.some((entry: any) => entry.id === room.id)).toBe(false);

    const viewerDetailResponse = await fetch(`${base}/api/rooms/${room.id}`, { headers: { cookie: viewerCookie } });
    expect(viewerDetailResponse.status).toBe(200);
    const viewerDetail: any = await viewerDetailResponse.json();
    expect(viewerDetail.room.archived).toBe(1);

    const restoreResponse = await fetch(`${base}/api/rooms/${room.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ archived: 0 }),
    });
    expect(restoreResponse.status).toBe(200);

    const restoredListResponse = await fetch(`${base}/api/rooms`, { headers: { cookie: cookieHeader } });
    expect(restoredListResponse.status).toBe(200);
    const restoredList: any = await restoredListResponse.json();
    expect(restoredList.rooms.some((entry: any) => entry.id === room.id)).toBe(true);
    expect(restoredList.archived_rooms.some((entry: any) => entry.id === room.id)).toBe(false);

    const restoredPlanResponse = await fetch(`${base}/api/facilities/plan`, { headers: { cookie: cookieHeader } });
    expect(restoredPlanResponse.status).toBe(200);
    const restoredPlan: any = await restoredPlanResponse.json();
    expect(restoredPlan.rooms.some((entry: any) => entry.id === room.id)).toBe(true);
  });

  test("keeps devices linked to a room after it is renamed", async () => {
    const cookieHeader = adminCookie;
    if (!cookieHeader)
      throw new Error("admin session missing");
    const headers = { "content-type": "application/json", origin: base, cookie: cookieHeader };

    const readRoom = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const room = readRoom.query("SELECT id, name, building FROM rooms WHERE seed_key = 'lintorf:104'").get() as any;
    readRoom.close();
    expect(room).not.toBeNull();

    const storageResponse = await fetch(`${base}/api/inventory/storages`, {
      method: "POST",
      headers,
      body: JSON.stringify({ building: room.building, room: room.name, cabinet: "Test", shelf: "1" }),
    });
    expect(storageResponse.status).toBe(201);
    const storage = await storageResponse.json();
    expect(storage.room_id).toBe(room.id);

    const writeDb = new Database(join(dataDir, "tecstation.sqlite"));
    writeDb.query(
      `INSERT INTO items (id, inv_no, name, category, status, storage_id, created_at, updated_at)
       VALUES (?,?,?,?, 'available', ?, ?, ?)`
    ).run("test-item-104", "INV-TEST-104", "Testgerät 104", "Test", storage.id, Date.now(), Date.now());
    writeDb.close();

    const rename = await fetch(`${base}/api/rooms/${room.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ name: "104 Physik" }),
    });
    expect(rename.status).toBe(200);

    const after = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const renamedRoom = after.query("SELECT name FROM rooms WHERE id = ?").get(room.id) as any;
    const linkedStorage = after.query("SELECT room_id, room FROM storages WHERE id = ?").get(storage.id) as any;
    after.close();
    expect(renamedRoom.name).toBe("104 Physik");
    expect(linkedStorage).toMatchObject({ room_id: room.id, room: "104 Physik" });

    const detailResponse = await fetch(`${base}/api/rooms/${room.id}`, { headers: { cookie: cookieHeader } });
    expect(detailResponse.status).toBe(200);
    const detail: any = await detailResponse.json();
    expect(detail.items.some((item: any) => item.id === "test-item-104")).toBe(true);

    const listResponse = await fetch(`${base}/api/rooms`, { headers: { cookie: cookieHeader } });
    expect(listResponse.status).toBe(200);
    const list: any = await listResponse.json();
    expect(list.rooms.find((entry: any) => entry.id === room.id)?.item_count).toBe(1);
  });

  test("serves files only to people who may read the referenced record", async () => {
    const cookieHeader = adminCookie;
    if (!cookieHeader) throw new Error("admin session missing");
    const headers = { "content-type": "application/json", origin: base, cookie: cookieHeader };

    const createTeacher = await fetch(`${base}/api/admin/users`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        username: "file.teacher",
        display_name: "File Teacher",
        role: "teacher",
        password: "FileTeacher2026!",
        permissions: ["tickets.view"],
        must_change_password: false,
      }),
    });
    expect(createTeacher.status).toBe(201);
    const teacher = await createTeacher.json();
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ username: "file.teacher", password: "FileTeacher2026!" }),
    });
    expect(login.status).toBe(200);
    const teacherCookie = login.headers.get("set-cookie")?.split(";", 1)[0] || "";
    expect(teacherCookie).toContain("tec_session=");

    const db = new Database(join(dataDir, "tecstation.sqlite"));
    const admin = db.query("SELECT id FROM users WHERE username = 'admin.lintorf'").get() as any;
    expect(admin?.id).toBeTruthy();
    const uploadDir = join(dataDir, "uploads", "tickets");
    mkdirSync(uploadDir, { recursive: true });
    writeFileSync(join(uploadDir, "own-secret.txt"), "own-secret");
    writeFileSync(join(uploadDir, "foreign-secret.txt"), "foreign-secret");
    writeFileSync(join(dataDir, "vault.key"), "must-not-leak");
    const nowTs = Date.now();
    db.query(
      "INSERT INTO tickets (id, code, category, title, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)"
    ).run("file-ticket-own", "T-FILE-OWN", "other", "Own ticket", teacher.id, nowTs, nowTs);
    db.query(
      "INSERT INTO tickets (id, code, category, title, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)"
    ).run("file-ticket-foreign", "T-FILE-FOREIGN", "other", "Foreign ticket", admin.id, nowTs, nowTs);
    const insertAttachment = db.query(
      "INSERT INTO attachments (id, entity_type, entity_id, file, name, mime, size, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)"
    );
    insertAttachment.run("att-own", "ticket", "file-ticket-own", "uploads/tickets/own-secret.txt", "own.txt", "text/plain", 11, teacher.id, nowTs);
    insertAttachment.run("att-foreign", "ticket", "file-ticket-foreign", "uploads/tickets/foreign-secret.txt", "foreign.txt", "text/plain", 14, admin.id, nowTs);
    db.close();

    const teacherHeaders = { cookie: teacherCookie };
    const own = await fetch(`${base}/files/uploads/tickets/own-secret.txt`, { headers: teacherHeaders });
    expect(own.status).toBe(200);
    expect(await own.text()).toBe("own-secret");

    const foreign = await fetch(`${base}/files/uploads/tickets/foreign-secret.txt`, { headers: teacherHeaders });
    expect(foreign.status).toBe(404);

    const adminForeign = await fetch(`${base}/files/uploads/tickets/foreign-secret.txt`, { headers: { cookie: cookieHeader } });
    expect(adminForeign.status).toBe(200);
    expect(await adminForeign.text()).toBe("foreign-secret");

    for (const path of ["/files/tecstation.sqlite", "/files/vault.key", "/files/uploads/unknown.txt"]) {
      const response = await fetch(base + path, { headers: teacherHeaders });
      expect(response.status).toBe(404);
    }
  });

  test("protects expensive network tests and printer status from anonymous callers", async () => {
    const download = await fetch(`${base}/api/network/download?bytes=1000`);
    expect(download.status).toBe(401);
    const upload = await fetch(`${base}/api/network/upload`, { method: "POST", body: "x" });
    expect(upload.status).toBe(401);
    const printers = await fetch(`${base}/api/printers/public`);
    expect(printers.status).toBe(401);
  });

  test("does not let a network sample write into a foreign ticket", async () => {
    const cookieHeader = adminCookie;
    if (!cookieHeader) throw new Error("admin session missing");
    const adminHeaders = { "content-type": "application/json", origin: base, cookie: cookieHeader };
    const createUser = async (username: string, role: string, permissions: string[]) => {
      const response = await fetch(`${base}/api/admin/users`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          username,
          display_name: username,
          role,
          password: "NetworkSample2026!",
          permissions,
          must_change_password: false,
        }),
      });
      expect(response.status).toBe(201);
      return response.json();
    };
    const login = async (username: string) => {
      const response = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base },
        body: JSON.stringify({ username, password: "NetworkSample2026!" }),
      });
      expect(response.status).toBe(200);
      return response.headers.get("set-cookie")?.split(";", 1)[0] || "";
    };

    await createUser("network.owner", "teacher", ["tickets.view"]);
    await createUser("network.manager", "teacher", ["monitoring.view", "monitoring.manage"]);
    const ownerCookie = await login("network.owner");
    const managerCookie = await login("network.manager");

    const db = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const category = db.query("SELECT key FROM ticket_categories WHERE enabled = 1 AND requires_room = 0 AND auto_network_test = 0 LIMIT 1").get() as any;
    const networkCategory = db.query("SELECT key FROM ticket_categories WHERE enabled = 1 AND auto_network_test = 1 LIMIT 1").get() as any;
    const room = db.query("SELECT id FROM rooms WHERE archived = 0 LIMIT 1").get() as any;
    db.close();
    expect(category?.key).toBeTruthy();
    expect(networkCategory?.key).toBeTruthy();
    expect(room?.id).toBeTruthy();

    const created = await fetch(`${base}/api/tickets`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, cookie: ownerCookie },
      body: JSON.stringify({
        category: category.key,
        title: "Fremdes Netzwerk-Ticket",
        description: "Dieses Ticket gehört nicht dem Manager.",
        room_id: room.id,
        sample: JSON.stringify({ latency_ms: 1, download_mbps: 9999 }),
        sample_id: "injected-sample",
      }),
    });
    expect(created.status).toBe(201);
    const ticket = await created.json();

    const sample = await fetch(`${base}/api/network/samples`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, cookie: managerCookie },
      body: JSON.stringify({ room_id: room.id, ticket_id: ticket.id, latency_ms: 12 }),
    });
    expect(sample.status).toBe(404);

    const facilitySample = await fetch(`${base}/api/facilities/samples`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, cookie: managerCookie },
      body: JSON.stringify({ room_id: "does-not-exist", latency_ms: 12 }),
    });
    expect(facilitySample.status).toBe(404);

    const invalidMeasurement = await fetch(`${base}/api/facilities/samples`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, cookie: managerCookie },
      body: JSON.stringify({ room_id: room.id, latency_ms: -1 }),
    });
    expect(invalidMeasurement.status).toBe(400);

    const measured = await fetch(`${base}/api/tickets`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, cookie: ownerCookie },
      body: JSON.stringify({
        category: networkCategory.key,
        title: "WLAN im Klassenraum",
        description: "Die Verbindung bricht im Unterricht regelmäßig ab.",
        room_id: room.id,
        sample: JSON.stringify({ latency_ms: 7, jitter_ms: 1, down_mbps: 884, up_mbps: 120, loss_pct: 0 }),
      }),
    });
    expect(measured.status).toBe(201);
    const measuredTicket = await measured.json();

    const invalidAssignee = await fetch(`${base}/api/tickets/${measuredTicket.id}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ assigned_to: "does-not-exist" }),
    });
    expect(invalidAssignee.status).toBe(400);
    const invalidRoom = await fetch(`${base}/api/tickets/${measuredTicket.id}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ room_id: "does-not-exist" }),
    });
    expect(invalidRoom.status).toBe(400);

    const after = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const stored = after.query("SELECT network_sample_id FROM tickets WHERE id = ?").get(ticket.id) as any;
    const comments = after.query("SELECT count(*) AS c FROM comments WHERE entity_type = 'ticket' AND entity_id = ?").get(ticket.id) as any;
    const measuredStored = after.query("SELECT network_sample_id FROM tickets WHERE id = ?").get(measuredTicket.id) as any;
    const samples = after.query("SELECT id, room_id, source FROM network_samples").all() as any[];
    const sampleComments = after.query("SELECT count(*) AS c FROM comments WHERE entity_type = 'ticket' AND entity_id = ?").get(measuredTicket.id) as any;
    after.close();
    expect(stored.network_sample_id).toBeNull();
    expect(comments.c).toBe(0);
    expect(samples).toHaveLength(1);
    expect(measuredStored.network_sample_id).toBe(samples[0].id);
    expect(samples[0].room_id).toBe(room.id);
    expect(samples[0].source).toBe("ticket");
    expect(sampleComments.c).toBe(0);
  });

  test("keeps ticket rooms, measurements and outages consistent", async () => {
    const cookieHeader = adminCookie;
    if (!cookieHeader) throw new Error("admin session missing");
    const headers = { "content-type": "application/json", origin: base, cookie: cookieHeader };
    const db = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const room = db.query("SELECT id FROM rooms WHERE archived = 0 LIMIT 1").get() as any;
    const otherRoom = db.query("SELECT id FROM rooms WHERE archived = 0 AND id != ? LIMIT 1").get(room.id) as any;
    const freeCategory = db.query("SELECT key FROM ticket_categories WHERE enabled = 1 AND requires_room = 0 LIMIT 1").get() as any;
    const roomCategory = db.query("SELECT key FROM ticket_categories WHERE enabled = 1 AND requires_room = 1 LIMIT 1").get() as any;
    const networkCategory = db.query("SELECT key FROM ticket_categories WHERE enabled = 1 AND auto_network_test = 1 LIMIT 1").get() as any;
    db.close();
    expect(room?.id).toBeTruthy();
    expect(otherRoom?.id).toBeTruthy();
    expect(freeCategory?.key).toBeTruthy();
    expect(roomCategory?.key).toBeTruthy();
    expect(networkCategory?.key).toBeTruthy();

    const createTicket = async (body: Record<string, unknown>) => {
      const response = await fetch(`${base}/api/tickets`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title: "Konsistenzprüfung", description: "Prüft Raum- und Messbezug.", ...body }),
      });
      expect(response.status).toBe(201);
      return response.json();
    };

    const requiredTicket = await createTicket({ category: roomCategory.key, room_id: room.id });
    const removedRoom = await fetch(`${base}/api/tickets/${requiredTicket.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ room_id: null }),
    });
    expect(removedRoom.status).toBe(400);

    const freeTicket = await createTicket({ category: freeCategory.key });
    const changeToRoomCategory = await fetch(`${base}/api/tickets/${freeTicket.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ category: roomCategory.key }),
    });
    expect(changeToRoomCategory.status).toBe(400);

    const measuredTicket = await createTicket({ category: freeCategory.key, room_id: room.id });
    const mismatch = await fetch(`${base}/api/network/samples`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: otherRoom.id, ticket_id: measuredTicket.id, latency_ms: 12 }),
    });
    expect(mismatch.status).toBe(400);
    const matched = await fetch(`${base}/api/network/samples`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: room.id, ticket_id: measuredTicket.id, latency_ms: 12 }),
    });
    expect(matched.status).toBe(200);

    const moved = await fetch(`${base}/api/tickets/${measuredTicket.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ room_id: otherRoom.id }),
    });
    expect(moved.status).toBe(200);
    const afterMove = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const movedTicket = afterMove.query("SELECT network_sample_id FROM tickets WHERE id = ?").get(measuredTicket.id) as any;
    afterMove.close();
    expect(movedTicket.network_sample_id).toBeNull();

    const archivedRoom = await fetch(`${base}/api/rooms/${otherRoom.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ archived: 1 }),
    });
    expect(archivedRoom.status).toBe(200);
    const archivedSample = await fetch(`${base}/api/facilities/samples`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: otherRoom.id, latency_ms: 1 }),
    });
    expect(archivedSample.status).toBe(404);
    const archivedNetworkSample = await fetch(`${base}/api/network/samples`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: otherRoom.id, latency_ms: 1 }),
    });
    expect(archivedNetworkSample.status).toBe(404);
    const archivedOutage = await fetch(`${base}/api/facilities/outages`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: otherRoom.id, cause: "Test" }),
    });
    expect(archivedOutage.status).toBe(400);

    const emptySample = await fetch(`${base}/api/facilities/samples`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: room.id }),
    });
    expect(emptySample.status).toBe(400);
    const whitespaceSample = await fetch(`${base}/api/facilities/samples`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: room.id, latency_ms: " " }),
    });
    expect(whitespaceSample.status).toBe(400);
    const emptyNetworkSample = await fetch(`${base}/api/network/samples`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: room.id }),
    });
    expect(emptyNetworkSample.status).toBe(400);
    const arrayNetworkSample = await fetch(`${base}/api/network/samples`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: room.id, latency_ms: [] }),
    });
    expect(arrayNetworkSample.status).toBe(400);
    const ticketWithEmptySample = await createTicket({
      category: networkCategory.key,
      room_id: room.id,
      sample: "{}",
    });
    const emptyTicketDb = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const emptyTicketSample = emptyTicketDb.query("SELECT network_sample_id FROM tickets WHERE id = ?").get(ticketWithEmptySample.id) as any;
    emptyTicketDb.close();
    expect(emptyTicketSample.network_sample_id).toBeNull();
    const ticketWithWhitespaceSample = await createTicket({
      category: networkCategory.key,
      room_id: room.id,
      sample: JSON.stringify({ latency_ms: " " }),
    });
    const whitespaceTicketDb = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const whitespaceTicketSample = whitespaceTicketDb.query("SELECT network_sample_id FROM tickets WHERE id = ?").get(ticketWithWhitespaceSample.id) as any;
    whitespaceTicketDb.close();
    expect(whitespaceTicketSample.network_sample_id).toBeNull();

    const invalidStart = await fetch(`${base}/api/facilities/outages`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: room.id, started_at: "not-a-time" }),
    });
    expect(invalidStart.status).toBe(400);

    const createdOutage = await fetch(`${base}/api/facilities/outages`, {
      method: "POST",
      headers,
      body: JSON.stringify({ room_id: room.id, cause: "Konsistenzprüfung" }),
    });
    expect(createdOutage.status).toBe(201);
    const outage = await createdOutage.json();
    const whitespaceEnd = await fetch(`${base}/api/facilities/outages/${outage.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ ended_at: " " }),
    });
    expect(whitespaceEnd.status).toBe(400);
    const endBeforeStart = await fetch(`${base}/api/facilities/outages/${outage.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ ended_at: 1 }),
    });
    expect(endBeforeStart.status).toBe(400);
    const updatedOutage = await fetch(`${base}/api/facilities/outages/${outage.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ severity: "minor" }),
    });
    expect(updatedOutage.status).toBe(200);
    const openDb = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const openOutage = openDb.query("SELECT ended_at, severity FROM outages WHERE id = ?").get(outage.id) as any;
    openDb.close();
    expect(openOutage).toMatchObject({ ended_at: null, severity: "minor" });

    const closedOutage = await fetch(`${base}/api/facilities/outages/${outage.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ ended_at: Date.now() }),
    });
    expect(closedOutage.status).toBe(200);
    const closedDb = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    const closed = closedDb.query("SELECT ended_at FROM outages WHERE id = ?").get(outage.id) as any;
    closedDb.close();
    expect(closed.ended_at).not.toBeNull();
  });

  test("does not reveal whether a username has a passkey", async () => {
    const known = await fetch(`${base}/api/auth/webauthn/login-options`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ username: "admin.lintorf" }),
    });
    const unknown = await fetch(`${base}/api/auth/webauthn/login-options`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ username: "does.not.exist" }),
    });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    const knownBody: any = await known.json();
    const unknownBody: any = await unknown.json();
    expect(unknownBody.options.publicKey.allowCredentials).toEqual([]);
    expect(knownBody.options.publicKey).toHaveProperty("challenge");
  });

  test("keeps split event, task, shared and UI routes reachable", async () => {
    const cookie = adminCookie!;
    const jsonHeaders = { "content-type": "application/json", origin: base, cookie };
    const sharedResponse = await fetch(`${base}/shared/domain.js`);
    expect(sharedResponse.status).toBe(200);
    expect(await sharedResponse.text()).toContain("PRIORITY_LABELS");

    const eventsList = await fetch(`${base}/api/events`, { headers: { cookie } });
    expect(eventsList.status).toBe(200);
    const templates = await fetch(`${base}/api/event-templates`, { headers: { cookie } });
    expect(templates.status).toBe(200);

    const starts = Date.now() + 2 * 86400000;
    const createdEvent = await fetch(`${base}/api/events`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ title: "Schnittstellentest", starts_at: starts, ends_at: starts + 7200000, event_type: "concert", priority: "urgent" }),
    });
    expect(createdEvent.status).toBe(201);
    const event = await createdEvent.json();
    expect(event.id).toBeString();

    const eventDetail = await fetch(`${base}/api/events/${event.id}`, { headers: { cookie } });
    expect(eventDetail.status).toBe(200);
    const eventTask = await fetch(`${base}/api/events/${event.id}/tasks`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ title: "Aufgabe zur Veranstaltung", priority: "urgent" }),
    });
    expect(eventTask.status).toBe(201);
    const eventMaterial = await fetch(`${base}/api/events/${event.id}/materials`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ name: "Kabel", area: "ton", qty: 2 }),
    });
    expect(eventMaterial.status).toBe(201);
    const eventBudget = await fetch(`${base}/api/events/${event.id}/budget`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ label: "Miete", kind: "expense", amount_cents: 1000 }),
    });
    expect(eventBudget.status).toBe(201);

    const dashboard = await fetch(`${base}/api/tasks/dashboard`, { headers: { cookie } });
    expect(dashboard.status).toBe(200);
    const projects = await fetch(`${base}/api/tasks/projects`, { headers: { cookie } });
    expect(projects.status).toBe(200);
    const createdProject = await fetch(`${base}/api/tasks/projects`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ name: "Schnittstellenprojekt", key: "TEST" }),
    });
    expect(createdProject.status).toBe(201);
    const project = await createdProject.json();
    const projectDetail = await fetch(`${base}/api/tasks/projects/${project.id}`, { headers: { cookie } });
    expect(projectDetail.status).toBe(200);
    const createdTask = await fetch(`${base}/api/tasks`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ project_id: project.id, title: "Aufgabe aus Split", priority: "urgent" }),
    });
    expect(createdTask.status).toBe(201);
    const task = await createdTask.json();
    expect(task.task.priority).toBe("urgent");
    const tasksList = await fetch(`${base}/api/tasks?project=${project.id}`, { headers: { cookie } });
    expect(tasksList.status).toBe(200);
    expect((await tasksList.json()).tasks).toHaveLength(1);

    const deletedProject = await fetch(`${base}/api/tasks/projects/${project.id}`, { method: "DELETE", headers: jsonHeaders });
    expect(deletedProject.status).toBe(200);
    const deletedEvent = await fetch(`${base}/api/events/${event.id}`, { method: "DELETE", headers: jsonHeaders });
    expect(deletedEvent.status).toBe(200);
  });
});
