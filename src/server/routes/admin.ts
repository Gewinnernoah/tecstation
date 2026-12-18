import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { config } from "../config";
import { audit, can, databaseHealth, db, dbStats, effectivePermissions, getSettings, getSetting, now, q, requirePerm, saveSettingGroup, tx, uid } from "../db";
import { hashPassword, passkeysForUser, publicUser, revokeSession, validatePassword } from "../auth";
import { bad, csvResponse, DEL, GET, PATCH, POST, listRoutes } from "../http";
import { changed } from "../realtime";
import { PERMISSIONS, PERMISSION_GROUPS, PERMISSION_LABELS, ROLE_LABELS, ROLE_PERMISSIONS, DEFAULT_SETTINGS } from "../defaults";
import { assertCanAssignRole, assertCanGrantPermissions, assertCanManageAccount } from "../account-policy";
import { log, logFiles, tailLogs } from "../logger";
import { getSchedulerStatus, runProbesNow } from "../scheduler";
import { seedDemoSchool } from "../seed";
import { ensureSchoolRooms, purgeDemoRooms } from "../school-rooms";
import { getBackupVerification, listBackupFiles, verifyLatestBackup } from "../backup-verification";
import { createBackupBundle, pruneBackups } from "../backup-bundle";
import { getMigrationStatus } from "../migrations";
import { getKeyringStatus } from "../secrets";
import { testExternalNotifications } from "../external-notify";
import { runSystemCheck } from "../system-check";

const SETTING_GROUPS = ["school", "branding", "security", "schedule", "lending", "monitoring", "prints", "inventory", "retention", "notifications", "tickets", "facilities"];

function adminCount() {
  return q<any>("SELECT count(*) AS c FROM users WHERE role = 'admin' AND active = 1").get()?.c || 0;
}

function requireAdmin(user: any) {
  if (user?.role !== "admin") {
    throw bad("Nur Administratorinnen und Administratoren dürfen diese Aktion ausführen.", 403, "ADMIN_REQUIRED");
  }
}

function assertNotSelfAccessChange(actor: any, target: any, body: any) {
  if (actor?.role === "admin" || actor?.id !== target?.id) return;
  for (const key of ["role", "permissions", "denied_permissions", "active", "auto_logout_exempt", "idle_minutes"]) {
    if (key in body) {
      throw bad("Sie können Ihre eigenen Zugriffsrechte nicht selbst ändern.", 403, "SELF_ESCALATION");
    }
  }
}

function storedPermissionList(value: any): string[] {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function sanitizePermissionList(value: any): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.map((entry: any) => String(entry)).filter((entry: string) => (PERMISSIONS as string[]).includes(entry))
    ),
  ];
}

GET("/api/admin/meta", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  return ctx.json({
    permissions: PERMISSIONS,
    permission_groups: PERMISSION_GROUPS,
    permission_labels: PERMISSION_LABELS,
    roles: ROLE_PERMISSIONS,
    role_labels: ROLE_LABELS,
    setting_groups: SETTING_GROUPS,
    defaults: DEFAULT_SETTINGS,
    version: config.version,
  });
}, { permission: "users.manage" });

GET("/api/system-check", async (ctx) => {
  requirePerm(ctx.user, "diagnostics.view");
  return ctx.json(await runSystemCheck());
}, { permission: "diagnostics.view" });

/* ---------------------------------------------------------- permission presets */

function serializePreset(row: any) {
  return { ...row, builtin: Boolean(row.builtin), permissions: JSON.parse(row.permissions || "[]") };
}

GET("/api/admin/permission-presets", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const rows = q<any>("SELECT * FROM permission_presets ORDER BY builtin DESC, name").all();
  return ctx.json({ presets: rows.map(serializePreset) });
}, { permission: "users.manage" });

POST("/api/admin/permission-presets", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const b = await ctx.body();
  const name = String(b.name || "").trim();
  if (name.length < 2) throw bad("Bitte einen Namen für die Vorlage eingeben.", 400, "INVALID_NAME");
  if (q<any>("SELECT id FROM permission_presets WHERE lower(name) = lower(?)").get(name)) throw bad("Eine Vorlage mit diesem Namen existiert bereits.", 409, "DUPLICATE");
  const permissions = sanitizePermissionList(b.permissions);
  if (!permissions.length) throw bad("Bitte mindestens eine Berechtigung auswählen.", 400, "EMPTY_PRESET");
  assertCanGrantPermissions(ctx.user, permissions);
  const id = uid();
  q(
    "INSERT INTO permission_presets (id, name, description, permissions, builtin, created_by, created_at, updated_at) VALUES (?,?,?,?,0,?,?,?)"
  ).run(id, name, String(b.description || "").trim() || null, JSON.stringify(permissions), ctx.user.id, now(), now());
  audit(ctx.user.id, "permission_preset.created", "permission_preset", id, { name, permissions }, ctx.ip);
  return ctx.json({ ok: true, preset: serializePreset(q<any>("SELECT * FROM permission_presets WHERE id = ?").get(id)) }, 201);
}, { permission: "users.manage" });

PATCH("/api/admin/permission-presets/:id", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const row = q<any>("SELECT * FROM permission_presets WHERE id = ?").get(ctx.params.id);
  if (!row) throw bad("Vorlage nicht gefunden.", 404);
  if (row.builtin) throw bad("Standardvorlagen können nur kopiert, nicht geändert werden.", 409, "BUILTIN");
  const b = await ctx.body();
  const name = b.name === undefined ? row.name : String(b.name || "").trim();
  if (name.length < 2) throw bad("Bitte einen Namen für die Vorlage eingeben.", 400, "INVALID_NAME");
  if (q<any>("SELECT id FROM permission_presets WHERE lower(name) = lower(?) AND id != ?").get(name, row.id)) throw bad("Eine Vorlage mit diesem Namen existiert bereits.", 409, "DUPLICATE");
  const permissions = b.permissions === undefined
    ? sanitizePermissionList(JSON.parse(row.permissions || "[]"))
    : sanitizePermissionList(b.permissions);
  if (!permissions.length) throw bad("Bitte mindestens eine Berechtigung auswählen.", 400, "EMPTY_PRESET");
  assertCanGrantPermissions(ctx.user, permissions);
  q("UPDATE permission_presets SET name=?, description=?, permissions=?, updated_at=? WHERE id=?").run(
    name,
    b.description === undefined ? row.description : String(b.description || "").trim() || null,
    JSON.stringify(permissions),
    now(),
    row.id
  );
  audit(ctx.user.id, "permission_preset.updated", "permission_preset", row.id, { name, permissions }, ctx.ip);
  return ctx.json({ ok: true, preset: serializePreset(q<any>("SELECT * FROM permission_presets WHERE id = ?").get(row.id)) });
}, { permission: "users.manage" });

