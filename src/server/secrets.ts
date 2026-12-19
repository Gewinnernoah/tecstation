import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { config } from "./config";
import { MIN_BACKUP_PASSPHRASE_LENGTH } from "../shared/backup";

/**
 * Application-level key for the password vault and TOTP seeds.
 *
 * The active key is kept in data/vault.key. Retired keys live in
 * data/vault.keys/<key-id>.key so ciphertexts encrypted by an old key remain
 * readable while a rotation is being completed. New ciphertexts carry the key
 * ID, which makes a wrong key detectable before GCM authentication. Vault
 * ciphertexts and TOTP seeds use v3 with additional authenticated data
 * (`vault\0<entry-id>\0<field>` and `totp\0<user-id>`) so they cannot be moved
 * between entries, fields or accounts unnoticed.
 */

const KEY_FILE = join(config.dataDir, "vault.key");
const KEYRING_DIR = join(config.dataDir, "vault.keys");
const KEY_ID_LENGTH = 16;
const WRAPPED_BACKUP_KEY_PREFIX = "TECBACKUP1:";
let cachedKey: Buffer | null = null;
let cachedRetiredKeys: Map<string, Buffer> | null = null;

export function parseVaultKey(raw: string): Buffer {
  const value = raw.trim();
  if (/^[0-9a-f]{64}$/i.test(value)) return Buffer.from(value, "hex");
  const decoded = Buffer.from(value, "base64");
  if (decoded.length !== 32) {
    throw new Error("TEC_VAULT_KEY must contain exactly 32 bytes (base64 or hex).");
  }
  return decoded;
}

export function keyIdFor(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, KEY_ID_LENGTH);
}

export type VaultField = "secret_enc" | "notes_enc";

/** Associated data binds a ciphertext to one vault entry and one field. */
export function vaultAad(entryId: string, field: VaultField): Buffer {
  return Buffer.from(`vault\0${entryId}\0${field}`, "utf8");
}

/** Associated data binds a TOTP seed to exactly one user account. */
export function totpAad(userId: string): Buffer {
  return Buffer.from(`totp\0${userId}`, "utf8");
}

export function isEncryptedSecret(value: string): boolean {
  return /^v[123]\./.test(String(value || "").trim());
}

function retiredKeys(): Map<string, Buffer> {
  if (cachedRetiredKeys) return cachedRetiredKeys;
  const keys = new Map<string, Buffer>();
  try {
    for (const name of readdirSync(KEYRING_DIR)) {
      if (!new RegExp(`^[0-9a-f]{${KEY_ID_LENGTH}}\\.key$`, "i").test(name))
        continue;
      const id = name.slice(0, -4).toLowerCase();
      try {
        const key = parseVaultKey(readFileSync(join(KEYRING_DIR, name), "utf8"));
        if (keyIdFor(key) === id)
          keys.set(id, key);
      } catch {
        /* a broken retired key is ignored until a ciphertext needs it */
      }
    }
  } catch {
    /* no keyring yet */
  }
  cachedRetiredKeys = keys;
  return keys;
}

function ensureDataDir(): void {
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(config.dataDir, 0o700);
  } catch {
    /* Windows uses the ACL of the data directory. */
  }
}

export function ensureVaultKey(): Buffer {
  if (cachedKey) return cachedKey;

  const fromEnvironment = process.env.TEC_VAULT_KEY?.trim();
  if (fromEnvironment) {
    cachedKey = parseVaultKey(fromEnvironment);
    return cachedKey;
  }

  if (existsSync(KEY_FILE)) {
    cachedKey = parseVaultKey(readFileSync(KEY_FILE, "utf8"));
    try {
      chmodSync(KEY_FILE, 0o600);
    } catch {
      /* Windows uses the ACL of the data directory. */
    }
    return cachedKey;
  }

  const key = randomBytes(32);
  ensureDataDir();
  try {
    writeFileSync(KEY_FILE, `${key.toString("base64")}\n`, { mode: 0o600, flag: "wx" });
  } catch (error: any) {
    if (error?.code !== "EEXIST") throw error;
    cachedKey = parseVaultKey(readFileSync(KEY_FILE, "utf8"));
    return cachedKey;
  }
  try {
    chmodSync(KEY_FILE, 0o600);
  } catch {
    /* Windows uses the ACL of the data directory. */
  }
  cachedKey = key;
  return cachedKey;
}

