import { chmodSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Database } from "bun:sqlite";
import { config } from "./config";
import {
  decryptTotpSecretWithKey,
  decryptVaultSecretWithKey,
  isEncryptedSecret,
  isWrappedVaultKey,
  parseVaultKey,
  unwrapVaultKey,
  wrapVaultKey,
  type VaultField,
} from "./secrets";

/**
 * Verify that a database backup can actually be restored:
 * - the database file and its key sidecar exist,
 * - the sidecar contains a valid key,
 * - SQLite's integrity check passes,
 * - and the sidecar can decrypt stored vault secrets.
 *
 * The backup is opened read-only, so the probe never modifies the backup.
 */

export type BackupChecks = {
  backup_exists: boolean;
  key_exists: boolean;
  key_valid: boolean;
  integrity: boolean;
  foreign_keys: boolean;
  manifest: boolean | null;
  files: boolean | null;
  plugins: boolean | null;
  vault_decrypt: boolean | null;
  vault_entries: number;
  totp_decrypt: boolean | null;
};

export type BackupVerification = {
  checked_at: number;
  ok: boolean;
  backup: string | null;
  key: string | null;
  size: number | null;
  checks: BackupChecks;
  error: string | null;
};

export type BackupFileInfo = {
  name: string;
  path: string;
  size: number;
  at: number;
  key: boolean;
  key_encrypted: boolean;
  bundle: boolean;
};

const STATUS_FILE = join(config.backupDir, "backup-verification.json");
const MAX_AGE_MS = 6 * 3600000;

export function backupKeyPath(backupPath: string): string {
  return backupPath.replace(/\.sqlite$/i, ".key");
}

/**
 * Encrypt plaintext sidecars left by older releases. This is idempotent and
 * only runs when a backup passphrase is configured.
 */
export function protectLegacyBackupKeys(directory = config.backupDir): { protected: number; failed: number } {
  const passphrase = config.backupPassphrase;
  if (!passphrase)
    return { protected: 0, failed: 0 };

  let protectedCount = 0;
  let failed = 0;
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith(".key"));
  } catch {
    return { protected: 0, failed: 0 };
  }

  for (const name of names) {
    const keyPath = join(directory, name);
    try {
      const raw = readFileSync(keyPath, "utf8");
      if (isWrappedVaultKey(raw))
        continue;
      const key = parseVaultKey(raw);
      const wrapped = wrapVaultKey(key, passphrase);
      if (!unwrapVaultKey(wrapped, passphrase).equals(key))
        throw new Error("Passphrase-Rundlauf fehlgeschlagen.");
      const temporary = `${keyPath}.tmp-${process.pid}`;
      writeFileSync(temporary, wrapped, { mode: 0o600 });
      chmodSync(temporary, 0o600);
      try {
        renameSync(temporary, keyPath);
      } catch {
        rmSync(keyPath, { force: true });
        renameSync(temporary, keyPath);
      }
      protectedCount += 1;
    } catch {
      failed += 1;
      try {
        rmSync(`${keyPath}.tmp-${process.pid}`, { force: true });
      } catch {
        /* ignore cleanup errors */
      }
    }
  }

  return { protected: protectedCount, failed };
}

