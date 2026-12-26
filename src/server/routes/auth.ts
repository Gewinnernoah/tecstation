import { rmSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import { config } from "../config";
import {
  authenticate,
  authenticateWithPasskey,
  canLoginWithoutPassword,
  canUsePasskey,
  recoveryCodesRemaining,
  verifyTwoFactorChallenge,
  hashPassword,
  passkeysForUser,
  publicUser,
  registerCredential,
  registrationOptionsFor,
  credentialOptionsFor,
  resolveSession,
  revokeSession,
  rpIdFor,
  storeChallenge,
  validatePassword,
  verifyPassword,
} from "../auth";
import { audit, can, effectivePermissions, getSetting, notify, now, q, setSetting, tx, uid } from "../db";
import { hiddenTicketNotificationsSql } from "../ticket-scope";
import { DEFAULT_SETTINGS, PASSWORD_MIN_LENGTH } from "../defaults";
import { ALL_SETTING_GROUPS, validateSettingGroup } from "../settings-validation";
import { bad, clearSessionCookie, GET, hasImageSignature, HttpError, mimeFor, PATCH, POST, DEL, parseFormLimited, rateLimit, saveUpload, sessionCookie, type Ctx } from "../http";
import { DEFAULT_AVATAR_COLOR, firstLogo } from "../../shared/branding.js";
import { scheduleState } from "../domain";
import { checkSecondFactor } from "../second-factor";
import { roleRequiresTwoFactor, twoFactorPolicy } from "../two-factor-policy";
import { seedDemoSchool } from "../seed";
import { decryptTotpSecret, encryptTotpSecret } from "../secrets";
import { generateRecoveryCodes, generateTotpSecret, totpUri, verifyTotp } from "../totp";

export function setSession(ctx: Ctx, token: string) {
  const security = getSetting("security");
  const maxAge = (Number(security.session_max_hours) || 12) * 3600;
  return { "set-cookie": sessionCookie(token, maxAge, ctx.origin.startsWith("https:")) };
}

function unreadCount(user: any) {
  return (
    q<any>(
      `SELECT count(*) AS c FROM notifications n WHERE (n.user_id = ? OR (n.user_id IS NULL AND n.role IN (?, 'all')))${hiddenTicketNotificationsSql(can(user, "tickets.view"))}
       AND NOT EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = ?)`
    ).get(user.id, user.role, user.id)?.c || 0
  );
}

export function sessionPayload(user: any) {
  const s = getSetting("security");
  const publicView = publicUser(user);
  // The own e-mail address on the account page belongs to the members area.
  if (publicView && !can(user, "members.view")) publicView.email = null;
  return {
    user: publicView,
    unread: unreadCount(user),
    schedule: scheduleState(),
    security: {
      session_idle_minutes: s.session_idle_minutes,
      kiosk_idle_minutes: s.kiosk_idle_minutes,
      allow_password_login: s.allow_password_login,
      staff_fingerprint_required: s.staff_fingerprint_required,
      password_min_length: Math.max(PASSWORD_MIN_LENGTH, Number(s.password_min_length) || PASSWORD_MIN_LENGTH),
      admin_idle_exempt: s.admin_idle_exempt,
    },
  };
}

/** Resolve the active uploaded logo without exposing arbitrary upload paths. */
function currentPublicLogo(): { path: string; url: string } | null {
  const branding = getSetting("branding");
  const school = getSetting("school");
  const logo = firstLogo(branding?.logo, school?.logo);
  if (!logo) return null;
  const name = logo.slice("uploads/branding/".length);
  if (!name) return null;
  const path = join(config.uploadDir, "branding", name);
  return { path, url: `/api/branding/logo?v=${encodeURIComponent(name)}` };
}

GET(
  "/api/branding/logo",
  async () => {
    const logo = currentPublicLogo();
    if (!logo) throw bad("Kein Logo hinterlegt.", 404, "NOT_FOUND");
    const file = Bun.file(logo.path);
    if (!(await file.exists())) throw bad("Logo nicht gefunden.", 404, "NOT_FOUND");
    return new Response(file, {
      status: 200,
      headers: {
        "content-type": mimeFor(logo.path),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-disposition": "inline",
      },
    });
  },
  { auth: false }
);

GET(
  "/api/setup/status",
  async () => {
    const users = q<any>("SELECT count(*) AS c FROM users").get()?.c || 0;
    const school = getSetting("school");
    const branding = getSetting("branding");
    const login = getSetting("login");
    const security = getSetting("security");
    const demo = q<any>("SELECT count(*) AS c FROM users WHERE email LIKE '%@demo.local'").get()?.c || 0;
    const logo = currentPublicLogo();
    let logoUrl = "";
    if (logo) {
      try {
        if (await Bun.file(logo.path).exists()) logoUrl = logo.url;
      } catch {
        /* a missing logo simply falls back to the configured badge */
      }
    }
    return Response.json({
      needs_setup: users === 0,
      user_count: users,
      app_name: "TEC Station",
      version: config.version,
      school_name: users ? school.name : null,
      school_short_name: users ? school.short_name || "" : null,
      branding: { accent: branding.accent, accent_soft: branding.accent_soft, logo_url: logoUrl },
      login,
      demo_available: demo > 0,
      allow_password_login: security.allow_password_login !== false,
      password_min_length: Math.max(PASSWORD_MIN_LENGTH, Number(security.password_min_length) || PASSWORD_MIN_LENGTH),
      timezone_hint: Intl.DateTimeFormat().resolvedOptions().timeZone,
      defaults: structuredClone(DEFAULT_SETTINGS),
    });
  },
  { auth: false }
);

function mergeSetupSettingsGroup(group: string, patch: Record<string, any>): any {
  const target = structuredClone(DEFAULT_SETTINGS[group]);
  const merge = (destination: any, source: any, path: string) => {
    for (const [key, value] of Object.entries(source)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) {
        throw new Error(`Unbekanntes Feld „${key}“ in ${path}.`);
      }
      if (
        value && typeof value === "object" && !Array.isArray(value) &&
        destination[key] && typeof destination[key] === "object" && !Array.isArray(destination[key])
      ) {
        merge(destination[key], value, `${path}.${key}`);
      } else {
        destination[key] = value;
      }
    }
  };
  merge(target, patch, group);
  return target;
}