export function activeKeyId(): string {
  return keyIdFor(ensureVaultKey());
}

export function retiredKeyIds(): string[] {
  const active = activeKeyId();
  return [...retiredKeys().keys()].filter((id) => id !== active).sort();
}

export function getKeyringStatus() {
  const active = activeKeyId();
  const known = new Set(retiredKeys().keys());
  known.add(active);
  return {
    active_id: active,
    keyring_dir: KEYRING_DIR,
    keys: [...known].sort().map((id) => ({ id, active: id === active })),
  };
}

export function resetVaultKeyCache(): void {
  cachedKey = null;
  cachedRetiredKeys = null;
}

export function storeRetiredKey(key: Buffer): string {
  if (key.length !== 32)
    throw new Error("Vault-Key muss genau 32 Bytes enthalten.");
  const id = keyIdFor(key);
  const path = join(KEYRING_DIR, `${id}.key`);
  ensureDataDir();
  mkdirSync(KEYRING_DIR, { recursive: true });
  try {
    chmodSync(KEYRING_DIR, 0o700);
  } catch {
    /* Windows uses the ACL of the data directory. */
  }
  if (existsSync(path)) {
    const existing = parseVaultKey(readFileSync(path, "utf8"));
    if (!existing.equals(key))
      throw new Error(`Keyring-Datei für ${id} enthält einen anderen Schlüssel.`);
    return id;
  }
  writeFileSync(path, `${key.toString("base64")}\n`, { mode: 0o600, flag: "wx" });
  try {
    chmodSync(path, 0o600);
  } catch {
    /* Windows uses the ACL of the data directory. */
  }
  cachedRetiredKeys?.set(id, Buffer.from(key));
  return id;
}

/** Write the active key atomically enough for a stopped-server rotation. */
export function writeActiveVaultKey(key: Buffer): void {
  if (key.length !== 32)
    throw new Error("Vault-Key muss genau 32 Bytes enthalten.");
  ensureDataDir();
  const temporary = `${KEY_FILE}.tmp-${process.pid}`;
  writeFileSync(temporary, `${key.toString("base64")}\n`, { mode: 0o600 });
  try {
    chmodSync(temporary, 0o600);
  } catch {
    /* Windows uses the ACL of the data directory. */
  }
  try {
    renameSync(temporary, KEY_FILE);
  } catch {
    rmSync(KEY_FILE, { force: true });
    renameSync(temporary, KEY_FILE);
  }
  cachedKey = Buffer.from(key);
  cachedRetiredKeys?.set(keyIdFor(key), Buffer.from(key));
}

function parseSecret(payload: string): {
  version: "v1" | "v2" | "v3";
  keyId: string | null;
  iv: Buffer;
  tag: Buffer;
  ciphertext: Buffer;
} {
  const parts = String(payload || "").split(".");
  if (parts[0] === "v1" && parts.length === 4) {
    const [, iv, tag, ciphertext] = parts;
    if (!iv || !tag || !ciphertext)
      throw new Error("Nicht unterstütztes Format für Passwort-Einträge.");
    return {
      version: "v1",
      keyId: null,
      iv: Buffer.from(iv, "base64url"),
      tag: Buffer.from(tag, "base64url"),
      ciphertext: Buffer.from(ciphertext, "base64url"),
    };
  }
  if ((parts[0] === "v2" || parts[0] === "v3") && parts.length === 5) {
    const [, keyId, iv, tag, ciphertext] = parts;
    if (!new RegExp(`^[0-9a-f]{${KEY_ID_LENGTH}}$`, "i").test(keyId) || !iv || !tag || !ciphertext)
      throw new Error("Nicht unterstütztes Format für Passwort-Einträge.");
    return {
      version: parts[0],
      keyId: keyId.toLowerCase(),
      iv: Buffer.from(iv, "base64url"),
      tag: Buffer.from(tag, "base64url"),
      ciphertext: Buffer.from(ciphertext, "base64url"),
    };
  }
  throw new Error("Nicht unterstütztes Format für Passwort-Einträge.");
}