DEL("/api/admin/permission-presets/:id", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const row = q<any>("SELECT id, builtin FROM permission_presets WHERE id = ?").get(ctx.params.id);
  if (!row) throw bad("Vorlage nicht gefunden.", 404);
  if (row.builtin) throw bad("Standardvorlagen können nicht gelöscht werden.", 409, "BUILTIN");
  q("DELETE FROM permission_presets WHERE id = ?").run(row.id);
  audit(ctx.user.id, "permission_preset.deleted", "permission_preset", row.id, {}, ctx.ip);
  return ctx.json({ ok: true });
}, { permission: "users.manage" });

/* --------------------------------------------------------------------- users */

GET("/api/admin/users", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const users = q<any>(
    `SELECT u.id, u.username, u.display_name, u.email, u.role, u.active, u.permissions, u.denied_permissions,
            u.auto_logout_exempt, u.idle_minutes, u.subject, u.class_code, u.card_code, u.avatar_color, u.created_at, u.last_login_at,
            u.failed_attempts, u.locked_until, u.must_change_password,
            (SELECT count(*) FROM loans l WHERE l.teacher_id = u.id) AS loan_count,
            (SELECT count(*) FROM tickets t WHERE t.created_by = u.id) AS ticket_count,
            (SELECT count(*) FROM sessions s WHERE s.user_id = u.id AND s.revoked = 0) AS session_count,
            (SELECT count(*) FROM webauthn_credentials w WHERE w.user_id = u.id) AS passkey_count,
            u.totp_enabled
     FROM users u ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'staff' THEN 1 ELSE 2 END, u.display_name`
  ).all();
  return ctx.json({
    users: users.map((u) => ({
      ...u,
      active: Boolean(u.active),
      auto_logout_exempt: Boolean(u.auto_logout_exempt),
      permissions: storedPermissionList(u.permissions),
      denied_permissions: storedPermissionList(u.denied_permissions),
      locked: Boolean(u.locked_until && u.locked_until > now()),
    })),
  });
}, { permission: "users.manage" });

