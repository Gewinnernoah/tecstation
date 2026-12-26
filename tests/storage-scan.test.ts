import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-storage-scan-"));
const port = 31000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let teacherCookie = "";
let studentCookie = "";
let teacherId = "";
let storageA = "";
let storageB = "";
let storageAux = "";
let storageAmbiguous = "";
let itemId = "";
let archivedItemId = "";
let borrowedItemId = "";
let reservedItemId = "";

type ApiResult = { status: number; data: any; headers: Headers };

async function api(
  method: string,
  path: string,
  body?: any,
  cookie: string | null = adminCookie,
): Promise<ApiResult> {
  const headers: Record<string, string> = { origin: base };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") || contentType.includes("+json")
    ? await response.json()
    : await response.text();
  return { status: response.status, data, headers: response.headers };
}

async function login(username: string, password: string): Promise<string> {
  const result = await api("POST", "/api/auth/login", { username, password }, null);
  expect(result.status).toBe(200);
  const cookie = result.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(cookie).toContain("tec_session=");
  return cookie;
}

async function createUser(username: string, role: string): Promise<string> {
  const created = await api("POST", "/api/admin/users", {
    username,
    display_name: username,
    role,
    password: "StorageScan2026!",
    must_change_password: false,
  });
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  return created.data.id;
}

async function createStorage(body: Record<string, any>): Promise<string> {
  const created = await api("POST", "/api/inventory/storages", body);
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  return created.data.id;
}

async function createItem(name: string, storageId?: string): Promise<string> {
  const created = await api("POST", "/api/inventory/items", {
    name,
    category: "Beamer",
    ...(storageId ? { storage_id: storageId } : {}),
  });
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  return created.data.item.id;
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
  const setup = await api(
    "POST",
    "/api/setup",
    {
      username: "scan.admin",
      display_name: "Scan Admin",
      password: "StorageAdmin2026!",
      school_name: "Scanschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    },
    null,
  );
  expect(setup.status).toBe(200);
  adminCookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(adminCookie).toContain("tec_session=");

  teacherId = await createUser("scan.teacher", "teacher");
  await createUser("scan.student", "student");
  teacherCookie = await login("scan.teacher", "StorageScan2026!");
  studentCookie = await login("scan.student", "StorageScan2026!");

  storageA = await createStorage({
    building: "Hauptgebäude",
    room: "TEC",
    cabinet: "Schrank B3",
    shelf: "Regal 2",
    code: "REGAL-A",
  });
  storageB = await createStorage({
    building: "Nebengebäude",
    room: "Lager",
    cabinet: "Schrank C1",
    shelf: "Regal 5",
    code: "REGAL-B",
  });
  storageAux = await createStorage({
    building: "Außenlager",
    room: "Container",
    cabinet: "Schrank A",
    shelf: "Regal 1",
    code: "REGAL-AUX",
  });
  await createStorage({
    building: "Hauptgebäude",
    room: "TEC",
    cabinet: "Schrank D1",
    shelf: "Regal 9",
    code: "DOPPELT",
  });
  storageAmbiguous = await createStorage({
    building: "Nebengebäude",
    room: "Lager",
    cabinet: "Schrank D2",
    shelf: "Regal 9",
    code: "DOPPELT",
  });
  itemId = await createItem("Scanprojektor", storageA);
});

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already stopped */
  }
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can hold files briefly */
  }
});

