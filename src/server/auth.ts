import { createHash, randomBytes } from "node:crypto";
import { config } from "./config";
import {
  audit,
  can,
  effectivePermissions,
  getSetting,
  now,
  permissionPresetIdsForUser,
  q,
  uid,
} from "./db";
import { b64urlDecode, b64urlEncode, verifyAssertion, verifyRegistration } from "./webauthn";
import { hashRecoveryCode, verifyTotp } from "./totp";
import { decryptTotpSecret } from "./secrets";
import { log } from "./logger";
import { ensureTwoFactorRequirement, formatDeadline } from "./two-factor-policy";
import { requestOrigin } from "./http";
import { PASSWORD_MIN_LENGTH } from "./defaults";

export const SESSION_COOKIE = config.sessionCookie;

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: "argon2id", memoryCost: 19456, timeCost: 2 });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await Bun.password.verify(password, hash);
  } catch {
    return false;
  }
}

export function validatePassword(password: string, minLength?: number): string | null {
  const security = getSetting("security");
  const configured = typeof minLength === "number" && Number.isFinite(minLength)
    ? minLength
    : (Number(security.password_min_length) || PASSWORD_MIN_LENGTH);
  const min = Math.max(PASSWORD_MIN_LENGTH, configured);
  if (!password || password.length < min) return `Das Passwort muss mindestens ${min} Zeichen lang sein.`;
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password))
    return "Das Passwort muss Buchstaben und mindestens eine Ziffer enthalten.";
  if (/^(password|123456|qwertz|schule)/i.test(password)) return "Das Passwort ist zu leicht zu erraten.";
  return null;
}

/* ---------------------------------------------------------------- sessions */

export type SessionInfo = { user: any; session: any } | { reason: "expired" | "invalid" | "inactive" } | null;

export function createSession(userId: string, kind: "web" | "kiosk" | "wall", ip: string, userAgent: string) {
  const token = b64urlEncode(randomBytes(32));
  const id = uid();
  const ts = now();
  q(
    "INSERT INTO sessions (id, user_id, token_hash, created_at, last_seen, ip, user_agent, kind, revoked) VALUES (?,?,?,?,?,?,?,?,0)"
  ).run(id, userId, sha256(token), ts, ts, ip, userAgent.slice(0, 300), kind);
  return { id, token };
}

export function revokeSession(id: string) {
  q("UPDATE sessions SET revoked = 1 WHERE id = ?").run(id);
}