POST("/api/admin/users", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const b = await ctx.body();
  const username = String(b.username || "").trim();
  const displayName = String(b.display_name || "").trim();
  const role = ["admin", "staff", "teacher", "student"].includes(b.role) ? b.role : "teacher";
  assertCanAssignRole(ctx.user, role);
  const permissions = sanitizePermissionList(b.permissions);
  const deniedPermissions = sanitizePermissionList(b.denied_permissions);
  assertCanGrantPermissions(ctx.user, permissions);
  assertCanGrantPermissions(ctx.user, deniedPermissions);
  const password = String(b.password || "");
  const cardCode = String(b.card_code || "").trim().toUpperCase() || null;
  if (cardCode && q<any>("SELECT id FROM users WHERE upper(card_code) = ?").get(cardCode)) {
    throw bad("Diese Kartennummer ist bereits mit einem anderen Benutzer verknüpft.", 409, "DUPLICATE_CARD");
  }
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) throw bad("Der Benutzername muss 3–40 Zeichen lang sein (Buchstaben, Ziffern, . _ -).", 400);
  if (!displayName) throw bad("Bitte einen Anzeigenamen eingeben.", 400);
  if (q<any>("SELECT id FROM users WHERE lower(username) = lower(?)").get(username)) throw bad("Dieser Benutzername ist bereits vergeben.", 409, "DUPLICATE");
  const problem = validatePassword(password);
  if (problem) throw bad(problem, 400, "WEAK_PASSWORD");
  const id = uid();
  const colors = ["#5be3a6", "#7cc4ff", "#f6c177", "#f58ea8", "#b79bff", "#7fe3e3", "#ffb86b"];
  q(
    `INSERT INTO users (id, username, display_name, email, role, password_hash, must_change_password, active, permissions,
      denied_permissions, auto_logout_exempt, idle_minutes, subject, class_code, card_code, avatar_color, created_at)
     VALUES (?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    username,
    displayName,
    String(b.email || "").trim() || null,
    role,
    await hashPassword(password),
    b.must_change_password === false ? 0 : 1,
    JSON.stringify(permissions),
    JSON.stringify(deniedPermissions),
    b.auto_logout_exempt ? 1 : 0,
    b.idle_minutes ? Number(b.idle_minutes) : null,
    String(b.subject || "").trim() || null,
    String(b.class_code || "").trim() || null,
    cardCode,
    colors[Math.floor(Math.random() * colors.length)],
    now()
  );
  audit(ctx.user.id, "user.created", "user", id, { username, role }, ctx.ip);
  log("info", "user created", { by: ctx.user.username, username, role });
  changed("users");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "users.manage" });

PATCH("/api/admin/users/:id", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.params.id);
  if (!user) throw bad("Benutzer nicht gefunden.", 404);
  assertCanManageAccount(ctx.user, user);
  const b = await ctx.body();
  assertNotSelfAccessChange(ctx.user, user, b);

  if (b.role && !["admin", "staff", "teacher", "student"].includes(b.role)) throw bad("Ungültige Rolle.", 400);
  const role = b.role || user.role;
  assertCanAssignRole(ctx.user, role);
  if (b.permissions !== undefined) assertCanGrantPermissions(ctx.user, sanitizePermissionList(b.permissions));
  if (b.denied_permissions !== undefined) assertCanGrantPermissions(ctx.user, sanitizePermissionList(b.denied_permissions));
  let cardCode = user.card_code;
  if (b.card_code !== undefined) {
    cardCode = String(b.card_code || "").trim().toUpperCase() || null;
    if (cardCode && q<any>("SELECT id FROM users WHERE upper(card_code) = ? AND id != ?").get(cardCode, user.id)) {
      throw bad("Diese Kartennummer ist bereits mit einem anderen Benutzer verknüpft.", 409, "DUPLICATE_CARD");
    }
  }
  const nextActive =
    b.active === undefined
      ? Boolean(user.active)
      : b.active === true || b.active === 1 || b.active === "1" || b.active === "true";
  if (user.role === "admin" && user.active && (role !== "admin" || !nextActive) && adminCount() <= 1) {
    throw bad("Mindestens ein aktiver Administrator muss erhalten bleiben.", 409, "LAST_ADMIN");
  }
  q(
    `UPDATE users SET display_name=?, email=?, role=?, active=?, permissions=?, denied_permissions=?,
      auto_logout_exempt=?, idle_minutes=?, subject=?, class_code=?, card_code=? WHERE id=?`
  ).run(
    b.display_name ?? user.display_name,
    b.email === undefined ? user.email : String(b.email || "") || null,
    role,
    nextActive ? 1 : 0,
    b.permissions === undefined ? user.permissions : JSON.stringify(sanitizePermissionList(b.permissions)),
    b.denied_permissions === undefined ? user.denied_permissions : JSON.stringify(sanitizePermissionList(b.denied_permissions)),
    b.auto_logout_exempt === undefined ? user.auto_logout_exempt : b.auto_logout_exempt ? 1 : 0,
    b.idle_minutes === undefined ? user.idle_minutes : b.idle_minutes ? Number(b.idle_minutes) : null,
    b.subject === undefined ? user.subject : String(b.subject || "") || null,
    b.class_code === undefined ? user.class_code : String(b.class_code || "") || null,
    cardCode,
    user.id
  );
  if ((!nextActive && Boolean(user.active)) || role !== user.role) {
    q("UPDATE sessions SET revoked = 1 WHERE user_id = ?").run(user.id);
  }
  audit(ctx.user.id, "user.updated", "user", user.id, { ...b, password: undefined }, ctx.ip);
  changed("users");
  return ctx.json({ ok: true });
}, { permission: "users.manage" });

POST("/api/admin/users/:id/password", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.params.id);
  if (!user) throw bad("Benutzer nicht gefunden.", 404);
  assertCanManageAccount(ctx.user, user);
  const b = await ctx.body();
  const password = String(b.password || "");
  const problem = validatePassword(password);
  if (problem) throw bad(problem, 400, "WEAK_PASSWORD");
  q("UPDATE users SET password_hash = ?, must_change_password = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?").run(
    await hashPassword(password),
    b.require_change === false ? 0 : 1,
    user.id
  );
  q("UPDATE sessions SET revoked = 1 WHERE user_id = ?").run(user.id);
  audit(ctx.user.id, "user.password_reset", "user", user.id, { by_admin: true }, ctx.ip);
  changed("users");
  return ctx.json({ ok: true });
}, { permission: "users.manage" });

POST("/api/admin/users/:id/unlock", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const target = q<any>("SELECT id, role FROM users WHERE id = ?").get(ctx.params.id);
  if (!target) throw bad("Benutzer nicht gefunden.", 404);
  assertCanManageAccount(ctx.user, target);
  q(
    "UPDATE users SET failed_attempts = 0, locked_until = NULL, totp_failed_attempts = 0, totp_locked_until = NULL WHERE id = ?"
  ).run(target.id);
  audit(ctx.user.id, "user.unlocked", "user", target.id, {}, ctx.ip);
  return ctx.json({ ok: true });
}, { permission: "users.manage" });

GET("/api/admin/users/:id/activity", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const id = ctx.params.id;
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(id);
  if (!user) throw bad("Benutzer nicht gefunden.", 404);
  assertCanManageAccount(ctx.user, user);
  return ctx.json({
    user: publicUser({ ...user, permissions: user.permissions }),
    audit: q<any>("SELECT * FROM audit_log WHERE user_id = ? ORDER BY ts DESC LIMIT 80").all(id),
    logins: q<any>("SELECT * FROM logins WHERE user_id = ? ORDER BY ts DESC LIMIT 40").all(id),
    loans: q<any>("SELECT id, code, status, starts_at, due_at FROM loans WHERE teacher_id = ? ORDER BY created_at DESC LIMIT 20").all(id),
    tickets: q<any>("SELECT id, code, title, status, created_at FROM tickets WHERE created_by = ? ORDER BY created_at DESC LIMIT 20").all(id),
    passkeys: passkeysForUser(id),
    sessions: q<any>("SELECT id, created_at, last_seen, ip, kind FROM sessions WHERE user_id = ? AND revoked = 0 ORDER BY last_seen DESC").all(id),
  });
}, { permission: "users.manage" });

DEL("/api/admin/users/:id/passkeys/:passkeyId", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const target = q<any>("SELECT id, role FROM users WHERE id = ?").get(ctx.params.id);
  if (!target) throw bad("Benutzer nicht gefunden.", 404);
  assertCanManageAccount(ctx.user, target);
  q("DELETE FROM webauthn_credentials WHERE id = ? AND user_id = ?").run(ctx.params.passkeyId, target.id);
  audit(ctx.user.id, "user.passkey_removed", "user", target.id, { passkey: ctx.params.passkeyId }, ctx.ip);
  return ctx.json({ ok: true });
}, { permission: "users.manage" });

DEL("/api/admin/users/:id/2fa", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const user = q<any>("SELECT id, display_name, role FROM users WHERE id = ?").get(ctx.params.id);
  if (!user) throw bad("Benutzer nicht gefunden.", 404);
  assertCanManageAccount(ctx.user, user);
  q(
    "UPDATE users SET totp_secret = NULL, totp_enabled = 0, totp_last_step = NULL, totp_confirmed_at = NULL, totp_failed_attempts = 0, totp_locked_until = NULL, totp_required_until = NULL WHERE id = ?"
  ).run(user.id);
  q("DELETE FROM user_recovery_codes WHERE user_id = ?").run(user.id);
  q("DELETE FROM two_factor_challenges WHERE user_id = ?").run(user.id);
  audit(ctx.user.id, "user.2fa_reset", "user", user.id, {}, ctx.ip);
  changed("users");
  return ctx.json({ ok: true });
}, { permission: "users.manage" });

DEL("/api/admin/users/:id", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.params.id);
  if (!user) throw bad("Benutzer nicht gefunden.", 404);
  assertCanManageAccount(ctx.user, user);
  if (user.role === "admin" && user.active && adminCount() <= 1) throw bad("Mindestens ein aktiver Administrator muss erhalten bleiben.", 409, "LAST_ADMIN");
  q("UPDATE users SET active = 0 WHERE id = ?").run(user.id);
  q("UPDATE sessions SET revoked = 1 WHERE user_id = ?").run(user.id);
  audit(ctx.user.id, "user.deactivated", "user", user.id, {}, ctx.ip);
  changed("users");
  return ctx.json({ ok: true });
}, { permission: "users.manage" });

/* ------------------------------------------------------------------ settings */

GET("/api/admin/settings", async (ctx) => {
  requirePerm(ctx.user, "settings.manage");
  const settings = getSettings();
  delete settings._meta;
  return ctx.json({ settings, groups: SETTING_GROUPS, defaults: DEFAULT_SETTINGS });
}, { permission: "settings.manage" });

PATCH("/api/admin/settings", async (ctx) => {
  requirePerm(ctx.user, "settings.manage");
  const b = await ctx.body();
  const groups = b.group ? { [b.group]: b.patch } : b.settings;
  if (!groups || typeof groups !== "object") throw bad("Keine Einstellungen übermittelt.", 400);
  const applied: string[] = [];
  for (const [group, patch] of Object.entries(groups)) {
    if (!SETTING_GROUPS.includes(group)) continue;
    if (!patch || typeof patch !== "object") continue;
    const sanitized = sanitizeSettings(group, patch);
    saveSettingGroup(group, sanitized);
    applied.push(group);
  }
  if (!applied.length) throw bad("Keine gültigen Einstellungen übermittelt.", 400);
  audit(ctx.user.id, "settings.updated", "settings", null, { groups: applied }, ctx.ip);
  log("info", "settings updated", { groups: applied, by: ctx.user.username });
  changed("settings");
  return ctx.json({ ok: true, applied, settings: getSettings() });
}, { permission: "settings.manage" });

POST("/api/admin/settings/reset", async (ctx) => {
  requirePerm(ctx.user, "settings.manage");
  const b = await ctx.body();
  const group = String(b.group || "");
  if (!SETTING_GROUPS.includes(group)) throw bad("Unbekannte Einstellungsgruppe.", 400);
  saveSettingGroup(group, structuredClone(DEFAULT_SETTINGS[group]));
  // Overwrite rather than merge for a real reset:
  q("DELETE FROM settings WHERE key = ?").run(group);
  const { getSettings: gs } = await import("../db");
  gs();
  audit(ctx.user.id, "settings.reset", "settings", group, {}, ctx.ip);
  changed("settings");
  return ctx.json({ ok: true });
}, { permission: "settings.manage" });

function sanitizeSettings(group: string, patch: any) {
  const out: any = { ...patch };
  if (group === "security") {
    if (out.session_idle_minutes !== undefined) out.session_idle_minutes = Math.max(1, Math.min(1440, Number(out.session_idle_minutes) || 20));
    if (out.kiosk_idle_minutes !== undefined) out.kiosk_idle_minutes = Math.max(1, Math.min(240, Number(out.kiosk_idle_minutes) || 5));
    if (out.password_min_length !== undefined) out.password_min_length = Math.max(6, Math.min(64, Number(out.password_min_length) || 10));
    if (out.max_failed_logins !== undefined) out.max_failed_logins = Math.max(3, Math.min(20, Number(out.max_failed_logins) || 6));
    if (out.lockout_minutes !== undefined) out.lockout_minutes = Math.max(1, Math.min(240, Number(out.lockout_minutes) || 10));
    if (out.session_max_hours !== undefined) out.session_max_hours = Math.max(1, Math.min(720, Number(out.session_max_hours) || 12));
    if (out.require_2fa_grace_days !== undefined)
      out.require_2fa_grace_days = Math.max(0, Math.min(365, Number(out.require_2fa_grace_days) || 0));
    if (out.require_2fa_roles !== undefined) {
      const allowed = new Set(["admin", "staff", "teacher", "student"]);
      out.require_2fa_roles = Array.isArray(out.require_2fa_roles)
        ? [...new Set(out.require_2fa_roles.map((role: any) => String(role)).filter((role: string) => allowed.has(role)))]
        : [];
    }
  }
  if (group === "lending") {
    for (const key of ["max_items_per_request", "max_active_loans_per_teacher", "max_advance_days", "overdue_grace_minutes"]) {
      if (out[key] !== undefined) out[key] = Math.max(0, Math.min(365, Number(out[key]) || 0));
    }
  }
  if (group === "prints" && Array.isArray(out.allowed_extensions)) {
    out.allowed_extensions = out.allowed_extensions.map((e: string) => String(e).replace(/^\./, "").toLowerCase()).filter(Boolean);
  }
  if (group === "prints" && out.pickup_location !== undefined) {
    out.pickup_location = String(out.pickup_location || "").trim().slice(0, 200);
  }
  if (group === "notifications") {
    if (out.webhook_url !== undefined) {
      const value = String(out.webhook_url || "").trim();
      if (value) {
        try {
          const parsed = new URL(value);
          if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("protocol");
        } catch {
          throw bad("Die Webhook-URL muss mit http:// oder https:// beginnen.", 400, "INVALID_WEBHOOK");
        }
      }
      out.webhook_url = value.slice(0, 1000);
    }
    if (out.webhook_min_level !== undefined) out.webhook_min_level = ["info", "success", "warn", "crit"].includes(out.webhook_min_level) ? out.webhook_min_level : "warn";
    if (out.overdue_staff_after_hours !== undefined) out.overdue_staff_after_hours = Math.max(1, Math.min(720, Number(out.overdue_staff_after_hours) || 24));
    if (out.overdue_admin_after_hours !== undefined) out.overdue_admin_after_hours = Math.max(1, Math.min(1440, Number(out.overdue_admin_after_hours) || 72));
    if (out.smtp_port !== undefined) out.smtp_port = Math.max(1, Math.min(65535, Number(out.smtp_port) || 587));
    for (const key of ["email_to", "smtp_host", "smtp_user", "smtp_from"]) {
      if (out[key] !== undefined) out[key] = String(out[key] || "").trim().slice(0, 254);
    }
  }
  if (group === "retention") {
    for (const key of ["orphan_uploads_days", "import_files_days", "read_notifications_days"]) {
      if (out[key] !== undefined) out[key] = Math.max(1, Math.min(3650, Number(out[key]) || 180));
    }
  }
  if (group === "inventory") {
    if (out.label_template !== undefined) out.label_template = ["small", "medium", "large"].includes(out.label_template) ? out.label_template : "medium";
    if (out.duplicate_similarity !== undefined) out.duplicate_similarity = Math.max(0.5, Math.min(1, Number(out.duplicate_similarity) || 0.82));
  }
  return out;
}

/* --------------------------------------------------------------------- audit */

function auditTimeBoundary(value: string | null, endOfDay = false): number | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value) + (endOfDay ? 86399999 : 0);
  const parsed = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}` : value);
  return Number.isFinite(parsed) ? parsed : null;
}

