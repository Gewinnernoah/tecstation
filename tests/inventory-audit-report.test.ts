import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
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

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let value = n;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let value = 0xffffffff;
  for (const byte of data) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length, 0);
  header.write(type, 4, "ascii");
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), data])), 0);
  return Buffer.concat([header, data, checksum]);
}

function signatureDataUrl(offset = 0): string {
  const width = 120;
  const height = 60;
  const pixels = Buffer.alloc(width * height * 4);
  const paint = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = (y * width + x) * 4;
    pixels[index] = 10;
    pixels[index + 1] = 20;
    pixels[index + 2] = 15;
    pixels[index + 3] = 255;
  };
  for (let x = 10; x < width - 10; x++) {
    const y = Math.round(45 - ((x + offset) % 60) / 2);
    for (let thickness = -1; thickness <= 1; thickness++) paint(x, y + thickness);
  }
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) pixels.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

const SIGNATURE = signatureDataUrl(0);
const SIGNATURE_NEW = signatureDataUrl(17);

const REPORT_HEADER = [
  "Art",
  "Inventarnummer",
  "Scan-Code",
  "Bezeichnung",
  "Kategorie",
  "Erwarteter Lagerort",
  "Aktueller Lagerort",
  "Status",
  "Hinweis",
].join(";");

