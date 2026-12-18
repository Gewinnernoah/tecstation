import { audit, can, now, q, requirePerm, uid } from "../db";
import { verifyPassword } from "../auth";
import { bad, DEL, GET, PATCH, POST, rateLimit } from "../http";
import { checkSecondFactor } from "../second-factor";
import { grantVaultUnlock, hasVaultUnlock } from "../vault-unlock";
import { changed } from "../realtime";
import {
  decryptVaultSecret,
  encryptVaultSecret,
  needsVaultAad,
} from "../secrets";
import { log } from "../logger";
import { sanitizeVaultUrl, validateVaultUrl } from "../vault-url";
import { VAULT_CATEGORIES, vaultAccessFor } from "../vault-access";
import { assertFreshUpdate } from "../concurrency";

const CATEGORIES = new Set<string>(VAULT_CATEGORIES);

function accessFor(user: any, row: any) {
  return vaultAccessFor(user, row, (permission) => can(user, permission));
}

function text(value: any, max: number): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (raw.length > max) throw bad(`Der Wert darf höchstens ${max} Zeichen lang sein.`, 400, "TOO_LONG");
  return raw;
}

function category(value: any): string {
  const key = String(value || "external").trim();
  if (!CATEGORIES.has(key)) throw bad("Unbekannte Kategorie.", 400, "INVALID_CATEGORY");
  return key;
}

function webUrl(value: any): string | null {
  const raw = text(value, 500);
  if (!raw) return null;
  const result = validateVaultUrl(raw);
  if (result.error === "URL_CREDENTIALS") {
    throw bad(
      "Die URL darf keine Zugangsdaten enthalten. Benutzername und Passwort gehören in die dafür vorgesehenen Felder.",
      400,
      "URL_CREDENTIALS"
    );
  }
  if (result.error || !result.url) {
    throw bad("Die URL muss eine gültige Adresse mit http:// oder https:// sein.", 400, "INVALID_URL");
  }
  return result.url;
}

function publicNotes(row: any): string {
  if (!row.notes_enc) return row.notes || "";
  try {
    const plain = decryptVaultSecret(row.id, "notes_enc", row.notes_enc);
    // Legacy v1/v2 values are upgraded the first time an entry is read.
    if (needsVaultAad(row.notes_enc)) {
      try {
        q("UPDATE vault_entries SET notes_enc = ? WHERE id = ?").run(
          encryptVaultSecret(row.id, "notes_enc", plain),
          row.id
        );
      } catch (error: any) {
        log("error", "vault note AAD migration failed", { id: row.id, error: String(error?.message || error) });
      }
    }
    return plain;
  } catch (error: any) {
    log("error", "vault note decrypt failed", { id: row.id, error: String(error?.message || error) });
    return "";
  }
}

function encryptNotes(entryId: string, value: any): string | null {
  const plain = text(value, 4000);
  return plain ? encryptVaultSecret(entryId, "notes_enc", plain) : null;
}

function publicEntry(row: any, access: "view" | "manage", userId: string, unlocked: boolean) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    username: row.username || "",
    url: sanitizeVaultUrl(row.url) || "",
    // Notes are only decrypted inside an unlock window; otherwise the client
    // receives an empty string and cannot search them by accident.
    notes: unlocked ? publicNotes(row) : "",
    notes_locked: !unlocked && Boolean(row.notes_enc || row.notes),
    has_password: Boolean(row.has_password ?? row.secret_enc),
    access,
    can_manage: access === "manage",
    owned: row.created_by === userId,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_revealed_at: row.last_revealed_at || null,
    last_revealed_by: row.last_revealed_by || null,
    reveal_count: Number(row.reveal_count || 0),
  };
}