export function resolveSession(req: Request): SessionInfo {
  const cookie = req.headers.get("cookie") || "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  if (!match) return null;
  let token: string;
  try {
    token = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const row = q<any>(
    `SELECT s.id AS session_id, s.last_seen, s.created_at AS session_created, s.kind, s.user_id, s.ip, s.user_agent,
            u.id, u.username, u.display_name, u.email, u.role, u.active, u.permissions, u.denied_permissions, u.permission_preset_id,
            u.auto_logout_exempt, u.idle_minutes, u.must_change_password, u.subject, u.class_code, u.card_code, u.avatar_color, u.avatar_file,
            u.last_login_at, u.totp_enabled
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked = 0`
  ).get(sha256(token));
  if (!row) return { reason: "invalid" };
  if (!row.active) {
    revokeSession(row.session_id);
    return { reason: "inactive" };
  }

  const security = getSetting("security");
  const ts = now();
  const idleMinutes = Number(row.idle_minutes) || Number(security.session_idle_minutes) || 20;
  const exempt = row.auto_logout_exempt || (row.role === "admin" && security.admin_idle_exempt);
  const idleMs = idleMinutes * 60000;
  const maxMs = (Number(security.session_max_hours) || 12) * 3600000;

  if (!exempt && (ts - row.last_seen > idleMs || ts - row.session_created > maxMs)) {
    revokeSession(row.session_id);
    return { reason: "expired" };
  }

  if (ts - row.last_seen > 10000) {
    q("UPDATE sessions SET last_seen = ? WHERE id = ?").run(ts, row.session_id);
  }

  const presetIds = permissionPresetIdsForUser(row.id);
  if (!presetIds.length && row.permission_preset_id) presetIds.push(String(row.permission_preset_id));
  const user = {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    email: row.email,
    role: row.role,
    active: row.active,
    permissions: row.permissions,
    denied_permissions: row.denied_permissions,
    permission_preset_id: presetIds[0] || null,
    permission_preset_ids: presetIds,
    auto_logout_exempt: row.auto_logout_exempt,
    idle_minutes: row.idle_minutes,
    must_change_password: row.must_change_password,
    two_factor_enabled: Boolean(row.totp_enabled),
    subject: row.subject,
    class_code: row.class_code,
    card_code: row.card_code,
    avatar_color: row.avatar_color,
    avatar_file: row.avatar_file || null,
    last_login_at: row.last_login_at,
    session_id: row.session_id,
    session_kind: row.kind,
    idle_minutes_effective: exempt ? null : idleMinutes,
    session_started: row.session_created,
    two_factor_required_until: null as number | null,
  };
  user.two_factor_required_until = ensureTwoFactorRequirement(user);
  return {
    user,
    session: { id: row.session_id, kind: row.kind, ip: row.ip, user_agent: row.user_agent, created_at: row.session_created, last_seen: row.last_seen },
  };
}

export function publicUser(user: any) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    email: user.email,
    role: user.role,
    active: user.active,
    subject: user.subject,
    class_code: user.class_code,
    card_code: user.card_code,
    avatar_color: user.avatar_color,
    avatar_file: user.avatar_file || null,
    avatar_url: user.avatar_file ? `/files/${user.avatar_file}` : null,
    must_change_password: user.must_change_password,
    auto_logout_exempt: user.auto_logout_exempt,
    idle_minutes: user.idle_minutes,
    two_factor_enabled: Boolean(user.two_factor_enabled ?? user.totp_enabled),
    permissions: effectivePermissions(user),
    idle_minutes_effective: user.idle_minutes_effective,
    two_factor_required_until: user.two_factor_required_until ?? null,
    last_login_at: user.last_login_at,
    session_id: user.session_id,
  };
}

export function sessionIdleMinutesFor(user: any): number | null {
  const security = getSetting("security");
  if (!user) return Number(security.session_idle_minutes) || 20;
  if (user.auto_logout_exempt || (user.role === "admin" && security.admin_idle_exempt)) return null;
  return Number(user.idle_minutes) || Number(security.session_idle_minutes) || 20;
}

/* ------------------------------------------------------------------ logins */

export type LoginResult =
  | { ok: true; user: any; token: string; sessionId: string }
  | { ok: true; requires2fa: true; user: any; challengeToken: string; challengeExpiresAt: number }
  | { ok: false; error: string; locked?: boolean };

function logLogin(username: string, userId: string | null, ok: boolean, method: string, ip: string, reason?: string) {
  q("INSERT INTO logins (ts, user_id, username, ok, method, ip, reason) VALUES (?,?,?,?,?,?,?)").run(
    now(),
    userId,
    username,
    ok ? 1 : 0,
    method,
    ip,
    reason || null
  );
}

