import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-audit-report-"));
const port = 36000 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let viewerCookie = "";
let auditOnlyCookie = "";

type ApiResult = { status: number; data: any; headers: Headers };

async function api(method: string, path: string, body?: any, cookie: string | null = adminCookie): Promise<ApiResult> {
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
  expect(result.status, JSON.stringify(result.data)).toBe(200);
  const cookie = result.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(cookie).toContain("tec_session=");
  return cookie;
}

async function createUser(username: string, role: string, permissions: string[] = []): Promise<void> {
  const created = await api("POST", "/api/admin/users", {
    username,
    display_name: username,
    role,
    password: "AuditReport2026!",
    permissions,
    must_change_password: false,
  });
  expect(created.status, JSON.stringify(created.data)).toBe(201);
}

async function createStorage(body: Record<string, any>): Promise<string> {
  const created = await api("POST", "/api/inventory/storages", body);
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  return created.data.id;
}

async function createItem(body: Record<string, any>): Promise<string> {
  const created = await api("POST", "/api/inventory/items", { category: "Beamer", ...body });
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  return created.data.item.id;
}

function csvLines(data: any): string[] {
  return String(data).replace(/^\uFEFF/, "").split("\r\n");
}

const REPORT_HEADER = [
  "Art",
  "Inventarnummer",
  "Scan-Code",
  "Bezeichnung",
  "Kategorie",
  "Erwarteter Lagerort",
  "Aktueller Lagerort",
  "Status",
  "Wert in EUR",
  "Hinweis",
].join(";");

let storageA = "";
let storageB = "";
let storageClean = "";
let auditId = "";
let cleanAuditId = "";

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
      username: "audit.admin",
      display_name: "Audit Admin",
      password: "AuditAdmin2026!",
      school_name: "Auditschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    },
    null,
  );
  expect(setup.status).toBe(200);
  adminCookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(adminCookie).toContain("tec_session=");

  await createUser("audit.viewer", "teacher");
  viewerCookie = await login("audit.viewer", "AuditReport2026!");
  await createUser("audit.only", "teacher", ["inventory.audit"]);
  auditOnlyCookie = await login("audit.only", "AuditReport2026!");

  storageA = await createStorage({
    building: "Hauptgebäude",
    room: "TEC",
    cabinet: "Schrank A",
    shelf: "Regal 1",
    code: "AUDIT-A",
  });
  storageB = await createStorage({
    building: "Nebengebäude",
    room: "Lager",
    cabinet: "Schrank B",
    shelf: "Regal 2",
    code: "AUDIT-B",
  });
  storageClean = await createStorage({
    building: "Außenlager",
    room: "Container",
    cabinet: "Schrank C",
    shelf: "Regal 3",
    code: "AUDIT-C",
  });

  await createItem({
    name: "Fehlender Projektor",
    inv_no: "INV-MISS-1",
    value_cents: 129900,
    storage_id: storageA,
  });
  await createItem({
    name: "Gefundener Beamer",
    inv_no: "INV-FOUND-1",
    value_cents: 50000,
    storage_id: storageA,
  });
  await createItem({
    name: "=Fremdgerät",
    category: "Adapter",
    inv_no: "INV-EXTRA-1",
    value_cents: 2500,
    storage_id: storageB,
  });
  await createItem({
    name: "Sauberer Beamer",
    inv_no: "INV-CLEAN-1",
    value_cents: 42000,
    storage_id: storageClean,
  });

  const started = await api("POST", "/api/inventory/audits", { storage_id: storageA });
  expect(started.status, JSON.stringify(started.data)).toBe(201);
  auditId = started.data.audit.id;
  expect((await api("POST", `/api/inventory/audits/${auditId}/scan`, { code: "INV-FOUND-1" })).status).toBe(200);
  expect((await api("POST", `/api/inventory/audits/${auditId}/scan`, { code: "INV-EXTRA-1" })).status).toBe(200);
  const unknown = await api("POST", `/api/inventory/audits/${auditId}/scan`, { code: "FREMD-CODE-99" });
  expect(unknown.status).toBe(200);
  expect(unknown.data.unexpected).toBe(true);

  const cleanStarted = await api("POST", "/api/inventory/audits", { storage_id: storageClean });
  expect(cleanStarted.status, JSON.stringify(cleanStarted.data)).toBe(201);
  cleanAuditId = cleanStarted.data.audit.id;
  expect((await api("POST", `/api/inventory/audits/${cleanAuditId}/scan`, { code: "INV-CLEAN-1" })).status).toBe(200);
  expect((await api("POST", `/api/inventory/audits/${cleanAuditId}/finish`, {})).status).toBe(200);
});

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already ended */
  }
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can hold files briefly */
  }
});