function auditQuery(ctx: any) {
  const where: string[] = ["1=1"];
  const args: any[] = [];
  const userId = ctx.query.get("user_id");
  if (userId) {
    where.push("a.user_id = ?");
    args.push(userId);
  }
  const action = ctx.query.get("action");
  if (action) {
    where.push("a.action LIKE ?");
    args.push(`%${action}%`);
  }
  const entity = ctx.query.get("entity");
  if (entity) {
    where.push("a.entity_type = ?");
    args.push(entity);
  }
  const from = auditTimeBoundary(ctx.query.get("from"), false);
  if (from !== null) {
    where.push("a.ts >= ?");
    args.push(from);
  }
  const to = auditTimeBoundary(ctx.query.get("to"), true);
  if (to !== null) {
    where.push("a.ts <= ?");
    args.push(to);
  }
  const term = String(ctx.query.get("q") || "").trim();
  if (term) {
    const like = `%${term.toLowerCase()}%`;
    where.push("(lower(a.action) LIKE ? OR lower(coalesce(a.details,'')) LIKE ? OR lower(coalesce(a.entity_id,'')) LIKE ? OR lower(coalesce(u.display_name,'')) LIKE ? OR lower(coalesce(u.username,'')) LIKE ? OR lower(coalesce(a.ip,'')) LIKE ?)");
    args.push(like, like, like, like, like, like);
  }
  return { whereSql: where.join(" AND "), args };
}

