import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inspectSignatureDataUrl } from "../src/server/signature";

/**
 * Signatures confirm a handover or return, but must never be stored. These
 * tests cover blank-image rejection, absent database/file writes, blocked
 * legacy files and the receipt/Beleg remaining available.
 */

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-signatures-"));
const port = 27000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let teacherId = "";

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

function signaturePng({
  ink = true,
  white = false,
  dot = false,
  width = 320,
  height = 120,
  filter = 0,
}: {
  ink?: boolean;
  white?: boolean;
  dot?: boolean;
  width?: number;
  height?: number;
  filter?: 0 | 1 | 2;
} = {}): Buffer {
  const channels = 4;
  const pixels = Buffer.alloc(width * height * channels);
  if (white) {
    for (let index = 0; index < width * height; index++) {
      const offset = index * 4;
      pixels[offset] = 255;
      pixels[offset + 1] = 255;
      pixels[offset + 2] = 255;
      pixels[offset + 3] = 255;
    }
  }
  const paint = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const offset = (y * width + x) * 4;
    pixels[offset] = 10;
    pixels[offset + 1] = 20;
    pixels[offset + 2] = 15;
    pixels[offset + 3] = 255;
  };
  if (ink) {
    for (let x = 20; x <= width - 20; x++) {
      const y = Math.round(height * 0.75 - (x / (width - 1)) * height * 0.5);
      for (let thickness = -1; thickness <= 1; thickness++) paint(x, y + thickness);
    }
  } else if (dot) {
    paint(40, 40);
  }
  const rowBytes = width * channels;
  const stride = rowBytes + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = filter;
    const rowStart = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const value = pixels[rowStart + x];
      const left = x >= channels ? pixels[rowStart + x - channels] : 0;
      const up = y > 0 ? pixels[rowStart - rowBytes + x] : 0;
      const predicted = filter === 1 ? left : filter === 2 ? up : 0;
      raw[y * stride + 1 + x] = (value - predicted) & 0xff;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function dataUrl(png: Buffer): string {
  return `data:image/png;base64,${png.toString("base64")}`;
}

