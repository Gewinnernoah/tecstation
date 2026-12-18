import { Database } from "bun:sqlite";
import { SCHEMA_INDEXES, SCHEMA_TABLES } from "./schema";
import { chmodSync } from "node:fs";
import { config, ensureDirs } from "./config";
import { DEFAULT_SETTINGS, ROLE_PERMISSIONS, PERMISSIONS } from "./defaults";
import { vaultScopesImplyView } from "./vault-access";
import { runMigrations } from "./migrations";

ensureDirs();

export const db = new Database(config.dbPath, { create: true });

// WAL keeps confirmed transactions consistent across crashes; synchronous can
// be raised to FULL with TEC_SQLITE_SYNCHRONOUS for power-loss durability.
// secure_delete overwrites deleted content and foreign keys stay enforced.
db.exec("PRAGMA busy_timeout = 5000;");
db.exec("PRAGMA journal_mode = WAL;");
db.exec(`PRAGMA synchronous = ${config.sqliteSynchronous};`);
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA secure_delete = ON;");
db.exec("PRAGMA wal_autocheckpoint = 1000;");
db.exec("PRAGMA journal_size_limit = 67108864;");
// Harden SQLite's parser and schema handling where the bundled SQLite supports it.
try {
  db.exec("PRAGMA cell_size_check = ON;");
  db.exec("PRAGMA trusted_schema = OFF;");
} catch {
  /* older SQLite builds ignore unknown pragmas */
}

// The database contains password hashes, vault ciphertext and audit data.
// Restrict it to the service account even when the directory was created by
// an older installation.
function restrictDatabaseFiles() {
  for (const file of [config.dbPath, `${config.dbPath}-wal`, `${config.dbPath}-shm`]) {
    try {
      chmodSync(file, 0o600);
    } catch {
      /* not created yet (WAL/SHM) or a Windows ACL managed by the installer */
    }
  }
}
restrictDatabaseFiles();

// Create missing base tables first. Migrations add columns to old tables, so
// base indexes run afterwards when every referenced column exists.
db.exec(SCHEMA_TABLES);

/* ------------------------------------------------------- schema migrations */

runMigrations(db);
db.exec(SCHEMA_INDEXES);
restrictDatabaseFiles();

/** Core logical relations checked in addition to SQLite's foreign_key_check. */
const ORPHAN_RELATIONS: { table: string; column: string; parent: string }[] = [
  { table: "sessions", column: "user_id", parent: "users" },
  { table: "webauthn_credentials", column: "user_id", parent: "users" },
  { table: "storages", column: "room_id", parent: "rooms" },
  { table: "items", column: "storage_id", parent: "storages" },
  { table: "kit_items", column: "kit_id", parent: "kits" },
  { table: "kit_items", column: "item_id", parent: "items" },
  { table: "loans", column: "teacher_id", parent: "users" },
  { table: "loans", column: "room_id", parent: "rooms" },
  { table: "loan_items", column: "loan_id", parent: "loans" },
  { table: "loan_items", column: "item_id", parent: "items" },
  { table: "tickets", column: "created_by", parent: "users" },
  { table: "tickets", column: "assigned_to", parent: "users" },
  { table: "tickets", column: "room_id", parent: "rooms" },
  { table: "tickets", column: "item_id", parent: "items" },
  { table: "comments", column: "author_id", parent: "users" },
  { table: "repairs", column: "item_id", parent: "items" },
  { table: "repairs", column: "loan_id", parent: "loans" },
  { table: "print_jobs", column: "teacher_id", parent: "users" },
  { table: "print_jobs", column: "printer_id", parent: "printers" },
  { table: "print_jobs", column: "material_id", parent: "filaments" },
  { table: "print_events", column: "job_id", parent: "print_jobs" },
  { table: "filament_transactions", column: "filament_id", parent: "filaments" },
  { table: "filament_transactions", column: "job_id", parent: "print_jobs" },
  { table: "event_tasks", column: "event_id", parent: "events" },
  { table: "event_equipment", column: "event_id", parent: "events" },
  { table: "event_equipment", column: "item_id", parent: "items" },
  { table: "event_schedule", column: "event_id", parent: "events" },
  { table: "event_materials", column: "event_id", parent: "events" },
  { table: "event_crew", column: "event_id", parent: "events" },
  { table: "event_budget", column: "event_id", parent: "events" },
  { table: "event_logs", column: "event_id", parent: "events" },
  { table: "task_members", column: "project_id", parent: "task_projects" },
  { table: "task_members", column: "user_id", parent: "users" },
  { table: "task_boards", column: "project_id", parent: "task_projects" },
  { table: "task_columns", column: "board_id", parent: "task_boards" },
  { table: "task_sprints", column: "project_id", parent: "task_projects" },
  { table: "task_labels", column: "project_id", parent: "task_projects" },
  { table: "tasks", column: "project_id", parent: "task_projects" },
  { table: "tasks", column: "board_id", parent: "task_boards" },
  { table: "tasks", column: "column_id", parent: "task_columns" },
  { table: "tasks", column: "sprint_id", parent: "task_sprints" },
  { table: "tasks", column: "assignee_id", parent: "users" },
  { table: "tasks", column: "event_id", parent: "events" },
  { table: "task_checklist", column: "task_id", parent: "tasks" },
  { table: "task_time_entries", column: "task_id", parent: "tasks" },
  { table: "task_dependencies", column: "task_id", parent: "tasks" },
  { table: "task_dependencies", column: "depends_on_id", parent: "tasks" },
  { table: "task_label_links", column: "task_id", parent: "tasks" },
  { table: "saved_views", column: "user_id", parent: "users" },
];

