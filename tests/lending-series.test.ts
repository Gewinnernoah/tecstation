import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-lending-series-"));
const port = 27000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let teacherCookie = "";
let otherTeacherId = "";
let otherTeacherCookie = "";
let roomId = "";
let itemA = "";
let itemB = "";
let startsAt = 0;
let dueAt = 0;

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

async function createUser(username: string, role: string, password: string): Promise<string> {
  const created = await api("POST", "/api/admin/users", {
    username,
    display_name: username,
    role,
    password,
    must_change_password: false,
  });
  expect(created.status).toBe(201);
  return created.data.id;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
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
  const pixels = Buffer.alloc(width * height * 4);
  for (let x = 20; x <= width - 20; x += 1) {
    const y = Math.round(height * 0.75 - (x / (width - 1)) * height * 0.5);
    for (let thickness = -1; thickness <= 1; thickness += 1) {
      const py = y + thickness;
      if (py < 0 || py >= height) continue;
      const offset = (py * width + x) * 4;
      pixels[offset] = 10;
      pixels[offset + 1] = 20;
      pixels[offset + 2] = 15;
      pixels[offset + 3] = 255;
    }
  }
  const rowBytes = width * 4;
  const raw = Buffer.alloc((rowBytes + 1) * height);
  for (let y = 0; y < height; y += 1) raw.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), y * (rowBytes + 1) + 1);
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