GET(
  "/api/vault",
  async (ctx) => {
    requirePerm(ctx.user, "passwords.view");
    const term = String(ctx.query.get("q") || "").trim().slice(0, 100).toLowerCase();
    const unlocked = hasVaultUnlock(ctx.user.session_id);
    const rows = q<any>(
      `SELECT id, name, category, username, url, notes, notes_enc, created_by, created_at, updated_at,
              last_revealed_at, last_revealed_by, reveal_count,
              CASE WHEN secret_enc IS NULL OR secret_enc = '' THEN 0 ELSE 1 END AS has_password
       FROM vault_entries ORDER BY lower(name), name`
    ).all();
    const accessible = rows.flatMap((row) => {
      const access = accessFor(ctx.user, row);
      return access ? [publicEntry(row, access, ctx.user.id, unlocked)] : [];
    });
    // `notes` is empty while locked, so note search only works after unlocking.
    const entries = accessible.filter((entry) => !term || [entry.name, entry.username, entry.url, entry.notes, entry.category]
      .some((value) => String(value || "").toLowerCase().includes(term)));
    const countMap = new Map<string, number>();
    for (const entry of accessible) countMap.set(entry.category, (countMap.get(entry.category) || 0) + 1);
    const counts = [...countMap.entries()].map(([entryCategory, c]) => ({ category: entryCategory, c }));
    return ctx.json({
      entries,
      counts,
      total: entries.length,
      notes_unlocked: unlocked,
    });
  },
  { permission: "passwords.view" }
);

GET(
  "/api/vault/:id",
  async (ctx) => {
    requirePerm(ctx.user, "passwords.view");
    const row = q<any>("SELECT * FROM vault_entries WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Eintrag nicht gefunden.", 404, "NOT_FOUND");
    const access = accessFor(ctx.user, row);
    if (!access) throw bad("Eintrag nicht gefunden.", 404, "NOT_FOUND");
    const unlocked = hasVaultUnlock(ctx.user.session_id);
    return ctx.json({
      entry: publicEntry(row, access, ctx.user.id, unlocked),
      notes_unlocked: unlocked,
    });
  },
  { permission: "passwords.view" }
);

POST(
  "/api/vault",
  async (ctx) => {
    requirePerm(ctx.user, "passwords.manage");
    const body = await ctx.body();
    const name = text(body.name, 120);
    if (!name) throw bad("Ein Name ist erforderlich.", 400, "NAME_REQUIRED");
    const plain = String(body.password ?? "");
    if (plain.length > 4096) throw bad("Das Passwort ist zu lang.", 400, "PASSWORD_TOO_LONG");

    const id = uid();
    const ts = now();
    q(
      `INSERT INTO vault_entries
        (id, name, category, username, secret_enc, url, notes_enc, created_by, updated_by, created_at, updated_at, reveal_count)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,0)`
    ).run(
      id,
      name,
      category(body.category),
      text(body.username, 200),
      plain ? encryptVaultSecret(id, "secret_enc", plain) : null,
      webUrl(body.url),
      encryptNotes(id, body.notes),
      ctx.user.id,
      ctx.user.id,
      ts,
      ts
    );
    audit(ctx.user.id, "vault.created", "vault", id, { name, has_password: Boolean(plain) }, ctx.ip);
    changed("vault");
    return ctx.json({ ok: true, id }, 201);
  },
  { permission: "passwords.manage" }
);