export async function authenticate(username: string, password: string, ip: string, userAgent: string): Promise<LoginResult> {
  const security = getSetting("security");
  const uname = String(username || "").trim();
  if (!uname || !password) return { ok: false, error: "Bitte Benutzername und Passwort eingeben." };
  const user = q<any>("SELECT * FROM users WHERE lower(username) = lower(?)").get(uname);

  if (!user) {
    // Equalize timing for unknown users.
    await Bun.password.hash("timing-equalizer", { algorithm: "argon2id", memoryCost: 19456, timeCost: 2 });
    logLogin(uname, null, false, "password", ip, "unknown user");
    return { ok: false, error: "Benutzername oder Passwort ist nicht korrekt." };
  }
  const ts = now();
  if (!user.active) {
    const inactivePasswordOk = await verifyPassword(password, user.password_hash);
    logLogin(uname, user.id, false, "password", ip, "inactive");
    return {
      ok: false,
      error: inactivePasswordOk
        ? "Dieses Konto ist deaktiviert. Bitte wenden Sie sich an eine Administration."
        : "Benutzername oder Passwort ist nicht korrekt.",
    };
  }
  if (user.locked_until && user.locked_until > ts) {
    const mins = Math.ceil((user.locked_until - ts) / 60000);
    logLogin(uname, user.id, false, "password", ip, "locked");
    return { ok: false, error: `Das Konto ist gesperrt. Bitte in ${mins} Minuten erneut versuchen.`, locked: true };
  }

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    const max = Math.max(1, Number(security.max_failed_logins) || 6);
    const lockMinutes = Math.max(1, Number(security.lockout_minutes) || 10);
    const lockUntil = ts + lockMinutes * 60000;
    // Increment atomically and set the lock in the same UPDATE so parallel
    // requests cannot overwrite each other's counter with a stale value.
    const failed = q<any>(
      `UPDATE users
       SET failed_attempts = CASE WHEN COALESCE(failed_attempts, 0) + 1 >= ? THEN 0 ELSE COALESCE(failed_attempts, 0) + 1 END,
           locked_until = CASE WHEN COALESCE(failed_attempts, 0) + 1 >= ? THEN ? ELSE locked_until END
       WHERE id = ? AND (locked_until IS NULL OR locked_until <= ?)
       RETURNING failed_attempts, locked_until`
    ).get(max, max, lockUntil, user.id, ts);
    if (!failed) {
      logLogin(uname, user.id, false, "password", ip, "locked");
      return {
        ok: false,
        error: `Das Konto ist gesperrt. Bitte in ${lockMinutes} Minuten erneut versuchen.`,
        locked: true,
      };
    }
    const lockedNow = Number(failed.locked_until) === lockUntil;
    const attempts = lockedNow ? max : Number(failed.failed_attempts) || 1;
    logLogin(uname, user.id, false, "password", ip, "wrong password");
    audit(user.id, "auth.login_failed", "user", user.id, { attempts }, ip);
    if (lockedNow) {
      return {
        ok: false,
        error: `Zu viele Fehlversuche. Das Konto ist für ${lockMinutes} Minuten gesperrt.`,
        locked: true,
      };
    }
    return { ok: false, error: "Benutzername oder Passwort ist nicht korrekt." };
  }

  q("UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?").run(user.id);

  // Configurable policy: admin/staff (or any selected role) must enroll in 2FA.
  // Existing accounts get a grace deadline instead of an immediate lockout.
  const requiredUntil = ensureTwoFactorRequirement(user, ts);
  if (requiredUntil !== null && requiredUntil <= ts) {
    logLogin(uname, user.id, false, "2fa", ip, "enrollment deadline passed");
    audit(user.id, "auth.2fa_enrollment_blocked", "user", user.id, { deadline: requiredUntil }, ip);
    return {
      ok: false,
      error: `Für Ihre Rolle ist die Zwei-Faktor-Authentifizierung verpflichtend. Die Frist zur Einrichtung ist am ${formatDeadline(requiredUntil)} abgelaufen. Bitte wenden Sie sich an eine Administratorin oder einen Administrator.`,
      locked: true,
    };
  }

  if (user.totp_enabled) {
    // The second-factor lockout is counted across challenges; a correct
    // password must not hand out a new challenge while it is active.
    const lockedUntil = Number(user.totp_locked_until || 0);
    if (lockedUntil > ts) {
      const mins = Math.ceil((lockedUntil - ts) / 60000);
      logLogin(uname, user.id, false, "password", ip, "2fa locked");
      audit(user.id, "auth.2fa_login_blocked", "user", user.id, { locked_until: lockedUntil }, ip);
      return {
        ok: false,
        error: `Die Zwei-Faktor-Anmeldung ist gesperrt. Versuchen Sie es in ${mins} Minuten erneut.`,
        locked: true,
      };
    }
    const challenge = createTwoFactorChallenge(user.id);
    audit(user.id, "auth.2fa_challenge", "user", user.id, {}, ip);
    return {
      ok: true,
      requires2fa: true,
      user,
      challengeToken: challenge.token,
      challengeExpiresAt: challenge.expiresAt,
    };
  }
  q("UPDATE users SET last_login_at = ? WHERE id = ?").run(ts, user.id);
  const session = createSession(user.id, "web", ip, userAgent);
  logLogin(uname, user.id, true, "password", ip);
  audit(user.id, "auth.login", "user", user.id, { method: "password" }, ip);
  return { ok: true, user, token: session.token, sessionId: session.id };
}