export function listBackupFiles(): BackupFileInfo[] {
  try {
    return readdirSync(config.backupDir)
      .filter((name) => name.endsWith(".sqlite"))
      .map((name) => {
        const path = join(config.backupDir, name);
        const stat = statSync(path);
        const keyPath = backupKeyPath(path);
        const key = existsSync(keyPath);
        let keyEncrypted = false;
        if (key) {
          try {
            keyEncrypted = isWrappedVaultKey(readFileSync(keyPath, "utf8").slice(0, 64));
          } catch {
            /* an unreadable sidecar is reported separately */
          }
        }
        const bundleBase = path.replace(/\.sqlite$/i, "");
        return {
          name,
          path,
          size: stat.size,
          at: stat.mtimeMs,
          key,
          key_encrypted: keyEncrypted,
          bundle: existsSync(`${bundleBase}.manifest.json`) && existsSync(`${bundleBase}.files`),
        };
      })
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

function latestBackupPath(): string | null {
  return listBackupFiles()[0]?.path || null;
}

function emptyChecks(): BackupChecks {
  return {
    backup_exists: false,
    key_exists: false,
    key_valid: false,
    integrity: false,
    foreign_keys: false,
    manifest: null,
    files: null,
    plugins: null,
    vault_decrypt: null,
    vault_entries: 0,
    totp_decrypt: null,
  };
}

function emptyVerification(): BackupVerification {
  return {
    checked_at: Date.now(),
    ok: false,
    backup: null,
    key: null,
    size: null,
    checks: emptyChecks(),
    error: null,
  };
}

function message(error: unknown): string {
  return String((error as any)?.message || error).slice(0, 300);
}

export type ContentFailure = { id: string; field: string; error: string };
export type DatabaseContentVerification = {
  vault_decrypt: boolean | null;
  vault_entries: number;
  vault_values_checked: number;
  totp_decrypt: boolean | null;
  totp_seeds_checked: number;
  failures: ContentFailure[];
  error: string | null;
};

/**
 * Verify every encrypted vault value and every TOTP seed in one database with
 * the supplied key. Used by backup verification, pre-migration snapshots and
 * the restore-verify helper so all paths enforce the same rules:
 * - every stored vault ciphertext must decrypt with its entry/field AAD,
 * - every TOTP seed from schema 8 onward must be AAD-bound v3 and decrypt,
 * - legacy plaintext/unbound seeds before schema 8 remain readable.
 */
export function verifyDatabaseContents(database: Database, key: Buffer): DatabaseContentVerification {
  const failures: ContentFailure[] = [];

  const vaultTable = database
    .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vault_entries'")
    .get();
  const vaultEntries = vaultTable
    ? Number((database.query("SELECT count(*) AS c FROM vault_entries").get() as { c?: number } | null)?.c || 0)
    : 0;
  const columns: { name: VaultField; label: string }[] = [
    { name: "secret_enc", label: "Einträge" },
    { name: "notes_enc", label: "Notizen" },
  ];
  let vaultChecked = 0;
  let vaultFailed = false;
  if (vaultTable) {
    const available = new Set(
      (database.query("PRAGMA table_info(vault_entries)").all() as { name: string }[]).map((column) => column.name)
    );
    for (const { name, label } of columns) {
      if (!available.has(name)) continue;
      const rows = database
        .query(`SELECT id, ${name} AS payload FROM vault_entries WHERE ${name} IS NOT NULL AND ${name} != ''`)
        .all() as { id?: string; payload?: string }[];
      for (const row of rows) {
        if (!row?.payload || !row.id) continue;
        vaultChecked += 1;
        try {
          decryptVaultSecretWithKey(row.id, name, row.payload, key);
        } catch (error) {
          vaultFailed = true;
          failures.push({
            id: row.id,
            field: name,
            error: `Der Key-Sidecar kann die Vault-${label} der Sicherung nicht entschlüsseln: ${message(error)}`,
          });
        }
      }
    }
  }

  let totpChecked = 0;
  let totpSeeds = 0;
  let totpFailed = false;
  const usersTable = database
    .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get();
  if (usersTable) {
    const available = new Set(
      (database.query("PRAGMA table_info(users)").all() as { name: string }[]).map((column) => column.name)
    );
    if (available.has("totp_secret")) {
      const rows = database
        .query("SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL AND totp_secret != ''")
        .all() as { id: string; totp_secret: string }[];
      const versionRow = database.query("PRAGMA user_version").get() as { user_version?: number } | null;
      const schemaVersion = Math.max(0, Number(versionRow?.user_version || 0));
      for (const row of rows) {
        totpSeeds += 1;
        if (!isEncryptedSecret(row.totp_secret)) {
          if (schemaVersion >= 8) {
            totpFailed = true;
            failures.push({
              id: row.id,
              field: "totp_secret",
              error: `TOTP-Seed von Benutzer ${row.id} ist in einer Sicherung ab Schema 8 im Klartext gespeichert.`,
            });
          }
          continue;
        }
        if (schemaVersion >= 8 && !row.totp_secret.startsWith("v3.")) {
          totpFailed = true;
          failures.push({
            id: row.id,
            field: "totp_secret",
            error: `TOTP-Seed von Benutzer ${row.id} ist in einer Sicherung ab Schema 8 nicht an den Benutzer gebunden.`,
          });
          continue;
        }
        totpChecked += 1;
        try {
          decryptTotpSecretWithKey(row.id, row.totp_secret, key, schemaVersion < 8);
        } catch (error) {
          totpFailed = true;
          failures.push({
            id: row.id,
            field: "totp_secret",
            error: `Der Key-Sidecar kann die TOTP-Seeds der Sicherung nicht entschlüsseln: ${message(error)}`,
          });
        }
      }
    }
  }

  return {
    vault_decrypt: vaultFailed ? false : vaultChecked > 0 ? true : null,
    vault_entries: vaultEntries,
    vault_values_checked: vaultChecked,
    totp_decrypt: totpFailed ? false : totpChecked > 0 ? true : null,
    totp_seeds_checked: totpSeeds,
    failures,
    error: failures[0]?.error ?? null,
  };
}

/** Run the restore probe against one backup/key pair without touching the live database. */
export function verifyBackupFiles(backupPath: string): BackupVerification {
  const result = emptyVerification();
  const keyPath = backupKeyPath(backupPath);
  result.backup = basename(backupPath);
  result.key = basename(keyPath);

  if (!existsSync(backupPath)) {
    result.error = "Sicherungsdatei nicht gefunden.";
    return result;
  }
  result.checks.backup_exists = true;
  try {
    result.size = statSync(backupPath).size;
  } catch {
    result.size = null;
  }

  // Check database integrity and foreign keys before the key sidecar so a
  // damaged snapshot is reported even when no key sidecar exists.
  let probe: Database | null = null;
  try {
    probe = new Database(backupPath, { readonly: true });
    const integrityRows = probe.query("PRAGMA integrity_check").all() as Record<string, unknown>[];
    result.checks.integrity =
      integrityRows.length > 0 &&
      integrityRows.every((row) => String(Object.values(row)[0] ?? "").toLowerCase() === "ok");
    if (!result.checks.integrity) {
      result.error = "Die SQLite-Integritätsprüfung der Sicherung ist fehlgeschlagen.";
      return result;
    }
    const foreignKeyRows = probe.query("PRAGMA foreign_key_check").all() as unknown[];
    result.checks.foreign_keys = foreignKeyRows.length === 0;
    if (!result.checks.foreign_keys) {
      result.error = "Die Fremdschlüsselprüfung der Sicherung ist fehlgeschlagen.";
      return result;
    }
  } catch (error) {
    result.error = `Sicherungsdatenbank konnte nicht geöffnet werden: ${message(error)}`;
    return result;
  } finally {
    try {
      probe?.close();
    } catch {
      /* already closed */
    }
  }

  if (!existsSync(keyPath)) {
    result.error = "Key-Sidecar fehlt. Die Sicherung kann ohne den Schlüssel nicht wiederhergestellt werden.";
    return result;
  }
  result.checks.key_exists = true;

  let sidecarKey: Buffer;
  try {
    const raw = readFileSync(keyPath, "utf8");
    if (isWrappedVaultKey(raw)) {
      const passphrase = config.backupPassphrase;
      if (!passphrase) {
        result.error = "Der Backup-Key ist passphrasegeschützt. TEC_BACKUP_PASSPHRASE fehlt.";
        return result;
      }
      sidecarKey = unwrapVaultKey(raw, passphrase);
    } else {
      sidecarKey = parseVaultKey(raw);
    }
    result.checks.key_valid = true;
  } catch (error) {
    result.error = `Key-Sidecar ist ungültig: ${message(error)}`;
    return result;
  }

  let database: Database | null = null;
  try {
    database = new Database(backupPath, { readonly: true });
    if (!database.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vault_entries'").get()) {
      result.error = "Tabelle vault_entries fehlt in der Sicherung.";
      return result;
    }
    const content = verifyDatabaseContents(database, sidecarKey);
    result.checks.vault_entries = content.vault_entries;
    result.checks.vault_decrypt = content.vault_decrypt;
    result.checks.totp_decrypt = content.totp_decrypt;
    result.error = content.error;
  } catch (error) {
    result.error = `Restore-Probe fehlgeschlagen: ${message(error)}`;
  } finally {
    try {
      database?.close();
    } catch {
      /* already closed */
    }
  }

  result.ok =
    result.checks.integrity &&
    result.checks.foreign_keys &&
    result.checks.vault_decrypt !== false &&
    result.checks.totp_decrypt !== false &&
    !result.error;
  return result;
}

export function recordBackupVerification(result: BackupVerification): BackupVerification {
  const temporary = `${STATUS_FILE}.tmp-${process.pid}`;
  try {
    writeFileSync(temporary, `${JSON.stringify(result, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      renameSync(temporary, STATUS_FILE);
    } catch {
      rmSync(STATUS_FILE, { force: true });
      renameSync(temporary, STATUS_FILE);
    }
  } catch {
    try {
      rmSync(temporary, { force: true });
    } catch {
      /* ignore cleanup errors */
    }
    /* A read-only backup directory must not break diagnostics. */
  }
  return result;
}

/** Read the cached verification result without running a probe or writing files. */
export function getStoredBackupVerification(): BackupVerification | null {
  return readBackupVerification();
}

function readBackupVerification(): BackupVerification | null {
  try {
    if (!existsSync(STATUS_FILE)) return null;
    const value = JSON.parse(readFileSync(STATUS_FILE, "utf8"));
    if (!value || typeof value !== "object" || !value.checks) return null;
    return value as BackupVerification;
  } catch {
    return null;
  }
}

export async function verifyLatestBackup(): Promise<BackupVerification> {
  const latest = latestBackupPath();
  if (!latest) {
    const result = emptyVerification();
    result.error = "Noch keine Sicherung vorhanden.";
    return recordBackupVerification(result);
  }
  // The bundle check lives in backup-format and calls verifyBackupFiles above;
  // a dynamic import avoids a static module cycle.
  const { verifyBackupBundle } = await import("./backup-format");
  const bundle = await verifyBackupBundle(latest);
  const verification = bundle.verification ?? verifyBackupFiles(latest);
  if (!bundle.verification) verification.error = bundle.error || "Sicherung konnte nicht geprüft werden.";
  return recordBackupVerification(verification);
}

function changedSince(path: string, checkedAt: number): boolean {
  try {
    return statSync(path).mtimeMs > checkedAt;
  } catch {
    return true;
  }
}

function bundleChangedSince(backupPath: string, checkedAt: number): boolean {
  const base = backupPath.replace(/\.sqlite$/i, "");
  return (
    changedSince(backupPath, checkedAt) ||
    changedSince(backupKeyPath(backupPath), checkedAt) ||
    changedSince(`${base}.manifest.json`, checkedAt) ||
    changedSince(`${base}.files`, checkedAt)
  );
}

/**
 * Use a recent stored result when it belongs to the newest complete bundle;
 * otherwise run a fresh probe. This keeps the diagnostics page current after
 * restarts and re-checks legacy cached results without bundle fields.
 */
export async function getBackupVerification(maxAgeMs = MAX_AGE_MS): Promise<BackupVerification> {
  const stored = readBackupVerification();
  const latest = latestBackupPath();
  const latestName = latest ? basename(latest) : null;
  if (
    stored &&
    stored.backup === latestName &&
    stored.checks.manifest !== undefined &&
    stored.checks.files !== undefined &&
    stored.checks.plugins !== undefined &&
    Number.isFinite(stored.checked_at) &&
    Date.now() - stored.checked_at <= maxAgeMs
  ) {
    if (!latest || bundleChangedSince(latest, stored.checked_at))
      return verifyLatestBackup();
    return stored;
  }
  return verifyLatestBackup();
}
