import QRCode from "qrcode";
import { config } from "../config";
import {
  authenticate,
  authenticateWithPasskey,
  canLoginWithoutPassword,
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
import { audit, effectivePermissions, getSetting, notify, now, q, saveSettingGroup, tx, uid } from "../db";
import { bad, clearSessionCookie, GET, POST, DEL, rateLimit, sessionCookie, type Ctx } from "../http";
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

function unreadCount(userId: string, role: string) {
  return (
    q<any>(
      "SELECT count(*) AS c FROM notifications WHERE read = 0 AND (user_id = ? OR (user_id IS NULL AND role IN (?, 'all')))"
    ).get(userId, role)?.c || 0
  );
}

export function sessionPayload(user: any) {
  const s = getSetting("security");
  return {
    user: publicUser(user),
    unread: unreadCount(user.id, user.role),
    schedule: scheduleState(),
    security: {
      session_idle_minutes: s.session_idle_minutes,
      kiosk_idle_minutes: s.kiosk_idle_minutes,
      allow_password_login: s.allow_password_login,
      staff_fingerprint_required: s.staff_fingerprint_required,
      password_min_length: s.password_min_length,
      admin_idle_exempt: s.admin_idle_exempt,
    },
  };
}

GET(
  "/api/setup/status",
  async () => {
    const users = q<any>("SELECT count(*) AS c FROM users").get()?.c || 0;
    const school = getSetting("school");
    const security = getSetting("security");
    const demo = q<any>("SELECT count(*) AS c FROM users WHERE email LIKE '%@demo.local'").get()?.c || 0;
    return Response.json({
      needs_setup: users === 0,
      user_count: users,
      app_name: "TEC Station",
      version: config.version,
      school_name: users ? school.name : null,
      demo_available: demo > 0,
      allow_password_login: security.allow_password_login !== false,
      password_min_length: Number(security.password_min_length) || 10,
      timezone_hint: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  },
  { auth: false }
);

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
    const pwProblem = validatePassword(password);
    if (pwProblem) throw bad(pwProblem, 400, "WEAK_PASSWORD");

    const timezone = String(body.timezone || "Europe/Berlin");
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: timezone });
    } catch {
      throw bad("Unbekannte Zeitzone.", 400, "INVALID_TIMEZONE");
    }

    const id = uid();
    const ts = now();
    q(
      "INSERT INTO users (id, username, display_name, role, password_hash, active, permissions, denied_permissions, created_at, avatar_color) VALUES (?,?,?,?,?,1,'[]','[]',?,?)"
    ).run(id, username, displayName, "admin", await hashPassword(password), ts, "#5be3a6");
    saveSettingGroup("school", { name: schoolName, short_name: schoolName.slice(0, 24) });
    saveSettingGroup("schedule", { timezone });
    audit(id, "setup.completed", "system", null, { schoolName, timezone }, ctx.ip);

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
    const body = await ctx.body();
    const username = String(body.username || "").trim().toLowerCase();
    // Key the limit per account and IP so a whole school behind one NAT address
    // does not share a single bucket. The high IP cap remains as abuse backstop.
    if (!rateLimit(`login:${ctx.ip}:${username || "-"}`, 20, 60000))
      throw bad("Zu viele Anmeldeversuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    if (!rateLimit(`login-ip:${ctx.ip}`, 600, 60000))
      throw bad("Zu viele Anmeldeversuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const result = await authenticate(String(body.username || ""), String(body.password || ""), ctx.ip, ctx.req.headers.get("user-agent") || "");
    if (!result.ok) throw bad(result.error, 401, result.locked ? "LOCKED" : "INVALID_CREDENTIALS");
    if ("requires2fa" in result && result.requires2fa) {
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
    unread: unreadCount(ctx.user.id, ctx.user.role),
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
  if (!(await verifyPassword(current, user.password_hash))) {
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

GET("/api/auth/passkeys", async (ctx) => {
  return ctx.json({ passkeys: passkeysForUser(ctx.user.id) });
});

POST("/api/auth/webauthn/registration-options", async (ctx) => {
  if (!rateLimit(`passkey-register:${ctx.ip}`, 30, 60_000))
    throw bad("Zu viele Versuche. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const challenge = storeChallenge(ctx.user.id, "register", ctx.origin);
  const rpId = rpIdFor(ctx.req);
  return ctx.json({ challenge_id: challenge.id, options: registrationOptionsFor(ctx.user, challenge.challenge, rpId) });
});

POST("/api/auth/webauthn/register", async (ctx) => {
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
    const body = await ctx.body().catch(() => ({}) as any);
    const username = String(body.username || "").trim();
    let userId: string | null = null;
    if (username) {
      const user = q<any>("SELECT id FROM users WHERE lower(username) = lower(?) AND active = 1").get(username);
      if (user) userId = user.id;
      // Do not reveal whether an account exists. A discoverable passkey still
      // works when the username is mistyped or intentionally probed.
    }
    const challenge = storeChallenge(userId, "login", ctx.origin);
    return ctx.json({
      challenge_id: challenge.id,
      options: credentialOptionsFor(userId, challenge.challenge, rpIdFor(ctx.req)),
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
    const user = q<any>("SELECT * FROM users WHERE id = ?").get(result.user.id);
    return ctx.json({ ok: true, ...sessionPayload(user) }, 200, setSession(ctx, result.token));
  },
  { auth: false }
);

DEL("/api/auth/passkeys/:id", async (ctx) => {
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
