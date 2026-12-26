import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { autoReturnDueInfo, zonedTimeToUtc, type ScheduleSettings } from "../src/server/time";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Teachers can extend their own issued loans while devices are free and report
 * individual devices of a set as returned. The lending team confirms each
 * partial return; the loan closes when the last device is confirmed.
 */

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-loan-self-service-"));
const port = 28000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let staffCookie = "";
let teacherCookie = "";
let teacher2Cookie = "";
let teacherId = "";
let teacher2Id = "";

type ApiResult = { status: number; data: any; headers: Headers };

async function api(method: string, path: string, body?: any, cookie = adminCookie): Promise<ApiResult> {
  const headers: Record<string, string> = { origin: base };
  if (cookie) headers.cookie = cookie;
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

async function login(username: string, password: string): Promise<string> {
  const result = await api("POST", "/api/auth/login", { username, password }, "");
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
    password: "SelfService2026!",
    must_change_password: false,
  });
  expect(created.status).toBe(201);
  return created.data.id;
}

async function createItem(name: string): Promise<string> {
  const created = await api("POST", "/api/inventory/items", { name, category: "Testgerät" });
  expect(created.status).toBe(201);
  return created.data.item.id;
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

function signatureDataUrl(): string {
  const width = 320;
  const height = 120;
  const channels = 4;
  const pixels = Buffer.alloc(width * height * channels);
  for (let x = 20; x <= width - 20; x++) {
    const y = Math.round(height * 0.75 - (x / (width - 1)) * height * 0.5);
    for (let thickness = -1; thickness <= 1; thickness++) {
      const offset = ((y + thickness) * width + x) * 4;
      pixels[offset] = 10;
      pixels[offset + 1] = 20;
      pixels[offset + 2] = 15;
      pixels[offset + 3] = 255;
    }
  }
  const rowBytes = width * channels;
  const raw = Buffer.alloc((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (rowBytes + 1)] = 0;
    pixels.copy(raw, y * (rowBytes + 1) + 1, y * rowBytes, (y + 1) * rowBytes);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

async function issuedLoan(itemIds: string[], ownerId: string, dueAt: number): Promise<any> {
  const starts = Date.now();
  const created = await api("POST", "/api/lending/loans", {
    items: itemIds,
    teacher_id: ownerId,
    starts_at: starts,
    due_at: dueAt,
    auto_approve: true,
  });
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  expect(created.data.loan.status).toBe("approved");
  const loanId = created.data.loan.id;
  const issued = await api("POST", `/api/lending/loans/${loanId}/issue`, {
    override_reason: "Test",
    condition_out: "good",
    signature: signatureDataUrl(),
  });
  expect(issued.status, JSON.stringify(issued.data)).toBe(200);
  expect(issued.data.loan.status).toBe("issued");
  return issued.data.loan;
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
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* starting */
    }
    await Bun.sleep(150);
  }
  const setup = await api("POST", "/api/setup", {
    username: "loan.admin",
    display_name: "Loan Admin",
    password: "SelfService2026!",
    school_name: "Testschule",
    timezone: "Europe/Berlin",
    load_demo: false,
  });
  expect(setup.status).toBe(200);
  adminCookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(adminCookie).toContain("tec_session=");
  teacherId = await createUser("loan.teacher", "teacher");
  teacher2Id = await createUser("loan.other", "teacher");
  await createUser("loan.staff", "staff");
  teacherCookie = await login("loan.teacher", "SelfService2026!");
  teacher2Cookie = await login("loan.other", "SelfService2026!");
  staffCookie = await login("loan.staff", "SelfService2026!");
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
    /* Windows can briefly lock files */
  }
});