describe("inventory audit reports", () => {
  test("provides report details with starter, scope and storage labels", async () => {
    const repeated = await api("POST", `/api/inventory/audits/${auditId}/scan`, { code: "fremd-code-99" });
    expect(repeated.status).toBe(200);
    expect(repeated.data.unexpected).toBe(true);

    const detail = await api("GET", `/api/inventory/audits/${auditId}`);
    expect(detail.status).toBe(200);
    expect(detail.data.audit.started_by_name).toBe("Audit Admin");
    expect(detail.data.audit.storage_filter_label).toBe("Hauptgebäude · TEC · Schrank A · Regal 1");
    expect(detail.data.audit.status).toBe("running");
    expect(detail.data.missing).toHaveLength(1);
    expect(detail.data.missing[0]).toMatchObject({
      inv_no: "INV-MISS-1",
      item_name: "Fehlender Projektor",
      expected_storage_label: "Hauptgebäude · TEC · Schrank A · Regal 1",
      current_storage_label: "Hauptgebäude · TEC · Schrank A · Regal 1",
      item_status: "available",
      value_cents: 129900,
    });
    expect(detail.data.unexpected).toHaveLength(2);
    const outside = detail.data.unexpected.find((entry: any) => entry.item_id);
    expect(outside).toMatchObject({
      inv_no: "INV-EXTRA-1",
      item_name: "=Fremdgerät",
      current_storage_label: "Nebengebäude · Lager · Schrank B · Regal 2",
    });
    const unknown = detail.data.unexpected.find((entry: any) => !entry.item_id);
    expect(unknown.code).toBe("FREMD-CODE-99");
    expect(detail.data.unexpected).toHaveLength(2);
    expect(detail.data.report).toHaveLength(3);
    expect(detail.data.report.filter((entry: any) => entry.kind === "unknown")).toHaveLength(1);
    expect(detail.data.report.find((entry: any) => entry.kind === "missing")).toMatchObject({
      inv_no: "INV-MISS-1",
      expected_storage_label: "Hauptgebäude · TEC · Schrank A · Regal 1",
      current_storage_label: "Hauptgebäude · TEC · Schrank A · Regal 1",
      status: "Verfügbar",
      value_eur: "1299.00",
      hint: "Noch nicht gescannt",
    });
    expect(detail.data.report.find((entry: any) => entry.kind === "unexpected")).toMatchObject({
      report_type: "Unerwartet",
      inv_no: "INV-EXTRA-1",
      scan_code: "INV-EXTRA-1",
      name: "=Fremdgerät",
      current_storage_label: "Nebengebäude · Lager · Schrank B · Regal 2",
      status: "Verfügbar",
      value_eur: "25.00",
      hint: "Nicht im erwarteten Bestand (Lagerort-Filter)",
    });
  });

  test("exports missing, unexpected and unknown devices as a safe CSV report", async () => {
    const running = await api("GET", `/api/inventory/audits/${auditId}/export.csv`);
    expect(running.status).toBe(200);
    expect(String(running.headers.get("content-type"))).toContain("text/csv");
    expect(String(running.headers.get("content-disposition"))).toContain(
      `attachment; filename="inventur-${auditId.slice(0, 8)}.csv"`,
    );
    const runningLines = csvLines(running.data);
    expect(runningLines[0]).toBe(REPORT_HEADER);
    const runningMissing = runningLines.find((line) => line.startsWith("Fehlt;"));
    expect(runningMissing?.split(";")).toEqual([
      "Fehlt",
      "INV-MISS-1",
      "",
      "Fehlender Projektor",
      "Beamer",
      "Hauptgebäude · TEC · Schrank A · Regal 1",
      "Hauptgebäude · TEC · Schrank A · Regal 1",
      "Verfügbar",
      "1299.00",
      "Noch nicht gescannt",
    ]);

    const finished = await api("POST", `/api/inventory/audits/${auditId}/finish`, { notes: "Bitte <prüfen>" });
    expect(finished.status).toBe(200);
    const finishedDetail = await api("GET", `/api/inventory/audits/${auditId}`);
    expect(finishedDetail.data.audit.missing_count).toBe(1);
    expect(finishedDetail.data.audit.unexpected_count).toBe(2);
    expect(finishedDetail.data.report.find((entry: any) => entry.kind === "missing")?.hint).toBe("Nicht gescannt");

    const exported = await api("GET", `/api/inventory/audits/${auditId}/export.csv`);
    expect(exported.status).toBe(200);
    const lines = csvLines(exported.data);
    expect(lines[0]).toBe(REPORT_HEADER);
    expect(lines).toHaveLength(4);

    const missingRow = lines.find((line) => line.startsWith("Fehlt;"));
    expect(missingRow?.split(";")).toEqual([
      "Fehlt",
      "INV-MISS-1",
      "",
      "Fehlender Projektor",
      "Beamer",
      "Hauptgebäude · TEC · Schrank A · Regal 1",
      "Hauptgebäude · TEC · Schrank A · Regal 1",
      "Verfügbar",
      "1299.00",
      "Nicht gescannt",
    ]);

    const unexpectedRow = lines.find((line) => line.startsWith("Unerwartet;"));
    expect(unexpectedRow?.split(";")).toEqual([
      "Unerwartet",
      "INV-EXTRA-1",
      "INV-EXTRA-1",
      "'=Fremdgerät",
      "Adapter",
      "",
      "Nebengebäude · Lager · Schrank B · Regal 2",
      "Verfügbar",
      "25.00",
      "Nicht im erwarteten Bestand (Lagerort-Filter)",
    ]);

    const unknownRow = lines.find((line) => line.startsWith("Unbekannter Code;"));
    expect(unknownRow?.split(";")).toEqual([
      "Unbekannter Code",
      "",
      "FREMD-CODE-99",
      "Unbekannter Code",
      "",
      "",
      "",
      "",
      "",
      "Kein Gerät mit diesem Code im Inventar",
    ]);
  });

  test("keeps headers for a clean audit and enforces roles and export permission", async () => {
    const clean = await api("GET", `/api/inventory/audits/${cleanAuditId}/export.csv`);
    expect(clean.status).toBe(200);
    const cleanLines = csvLines(clean.data);
    expect(cleanLines).toHaveLength(1);
    expect(cleanLines[0]).toBe(REPORT_HEADER);

    expect((await api("GET", `/api/inventory/audits/${auditId}`, undefined, null)).status).toBe(401);
    expect((await api("GET", `/api/inventory/audits/${auditId}/export.csv`, undefined, null)).status).toBe(401);
    expect((await api("GET", `/api/inventory/audits/${auditId}`, undefined, viewerCookie)).status).toBe(403);
    expect((await api("GET", `/api/inventory/audits/${auditId}/export.csv`, undefined, viewerCookie)).status).toBe(403);

    expect((await api("GET", `/api/inventory/audits/${auditId}`, undefined, auditOnlyCookie)).status).toBe(200);
    const forbidden = await api("GET", `/api/inventory/audits/${auditId}/export.csv`, undefined, auditOnlyCookie);
    expect(forbidden.status).toBe(403);
    expect(forbidden.data.code).toBe("FORBIDDEN");

    const missingAudit = await api("GET", "/api/inventory/audits/does-not-exist/export.csv");
    expect(missingAudit.status).toBe(404);
  });
});
