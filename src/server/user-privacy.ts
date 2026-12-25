import { rmSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { db, now, q, tx } from "./db";
import { bad } from "./http";

/**
 * Personal-data export and account erasure (Privatsphäre / DSGVO).
 *
 * Erasing never rewrites operational history or the audit trail:
 * - `anonymize` keeps the users row (and therefore every ID reference) and
 *   replaces all personal profile/auth data with a neutral pseudonym.
 * - `delete` removes the users row only when no operational/history table
 *   still references it. Otherwise the caller must anonymize.
 */

type Row = Record<string, any>;
type EraseMode = "anonymize" | "delete";

type ActivityDefinition = { key: string; table: string; columns: string[] };

const ACTIVITY_DEFINITIONS: ActivityDefinition[] = [
  { key: "loans", table: "loans", columns: ["teacher_id", "requested_by", "approved_by", "issued_by", "returned_by"] },
  { key: "loan_series", table: "loan_series", columns: ["teacher_id", "requested_by"] },
  { key: "loan_items", table: "loan_items", columns: ["return_requested_by", "return_confirmed_by"] },
  { key: "tickets", table: "tickets", columns: ["created_by", "assigned_to"] },
  { key: "comments", table: "comments", columns: ["author_id"] },
  { key: "attachments", table: "attachments", columns: ["uploaded_by"] },
  { key: "repairs", table: "repairs", columns: ["reported_by"] },
  { key: "print_jobs", table: "print_jobs", columns: ["teacher_id", "reviewed_by", "picked_up_by"] },
  { key: "filament_transactions", table: "filament_transactions", columns: ["user_id"] },
  { key: "consumable_moves", table: "consumable_moves", columns: ["user_id"] },
  { key: "inventory_audits", table: "inventory_audits", columns: ["started_by"] },
  { key: "network_samples", table: "network_samples", columns: ["user_id"] },
  { key: "knowledge_articles", table: "knowledge_articles", columns: ["author_id"] },
  { key: "events", table: "events", columns: ["organizer_id"] },
  { key: "event_tasks", table: "event_tasks", columns: ["assignee_id"] },
  { key: "event_crew", table: "event_crew", columns: ["user_id"] },
  { key: "event_budget", table: "event_budget", columns: ["created_by"] },
  { key: "event_logs", table: "event_logs", columns: ["created_by"] },
  { key: "task_projects", table: "task_projects", columns: ["owner_id"] },
  { key: "task_members", table: "task_members", columns: ["user_id"] },
  { key: "tasks", table: "tasks", columns: ["assignee_id", "created_by"] },
  { key: "task_time_entries", table: "task_time_entries", columns: ["user_id"] },
  { key: "task_activity", table: "task_activity", columns: ["user_id"] },
  { key: "ticket_templates", table: "ticket_templates", columns: ["created_by"] },
  { key: "item_events", table: "item_events", columns: ["user_id"] },
  { key: "import_batches", table: "import_batches", columns: ["user_id", "undone_by"] },
  { key: "maintenance_tasks", table: "maintenance_tasks", columns: ["assignee_id", "created_by"] },
  { key: "maintenance_evidence", table: "maintenance_evidence", columns: ["completed_by"] },
  { key: "permission_presets_created", table: "permission_presets", columns: ["created_by"] },
  { key: "saved_views", table: "saved_views", columns: ["user_id"] },
];

/** Tables that hold a person's current/personal data and are removed on erasure. */
const PERSONAL_ONLY_TABLES = new Set(["task_members", "saved_views"]);

/** Vault rows keep a pseudonymous account ID in their audit/activity columns. */
const VAULT_ACTIVITY: ActivityDefinition = {
  key: "vault_entries",
  table: "vault_entries",
  columns: ["created_by", "updated_by", "last_revealed_by"],
};

/** Operational and history references that make a hard delete unsafe. */
const HISTORY_DEFINITIONS = [
  ...ACTIVITY_DEFINITIONS.filter((definition) => !PERSONAL_ONLY_TABLES.has(definition.table)),
  VAULT_ACTIVITY,
];

const VAULT_COLUMNS = [
  "id",
  "name",
  "category",
  "url",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
  "last_revealed_at",
  "last_revealed_by",
  "reveal_count",
];

function tableExists(table: string): boolean {
  try {
    return Boolean(db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
  } catch {
    return false;
  }
}

function columnsOf(table: string): string[] {
  try {
    return (db.query(`PRAGMA table_info("${table.replace(/"/g, '""')}")`).all() as Row[])
      .map((column) => String(column.name || ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function usableColumns(table: string, columns: string[]): string[] {
  if (!tableExists(table)) return [];
  const existing = new Set(columnsOf(table));
  return columns.filter((column) => existing.has(column));
}

function rowsWhere(table: string, columns: string[], userId: string): Row[] {
  const usable = usableColumns(table, columns);
  if (!usable.length) return [];
  const where = usable.map((column) => `"${column}" = ?`).join(" OR ");
  return q<Row>(`SELECT * FROM "${table}" WHERE ${where}`).all(...usable.map(() => userId));
}

function countWhere(table: string, columns: string[], userId: string): number {
  const usable = usableColumns(table, columns);
  if (!usable.length) return 0;
  const where = usable.map((column) => `"${column}" = ?`).join(" OR ");
  return Number(q<{ c: number }>(`SELECT count(*) AS c FROM "${table}" WHERE ${where}`).get(...usable.map(() => userId))?.c || 0);
}

function parseList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string" || !value.trim()) return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function removeStoredAvatar(file: string | null | undefined): void {
  const rel = String(file || "");
  if (!/^uploads\/avatars\/[A-Za-z0-9._-]+$/.test(rel)) return;
  try {
    rmSync(join(config.dataDir, rel), { force: true });
  } catch {
    /* database reference is cleared even when the file is already gone or locked */
  }
}

/** Count every operational/history row that still references this account. */
export function historyReferenceCounts(userId: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const definition of HISTORY_DEFINITIONS) {
    const count = countWhere(definition.table, definition.columns, userId);
    if (count > 0) counts[definition.key] = count;
  }
  return counts;
}

function permissionGroupsFor(user: Row): { id: string; name: string; description: string | null; permissions: string[]; builtin: boolean }[] {
  const rows: Row[] = [];
  if (tableExists("user_permission_presets") && tableExists("permission_presets")) {
    rows.push(
      ...q<Row>(
        `SELECT p.id, p.name, p.description, p.permissions, p.builtin
         FROM permission_presets p
         JOIN user_permission_presets up ON up.preset_id = p.id
         WHERE up.user_id = ?
         ORDER BY p.builtin DESC, p.name, p.id`,
      ).all(user.id),
    );
  }
  // Legacy accounts created before multi-group assignments only carry the mirror column.
  const legacyId = user.permission_preset_id ? String(user.permission_preset_id) : "";
  if (legacyId && !rows.some((row) => String(row.id) === legacyId) && tableExists("permission_presets")) {
    const legacy = q<Row>("SELECT id, name, description, permissions, builtin FROM permission_presets WHERE id = ?").get(legacyId);
    if (legacy) rows.push(legacy);
  }
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name || ""),
    description: row.description ?? null,
    permissions: parseList(row.permissions),
    builtin: Boolean(row.builtin),
  }));
}