let storageA = "";
let storageB = "";
let storageClean = "";
let storageRoom = "";
let auditId = "";
let cleanAuditId = "";
let noteAuditId = "";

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
  const cleanWithoutSignature = await api("POST", `/api/inventory/audits/${cleanAuditId}/finish`, {});
  expect(cleanWithoutSignature.status).toBe(400);
  expect(cleanWithoutSignature.data.code).toBe("SIGNATURE_REQUIRED");
  const cleanFinished = await api("POST", `/api/inventory/audits/${cleanAuditId}/finish`, { signature: SIGNATURE });
  expect(cleanFinished.status, JSON.stringify(cleanFinished.data)).toBe(200);

  const room = await api("POST", "/api/rooms", { name: "Medienlabor", number: "103", building: "Hauptgebäude" });
  expect(room.status, JSON.stringify(room.data)).toBe(201);
  storageRoom = await createStorage({
    building: "Hauptgebäude",
    room: "Medienlabor",
    cabinet: "Schrank D",
    code: "AUDIT-D",
  });
  await createItem({ name: "Raum-Beamer", inv_no: "INV-ROOM-1", storage_id: storageRoom });
  const noteStarted = await api("POST", "/api/inventory/audits", { start_note: "R103" });
  expect(noteStarted.status, JSON.stringify(noteStarted.data)).toBe(201);
  noteAuditId = noteStarted.data.audit.id;
  expect(noteStarted.data.audit.start_note).toBe("R103");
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
    expect(detail.data.audit.signature_png).toBeNull();
    expect(detail.data.report).toEqual([]);
    expect(detail.data.missing).toHaveLength(1);
    expect(detail.data.missing[0]).toMatchObject({
      inv_no: "INV-MISS-1",
      item_name: "Fehlender Projektor",
      expected_storage_label: "Hauptgebäude · TEC · Schrank A · Regal 1",
      current_storage_label: "Hauptgebäude · TEC · Schrank A · Regal 1",
      item_status: "available",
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
    expect(detail.data.report).toEqual([]);
    expect(detail.data.missing[0].value_eur).toBeUndefined();
    expect(detail.data.risk).toBeUndefined();
    expect(detail.data.missing_value_cents).toBeUndefined();
  });

  test("starts an audit from a room number or free text and stores its compartment", async () => {
    const detail = await api("GET", `/api/inventory/audits/${noteAuditId}`);
    expect(detail.status).toBe(200);
    expect(detail.data.audit.start_note).toBe("R103");
    expect(detail.data.audit.storage_filter_label).toBe("R103");
    expect(detail.data.audit.expected_count).toBe(1);
    expect(detail.data.entries[0].item_name).toBe("Raum-Beamer");
    expect(detail.data.entries[0].expected_storage_label).toBe("Hauptgebäude · Medienlabor · Schrank D");

    const plainNumber = await api("POST", "/api/inventory/audits", { start_note: "103" });
    expect(plainNumber.status, JSON.stringify(plainNumber.data)).toBe(201);
    expect(plainNumber.data.audit.expected_count).toBe(1);

    const textMatch = await api("POST", "/api/inventory/audits", { start_note: "Medienlabor" });
    expect(textMatch.status, JSON.stringify(textMatch.data)).toBe(201);
    expect(textMatch.data.audit.expected_count).toBe(1);

    const nothing = await api("POST", "/api/inventory/audits", { start_note: "Gibt es nicht" });
    expect(nothing.status).toBe(400);
    expect(nothing.data.code).toBe("NOTHING_TO_AUDIT");
  });

  test("only exports the report after finishing with a signature", async () => {
    const running = await api("GET", `/api/inventory/audits/${auditId}/export.csv`);
    expect(running.status).toBe(409);
    expect(running.data.code).toBe("REPORT_NOT_READY");

    const runningSignature = await api("PATCH", `/api/inventory/audits/${auditId}/signature`, { signature: SIGNATURE });
    expect(runningSignature.status).toBe(409);
    expect(runningSignature.data.code).toBe("AUDIT_NOT_FINISHED");

    const emptySignature = await api("POST", `/api/inventory/audits/${auditId}/finish`, { signature: "data:image/png;base64,AAAA" });
    expect(emptySignature.status).toBe(400);

    const finished = await api("POST", `/api/inventory/audits/${auditId}/finish`, {
      notes: "Bitte <prüfen>",
      signature: SIGNATURE,
    });
    expect(finished.status, JSON.stringify(finished.data)).toBe(200);
    expect(finished.data.risk).toBeUndefined();

    const finishedDetail = await api("GET", `/api/inventory/audits/${auditId}`);
    expect(finishedDetail.data.audit.missing_count).toBe(1);
    expect(finishedDetail.data.audit.unexpected_count).toBe(2);
    expect(finishedDetail.data.audit.signature_png).toBe(SIGNATURE);
    expect(finishedDetail.data.audit.signed_by_name).toBe("Audit Admin");
    expect(typeof finishedDetail.data.audit.signed_at).toBe("number");
    expect(finishedDetail.data.report).toHaveLength(3);
    expect(finishedDetail.data.report.filter((entry: any) => entry.kind === "unknown")).toHaveLength(1);
    expect(finishedDetail.data.report.find((entry: any) => entry.kind === "missing")).toMatchObject({
      inv_no: "INV-MISS-1",
      expected_storage_label: "Hauptgebäude · TEC · Schrank A · Regal 1",
      current_storage_label: "Hauptgebäude · TEC · Schrank A · Regal 1",
      status: "Verfügbar",
      hint: "Nicht gescannt",
    });
    expect(finishedDetail.data.report.find((entry: any) => entry.kind === "missing")?.value_eur).toBeUndefined();
    expect(finishedDetail.data.report.find((entry: any) => entry.kind === "unexpected")).toMatchObject({
      report_type: "Unerwartet",
      inv_no: "INV-EXTRA-1",
      scan_code: "INV-EXTRA-1",
      name: "=Fremdgerät",
      current_storage_label: "Nebengebäude · Lager · Schrank B · Regal 2",
      status: "Verfügbar",
      hint: "Nicht im erwarteten Bestand (Lagerort-Filter)",
    });

    const signed = await api("PATCH", `/api/inventory/audits/${auditId}/signature`, { signature: SIGNATURE_NEW });
    expect(signed.status, JSON.stringify(signed.data)).toBe(200);
    expect(signed.data.audit.signature_png).toBe(SIGNATURE_NEW);
    expect(signed.data.audit.signed_by_name).toBe("Audit Admin");

    const exported = await api("GET", `/api/inventory/audits/${auditId}/export.csv`);
    expect(exported.status).toBe(200);
    expect(String(exported.headers.get("content-type"))).toContain("text/csv");
    expect(String(exported.headers.get("content-disposition"))).toContain(
      `attachment; filename="inventur-${auditId.slice(0, 8)}.csv"`,
    );
    const lines = csvLines(exported.data);
    expect(lines[0]).toBe(REPORT_HEADER);
    expect(lines).toHaveLength(4);
    expect(lines.join("\n")).not.toContain("Wert");
    expect(lines.join("\n")).not.toContain("1299");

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
