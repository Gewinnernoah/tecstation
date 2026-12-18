import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { config } from "./config";
import { log } from "./logger";
import {
  copyVaultKeyTo,
  decryptSecret,
  decryptTotpSecret,
  encryptSecret,
  encryptTotpSecret,
  encryptVaultSecret,
  ensureVaultKey,
  isEncryptedSecret,
} from "./secrets";
import { verifyBackupFiles, verifyDatabaseContents } from "./backup-verification";
import { stripUrlCredentials } from "./vault-url";
import { LINTORF_BUILDING, LINTORF_ROOMS, lintorfSeedKey } from "./school-rooms";

/**
 * Schema migrations are versioned and applied in order. Each migration runs in
 * its own transaction and records both `PRAGMA user_version` and a history row.
 * Before the first pending migration a verified database backup is written.
 */

export type Migration = {
  version: number;
  name: string;
  run: (database: Database) => void;
};

export type MigrationRecord = {
  version: number;
  name: string;
  applied_at: number;
  duration_ms: number;
};

export type PreMigrationBackup = {
  name: string;
  path: string;
  created_at: number;
  from_version: number;
  to_version: number;
  verified: boolean;
  key_included: boolean;
  verification: string;
  error: string | null;
};

export type MigrationStatus = {
  current: number;
  latest: number;
  pending: number;
  history: MigrationRecord[];
  latest_backup: PreMigrationBackup | null;
};

export class MigrationError extends Error {
  constructor(
    public readonly version: number,
    public readonly migrationName: string,
    message: string,
  ) {
    super(message);
    this.name = "MigrationError";
  }
}

function columnsOf(database: Database, table: string): string[] {
  return (database.query(`PRAGMA table_info(${table})`).all() as any[]).map((column) => String(column.name));
}

