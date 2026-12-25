import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { config } from "../config";
import { audit, can, databaseHealth, db, dbStats, effectivePermissions, getSettings, getSetting, now, q, requireAdmin, requirePerm, rolePermissionsFor, saveRolePermissions, saveSettingGroup, tx, uid } from "../db";
import { hashPassword, passkeysForUser, publicUser, revokeSession, validatePassword } from "../auth";
import { bad, csvResponse, DEL, GET, hasImageSignature, HttpError, PATCH, POST, listRoutes, parseFormLimited, rateLimit, saveUpload } from "../http";
import { changed } from "../realtime";
import { PERMISSIONS, PERMISSION_GROUPS, PERMISSION_LABELS, ROLE_LABELS, ROLE_PERMISSIONS, DEFAULT_SETTINGS, PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "../defaults";
import { assertCanAssignRole, assertCanGrantPermissions, assertCanManageAccount } from "../account-policy";
import { log, logFiles, recentLogProblems, tailLogs } from "../logger";
import { getSchedulerStatus, runProbesNow } from "../scheduler";
import { seedDemoSchool } from "../seed";
import { ensureSchoolRooms, purgeDemoRooms } from "../school-rooms";
import { getBackupVerification, listBackupFiles, verifyLatestBackup } from "../backup-verification";
import { createBackupBundle, pruneBackups } from "../backup-bundle";
import { getExternalBackupStatus } from "../backup-external";
import { getMigrationStatus } from "../migrations";
import { getKeyringStatus } from "../secrets";
import { listExternalNotificationQueue, retryExternalNotification, testExternalNotifications } from "../external-notify";
import { runSystemCheck } from "../system-check";
import { DEFAULT_BRANDING, LOGO_PATH_RE, normalizeHexColor } from "../../shared/branding.js";
import { SETTING_GROUP_LABELS, UI_SETTING_GROUPS, isCliOnlySettingGroup, validateSettingGroup } from "../settings-validation";
import { listActivePlugins } from "../plugins";
import { isKnownPermission, pluginPermissionFor, pluginPermissionLabel } from "../plugin-permissions";
import { buildAccessPreviewForUser } from "../access-preview";

const SETTING_GROUPS: string[] = [...UI_SETTING_GROUPS];
const LOGO_MAX_BYTES = 2 * 1024 * 1024;

function adminCount() {
  return q<any>("SELECT count(*) AS c FROM users WHERE role = 'admin' AND active = 1").get()?.c || 0;
}


function assertNotSelfAccessChange(actor: any, target: any, body: any) {
  if (actor?.role === "admin" || actor?.id !== target?.id) return;
  for (const key of ["role", "permissions", "denied_permissions", "permission_preset_id", "permission_preset_ids", "active", "auto_logout_exempt", "idle_minutes"]) {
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
      value.map((entry: any) => String(entry)).filter((entry: string) => isKnownPermission(entry))
    ),
  ];
}

function resolvePermissionPreset(actor: any, value: any) {
  if (value === undefined || value === null || value === "") return null;
  const preset = q<any>("SELECT * FROM permission_presets WHERE id = ?").get(String(value));
  if (!preset) throw bad("Berechtigungsgruppe nicht gefunden.", 400, "INVALID_PRESET");
  assertCanGrantPermissions(actor, sanitizePermissionList(storedPermissionList(preset.permissions)));
  return preset;
}

function requestedPermissionPresetIds(body: any): string[] | undefined {
  if (body?.permission_preset_ids !== undefined) {
    const raw = body.permission_preset_ids;
    if (!Array.isArray(raw)) {
      throw bad("permission_preset_ids muss eine Liste von Berechtigungsgruppen sein.", 400, "INVALID_PRESET");
    }
    if (raw.some((entry: any) => entry !== null && entry !== undefined && typeof entry !== "string" && typeof entry !== "number")) {
      throw bad("Ungültige Berechtigungsgruppe.", 400, "INVALID_PRESET");
    }
    const ids = raw
      .filter((entry: any) => entry !== null && entry !== undefined && String(entry).trim() !== "")
      .map((entry: any) => String(entry).trim());
    return [...new Set(ids)];
  }
  if (body?.permission_preset_id !== undefined) {
    if (body.permission_preset_id === null || body.permission_preset_id === "") return [];
    if (typeof body.permission_preset_id !== "string" && typeof body.permission_preset_id !== "number") {
      throw bad("Ungültige Berechtigungsgruppe.", 400, "INVALID_PRESET");
    }
    const id = String(body.permission_preset_id).trim();
    return id ? [id] : [];
  }
  return undefined;
}