function decryptParsed(parsed: ReturnType<typeof parseSecret>, key: Buffer, aad?: Buffer): string {
  const decipher = createDecipheriv("aes-256-gcm", key, parsed.iv);
  if (parsed.version === "v3") {
    if (!aad)
      throw new Error("Vault-Ciphertext v3 benötigt Entry-ID und Feldname als Associated Data.");
    decipher.setAAD(aad);
  }
  decipher.setAuthTag(parsed.tag);
  return Buffer.concat([decipher.update(parsed.ciphertext), decipher.final()]).toString("utf8");
}

function keyForId(id: string): Buffer {
  const active = ensureVaultKey();
  if (keyIdFor(active) === id)
    return active;
  const retired = retiredKeys().get(id);
  if (!retired)
    throw new Error(`Key-ID ${id} ist nicht verfügbar. Weder aktiver Key noch Keyring enthalten diesen Schlüssel.`);
  return retired;
}

export function encryptSecretWithKey(plainText: string, key: Buffer, aad?: Buffer): string {
  if (key.length !== 32)
    throw new Error("Vault-Key muss genau 32 Bytes enthalten.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  if (aad) cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const version = aad ? "v3" : "v2";
  return `${version}.${keyIdFor(key)}.${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
}

export function encryptSecret(plainText: string): string {
  return encryptSecretWithKey(plainText, ensureVaultKey());
}

export function encryptVaultSecretWithKey(
  entryId: string,
  field: VaultField,
  plainText: string,
  key: Buffer
): string {
  return encryptSecretWithKey(plainText, key, vaultAad(entryId, field));
}

export function encryptVaultSecret(entryId: string, field: VaultField, plainText: string): string {
  return encryptVaultSecretWithKey(entryId, field, plainText, ensureVaultKey());
}

export function needsVaultAad(payload: string): boolean {
  return parseSecret(payload).version !== "v3";
}

export function decryptSecretWithKey(payload: string, key: Buffer, aad?: Buffer): string {
  const parsed = parseSecret(payload);
  if ((parsed.version === "v2" || parsed.version === "v3") && parsed.keyId !== keyIdFor(key)) {
    throw new Error(`Key-ID ${parsed.keyId} passt nicht zum verwendeten Schlüssel ${keyIdFor(key)}.`);
  }
  return decryptParsed(parsed, key, aad);
}

export function decryptVaultSecretWithKey(
  entryId: string,
  field: VaultField,
  payload: string,
  key: Buffer
): string {
  return decryptSecretWithKey(payload, key, vaultAad(entryId, field));
}

export function decryptVaultSecret(entryId: string, field: VaultField, payload: string): string {
  return decryptSecret(payload, vaultAad(entryId, field));
}

export function decryptSecret(payload: string, aad?: Buffer): string {
  const parsed = parseSecret(payload);
  if (parsed.version === "v2" || parsed.version === "v3")
    return decryptParsed(parsed, keyForId(parsed.keyId!), aad);

  const candidates = new Map<string, Buffer>();
  const active = ensureVaultKey();
  candidates.set(keyIdFor(active), active);
  for (const [id, key] of retiredKeys())
    candidates.set(id, key);

  let lastError: unknown = null;
  for (const key of candidates.values()) {
    try {
      return decryptParsed(parsed, key);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(
    `Der Vault-Wert kann mit keinem bekannten Schlüssel entschlüsselt werden.${lastError ? ` ${String((lastError as any)?.message || lastError)}` : ""}`
  );
}

/** TOTP seeds use v3 with the user ID as associated data. */
export function encryptTotpSecret(userId: string, secret: string): string {
  return encryptSecretWithKey(secret, ensureVaultKey(), totpAad(userId));
}

export function encryptTotpSecretWithKey(userId: string, secret: string, key: Buffer): string {
  return encryptSecretWithKey(secret, key, totpAad(userId));
}

/**
 * Decrypt a seed for login or a second-factor check. Only v3 seeds are
 * accepted because only they carry the user ID as associated data. Migration 8
 * converts plaintext and legacy v1/v2 seeds at startup; anything that still
 * reaches runtime in an unbound format fails closed, so recovery codes remain
 * the fallback instead of silently accepting a seed that could be moved
 * between accounts.
 */
export function decryptTotpSecret(userId: string, stored: string): string {
  const value = String(stored || "").trim();
  if (!value) return "";
  if (!isEncryptedSecret(value))
    throw new Error("TOTP-Seed liegt im Klartext vor und wird nicht mehr akzeptiert.");
  if (!value.startsWith("v3."))
    throw new Error("TOTP-Seed ist nicht an den Benutzer gebunden (v3 erforderlich).");
  return decryptSecret(value, totpAad(userId));
}

/**
 * Probe a seed with an explicit key. Restore verification may allow legacy
 * v1/v2 values for backups from before migration 8; every runtime caller uses
 * the default and therefore requires the AAD-bound v3 format.
 */
export function decryptTotpSecretWithKey(
  userId: string,
  stored: string,
  key: Buffer,
  allowLegacy = false
): string {
  const value = String(stored || "").trim();
  if (!value) return "";
  if (!isEncryptedSecret(value))
    throw new Error("TOTP-Seed liegt im Klartext vor und wird nicht mehr akzeptiert.");
  const bound = value.startsWith("v3.");
  if (!bound && !allowLegacy)
    throw new Error("TOTP-Seed ist nicht an den Benutzer gebunden (v3 erforderlich).");
  return decryptSecretWithKey(value, key, bound ? totpAad(userId) : undefined);
}

export function isWrappedVaultKey(raw: string): boolean {
  return raw.trimStart().startsWith(WRAPPED_BACKUP_KEY_PREFIX);
}

/** Wrap the vault key with a passphrase before it is stored beside a backup. */
export function wrapVaultKey(key: Buffer, passphrase: string): string {
  if (key.length !== 32)
    throw new Error("Vault-Key muss genau 32 Bytes enthalten.");
  if (passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH)
    throw new Error(`TEC_BACKUP_PASSPHRASE muss mindestens ${MIN_BACKUP_PASSPHRASE_LENGTH} Zeichen lang sein.`);

  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const derived = scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = createCipheriv("aes-256-gcm", derived, iv);
  const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${WRAPPED_BACKUP_KEY_PREFIX}${salt.toString("base64url")}.${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}\n`;
}

export function unwrapVaultKey(raw: string, passphrase: string): Buffer {
  if (!isWrappedVaultKey(raw))
    throw new Error("Kein verschlüsselter Backup-Key.");
  if (passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH)
    throw new Error("TEC_BACKUP_PASSPHRASE fehlt oder ist zu kurz.");

  const parts = raw.trim().slice(WRAPPED_BACKUP_KEY_PREFIX.length).split(".");
  if (parts.length !== 4 || parts.some((part) => !part))
    throw new Error("Verschlüsselter Backup-Key ist beschädigt.");
  const [saltValue, ivValue, tagValue, ciphertextValue] = parts;
  const derived = scryptSync(passphrase, Buffer.from(saltValue, "base64url"), 32, { N: 16384, r: 8, p: 1 });
  try {
    const decipher = createDecipheriv("aes-256-gcm", derived, Buffer.from(ivValue, "base64url"));
    decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextValue, "base64url")),
      decipher.final(),
    ]);
  } catch {
    throw new Error("Backup-Passphrase ist falsch oder der Key-Sidecar ist beschädigt.");
  }
}

/** Copy the active key next to a backup, encrypted with the configured backup passphrase. */
export function copyVaultKeyTo(destination: string, passphrase = config.backupPassphrase): void {
  if (!passphrase)
    throw new Error("TEC_BACKUP_PASSPHRASE fehlt. Ohne Passphrase wird kein Key-Sidecar im Klartext abgelegt.");
  const content = wrapVaultKey(ensureVaultKey(), passphrase);
  // Write atomically so a crash cannot leave a truncated key sidecar that
  // looks like a complete backup.
  const temporary = `${destination}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(temporary, content, { mode: 0o600 });
    try {
      chmodSync(temporary, 0o600);
    } catch {
      /* Windows uses the ACL of the backup directory. */
    }
    try {
      renameSync(temporary, destination);
    } catch {
      rmSync(destination, { force: true });
      renameSync(temporary, destination);
    }
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}