function tableExists(database: Database, table: string): boolean {
  return Boolean(database.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "initial-schema-baseline",
    run: () => {
      // The base schema is created idempotently before migrations run.
    },
  },
  {
    version: 2,
    name: "inventory-and-vault-columns",
    run: (database) => {
      const itemColumns = columnsOf(database, "items");
      if (!itemColumns.includes("warranty_end"))
        database.exec("ALTER TABLE items ADD COLUMN warranty_end TEXT");
      if (!itemColumns.includes("audience"))
        database.exec("ALTER TABLE items ADD COLUMN audience TEXT DEFAULT 'all'");

      const vaultColumns = columnsOf(database, "vault_entries");
      if (!vaultColumns.includes("notes_enc"))
        database.exec("ALTER TABLE vault_entries ADD COLUMN notes_enc TEXT");

      const userColumns = columnsOf(database, "users");
      if (!userColumns.includes("card_code"))
        database.exec("ALTER TABLE users ADD COLUMN card_code TEXT");
      if (!userColumns.includes("totp_secret"))
        database.exec("ALTER TABLE users ADD COLUMN totp_secret TEXT");
      if (!userColumns.includes("totp_enabled"))
        database.exec("ALTER TABLE users ADD COLUMN totp_enabled INTEGER DEFAULT 0");
      if (!userColumns.includes("totp_last_step"))
        database.exec("ALTER TABLE users ADD COLUMN totp_last_step INTEGER");
      if (!userColumns.includes("totp_confirmed_at"))
        database.exec("ALTER TABLE users ADD COLUMN totp_confirmed_at INTEGER");
    },
  },
  {
    version: 3,
    name: "student-role-and-card-index",
    run: (database) => {
      const userTable = database
        .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
        .get() as { sql?: string } | null;
      if (userTable?.sql && !userTable.sql.includes("'student'")) {
        const names = columnsOf(database, "users");
        const columnList = names.join(", ");
        database.exec("ALTER TABLE users RENAME TO users_role_migration");
        database.exec(`
          CREATE TABLE users (
            id TEXT PRIMARY KEY,
            username TEXT UNIQUE NOT NULL,
            display_name TEXT NOT NULL,
            email TEXT,
            role TEXT NOT NULL CHECK (role IN ('admin','staff','teacher','student')),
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
          )
        `);
        database.exec(`INSERT INTO users (${columnList}) SELECT ${columnList} FROM users_role_migration`);
        database.exec("DROP TABLE users_role_migration");
      }
      database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_card ON users(card_code) WHERE card_code IS NOT NULL AND card_code != ''");
    },
  },
  {
    version: 4,
    name: "event-and-task-columns",
    run: (database) => {
      const eventColumns = columnsOf(database, "events");
      const eventAdditions: Record<string, string> = {
        event_type: "TEXT DEFAULT 'other'",
        priority: "TEXT DEFAULT 'normal'",
        notes: "TEXT",
        setup_at: "INTEGER",
        soundcheck_at: "INTEGER",
        doors_at: "INTEGER",
        teardown_at: "INTEGER",
        budget_cents: "INTEGER DEFAULT 0",
        safety_plan: "TEXT",
        first_aid: "TEXT",
        emergency_contacts: "TEXT",
        evacuation: "TEXT",
        weather_risk: "TEXT",
        approval_status: "TEXT DEFAULT 'pending'",
        reservation_loan_id: "TEXT",
        template_id: "TEXT",
      };
      for (const [column, definition] of Object.entries(eventAdditions)) {
        if (!eventColumns.includes(column))
          database.exec(`ALTER TABLE events ADD COLUMN ${column} ${definition}`);
      }

      const taskColumns = columnsOf(database, "event_tasks");
      const taskAdditions: Record<string, string> = {
        description: "TEXT",
        priority: "TEXT DEFAULT 'normal'",
        status: "TEXT DEFAULT 'open'",
        depends_on_id: "TEXT",
        completed_at: "INTEGER",
      };
      for (const [column, definition] of Object.entries(taskAdditions)) {
        if (!taskColumns.includes(column))
          database.exec(`ALTER TABLE event_tasks ADD COLUMN ${column} ${definition}`);
      }
      if (!taskColumns.includes("status")) {
        database.exec("UPDATE event_tasks SET status = CASE WHEN done = 1 THEN 'done' ELSE 'open' END");
      }

      if (!columnsOf(database, "event_budget").includes("created_by"))
        database.exec("ALTER TABLE event_budget ADD COLUMN created_by TEXT");
    },
  },
  {
    version: 5,
    name: "scrub-vault-url-credentials",
    run: (database) => {
      const rows = database
        .query("SELECT id, url FROM vault_entries WHERE url IS NOT NULL AND url LIKE '%@%'")
        .all() as any[];
      for (const row of rows) {
        const clean = stripUrlCredentials(row.url);
        if (clean)
          database.query("UPDATE vault_entries SET url = ? WHERE id = ?").run(clean, row.id);
      }
    },
  },
  {
    version: 6,
    name: "encrypt-vault-notes",
    run: (database) => {
      const rows = database
        .query("SELECT id, notes FROM vault_entries WHERE notes IS NOT NULL AND notes != ''")
        .all() as any[];
      for (const row of rows) {
        database
          .query("UPDATE vault_entries SET notes_enc = ?, notes = NULL WHERE id = ?")
          .run(encryptVaultSecret(row.id, "notes_enc", String(row.notes)), row.id);
      }
    },
  },
  {
    version: 7,
    name: "encrypt-totp-seeds",
    run: (database) => {
      const rows = database
        .query("SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL AND totp_secret != ''")
        .all() as { id: string; totp_secret: string }[];
      for (const row of rows) {
        if (isEncryptedSecret(row.totp_secret))
          continue;
        const encrypted = encryptSecret(row.totp_secret);
        // Read back before writing: a seed that cannot be decrypted would lock
        // the user out of login, so the migration fails and rolls back instead.
        if (decryptSecret(encrypted) !== row.totp_secret)
          throw new Error(
            `TOTP-Seed von Benutzer ${row.id} konnte nach der Verschlüsselung nicht zurückgelesen werden.`
          );
        database.query("UPDATE users SET totp_secret = ? WHERE id = ?").run(encrypted, row.id);
      }
    },
  },
  {
    version: 8,
    name: "bind-totp-seeds-to-user",
    run: (database) => {
      const rows = database
        .query("SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL AND totp_secret != ''")
        .all() as { id: string; totp_secret: string }[];
      for (const row of rows) {
        if (row.totp_secret.startsWith("v3.")) {
          // Already bound: probe it so a seed cannot silently stay unreadable.
          decryptTotpSecret(row.id, row.totp_secret);
          continue;
        }
        const plain = isEncryptedSecret(row.totp_secret)
          ? decryptSecret(row.totp_secret)
          : row.totp_secret;
        const encrypted = encryptTotpSecret(row.id, plain);
        // Read back before writing: a seed that cannot be decrypted would lock
        // the user out of login, so the migration fails and rolls back instead.
        if (decryptTotpSecret(row.id, encrypted) !== plain)
          throw new Error(
            `TOTP-Seed von Benutzer ${row.id} konnte nach der AAD-Bindung nicht zurückgelesen werden.`
          );
        database.query("UPDATE users SET totp_secret = ? WHERE id = ?").run(encrypted, row.id);
      }
    },
  },
  {
    version: 9,
    name: "two-factor-lockout-columns",
    run: (database) => {
      const columns = columnsOf(database, "users");
      if (!columns.includes("totp_failed_attempts"))
        database.exec("ALTER TABLE users ADD COLUMN totp_failed_attempts INTEGER DEFAULT 0");
      if (!columns.includes("totp_locked_until"))
        database.exec("ALTER TABLE users ADD COLUMN totp_locked_until INTEGER");
    },
  },
  {
    version: 10,
    name: "two-factor-required-deadline",
    run: (database) => {
      if (!columnsOf(database, "users").includes("totp_required_until"))
        database.exec("ALTER TABLE users ADD COLUMN totp_required_until INTEGER");
    },
  },
  {
    version: 11,
    name: "room-demo-flag",
    run: (database) => {
      if (!columnsOf(database, "rooms").includes("is_demo"))
        database.exec("ALTER TABLE rooms ADD COLUMN is_demo INTEGER DEFAULT 0");

      // Existing installations predate the explicit demo marker. Only the
      // eight seeded demo rooms are marked; baseline and custom rooms stay
      // non-demo and must survive a later demo purge.
      database.exec(`
        UPDATE rooms SET is_demo = 1
        WHERE (building IN ('Gebäude A','Building A') AND name IN ('A104','B101','B203','B210'))
           OR (building IN ('Gebäude B','Building B') AND name IN ('Aula','Medienlabor','Media lab'))
           OR (building IN ('Gebäude C','Building C') AND name IN ('C105','C201'))
      `);
    },
  },
  {
    version: 12,
    name: "room-seed-key-and-archive",
    run: (database) => {
      const columns = columnsOf(database, "rooms");
      if (!columns.includes("seed_key"))
        database.exec("ALTER TABLE rooms ADD COLUMN seed_key TEXT");
      if (!columns.includes("archived"))
        database.exec("ALTER TABLE rooms ADD COLUMN archived INTEGER DEFAULT 0");
      database.exec("UPDATE rooms SET archived = 0 WHERE archived IS NULL");

      // Backfill the stable key for existing baseline rooms. If an older
      // installation already contains a duplicate, only the oldest row is
      // claimed so the unique index cannot fail.
      const assign = database.prepare(`
        UPDATE rooms SET seed_key = ?
        WHERE id = (
          SELECT id FROM rooms
          WHERE name = ? AND building = ? AND seed_key IS NULL
          ORDER BY rowid LIMIT 1
        )
      `);
      for (const room of LINTORF_ROOMS)
        assign.run(lintorfSeedKey(room.name), room.name, LINTORF_BUILDING);

      database.exec(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_seed_key ON rooms(seed_key) WHERE seed_key IS NOT NULL"
      );
    },
  },
  {
    version: 13,
    name: "storage-room-link",
    run: (database) => {
      if (!columnsOf(database, "storages").includes("room_id"))
        database.exec("ALTER TABLE storages ADD COLUMN room_id TEXT");

      // Exact building + room match first. This is the common case and avoids
      // linking a location to a same-named room in another building.
      database.exec(`
        UPDATE storages SET room_id = (
          SELECT r.id FROM rooms r
          WHERE lower(trim(r.name)) = lower(trim(storages.room))
            AND lower(trim(coalesce(r.building,''))) = lower(trim(coalesce(storages.building,'')))
          ORDER BY r.rowid LIMIT 1
        )
        WHERE room_id IS NULL AND room IS NOT NULL AND trim(room) != ''
      `);

      // Locations without a building can still be linked when the room name is
      // unique. Ambiguous names stay unlinked instead of guessing.
      database.exec(`
        UPDATE storages SET room_id = (
          SELECT r.id FROM rooms r
          WHERE lower(trim(r.name)) = lower(trim(storages.room))
          ORDER BY r.rowid LIMIT 1
        )
        WHERE room_id IS NULL AND room IS NOT NULL AND trim(room) != ''
          AND (building IS NULL OR trim(building) = '')
          AND (SELECT count(*) FROM rooms r WHERE lower(trim(r.name)) = lower(trim(storages.room))) = 1
      `);

      database.exec("CREATE INDEX IF NOT EXISTS idx_storages_room_id ON storages(room_id)");
    },
  },
  {
    version: 14,
    name: "feature-pack-maintenance-printing-ux",
    run: (database) => {
      const addColumns = (table: string, additions: Record<string, string>) => {
        const existing = columnsOf(database, table);
        for (const [column, definition] of Object.entries(additions)) {
          if (!existing.includes(column))
            database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      };
      addColumns("items", {
        next_maintenance_at: "INTEGER",
        last_maintenance_at: "INTEGER",
        maintenance_interval_days: "INTEGER",
      });
      addColumns("loans", {
        overdue_escalation: "INTEGER DEFAULT 0",
        last_overdue_notice_at: "INTEGER",
      });
      addColumns("loan_items", {
        condition_photos_out: "TEXT DEFAULT '[]'",
        condition_photos_in: "TEXT DEFAULT '[]'",
      });
      addColumns("tickets", {
        item_id: "TEXT",
        template_id: "TEXT",
      });
      addColumns("print_jobs", {
        failure_category: "TEXT",
        actual_grams: "REAL",
        pickup_code: "TEXT",
        pickup_location: "TEXT",
        picked_up_at: "INTEGER",
        picked_up_by: "TEXT",
        queue_order: "INTEGER DEFAULT 0",
        pause_reason: "TEXT",
      });
      addColumns("printers", {
        maintenance_interval_hours: "REAL DEFAULT 200",
        last_maintenance_at: "INTEGER",
        last_maintenance_hours: "REAL DEFAULT 0",
        cleaning_interval_hours: "REAL DEFAULT 50",
        last_cleaned_at: "INTEGER",
        nozzle_changed_at: "INTEGER",
      });
      addColumns("events", {
        review_notes: "TEXT",
        actual_budget_cents: "INTEGER",
        attendance: "INTEGER",
        reviewed_at: "INTEGER",
        reviewed_by: "TEXT",
      });
      database.exec(`
        CREATE TABLE IF NOT EXISTS saved_views (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL, scope TEXT NOT NULL, name TEXT NOT NULL,
          query TEXT DEFAULT '', created_at INTEGER NOT NULL, UNIQUE (user_id, scope, name)
        );
        CREATE INDEX IF NOT EXISTS idx_saved_views_user ON saved_views(user_id, scope);
        CREATE TABLE IF NOT EXISTS ticket_templates (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT DEFAULT 'request', category_key TEXT,
          title TEXT, description TEXT, reply_body TEXT, sort INTEGER DEFAULT 100,
          builtin INTEGER DEFAULT 0, created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS item_events (
          id TEXT PRIMARY KEY, item_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
          body TEXT, photos TEXT DEFAULT '[]', ref_type TEXT, ref_id TEXT, user_id TEXT, created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_item_events_item ON item_events(item_id, created_at);
        CREATE TABLE IF NOT EXISTS import_batches (
          id TEXT PRIMARY KEY, entity TEXT NOT NULL, filename TEXT, user_id TEXT,
          status TEXT DEFAULT 'done', summary TEXT, created_at INTEGER NOT NULL, undone_at INTEGER, undone_by TEXT
        );
        CREATE TABLE IF NOT EXISTS import_batch_rows (
          id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, table_name TEXT NOT NULL, item_id TEXT NOT NULL,
          action TEXT NOT NULL, previous TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_import_batch_rows_batch ON import_batch_rows(batch_id);
        CREATE TABLE IF NOT EXISTS filament_transactions (
          id TEXT PRIMARY KEY, filament_id TEXT NOT NULL, job_id TEXT, grams REAL NOT NULL,
          kind TEXT NOT NULL, user_id TEXT, note TEXT, created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_filament_tx_filament ON filament_transactions(filament_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_filament_tx_job ON filament_transactions(job_id);
        CREATE TABLE IF NOT EXISTS external_notifications (
          id TEXT PRIMARY KEY, notification_id TEXT, channel TEXT NOT NULL, target TEXT, payload TEXT NOT NULL,
          status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, error TEXT, created_at INTEGER NOT NULL, sent_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_external_notifications_status ON external_notifications(status, created_at);
        CREATE TABLE IF NOT EXISTS permission_presets (
          id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT, permissions TEXT NOT NULL,
          builtin INTEGER DEFAULT 0, created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS calendar_tokens (
          user_id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tickets_item ON tickets(item_id);
        CREATE INDEX IF NOT EXISTS idx_prints_queue ON print_jobs(queue_order, created_at);
      `);
      database.exec("UPDATE print_jobs SET queue_order = created_at WHERE queue_order IS NULL OR queue_order = 0");
    },
  },
  {
    version: 15,
    name: "database-report-views",
    run: (database) => {
      const columns = (table: string) => new Set(columnsOf(database, table));
      const viewColumn = (alias: string, tableColumns: Set<string>, name: string, aliasName = name) =>
        tableColumns.has(name) ? `${alias}.${name} AS ${aliasName}` : `NULL AS ${aliasName}`;
      const itemColumns = columns("items");
      const roomColumns = columns("rooms");
      const jobColumns = columns("print_jobs");

      // Read-only views give external analysts and support staff a direct,
      // self-explanatory entry point without changing the normalized tables.
      // Optional columns are selected dynamically so minimal legacy databases
      // can still migrate without losing the view.
      database.exec(`
        CREATE VIEW IF NOT EXISTS report_inventory_items AS
        SELECT
          i.id AS item_id,
          i.inv_no AS inventory_number,
          i.name,
          i.category,
          i.manufacturer,
          i.model,
          i.serial,
          i.status,
          i.condition,
          i.audience,
          ${viewColumn("i", itemColumns, "barcode")},
          ${viewColumn("i", itemColumns, "nfc_uid")},
          ${viewColumn("i", itemColumns, "notes")},
          ${viewColumn("i", itemColumns, "photo")},
          i.storage_id,
          s.code AS storage_code,
          s.building,
          s.room AS storage_room,
          s.cabinet,
          s.shelf,
          r.id AS room_id,
          r.name AS room_name,
          i.value_cents,
          i.purchase_date,
          i.warranty_end,
          i.next_maintenance_at,
          ${viewColumn("i", itemColumns, "last_maintenance_at")},
          ${viewColumn("i", itemColumns, "maintenance_interval_days")},
          ${viewColumn("i", itemColumns, "requires_charge")},
          ${viewColumn("i", itemColumns, "last_charged_at")},
          i.archived,
          i.created_at,
          i.updated_at
        FROM items i
        LEFT JOIN storages s ON s.id = i.storage_id
        LEFT JOIN rooms r ON r.id = s.room_id;

        CREATE VIEW IF NOT EXISTS report_loans AS
        SELECT
          l.id AS loan_id,
          l.code,
          l.status,
          l.purpose,
          u.display_name AS teacher_name,
          u.username AS teacher_username,
          r.name AS room_name,
          l.starts_at,
          l.due_at,
          l.issued_at,
          l.returned_at,
          (SELECT count(*) FROM loan_items li WHERE li.loan_id = l.id) AS item_count,
          (SELECT count(*) FROM loan_items li WHERE li.loan_id = l.id AND li.returned = 0) AS open_item_count,
          l.overdue_escalation,
          l.created_at,
          l.updated_at
        FROM loans l
        LEFT JOIN users u ON u.id = l.teacher_id
        LEFT JOIN rooms r ON r.id = l.room_id;

        CREATE VIEW IF NOT EXISTS report_tickets AS
        SELECT
          t.id AS ticket_id,
          t.code,
          t.title,
          t.status,
          t.priority,
          t.category AS category_key,
          tc.name AS category_name,
          r.name AS room_name,
          creator.display_name AS created_by_name,
          assignee.display_name AS assigned_to_name,
          t.description,
          t.created_at,
          t.updated_at,
          t.due_at,
          t.first_response_at,
          t.resolved_at,
          t.closed_at,
          t.escalation_level
        FROM tickets t
        LEFT JOIN ticket_categories tc ON tc.key = t.category
        LEFT JOIN rooms r ON r.id = t.room_id
        LEFT JOIN users creator ON creator.id = t.created_by
        LEFT JOIN users assignee ON assignee.id = t.assigned_to;

        CREATE VIEW IF NOT EXISTS report_print_jobs AS
        SELECT
          p.id AS job_id,
          p.code,
          p.title,
          p.status,
          p.progress,
          p.current_layer,
          p.total_layers,
          teacher.display_name AS teacher_name,
          printer.name AS printer_name,
          f.name AS filament_name,
          f.material,
          f.color,
          p.grams,
          p.actual_grams,
          ${viewColumn("p", jobColumns, "file_name")},
          ${viewColumn("p", jobColumns, "file_format")},
          ${viewColumn("p", jobColumns, "failure_category")},
          ${viewColumn("p", jobColumns, "fail_reason")},
          ${viewColumn("p", jobColumns, "pickup_location")},
          p.created_at,
          p.started_at,
          p.completed_at,
          p.eta_at,
          p.picked_up_at,
          p.updated_at
        FROM print_jobs p
        LEFT JOIN users teacher ON teacher.id = p.teacher_id
        LEFT JOIN printers printer ON printer.id = p.printer_id
        LEFT JOIN filaments f ON f.id = p.material_id;

        CREATE VIEW IF NOT EXISTS report_rooms AS
        SELECT
          r.id AS room_id,
          r.name,
          r.building,
          ${viewColumn("r", roomColumns, "floor")},
          ${viewColumn("r", roomColumns, "seats")},
          ${viewColumn("r", roomColumns, "status")},
          ${viewColumn("r", roomColumns, "notes")},
          ${viewColumn("r", roomColumns, "plan_x")},
          ${viewColumn("r", roomColumns, "plan_y")},
          ${viewColumn("r", roomColumns, "gateway_ip")},
          ${viewColumn("r", roomColumns, "requires_adapter")},
          r.archived,
          r.is_demo,
          (SELECT count(*) FROM storages s WHERE s.room_id = r.id) AS storage_count,
          (SELECT count(*) FROM items i JOIN storages s ON s.id = i.storage_id
            WHERE s.room_id = r.id AND i.archived = 0) AS item_count,
          (SELECT count(*) FROM tickets t WHERE t.room_id = r.id
            AND t.status NOT IN ('resolved','closed')) AS open_ticket_count,
          ${viewColumn("r", roomColumns, "created_at")},
          ${viewColumn("r", roomColumns, "updated_at")}
        FROM rooms r;
      `);
    },
  },
  {
    version: 16,
    name: "database-query-indexes",
    run: (database) => {
      // Indexes for frequent filters, joins and retention queries.
      database.exec(`
        CREATE INDEX IF NOT EXISTS idx_items_maintenance ON items(next_maintenance_at) WHERE next_maintenance_at IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_storages_room ON storages(room, building);
        CREATE INDEX IF NOT EXISTS idx_rooms_archived ON rooms(archived);
        CREATE INDEX IF NOT EXISTS idx_loans_open_due ON loans(due_at, status) WHERE returned_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_loan_items_open ON loan_items(loan_id, returned);
        CREATE INDEX IF NOT EXISTS idx_kit_items_kit ON kit_items(kit_id);
        CREATE INDEX IF NOT EXISTS idx_kit_items_item ON kit_items(item_id);
        CREATE INDEX IF NOT EXISTS idx_comments_author ON comments(author_id);
        CREATE INDEX IF NOT EXISTS idx_attachments_entity_created ON attachments(entity_type, entity_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_tickets_assignee ON tickets(assigned_to, status);
        CREATE INDEX IF NOT EXISTS idx_tickets_category ON tickets(category);
        CREATE INDEX IF NOT EXISTS idx_repairs_status ON repairs(status);
        CREATE INDEX IF NOT EXISTS idx_printers_status ON printers(status);
        CREATE INDEX IF NOT EXISTS idx_print_jobs_teacher ON print_jobs(teacher_id);
        CREATE INDEX IF NOT EXISTS idx_print_jobs_printer ON print_jobs(printer_id, status);
        CREATE INDEX IF NOT EXISTS idx_print_jobs_material ON print_jobs(material_id);
        CREATE INDEX IF NOT EXISTS idx_print_jobs_pickup ON print_jobs(pickup_code) WHERE pickup_code IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id, ts);
        CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id, ts);
        CREATE INDEX IF NOT EXISTS idx_notifications_role ON notifications(role, read, created_at);
        CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);
        CREATE INDEX IF NOT EXISTS idx_sessions_active ON sessions(revoked, last_seen);
        CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expiry ON webauthn_challenges(expires_at);
        CREATE INDEX IF NOT EXISTS idx_two_factor_challenges_expiry ON two_factor_challenges(expires_at);
        CREATE INDEX IF NOT EXISTS idx_vault_updated ON vault_entries(updated_at);
        CREATE INDEX IF NOT EXISTS idx_consumable_moves_consumable ON consumable_moves(consumable_id, ts);
        CREATE INDEX IF NOT EXISTS idx_events_calendar ON events(starts_at, ends_at);
        CREATE INDEX IF NOT EXISTS idx_event_equipment_event ON event_equipment(event_id);
        CREATE INDEX IF NOT EXISTS idx_event_equipment_item ON event_equipment(item_id);
        CREATE INDEX IF NOT EXISTS idx_external_notifications_notification ON external_notifications(notification_id);
        CREATE INDEX IF NOT EXISTS idx_outages_open ON outages(room_id) WHERE ended_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_network_samples_ts ON network_samples(ts);
        CREATE INDEX IF NOT EXISTS idx_tasks_completed ON tasks(completed_at) WHERE completed_at IS NOT NULL;
      `);
    },
  },
];

export const CURRENT_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;

function ensureHistoryTable(database: Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL
    )
  `);
}

function userVersion(database: Database): number {
  const row = database.query("PRAGMA user_version").get() as { user_version?: number } | null;
  return Math.max(0, Number(row?.user_version || 0));
}

function history(database: Database): MigrationRecord[] {
  try {
    return database
      .query("SELECT version, name, applied_at, duration_ms FROM schema_migrations ORDER BY version")
      .all() as MigrationRecord[];
  } catch {
    return [];
  }
}

function currentVersion(database: Database): number {
  const rows = history(database);
  return Math.max(userVersion(database), ...rows.map((row) => Number(row.version) || 0));
}

function setUserVersion(database: Database, version: number) {
  database.exec(`PRAGMA user_version = ${Math.max(0, Math.floor(version))}`);
}

function verifyWithActiveKey(path: string): { ok: boolean; error: string | null } {
  let backup: Database | null = null;
  try {
    const key = ensureVaultKey();
    backup = new Database(path, { readonly: true });
    const integrity = backup.query("PRAGMA integrity_check").all() as Record<string, unknown>[];
    if (!integrity.length || !integrity.every((row) => String(Object.values(row)[0] ?? "").toLowerCase() === "ok"))
      return { ok: false, error: "SQLite-Integritätsprüfung der Pre-Migration-Sicherung fehlgeschlagen." };

    const content = verifyDatabaseContents(backup, key);
    if (content.failures.length)
      return { ok: false, error: content.error || "Verschlüsselte Werte der Pre-Migration-Sicherung sind nicht lesbar." };
    return { ok: true, error: null };
  } catch (error: any) {
    return { ok: false, error: `Pre-Migration-Sicherung nicht lesbar: ${String(error?.message || error)}` };
  } finally {
    try {
      backup?.close();
    } catch {
      /* already closed */
    }
  }
}

function preMigrationDirectory(): string {
  return join(config.backupDir, "pre-migration");
}

function metadataPath(backupPath: string): string {
  return backupPath.replace(/\.sqlite$/i, ".json");
}

function keyPath(backupPath: string): string {
  return backupPath.replace(/\.sqlite$/i, ".key");
}

function prunePreMigrationBackups(keep = 5) {
  const directory = preMigrationDirectory();
  let names: string[] = [];
  try {
    names = readdirSync(directory)
      .filter((name) => name.endsWith(".sqlite"))
      .map((name) => ({ name, at: statSync(join(directory, name)).mtimeMs }))
      .sort((a, b) => b.at - a.at)
      .map((entry) => entry.name);
  } catch {
    return;
  }
  for (const name of names.slice(keep)) {
    const path = join(directory, name);
    rmSync(path, { force: true });
    rmSync(keyPath(path), { force: true });
    rmSync(metadataPath(path), { force: true });
  }
}

function latestPreMigrationBackup(): PreMigrationBackup | null {
  const directory = preMigrationDirectory();
  try {
    const files = readdirSync(directory)
      .filter((name) => name.endsWith(".json"))
      .map((name) => ({ name, at: statSync(join(directory, name)).mtimeMs }))
      .sort((a, b) => b.at - a.at);
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync(join(directory, file.name), "utf8")) as PreMigrationBackup;
        if (parsed && typeof parsed.path === "string")
          return parsed;
      } catch {
        /* ignore broken metadata */
      }
    }
  } catch {
    /* no backups yet */
  }
  return null;
}

function createPreMigrationBackup(database: Database, from: number, to: number): PreMigrationBackup | null {
  const directory = preMigrationDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    chmodSync(directory, 0o700);
  } catch {
    /* Windows uses the ACL of the backup directory. */
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const base = join(directory, `pre-migration-v${from}-to-v${to}-${stamp}-${process.pid}`);
  const backupPath = `${base}.sqlite`;
  const backupKeyPath = `${base}.key`;
  const sqlPath = backupPath.replace(/\\/g, "/").replace(/'/g, "''");
  const createdAt = Date.now();

  try {
    database.exec(`VACUUM INTO '${sqlPath}'`);
    try {
      chmodSync(backupPath, 0o600);
    } catch {
      /* Windows uses the ACL of the backup directory. */
    }

    let keyIncluded = false;
    let keyError: string | null = null;
    if (config.backupPassphrase) {
      try {
        copyVaultKeyTo(backupKeyPath);
        keyIncluded = true;
      } catch (error: any) {
        keyError = String(error?.message || error);
        log("warn", "pre-migration key sidecar could not be written", { error: keyError });
      }
    }

    let verified = false;
    let verification = "active-key";
    let verificationError: string | null = null;
    if (keyIncluded) {
      const result = verifyBackupFiles(backupPath);
      verified = result.ok;
      verification = "key-sidecar";
      verificationError = result.error;
    } else {
      const result = verifyWithActiveKey(backupPath);
      verified = result.ok;
      verificationError = result.error;
    }
    if (!verified)
      throw new Error(verificationError || "Pre-Migration-Sicherung konnte nicht verifiziert werden.");

    const metadata: PreMigrationBackup = {
      name: backupPath.split(/[\\/]/).pop() || "",
      path: backupPath,
      created_at: createdAt,
      from_version: from,
      to_version: to,
      verified: true,
      key_included: keyIncluded,
      verification,
      error: null,
    };
    try {
      writeFileSync(metadataPath(backupPath), `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 });
    } catch (error: any) {
      log("warn", "pre-migration metadata could not be written", { error: String(error?.message || error) });
    }
    prunePreMigrationBackups();
    log("info", "pre-migration backup created", {
      file: metadata.name,
      from,
      to,
      key_included: keyIncluded,
      verification,
    });
    return metadata;
  } catch (error) {
    rmSync(backupPath, { force: true });
    rmSync(backupKeyPath, { force: true });
    rmSync(metadataPath(backupPath), { force: true });
    throw error;
  }
}

