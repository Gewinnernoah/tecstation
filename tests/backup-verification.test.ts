import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { backupKeyPath, verifyBackupFiles } from "../src/server/backup-verification";
import { backupPassphraseStatus } from "../src/server/config";
import {
  copyVaultKeyTo,
  encryptSecret,
  encryptSecretWithKey,
  encryptTotpSecret,
  encryptVaultSecret,
  isWrappedVaultKey,
} from "../src/server/secrets";

const directory = mkdtempSync(join(import.meta.dir, "backup-verify-"));
const backupPath = join(directory, "backup-test.sqlite");
const keyPath = backupKeyPath(backupPath);
const originalPassphrase = process.env.TEC_BACKUP_PASSPHRASE;
const testPassphrase = "test-backup-passphrase-2026";
process.env.TEC_BACKUP_PASSPHRASE = testPassphrase;

function createBackup(path = backupPath) {
  const database = new Database(path);
  database.exec("CREATE TABLE vault_entries (id TEXT PRIMARY KEY, secret_enc TEXT, notes_enc TEXT)");
  database.query("INSERT INTO vault_entries (id, secret_enc, notes_enc) VALUES (?, ?, ?)").run(
    "backup-entry",
    encryptVaultSecret("backup-entry", "secret_enc", "restore-test-secret"),
    encryptVaultSecret("backup-entry", "notes_enc", "restore-test-note")
  );
  database.close();
}

function writeActiveKey() {
  copyVaultKeyTo(keyPath);
}

createBackup();
writeActiveKey();

afterAll(() => {
  if (originalPassphrase === undefined)
    delete process.env.TEC_BACKUP_PASSPHRASE;
  else
    process.env.TEC_BACKUP_PASSPHRASE = originalPassphrase;
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can briefly lock test files; temp cleanup is best effort. */
  }
});