POST(
  "/api/setup",
  async (ctx) => {
    if (!rateLimit(`setup:${ctx.ip}`, 10, 60_000))
      throw bad("Zu viele Einrichtungsversuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const existing = q<any>("SELECT count(*) AS c FROM users").get()?.c || 0;
    if (existing > 0) throw bad("Die Einrichtung wurde bereits abgeschlossen.", 409, "ALREADY_SETUP");
    const body = await ctx.body();
    const username = String(body.username || "").trim();
    const displayName = String(body.display_name || "").trim() || username;
    const password = String(body.password || "");
    const schoolName = String(body.school_name || "").trim();
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
      throw bad("Der Benutzername muss 3–40 Zeichen lang sein (Buchstaben, Ziffern, . _ -).", 400, "INVALID_USERNAME");
    }
    if (!schoolName) throw bad("Bitte den Schulnamen eingeben.", 400, "INVALID_SCHOOL");

    const timezone = String(body.timezone || "Europe/Berlin");
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: timezone });
    } catch {
      throw bad("Unbekannte Zeitzone.", 400, "INVALID_TIMEZONE");
    }

    const rawSettingsValue = body.settings;
    if (rawSettingsValue !== undefined && (!rawSettingsValue || typeof rawSettingsValue !== "object" || Array.isArray(rawSettingsValue))) {
      throw bad("settings muss ein JSON-Objekt mit Einstellungsgruppen sein.", 400, "INVALID_SETTINGS");
    }
    const rawSettings = (rawSettingsValue || {}) as Record<string, any>;
    for (const groupName of Object.keys(rawSettings)) {
      if (!(ALL_SETTING_GROUPS as readonly string[]).includes(groupName)) {
        throw bad(`Unbekannte Einstellungsgruppe „${groupName}“ in settings.`, 400, "INVALID_SETTINGS");
      }
    }
    const settings: Record<string, any> = {};
    try {
      for (const group of ALL_SETTING_GROUPS) {
        const rawPatch = rawSettings[group];
        if (rawPatch !== undefined && (!rawPatch || typeof rawPatch !== "object" || Array.isArray(rawPatch))) {
          throw new Error(`Die Einstellungen der Gruppe „${group}“ müssen ein JSON-Objekt sein.`);
        }
        const patch = (rawPatch || {}) as Record<string, any>;
        if (group === "school" && patch.name !== undefined && String(patch.name).trim() !== schoolName) {
          throw new Error("settings.school.name muss dem Feld school_name entsprechen.");
        }
        if (group === "schedule" && patch.timezone !== undefined && String(patch.timezone).trim() !== timezone) {
          throw new Error("settings.schedule.timezone muss dem Feld timezone entsprechen.");
        }
        const merged = mergeSetupSettingsGroup(group, patch);
        if (group === "school") {
          merged.name = schoolName;
          const shortProvided = Object.prototype.hasOwnProperty.call(patch, "short_name") && String(patch.short_name || "").trim() !== "";
          if (!shortProvided) merged.short_name = schoolName.slice(0, 24);
        }
        if (group === "schedule") merged.timezone = timezone;
        settings[group] = validateSettingGroup(group, merged);
      }
    } catch (error: any) {
      throw bad(`Ungültige Einstellungen: ${error?.message || error}`, 400, "INVALID_SETTINGS");
    }
    if (settings.security.allow_password_login === false) {
      throw bad(
        "Die Passwortanmeldung muss bei der Ersteinrichtung aktiv bleiben, damit sich der erste Administrator anmelden kann. Sie lässt sich nach dem Einrichten eines Passkeys unter Administration → Einstellungen deaktivieren.",
        400,
        "INVALID_SETTINGS"
      );
    }
    const pwProblem = validatePassword(password, settings.security.password_min_length);
    if (pwProblem) throw bad(pwProblem, 400, "WEAK_PASSWORD");

    const id = uid();
    const ts = now();
    const passwordHash = await hashPassword(password);
    tx(() => {
      // Re-check inside the transaction so two parallel setup requests cannot
      // both pass the pre-check and create two administrators.
      if ((q<any>("SELECT count(*) AS c FROM users").get()?.c || 0) > 0)
        throw bad("Die Einrichtung wurde bereits abgeschlossen.", 409, "ALREADY_SETUP");
      q(
        "INSERT INTO users (id, username, display_name, role, password_hash, active, permissions, denied_permissions, created_at, avatar_color) VALUES (?,?,?,?,?,1,'[]','[]',?,?)"
      ).run(id, username, displayName, "admin", passwordHash, ts, DEFAULT_AVATAR_COLOR);
      for (const group of ALL_SETTING_GROUPS) setSetting(group, settings[group]);
      audit(id, "setup.completed", "system", null, { schoolName, timezone, groups: [...ALL_SETTING_GROUPS] }, ctx.ip);
    });

    if (body.load_demo) {
      try {
        // Seed as one transaction: either the whole demo school exists or nothing.
        tx(() => seedDemoSchool(id));
      } catch (err) {
        console.error("[setup] demo seed failed", err);
      }
    }

    const { createSession } = await import("../auth");
    const created = createSession(id, "web", ctx.ip, ctx.req.headers.get("user-agent") || "");
    const user = q<any>("SELECT * FROM users WHERE id = ?").get(id);
    return ctx.json({ ok: true, ...sessionPayload(user) }, 200, setSession(ctx, created.token));
  },
  { auth: false }
);

