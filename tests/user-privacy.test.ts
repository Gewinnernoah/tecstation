import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-user-privacy-"));
const port = 29000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let adminCookie = "";
let adminId = "";
const adminPassword = "PrivacyAdmin2026!";
const teacherPassword = "PrivacyTeacher2026!";
const managerPassword = "PrivacyManager2026!";
const deletedPassword = "PrivacyDeleted2026!";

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

function sessionCookie(result: { headers: Headers }): string {
  return result.headers.get("set-cookie")?.split(";", 1)[0] || "";
}

async function login(username: string, password: string): Promise<string> {
  const result = await call("POST", "/api/auth/login", { username, password }, "");
  expect(result.status, JSON.stringify(result.data)).toBe(200);
  const cookie = sessionCookie(result);
  expect(cookie).toContain("tec_session=");
  return cookie;
}

async function createUser(body: Record<string, any>): Promise<string> {
  const created = await call("POST", "/api/admin/users", {
    must_change_password: false,
    ...body,
  }, adminCookie);
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  return created.data.id;
}

let teacherId = "";
let teacherCookie = "";
let managerId = "";
let loanId = "";
let ticketId = "";
let adminAuditBefore = 0;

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
      TEC_PLUGIN_UPDATE_CHECK_MINUTES: "0",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* starting */
    }
    await Bun.sleep(150);
  }
  const setup = await call("POST", "/api/setup", {
    username: "privacy.admin",
    display_name: "Privacy Admin",
    password: adminPassword,
    school_name: "Privatschule",
    timezone: "Europe/Berlin",
    load_demo: false,
  });
  expect(setup.status, JSON.stringify(setup.data)).toBe(200);
  adminCookie = sessionCookie(setup);
  expect(adminCookie).toContain("tec_session=");
  const users = await call("GET", "/api/admin/users", undefined, adminCookie);
  adminId = users.data.users.find((entry: any) => entry.username === "privacy.admin").id;
  adminAuditBefore = await auditCount();

  const preset = await call(
    "POST",
    "/api/admin/permission-presets",
    { name: "Privacy-Gruppe", description: "Gruppe für den Datenexport", permissions: ["inventory.audit"] },
    adminCookie,
  );
  expect(preset.status, JSON.stringify(preset.data)).toBe(201);

  teacherId = await createUser({
    username: "privacy.teacher",
    display_name: "Private Lehrkraft",
    email: "private.lehrkraft@example.test",
    role: "teacher",
    password: teacherPassword,
    subject: "Physik",
    class_code: "10A",
    card_code: "PRIV-1001",
    permissions: ["tickets.view"],
    permission_preset_ids: [preset.data.preset.id],
  });
  managerId = await createUser({
    username: "privacy.manager",
    display_name: "Privacy Manager",
    role: "staff",
    password: managerPassword,
    permissions: ["users.manage", "tickets.view", "inventory.audit"],
  });
  teacherCookie = await login("privacy.teacher", teacherPassword);
  {
    const writer = new Database(join(dataDir, "tecstation.sqlite"));
    writer.exec("PRAGMA busy_timeout = 5000");
    writer
      .query(
        "INSERT INTO vault_entries (id, name, category, username, created_by, updated_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run("vault-privacy-history", "Schulrouter", "external", "admin", teacherId, teacherId, Date.now(), Date.now());
    writer.close();
  }

  const item = await call("POST", "/api/inventory/items", { name: "Privacy-Projektor", category: "Beamer" }, adminCookie);
  expect(item.status, JSON.stringify(item.data)).toBe(201);
  const startsAt = Date.now() + 120000;
  const loan = await call(
    "POST",
    "/api/lending/loans",
    {
      items: [item.data.item.id],
      teacher_id: teacherId,
      starts_at: startsAt,
      due_at: startsAt + 3600000,
      auto_approve: true,
      purpose: "Physik-Unterricht",
    },
    adminCookie,
  );
  expect(loan.status, JSON.stringify(loan.data)).toBe(201);
  loanId = loan.data.loan.id;

  const categories = await call("GET", "/api/tickets/categories", undefined, teacherCookie);
  const category = (categories.data.categories || []).find((entry: any) => entry.enabled && !entry.requires_room);
  expect(category).toBeTruthy();
  const ticket = await call(
    "POST",
    "/api/tickets",
    { category: category.key, title: "Beamer defekt", description: "Der Beamer im Physikraum flackert." },
    teacherCookie,
  );
  expect(ticket.status, JSON.stringify(ticket.data)).toBe(201);
  ticketId = ticket.data.id;
}, 60_000);

async function auditCount(): Promise<number> {
  const database = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
  try {
    return Number((database.query("SELECT count(*) AS c FROM audit_log").get() as any)?.c || 0);
  } finally {
    database.close();
  }
}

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
    /* Windows can briefly lock test files */
  }
}, 30_000);