function resolvePermissionPresetIds(actor: any, ids: string[]): any[] {
  return ids.map((id) => resolvePermissionPreset(actor, id)).filter(Boolean);
}

function syncLegacyPermissionPreset(userId: string): string | null {
  const first = q<{ preset_id: string }>(
    `SELECT up.preset_id
     FROM user_permission_presets up
     JOIN permission_presets p ON p.id = up.preset_id
     WHERE up.user_id = ?
     ORDER BY p.builtin DESC, p.name, p.id
     LIMIT 1`,
  ).get(userId)?.preset_id || null;
  q("UPDATE users SET permission_preset_id = ? WHERE id = ?").run(first, userId);
  return first;
}

function saveUserPermissionPresets(userId: string, presetIds: string[]): string | null {
  q("DELETE FROM user_permission_presets WHERE user_id = ?").run(userId);
  const ts = now();
  presetIds.forEach((presetId, index) => {
    q("INSERT INTO user_permission_presets (user_id, preset_id, assigned_at) VALUES (?,?,?)").run(
      userId,
      presetId,
      ts + index,
    );
  });
  return syncLegacyPermissionPreset(userId);
}

function presetWithMemberCount(id: string) {
  return q<any>(
    `SELECT p.*, (SELECT count(*) FROM user_permission_presets up WHERE up.preset_id = p.id) AS assigned_users
     FROM permission_presets p WHERE p.id = ?`
  ).get(id);
}

function assertCanManagePresetMembers(actor: any, presetId: string) {
  if (actor?.role === "admin") return;
  const members = q<any>(
    `SELECT u.* FROM users u
     WHERE EXISTS (SELECT 1 FROM user_permission_presets up WHERE up.user_id = u.id AND up.preset_id = ?)
        OR (u.permission_preset_id = ? AND NOT EXISTS (SELECT 1 FROM user_permission_presets up2 WHERE up2.user_id = u.id))`,
  ).all(presetId, presetId);
  for (const member of members) assertCanManageAccount(actor, member);
}

GET("/api/admin/meta", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const plugins = listActivePlugins();
  const pluginPermissions = plugins.map((plugin) => pluginPermissionFor(plugin.id));
  const pluginLabels = Object.fromEntries(
    plugins.map((plugin) => [pluginPermissionFor(plugin.id), pluginPermissionLabel(plugin.name)]),
  );
  const allPermissions = [...PERMISSIONS, ...pluginPermissions];
  const roles: Record<string, string[]> = Object.fromEntries(
    Object.keys(ROLE_LABELS).map((role) => [role, rolePermissionsFor(role)]),
  );
  roles.admin = allPermissions;
  const baseSuggestions: Record<string, string[]> = {
    teacher: ["events.manage", "tasks.view", "tasks.manage", "members.view"],
    student: ["events.view", "tasks.view"],
    staff: ["insights.view", "kb.manage"],
    admin: [],
  };
  const roleSuggestions: Record<string, string[]> = {};
  for (const role of Object.keys(ROLE_LABELS)) {
    const own = new Set(roles[role] || []);
    const suggested = new Set<string>();
    for (const permission of baseSuggestions[role] || []) {
      if (!own.has(permission) && allPermissions.includes(permission)) suggested.add(permission);
    }
    for (const plugin of plugins) {
      const permission = pluginPermissionFor(plugin.id);
      if (own.has(permission)) continue;
      if (plugin.permission === "authenticated" || own.has(plugin.permission)) suggested.add(permission);
    }
    roleSuggestions[role] = [...suggested].filter((permission) => allPermissions.includes(permission));
  }
  return ctx.json({
    permissions: allPermissions,
    permission_groups: pluginPermissions.length
      ? [...PERMISSION_GROUPS, { label: "Erweiterungen", permissions: pluginPermissions }]
      : PERMISSION_GROUPS,
    permission_labels: { ...PERMISSION_LABELS, ...pluginLabels },
    roles,
    role_suggestions: roleSuggestions,
    role_labels: ROLE_LABELS,
    setting_groups: SETTING_GROUPS,
    defaults: DEFAULT_SETTINGS,
    version: config.version,
  });
}, { permission: "users.manage" });