/* --------------------------------------------------------------- two factor */

export function createTwoFactorChallenge(userId: string) {
  const token = b64urlEncode(randomBytes(32));
  const ts = now();
  const expiresAt = ts + 5 * 60000;
  q("DELETE FROM two_factor_challenges WHERE expires_at < ? OR used = 1").run(ts);
  q(
    "INSERT INTO two_factor_challenges (id, user_id, token_hash, created_at, expires_at, attempts, used) VALUES (?,?,?,?,?,0,0)"
  ).run(uid(), userId, sha256(token), ts, expiresAt);
  return { token, expiresAt };
}

export function verifyTwoFactorChallenge(token: string, code: string, ip: string, userAgent: string): LoginResult {
  const row = q<any>(
    `SELECT c.*, u.id AS uid, u.username, u.display_name, u.role, u.active, u.totp_secret, u.totp_enabled, u.totp_last_step,
            u.totp_failed_attempts, u.totp_locked_until
     FROM two_factor_challenges c JOIN users u ON u.id = c.user_id WHERE c.token_hash = ? AND c.used = 0`
  ).get(sha256(String(token || "")));
  if (!row) return { ok: false, error: "Die Zwei-Faktor-Anmeldung ist abgelaufen. Bitte erneut anmelden." };
  if (row.expires_at < now()) {
    q("DELETE FROM two_factor_challenges WHERE id = ?").run(row.id);
    return { ok: false, error: "Die Zwei-Faktor-Anmeldung ist abgelaufen. Bitte erneut anmelden." };
  }
  if (!row.active || !row.totp_enabled) {
    q("DELETE FROM two_factor_challenges WHERE id = ?").run(row.id);
    return { ok: false, error: "Dieses Konto kann sich derzeit nicht anmelden." };
  }
  if (row.totp_locked_until && row.totp_locked_until > now()) {
    q("DELETE FROM two_factor_challenges WHERE user_id = ?").run(row.uid);
    const mins = Math.ceil((row.totp_locked_until - now()) / 60000);
    return {
      ok: false,
      error: `Die Zwei-Faktor-Anmeldung ist gesperrt. Versuchen Sie es in ${mins} Minuten erneut.`,
      locked: true,
    };
  }

  const clean = String(code || "").trim();
  let method = "password+totp";
  let valid = false;
  if (/^\d{6}$/.test(clean.replace(/\s/g, "")) && row.totp_secret) {
    try {
      const verification = verifyTotp(decryptTotpSecret(row.uid, row.totp_secret), clean, row.totp_last_step);
      if (verification.valid && verification.step) {
        valid = true;
        q("UPDATE users SET totp_last_step = ? WHERE id = ?").run(verification.step, row.uid);
      }
    } catch (error: any) {
      // A missing/rotated key must not block recovery-code login, but the
      // operator has to be able to see that the seed is unreadable.
      log("warn", "TOTP seed could not be decrypted; recovery codes remain available", {
        user_id: row.uid,
        error: String(error?.message || error),
      });
    }
  }
  if (!valid && /^[A-Za-z0-9-]{8,20}$/.test(clean)) {
    const recovery = q<any>(
      "SELECT id FROM user_recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL"
    ).get(row.uid, hashRecoveryCode(clean));
    if (recovery) {
      q("DELETE FROM user_recovery_codes WHERE id = ?").run(recovery.id);
      valid = true;
      method = "password+recovery";
    }
  }

  if (!valid) {
    // Failures are counted per account, not per challenge, so opening a new
    // challenge does not reset the budget.
    const security = getSetting("security");
    const max = Math.max(1, Number(security.max_failed_logins) || 6);
    const lockMinutes = Math.max(1, Number(security.lockout_minutes) || 10);
    const attempts = (row.totp_failed_attempts || 0) + 1;
    if (attempts >= max) {
      const lockedUntil = now() + lockMinutes * 60000;
      q("UPDATE users SET totp_failed_attempts = 0, totp_locked_until = ? WHERE id = ?").run(
        lockedUntil,
        row.uid
      );
      q("DELETE FROM two_factor_challenges WHERE user_id = ?").run(row.uid);
      logLogin(row.username, row.uid, false, "2fa", ip, "locked");
      audit(row.uid, "auth.2fa_locked", "user", row.uid, { attempts, locked_until: lockedUntil }, ip);
      return {
        ok: false,
        error: `Zu viele ungültige Sicherheitscodes. Die Zwei-Faktor-Anmeldung ist für ${lockMinutes} Minuten gesperrt.`,
        locked: true,
      };
    }
    q("UPDATE users SET totp_failed_attempts = ? WHERE id = ?").run(attempts, row.uid);
    logLogin(row.username, row.uid, false, "2fa", ip, "invalid code");
    audit(row.uid, "auth.2fa_failed", "user", row.uid, { attempts, max }, ip);
    return { ok: false, error: `Ungültiger Sicherheitscode. Noch ${max - attempts} Versuche.` };
  }

  q("DELETE FROM two_factor_challenges WHERE id = ?").run(row.id);
  q("UPDATE users SET last_login_at = ?, totp_failed_attempts = 0, totp_locked_until = NULL WHERE id = ?").run(
    now(),
    row.uid
  );
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(row.uid);
  const session = createSession(row.uid, "web", ip, userAgent);
  logLogin(row.username, row.uid, true, method, ip);
  audit(row.uid, "auth.login", "user", row.uid, { method }, ip);
  return { ok: true, user, token: session.token, sessionId: session.id };
}