function schemaObjectExists(database: Database, type: "table" | "column", name: string, table?: string): boolean {
  if (type === "table")
    return Boolean(database.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  const columns = database.query(`PRAGMA table_info("${table}")`).all() as { name?: string }[];
  return columns.some((column) => column.name === name);
}

/** Find orphaned references that the application-level relations rely on. */
function orphanRelations(database: Database): { relation: string; count: number }[] {
  const results: { relation: string; count: number }[] = [];
  for (const relation of ORPHAN_RELATIONS) {
    if (!schemaObjectExists(database, "table", relation.table)) continue;
    if (!schemaObjectExists(database, "column", relation.column, relation.table)) continue;
    if (!schemaObjectExists(database, "table", relation.parent)) continue;
    if (!schemaObjectExists(database, "column", "id", relation.parent)) continue;
    try {
      const row = database
        .query(
          `SELECT count(*) AS c FROM "${relation.table}" child
           LEFT JOIN "${relation.parent}" parent ON parent.id = child."${relation.column}"
           WHERE child."${relation.column}" IS NOT NULL AND child."${relation.column}" != '' AND parent.id IS NULL`
        )
        .get() as { c?: number } | null;
      const count = Number(row?.c || 0);
      if (count > 0) results.push({ relation: `${relation.table}.${relation.column} -> ${relation.parent}.id`, count });
    } catch {
      /* A legacy table with an unexpected shape must not break diagnostics. */
    }
  }
  return results;
}

/** Run SQLite integrity, foreign-key and application relation checks. */
export function databaseHealth(database: Database = db, options: { checkOrphans?: boolean } = {}) {
  try {
    const rows = database.query("PRAGMA quick_check").all() as Record<string, unknown>[];
    const messages = rows.map((row) => String(Object.values(row)[0] ?? "unknown"));
    const quickOk = rows.length > 0 && messages.every((message) => message.toLowerCase() === "ok");
    const foreignKeyViolations = quickOk
      ? (database.query("PRAGMA foreign_key_check").all() as unknown[]).length
      : 0;
    const orphans = quickOk && options.checkOrphans !== false ? orphanRelations(database) : [];
    return {
      ok: quickOk && foreignKeyViolations === 0,
      quick_check: quickOk ? "ok" : messages.join("; ").slice(0, 500),
      foreign_key_violations: foreignKeyViolations,
      orphan_records: orphans.reduce((sum, item) => sum + item.count, 0),
      orphan_relations: orphans,
    };
  } catch (error: any) {
    return {
      ok: false,
      quick_check: String(error?.message || error).slice(0, 500),
      foreign_key_violations: 0,
      orphan_records: 0,
      orphan_relations: [],
    };
  }
}

const startupHealth = databaseHealth(db, { checkOrphans: false });
if (!startupHealth.ok) {
  db.close();
  throw new Error(`SQLite-Integritätsprüfung beim Start fehlgeschlagen: ${startupHealth.quick_check}`);
}


export const now = () => Date.now();
export const uid = () => crypto.randomUUID();

export function q<T = any>(sql: string) {
  return db.query(sql) as unknown as {
    all: (...params: any[]) => T[];
    get: (...params: any[]) => T | null;
    run: (...params: any[]) => { changes: number; lastInsertRowid: number | bigint };
  };
}

export function tx<T>(fn: () => T): T {
  return db.transaction(fn)();
}

/* ---------------------------------------------------------------- settings */

let settingsCache = new Map<string, any>();

export function getSettings(): Record<string, any> {
  if (settingsCache.size === 0) {
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) settingsCache.set(key, structuredClone(value));
    const rows = q<{ key: string; value: string }>("SELECT key, value FROM settings").all();
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.value);
        const base = settingsCache.get(row.key);
        settingsCache.set(
          row.key,
          base && typeof base === "object" && !Array.isArray(base) && parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? deepMerge(structuredClone(base), parsed)
            : parsed
        );
      } catch {
        /* ignore malformed */
      }
    }
    settingsCache.set("_meta", {
      app_name: config.appName,
      version: config.version,
    });
  }
  return Object.fromEntries(settingsCache);
}