PATCH("/api/admin/role-permissions/:role", async (ctx) => {
  const role = String(ctx.params.role || "");
  if (!Object.prototype.hasOwnProperty.call(ROLE_LABELS, role)) throw bad("Unbekannte Rolle.", 400, "INVALID_ROLE");
  if (role === "admin") throw bad("Die Administrator-Rolle besitzt immer alle Rechte.", 400, "ADMIN_ROLE_FIXED");
  const body = await ctx.body();
  const permissions = sanitizePermissionList(body.permissions);
  assertCanGrantPermissions(ctx.user, permissions);
  saveRolePermissions(role, permissions, ctx.user.id);
  audit(ctx.user.id, "role_permissions.updated", "role", role, { permissions }, ctx.ip);
  changed("users");
  return ctx.json({ ok: true, role, permissions });
}, { permission: "users.manage" });

GET("/api/admin/role-permissions", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  return ctx.json({
    roles: Object.fromEntries(Object.keys(ROLE_LABELS).map((role) => [role, rolePermissionsFor(role)])),
    labels: ROLE_LABELS,
  });
}, { permission: "users.manage" });

GET("/api/system-check", async (ctx) => {
  requireAdmin(ctx.user);
  return ctx.json(await runSystemCheck());
}, { adminOnly: true });

/* ---------------------------------------------------------- permission presets */

function serializePreset(row: any) {
  return {
    ...row,
    builtin: Boolean(row.builtin),
    permissions: JSON.parse(row.permissions || "[]"),
    assigned_users: Number(row.assigned_users || 0),
  };
}

GET("/api/admin/permission-presets", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const rows = q<any>(
    `SELECT p.*, (SELECT count(*) FROM user_permission_presets up WHERE up.preset_id = p.id) AS assigned_users
     FROM permission_presets p ORDER BY p.builtin DESC, p.name`
  ).all();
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
  return ctx.json({ ok: true, preset: serializePreset(presetWithMemberCount(id)) }, 201);
}, { permission: "users.manage" });

PATCH("/api/admin/permission-presets/:id", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const row = q<any>("SELECT * FROM permission_presets WHERE id = ?").get(ctx.params.id);
  if (!row) throw bad("Vorlage nicht gefunden.", 404);
  if (row.builtin) throw bad("Standardvorlagen können nur kopiert, nicht geändert werden.", 409, "BUILTIN");
  assertCanManagePresetMembers(ctx.user, row.id);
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
  const affectedUsers = Number(q<{ c: number }>("SELECT count(*) AS c FROM user_permission_presets WHERE preset_id = ?").get(row.id)?.c || 0);
  audit(ctx.user.id, "permission_preset.updated", "permission_preset", row.id, { name, permissions, affected_users: affectedUsers }, ctx.ip);
  changed("users");
  return ctx.json({ ok: true, preset: serializePreset(presetWithMemberCount(row.id)), affected_users: affectedUsers });
}, { permission: "users.manage" });

DEL("/api/admin/permission-presets/:id", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const row = q<any>("SELECT id, builtin FROM permission_presets WHERE id = ?").get(ctx.params.id);
  if (!row) throw bad("Vorlage nicht gefunden.", 404);
  if (row.builtin) throw bad("Standardvorlagen können nicht gelöscht werden.", 409, "BUILTIN");
  assertCanManagePresetMembers(ctx.user, row.id);
  const detachedUsers = tx(() => {
    const memberIds = q<{ user_id: string }>("SELECT user_id FROM user_permission_presets WHERE preset_id = ?")
      .all(row.id)
      .map((entry) => entry.user_id);
    const legacyIds = q<{ id: string }>("SELECT id FROM users WHERE permission_preset_id = ?")
      .all(row.id)
      .map((entry) => entry.id);
    const userIds = [...new Set([...memberIds, ...legacyIds])];
    q("DELETE FROM user_permission_presets WHERE preset_id = ?").run(row.id);
    q("DELETE FROM permission_presets WHERE id = ?").run(row.id);
    for (const userId of userIds) syncLegacyPermissionPreset(userId);
    q("UPDATE users SET permission_preset_id = NULL WHERE permission_preset_id = ?").run(row.id);
    return userIds.length;
  });
  audit(ctx.user.id, "permission_preset.deleted", "permission_preset", row.id, { detached_users: detachedUsers }, ctx.ip);
  changed("users");
  return ctx.json({ ok: true, detached_users: detachedUsers });
}, { permission: "users.manage" });