GET("/api/admin/audit", async (ctx) => {
  requirePerm(ctx.user, "audit.view");
  const limit = Math.max(1, Math.min(200, Number(ctx.query.get("limit")) || 100));
  const offset = Math.max(0, Number(ctx.query.get("offset")) || 0);
  const { whereSql, args } = auditQuery(ctx);
  const total = q<any>(
    `SELECT count(*) AS c FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE ${whereSql}`
  ).get(...args)?.c || 0;
  const rows = q<any>(
    `SELECT a.*, u.display_name AS user_name, u.username FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     WHERE ${whereSql} ORDER BY a.ts DESC LIMIT ? OFFSET ?`
  ).all(...args, limit, offset);
  const parseDetails = (value: any) => {
    if (!value) return null;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  };
  const users = q<any>("SELECT id, display_name, username FROM users ORDER BY display_name").all();
  const actions = q<any>("SELECT DISTINCT action FROM audit_log ORDER BY action").all().map((row: any) => row.action);
  return ctx.json({
    audit: rows.map((r) => ({ ...r, details: parseDetails(r.details) })),
    total, limit, offset, users, actions,
  });
}, { permission: "audit.view" });

GET("/api/admin/audit/export", async (ctx) => {
  requirePerm(ctx.user, "audit.view");
  requirePerm(ctx.user, "export.data");
  const { whereSql, args } = auditQuery(ctx);
  const rows = q<any>(
    `SELECT a.ts, u.display_name AS user_name, u.username, a.action, a.entity_type, a.entity_id, a.details, a.ip
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE ${whereSql} ORDER BY a.ts DESC LIMIT 50000`
  ).all(...args);
  return csvResponse(
    rows.map((row) => ({ ...row, ts: new Date(row.ts).toISOString() })),
    `audit-log-${new Date().toISOString().slice(0, 10)}.csv`
  );
}, { permission: "audit.view" });

GET("/api/admin/logins", async (ctx) => {
  requirePerm(ctx.user, "audit.view");
  const rows = q<any>("SELECT * FROM logins ORDER BY ts DESC LIMIT 300").all();
  return ctx.json({ logins: rows });
}, { permission: "audit.view" });

GET("/api/admin/sessions", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const rows = q<any>(
    `SELECT s.id, s.created_at, s.last_seen, s.ip, s.user_agent, s.kind, u.display_name AS user_name, u.role
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.revoked = 0 ${ctx.user.role === "admin" ? "" : "AND u.role != 'admin'"} ORDER BY s.last_seen DESC`
  ).all();
  return ctx.json({ sessions: rows, current: ctx.user.session_id });
}, { permission: "users.manage" });