function applyMigration(database: Database, migration: Migration) {
  const started = Date.now();
  const foreignKeys = database.query("PRAGMA foreign_keys").get() as { foreign_keys?: number } | null;
  const toggleForeignKeys = migration.version === 3 && Number(foreignKeys?.foreign_keys || 0) === 1;
  if (toggleForeignKeys)
    database.exec("PRAGMA foreign_keys = OFF");

  try {
    database.transaction(() => {
      migration.run(database);
      database
        .query("INSERT INTO schema_migrations (version, name, applied_at, duration_ms) VALUES (?, ?, ?, ?)")
        .run(migration.version, migration.name, Date.now(), Date.now() - started);
      setUserVersion(database, migration.version);
    })();
    log("info", "schema migration applied", {
      version: migration.version,
      name: migration.name,
      duration_ms: Date.now() - started,
    });
  } catch (error: any) {
    log("error", "schema migration failed", {
      version: migration.version,
      name: migration.name,
      error: String(error?.message || error),
    });
    throw new MigrationError(
      migration.version,
      migration.name,
      `Migration ${migration.version} (${migration.name}) fehlgeschlagen: ${String(error?.message || error)}`,
    );
  } finally {
    if (toggleForeignKeys)
      database.exec("PRAGMA foreign_keys = ON");
  }
}