/* --------------------------------------------------------------------- users */

GET("/api/admin/users", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const users = q<any>(
    `SELECT u.id, u.username, u.display_name, u.email, u.role, u.active, u.permissions, u.denied_permissions,
            u.permission_preset_id, (SELECT pp.name FROM permission_presets pp WHERE pp.id = u.permission_preset_id) AS permission_preset_name,
            u.auto_logout_exempt, u.idle_minutes, u.subject, u.class_code, u.card_code, u.avatar_color, u.avatar_file, u.created_at, u.last_login_at,
            u.failed_attempts, u.locked_until, u.must_change_password, u.anonymized_at,
            (SELECT count(*) FROM loans l WHERE l.teacher_id = u.id) AS loan_count,
            (SELECT count(*) FROM tickets t WHERE t.created_by = u.id) AS ticket_count,
            (SELECT count(*) FROM sessions s WHERE s.user_id = u.id AND s.revoked = 0) AS session_count,
            (SELECT count(*) FROM webauthn_credentials w WHERE w.user_id = u.id) AS passkey_count,
            u.totp_enabled
     FROM users u ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'staff' THEN 1 ELSE 2 END, u.display_name`
  ).all();
  const memberships = q<{ user_id: string; preset_id: string; name: string }>(
    `SELECT up.user_id, up.preset_id, p.name
     FROM user_permission_presets up JOIN permission_presets p ON p.id = up.preset_id
     ORDER BY p.builtin DESC, p.name, p.id`
  ).all();
  const groupsByUser = new Map<string, { id: string; name: string | null }[]>();
  for (const membership of memberships) {
    const list = groupsByUser.get(membership.user_id) || [];
    list.push({ id: membership.preset_id, name: membership.name });
    groupsByUser.set(membership.user_id, list);
  }
  return ctx.json({
    users: users.map((u) => {
      const assigned = groupsByUser.get(u.id) || [];
      const groups = assigned.length
        ? assigned
        : u.permission_preset_id
          ? [{ id: u.permission_preset_id, name: u.permission_preset_name || null }]
          : [];
      return {
        ...u,
        permission_preset_id: groups[0]?.id || null,
        permission_preset_name: groups[0]?.name || null,
        permission_preset_ids: groups.map((group) => group.id),
        permission_preset_names: groups.map((group) => group.name),
        avatar_url: u.avatar_file ? `/files/${u.avatar_file}` : null,
        active: Boolean(u.active),
        auto_logout_exempt: Boolean(u.auto_logout_exempt),
        permissions: storedPermissionList(u.permissions),
        denied_permissions: storedPermissionList(u.denied_permissions),
        locked: Boolean(u.locked_until && u.locked_until > now()),
      };
    }),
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
  const presetRows = resolvePermissionPresetIds(ctx.user, requestedPermissionPresetIds(b) || []);
  const presetIds = presetRows.map((preset) => String(preset.id));
  const presetId = presetIds[0] || null;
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
  const passwordHash = await hashPassword(password);
  let storedPresetId = presetId;
  tx(() => {
    q(
      `INSERT INTO users (id, username, display_name, email, role, password_hash, must_change_password, active, permissions,
        denied_permissions, permission_preset_id, auto_logout_exempt, idle_minutes, subject, class_code, card_code, avatar_color, created_at)
       VALUES (?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      username,
      displayName,
      String(b.email || "").trim() || null,
      role,
      passwordHash,
      b.must_change_password === false ? 0 : 1,
      JSON.stringify(permissions),
      JSON.stringify(deniedPermissions),
      presetId,
      b.auto_logout_exempt ? 1 : 0,
      b.idle_minutes ? Number(b.idle_minutes) : null,
      String(b.subject || "").trim() || null,
      String(b.class_code || "").trim() || null,
      cardCode,
      colors[Math.floor(Math.random() * colors.length)],
      now()
    );
    storedPresetId = saveUserPermissionPresets(id, presetIds);
  });
  audit(ctx.user.id, "user.created", "user", id, { username, role, permission_preset_id: storedPresetId, permission_preset_ids: presetIds }, ctx.ip);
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
  const requestedPresetIds = requestedPermissionPresetIds(b);
  const nextPresetIds = requestedPresetIds === undefined
    ? null
    : resolvePermissionPresetIds(ctx.user, requestedPresetIds).map((preset) => String(preset.id));
  let storedPresetId = nextPresetIds === null ? user.permission_preset_id || null : nextPresetIds[0] || null;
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
  tx(() => {
    q(
      `UPDATE users SET display_name=?, email=?, role=?, active=?, permissions=?, denied_permissions=?, permission_preset_id=?,
        auto_logout_exempt=?, idle_minutes=?, subject=?, class_code=?, card_code=? WHERE id=?`
    ).run(
      b.display_name ?? user.display_name,
      b.email === undefined ? user.email : String(b.email || "") || null,
      role,
      nextActive ? 1 : 0,
      b.permissions === undefined ? user.permissions : JSON.stringify(sanitizePermissionList(b.permissions)),
      b.denied_permissions === undefined ? user.denied_permissions : JSON.stringify(sanitizePermissionList(b.denied_permissions)),
      storedPresetId,
      b.auto_logout_exempt === undefined ? user.auto_logout_exempt : b.auto_logout_exempt ? 1 : 0,
      b.idle_minutes === undefined ? user.idle_minutes : b.idle_minutes ? Number(b.idle_minutes) : null,
      b.subject === undefined ? user.subject : String(b.subject || "") || null,
      b.class_code === undefined ? user.class_code : String(b.class_code || "") || null,
      cardCode,
      user.id
    );
    if (nextPresetIds !== null) storedPresetId = saveUserPermissionPresets(user.id, nextPresetIds);
    if ((!nextActive && Boolean(user.active)) || role !== user.role) {
      q("UPDATE sessions SET revoked = 1 WHERE user_id = ?").run(user.id);
    }
  });
  const auditData: any = { ...b, password: undefined };
  if (nextPresetIds !== null) {
    auditData.permission_preset_ids = nextPresetIds;
    auditData.permission_preset_id = storedPresetId;
  }
  audit(ctx.user.id, "user.updated", "user", user.id, auditData, ctx.ip);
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

GET("/api/admin/users/:id/access-preview", async (ctx) => {
  requirePerm(ctx.user, "users.manage");
  const target = q<any>(
    `SELECT id, username, display_name, role, active, permissions, denied_permissions, permission_preset_id
     FROM users WHERE id = ?`,
  ).get(ctx.params.id);
  if (!target) throw bad("Benutzer nicht gefunden.", 404, "NOT_FOUND");
  assertCanManageAccount(ctx.user, target);
  return ctx.json(buildAccessPreviewForUser(target));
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
  const cliOnlyGroup = Object.keys(groups).find((group) => isCliOnlySettingGroup(group));
  if (cliOnlyGroup) {
    const label = SETTING_GROUP_LABELS[cliOnlyGroup] || cliOnlyGroup;
    throw bad(`Die Einstellungsgruppe „${cliOnlyGroup}“ (${label}) wird nur über die CLI geändert: bun run settings -- --help`, 400, "SETTING_CLI_ONLY");
  }
  const prepared: { group: string; sanitized: any }[] = [];
  for (const [group, patch] of Object.entries(groups)) {
    if (!SETTING_GROUPS.includes(group)) continue;
    if (!patch || typeof patch !== "object") continue;
    let sanitized = sanitizeSettings(group, patch);
    if (group === "login") {
      try {
        sanitized = validateSettingGroup("login", mergeSettingValues(getSetting("login") || DEFAULT_SETTINGS.login, patch));
      } catch (error: any) {
        throw bad(`Ungültige Einstellungen: ${error?.message || error}`, 400, "INVALID_SETTINGS");
      }
    }
    prepared.push({ group, sanitized });
  }
  const applied: string[] = [];
  for (const { group, sanitized } of prepared) {
    saveSettingGroup(group, sanitized);
    // Appearance now owns the single logo field; clear the hidden legacy fallback.
    if (group === "branding" && Object.prototype.hasOwnProperty.call(sanitized, "logo")) {
      saveSettingGroup("school", { logo: "" });
    }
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
  if (isCliOnlySettingGroup(group)) {
    const label = SETTING_GROUP_LABELS[group] || group;
    throw bad(`Die Einstellungsgruppe „${group}“ (${label}) wird nur über die CLI geändert oder zurückgesetzt: bun run settings -- --help`, 400, "SETTING_CLI_ONLY");
  }
  if (!SETTING_GROUPS.includes(group)) throw bad("Unbekannte Einstellungsgruppe.", 400);
  saveSettingGroup(group, structuredClone(DEFAULT_SETTINGS[group]));
  if (group === "branding") saveSettingGroup("school", { logo: "" });
  // Overwrite rather than merge for a real reset:
  q("DELETE FROM settings WHERE key = ?").run(group);
  const { getSettings: gs } = await import("../db");
  gs();
  audit(ctx.user.id, "settings.reset", "settings", group, {}, ctx.ip);
  changed("settings");
  return ctx.json({ ok: true });
}, { permission: "settings.manage" });

POST("/api/admin/settings/logo", async (ctx) => {
  requirePerm(ctx.user, "settings.manage");
  if (!rateLimit(`settings-logo:${ctx.user.id}`, 20, 60_000))
    throw bad("Zu viele Logo-Uploads. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const contentType = ctx.req.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data"))
    throw bad("Bitte das Logo als Formular-Upload senden.", 400, "INVALID_UPLOAD");
  let files: { field: string; file: File }[];
  try {
    ({ files } = await parseFormLimited(ctx.req, LOGO_MAX_BYTES + 64 * 1024, "Das Logo darf höchstens 2 MB groß sein."));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw bad("Die Datei konnte nicht gelesen werden.", 400, "INVALID_UPLOAD");
  }
  const entry = files.find((item) => item.field === "file");
  if (!entry) throw bad("Bitte eine Bilddatei auswählen.", 400, "FILE_REQUIRED");
  const file = entry.file;
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!["png", "jpg", "jpeg", "webp"].includes(ext))
    throw bad("Das Logo muss ein PNG-, JPG- oder WebP-Bild sein.", 415, "UNSUPPORTED_TYPE");
  if (file.size <= 0) throw bad("Die Datei ist leer.", 400, "EMPTY_FILE");
  if (file.size > LOGO_MAX_BYTES) throw bad("Das Logo darf höchstens 2 MB groß sein.", 413, "FILE_TOO_LARGE");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasImageSignature(bytes, ext)) throw bad("Die Datei ist kein gültiges PNG-, JPG- oder WebP-Bild.", 400, "INVALID_IMAGE");
  const saved = await saveUpload(file, "branding", {
    allowed: ["png", "jpg", "jpeg", "webp"],
    maxBytes: LOGO_MAX_BYTES,
    name: `logo.${ext}`,
  });
  audit(ctx.user.id, "settings.logo_uploaded", "settings", saved.file, { size: saved.size, name: saved.name }, ctx.ip);
  return ctx.json({ ok: true, logo: saved.file, url: `/files/${saved.file}` }, 201);
}, { permission: "settings.manage" });

function mergeSettingValues(base: any, patch: any): any {
  const target = structuredClone(base && typeof base === "object" && !Array.isArray(base) ? base : {});
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return target;
  for (const [key, value] of Object.entries(patch)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) continue;
    if (
      value && typeof value === "object" && !Array.isArray(value) &&
      target[key] && typeof target[key] === "object" && !Array.isArray(target[key])
    ) {
      target[key] = mergeSettingValues(target[key], value);
    } else {
      target[key] = value && typeof value === "object" ? structuredClone(value) : value;
    }
  }
  return target;
}

function sanitizeSettings(group: string, patch: any) {
  const out: any = { ...patch };
  if ((group === "school" || group === "branding") && out.logo !== undefined) {
    const logo = String(out.logo || "").trim();
    out.logo = LOGO_PATH_RE.test(logo) ? logo : "";
  }
  if (group === "branding") {
    if (out.accent !== undefined) out.accent = normalizeHexColor(out.accent, DEFAULT_BRANDING.accent);
    if (out.accent_soft !== undefined) out.accent_soft = normalizeHexColor(out.accent_soft, DEFAULT_BRANDING.accent_soft);
    if (out.wall_title !== undefined) out.wall_title = String(out.wall_title || "").trim().slice(0, 80);
  }
  if (group === "security") {
    if (out.session_idle_minutes !== undefined) out.session_idle_minutes = Math.max(1, Math.min(1440, Number(out.session_idle_minutes) || 20));
    if (out.kiosk_idle_minutes !== undefined) out.kiosk_idle_minutes = Math.max(1, Math.min(240, Number(out.kiosk_idle_minutes) || 5));
    if (out.password_min_length !== undefined) out.password_min_length = Math.max(PASSWORD_MIN_LENGTH, Math.min(PASSWORD_MAX_LENGTH, Number(out.password_min_length) || PASSWORD_MIN_LENGTH));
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
  requireAdmin(ctx.user);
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
  const externalBackup = getExternalBackupStatus();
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
    external_backup: externalBackup,
    scheduler: getSchedulerStatus(),
    paths: {
      data: config.dataDir,
      uploads: config.uploadDir,
      logs: config.logDir,
      backups: config.backupDir,
      plugins: config.pluginsDir,
    },
    logs: logFiles(),
    recent_errors: recentLogProblems(10),
    system_check: await runSystemCheck(),
  });
}, { adminOnly: true });

POST("/api/admin/notifications/test", async (ctx) => {
  requirePerm(ctx.user, "settings.manage");
  const result = await testExternalNotifications();
  audit(ctx.user.id, "notifications.tested", "settings", null, { channels: result.channels, sent: result.sent, failed: result.failed }, ctx.ip);
  return ctx.json(result);
}, { permission: "settings.manage" });

GET("/api/admin/notifications/deliveries", async (ctx) => {
  requireAdmin(ctx.user);
  const limit = Math.max(1, Math.min(200, Math.floor(Number(ctx.query.get("limit")) || 50)));
  const offset = Math.max(0, Math.min(1_000_000, Math.floor(Number(ctx.query.get("offset")) || 0)));
  const includeHistory = ctx.query.get("history") !== "0";
  return ctx.json(listExternalNotificationQueue(limit, offset, includeHistory));
}, { adminOnly: true });

POST("/api/admin/notifications/deliveries/:id/retry", async (ctx) => {
  requireAdmin(ctx.user);
  const result = await retryExternalNotification(ctx.params.id);
  audit(ctx.user.id, "notifications.retried", "settings", result.delivery.id, {
    channel: result.delivery.channel,
    ok: result.ok,
    attempts: result.delivery.attempts,
  }, ctx.ip);
  log(result.ok ? "info" : "warn", "external notification retry requested", {
    id: result.delivery.id,
    channel: result.delivery.channel,
    ok: result.ok,
    attempts: result.delivery.attempts,
    by: ctx.user.username,
  });
  return ctx.json(result);
}, { adminOnly: true });

POST("/api/admin/maintenance", async (ctx) => {
  requireAdmin(ctx.user);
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
}, { adminOnly: true });

POST("/api/admin/backup", async (ctx) => {
  requireAdmin(ctx.user);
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
    plugins: bundle.plugins.length,
    verified: verification.ok,
    verification_error: verification.error,
    external_ok: bundle.external.ok,
    external_archive: bundle.external.archive?.name || null,
    external_error: bundle.external.error,
  }, ctx.ip);
  log("info", "backup created", {
    name: bundle.name,
    removed,
    files: bundle.fileCount,
    plugins: bundle.plugins.length,
    verified: verification.ok,
    external: bundle.external.configured ? (bundle.external.ok ? "ok" : "failed") : "not-configured",
  });
  return ctx.json({
    ok: true,
    file: bundle.name,
    key: bundle.keyIncluded,
    files: bundle.fileCount,
    plugins: bundle.plugins,
    pruned: removed,
    verification,
    external: bundle.external,
  });
}, { adminOnly: true });

POST("/api/admin/probe", async (ctx) => {
  requireAdmin(ctx.user);
  const results = await runProbesNow();
  audit(ctx.user.id, "network.probe_manual", "system", null, { targets: results.length }, ctx.ip);
  return ctx.json({ ok: true, results });
}, { adminOnly: true });

GET("/api/admin/logs", async (ctx) => {
  requireAdmin(ctx.user);
  const lines = Math.max(1, Math.min(1000, Math.floor(Number(ctx.query.get("lines")) || 200)));
  return ctx.json({ lines: tailLogs(lines), files: logFiles() });
}, { adminOnly: true });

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
        "user_permission_presets",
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
