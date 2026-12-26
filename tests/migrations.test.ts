import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Database } from "bun:sqlite";
import { decryptTotpSecretWithKey, encryptSecretWithKey } from "../src/server/secrets";

const root = join(import.meta.dir, "..");
const dbModule = pathToFileURL(join(root, "src", "server", "db.ts")).href;
const directories: string[] = [];

function tempDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "tec-migrations-"));
  directories.push(directory);
  return directory;
}

function runApp(directory: string, passphrase = "migration-test-passphrase-2026") {
  return Bun.spawnSync({
    cmd: [process.execPath, "-e", `import ${JSON.stringify(dbModule)};`],
    cwd: root,
    env: {
      ...process.env,
      TEC_DATA_DIR: directory,
      TEC_BACKUP_PASSPHRASE: passphrase,
      TEC_VAULT_KEY: "",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
}

function preMigrationFiles(directory: string): string[] {
  const path = join(directory, "backups", "pre-migration");
  if (!existsSync(path))
    return [];
  return readdirSync(path);
}

afterAll(() => {
  for (const directory of directories) {
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* Windows can briefly lock test files; temp cleanup is best effort. */
    }
  }
});

describe("versioned schema migrations", () => {
  test("records history, applies vault note encryption and keeps a verified pre-migration backup", () => {
    const directory = tempDirectory();
    const databasePath = join(directory, "tecstation.sqlite");
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE vault_entries (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'external',
        url TEXT,
        notes TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO vault_entries (id, name, notes, created_at, updated_at)
      VALUES ('legacy-note', 'Testeintrag', 'vertrauliche Notiz', 1, 1);
    `);
    legacy.close();

    const result = runApp(directory);
    expect(result.exitCode).toBe(0);

    const database = new Database(databasePath, { readonly: true });
    const version = (database.query("PRAGMA user_version").get() as any).user_version;
    const history = database.query("SELECT version FROM schema_migrations ORDER BY version").all() as { version: number }[];
    const row = database.query("SELECT notes, notes_enc FROM vault_entries WHERE id = 'legacy-note'").get() as any;
    const views = database.query("SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name").all() as { name: string }[];
    const indexes = (database.query("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]).map((row) => row.name);
    const roomViewColumns = (database.query("PRAGMA table_info(report_rooms)").all() as { name: string }[]).map((column) => column.name);
    const userColumns = (database.query("PRAGMA table_info(users)").all() as { name: string }[]).map((column) => column.name);
    const taskProjectColumn = (database.query("PRAGMA table_info(tasks)").all() as { name: string; notnull: number }[]).find((column) => column.name === "project_id");
    const auditColumns = (database.query("PRAGMA table_info(inventory_audits)").all() as { name: string }[]).map((column) => column.name);
    const storageColumns = (database.query("PRAGMA table_info(storages)").all() as { name: string }[]).map((column) => column.name);
    const loanColumns = (database.query("PRAGMA table_info(loans)").all() as { name: string }[]).map((column) => column.name);
    database.close();

    expect(version).toBe(28);
    expect(history.map((entry) => entry.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28]);
    expect(taskProjectColumn?.notnull).toBe(0);
    expect(auditColumns).toContain("start_note");
    expect(auditColumns).toContain("signature_png");
    expect(storageColumns).toContain("compartment");
    expect(loanColumns).toContain("cancel_reason");
    expect(userColumns).toContain("permission_preset_id");
    expect(userColumns).toContain("avatar_file");
    expect(userColumns).toContain("anonymized_at");
    expect(indexes).toContain("idx_users_permission_preset");
    expect(indexes).toContain("idx_user_permission_presets_preset");
    expect(row.notes).toBeNull();
    expect(row.notes_enc).toStartWith("v3.");
    expect(preMigrationFiles(directory).some((name) => name.endsWith(".sqlite"))).toBe(true);
    expect(preMigrationFiles(directory).some((name) => name.endsWith(".json"))).toBe(true);
    expect(views.map((view) => view.name)).toEqual([
      "report_inventory_items",
      "report_loans",
      "report_print_jobs",
      "report_rooms",
      "report_tickets",
    ]);
    expect(roomViewColumns).toContain("floor");
    expect(roomViewColumns).toContain("seats");
    expect(indexes).toContain("idx_tickets_item");
    expect(indexes).toContain("idx_prints_queue");
  }, 30_000);

  test("removes the inherited tasks.view right from the stored teacher role only", () => {
    const directory = tempDirectory();
    const databasePath = join(directory, "tecstation.sqlite");
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE role_permissions (
        role TEXT PRIMARY KEY,
        permissions TEXT NOT NULL DEFAULT '[]',
        updated_by TEXT,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO role_permissions (role, permissions, updated_at)
      VALUES ('teacher', '["inventory.view","tasks.view","tasks.manage"]', 1),
             ('staff', '["tasks.view","tasks.manage"]', 1);
    `);
    legacy.close();
    const result = runApp(directory);
    expect(result.exitCode).toBe(0);
    const database = new Database(databasePath, { readonly: true });
    const teacher = database.query("SELECT permissions FROM role_permissions WHERE role = 'teacher'").get() as { permissions: string };
    const staff = database.query("SELECT permissions FROM role_permissions WHERE role = 'staff'").get() as { permissions: string };
    database.close();
    expect(JSON.parse(teacher.permissions)).toEqual(["inventory.view", "tasks.manage"]);
    expect(JSON.parse(staff.permissions)).toEqual(["tasks.view", "tasks.manage", "tickets.view"]);
  }, 30_000);

  test("grants tickets.view to stored staff and student roles and keeps teachers opted out", () => {
    const directory = tempDirectory();
    const databasePath = join(directory, "tecstation.sqlite");
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE role_permissions (
        role TEXT PRIMARY KEY,
        permissions TEXT NOT NULL DEFAULT '[]',
        updated_by TEXT,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO role_permissions (role, permissions, updated_at)
      VALUES ('teacher', '["inventory.view","tickets.view"]', 1),
             ('staff', '["inventory.view"]', 1),
             ('student', '["inventory.view"]', 1);
    `);
    legacy.close();
    const result = runApp(directory);
    expect(result.exitCode).toBe(0);
    const database = new Database(databasePath, { readonly: true });
    const readRole = (role: string) => {
      const row = database.query("SELECT permissions FROM role_permissions WHERE role = ?").get(role) as { permissions: string };
      return JSON.parse(row.permissions);
    };
    expect(readRole("teacher")).toEqual(["inventory.view"]);
    expect(readRole("staff")).toEqual(["inventory.view", "tickets.view"]);
    expect(readRole("student")).toEqual(["inventory.view", "tickets.view"]);
    database.close();
  }, 30_000);

  test("lowers the stored default password minimum length without touching custom values", () => {
    const runWith = (value: number) => {
      const directory = tempDirectory();
      const databasePath = join(directory, "tecstation.sqlite");
      const legacy = new Database(databasePath);
      legacy.exec(`
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
        INSERT INTO settings (key, value, updated_at)
        VALUES ('security', '${JSON.stringify({ password_min_length: value, session_idle_minutes: 25 })}', 1);
      `);
      legacy.close();
      const result = runApp(directory);
      expect(result.exitCode).toBe(0);
      const database = new Database(databasePath, { readonly: true });
      const row = database.query("SELECT value FROM settings WHERE key = 'security'").get() as { value: string };
      database.close();
      return JSON.parse(row.value);
    };
    const lowered = runWith(10);
    expect(lowered.password_min_length).toBe(8);
    expect(lowered.session_idle_minutes).toBe(25);
    expect(runWith(12).password_min_length).toBe(12);
    expect(runWith(6).password_min_length).toBe(8);
  }, 60_000);

  test("encrypts legacy TOTP seeds and binds them to their user", () => {
    const directory = tempDirectory();
    const databasePath = join(directory, "tecstation.sqlite");
    // Pin the vault key so the test can create a legacy v2 seed for the same key.
    const key = randomBytes(32);
    writeFileSync(join(directory, "vault.key"), `${key.toString("base64")}\n`);
    const legacyV2 = encryptSecretWithKey("KRUGKIDROVUWG2ZAMJZG653OEBTG66BA", key);
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        email TEXT,
        role TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        totp_secret TEXT,
        totp_enabled INTEGER DEFAULT 0,
        totp_last_step INTEGER,
        totp_confirmed_at INTEGER,
        must_change_password INTEGER DEFAULT 0,
        active INTEGER DEFAULT 1,
        permissions TEXT DEFAULT '[]',
        denied_permissions TEXT DEFAULT '[]',
        auto_logout_exempt INTEGER DEFAULT 0,
        idle_minutes INTEGER,
        subject TEXT,
        class_code TEXT,
        card_code TEXT,
        avatar_color TEXT,
        created_at INTEGER NOT NULL,
        last_login_at INTEGER,
        failed_attempts INTEGER DEFAULT 0,
        locked_until INTEGER
      );
      INSERT INTO users (id, username, display_name, role, password_hash, totp_secret, totp_enabled, created_at)
      VALUES ('totp-user', 'totp', 'TOTP User', 'admin', 'x', 'JBSWY3DPEHPK3PXP', 1, 1);
      INSERT INTO users (id, username, display_name, role, password_hash, totp_secret, totp_enabled, created_at)
      VALUES ('v2-user', 'totp-v2', 'TOTP V2 User', 'admin', 'x', '${legacyV2}', 1, 1);
    `);
    legacy.close();

    const result = runApp(directory);
    expect(result.exitCode).toBe(0);

    const database = new Database(databasePath, { readonly: true });
    const version = (database.query("PRAGMA user_version").get() as any).user_version;
    const user = database.query("SELECT totp_secret FROM users WHERE id = 'totp-user'").get() as any;
    const v2User = database.query("SELECT totp_secret FROM users WHERE id = 'v2-user'").get() as any;
    database.close();

    expect(version).toBe(28);
    expect(user.totp_secret).toMatch(/^v3\.[0-9a-f]{16}\./);
    expect(user.totp_secret).not.toContain("JBSWY3DPEHPK3PXP");
    expect(v2User.totp_secret).toMatch(/^v3\.[0-9a-f]{16}\./);

    expect(decryptTotpSecretWithKey("totp-user", user.totp_secret, key)).toBe("JBSWY3DPEHPK3PXP");
    expect(decryptTotpSecretWithKey("v2-user", v2User.totp_secret, key)).toBe(
      "KRUGKIDROVUWG2ZAMJZG653OEBTG66BA"
    );
    expect(() => decryptTotpSecretWithKey("other-user", v2User.totp_secret, key)).toThrow();
  }, 30_000);

  test("backfills demo flags and storage room links without guessing", () => {
    const directory = tempDirectory();
    const databasePath = join(directory, "tecstation.sqlite");
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, building TEXT);
      INSERT INTO rooms (id, name, building) VALUES ('demo', 'A104', 'Gebäude A');
      INSERT INTO rooms (id, name, building) VALUES ('baseline', '102', 'Schulzentrum Lintorf');
      INSERT INTO rooms (id, name, building) VALUES ('custom', 'K101', 'Gebäude K');
      INSERT INTO rooms (id, name, building) VALUES ('other-102', '102', 'Gebäude X');

      CREATE TABLE storages (
        id TEXT PRIMARY KEY,
        building TEXT NOT NULL,
        room TEXT,
        cabinet TEXT,
        shelf TEXT,
        code TEXT NOT NULL,
        notes TEXT
      );
      INSERT INTO storages (id, building, room, cabinet, shelf, code) VALUES ('s-exact', 'Schulzentrum Lintorf', '102', 'Cabinet', 'Shelf', 's-exact');
      INSERT INTO storages (id, building, room, cabinet, shelf, code) VALUES ('s-unique', '', 'K101', 'Cabinet', 'Shelf', 's-unique');
      INSERT INTO storages (id, building, room, cabinet, shelf, code) VALUES ('s-ambiguous', '', '102', 'Cabinet', 'Shelf', 's-ambiguous');
      INSERT INTO storages (id, building, room, cabinet, shelf, code) VALUES ('s-foreign', 'Gebäude K', '102', 'Cabinet', 'Shelf', 's-foreign');
      INSERT INTO storages (id, building, room, cabinet, shelf, code) VALUES ('s-unknown', 'Gebäude K', 'Z999', 'Cabinet', 'Shelf', 's-unknown');
    `);
    legacy.close();

    const result = runApp(directory);
    expect(result.exitCode).toBe(0);

    const database = new Database(databasePath, { readonly: true });
    const rows = database.query("SELECT id, is_demo, seed_key, archived FROM rooms ORDER BY id").all() as {
      id: string;
      is_demo: number;
      seed_key: string | null;
      archived: number;
    }[];
    const seedKeyIndex = database.query(
      "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_rooms_seed_key'"
    ).get();
    const storages = database.query("SELECT id, room_id FROM storages ORDER BY id").all() as {
      id: string;
      room_id: string | null;
    }[];
    database.close();

    expect(rows.find((row) => row.id === "demo")?.is_demo).toBe(1);
    expect(rows.find((row) => row.id === "baseline")?.is_demo).toBe(0);
    expect(rows.find((row) => row.id === "custom")?.is_demo).toBe(0);
    expect(rows.find((row) => row.id === "baseline")?.seed_key).toBe("lintorf:102");
    expect(rows.find((row) => row.id === "demo")?.seed_key).toBeNull();
    expect(rows.find((row) => row.id === "custom")?.seed_key).toBeNull();
    expect(rows.every((row) => row.archived === 0)).toBe(true);
    expect(seedKeyIndex).not.toBeNull();
    expect(storages.find((storage) => storage.id === "s-exact")?.room_id).toBe("baseline");
    expect(storages.find((storage) => storage.id === "s-unique")?.room_id).toBe("custom");
    expect(storages.find((storage) => storage.id === "s-ambiguous")?.room_id).toBeNull();
    expect(storages.find((storage) => storage.id === "s-foreign")?.room_id).toBeNull();
    expect(storages.find((storage) => storage.id === "s-unknown")?.room_id).toBeNull();
  }, 30_000);

  test("migrates pre-feature-pack tickets and print jobs without failing schema bootstrap", () => {
    const directory = tempDirectory();
    const databasePath = join(directory, "tecstation.sqlite");
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE tickets (
        id TEXT PRIMARY KEY, code TEXT, title TEXT NOT NULL, status TEXT, priority TEXT,
        category TEXT, room_id TEXT, created_by TEXT, assigned_to TEXT, description TEXT,
        created_at INTEGER, updated_at INTEGER, due_at INTEGER, first_response_at INTEGER,
        resolved_at INTEGER, closed_at INTEGER, escalation_level INTEGER DEFAULT 0
      );
      CREATE TABLE print_jobs (
        id TEXT PRIMARY KEY, code TEXT, title TEXT NOT NULL, status TEXT, progress REAL DEFAULT 0,
        current_layer INTEGER, total_layers INTEGER, teacher_id TEXT, printer_id TEXT,
        material_id TEXT, grams REAL, file_name TEXT, file_format TEXT, fail_reason TEXT,
        created_at INTEGER, started_at INTEGER, completed_at INTEGER, eta_at INTEGER, updated_at INTEGER
      );
    `);
    legacy.close();

    const result = runApp(directory);
    expect(result.exitCode).toBe(0);

    const database = new Database(databasePath, { readonly: true });
    const version = (database.query("PRAGMA user_version").get() as any).user_version;
    const ticketColumns = (database.query("PRAGMA table_info(tickets)").all() as { name: string }[]).map((column) => column.name);
    const jobColumns = (database.query("PRAGMA table_info(print_jobs)").all() as { name: string }[]).map((column) => column.name);
    const indexes = (database.query("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]).map((row) => row.name);
    const views = (database.query("SELECT name FROM sqlite_master WHERE type = 'view'").all() as { name: string }[]).map((row) => row.name);
    database.close();

    expect(version).toBe(28);
    expect(ticketColumns).toContain("item_id");
    expect(ticketColumns).toContain("template_id");
    expect(jobColumns).toContain("queue_order");
    expect(jobColumns).toContain("pickup_location");
    expect(indexes).toContain("idx_tickets_item");
    expect(indexes).toContain("idx_prints_queue");
    expect(views).toContain("report_tickets");
    expect(views).toContain("report_print_jobs");
  }, 30_000);

  test("migration 24 backfills legacy single-group assignments", () => {
    const directory = tempDirectory();
    const databasePath = join(directory, "tecstation.sqlite");
    expect(runApp(directory).exitCode).toBe(0);
    const legacy = new Database(databasePath);
    legacy.exec(`
      DELETE FROM schema_migrations WHERE version = 28;
      DELETE FROM schema_migrations WHERE version = 27;
      DELETE FROM schema_migrations WHERE version = 26;
      DELETE FROM schema_migrations WHERE version = 25;
      DELETE FROM schema_migrations WHERE version = 24;
      PRAGMA user_version = 23;
      DROP TABLE user_permission_presets;
      INSERT INTO permission_presets (id, name, permissions, builtin, created_at, updated_at)
      VALUES ('legacy-group', 'Legacy-Gruppe', '["inventory.audit"]', 0, 1, 1);
      INSERT INTO users (id, username, display_name, role, password_hash, created_at, permission_preset_id)
      VALUES ('legacy-user', 'legacy.group', 'Legacy Group', 'teacher', 'x', 1, 'legacy-group');
      INSERT INTO users (id, username, display_name, role, password_hash, created_at, permission_preset_id)
      VALUES ('legacy-orphan', 'legacy.orphan', 'Legacy Orphan', 'teacher', 'x', 1, 'missing-group');
    `);
    legacy.close();

    expect(runApp(directory).exitCode).toBe(0);
    const database = new Database(databasePath, { readonly: true });
    const version = (database.query("PRAGMA user_version").get() as any).user_version;
    const memberships = database.query("SELECT user_id, preset_id FROM user_permission_presets ORDER BY user_id").all();
    const mirrors = database
      .query("SELECT id, permission_preset_id FROM users WHERE id IN ('legacy-user','legacy-orphan') ORDER BY id")
      .all();
    database.close();
    expect(version).toBe(28);
    expect(memberships).toEqual([{ user_id: "legacy-user", preset_id: "legacy-group" }]);
    expect(mirrors).toEqual([
      { id: "legacy-orphan", permission_preset_id: null },
      { id: "legacy-user", permission_preset_id: "legacy-group" },
    ]);
  }, 30_000);

  test("migration 25 clears legacy stored signatures", () => {
    const directory = tempDirectory();
    const databasePath = join(directory, "tecstation.sqlite");
    expect(runApp(directory).exitCode).toBe(0);
    const legacy = new Database(databasePath);
    legacy.exec(`
      DELETE FROM schema_migrations WHERE version = 28;
      DELETE FROM schema_migrations WHERE version = 27;
      DELETE FROM schema_migrations WHERE version = 26;
      DELETE FROM schema_migrations WHERE version = 25;
      PRAGMA user_version = 24;
      INSERT INTO users (id, username, display_name, role, password_hash, created_at)
      VALUES ('legacy-signature-teacher', 'legacy.signature', 'Legacy Signature', 'teacher', 'x', 1);
      INSERT INTO loans (id, code, teacher_id, status, starts_at, due_at, signature_issue, signature_return, created_at, updated_at)
      VALUES ('legacy-signature-loan', 'L-OLD', 'legacy-signature-teacher', 'returned', 1, 2, 'signatures/issue.png', 'signatures/return.png', 1, 1);
    `);
    legacy.close();

    expect(runApp(directory).exitCode).toBe(0);
    const database = new Database(databasePath, { readonly: true });
    const version = (database.query("PRAGMA user_version").get() as any).user_version;
    const loan = database
      .query("SELECT signature_issue, signature_return FROM loans WHERE id = 'legacy-signature-loan'")
      .get();
    database.close();
    expect(version).toBe(28);
    expect(loan).toEqual({ signature_issue: null, signature_return: null });
  }, 30_000);

  test("aborts at the failing migration and does not advance its schema version", () => {
    const directory = tempDirectory();
    const databasePath = join(directory, "tecstation.sqlite");
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        email TEXT,
        role TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        must_change_password INTEGER DEFAULT 0,
        active INTEGER DEFAULT 1,
        permissions TEXT DEFAULT '[]',
        denied_permissions TEXT DEFAULT '[]',
        auto_logout_exempt INTEGER DEFAULT 0,
        idle_minutes INTEGER,
        subject TEXT,
        class_code TEXT,
        avatar_color TEXT,
        created_at INTEGER NOT NULL,
        last_login_at INTEGER,
        failed_attempts INTEGER DEFAULT 0,
        locked_until INTEGER,
        legacy_extra TEXT
      );
      INSERT INTO users (id, username, display_name, role, password_hash, created_at, legacy_extra)
      VALUES ('user-1', 'legacy', 'Legacy', 'admin', 'x', 1, 'keep');
    `);
    legacy.close();

    const result = runApp(directory);
    expect(result.exitCode).not.toBe(0);

    const database = new Database(databasePath, { readonly: true });
    const version = (database.query("PRAGMA user_version").get() as any).user_version;
    const history = database.query("SELECT version FROM schema_migrations ORDER BY version").all() as { version: number }[];
    const leftover = database.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users_role_migration'").get();
    const user = database.query("SELECT legacy_extra FROM users WHERE id = 'user-1'").get() as any;
    database.close();

    expect(version).toBe(2);
    expect(history.map((entry) => entry.version)).toEqual([1, 2]);
    expect(leftover).toBeNull();
    expect(user.legacy_extra).toBe("keep");
    expect(preMigrationFiles(directory).some((name) => name.endsWith(".sqlite"))).toBe(true);
  }, 30_000);
});