function storedSignatureFiles(): string[] {
  try {
    return readdirSync(join(dataDir, "signatures"));
  } catch {
    return [];
  }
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
  const setup = await api("POST", "/api/setup", {
    username: "signature.admin",
    display_name: "Signature Admin",
    password: "SignatureTest2026!",
    school_name: "Testschule",
    timezone: "Europe/Berlin",
    load_demo: false,
  });
  expect(setup.status).toBe(200);
  adminCookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(adminCookie).toContain("tec_session=");
  const teacher = await api("POST", "/api/admin/users", {
    username: "signature.teacher",
    display_name: "Signature Teacher",
    role: "teacher",
    password: "SignatureTest2026!",
    must_change_password: false,
  });
  expect(teacher.status).toBe(201);
  teacherId = teacher.data.id;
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

describe("signature storage policy", () => {
  test("rejects blank signatures and never stores valid ones", async () => {
    const item = await api("POST", "/api/inventory/items", { name: "Signaturprojektor", category: "Beamer" });
    expect(item.status).toBe(201);
    const itemId = item.data.item.id;
    const starts = Date.now();
    const created = await api("POST", "/api/lending/loans", {
      items: [itemId],
      teacher_id: teacherId,
      starts_at: starts,
      due_at: starts + 3600000,
      auto_approve: true,
    });
    expect(created.status).toBe(201);
    expect(created.data.loan.status).toBe("approved");
    const loanId = created.data.loan.id;
    const issueBase = { override_reason: "Test", condition_out: "good" };

    const detail = await api("GET", `/api/lending/loans/${loanId}`);
    expect(detail.data.signature_required).toEqual({ issue: true, return: true });
    const missing = await api("POST", `/api/lending/loans/${loanId}/issue`, issueBase);
    expect(missing.status).toBe(400);
    expect(missing.data.code).toBe("SIGNATURE_REQUIRED");

    for (const png of [
      signaturePng({ ink: false }),
      signaturePng({ ink: false, white: true }),
      signaturePng({ ink: false, dot: true }),
    ]) {
      const blank = await api("POST", `/api/lending/loans/${loanId}/issue`, {
        ...issueBase,
        signature: dataUrl(png),
      });
      expect(blank.status).toBe(400);
      expect(blank.data.code).toBe("SIGNATURE_EMPTY");
    }

    const invalid = await api("POST", `/api/lending/loans/${loanId}/issue`, {
      ...issueBase,
      signature: "data:image/png;base64,aGVsbG8=",
    });
    expect(invalid.status).toBe(400);
    expect(invalid.data.code).toBe("SIGNATURE_INVALID");
    expect(storedSignatureFiles()).toEqual([]);
    expect((await api("GET", `/api/lending/loans/${loanId}`)).data.loan.status).toBe("approved");

    const issued = await api("POST", `/api/lending/loans/${loanId}/issue`, {
      ...issueBase,
      signature: dataUrl(signaturePng({ ink: true })),
    });
    expect(issued.status).toBe(200);
    expect(issued.data.loan.status).toBe("issued");
    expect(issued.data.loan.signature_issue).toBeNull();
    expect(issued.data.loan.signature_return).toBeNull();
    expect(storedSignatureFiles()).toEqual([]);

    const returnBase = { override_reason: "Test", condition_in: "good" };
    const missingReturn = await api("POST", `/api/lending/loans/${loanId}/return`, returnBase);
    expect(missingReturn.status).toBe(400);
    expect(missingReturn.data.code).toBe("SIGNATURE_REQUIRED");

    const blankReturn = await api("POST", `/api/lending/loans/${loanId}/return`, {
      ...returnBase,
      signature: dataUrl(signaturePng({ ink: false, white: true })),
    });
    expect(blankReturn.status).toBe(400);
    expect(blankReturn.data.code).toBe("SIGNATURE_EMPTY");

    const returned = await api("POST", `/api/lending/loans/${loanId}/return`, {
      ...returnBase,
      signature: dataUrl(signaturePng({ ink: true })),
    });
    expect(returned.status).toBe(200);
    expect(returned.data.loan.status).toBe("returned");
    expect(returned.data.loan.signature_issue).toBeNull();
    expect(returned.data.loan.signature_return).toBeNull();
    expect(storedSignatureFiles()).toEqual([]);
  });

  test("validates filtered PNG rows and signature limits", () => {
    expect(inspectSignatureDataUrl(dataUrl(signaturePng({ filter: 1 })))).toEqual({ ok: true });
    expect(inspectSignatureDataUrl(dataUrl(signaturePng({ filter: 2 })))).toEqual({ ok: true });
    expect(inspectSignatureDataUrl(dataUrl(signaturePng({ ink: false, filter: 1 })))).toMatchObject({
      ok: false,
      code: "SIGNATURE_EMPTY",
    });
    expect(
      inspectSignatureDataUrl(dataUrl(signaturePng({ ink: false, white: true, filter: 2 }))),
    ).toMatchObject({ ok: false, code: "SIGNATURE_EMPTY" });
    expect(inspectSignatureDataUrl("data:image/jpeg;base64,AAAA")).toMatchObject({
      ok: false,
      code: "SIGNATURE_INVALID",
    });
    const oversized = `data:image/png;base64,${Buffer.alloc(2_000_001).toString("base64")}`;
    expect(inspectSignatureDataUrl(oversized)).toMatchObject({
      ok: false,
      code: "SIGNATURE_TOO_LARGE",
      status: 413,
    });
    expect(inspectSignatureDataUrl(undefined)).toMatchObject({ ok: false, code: "SIGNATURE_REQUIRED" });
  });

  test("does not serve leftover signature files and new backups skip them", async () => {
    const directory = join(dataDir, "signatures");
    mkdirSync(directory, { recursive: true });
    const legacyPath = join(directory, "legacy.png");
    writeFileSync(legacyPath, signaturePng({ ink: true }));
    const response = await fetch(`${base}/files/signatures/legacy.png`, { headers: { cookie: adminCookie } });
    expect(response.status).toBe(404);
    const backup = await api("POST", "/api/admin/backup", {});
    expect(backup.status).toBe(200);
    const bundleFiles = join(dataDir, "backups", String(backup.data.file).replace(/\.sqlite$/i, ".files"));
    expect(existsSync(join(bundleFiles, "signatures"))).toBe(false);
    rmSync(legacyPath, { force: true });
  });

  test("housekeeping removes legacy signature files but keeps referenced avatars and maintenance photos", () => {
    const directory = mkdtempSync(join(tmpdir(), "tec-signature-housekeeping-"));
    const legacyPath = join(directory, "signatures", "legacy.png");
    const avatarPath = join(directory, "uploads", "avatars", "referenced-avatar.png");
    const evidencePath = join(directory, "uploads", "maintenance", "referenced-evidence.png");
    const orphanAvatarPath = join(directory, "uploads", "avatars", "orphan-avatar.png");
    try {
      mkdirSync(join(directory, "signatures"), { recursive: true });
      mkdirSync(join(directory, "uploads", "avatars"), { recursive: true });
      mkdirSync(join(directory, "uploads", "maintenance"), { recursive: true });
      writeFileSync(legacyPath, signaturePng({ ink: true }));
      writeFileSync(avatarPath, "avatar");
      writeFileSync(evidencePath, "evidence");
      writeFileSync(orphanAvatarPath, "orphan");
      const old = new Date("2020-01-01T00:00:00Z");
      utimesSync(avatarPath, old, old);
      utimesSync(evidencePath, old, old);
      utimesSync(orphanAvatarPath, old, old);
      const dbModule = pathToFileURL(join(root, "src", "server", "db.ts")).href;
      const housekeepingModule = pathToFileURL(join(root, "src", "server", "scheduler", "housekeeping.ts")).href;
      const result = Bun.spawnSync({
        cmd: [
          process.execPath,
          "-e",
          `import * as db from ${JSON.stringify(dbModule)};
           const { housekeeping } = await import(${JSON.stringify(housekeepingModule)});
           db.q("INSERT INTO users (id, username, display_name, role, password_hash, avatar_file, created_at) VALUES (?,?,?,?,?,?,?)")
             .run("hk-user", "hk-user", "Housekeeping", "admin", "x", "uploads/avatars/referenced-avatar.png", Date.now());
           db.q("INSERT INTO maintenance_evidence (id, task_id, completed_by, completed_at, note, photo, next_due_at, created_at) VALUES (?,?,?,?,?,?,?,?)")
             .run("hk-evidence", "hk-task", null, 1, "Test", "uploads/maintenance/referenced-evidence.png", 2, 1);
           const summary = housekeeping();
           console.log(JSON.stringify(summary));
           db.db.close();`,
        ],
        cwd: root,
        env: {
          ...process.env,
          TEC_DATA_DIR: directory,
          TEC_BACKUP_PASSPHRASE: "housekeeping-test-passphrase-2026",
          TEC_VAULT_KEY: "",
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(result.exitCode).toBe(0);
      expect(existsSync(legacyPath)).toBe(false);
      expect(existsSync(avatarPath)).toBe(true);
      expect(existsSync(evidencePath)).toBe(true);
      expect(existsSync(orphanAvatarPath)).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 30_000);
});