describe("loan self-service", () => {
  test("automatic return time uses the next big break or the following school day", () => {
    const schedule: ScheduleSettings = {
      timezone: "Europe/Berlin",
      school_days: [1, 2, 3, 4, 5],
      pickup_in_breaks_only: false,
      break_grace_minutes: 0,
      day_start: "08:00",
      day_end: "15:00",
      lesson_presets: [],
      periods: [
        { key: "p1", label: "1. Stunde", start: "08:00", end: "08:45" },
        { key: "b1", label: "Kleine Pause", start: "08:45", end: "08:55", break: true },
        { key: "p2", label: "2. Stunde", start: "08:55", end: "09:40" },
        { key: "b2", label: "Große Pause", start: "09:40", end: "10:00", break: true },
        { key: "p3", label: "3. Stunde", start: "10:00", end: "10:45" },
      ],
    };
    const mondayMorning = zonedTimeToUtc(2026, 3, 2, 9, 0, "Europe/Berlin");
    const breakInfo = autoReturnDueInfo(mondayMorning, schedule);
    expect(breakInfo.kind).toBe("big_break");
    expect(breakInfo.due_at).toBe(zonedTimeToUtc(2026, 3, 2, 10, 0, "Europe/Berlin"));

    const mondayNoon = zonedTimeToUtc(2026, 3, 2, 11, 0, "Europe/Berlin");
    const nextDayInfo = autoReturnDueInfo(mondayNoon, schedule);
    expect(nextDayInfo.kind).toBe("next_day");
    expect(nextDayInfo.due_at).toBe(zonedTimeToUtc(2026, 3, 3, 10, 0, "Europe/Berlin"));

    const fridayNoon = zonedTimeToUtc(2026, 3, 6, 11, 0, "Europe/Berlin");
    const mondayInfo = autoReturnDueInfo(fridayNoon, schedule);
    expect(mondayInfo.kind).toBe("next_day");
    expect(mondayInfo.due_at).toBe(zonedTimeToUtc(2026, 3, 9, 10, 0, "Europe/Berlin"));

    const withoutBreaks: ScheduleSettings = { ...schedule, periods: schedule.periods.filter((period) => !period.break) };
    const fallback = autoReturnDueInfo(mondayNoon, withoutBreaks);
    expect(fallback.kind).toBe("next_day");
    expect(fallback.due_at).toBe(zonedTimeToUtc(2026, 3, 3, 11, 0, "Europe/Berlin"));
  });

  test("quick lending without a return time uses the automatic return time", async () => {
    const itemAuto = await createItem("Auto-Rückgabe-Gerät");
    const starts = Date.now();
    const created = await api("POST", "/api/lending/loans", {
      items: [itemAuto],
      teacher_id: teacherId,
      starts_at: starts,
      auto_approve: true,
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.loan.status).toBe("approved");
    expect(created.data.loan.due_at).toBeGreaterThan(starts + 15 * 60000);
    const auto = await api("GET", "/api/lending/auto-due", undefined, staffCookie);
    expect(auto.status).toBe(200);
    expect(["big_break", "next_day"]).toContain(auto.data.kind);
    expect(auto.data.due_at).toBeGreaterThan(Date.now());
    expect(auto.data.label).toBeTruthy();
  });

  test("teachers extend their own issued loan only while devices are free", async () => {
    const itemA = await createItem("Verlängerungsgerät");
    const due = Date.now() + 3600000;
    const loan = await issuedLoan([itemA], teacherId, due);

    const extended = await api("POST", `/api/lending/loans/${loan.id}/extend`, { due_at: due + 3600000 }, teacherCookie);
    expect(extended.status, JSON.stringify(extended.data)).toBe(200);
    expect(extended.data.loan.due_at).toBe(due + 3600000);
    expect(extended.data.loan.status).toBe("issued");

    const createdConflict = await api("POST", "/api/lending/loans", {
      items: [itemA],
      teacher_id: teacher2Id,
      starts_at: due + 5400000,
      due_at: due + 9000000,
      auto_approve: true,
    });
    expect(createdConflict.status, JSON.stringify(createdConflict.data)).toBe(201);

    const blocked = await api("POST", `/api/lending/loans/${loan.id}/extend`, { due_at: due + 10800000 }, teacherCookie);
    expect(blocked.status).toBe(409);
    expect(blocked.data.code).toBe("DOUBLE_BOOKED");
    expect((await api("GET", `/api/lending/loans/${loan.id}`, undefined, teacherCookie)).data.loan.due_at).toBe(due + 3600000);

    const foreign = await api("POST", `/api/lending/loans/${loan.id}/extend`, { due_at: due + 7200000 }, teacher2Cookie);
    expect(foreign.status).toBe(403);

    const earlier = await api("POST", `/api/lending/loans/${loan.id}/extend`, { due_at: due }, teacherCookie);
    expect(earlier.status).toBe(400);
    expect(earlier.data.code).toBe("INVALID_DUE");

    const byMinutes = await api("POST", `/api/lending/loans/${loan.id}/extend`, { minutes: 30 }, teacherCookie);
    expect(byMinutes.status).toBe(200);
    expect(byMinutes.data.loan.due_at).toBe(due + 3600000 + 1800000);
  });

  test("partial set returns are reported by the owner and confirmed by staff", async () => {
    const itemC = await createItem("Set-Gerät C");
    const itemD = await createItem("Set-Gerät D");
    const due = Date.now() + 7200000;
    const loan = await issuedLoan([itemC, itemD], teacherId, due);
    const itemByItemId = new Map<string, any>((loan.items || []).map((item: any) => [String(item.id), item] as [string, any]));
    const loanItemC = itemByItemId.get(itemC)?.loan_item_id;
    const loanItemD = itemByItemId.get(itemD)?.loan_item_id;
    expect(loanItemC).toBeTruthy();
    expect(loanItemD).toBeTruthy();

    const requested = await api(
      "POST",
      `/api/lending/loans/${loan.id}/items/${loanItemC}/return-request`,
      { note: "Im Fachraum abgegeben" },
      teacherCookie,
    );
    expect(requested.status, JSON.stringify(requested.data)).toBe(200);
    const pendingC = requested.data.loan.items.find((item: any) => item.loan_item_id === loanItemC);
    expect(pendingC.return_requested_at).toBeGreaterThan(0);
    expect(pendingC.return_request_note).toBe("Im Fachraum abgegeben");
    expect(pendingC.returned).toBe(0);
    expect(requested.data.loan.status).toBe("issued");

    const duplicate = await api(
      "POST",
      `/api/lending/loans/${loan.id}/items/${loanItemC}/return-request`,
      {},
      teacherCookie,
    );
    expect(duplicate.status).toBe(409);
    expect(duplicate.data.code).toBe("RETURN_PENDING");

    const blockedExtension = await api("POST", `/api/lending/loans/${loan.id}/extend`, { due_at: due + 3600000 }, teacherCookie);
    expect(blockedExtension.status).toBe(409);
    expect(blockedExtension.data.code).toBe("RETURN_PENDING");

    const foreignRequest = await api(
      "POST",
      `/api/lending/loans/${loan.id}/items/${loanItemD}/return-request`,
      {},
      teacher2Cookie,
    );
    expect(foreignRequest.status).toBe(403);

    const selfConfirm = await api(
      "POST",
      `/api/lending/loans/${loan.id}/items/${loanItemC}/return-confirm`,
      { condition_in: "good" },
      teacherCookie,
    );
    expect(selfConfirm.status).toBe(403);

    const noRequest = await api(
      "POST",
      `/api/lending/loans/${loan.id}/items/${loanItemD}/return-confirm`,
      { condition_in: "good" },
      staffCookie,
    );
    expect(noRequest.status).toBe(409);
    expect(noRequest.data.code).toBe("NO_RETURN_REQUEST");

    const missingCondition = await api(
      "POST",
      `/api/lending/loans/${loan.id}/items/${loanItemC}/return-confirm`,
      {},
      staffCookie,
    );
    expect(missingCondition.status).toBe(400);
    expect(missingCondition.data.code).toBe("MISSING_CONDITION");

    const confirmedC = await api(
      "POST",
      `/api/lending/loans/${loan.id}/items/${loanItemC}/return-confirm`,
      { condition_in: "good", note: "Vollständig" },
      staffCookie,
    );
    expect(confirmedC.status, JSON.stringify(confirmedC.data)).toBe(200);
    expect(confirmedC.data.loan.status).toBe("issued");
    const returnedC = confirmedC.data.loan.items.find((item: any) => item.loan_item_id === loanItemC);
    const openD = confirmedC.data.loan.items.find((item: any) => item.loan_item_id === loanItemD);
    expect(returnedC.returned).toBe(1);
    expect(returnedC.status).toBe("available");
    expect(returnedC.return_confirmed_by_name).toBe("loan.staff");
    expect(openD.returned).toBe(0);

    const requestedD = await api(
      "POST",
      `/api/lending/loans/${loan.id}/items/${loanItemD}/return-request`,
      {},
      teacherCookie,
    );
    expect(requestedD.status).toBe(200);
    const confirmedD = await api(
      "POST",
      `/api/lending/loans/${loan.id}/items/${loanItemD}/return-confirm`,
      { condition_in: "worn", note: "Gebrauchsspuren" },
      staffCookie,
    );
    expect(confirmedD.status, JSON.stringify(confirmedD.data)).toBe(200);
    expect(confirmedD.data.loan.status).toBe("returned");
    expect(confirmedD.data.loan.returned_by_name).toBe("loan.staff");
    expect(confirmedD.data.loan.items.every((item: any) => item.returned === 1)).toBe(true);
    expect(confirmedD.data.loan.items.find((item: any) => item.loan_item_id === loanItemD).condition_in).toBe("worn");
    expect(confirmedD.data.loan.items.find((item: any) => item.loan_item_id === loanItemD).status).toBe("available");

    const extendReturned = await api("POST", `/api/lending/loans/${loan.id}/extend`, { minutes: 60 }, teacherCookie);
    expect(extendReturned.status).toBe(409);
    expect(extendReturned.data.code).toBe("INVALID_STATE");
  });

  test("reservations can only be cancelled with a reason and store it", async () => {
    const itemF = await createItem("Storno-Gerät");
    const starts = Date.now() + 3600000;
    const created = await api("POST", "/api/lending/loans", {
      items: [itemF],
      teacher_id: teacherId,
      starts_at: starts,
      due_at: starts + 3600000,
      auto_approve: true,
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    const loanId = created.data.loan.id;

    const missing = await api("POST", `/api/lending/loans/${loanId}/cancel`, {}, teacherCookie);
    expect(missing.status).toBe(400);
    expect(missing.data.code).toBe("REASON_REQUIRED");
    const tooShort = await api("POST", `/api/lending/loans/${loanId}/cancel`, { reason: " x " }, teacherCookie);
    expect(tooShort.status).toBe(400);
    expect(tooShort.data.code).toBe("REASON_REQUIRED");
    expect((await api("GET", `/api/lending/loans/${loanId}`, undefined, teacherCookie)).data.loan.status).toBe("approved");

    const foreign = await api("POST", `/api/lending/loans/${loanId}/cancel`, { reason: "Fremder Storno" }, teacher2Cookie);
    expect(foreign.status).toBe(403);

    const cancelled = await api("POST", `/api/lending/loans/${loanId}/cancel`, { reason: "Raumwechsel, Gerät nicht benötigt" }, teacherCookie);
    expect(cancelled.status, JSON.stringify(cancelled.data)).toBe(200);
    const detail = await api("GET", `/api/lending/loans/${loanId}`, undefined, teacherCookie);
    expect(detail.data.loan.status).toBe("cancelled");
    expect(detail.data.loan.cancel_reason).toBe("Raumwechsel, Gerät nicht benötigt");
    expect(detail.data.loan.cancelled_by_name).toBe("loan.teacher");
    expect(detail.data.loan.cancelled_at).toBeGreaterThan(0);

    const again = await api("POST", `/api/lending/loans/${loanId}/cancel`, { reason: "Nochmal stornieren" }, teacherCookie);
    expect(again.status).toBe(409);
    expect(again.data.code).toBe("ALREADY_CANCELLED");
  });

  test("the complete return flow still works after partial returns", async () => {
    const itemE = await createItem("Vollrückgabe-Gerät");
    const due = Date.now() + 3600000;
    const loan = await issuedLoan([itemE], teacherId, due);
    const returned = await api("POST", `/api/lending/loans/${loan.id}/return`, {
      override_reason: "Test",
      condition_in: "good",
      signature: signatureDataUrl(),
    });
    expect(returned.status, JSON.stringify(returned.data)).toBe(200);
    expect(returned.data.loan.status).toBe("returned");
    expect(returned.data.loan.items[0].returned).toBe(1);
    expect(returned.data.loan.items[0].return_confirmed_by_name).toBeTruthy();
    const repeated = await api("POST", `/api/lending/loans/${loan.id}/return`, {
      override_reason: "Test",
      condition_in: "good",
      signature: signatureDataUrl(),
    });
    expect(repeated.status).toBe(409);
  });
});