DEL("/api/admin/sessions/:id", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const session = q<any>(
    "SELECT s.id, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?"
  ).get(ctx.params.id);
  if (!session) throw bad("Sitzung nicht gefunden.", 404, "NOT_FOUND");
  if (ctx.user.role !== "admin" && session.role === "admin") {
    throw bad("Nur Administratorinnen und Administratoren dürfen Sitzungen von Administratoren beenden.", 403, "ADMIN_REQUIRED");
  }
  revokeSession(session.id);
  audit(ctx.user.id, "session.revoked", "session", session.id, {}, ctx.ip);
  return ctx.json({ ok: true });
}, { permission: "users.manage" });

/* --------------------------------------------------------------- diagnostics */

GET("/api/admin/diagnostics", async (ctx) => {
  requirePerm(ctx.user, "diagnostics.view");
  const integrity = databaseHealth();
  const tableCounts: Record<string, number> = {};
  for (const table of [
    "users",
    "items",
    "storages",
    "loans",
    "loan_items",
    "tickets",
    "print_jobs",
    "network_samples",
    "rooms",
    "events",
    "audit_log",
    "notifications",
    "attachments",
    "repairs",
    "consumables",
    "filaments",
    "printers",
    "knowledge_articles",
    "vault_entries",
  ]) {
    tableCounts[table] = q<any>(`SELECT count(*) AS c FROM ${table}`).get()?.c || 0;
  }
  let uploads = { files: 0, bytes: 0 };
  try {
    const walk = (dir: string): { files: number; bytes: number } => {
      let files = 0;
      let bytes = 0;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          const sub = walk(full);
          files += sub.files;
          bytes += sub.bytes;
        } else {
          files += 1;
          bytes += statSync(full).size;
        }
      }
      return { files, bytes };
    };
    uploads = walk(config.uploadDir);
  } catch {
    /* ignore */
  }
  const backups = listBackupFiles().map(({ name, size, at, key, key_encrypted, bundle }) => ({ name, size, at, key, key_encrypted, bundle }));
  const backupVerification = await getBackupVerification();
  const memory = process.memoryUsage();
  return ctx.json({
    app: {
      name: config.appName,
      version: config.version,
      uptime_seconds: Math.round(process.uptime()),
      bun: Bun.version,
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      routes: listRoutes().length,
      pid: process.pid,
    },
    database: {
      path: config.dbPath,
      ...dbStats(),
      freelist: q<any>("PRAGMA freelist_count").get()?.freelist_count || 0,
      integrity: integrity.ok
        ? "ok"
        : integrity.quick_check !== "ok"
          ? integrity.quick_check
          : `${integrity.foreign_key_violations} Fremdschlüsselverletzungen`,
      integrity_ok: integrity.ok,
      foreign_key_violations: integrity.foreign_key_violations,
      orphan_records: integrity.orphan_records,
      orphan_relations: integrity.orphan_relations,
      journal: q<any>("PRAGMA journal_mode").get()?.journal_mode,
      tables: tableCounts,
      schema: getMigrationStatus(db),
      keyring: getKeyringStatus(),
    },
    memory: {
      rss: memory.rss,
      heap_used: memory.heapUsed,
      heap_total: memory.heapTotal,
      external: memory.external,
    },
    uploads,
    backups,
    backup_verification: backupVerification,
    scheduler: getSchedulerStatus(),
    paths: {
      data: config.dataDir,
      uploads: config.uploadDir,
      logs: config.logDir,
      backups: config.backupDir,
      plugins: config.pluginsDir,
    },
    logs: logFiles(),
    recent_errors: tailLogs(400)
      .filter((l) => l.includes("[ERROR]") || l.includes("[WARN]"))
      .slice(-25),
    system_check: await runSystemCheck(),
  });
}, { permission: "diagnostics.view" });

POST("/api/admin/notifications/test", async (ctx) => {
  requirePerm(ctx.user, "settings.manage");
  const result = await testExternalNotifications();
  audit(ctx.user.id, "notifications.tested", "settings", null, { channels: result.channels, sent: result.sent, failed: result.failed }, ctx.ip);
  return ctx.json(result);
}, { permission: "settings.manage" });

POST("/api/admin/maintenance", async (ctx) => {
  requirePerm(ctx.user, "diagnostics.view");
  const b = await ctx.body();
  const action = String(b.action || "");
  let result: any = { ok: true, action };
  if (action === "checkpoint") {
    result.detail = db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } else if (action === "vacuum") {
    db.exec("VACUUM");
    result.detail = "Datenbank komprimiert";
  } else if (action === "integrity") {
    const health = databaseHealth();
    const rows = q<any>("PRAGMA integrity_check").all() as Record<string, unknown>[];
    const fullOk =
      rows.length > 0 && rows.every((row) => String(Object.values(row)[0] ?? "").toLowerCase() === "ok");
    result.ok = health.ok && fullOk;
    result.detail = result.ok ? "Integritätsprüfung bestanden" : "Integritätsprüfung fehlgeschlagen";
    result.integrity = {
      ...health,
      integrity_check: fullOk ? "ok" : rows.slice(0, 5),
    };
  } else if (action === "optimize") {
    db.exec("ANALYZE");
    db.exec("PRAGMA optimize");
    result.detail = "Statistiken neu aufgebaut";
  } else if (action === "verify-backup") {
    result.detail = await verifyLatestBackup();
    result.ok = Boolean(result.detail?.ok);
  } else if (action === "prune") {
    const cutoff = now() - 30 * 86400000;
    const sessions = q("DELETE FROM sessions WHERE revoked = 1 OR last_seen < ?").run(cutoff);
    const notifications = q("DELETE FROM notifications WHERE read = 1 AND created_at < ?").run(now() - 60 * 86400000);
    const challenges = q("DELETE FROM webauthn_challenges WHERE expires_at < ?").run(now());
    const logins = q("DELETE FROM logins WHERE ts < ?").run(now() - 180 * 86400000);
    const retention = (Number(getSetting("security").audit_retention_days) || 730) * 86400000;
    const auditRows = q("DELETE FROM audit_log WHERE ts < ?").run(now() - retention);
    result.detail = {
      sessions: sessions.changes,
      notifications: notifications.changes,
      challenges: challenges.changes,
      logins: logins.changes,
      audit: auditRows.changes,
    };
  } else {
    throw bad("Unbekannte Wartungsaktion.", 400);
  }
  audit(ctx.user.id, `maintenance.${action}`, "system", null, result.detail, ctx.ip);
  log("info", `maintenance ${action}`, { by: ctx.user.username });
  return ctx.json(result);
}, { permission: "diagnostics.view" });