describe("personal data export and account erasure", () => {
  test("exports all stored personal data without credentials or secret material", async () => {
    const forbidden = await call("GET", `/api/admin/users/${teacherId}/personal-data`, undefined, teacherCookie);
    expect(forbidden.status).toBe(403);
    expect(forbidden.data.code).toBe("FORBIDDEN");

    const missing = await call("GET", "/api/admin/users/does-not-exist/personal-data", undefined, adminCookie);
    expect(missing.status).toBe(404);
    expect(missing.data.code).toBe("NOT_FOUND");

    const managerCookie = await login("privacy.manager", managerPassword);
    const managerExport = await call("GET", `/api/admin/users/${teacherId}/personal-data`, undefined, managerCookie);
    expect(managerExport.status, JSON.stringify(managerExport.data)).toBe(200);
    const managerOnAdmin = await call("GET", `/api/admin/users/${adminId}/personal-data`, undefined, managerCookie);
    expect(managerOnAdmin.status).toBe(403);
    expect(managerOnAdmin.data.code).toBe("PERMISSION_ESCALATION");
    expect(managerId).toBeTruthy();

    const exported = await call("GET", `/api/admin/users/${teacherId}/personal-data`, undefined, adminCookie);
    expect(exported.status, JSON.stringify(exported.data)).toBe(200);
    const data = exported.data;
    expect(data.format).toBe("tecstation-personal-data-export");
    expect(typeof data.exported_at).toBe("number");
    expect(data.profile).toMatchObject({
      id: teacherId,
      username: "privacy.teacher",
      display_name: "Private Lehrkraft",
      email: "private.lehrkraft@example.test",
      role: "teacher",
      subject: "Physik",
      class_code: "10A",
      card_code: "PRIV-1001",
      active: true,
      two_factor_enabled: false,
      password_set: true,
    });
    expect(data.profile.permission_preset_ids).toHaveLength(1);
    expect(data.permission_groups).toEqual([
      expect.objectContaining({ name: "Privacy-Gruppe", permissions: ["inventory.audit"] }),
    ]);
    expect(data.security.sessions.length).toBeGreaterThanOrEqual(1);
    expect(data.security.sessions.every((session: any) => !("token_hash" in session))).toBe(true);
    expect(data.security.passkeys).toEqual([]);
    expect(data.security.recovery_codes_remaining).toBe(0);
    expect(data.security.calendar_token).toEqual({ present: false, created_at: null });
    expect(data.logins.length).toBeGreaterThanOrEqual(1);
    expect(data.logins.every((entry: any) => entry.username === "privacy.teacher")).toBe(true);
    expect(data.activity.loans.some((entry: any) => entry.id === loanId && entry.teacher_id === teacherId)).toBe(true);
    expect(data.activity.tickets.some((entry: any) => entry.id === ticketId && entry.created_by === teacherId)).toBe(true);
    expect(data.vault_activity.some((entry: any) => entry.id === "vault-privacy-history" && entry.created_by === teacherId)).toBe(true);
    expect(data.audit.some((entry: any) => entry.action === "user.created" && entry.entity_id === teacherId)).toBe(true);
    expect(data.audit.some((entry: any) => entry.action === "auth.login" && entry.user_id === teacherId)).toBe(true);

    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain("password_hash");
    expect(serialized).not.toContain("passwordHash");
    expect(serialized).not.toContain("totp_secret");
    expect(serialized).not.toContain("token_hash");
    expect(serialized).not.toContain("code_hash");
    expect(serialized).not.toContain("secret_enc");
    expect(serialized).not.toContain("notes_enc");
    expect(serialized).not.toContain(teacherPassword);

    const exportedAudit = await call("GET", `/api/admin/users/${teacherId}/personal-data`, undefined, adminCookie);
    expect(exportedAudit.status).toBe(200);
  });

  test("refuses unsafe erasure, then anonymizes while preserving history, IDs and audit", async () => {
    const wrongConfirmation = await call(
      "POST",
      `/api/admin/users/${teacherId}/erase`,
      { mode: "anonymize", confirmation: "wrong-name" },
      adminCookie,
    );
    expect(wrongConfirmation.status).toBe(400);
    expect(wrongConfirmation.data.code).toBe("CONFIRMATION_MISMATCH");

    const wrongMode = await call(
      "POST",
      `/api/admin/users/${teacherId}/erase`,
      { mode: "shred", confirmation: "privacy.teacher" },
      adminCookie,
    );
    expect(wrongMode.status).toBe(400);
    expect(wrongMode.data.code).toBe("INVALID_MODE");

    const self = await call(
      "POST",
      `/api/admin/users/${adminId}/erase`,
      { mode: "anonymize", confirmation: "privacy.admin" },
      adminCookie,
    );
    expect(self.status).toBe(403);
    expect(self.data.code).toBe("SELF_ERASE");

    const managerCookie = await login("privacy.manager", managerPassword);
    const managerOnAdmin = await call(
      "POST",
      `/api/admin/users/${adminId}/erase`,
      { mode: "anonymize", confirmation: "privacy.admin" },
      managerCookie,
    );
    expect(managerOnAdmin.status).toBe(403);
    expect(managerOnAdmin.data.code).toBe("PERMISSION_ESCALATION");

    const missing = await call(
      "POST",
      "/api/admin/users/does-not-exist/erase",
      { mode: "anonymize", confirmation: "nobody" },
      adminCookie,
    );
    expect(missing.status).toBe(404);

    const blockedDelete = await call(
      "POST",
      `/api/admin/users/${teacherId}/erase`,
      { mode: "delete", confirmation: "privacy.teacher" },
      adminCookie,
    );
    expect(blockedDelete.status).toBe(409);
    expect(blockedDelete.data.code).toBe("HAS_HISTORY");
    expect(blockedDelete.data.error).toContain("anonymisieren");
    expect(blockedDelete.data.error).toContain("vault_entries:");

    const unchanged = await call("GET", `/api/admin/users/${teacherId}/personal-data`, undefined, adminCookie);
    expect(unchanged.status).toBe(200);
    expect(unchanged.data.profile.username).toBe("privacy.teacher");
    expect(unchanged.data.activity.loans.some((entry: any) => entry.id === loanId)).toBe(true);

    const unrelatedWriter = new Database(join(dataDir, "tecstation.sqlite"));
    unrelatedWriter
      .query("INSERT INTO audit_log (ts, user_id, action, entity_type, entity_id, details, ip) VALUES (?,?,?,?,?,?,?)")
      .run(
        Date.now(),
        adminId,
        "item.updated",
        "item",
        "unrelated-item",
        JSON.stringify({ title: "Testgerät", note: "Kontakt private.lehrkraft@example.test erwähnt" }),
        "127.0.0.1",
      );
    unrelatedWriter.close();

    const auditBefore = await auditCount();
    const anonymized = await call(
      "POST",
      `/api/admin/users/${teacherId}/erase`,
      { mode: "anonymize", confirmation: "privacy.teacher" },
      adminCookie,
    );
    expect(anonymized.status, JSON.stringify(anonymized.data)).toBe(200);
    expect(anonymized.data).toMatchObject({ ok: true, mode: "anonymize", user_id: teacherId });
    expect(anonymized.data.username).toMatch(/^geloescht-[a-z0-9-]+$/);
    expect(typeof anonymized.data.anonymized_at).toBe("number");
    expect(anonymized.data.history.loans).toBeGreaterThanOrEqual(1);
    expect(anonymized.data.history.tickets).toBeGreaterThanOrEqual(1);
    expect(await auditCount()).toBeGreaterThan(auditBefore);

    // The old session and old credentials are gone.
    const oldSession = await call("GET", "/api/auth/me", undefined, teacherCookie);
    expect(oldSession.status).toBe(401);
    const oldLogin = await call("POST", "/api/auth/login", { username: "privacy.teacher", password: teacherPassword }, "");
    expect(oldLogin.status).not.toBe(200);

    const users = await call("GET", "/api/admin/users", undefined, adminCookie);
    const row = users.data.users.find((entry: any) => entry.id === teacherId);
    expect(row).toBeTruthy();
    expect(row).toMatchObject({
      id: teacherId,
      username: anonymized.data.username,
      display_name: "Anonymisiertes Konto",
      email: null,
      subject: null,
      class_code: null,
      card_code: null,
      active: false,
      permissions: [],
      denied_permissions: [],
      permission_preset_ids: [],
      totp_enabled: 0,
    });

    // Operational history and audit remain intact and readable.
    const loan = await call("GET", `/api/lending/loans/${loanId}`, undefined, adminCookie);
    expect(loan.status, JSON.stringify(loan.data)).toBe(200);
    expect(loan.data.loan.id).toBe(loanId);
    expect(loan.data.loan.teacher_id).toBe(teacherId);
    const ticket = await call("GET", `/api/tickets/${ticketId}`, undefined, adminCookie);
    expect(ticket.status, JSON.stringify(ticket.data)).toBe(200);
    expect(ticket.data.ticket.id).toBe(ticketId);
    expect(ticket.data.ticket.created_by).toBe(teacherId);

    const after = await call("GET", `/api/admin/users/${teacherId}/personal-data`, undefined, adminCookie);
    expect(after.status, JSON.stringify(after.data)).toBe(200);
    expect(after.data.profile).toMatchObject({
      id: teacherId,
      username: anonymized.data.username,
      display_name: "Anonymisiertes Konto",
      email: null,
      subject: null,
      class_code: null,
      card_code: null,
      active: false,
      two_factor_enabled: false,
    });
    expect(after.data.profile.anonymized_at).toBe(anonymized.data.anonymized_at);
    const listedAfter = await call("GET", "/api/admin/users", undefined, adminCookie);
    const listedTeacher = listedAfter.data.users.find((entry: any) => entry.id === teacherId);
    expect(listedTeacher?.anonymized_at).toBe(anonymized.data.anonymized_at);
    expect(after.data.permission_groups).toEqual([]);
    expect(after.data.security.sessions).toEqual([]);
    expect(after.data.security.passkeys).toEqual([]);
    expect(after.data.logins).toEqual([]);
    expect(after.data.activity.loans.some((entry: any) => entry.id === loanId)).toBe(true);
    expect(after.data.activity.tickets.some((entry: any) => entry.id === ticketId)).toBe(true);
    expect(after.data.vault_activity.some((entry: any) => entry.id === "vault-privacy-history" && entry.created_by === teacherId)).toBe(true);
    expect(after.data.audit.some((entry: any) => entry.action === "user.created" && entry.entity_id === teacherId)).toBe(true);
    expect(after.data.audit.some((entry: any) => entry.action === "auth.login" && entry.user_id === teacherId)).toBe(true);
    expect(after.data.audit.some((entry: any) => entry.action === "user.anonymized" && entry.entity_id === teacherId)).toBe(true);
    const afterSerialized = JSON.stringify(after.data);
    for (const oldValue of ["privacy.teacher", "private.lehrkraft@example.test", "Private Lehrkraft", "PRIV-1001"]) {
      expect(afterSerialized).not.toContain(oldValue);
    }
    expect(JSON.stringify(after.data.profile)).not.toContain("privacy.teacher");
    expect(JSON.stringify(after.data.profile)).not.toContain("private.lehrkraft@example.test");

    const unrelatedReader = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    try {
      const unrelatedRow = unrelatedReader
        .query("SELECT details FROM audit_log WHERE entity_id = 'unrelated-item'")
        .get() as any;
      expect(JSON.parse(unrelatedRow.details)).toEqual({
        title: "Testgerät",
        note: "Kontakt private.lehrkraft@example.test erwähnt",
      });
    } finally {
      unrelatedReader.close();
    }

    const again = await call(
      "POST",
      `/api/admin/users/${teacherId}/erase`,
      { mode: "anonymize", confirmation: anonymized.data.username },
      adminCookie,
    );
    expect(again.status).toBe(409);
    expect(again.data.code).toBe("ALREADY_ANONYMIZED");
  });

  test("deletes an account without history and keeps the audit trail", async () => {
    const plainId = await createUser({
      username: "privacy.plain",
      display_name: "Ohne Verlauf",
      email: "plain@example.test",
      role: "student",
      password: deletedPassword,
    });
    const plainCookie = await login("privacy.plain", deletedPassword);
    expect((await call("GET", "/api/auth/me", undefined, plainCookie)).status).toBe(200);

    const deleted = await call(
      "POST",
      `/api/admin/users/${plainId}/erase`,
      { mode: "delete", confirmation: "privacy.plain" },
      adminCookie,
    );
    expect(deleted.status, JSON.stringify(deleted.data)).toBe(200);
    expect(deleted.data).toMatchObject({ ok: true, mode: "delete", user_id: plainId, deleted: true });

    expect((await call("GET", "/api/auth/me", undefined, plainCookie)).status).toBe(401);
    expect((await call("GET", `/api/admin/users/${plainId}/personal-data`, undefined, adminCookie)).status).toBe(404);
    const users = await call("GET", "/api/admin/users", undefined, adminCookie);
    expect(users.data.users.some((entry: any) => entry.id === plainId)).toBe(false);

    const database = new Database(join(dataDir, "tecstation.sqlite"), { readonly: true });
    try {
      const userRow = database.query("SELECT id FROM users WHERE id = ?").get(plainId);
      const auditRow = database
        .query("SELECT count(*) AS c FROM audit_log WHERE action = 'user.deleted' AND entity_type = 'user' AND entity_id = ?")
        .get(plainId) as any;
      const earlierAudit = database
        .query("SELECT count(*) AS c FROM audit_log WHERE entity_id = ? AND action = 'user.created'")
        .get(plainId) as any;
      expect(userRow).toBeNull();
      expect(Number(auditRow?.c || 0)).toBe(1);
      expect(Number(earlierAudit?.c || 0)).toBe(1);
      expect(adminAuditBefore).toBeGreaterThan(0);
    } finally {
      database.close();
    }
  });
});