export function getSetting<T = any>(key: string): T {
  return getSettings()[key] as T;
}

function deepMerge(target: any, patch: any) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (v && typeof v === "object" && !Array.isArray(v) && target[k] && typeof target[k] === "object" && !Array.isArray(target[k])) {
      deepMerge(target[k], v);
    } else {
      target[k] = v;
    }
  }
  return target;
}

export function saveSettingGroup(key: string, patch: any) {
  const current = getSetting(key) || {};
  const merged = deepMerge(structuredClone(current), patch || {});
  q("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").run(
    key,
    JSON.stringify(merged),
    now()
  );
  settingsCache.clear();
  return merged;
}

export function setSetting(key: string, value: any) {
  q("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").run(
    key,
    JSON.stringify(value),
    now()
  );
  settingsCache.clear();
}

/* --------------------------------------------------------------- counters */

export function nextSeq(key: string): number {
  const row = q<{ value: number }>("SELECT value FROM counters WHERE key = ?").get(key);
  const next = (row?.value || 0) + 1;
  q("INSERT INTO counters (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, next);
  return next;
}

export function nextCode(prefix: string, width = 4): string {
  const year = new Date().getFullYear();
  const key = `${prefix}-${year}`;
  const seq = nextSeq(key);
  return `${prefix}-${year}-${String(seq).padStart(width, "0")}`;
}

/* ------------------------------------------------------------ permissions */

export function effectivePermissions(user: any): string[] {
  if (!user) return [];
  const base = new Set(ROLE_PERMISSIONS[user.role] || []);
  const parseList = (value: any): string[] => {
    try {
      const parsed = typeof value === "string" ? JSON.parse(value || "[]") : value;
      return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
    } catch {
      return [];
    }
  };
  const grants = parseList(user.permissions);
  const denied = parseList(user.denied_permissions);
  for (const g of grants) if ((PERMISSIONS as string[]).includes(g)) base.add(g);
  if (vaultScopesImplyView(base)) base.add("passwords.view");
  for (const d of denied) base.delete(d);
  return [...base];
}

export function can(user: any, perm: string): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return effectivePermissions(user).includes(perm);
}

export function requirePerm(user: any, perm: string) {
  if (!can(user, perm)) {
    const err: any = new Error(`Fehlende Berechtigung: ${perm}`);
    err.status = 403;
    err.code = "FORBIDDEN";
    throw err;
  }
}