/**
 * Build a complete structured export of one person's stored data.
 * Credentials and secret material (password hash, TOTP secret, token hashes,
 * vault ciphertext, recovery-code hashes, calendar feed token) are never included.
 */
export function buildPersonalDataExport(userId: string) {
  const target = q<Row>("SELECT * FROM users WHERE id = ?").get(userId);
  if (!target) throw bad("Benutzer nicht gefunden.", 404, "NOT_FOUND");

  const presetIds = tableExists("user_permission_presets")
    ? q<{ preset_id: string }>("SELECT preset_id FROM user_permission_presets WHERE user_id = ? ORDER BY assigned_at, preset_id")
        .all(userId)
        .map((row) => String(row.preset_id))
    : [];
  const effectivePresetIds = presetIds.length ? presetIds : target.permission_preset_id ? [String(target.permission_preset_id)] : [];

  const sessions = tableExists("sessions")
    ? q<Row>(
        "SELECT id, created_at, last_seen, ip, user_agent, kind, revoked FROM sessions WHERE user_id = ? ORDER BY created_at DESC",
      ).all(userId)
    : [];
  const passkeys = tableExists("webauthn_credentials")
    ? q<Row>("SELECT id, label, transports, created_at, last_used_at FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at DESC")
        .all(userId)
        .map((row) => ({ ...row, transports: parseMaybeJson(row.transports) }))
    : [];
  const recoveryCodesRemaining = tableExists("user_recovery_codes")
    ? Number(q<{ c: number }>("SELECT count(*) AS c FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL").get(userId)?.c || 0)
    : 0;
  const calendarToken = tableExists("calendar_tokens")
    ? q<{ created_at: number }>("SELECT created_at FROM calendar_tokens WHERE user_id = ?").get(userId)
    : null;

  const logins = tableExists("logins")
    ? q<Row>(
        `SELECT id, ts, username, ok, method, ip, reason FROM logins
         WHERE user_id = ? OR lower(username) = lower(?) ORDER BY ts, id`,
      ).all(userId, String(target.username || ""))
    : [];
  const notifications = tableExists("notifications")
    ? q<Row>("SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC").all(userId)
    : [];
  const notificationReads = tableExists("notification_reads")
    ? q<Row>(
        `SELECT nr.notification_id, nr.read_at, n.kind, n.title, n.body, n.link, n.role, n.created_at
         FROM notification_reads nr
         LEFT JOIN notifications n ON n.id = nr.notification_id
         WHERE nr.user_id = ? ORDER BY nr.read_at DESC`,
      ).all(userId)
    : [];
  const auditRows = tableExists("audit_log")
    ? q<Row>(
        `SELECT id, ts, user_id, action, entity_type, entity_id, details, ip
         FROM audit_log
         WHERE user_id = ? OR (entity_type = 'user' AND entity_id = ?)
         ORDER BY ts, id`,
      ).all(userId, userId)
    : [];
  const vaultActivity = tableExists("vault_entries")
    ? rowsWhere("vault_entries", ["created_by", "updated_by", "last_revealed_by"], userId).map((row) => {
        const entry: Row = {};
        for (const column of VAULT_COLUMNS) if (Object.prototype.hasOwnProperty.call(row, column)) entry[column] = row[column];
        return entry;
      })
    : [];

  const activity: Record<string, Row[]> = {};
  for (const definition of ACTIVITY_DEFINITIONS) {
    activity[definition.key] = rowsWhere(definition.table, definition.columns, userId);
  }

  const profile = {
    id: String(target.id),
    username: target.username ?? null,
    display_name: target.display_name ?? null,
    email: target.email ?? null,
    role: target.role ?? null,
    active: Boolean(target.active),
    subject: target.subject ?? null,
    class_code: target.class_code ?? null,
    card_code: target.card_code ?? null,
    permissions: parseList(target.permissions),
    denied_permissions: parseList(target.denied_permissions),
    permission_preset_id: target.permission_preset_id ?? null,
    permission_preset_ids: effectivePresetIds,
    auto_logout_exempt: Boolean(target.auto_logout_exempt),
    idle_minutes: target.idle_minutes ?? null,
    avatar_color: target.avatar_color ?? null,
    avatar_file: target.avatar_file ?? null,
    must_change_password: Boolean(target.must_change_password),
    created_at: target.created_at ?? null,
    last_login_at: target.last_login_at ?? null,
    failed_attempts: Number(target.failed_attempts || 0),
    locked_until: target.locked_until ?? null,
    anonymized_at: target.anonymized_at ?? null,
    password_set: Boolean(target.password_hash),
    two_factor_enabled: Boolean(target.totp_enabled),
  };

  return {
    format: "tecstation-personal-data-export",
    version: 1,
    exported_at: now(),
    profile,
    permission_groups: permissionGroupsFor(target),
    security: {
      passkeys,
      recovery_codes_remaining: recoveryCodesRemaining,
      active_sessions: sessions.filter((session) => !session.revoked).length,
      sessions,
      calendar_token: { present: Boolean(calendarToken), created_at: calendarToken?.created_at ?? null },
    },
    logins,
    notifications,
    notification_reads: notificationReads,
    vault_activity: vaultActivity,
    audit: auditRows.map((row) => ({
      id: row.id,
      ts: row.ts,
      user_id: row.user_id ?? null,
      action: row.action,
      entity_type: row.entity_type ?? null,
      entity_id: row.entity_id ?? null,
      details: parseMaybeJson(row.details),
      ip: row.ip ?? null,
    })),
    activity,
  };
}