/** Apply pending migrations. Throws before changing data if the safety backup fails. */
export function runMigrations(database: Database): MigrationStatus {
  ensureHistoryTable(database);
  const current = currentVersion(database);
  if (current > CURRENT_SCHEMA_VERSION) {
    throw new MigrationError(
      current,
      "database-newer-than-app",
      `Die Datenbank hat Schema-Version ${current}, diese Anwendung unterstützt höchstens ${CURRENT_SCHEMA_VERSION}.`,
    );
  }

  const pending = MIGRATIONS.filter((migration) => migration.version > current);
  if (pending.length) {
    try {
      createPreMigrationBackup(database, current, CURRENT_SCHEMA_VERSION);
    } catch (error: any) {
      log("error", "pre-migration backup failed; startup aborted", { error: String(error?.message || error) });
      throw new MigrationError(current, "pre-migration-backup", `Pre-Migration-Sicherung fehlgeschlagen: ${String(error?.message || error)}`);
    }
    for (const migration of pending)
      applyMigration(database, migration);
  }

  if (userVersion(database) < currentVersion(database))
    setUserVersion(database, currentVersion(database));

  return getMigrationStatus(database);
}

export function getMigrationStatus(database: Database): MigrationStatus {
  const rows = history(database);
  const current = Math.max(userVersion(database), ...rows.map((row) => Number(row.version) || 0));
  return {
    current,
    latest: CURRENT_SCHEMA_VERSION,
    pending: Math.max(0, CURRENT_SCHEMA_VERSION - current),
    history: rows,
    latest_backup: latestPreMigrationBackup(),
  };
}