POST(
  "/api/auth/login",
  async (ctx) => {
    if (!getSetting("security").allow_password_login) {
      throw bad("Die Passwortanmeldung ist deaktiviert. Bitte Fingerabdruck verwenden.", 403, "PASSWORD_LOGIN_DISABLED");
    }
    // Apply the IP backstop before reading the body so unauthenticated bursts
    // are rejected without parsing JSON first.
    if (!rateLimit(`login-ip:${ctx.ip}`, 600, 60000))
      throw bad("Zu viele Anmeldeversuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const body = await ctx.body();
    const username = String(body.username || "").trim().toLowerCase();
    // Key the limit per account and IP so a whole school behind one NAT address
    // does not share a single bucket.
    if (!rateLimit(`login:${ctx.ip}:${username || "-"}`, 20, 60000))
      throw bad("Zu viele Anmeldeversuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const result = await authenticate(String(body.username || ""), String(body.password || ""), ctx.ip, ctx.req.headers.get("user-agent") || "");
    if (!result.ok) throw bad(result.error, 401, result.locked ? "LOCKED" : "INVALID_CREDENTIALS");
    if ("requires2fa" in result) {
      return ctx.json({
        ok: true,
        requires_2fa: true,
        challenge_token: result.challengeToken,
        expires_at: result.challengeExpiresAt,
      });
    }
    const user = q<any>("SELECT * FROM users WHERE id = ?").get(result.user.id);
    return ctx.json({ ok: true, ...sessionPayload(user) }, 200, setSession(ctx, result.token));
  },
  { auth: false }
);

POST(
  "/api/auth/2fa/login",
  async (ctx) => {
    // Generous IP backstop: per-account lockout in verifyTwoFactorChallenge does
    // the guessing protection, so one shared NAT address stays usable.
    if (!rateLimit(`2fa:${ctx.ip}`, 1200, 60000))
      throw bad("Zu viele Versuche mit Sicherheitscodes. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const body = await ctx.body();
    const result = verifyTwoFactorChallenge(
      String(body.challenge_token || ""),
      String(body.code || ""),
      ctx.ip,
      ctx.req.headers.get("user-agent") || ""
    );
    if (!result.ok) throw bad(result.error, 401, result.locked ? "LOCKED" : "INVALID_2FA_CODE");
    if ("requires2fa" in result) throw bad("Ungültige Zwei-Faktor-Antwort.", 400, "INVALID_2FA_CHALLENGE");
    const user = q<any>("SELECT * FROM users WHERE id = ?").get(result.user.id);
    return ctx.json({ ok: true, ...sessionPayload(user) }, 200, setSession(ctx, result.token));
  },
  { auth: false }
);

GET("/api/auth/2fa", async (ctx) => {
  const user = q<any>("SELECT role, totp_enabled, totp_confirmed_at, totp_required_until FROM users WHERE id = ?").get(
    ctx.user.id
  );
  const policy = twoFactorPolicy();
  return ctx.json({
    enabled: Boolean(user?.totp_enabled),
    confirmed_at: user?.totp_confirmed_at || null,
    recovery_codes_remaining: recoveryCodesRemaining(ctx.user.id),
    required: roleRequiresTwoFactor(user?.role ?? ctx.user.role) && !user?.totp_enabled,
    required_until: user?.totp_required_until ?? null,
    required_roles: policy.roles,
    grace_days: policy.grace_days,
  });
});

POST("/api/auth/2fa/setup", async (ctx) => {
  if (!rateLimit(`2fa-setup:${ctx.user.id}`, 10, 60_000))
    throw bad("Zu viele Versuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const body = await ctx.body();
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.user.id);
  if (!(await verifyPassword(String(body.password || ""), user.password_hash))) {
    throw bad("Aktuelles Passwort ist nicht korrekt.", 400, "WRONG_PASSWORD");
  }
  if (user.totp_enabled) throw bad("Zwei-Faktor-Authentifizierung ist bereits aktiv.", 409, "TOTP_ALREADY_ENABLED");
  const secret = generateTotpSecret();
  q("UPDATE users SET totp_secret = ?, totp_enabled = 0, totp_last_step = NULL, totp_confirmed_at = NULL WHERE id = ?").run(encryptTotpSecret(user.id, secret), user.id);
  q("DELETE FROM user_recovery_codes WHERE user_id = ?").run(user.id);
  const issuer = String(getSetting("school")?.short_name || getSetting("school")?.name || "TEC Station");
  const uri = totpUri(secret, user.username, issuer);
  const qr = await QRCode.toDataURL(uri, { width: 260, margin: 1, errorCorrectionLevel: "M" });
  audit(user.id, "auth.2fa_setup_started", "user", user.id, {}, ctx.ip);
  return ctx.json({ ok: true, secret, otpauth: uri, qr, issuer });
});

POST("/api/auth/2fa/enable", async (ctx) => {
  if (!rateLimit(`2fa-enable:${ctx.user.id}`, 10, 60_000))
    throw bad("Zu viele Versuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const body = await ctx.body();
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.user.id);
  if (user.totp_enabled) throw bad("Zwei-Faktor-Authentifizierung ist bereits aktiv.", 409, "TOTP_ALREADY_ENABLED");
  if (!user.totp_secret) throw bad("Bitte starten Sie die Einrichtung erneut.", 400, "TOTP_SETUP_MISSING");
  let seed: string;
  try {
    seed = decryptTotpSecret(user.id, user.totp_secret);
  } catch {
    throw bad(
      "Der gespeicherte TOTP-Seed lässt sich nicht entschlüsseln. Eine Administratorin oder ein Administrator kann die Zwei-Faktor-Authentifizierung zurücksetzen; danach ist eine neue Einrichtung möglich.",
      409,
      "TOTP_SEED_UNREADABLE"
    );
  }
  const verification = verifyTotp(seed, String(body.code || ""), user.totp_last_step ?? null);
  if (!verification.valid) throw bad("Der Code ist ungültig. Prüfen Sie die Uhrzeit Ihres Geräts.", 400, "INVALID_TOTP_CODE");
  const codes = generateRecoveryCodes();
  q("DELETE FROM user_recovery_codes WHERE user_id = ?").run(user.id);
  for (const hash of codes.hashes) {
    q("INSERT INTO user_recovery_codes (id, user_id, code_hash, created_at) VALUES (?,?,?,?)").run(uid(), user.id, hash, now());
  }
  q("UPDATE users SET totp_enabled = 1, totp_confirmed_at = ?, totp_last_step = ?, totp_failed_attempts = 0, totp_locked_until = NULL WHERE id = ?").run(
    now(),
    verification.step ?? null,
    user.id
  );
  q("UPDATE users SET totp_required_until = NULL WHERE id = ?").run(user.id);
  audit(user.id, "auth.2fa_enabled", "user", user.id, {}, ctx.ip);
  return ctx.json({ ok: true, enabled: true, recovery_codes: codes.plain, recovery_codes_remaining: codes.plain.length });
});

POST("/api/auth/2fa/disable", async (ctx) => {
  if (!rateLimit(`2fa-disable:${ctx.user.id}`, 10, 60_000))
    throw bad("Zu viele Versuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const body = await ctx.body();
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.user.id);
  if (!(await verifyPassword(String(body.password || ""), user.password_hash))) {
    throw bad("Aktuelles Passwort ist nicht korrekt.", 400, "WRONG_PASSWORD");
  }
  if (!user.totp_enabled) throw bad("Zwei-Faktor-Authentifizierung ist nicht aktiv.", 409, "TOTP_DISABLED");
  if (!checkSecondFactor(user, String(body.code || ""))) {
    throw bad("Sicherheitscode ist ungültig.", 400, "INVALID_TOTP_CODE");
  }
  q(
    "UPDATE users SET totp_secret = NULL, totp_enabled = 0, totp_last_step = NULL, totp_confirmed_at = NULL, totp_required_until = NULL WHERE id = ?"
  ).run(user.id);
  q("DELETE FROM user_recovery_codes WHERE user_id = ?").run(user.id);
  q("DELETE FROM two_factor_challenges WHERE user_id = ?").run(user.id);
  audit(user.id, "auth.2fa_disabled", "user", user.id, {}, ctx.ip);
  return ctx.json({ ok: true, enabled: false });
});

POST("/api/auth/2fa/recovery-codes", async (ctx) => {
  if (!rateLimit(`2fa-recovery:${ctx.user.id}`, 10, 60_000))
    throw bad("Zu viele Versuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const body = await ctx.body();
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.user.id);
  if (!user.totp_enabled) throw bad("Zwei-Faktor-Authentifizierung ist nicht aktiv.", 409, "TOTP_DISABLED");
  if (!checkSecondFactor(user, String(body.code || ""))) {
    throw bad("Sicherheitscode ist ungültig.", 400, "INVALID_TOTP_CODE");
  }
  const codes = generateRecoveryCodes();
  q("DELETE FROM user_recovery_codes WHERE user_id = ?").run(user.id);
  for (const hash of codes.hashes) {
    q("INSERT INTO user_recovery_codes (id, user_id, code_hash, created_at) VALUES (?,?,?,?)").run(uid(), user.id, hash, now());
  }
  audit(user.id, "auth.2fa_recovery_regenerated", "user", user.id, {}, ctx.ip);
  return ctx.json({ ok: true, recovery_codes: codes.plain, recovery_codes_remaining: codes.plain.length });
});

POST("/api/auth/logout", async (ctx) => {
  if (ctx.user?.session_id) {
    revokeSession(ctx.user.session_id);
    audit(ctx.user.id, "auth.logout", "user", ctx.user.id, {}, ctx.ip);
  }
  return ctx.json({ ok: true }, 200, {
    "set-cookie": clearSessionCookie(ctx.origin.startsWith("https:")),
  });
}, { auth: false });

GET("/api/auth/me", async (ctx) => {
  if (!ctx.user) throw bad("Bitte melden Sie sich an.", 401, "UNAUTHENTICATED");
  return ctx.json(sessionPayload(ctx.user));
}, { auth: false });

POST("/api/auth/heartbeat", async (ctx) => {
  if (!ctx.user) throw bad("Bitte melden Sie sich an.", 401, "UNAUTHENTICATED");
  const idle = ctx.user.idle_minutes_effective;
  return ctx.json({
    ok: true,
    server_time: now(),
    idle_minutes: idle,
    exempt: idle === null,
    unread: unreadCount(ctx.user),
    session_started: ctx.user.session_started,
  });
}, { auth: false });

POST("/api/auth/password", async (ctx) => {
  if (!ctx.user) throw bad("Bitte melden Sie sich an.", 401, "UNAUTHENTICATED");
  if (!rateLimit(`password-change:${ctx.user.id}`, 10, 60_000))
    throw bad("Zu viele Versuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const body = await ctx.body();
  const current = String(body.current || "");
  const next = String(body.next || "");
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.user.id);
  // Accounts with a one-time/initial password must replace it after login; the
  // session already proves possession, so only the new password is required.
  if (!user.must_change_password && !(await verifyPassword(current, user.password_hash))) {
    throw bad("Das aktuelle Passwort ist nicht korrekt.", 400, "WRONG_PASSWORD");
  }
  const problem = validatePassword(next);
  if (problem) throw bad(problem, 400, "WEAK_PASSWORD");
  if (await verifyPassword(next, user.password_hash))
    throw bad("Das neue Passwort muss sich vom aktuellen unterscheiden.", 400, "SAME_PASSWORD");
  q("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?").run(await hashPassword(next), user.id);
  q("UPDATE sessions SET revoked = 1 WHERE user_id = ? AND id != ?").run(user.id, ctx.user.session_id);
  audit(user.id, "auth.password_changed", "user", user.id, {}, ctx.ip);
  return ctx.json({ ok: true });
});

const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const AVATAR_COLOR_RE = /^#[0-9a-f]{6}$/i;

function removeStoredAvatar(file: string | null | undefined) {
  const rel = String(file || "");
  if (!/^uploads\/avatars\/[A-Za-z0-9._-]+$/.test(rel)) return;
  try {
    rmSync(join(config.dataDir, rel), { force: true });
  } catch {
    /* the database reference is cleared even if the file is already gone */
  }
}

PATCH("/api/account/profile", async (ctx) => {
  const b = await ctx.body();
  const color = String(b.avatar_color || "").trim();
  if (!AVATAR_COLOR_RE.test(color))
    throw bad("Bitte eine gültige Farbe als Hex-Wert angeben.", 400, "INVALID_COLOR");
  q("UPDATE users SET avatar_color = ? WHERE id = ?").run(color, ctx.user.id);
  audit(ctx.user.id, "user.profile_updated", "user", ctx.user.id, { avatar_color: color }, ctx.ip);
  return ctx.json({ ok: true, avatar_color: color });
});

POST("/api/account/avatar", async (ctx) => {
  if (!rateLimit(`avatar-upload:${ctx.user.id}`, 20, 60_000))
    throw bad("Zu viele Uploads. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const contentType = ctx.req.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data"))
    throw bad("Bitte das Profilbild als Formular-Upload senden.", 400, "INVALID_UPLOAD");
  let files: { field: string; file: File }[];
  try {
    ({ files } = await parseFormLimited(ctx.req, AVATAR_MAX_BYTES + 64 * 1024, "Das Profilbild darf höchstens 2 MB groß sein."));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw bad("Die Datei konnte nicht gelesen werden.", 400, "INVALID_UPLOAD");
  }
  const entry = files.find((item) => item.field === "file");
  if (!entry) throw bad("Bitte eine Bilddatei auswählen.", 400, "FILE_REQUIRED");
  const file = entry.file;
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!["png", "jpg", "jpeg", "webp"].includes(ext))
    throw bad("Das Profilbild muss ein PNG-, JPG- oder WebP-Bild sein.", 415, "UNSUPPORTED_TYPE");
  if (file.size <= 0) throw bad("Die Datei ist leer.", 400, "EMPTY_FILE");
  if (file.size > AVATAR_MAX_BYTES) throw bad("Das Profilbild darf höchstens 2 MB groß sein.", 413, "FILE_TOO_LARGE");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasImageSignature(bytes, ext))
    throw bad("Die Datei ist kein gültiges PNG-, JPG- oder WebP-Bild.", 400, "INVALID_IMAGE");
  const saved = await saveUpload(file, "avatars", {
    allowed: ["png", "jpg", "jpeg", "webp"],
    maxBytes: AVATAR_MAX_BYTES,
    name: `avatar.${ext}`,
  });
  const previous = q<any>("SELECT avatar_file FROM users WHERE id = ?").get(ctx.user.id)?.avatar_file;
  q("UPDATE users SET avatar_file = ? WHERE id = ?").run(saved.file, ctx.user.id);
  removeStoredAvatar(previous);
  audit(ctx.user.id, "user.avatar_updated", "user", ctx.user.id, { file: saved.file }, ctx.ip);
  return ctx.json({ ok: true, avatar_file: saved.file, avatar_url: `/files/${saved.file}` }, 201);
});