const AUDIT_IDENTIFIER_KEYS = new Set(["username", "display_name", "email", "card_code", "subject", "class_code"]);
const AUDIT_REDACTED = "[anonymisiert]";

/** Redact direct account identifier fields inside audit details while keeping the event itself. */
function sanitizeAuditValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => sanitizeAuditValue(entry));
  if (value && typeof value === "object") {
    const result: Row = {};
    for (const [key, entry] of Object.entries(value as Row)) {
      if (AUDIT_IDENTIFIER_KEYS.has(key.toLowerCase()) && (typeof entry === "string" || typeof entry === "number")) {
        result[key] = entry === "" || entry === null ? entry : AUDIT_REDACTED;
      } else {
        result[key] = sanitizeAuditValue(entry);
      }
    }
    return result;
  }
  return value;
}

/**
 * Pseudonymize identifiers in audit details for the erased account. Only rows
 * owned by or explicitly about that account are touched, so unrelated audit
 * entries that merely mention a similar word stay intact. Rows, timestamps,
 * actions and entity IDs stay usable; direct identifier fields (old username,
 * display name, e-mail, card/subject/class data) are redacted.
 */
function scrubAuditIdentifiers(target: Row): void {
  if (!tableExists("audit_log")) return;
  const id = String(target.id);
  const rows = q<Row>(
    "SELECT id, details FROM audit_log WHERE user_id = ? OR (entity_type = 'user' AND entity_id = ?)",
  ).all(id, id);
  for (const row of rows) {
    if (row.details === null || row.details === undefined) continue;
    const parsed = parseMaybeJson(row.details);
    const sanitized = sanitizeAuditValue(parsed);
    if (typeof parsed === "object" && parsed !== null) {
      const next = JSON.stringify(sanitized);
      if (next !== row.details) q("UPDATE audit_log SET details = ? WHERE id = ?").run(next, row.id);
    } else if (typeof sanitized === "string" && sanitized !== row.details) {
      q("UPDATE audit_log SET details = ? WHERE id = ?").run(sanitized, row.id);
    }
  }
}

