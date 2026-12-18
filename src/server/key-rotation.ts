import { randomBytes } from "node:crypto";
import { Database } from "bun:sqlite";
import { log } from "./logger";
import {
  decryptTotpSecret,
  decryptTotpSecretWithKey,
  decryptVaultSecret,
  decryptVaultSecretWithKey,
  encryptTotpSecretWithKey,
  encryptVaultSecretWithKey,
  ensureVaultKey,
  isEncryptedSecret,
  keyIdFor,
  storeRetiredKey,
  writeActiveVaultKey,
} from "./secrets";

export type KeyRotationReport = {
  old_key_id: string;
  new_key_id: string;
  vault_secrets: number;
  vault_notes: number;
  totp_seeds: number;
};

type ProbeCounts = Pick<KeyRotationReport, "vault_secrets" | "vault_notes" | "totp_seeds">;

function reencryptAll(database: Database, newKey: Buffer) {
  const entries = database
    .query("SELECT id, secret_enc, notes_enc, notes FROM vault_entries")
    .all() as { id: string; secret_enc: string | null; notes_enc: string | null; notes: string | null }[];
  for (const entry of entries) {
    if (entry.secret_enc) {
      const plain = decryptVaultSecret(entry.id, "secret_enc", entry.secret_enc);
      database
        .query("UPDATE vault_entries SET secret_enc = ? WHERE id = ?")
        .run(encryptVaultSecretWithKey(entry.id, "secret_enc", plain, newKey), entry.id);
    }
    if (entry.notes_enc) {
      const plain = decryptVaultSecret(entry.id, "notes_enc", entry.notes_enc);
      database
        .query("UPDATE vault_entries SET notes_enc = ?, notes = NULL WHERE id = ?")
        .run(encryptVaultSecretWithKey(entry.id, "notes_enc", plain, newKey), entry.id);
    } else if (entry.notes) {
      database
        .query("UPDATE vault_entries SET notes_enc = ?, notes = NULL WHERE id = ?")
        .run(encryptVaultSecretWithKey(entry.id, "notes_enc", entry.notes, newKey), entry.id);
    }
  }

  const users = database
    .query("SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL AND totp_secret != ''")
    .all() as { id: string; totp_secret: string }[];
  for (const user of users) {
    // Rejects plaintext seeds: migration 8 must have bound every seed first.
    const plain = decryptTotpSecret(user.id, user.totp_secret);
    database
      .query("UPDATE users SET totp_secret = ? WHERE id = ?")
      .run(encryptTotpSecretWithKey(user.id, plain, newKey), user.id);
  }
}

/** Probe every encrypted value with the target key. Throws on the first bad value. */
function probeAll(database: Database, key: Buffer): ProbeCounts {
  const counts: ProbeCounts = { vault_secrets: 0, vault_notes: 0, totp_seeds: 0 };
  const entries = database
    .query("SELECT id, secret_enc, notes_enc, notes FROM vault_entries")
    .all() as { id: string; secret_enc: string | null; notes_enc: string | null; notes: string | null }[];
  for (const entry of entries) {
    if (entry.secret_enc) {
      decryptVaultSecretWithKey(entry.id, "secret_enc", entry.secret_enc, key);
      counts.vault_secrets += 1;
    }
    if (entry.notes) {
      throw new Error(`Vault-Notiz ${entry.id} ist noch im Klartext gespeichert.`);
    }
    if (entry.notes_enc) {
      decryptVaultSecretWithKey(entry.id, "notes_enc", entry.notes_enc, key);
      counts.vault_notes += 1;
    }
  }

  const users = database
    .query("SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL AND totp_secret != ''")
    .all() as { id: string; totp_secret: string }[];
  for (const user of users) {
    if (!isEncryptedSecret(user.totp_secret))
      throw new Error(`TOTP-Seed von Benutzer ${user.id} ist noch im Klartext gespeichert.`);
    decryptTotpSecretWithKey(user.id, user.totp_secret, key);
    counts.totp_seeds += 1;
  }
  return counts;
}

/**
 * Rotate the active vault key and re-encrypt every vault value and TOTP seed.
 *
 * The old and new keys are placed in the keyring before the active key is
 * changed. If the database transaction fails, the old active key is restored.
 * Every value is probed with the new key before the transaction commits.
 */
export function rotateEncryptionKeys(database: Database): KeyRotationReport {
  const oldKey = ensureVaultKey();
  const oldId = keyIdFor(oldKey);
  const newKey = randomBytes(32);
  const newId = keyIdFor(newKey);
  if (newId === oldId)
    throw new Error("Der neu erzeugte Schlüssel ist identisch mit dem aktiven Schlüssel.");

  storeRetiredKey(oldKey);
  storeRetiredKey(newKey);
  writeActiveVaultKey(newKey);

  try {
    database.transaction(() => {
      reencryptAll(database, newKey);
      probeAll(database, newKey);
    })();
  } catch (error: any) {
    try {
      writeActiveVaultKey(oldKey);
    } catch (restoreError: any) {
      log("error", "key rotation rollback could not restore the old active key", {
        error: String(restoreError?.message || restoreError),
        old_key_id: oldId,
      });
    }
    throw new Error(`Key-Rotation fehlgeschlagen: ${String(error?.message || error)}`);
  }

  const counts = probeAll(database, newKey);
  log("info", "vault key rotated", {
    old_key_id: oldId,
    new_key_id: newId,
    ...counts,
  });
  return { old_key_id: oldId, new_key_id: newId, ...counts };
}