DEL("/api/account/avatar", async (ctx) => {
  const previous = q<any>("SELECT avatar_file FROM users WHERE id = ?").get(ctx.user.id)?.avatar_file;
  q("UPDATE users SET avatar_file = NULL WHERE id = ?").run(ctx.user.id);
  removeStoredAvatar(previous);
  if (previous) audit(ctx.user.id, "user.avatar_removed", "user", ctx.user.id, {}, ctx.ip);
  return ctx.json({ ok: true, avatar_url: null });
});

async function verifyPasskeyReauth(ctx: Ctx, body: any): Promise<void> {
  if (!rateLimit(`passkey-reauth:${ctx.user.id}`, 10, 60_000))
    throw bad("Zu viele Versuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.user.id);
  if (!user || !(await verifyPassword(String(body?.password || ""), user.password_hash))) {
    throw bad("Aktuelles Passwort ist nicht korrekt.", 400, "WRONG_PASSWORD");
  }
  if (user.totp_enabled && !checkSecondFactor(user, String(body?.code || ""))) {
    throw bad("Sicherheitscode ist ungültig.", 400, "INVALID_TOTP_CODE");
  }
}

GET("/api/auth/passkeys", async (ctx) => {
  return ctx.json({ passkeys: canUsePasskey(ctx.user) ? passkeysForUser(ctx.user.id) : [] });
});

POST("/api/auth/webauthn/registration-options", async (ctx) => {
  if (!canUsePasskey(ctx.user))
    throw bad("Fingerabdruck-Anmeldung ist nur für Ausleihteam und Administration verfügbar.", 403, "FORBIDDEN");
  if (!rateLimit(`passkey-register:${ctx.ip}`, 30, 60_000))
    throw bad("Zu viele Versuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const body = await ctx.body();
  // Confirm the account before the authenticator creates a device credential,
  // so a wrong password cannot leave an orphaned passkey on the device.
  await verifyPasskeyReauth(ctx, body);
  const challenge = storeChallenge(ctx.user.id, "register", ctx.origin);
  const rpId = rpIdFor(ctx.req);
  return ctx.json({ challenge_id: challenge.id, options: registrationOptionsFor(ctx.user, challenge.challenge, rpId) });
});

POST("/api/auth/webauthn/register", async (ctx) => {
  if (!canUsePasskey(ctx.user))
    throw bad("Fingerabdruck-Anmeldung ist nur für Ausleihteam und Administration verfügbar.", 403, "FORBIDDEN");
  if (!rateLimit(`passkey-register-finish:${ctx.ip}`, 30, 60_000))
    throw bad("Zu viele Versuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const body = await ctx.body();
  try {
    const id = registerCredential(ctx.user, body.response, String(body.challenge_id || ""), ctx.req, String(body.label || "Fingerabdruck"));
    return ctx.json({ ok: true, id, passkeys: passkeysForUser(ctx.user.id) });
  } catch (err: any) {
    throw bad(err.message || "Registrierung des Fingerabdrucks fehlgeschlagen.", 400, "WEBAUTHN_FAILED");
  }
});

POST(
  "/api/auth/webauthn/login-options",
  async (ctx) => {
    if (!rateLimit(`passkey-options:${ctx.ip}`, 40, 60_000))
      throw bad("Zu viele Anmeldeversuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    await ctx.body().catch(() => ({}) as any);
    // Never include account-specific credentials and do not look the username
    // up: the response must be identical for existing and unknown accounts.
    // Discoverable platform passkeys still work with an empty allowCredentials.
    const challenge = storeChallenge(null, "login", ctx.origin);
    return ctx.json({
      challenge_id: challenge.id,
      options: credentialOptionsFor(null, challenge.challenge, rpIdFor(ctx.req)),
    });
  },
  { auth: false }
);

POST(
  "/api/auth/webauthn/login",
  async (ctx) => {
    if (!rateLimit(`passkey-login:${ctx.ip}`, 30, 60_000))
      throw bad("Zu viele Anmeldeversuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const body = await ctx.body();
    let result: ReturnType<typeof authenticateWithPasskey>;
    try {
      result = authenticateWithPasskey(body.response, String(body.challenge_id || ""), ctx.req, ctx.ip, ctx.req.headers.get("user-agent") || "");
    } catch {
      throw bad("Die Fingerabdruck-Anmeldung konnte nicht geprüft werden. Bitte erneut versuchen.", 401, "PASSKEY_FAILED");
    }
    if (!result.ok) throw bad(result.error, 401, "PASSKEY_FAILED");
    if (!("token" in result)) throw bad("Ungültige Anmeldeantwort.", 401, "PASSKEY_FAILED");
    const user = q<any>("SELECT * FROM users WHERE id = ?").get(result.user.id);
    return ctx.json({ ok: true, ...sessionPayload(user) }, 200, setSession(ctx, result.token));
  },
  { auth: false }
);

DEL("/api/auth/passkeys/:id", async (ctx) => {
  const body = await ctx.body();
  await verifyPasskeyReauth(ctx, body);
  const row = q<any>("SELECT * FROM webauthn_credentials WHERE id = ? AND user_id = ?").get(ctx.params.id, ctx.user.id);
  if (!row) throw bad("Fingerabdruck nicht gefunden.", 404, "NOT_FOUND");
  q("DELETE FROM webauthn_credentials WHERE id = ?").run(row.id);
  audit(ctx.user.id, "auth.passkey_removed", "user", ctx.user.id, { label: row.label }, ctx.ip);
  return ctx.json({ ok: true, passkeys: passkeysForUser(ctx.user.id) });
});

GET("/api/auth/sessions", async (ctx) => {
  const rows = q<any>(
    "SELECT id, created_at, last_seen, ip, user_agent, kind, id = ? AS current FROM sessions WHERE user_id = ? AND revoked = 0 ORDER BY last_seen DESC"
  ).all(ctx.user.session_id, ctx.user.id);
  return ctx.json({ sessions: rows });
});

DEL("/api/auth/sessions/:id", async (ctx) => {
  const row = q<any>("SELECT * FROM sessions WHERE id = ? AND user_id = ?").get(ctx.params.id, ctx.user.id);
  if (!row) throw bad("Sitzung nicht gefunden.", 404, "NOT_FOUND");
  revokeSession(row.id);
  audit(ctx.user.id, "auth.session_revoked", "session", row.id, {}, ctx.ip);
  return ctx.json({ ok: true });
});

POST("/api/auth/kiosk-login-options", async (ctx) => {
  if (!rateLimit(`kiosk-passkey-options:${ctx.ip}`, 40, 60_000))
    throw bad("Zu viele Anmeldeversuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const staff = q<any>(
    `SELECT u.id FROM users u JOIN webauthn_credentials w ON w.user_id = u.id
     WHERE u.active = 1 AND u.role IN ('staff','admin') LIMIT 1`
  ).get();
  const challenge = storeChallenge(staff?.id || null, "login", ctx.origin);
  const options = credentialOptionsFor(null, challenge.challenge, rpIdFor(ctx.req));
  const caps = { has_staff_passkey: Boolean(staff) };
  return ctx.json({ challenge_id: challenge.id, options, ...caps });
}, { auth: false });

export function requireSession(ctx: Ctx) {
  if (!ctx.user) throw bad("Bitte melden Sie sich an.", 401, "UNAUTHENTICATED");
  return ctx.user;
}