describe("storage label scanning and relocation", () => {
  test("renders storage QR codes and printable shelf labels", async () => {
    const qr = await api("GET", `/api/inventory/storages/${storageA}/qr.svg`, undefined, null);
    expect(qr.status).toBe(401);

    const svg = await api("GET", `/api/inventory/storages/${storageA}/qr.svg`, undefined, studentCookie);
    expect(svg.status).toBe(200);
    expect(svg.headers.get("content-type")).toContain("image/svg+xml");
    expect(String(svg.data)).toContain("<svg");

    const missingSvg = await api("GET", "/api/inventory/storages/does-not-exist/qr.svg", undefined, adminCookie);
    expect(missingSvg.status).toBe(404);

    const noIds = await api("GET", "/api/inventory/storage-labels", undefined, adminCookie);
    expect(noIds.status).toBe(400);
    expect(noIds.data.code).toBe("NO_IDS");

    const labels = await api(
      "GET",
      `/api/inventory/storage-labels?ids=${encodeURIComponent(`${storageB},${storageA}`)}`,
      undefined,
      adminCookie,
    );
    expect(labels.status).toBe(200);
    expect(labels.data.school).toBe("Scanschule");
    expect(labels.data.labels).toHaveLength(2);
    expect(labels.data.labels[0].id).toBe(storageB);
    expect(labels.data.labels[0].qr_payload).toBe(`TEC:STORAGE:${storageB}`);
    expect(labels.data.labels[0].qr_svg).toContain("<svg");
    expect(labels.data.labels[0].label).toContain("Schrank C1");
    expect(labels.data.labels[0].label).toContain("Regal 5");
    expect(labels.data.labels[1].id).toBe(storageA);

    const list = await api("GET", "/api/inventory/storages", undefined, adminCookie);
    expect(list.status).toBe(200);
    const row = list.data.storages.find((entry: any) => entry.id === storageA);
    expect(row.qr_payload).toBe(`TEC:STORAGE:${storageA}`);
    expect(row.label).toContain("Hauptgebäude");
  });

  test("resolves shelf labels by QR payload, id and unambiguous code", async () => {
    const byQr = await api(
      "GET",
      `/api/inventory/storages/lookup?code=${encodeURIComponent(`TEC:STORAGE:${storageA}`)}`,
      undefined,
      teacherCookie,
    );
    expect(byQr.status).toBe(200);
    expect(byQr.data.storage.id).toBe(storageA);
    expect(byQr.data.storage.label).toContain("Regal 2");
    expect(byQr.data.code).toBe(`TEC:STORAGE:${storageA}`);

    const lowerCaseQr = await api(
      "GET",
      `/api/inventory/storages/lookup?code=${encodeURIComponent(`tec:storage:${storageA}`)}`,
      undefined,
      studentCookie,
    );
    expect(lowerCaseQr.status).toBe(200);
    expect(lowerCaseQr.data.storage.id).toBe(storageA);

    const byId = await api(
      "GET",
      `/api/inventory/storages/lookup?code=${encodeURIComponent(storageAux)}`,
      undefined,
      adminCookie,
    );
    expect(byId.status).toBe(200);
    expect(byId.data.storage.id).toBe(storageAux);

    const byCode = await api(
      "GET",
      "/api/inventory/storages/lookup?code=regal-a",
      undefined,
      adminCookie,
    );
    expect(byCode.status).toBe(200);
    expect(byCode.data.storage.id).toBe(storageA);

    const ambiguous = await api("GET", "/api/inventory/storages/lookup?code=DOPPELT", undefined, adminCookie);
    expect(ambiguous.status).toBe(409);
    expect(ambiguous.data.code).toBe("AMBIGUOUS_STORAGE");
    expect(ambiguous.data.error).toContain("Mehrere Lagerorte");

    const unknown = await api(
      "GET",
      "/api/inventory/storages/lookup?code=TEC:STORAGE:missing",
      undefined,
      adminCookie,
    );
    expect(unknown.status).toBe(404);
    expect(unknown.data.code).toBe("NOT_FOUND");

    const empty = await api("GET", "/api/inventory/storages/lookup?code=", undefined, adminCookie);
    expect(empty.status).toBe(400);
    expect(empty.data.code).toBe("NO_CODE");
  });

  test("relocates a scanned device, logs history and rejects invalid or unchanged moves", async () => {
    const unauthorized = await api(
      "POST",
      `/api/inventory/items/${itemId}/relocate`,
      { storage_code: `TEC:STORAGE:${storageB}` },
      null,
    );
    expect(unauthorized.status).toBe(401);

    const forbidden = await api(
      "POST",
      `/api/inventory/items/${itemId}/relocate`,
      { storage_code: `TEC:STORAGE:${storageB}` },
      studentCookie,
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.data.code).toBe("FORBIDDEN");

    const missingStorage = await api("POST", `/api/inventory/items/${itemId}/relocate`, {}, adminCookie);
    expect(missingStorage.status).toBe(400);
    expect(missingStorage.data.code).toBe("NO_STORAGE");

    const unknownStorage = await api(
      "POST",
      `/api/inventory/items/${itemId}/relocate`,
      { storage_code: "TEC:STORAGE:missing" },
      adminCookie,
    );
    expect(unknownStorage.status).toBe(404);
    expect(unknownStorage.data.code).toBe("NOT_FOUND");

    const unknownItem = await api(
      "POST",
      "/api/inventory/items/missing/relocate",
      { storage_code: `TEC:STORAGE:${storageB}` },
      adminCookie,
    );
    expect(unknownItem.status).toBe(404);

    const before = await api("GET", `/api/inventory/items/${itemId}`, undefined, adminCookie);
    expect(before.data.item.storage_id).toBe(storageA);

    const moved = await api(
      "POST",
      `/api/inventory/items/${itemId}/relocate`,
      { storage_code: `TEC:STORAGE:${storageB}` },
      adminCookie,
    );
    expect(moved.status, JSON.stringify(moved.data)).toBe(200);
    expect(moved.data.ok).toBe(true);
    expect(moved.data.unchanged).toBe(false);
    expect(moved.data.item.storage_id).toBe(storageB);
    expect(moved.data.item.storage_label).toContain("Nebengebäude");
    expect(moved.data.storage.id).toBe(storageB);
    expect(moved.data.storage.label).toContain("Schrank C1");

    const after = await api("GET", `/api/inventory/items/${itemId}`, undefined, adminCookie);
    expect(after.data.item.storage_id).toBe(storageB);
    const event = after.data.events.find((entry: any) => entry.title === "Standort geändert (Scan)");
    expect(event).toBeTruthy();
    expect(event.kind).toBe("updated");
    expect(event.body).toContain("Hauptgebäude");
    expect(event.body).toContain("Nebengebäude");
    expect(event.user_name).toBe("Scan Admin");
    const eventsBefore = after.data.events.length;

    const audit = await api("GET", "/api/admin/audit?limit=200", undefined, adminCookie);
    const relocated = audit.data.audit.filter(
      (entry: any) => entry.action === "item.relocated" && entry.entity_id === itemId,
    );
    expect(relocated).toHaveLength(1);
    expect(relocated[0].details).toMatchObject({
      from_storage_id: storageA,
      to_storage_id: storageB,
      via: "scan",
    });

    const unchanged = await api(
      "POST",
      `/api/inventory/items/${itemId}/relocate`,
      { storage_code: storageB },
      adminCookie,
    );
    expect(unchanged.status).toBe(200);
    expect(unchanged.data.unchanged).toBe(true);
    expect(unchanged.data.item.storage_id).toBe(storageB);
    const afterUnchanged = await api("GET", `/api/inventory/items/${itemId}`, undefined, adminCookie);
    expect(afterUnchanged.data.events).toHaveLength(eventsBefore);
    const auditAfterUnchanged = await api("GET", "/api/admin/audit?limit=200", undefined, adminCookie);
    expect(
      auditAfterUnchanged.data.audit.filter(
        (entry: any) => entry.action === "item.relocated" && entry.entity_id === itemId,
      ),
    ).toHaveLength(1);
  });

  test("blocks relocation of archived, borrowed and reserved devices", async () => {
    archivedItemId = await createItem("Archivierter Projektor", storageA);
    const archive = await api(
      "PATCH",
      "/api/inventory/items/bulk",
      { ids: [archivedItemId], archived: true },
      adminCookie,
    );
    expect(archive.status, JSON.stringify(archive.data)).toBe(200);
    const archived = await api(
      "POST",
      `/api/inventory/items/${archivedItemId}/relocate`,
      { storage_code: `TEC:STORAGE:${storageB}` },
      adminCookie,
    );
    expect(archived.status).toBe(409);
    expect(archived.data.code).toBe("ITEM_ARCHIVED");

    borrowedItemId = await createItem("Ausgeliehener Projektor", storageA);
    const status = await api(
      "POST",
      `/api/inventory/items/${borrowedItemId}/status`,
      { status: "borrowed" },
      adminCookie,
    );
    expect(status.status).toBe(200);
    const borrowed = await api(
      "POST",
      `/api/inventory/items/${borrowedItemId}/relocate`,
      { storage_code: `TEC:STORAGE:${storageB}` },
      adminCookie,
    );
    expect(borrowed.status).toBe(409);
    expect(borrowed.data.code).toBe("ITEM_ON_LOAN");
    const borrowedDetail = await api("GET", `/api/inventory/items/${borrowedItemId}`, undefined, adminCookie);
    expect(borrowedDetail.data.item.storage_id).toBe(storageA);

    reservedItemId = await createItem("Reservierter Projektor", storageA);
    const start = Date.now() + 3600000;
    const loan = await api(
      "POST",
      "/api/lending/loans",
      {
        items: [reservedItemId],
        teacher_id: teacherId,
        starts_at: start,
        due_at: start + 3600000,
        auto_approve: true,
      },
      adminCookie,
    );
    expect(loan.status, JSON.stringify(loan.data)).toBe(201);
    expect(loan.data.loan.status).toBe("approved");
    const reserved = await api(
      "POST",
      `/api/inventory/items/${reservedItemId}/relocate`,
      { storage_code: `TEC:STORAGE:${storageB}` },
      adminCookie,
    );
    expect(reserved.status).toBe(409);
    expect(reserved.data.code).toBe("ITEM_ON_LOAN");
    expect(reserved.data.error).toContain(loan.data.loan.code);
    const reservedDetail = await api("GET", `/api/inventory/items/${reservedItemId}`, undefined, adminCookie);
    expect(reservedDetail.data.item.storage_id).toBe(storageA);
    expect(storageAmbiguous).toBeTruthy();
  });

  test("offers the relocation workflow and shelf label printing in the UI", () => {
    const scanSource = readFileSync(join(root, "src/web/js/views/mobile-scan.js"), "utf8");
    expect(scanSource).toContain("Standortwechsel");
    expect(scanSource).toContain("/relocate");
    expect(scanSource).toContain("Schritt 2 von 2");
    expect(scanSource).toContain("inventory.manage");
    const mapSource = readFileSync(join(root, "src/web/js/views/inventory-map.js"), "utf8");
    expect(mapSource).toContain("data-print-storage");
    expect(mapSource).toContain("printStorageLabels");
    const sharedSource = readFileSync(join(root, "src/web/js/views/shared.js"), "utf8");
    expect(sharedSource).toContain("async function printStorageLabels");
    expect(sharedSource).toContain("/api/inventory/storage-labels");
  });

  test("creates storages from a selected room with cabinet and free compartment id", async () => {
    const room = await api("POST", "/api/rooms", { name: "TEC-Raum 103", number: "103", building: "Hauptgebäude" }, adminCookie);
    expect(room.status, JSON.stringify(room.data)).toBe(201);

    const invalid = await api("POST", "/api/inventory/storages", { room_id: "missing-room" }, adminCookie);
    expect(invalid.status).toBe(400);
    expect(invalid.data.code).toBe("INVALID_ROOM");

    const created = await api(
      "POST",
      "/api/inventory/storages",
      { room_id: room.data.id, cabinet: "Schrank B3", compartment: "a2" },
      adminCookie,
    );
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.room_id).toBe(room.data.id);
    expect(created.data.label).toContain("Hauptgebäude");
    expect(created.data.label).toContain("TEC-Raum 103");
    expect(created.data.label).toContain("Schrank B3");
    expect(created.data.label).toContain("a2");

    const list = await api("GET", "/api/inventory/storages", undefined, adminCookie);
    const row = list.data.storages.find((entry: any) => entry.id === created.data.id);
    expect(row.room_id).toBe(room.data.id);
    expect(row.building).toBe("Hauptgebäude");
    expect(row.room).toBe("TEC-Raum 103");
    expect(row.cabinet).toBe("Schrank B3");
    expect(row.compartment).toBe("a2");
    expect(row.label).toContain("a2");

    const patched = await api("PATCH", `/api/inventory/storages/${created.data.id}`, { compartment: "b7" }, adminCookie);
    expect(patched.status, JSON.stringify(patched.data)).toBe(200);
    expect(patched.data.label).toContain("b7");
    const after = await api("GET", "/api/inventory/storages", undefined, adminCookie);
    const updated = after.data.storages.find((entry: any) => entry.id === created.data.id);
    expect(updated.compartment).toBe("b7");
    expect(updated.cabinet).toBe("Schrank B3");
    expect(updated.room_id).toBe(room.data.id);
  });
});