POST("/api/admin/backup", async (ctx) => {
  requirePerm(ctx.user, "diagnostics.view");
  const bundle = await createBackupBundle();
  const verification = bundle.verification;
  if (!verification.ok) {
    log("error", "backup verification failed", { name: bundle.name, error: verification.error });
  }
  let removed = 0;
  try {
    removed = pruneBackups();
  } catch {
    /* ignore prune errors */
  }
  audit(ctx.user.id, "backup.created", "system", null, {
    name: bundle.name,
    files: bundle.fileCount,
    verified: verification.ok,
    verification_error: verification.error,
  }, ctx.ip);
  log("info", "backup created", { name: bundle.name, removed, files: bundle.fileCount, verified: verification.ok });
  return ctx.json({
    ok: true,
    file: bundle.name,
    key: bundle.keyIncluded,
    files: bundle.fileCount,
    pruned: removed,
    verification,
  });
}, { permission: "diagnostics.view" });

POST("/api/admin/probe", async (ctx) => {
  requirePerm(ctx.user, "diagnostics.view");
  const results = await runProbesNow();
  audit(ctx.user.id, "network.probe_manual", "system", null, { targets: results.length }, ctx.ip);
  return ctx.json({ ok: true, results });
}, { permission: "diagnostics.view" });

GET("/api/admin/logs", async (ctx) => {
  requirePerm(ctx.user, "diagnostics.view");
  const lines = Math.max(1, Math.min(1000, Math.floor(Number(ctx.query.get("lines")) || 200)));
  return ctx.json({ lines: tailLogs(lines), files: logFiles() });
}, { permission: "diagnostics.view" });

/* ---------------------------------------------------------------- demo data */

POST("/api/admin/demo/load", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  requireAdmin(ctx.user);
  const existing = q<any>(
    `SELECT
       (SELECT count(*) FROM items) AS items,
       (SELECT count(*) FROM rooms WHERE is_demo = 1) AS demo_rooms,
       (SELECT count(*) FROM loans) AS loans,
       (SELECT count(*) FROM tickets) AS tickets,
       (SELECT count(*) FROM repairs) AS repairs,
       (SELECT count(*) FROM print_jobs) AS print_jobs,
       (SELECT count(*) FROM events) AS events,
       (SELECT count(*) FROM task_projects) AS task_projects,
       (SELECT count(*) FROM kits) AS kits,
       (SELECT count(*) FROM consumables) AS consumables,
       (SELECT count(*) FROM printers) AS printers,
       (SELECT count(*) FROM filaments) AS filaments`
  ).get();
  if (Object.values(existing || {}).some((value: any) => Number(value) > 0)) {
    throw bad("Demodaten können nur geladen werden, wenn noch keine Geräte, Ausleihen, Tickets, Drucke, Veranstaltungen oder Aufgaben existieren. Bitte zuerst die vorhandenen Daten sichern oder die Demodaten entfernen.", 409, "NOT_EMPTY");
  }
  // One transaction prevents a half-loaded demo dataset after a crash.
  const summary = tx(() => seedDemoSchool(ctx.user.id));
  audit(ctx.user.id, "demo.loaded", "system", null, summary, ctx.ip);
  log("info", "demo dataset loaded", summary);
  return ctx.json({ ok: true, summary });
}, { permission: "users.manage" });