export function recoveryCodesRemaining(userId: string): number {
  return q<any>("SELECT count(*) AS c FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL").get(userId)?.c || 0;
}

export function currentOrigin(req: Request): string {
  // X-Forwarded-* is only honoured with TEC_TRUST_PROXY; otherwise the
  // request URL is authoritative and a client cannot spoof the WebAuthn origin.
  try {
    return requestOrigin(req, new URL(req.url));
  } catch {
    return `http://127.0.0.1:${config.port}`;
  }
}

export function rpIdFor(req: Request): string {
  try {
    return new URL(currentOrigin(req)).hostname;
  } catch {
    return "127.0.0.1";
  }
}

/* --------------------------------------------------------------- passkeys */

export function storeChallenge(userId: string | null, kind: "register" | "login", origin: string) {
  const challenge = b64urlEncode(randomBytes(32));
  const id = uid();
  const ts = now();
  q("DELETE FROM webauthn_challenges WHERE expires_at < ?").run(ts);
  q("INSERT INTO webauthn_challenges (id, user_id, kind, challenge, created_at, expires_at) VALUES (?,?,?,?,?,?)").run(
    id,
    userId,
    kind,
    challenge,
    ts,
    ts + 5 * 60000
  );
  return { id, challenge, origin };
}

export function consumeChallenge(id: string, kind: "register" | "login", challenge: string) {
  const row = q<any>("SELECT * FROM webauthn_challenges WHERE id = ? AND kind = ? AND challenge = ?").get(id, kind, challenge);
  if (!row) return null;
  q("DELETE FROM webauthn_challenges WHERE id = ?").run(id);
  if (row.expires_at < now()) return null;
  return row;
}

export function credentialOptionsFor(userId: string | null, challenge: string, rpId: string) {
  const creds = userId
    ? q<any>(
        `SELECT w.credential_id, w.transports FROM webauthn_credentials w
         JOIN users u ON u.id = w.user_id
         WHERE w.user_id = ? AND u.active = 1 AND u.role IN ('admin','staff')`,
      ).all(userId)
    : [];
  return {
    publicKey: {
      challenge,
      rpId,
      timeout: 60000,
      userVerification: "preferred",
      allowCredentials: creds.map((c) => ({
        id: c.credential_id,
        type: "public-key",
        transports: c.transports ? JSON.parse(c.transports) : undefined,
      })),
    },
  };
}

export function registrationOptionsFor(user: any, challenge: string, rpId: string) {
  const existing = q<any>("SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = ?").all(user.id);
  return {
    publicKey: {
      challenge,
      rp: { id: rpId, name: getSetting("security").webauthn_rp_name || config.appName },
      user: {
        id: b64urlEncode(Buffer.from(user.id)),
        name: user.username,
        displayName: user.display_name,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      timeout: 60000,
      attestation: "none",
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        userVerification: "preferred",
        residentKey: "preferred",
      },
      excludeCredentials: existing.map((c) => ({ id: c.credential_id, type: "public-key" })),
    },
  };
}