/* ------------------------------------------------------------------ audit */

export function audit(userId: string | null, action: string, entityType: string | null, entityId: string | null, details: any, ip?: string) {
  try {
    q("INSERT INTO audit_log (ts, user_id, action, entity_type, entity_id, details, ip) VALUES (?,?,?,?,?,?,?)").run(
      now(),
      userId,
      action,
      entityType,
      entityId,
      details ? JSON.stringify(details) : null,
      ip || null
    );
  } catch (err) {
    console.error("[audit] failed", err);
  }
}

/* ---------------------------------------------------------- notifications */

export function notify(input: {
  userId?: string | null;
  role?: string | null;
  kind: string;
  title: string;
  body?: string;
  level?: "info" | "warn" | "crit" | "success";
  link?: string;
  dedupeKey?: string;
  dedupeHours?: number;
}) {
  try {
    if (input.dedupeKey) {
      const windowMs = (input.dedupeHours ?? 12) * 3600000;
      const existing = q("SELECT id FROM notifications WHERE dedupe_key = ? AND created_at > ?").get(input.dedupeKey, now() - windowMs);
      if (existing) return null;
    }
    const id = uid();
    const createdAt = now();
    const level = input.level || "info";
    q(
      "INSERT INTO notifications (id, user_id, role, kind, title, body, level, link, read, created_at, dedupe_key) VALUES (?,?,?,?,?,?,?,?,0,?,?)"
    ).run(id, input.userId || null, input.role || null, input.kind, input.title, input.body || null, level, input.link || null, createdAt, input.dedupeKey || null);
    try {
      const settings = getSetting("notifications") || {};
      const rank: Record<string, number> = { info: 0, success: 1, warn: 2, crit: 3 };
      const minRank = rank[settings.webhook_min_level || "warn"] ?? 2;
      if (settings.external_enabled && (rank[level] ?? 0) >= minRank) {
        const payload = { id, kind: input.kind, title: input.title, body: input.body || "", level, link: input.link || "", role: input.role || null, created_at: createdAt };
        if (String(settings.webhook_url || "").trim()) {
          q("INSERT INTO external_notifications (id, notification_id, channel, target, payload, status, attempts, created_at) VALUES (?,?,?,?,?,'pending',0,?)").run(
            uid(),
            id,
            "webhook",
            String(settings.webhook_url).trim(),
            JSON.stringify(payload),
            createdAt
          );
        }
        if (settings.email_enabled && String(settings.email_to || settings.smtp_from || "").trim()) {
          let email = String(settings.email_to || "").trim();
          if (!email && input.userId) email = q<any>("SELECT email FROM users WHERE id = ?").get(input.userId)?.email || "";
          if (email) {
            q("INSERT INTO external_notifications (id, notification_id, channel, target, payload, status, attempts, created_at) VALUES (?,?,?,?,?,'pending',0,?)").run(
              uid(),
              id,
              "email",
              email,
              JSON.stringify(payload),
              createdAt
            );
          }
        }
      }
    } catch {
      /* external delivery is best effort and must never block notifications */
    }
    return id;
  } catch (err) {
    console.error("[notify] failed", err);
    return null;
  }
}

export function notifyStaff(
  kind: string,
  title: string,
  body: string,
  link?: string,
  level: "info" | "warn" | "crit" | "success" = "info",
  dedupeKey?: string
) {
  notify({ role: "staff", kind, title, body, link, level, dedupeKey });
  notify({ role: "admin", kind, title, body, link, level, dedupeKey: dedupeKey ? dedupeKey + ":admin" : undefined });
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function dbStats() {
  const pageCount = q<{ page_count: number }>("PRAGMA page_count").get()?.page_count || 0;
  const pageSize = q<{ page_size: number }>("PRAGMA page_size").get()?.page_size || 0;
  const wal = q<{ page_count: number }>("PRAGMA wal_page_count").get()?.page_count || 0;
  return { pageCount, pageSize, walPages: wal, sizeBytes: pageCount * pageSize, walBytes: wal * pageSize };
}