PATCH(
  "/api/vault/:id",
  async (ctx) => {
    const row = q<any>("SELECT * FROM vault_entries WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Eintrag nicht gefunden.", 404, "NOT_FOUND");
    if (accessFor(ctx.user, row) !== "manage") {
      throw bad("Für diesen Eintrag fehlt die Bearbeitungsberechtigung.", 403, "FORBIDDEN");
    }
    const body = await ctx.body();
    assertFreshUpdate(body, row.updated_at, "Der Passwort-Eintrag");

    const name = body.name === undefined ? row.name : text(body.name, 120);
    if (!name) throw bad("Ein Name ist erforderlich.", 400, "NAME_REQUIRED");
    const nextCategory = body.category === undefined ? row.category : category(body.category);
    if (nextCategory !== row.category && accessFor(ctx.user, { ...row, category: nextCategory }) !== "manage") {
      throw bad("Für die Zielkategorie fehlt die Bearbeitungsberechtigung.", 403, "FORBIDDEN");
    }

    let secret = row.secret_enc;
    if (body.password !== undefined) {
      const plain = String(body.password ?? "");
      if (plain.length > 4096) throw bad("Das Passwort ist zu lang.", 400, "PASSWORD_TOO_LONG");
      secret = plain ? encryptVaultSecret(row.id, "secret_enc", plain) : null;
    } else if (secret && needsVaultAad(secret)) {
      secret = encryptVaultSecret(
        row.id,
        "secret_enc",
        decryptVaultSecret(row.id, "secret_enc", secret)
      );
    }

    let notesEnc = row.notes_enc || null;
    if (body.notes !== undefined) {
      notesEnc = encryptNotes(row.id, body.notes);
    } else if (!notesEnc && row.notes) {
      notesEnc = encryptVaultSecret(row.id, "notes_enc", row.notes);
    } else if (notesEnc && needsVaultAad(notesEnc)) {
      notesEnc = encryptVaultSecret(
        row.id,
        "notes_enc",
        decryptVaultSecret(row.id, "notes_enc", notesEnc)
      );
    }

    q(
      `UPDATE vault_entries
       SET name = ?, category = ?, username = ?, secret_enc = ?, url = ?, notes = NULL, notes_enc = ?, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      name,
      nextCategory,
      body.username === undefined ? row.username : text(body.username, 200),
      secret,
      body.url === undefined ? sanitizeVaultUrl(row.url) : webUrl(body.url),
      notesEnc,
      ctx.user.id,
      now(),
      row.id
    );
    audit(ctx.user.id, "vault.updated", "vault", row.id, { name }, ctx.ip);
    changed("vault");
    return ctx.json({ ok: true });
  },
  { permission: "passwords.view" }
);

POST(
  "/api/vault/:id/reveal",
  async (ctx) => {
    requirePerm(ctx.user, "passwords.view");
    if (!rateLimit(`vault-reveal:${ctx.user.id}`, 30, 60_000)) {
      throw bad("Zu viele Passwortabfragen. Bitte kurz warten.", 429, "RATE_LIMITED");
    }
    if (!rateLimit(`vault-reauth:${ctx.user.id}`, 10, 60_000)) {
      throw bad("Zu viele Bestätigungsversuche. Bitte kurz warten.", 429, "RATE_LIMITED");
    }
    const body = await ctx.body().catch(() => ({}) as any);
    const reauthPassword = String(body.password ?? "");
    if (!reauthPassword) throw bad("Bitte bestätigen Sie Ihr Passwort.", 400, "REAUTH_REQUIRED");
    const viewer = q<any>("SELECT id, password_hash, totp_enabled, totp_secret, totp_last_step FROM users WHERE id = ?").get(ctx.user.id);
    if (!viewer || !(await verifyPassword(reauthPassword, viewer.password_hash))) {
      audit(ctx.user.id, "vault.reauth_failed", "vault", ctx.params.id, {}, ctx.ip);
      throw bad("Das Passwort ist nicht korrekt.", 400, "REAUTH_FAILED");
    }

    // With active 2FA a reveal needs a fresh TOTP or recovery code, unless the
    // session already unlocked the vault with password and second factor.
    const unlocked = hasVaultUnlock(ctx.user.session_id);
    let secondFactorUsed = false;
    if (viewer.totp_enabled) {
      const code = String(body.code ?? "").trim();
      if (!code && !unlocked) {
        throw bad(
          "Zusätzlich ist ein Code aus Ihrer Authenticator-App oder ein Recovery-Code erforderlich.",
          400,
          "SECOND_FACTOR_REQUIRED"
        );
      }
      if (code) {
        if (!checkSecondFactor(viewer, code)) {
          audit(ctx.user.id, "vault.second_factor_failed", "vault", ctx.params.id, {}, ctx.ip);
          throw bad("Der Sicherheitscode ist ungültig.", 400, "INVALID_SECOND_FACTOR");
        }
        secondFactorUsed = true;
      }
    }

    const row = q<any>("SELECT * FROM vault_entries WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Eintrag nicht gefunden.", 404, "NOT_FOUND");
    if (!accessFor(ctx.user, row)) throw bad("Eintrag nicht gefunden.", 404, "NOT_FOUND");
    if (!row.secret_enc) throw bad("Für diesen Eintrag ist kein Passwort gespeichert.", 404, "NO_PASSWORD");

    let password: string;
    try {
      password = decryptVaultSecret(row.id, "secret_enc", row.secret_enc);
      if (needsVaultAad(row.secret_enc)) {
        try {
          q("UPDATE vault_entries SET secret_enc = ? WHERE id = ?").run(
            encryptVaultSecret(row.id, "secret_enc", password),
            row.id
          );
        } catch (error: any) {
          log("error", "vault secret AAD migration failed", { id: row.id, error: String(error?.message || error) });
        }
      }
    } catch (error: any) {
      log("error", "vault decrypt failed", { id: row.id, error: String(error?.message || error) });
      throw bad("Das Passwort konnte nicht entschlüsselt werden. Prüfen Sie die Schlüsseldatei.", 500, "DECRYPT_FAILED");
    }

    // A reveal that actually used a second factor is a full step-up, so notes
    // become readable for the same window. A password-only reveal inside an open
    // window must not extend it indefinitely.
    if (!viewer.totp_enabled || secondFactorUsed) grantVaultUnlock(ctx.user.session_id);

    q(
      "UPDATE vault_entries SET last_revealed_at = ?, last_revealed_by = ?, reveal_count = COALESCE(reveal_count, 0) + 1 WHERE id = ?"
    ).run(now(), ctx.user.id, row.id);
    audit(ctx.user.id, "vault.revealed", "vault", row.id, {
      name: row.name,
      second_factor: viewer.totp_enabled ? (secondFactorUsed ? "code" : "unlock") : "none",
    }, ctx.ip);
    changed("vault");
    return ctx.json({ password }, 200, { "cache-control": "no-store", pragma: "no-cache" });
  },
  { permission: "passwords.view" }
);

POST(
  "/api/vault/unlock",
  async (ctx) => {
    requirePerm(ctx.user, "passwords.view");
    if (!rateLimit(`vault-reauth:${ctx.user.id}`, 10, 60_000)) {
      throw bad("Zu viele Bestätigungsversuche. Bitte kurz warten.", 429, "RATE_LIMITED");
    }
    const body = await ctx.body().catch(() => ({}) as any);
    const password = String(body.password ?? "");
    if (!password) throw bad("Bitte bestätigen Sie Ihr Passwort.", 400, "REAUTH_REQUIRED");
    const viewer = q<any>("SELECT id, password_hash, totp_enabled, totp_secret, totp_last_step FROM users WHERE id = ?").get(ctx.user.id);
    if (!viewer || !(await verifyPassword(password, viewer.password_hash))) {
      audit(ctx.user.id, "vault.reauth_failed", "vault", null, {}, ctx.ip);
      throw bad("Das Passwort ist nicht korrekt.", 400, "REAUTH_FAILED");
    }
    if (viewer.totp_enabled) {
      const code = String(body.code ?? "").trim();
      if (!code) {
        throw bad(
          "Bitte geben Sie einen Code aus Ihrer Authenticator-App oder einen Recovery-Code ein.",
          400,
          "SECOND_FACTOR_REQUIRED"
        );
      }
      if (!checkSecondFactor(viewer, code)) {
        audit(ctx.user.id, "vault.second_factor_failed", "vault", null, {}, ctx.ip);
        throw bad("Der Sicherheitscode ist ungültig.", 400, "INVALID_SECOND_FACTOR");
      }
    }
    const expiresAt = grantVaultUnlock(ctx.user.session_id);
    audit(ctx.user.id, "vault.unlocked", "vault", null, {
      two_factor: Boolean(viewer.totp_enabled),
      expires_at: expiresAt,
    }, ctx.ip);
    return ctx.json({ ok: true }, 200, { "cache-control": "no-store" });
  },
  { permission: "passwords.view" }
);

DEL(
  "/api/vault/:id",
  async (ctx) => {
    const row = q<any>("SELECT id, name, category, created_by FROM vault_entries WHERE id = ?").get(ctx.params.id);
    if (!row) throw bad("Eintrag nicht gefunden.", 404, "NOT_FOUND");
    if (accessFor(ctx.user, row) !== "manage") {
      throw bad("Für diesen Eintrag fehlt die Bearbeitungsberechtigung.", 403, "FORBIDDEN");
    }
    q("DELETE FROM vault_entries WHERE id = ?").run(row.id);
    audit(ctx.user.id, "vault.deleted", "vault", row.id, { name: row.name }, ctx.ip);
    changed("vault");
    return ctx.json({ ok: true });
  },
  { permission: "passwords.view" }
);