export function registerCredential(user: any, rawResponse: any, challengeId: string, req: Request, label: string) {
  if (!canUsePasskey(user)) throw new Error("Fingerabdruck-Anmeldung ist nur für Ausleihteam und Administration verfügbar.");
  const clientData = JSON.parse(Buffer.from(b64urlDecode(rawResponse.response.clientDataJSON)).toString("utf8"));
  const challenge = consumeChallenge(challengeId, "register", clientData.challenge);
  if (!challenge) throw new Error("Die Registrierung ist abgelaufen. Bitte erneut versuchen.");
  const rpId = rpIdFor(req);
  const result = verifyRegistration({
    response: rawResponse,
    expectedChallenge: clientData.challenge,
    expectedOrigin: currentOrigin(req),
    rpId,
  });
  const id = uid();
  q(
    "INSERT INTO webauthn_credentials (id, user_id, credential_id, public_key, counter, label, transports, created_at) VALUES (?,?,?,?,?,?,?,?)"
  ).run(
    id,
    user.id,
    result.credentialId,
    JSON.stringify(result.publicKey),
    result.counter,
    label || "Fingerprint",
    JSON.stringify(result.transports),
    now()
  );
  audit(user.id, "auth.passkey_added", "user", user.id, { label }, "");
  return id;
}

export function authenticateWithPasskey(rawResponse: any, challengeId: string, req: Request, ip: string, userAgent: string): LoginResult {
  const clientData = JSON.parse(Buffer.from(b64urlDecode(rawResponse.response.clientDataJSON)).toString("utf8"));
  const challenge = consumeChallenge(challengeId, "login", clientData.challenge);
  if (!challenge) return { ok: false, error: "Die Anmeldung ist abgelaufen. Bitte erneut versuchen." };

  const credId = rawResponse.id || rawResponse.rawId;
  const cred = q<any>("SELECT * FROM webauthn_credentials WHERE credential_id = ?").get(credId);
  if (!cred) return { ok: false, error: "Dieser Fingerabdruck ist auf diesem Gerät nicht registriert." };
  const user = q<any>("SELECT * FROM users WHERE id = ?").get(cred.user_id);
  if (!user || !user.active) return { ok: false, error: "Dieses Konto ist deaktiviert." };
  if (!canUsePasskey(user)) {
    logLogin(user.username, user.id, false, "passkey", ip, "role not allowed");
    return { ok: false, error: "Fingerabdruck-Anmeldung ist nur für Ausleihteam und Administration verfügbar." };
  }

  try {
    const stored = JSON.parse(cred.public_key);
    const { counter } = verifyAssertion({
      response: rawResponse,
      expectedChallenge: clientData.challenge,
      expectedOrigin: currentOrigin(req),
      stored,
      counter: cred.counter || 0,
    });
    q("UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?").run(counter, now(), cred.id);
    q("UPDATE users SET last_login_at = ? WHERE id = ?").run(now(), user.id);
    const session = createSession(user.id, "web", ip, userAgent);
    logLogin(user.username, user.id, true, "passkey", ip);
    audit(user.id, "auth.login", "user", user.id, { method: "passkey" }, ip);
    return { ok: true, user, token: session.token, sessionId: session.id };
  } catch (err: any) {
    logLogin(user.username, user.id, false, "passkey", ip, err.message);
    return { ok: false, error: `Fingerabdruck-Prüfung fehlgeschlagen: ${err.message}` };
  }
}

export function passkeysForUser(userId: string) {
  return q<any>("SELECT id, label, created_at, last_used_at FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at DESC").all(userId);
}

export function canUsePasskey(user: any) {
  return user?.role === "admin" || user?.role === "staff";
}

export function canLoginWithoutPassword(user: any) {
  return canUsePasskey(user) && can(user, "kiosk.use") && q("SELECT count(*) AS c FROM webauthn_credentials WHERE user_id = ?").get(user.id)?.c > 0;
}