POST("/api/admin/demo/purge", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  requireAdmin(ctx.user);
  const b = await ctx.body();
  if (String(b.confirm || "") !== "PURGE") throw bad("Bitte zur Bestätigung PURGE eingeben.", 400, "CONFIRM_REQUIRED");
  const demoRooms = q<any>("SELECT count(*) AS c FROM rooms WHERE is_demo = 1").get()?.c || 0;
  const demoUsers = q<any>("SELECT count(*) AS c FROM users WHERE email LIKE '%@demo.local'").get()?.c || 0;
  if (demoRooms === 0 && demoUsers === 0) {
    throw bad("Es sind keine Demodaten vorhanden. Die produktiven Daten bleiben unverändert.", 409, "NO_DEMO_DATA");
  }
  const marker = Number(q<any>("SELECT value FROM meta WHERE key = 'demo_seeded_at'").get()?.value) || 0;
  const demoSeededAt =
    marker || Number(q<any>("SELECT max(ts) AS ts FROM audit_log WHERE details LIKE ?").get('%"demo":true%')?.ts) || 0;
  if (!demoSeededAt) {
    throw bad(
      "Die Demodaten können nicht sicher von produktiven Daten getrennt werden. Es wurde nichts gelöscht. Bitte zuerst ein Backup erstellen und die Daten manuell bereinigen.",
      409,
      "DEMO_PURGE_UNSAFE"
    );
  }
  const timestampChecks: [string, string][] = [
    ["items", "created_at"],
    ["loans", "created_at"],
    ["tickets", "created_at"],
    ["repairs", "created_at"],
    ["print_jobs", "created_at"],
    ["print_events", "ts"],
    ["printers", "created_at"],
    ["filaments", "created_at"],
    ["consumables", "created_at"],
    ["consumable_moves", "ts"],
    ["attachments", "created_at"],
    ["events", "created_at"],
    ["event_tasks", "created_at"],
    ["outages", "started_at"],
    ["inventory_audits", "started_at"],
    ["kits", "created_at"],
    ["task_projects", "created_at"],
    ["task_boards", "created_at"],
    ["task_columns", "created_at"],
    ["task_sprints", "created_at"],
    ["task_labels", "created_at"],
    ["tasks", "created_at"],
    ["task_checklist", "created_at"],
    ["task_dependencies", "created_at"],
    ["task_time_entries", "created_at"],
    ["task_activity", "created_at"],
    ["task_templates", "created_at"],
    ["task_members", "created_at"],
  ];
  const blockers: string[] = [];
  for (const [table, column] of timestampChecks) {
    const count = Number(q<any>(`SELECT count(*) AS c FROM ${table} WHERE ${column} > ?`).get(demoSeededAt)?.c) || 0;
    if (count > 0) blockers.push(table);
  }
  for (const table of ["event_schedule", "event_materials", "event_crew", "event_budget", "event_logs"]) {
    const count = Number(q<any>(`SELECT count(*) AS c FROM ${table}`).get()?.c) || 0;
    if (count > 0) blockers.push(table);
  }
  if (blockers.length) {
    throw bad(
      `Seit dem Laden der Demodaten wurden weitere Daten angelegt (${[...new Set(blockers)].join(", ")}). Es wurde nichts gelöscht. Bitte zuerst ein Backup erstellen und die Daten manuell bereinigen.`,
      409,
      "NON_DEMO_DATA"
    );
  }
  const demoUserIds = q<any>("SELECT id FROM users WHERE email LIKE '%@demo.local' AND role != 'admin'").all().map((row: any) => row.id);
  const storageIds = q<any>(
    "SELECT DISTINCT storage_id AS id FROM items WHERE storage_id IS NOT NULL UNION SELECT DISTINCT storage_id AS id FROM consumables WHERE storage_id IS NOT NULL"
  ).all().map((row: any) => row.id);
  const tables = [
    "loan_items",
    "loans",
    "tickets",
    "comments",
    "attachments",
    "repairs",
    "print_events",
    "filament_transactions",
    "print_jobs",
    "printers",
    "filaments",
    "consumable_moves",
    "consumables",
    "item_events",
    "audit_entries",
    "inventory_audits",
    "network_samples",
    "outages",
    "event_tasks",
    "event_equipment",
    "event_schedule",
    "event_materials",
    "event_crew",
    "event_budget",
    "event_logs",
    "events",
    "task_checklist",
    "task_dependencies",
    "task_label_links",
    "task_time_entries",
    "task_activity",
    "task_templates",
    "tasks",
    "task_members",
    "task_columns",
    "task_boards",
    "task_sprints",
    "task_labels",
    "task_projects",
    "kit_items",
    "kits",
    "items",
    "external_notifications",
    "notifications",
  ];
  tx(() => {
    for (const table of tables) db.exec(`DELETE FROM ${table}`);
    if (storageIds.length) {
      const removeStorage = db.prepare("DELETE FROM storages WHERE id = ?");
      for (const id of storageIds) removeStorage.run(id);
    }
    if (demoUserIds.length) {
      const placeholders = demoUserIds.map(() => "?").join(",");
      for (const table of [
        "sessions",
        "webauthn_credentials",
        "webauthn_challenges",
        "two_factor_challenges",
        "user_recovery_codes",
        "calendar_tokens",
        "saved_views",
      ]) {
        q(`DELETE FROM ${table} WHERE user_id IN (${placeholders})`).run(...demoUserIds);
      }
      q(`DELETE FROM users WHERE id IN (${placeholders})`).run(...demoUserIds);
    }
    purgeDemoRooms(db);
    ensureSchoolRooms(db);
    db.exec("UPDATE counters SET value = 0");
  });
  audit(ctx.user.id, "demo.purged", "system", null, {}, ctx.ip);
  changed("inventory");
  changed("loans");
  changed("tickets");
  changed("prints");
  changed("rooms");
  return ctx.json({ ok: true });
}, { permission: "users.manage" });

/* -------------------------------------------------------------------- exports */

GET("/api/export/:entity", async (ctx) => {
  requirePerm(ctx.user, "export.data");
  const entity = ctx.params.entity;
  const domainPermission: Record<string, string> = {
    loans: "lending.view_all",
    audit: "audit.view",
    users: "users.manage",
    prints: "prints.manage",
  };
  if (!domainPermission[entity]) throw bad("Unbekannte Exportart.", 404);
  requirePerm(ctx.user, domainPermission[entity]);
  if (entity === "loans") {
    const rows = q<any>(
      `SELECT l.code, l.status, l.starts_at, l.due_at, l.issued_at, l.returned_at, u.display_name AS teacher,
              r.name AS room, l.condition_out, l.condition_in,
              (SELECT group_concat(i.inv_no, ' ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS items
       FROM loans l LEFT JOIN users u ON u.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id ORDER BY l.created_at DESC`
    ).all();
    return csvResponse(rows.map((r) => ({ ...r, starts_at: new Date(r.starts_at).toISOString(), due_at: new Date(r.due_at).toISOString() })), "loans.csv");
  }
  if (entity === "audit") {
    const rows = q<any>("SELECT * FROM audit_log ORDER BY ts DESC LIMIT 20000").all();
    return csvResponse(rows.map((r) => ({ ...r, ts: new Date(r.ts).toISOString() })), "audit-log.csv");
  }
  if (entity === "users") {
    const rows = q<any>("SELECT username, display_name, email, role, active, created_at, last_login_at FROM users").all();
    return csvResponse(rows, "users.csv");
  }
  if (entity === "prints") {
    const rows = q<any>(
      `SELECT p.code, p.title, p.status, p.progress, p.grams, p.created_at, p.completed_at, u.display_name AS teacher,
              f.material, f.color FROM print_jobs p LEFT JOIN users u ON u.id = p.teacher_id LEFT JOIN filaments f ON f.id = p.material_id
       ORDER BY p.created_at DESC`
    ).all();
    return csvResponse(rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() })), "prints.csv");
  }
  throw bad("Unbekannte Exportart.", 404);
}, { permission: "export.data" });