describe("backup restore verification", () => {
  test("accepts a readable backup with the matching key sidecar", () => {
    const result = verifyBackupFiles(backupPath);
    expect(result.ok).toBe(true);
    expect(result.checks.integrity).toBe(true);
    expect(result.checks.vault_entries).toBe(1);
    expect(result.checks.vault_decrypt).toBe(true);
    expect(isWrappedVaultKey(readFileSync(keyPath, "utf8"))).toBe(true);
  }, 30_000);

  test("rejects a backup without a key sidecar", () => {
    unlinkSync(keyPath);
    const result = verifyBackupFiles(backupPath);
    expect(result.ok).toBe(false);
    expect(result.checks.key_exists).toBe(false);
    expect(result.error).toContain("Key-Sidecar fehlt");
  }, 30_000);

  test("reports a damaged backup even when the key sidecar is missing", () => {
    const damagedPath = join(directory, "backup-damaged.sqlite");
    writeFileSync(damagedPath, "keine gueltige SQLite-Datei");
    const result = verifyBackupFiles(damagedPath);
    expect(result.ok).toBe(false);
    expect(result.checks.key_exists).toBe(false);
    expect(String(result.error)).not.toContain("Key-Sidecar fehlt");
    expect(String(result.error)).toContain("Sicherungsdatenbank");
  }, 30_000);

  test("classifies missing, short, unreadable and file-based backup passphrases", () => {
    const previousPassphrase = process.env.TEC_BACKUP_PASSPHRASE;
    const previousFile = process.env.TEC_BACKUP_PASSPHRASE_FILE;
    try {
      delete process.env.TEC_BACKUP_PASSPHRASE;
      delete process.env.TEC_BACKUP_PASSPHRASE_FILE;
      expect(backupPassphraseStatus()).toMatchObject({ ok: false, reason: "missing" });
      process.env.TEC_BACKUP_PASSPHRASE = "zu-kurz";
      expect(backupPassphraseStatus()).toMatchObject({ ok: false, reason: "too_short" });
      process.env.TEC_BACKUP_PASSPHRASE = testPassphrase;
      expect(backupPassphraseStatus()).toEqual({ ok: true, source: "env" });
      const file = join(directory, "backup-passphrase.txt");
      writeFileSync(file, `${testPassphrase}\n`);
      process.env.TEC_BACKUP_PASSPHRASE_FILE = file;
      expect(backupPassphraseStatus()).toEqual({ ok: true, source: "file" });
      process.env.TEC_BACKUP_PASSPHRASE_FILE = join(directory, "missing-passphrase.txt");
      expect(backupPassphraseStatus()).toMatchObject({ ok: false, reason: "unreadable" });
    } finally {
      if (previousPassphrase === undefined) delete process.env.TEC_BACKUP_PASSPHRASE;
      else process.env.TEC_BACKUP_PASSPHRASE = previousPassphrase;
      if (previousFile === undefined) delete process.env.TEC_BACKUP_PASSPHRASE_FILE;
      else process.env.TEC_BACKUP_PASSPHRASE_FILE = previousFile;
    }
  }, 30_000);

  test("rejects a key sidecar that cannot decrypt the backup", () => {
    writeFileSync(keyPath, `${Buffer.alloc(32, 7).toString("base64")}\n`, "utf8");
    const result = verifyBackupFiles(backupPath);
    expect(result.ok).toBe(false);
    expect(result.checks.key_valid).toBe(true);
    expect(result.checks.vault_decrypt).toBe(false);
    expect(result.error).toContain("nicht entschlüsseln");
  }, 30_000);

  test("rejects a malformed key sidecar", () => {
    writeFileSync(keyPath, "kein-gueltiger-schluessel\n", "utf8");
    const result = verifyBackupFiles(backupPath);
    expect(result.ok).toBe(false);
    expect(result.checks.key_exists).toBe(true);
    expect(result.checks.key_valid).toBe(false);
    expect(result.error).toContain("ungültig");
  }, 30_000);

  test("rejects an encrypted sidecar without a backup passphrase", () => {
    const protectedPath = join(directory, "backup-protected.sqlite");
    const protectedKey = backupKeyPath(protectedPath);
    createBackup(protectedPath);
    copyVaultKeyTo(protectedKey);

    delete process.env.TEC_BACKUP_PASSPHRASE;
    try {
      const result = verifyBackupFiles(protectedPath);
      expect(result.ok).toBe(false);
      expect(result.checks.key_valid).toBe(false);
      expect(result.error).toContain("TEC_BACKUP_PASSPHRASE");
    } finally {
      process.env.TEC_BACKUP_PASSPHRASE = testPassphrase;
    }
  }, 30_000);

  test("rejects an encrypted sidecar with the wrong passphrase", () => {
    const protectedPath = join(directory, "backup-wrong-passphrase.sqlite");
    createBackup(protectedPath);
    copyVaultKeyTo(backupKeyPath(protectedPath));

    process.env.TEC_BACKUP_PASSPHRASE = "wrong-backup-passphrase-2026";
    try {
      const result = verifyBackupFiles(protectedPath);
      expect(result.ok).toBe(false);
      expect(result.checks.key_valid).toBe(false);
      expect(result.error).toContain("Passphrase");
    } finally {
      process.env.TEC_BACKUP_PASSPHRASE = testPassphrase;
    }
  }, 30_000);

  test("accepts backups from before encrypted notes", () => {
    const legacyPath = join(directory, "backup-before-notes-enc.sqlite");
    const database = new Database(legacyPath);
    database.exec("CREATE TABLE vault_entries (id TEXT PRIMARY KEY, name TEXT, secret_enc TEXT, notes TEXT)");
    database.query("INSERT INTO vault_entries (id, name, secret_enc, notes) VALUES (?, ?, ?, ?)").run(
      "legacy-entry",
      "Alter Eintrag",
      encryptSecret("restore-test-secret"),
      "legacy note"
    );
    database.close();
    copyVaultKeyTo(backupKeyPath(legacyPath));

    const result = verifyBackupFiles(legacyPath);
    expect(result.ok).toBe(true);
    expect(result.checks.vault_entries).toBe(1);
    expect(result.checks.vault_decrypt).toBe(true);
  }, 30_000);

  test("checks encrypted TOTP seeds against the key sidecar", () => {
    const totpPath = join(directory, "backup-totp.sqlite");
    const database = new Database(totpPath);
    database.exec("CREATE TABLE vault_entries (id TEXT PRIMARY KEY, secret_enc TEXT, notes_enc TEXT)");
    database.exec("CREATE TABLE users (id TEXT PRIMARY KEY, totp_secret TEXT)");
    database
      .query("INSERT INTO users (id, totp_secret) VALUES (?, ?)")
      .run("totp-user", encryptTotpSecret("totp-user", "JBSWY3DPEHPK3PXP"));
    database.close();
    copyVaultKeyTo(backupKeyPath(totpPath));

    const ok = verifyBackupFiles(totpPath);
    expect(ok.ok).toBe(true);
    expect(ok.checks.totp_decrypt).toBe(true);

    writeFileSync(backupKeyPath(totpPath), `${Buffer.alloc(32, 9).toString("base64")}\n`, "utf8");
    const wrongKey = verifyBackupFiles(totpPath);
    expect(wrongKey.ok).toBe(false);
    expect(wrongKey.checks.totp_decrypt).toBe(false);
    expect(wrongKey.error).toContain("TOTP-Seeds");
  }, 30_000);

  test("rejects plaintext TOTP seeds in backups from schema 8 or newer", () => {
    const plaintextPath = join(directory, "backup-plaintext-totp.sqlite");
    const database = new Database(plaintextPath);
    database.exec("CREATE TABLE vault_entries (id TEXT PRIMARY KEY, secret_enc TEXT, notes_enc TEXT)");
    database.exec("CREATE TABLE users (id TEXT PRIMARY KEY, totp_secret TEXT)");
    database.exec("PRAGMA user_version = 8");
    database
      .query("INSERT INTO users (id, totp_secret) VALUES (?, ?)")
      .run("totp-user", "JBSWY3DPEHPK3PXP");
    database.close();
    copyVaultKeyTo(backupKeyPath(plaintextPath));

    const result = verifyBackupFiles(plaintextPath);
    expect(result.ok).toBe(false);
    expect(result.checks.totp_decrypt).toBe(false);
    expect(result.error).toContain("Klartext");
  }, 30_000);

  test("rejects unbound legacy TOTP seeds in backups from schema 8 or newer", () => {
    const legacyPath = join(directory, "backup-unbound-totp.sqlite");
    const database = new Database(legacyPath);
    database.exec("CREATE TABLE vault_entries (id TEXT PRIMARY KEY, secret_enc TEXT, notes_enc TEXT)");
    database.exec("CREATE TABLE users (id TEXT PRIMARY KEY, totp_secret TEXT)");
    database.exec("PRAGMA user_version = 8");
    database
      .query("INSERT INTO users (id, totp_secret) VALUES (?, ?)")
      .run("totp-user", encryptSecret("JBSWY3DPEHPK3PXP"));
    database.close();
    copyVaultKeyTo(backupKeyPath(legacyPath));

    const result = verifyBackupFiles(legacyPath);
    expect(result.ok).toBe(false);
    expect(result.checks.totp_decrypt).toBe(false);
    expect(result.error).toContain("nicht an den Benutzer gebunden");
  }, 30_000);

  test("accepts plaintext TOTP seeds in backups from before schema 8", () => {
    const oldPath = join(directory, "backup-pre-binding-totp.sqlite");
    const database = new Database(oldPath);
    database.exec("CREATE TABLE vault_entries (id TEXT PRIMARY KEY, secret_enc TEXT, notes_enc TEXT)");
    database.exec("CREATE TABLE users (id TEXT PRIMARY KEY, totp_secret TEXT)");
    database.exec("PRAGMA user_version = 7");
    database
      .query("INSERT INTO users (id, totp_secret) VALUES (?, ?)")
      .run("totp-user", "JBSWY3DPEHPK3PXP");
    database.close();
    copyVaultKeyTo(backupKeyPath(oldPath));

    const result = verifyBackupFiles(oldPath);
    expect(result.ok).toBe(true);
    expect(result.checks.totp_decrypt).toBeNull();
  }, 30_000);

  test("rejects a backup when any later vault value cannot be decrypted", () => {
    const mixedPath = join(directory, "backup-mixed-vault.sqlite");
    const database = new Database(mixedPath);
    database.exec("CREATE TABLE vault_entries (id TEXT PRIMARY KEY, secret_enc TEXT, notes_enc TEXT)");
    database.query("INSERT INTO vault_entries (id, secret_enc) VALUES (?, ?)").run(
      "good-entry",
      encryptVaultSecret("good-entry", "secret_enc", "ok")
    );
    database.query("INSERT INTO vault_entries (id, secret_enc) VALUES (?, ?)").run(
      "bad-entry",
      encryptSecretWithKey("broken", Buffer.alloc(32, 3))
    );
    database.close();
    copyVaultKeyTo(backupKeyPath(mixedPath));

    const result = verifyBackupFiles(mixedPath);
    expect(result.ok).toBe(false);
    expect(result.checks.vault_entries).toBe(2);
    expect(result.checks.vault_decrypt).toBe(false);
    expect(result.error).toContain("Einträge");
  }, 30_000);

  test("rejects a key that cannot decrypt encrypted notes", () => {
    const notesPath = join(directory, "backup-notes.sqlite");
    const database = new Database(notesPath);
    database.exec("CREATE TABLE vault_entries (id TEXT PRIMARY KEY, secret_enc TEXT, notes_enc TEXT)");
    database.query("INSERT INTO vault_entries (id, notes_enc) VALUES (?, ?)").run(
      "note-entry",
      encryptSecret("restore-test-note")
    );
    database.close();
    writeFileSync(backupKeyPath(notesPath), `${Buffer.alloc(32, 7).toString("base64")}\n`, "utf8");

    const result = verifyBackupFiles(notesPath);
    expect(result.ok).toBe(false);
    expect(result.checks.vault_decrypt).toBe(false);
    expect(result.error).toContain("Notizen");
  }, 30_000);
});