function berlinParts(ts: number) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts: Record<string, string> = {};
  for (const part of fmt.formatToParts(new Date(ts))) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour === "24" ? "00" : parts.hour}:${parts.minute}`,
  };
}

function calendarDay(ts: number, timezone = "Europe/Berlin"): number {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const [year, month, day] = fmt.format(new Date(ts)).split("-").map(Number);
  return Date.UTC(year, month - 1, day);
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
      username: "series.admin",
      display_name: "Serien Admin",
      password: "SeriesAdmin2026!",
      school_name: "Serienschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    },
    null,
  );
  expect(setup.status).toBe(200);
  adminCookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(adminCookie).toContain("tec_session=");

  await createUser("series.teacher", "teacher", "SeriesTeacher2026!");
  otherTeacherId = await createUser("series.other", "teacher", "SeriesOther2026!");
  teacherCookie = await login("series.teacher", "SeriesTeacher2026!");
  otherTeacherCookie = await login("series.other", "SeriesOther2026!");

  const room = await api("POST", "/api/rooms", { name: "Serienraum", building: "Hauptbau", floor: "EG" });
  expect(room.status).toBe(201);
  roomId = room.data.id;
  const first = await api("POST", "/api/inventory/items", { name: "Serienprojektor", category: "Beamer" });
  const second = await api("POST", "/api/inventory/items", { name: "Serienlaptop", category: "Laptop" });
  expect(first.status).toBe(201);
  expect(second.status).toBe(201);
  itemA = first.data.item.id;
  itemB = second.data.item.id;

  const future = new Date(Date.now() + 2 * 86400000);
  future.setSeconds(0, 0);
  startsAt = future.getTime();
  dueAt = startsAt + 90 * 60000;
});

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already finished */
  }
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can briefly lock files */
  }
});

describe("lending series bookings", () => {
  test("checks weekly occurrences, creates linked requests and lets the owner cancel them", async () => {
    const unauthorized = await api("POST", "/api/lending/series/check", { item_ids: [itemA], starts_at: startsAt, due_at: dueAt, weeks: 3 }, null);
    expect(unauthorized.status).toBe(401);

    const invalidWeeks = await api("POST", "/api/lending/series/check", {
      item_ids: [itemA],
      starts_at: startsAt,
      due_at: dueAt,
      weeks: 1,
    }, teacherCookie);
    expect(invalidWeeks.status).toBe(400);
    expect(invalidWeeks.data.code).toBe("INVALID_WEEKS");

    const foreignTeacher = await api("POST", "/api/lending/series", {
      teacher_id: otherTeacherId,
      item_ids: [itemA],
      starts_at: startsAt,
      due_at: dueAt,
      weeks: 2,
    }, teacherCookie);
    expect(foreignTeacher.status).toBe(403);

    const longSeries = await api("POST", "/api/lending/series/check", {
      item_ids: [itemA],
      starts_at: startsAt,
      due_at: dueAt,
      weeks: 6,
    }, teacherCookie);
    expect(longSeries.status, JSON.stringify(longSeries.data)).toBe(200);
    expect(longSeries.data.ok).toBe(true);
    expect(longSeries.data.occurrences).toHaveLength(6);

    const payload = {
      item_ids: [itemA, itemB],
      room_id: roomId,
      starts_at: startsAt,
      due_at: dueAt,
      weeks: 3,
      purpose: "Physik 10a",
    };
    const check = await api("POST", "/api/lending/series/check", payload, teacherCookie);
    expect(check.status, JSON.stringify(check.data)).toBe(200);
    expect(check.data.ok).toBe(true);
    expect(check.data.occurrences).toHaveLength(3);
    expect(check.data.conflicts).toEqual([]);
    const firstLocal = berlinParts(check.data.occurrences[0].starts_at);
    for (const [index, occurrence] of check.data.occurrences.entries()) {
      expect(occurrence.ok).toBe(true);
      const local = berlinParts(occurrence.starts_at);
      expect(local.time).toBe(firstLocal.time);
      expect(calendarDay(occurrence.starts_at) - calendarDay(check.data.occurrences[0].starts_at)).toBe(index * 7 * 86400000);
      expect(occurrence.due_at - occurrence.starts_at).toBe(90 * 60000);
    }

    const created = await api("POST", "/api/lending/series", payload, teacherCookie);
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.ok).toBe(true);
    expect(created.data.count).toBe(3);
    expect(created.data.series.weeks).toBe(3);
    expect(created.data.series.teacher_id).toBeTruthy();
    expect(created.data.series.items.map((item: any) => item.id).sort()).toEqual([itemA, itemB].sort());
    expect(created.data.loans).toHaveLength(3);
    for (const [index, loan] of created.data.loans.entries()) {
      expect(loan.status).toBe("requested");
      expect(loan.series_id).toBe(created.data.series.id);
      expect(loan.purpose).toBe("Physik 10a");
      expect(loan.room_id).toBe(roomId);
      expect(loan.starts_at).toBe(check.data.occurrences[index].starts_at);
      expect(loan.due_at).toBe(check.data.occurrences[index].due_at);
    }

    const listed = await api("GET", "/api/lending/series", undefined, teacherCookie);
    expect(listed.status).toBe(200);
    expect(listed.data.series).toHaveLength(1);
    expect(listed.data.series[0].id).toBe(created.data.series.id);
    expect(listed.data.series[0].loans).toHaveLength(3);
    expect(listed.data.series[0].open_count).toBe(3);

    const otherList = await api("GET", "/api/lending/series", undefined, otherTeacherCookie);
    expect(otherList.status).toBe(200);
    expect(otherList.data.series).toHaveLength(0);
    const foreignCancel = await api("POST", `/api/lending/series/${created.data.series.id}/cancel`, {}, otherTeacherCookie);
    expect(foreignCancel.status).toBe(403);

    const missingReason = await api("POST", `/api/lending/series/${created.data.series.id}/cancel`, {}, teacherCookie);
    expect(missingReason.status).toBe(400);
    expect(missingReason.data.code).toBe("REASON_REQUIRED");

    const cancelled = await api("POST", `/api/lending/series/${created.data.series.id}/cancel`, { reason: "Unterrichtsreihe entfällt" }, teacherCookie);
    expect(cancelled.status, JSON.stringify(cancelled.data)).toBe(200);
    expect(cancelled.data.cancelled).toBe(3);
    for (const loan of created.data.loans) {
      const detail = await api("GET", `/api/lending/loans/${loan.id}`, undefined, teacherCookie);
      expect(detail.status).toBe(200);
      expect(detail.data.loan.status).toBe("cancelled");
      expect(detail.data.loan.cancel_reason).toBe("Unterrichtsreihe entfällt");
      expect(detail.data.loan.cancelled_by_name).toBeTruthy();
      expect(detail.data.loan.cancelled_at).toBeGreaterThan(0);
    }
    const again = await api("POST", `/api/lending/series/${created.data.series.id}/cancel`, { reason: "Nochmal" }, teacherCookie);
    expect(again.status).toBe(409);
    expect(again.data.code).toBe("NO_OPEN_OCCURRENCES");
  }, 30000);

  test("reports the conflicting week and inserts nothing when any occurrence is blocked", async () => {
    const basePayload = {
      item_ids: [itemA],
      room_id: roomId,
      starts_at: startsAt,
      due_at: dueAt,
      weeks: 3,
    };
    const beforeCheck = await api("POST", "/api/lending/series/check", basePayload, teacherCookie);
    expect(beforeCheck.status).toBe(200);
    expect(beforeCheck.data.ok).toBe(true);
    const middle = beforeCheck.data.occurrences[1];

    const blocking = await api("POST", "/api/lending/loans", {
      items: [itemA],
      starts_at: middle.starts_at,
      due_at: middle.due_at,
      auto_approve: true,
      purpose: "Blockierender Einzeltermin",
    });
    expect(blocking.status, JSON.stringify(blocking.data)).toBe(201);
    expect(blocking.data.loan.status).toBe("approved");

    const check = await api("POST", "/api/lending/series/check", basePayload, teacherCookie);
    expect(check.status).toBe(200);
    expect(check.data.ok).toBe(false);
    expect(check.data.occurrences.map((entry: any) => entry.ok)).toEqual([true, false, true]);
    expect(check.data.conflicts.length).toBeGreaterThan(0);
    expect(check.data.conflicts.every((conflict: any) => conflict.week === 2)).toBe(true);
    expect(check.data.conflicts.some((conflict: any) => conflict.kind === "loan" && conflict.id === blocking.data.loan.id)).toBe(true);

    const beforeSeries = await api("GET", "/api/lending/series", undefined, teacherCookie);
    const beforeLoans = await api("GET", "/api/lending/loans?limit=200", undefined, teacherCookie);
    const rejected = await api("POST", "/api/lending/series", basePayload, teacherCookie);
    expect(rejected.status).toBe(409);
    expect(rejected.data.code).toBe("DOUBLE_BOOKED");
    expect(rejected.data.details.occurrences.map((entry: any) => entry.ok)).toEqual([true, false, true]);
    expect(rejected.data.details.conflicts.some((conflict: any) => conflict.week === 2)).toBe(true);

    const afterSeries = await api("GET", "/api/lending/series", undefined, teacherCookie);
    const afterLoans = await api("GET", "/api/lending/loans?limit=200", undefined, teacherCookie);
    expect(afterSeries.data.series.length).toBe(beforeSeries.data.series.length);
    expect(afterLoans.data.total).toBe(beforeLoans.data.total);
  }, 30000);

  test("administrators can book a series directly and an issued occurrence blocks cancellation", async () => {
    const payload = {
      item_ids: [itemB],
      starts_at: startsAt,
      due_at: dueAt,
      weeks: 2,
      auto_approve: true,
    };
    const created = await api("POST", "/api/lending/series", payload, adminCookie);
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.loans).toHaveLength(2);
    expect(created.data.loans.every((loan: any) => loan.status === "approved")).toBe(true);

    const firstLoan = created.data.loans[0];
    const issued = await api("POST", `/api/lending/loans/${firstLoan.id}/issue`, {
      due_at: firstLoan.due_at,
      override_reason: "Serientest",
      condition_out: "good",
      signature: signatureDataUrl(),
    });
    expect(issued.status, JSON.stringify(issued.data)).toBe(200);

    const cancel = await api("POST", `/api/lending/series/${created.data.series.id}/cancel`, { reason: "Serie wird nicht mehr benötigt" }, adminCookie);
    expect(cancel.status).toBe(409);
    expect(cancel.data.code).toBe("SERIES_IN_PROGRESS");
    const unchanged = await api("GET", `/api/lending/loans/${firstLoan.id}`, undefined, adminCookie);
    expect(unchanged.data.loan.status).toBe("issued");
  }, 30000);
});