function pseudonymFor(target: Row): string {
  const base = String(target.id || "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 8)
    .toLowerCase() || "konto";
  let candidate = `geloescht-${base}`;
  let suffix = 2;
  while (q<{ id: string }>("SELECT id FROM users WHERE lower(username) = lower(?) AND id != ?").get(candidate, target.id)) {
    candidate = `geloescht-${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function cleanupPersonalRows(target: Row): void {
  const id = String(target.id);
  const oldUsername = String(target.username || "");
  const oldEmail = String(target.email || "").trim();

  // Queued external notifications must not keep sending to a removed recipient.
  if (tableExists("external_notifications")) {
    const linkedNotifications = tableExists("notifications")
      ? q<{ id: string }>("SELECT id FROM notifications WHERE user_id = ?").all(id)
      : [];
    for (const notification of linkedNotifications) {
      q("DELETE FROM external_notifications WHERE notification_id = ?").run(notification.id);
    }
    if (oldEmail) {
      q(
        `UPDATE external_notifications
         SET target = NULL, status = CASE WHEN status = 'pending' THEN 'filtered' ELSE status END
         WHERE lower(target) = lower(?)`,
      ).run(oldEmail);
    }
  }

  for (const table of [
    "sessions",
    "webauthn_credentials",
    "webauthn_challenges",
    "two_factor_challenges",
    "user_recovery_codes",
    "calendar_tokens",
    "user_permission_presets",
    "saved_views",
    "task_members",
    "notification_reads",
    "notifications",
  ]) {
    if (usableColumns(table, ["user_id"]).length) q(`DELETE FROM "${table}" WHERE user_id = ?`).run(id);
  }

  if (tableExists("logins")) {
    if (oldUsername) {
      q("DELETE FROM logins WHERE user_id = ? OR lower(username) = lower(?)").run(id, oldUsername);
    } else {
      q("DELETE FROM logins WHERE user_id = ?").run(id);
    }
  }

  // Contact snapshots in event crews are personal data; keep the crew entry
  // itself (event history) but remove phone/e-mail and anonymize the name.
  if (tableExists("event_crew")) {
    const crewColumns = new Set(columnsOf("event_crew"));
    if (crewColumns.has("user_id")) {
      q("UPDATE event_crew SET name = 'Anonymisiertes Crew-Mitglied', email = NULL, phone = NULL WHERE user_id = ?").run(id);
    }
    if (oldEmail && crewColumns.has("email")) {
      q("UPDATE event_crew SET email = NULL, phone = NULL WHERE lower(email) = lower(?)").run(oldEmail);
    }
  }
}

/**
 * Anonymize an account (keeps IDs and history) or delete a history-free account.
 * Route-level checks (permissions, confirmation, self, last admin) stay in the route.
 */
export function eraseUserAccount(target: Row, mode: EraseMode): {
  ok: true;
  mode: EraseMode;
  user_id: string;
  username?: string;
  anonymized_at?: number;
  deleted?: boolean;
  history: Record<string, number>;
} {
  if (mode !== "anonymize" && mode !== "delete") throw bad("Unbekannter Löschmodus.", 400, "INVALID_MODE");
  const id = String(target.id);
  const history = historyReferenceCounts(id);
  const historyTotal = Object.values(history).reduce((sum, count) => sum + count, 0);
  if (mode === "delete" && historyTotal > 0) {
    const summary = Object.entries(history).map(([key, count]) => `${key}: ${count}`).join(", ");
    throw bad(
      `Dieses Konto hat noch ${historyTotal} Verlaufseinträge (${summary}). Ein endgültiges Löschen würde Verlauf und Nachvollziehbarkeit beschädigen. Bitte das Konto stattdessen anonymisieren.`,
      409,
      "HAS_HISTORY",
    );
  }

  const ts = now();
  const oldAvatar = target.avatar_file || null;
  const pseudonym = mode === "anonymize" ? pseudonymFor(target) : undefined;
  const unusablePasswordHash = `!disabled-${crypto.randomUUID()}`;

  tx(() => {
    scrubAuditIdentifiers(target);
    cleanupPersonalRows(target);
    if (mode === "anonymize") {
      q(
        `UPDATE users SET
           username = ?, display_name = ?, email = NULL, password_hash = ?,
           totp_secret = NULL, totp_enabled = 0, totp_last_step = NULL, totp_confirmed_at = NULL,
           totp_failed_attempts = 0, totp_locked_until = NULL, totp_required_until = NULL,
           must_change_password = 0, active = 0, permissions = '[]', denied_permissions = '[]',
           permission_preset_id = NULL, auto_logout_exempt = 0, idle_minutes = NULL,
           subject = NULL, class_code = NULL, card_code = NULL, avatar_color = NULL, avatar_file = NULL,
           last_login_at = NULL, failed_attempts = 0, locked_until = NULL, anonymized_at = ?
         WHERE id = ?`,
      ).run(pseudonym || `geloescht-${id.slice(0, 8)}`, "Anonymisiertes Konto", unusablePasswordHash, ts, id);
    } else {
      q("DELETE FROM users WHERE id = ?").run(id);
    }
  });

  removeStoredAvatar(oldAvatar);
  return mode === "anonymize"
    ? { ok: true, mode, user_id: id, username: pseudonym, anonymized_at: ts, history }
    : { ok: true, mode, user_id: id, deleted: true, history };
}
