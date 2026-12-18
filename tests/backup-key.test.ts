import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import {
  copyVaultKeyTo,
  ensureVaultKey,
  isWrappedVaultKey,
  unwrapVaultKey,
  wrapVaultKey,
} from "../src/server/secrets";
import { protectLegacyBackupKeys } from "../src/server/backup-verification";

const directory = mkdtempSync(join(import.meta.dir, "backup-key-"));
const passphrase = "test-backup-passphrase-2026";
const originalPassphrase = process.env.TEC_BACKUP_PASSPHRASE;
const originalPassphraseFile = process.env.TEC_BACKUP_PASSPHRASE_FILE;

afterEach(() => {
  if (originalPassphrase === undefined)
    delete process.env.TEC_BACKUP_PASSPHRASE;
  else
    process.env.TEC_BACKUP_PASSPHRASE = originalPassphrase;
  if (originalPassphraseFile === undefined)
    delete process.env.TEC_BACKUP_PASSPHRASE_FILE;
  else
    process.env.TEC_BACKUP_PASSPHRASE_FILE = originalPassphraseFile;
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("encrypted backup key sidecar", () => {
  test("round-trips the vault key without exposing the plaintext key", () => {
    const key = randomBytes(32);
    const wrapped = wrapVaultKey(key, passphrase);

    expect(isWrappedVaultKey(wrapped)).toBe(true);
    expect(wrapped).not.toContain(key.toString("base64"));
    expect(unwrapVaultKey(wrapped, passphrase).equals(key)).toBe(true);
  });

  test("rejects a wrong passphrase and a tampered sidecar", () => {
    const wrapped = wrapVaultKey(randomBytes(32), passphrase);
    expect(() => unwrapVaultKey(wrapped, "wrong-backup-passphrase")).toThrow("Passphrase");

    const parts = wrapped.trim().split(".");
    parts[3] = `${parts[3]}A`;
    expect(() => unwrapVaultKey(parts.join("."), passphrase)).toThrow();
  });

  test("refuses to write a plaintext key sidecar without a passphrase", () => {
    delete process.env.TEC_BACKUP_PASSPHRASE;
    delete process.env.TEC_BACKUP_PASSPHRASE_FILE;
    expect(() => copyVaultKeyTo(join(directory, "backup.key"))).toThrow("TEC_BACKUP_PASSPHRASE");
  });

  test("copies the active key encrypted", () => {
    const destination = join(directory, "encrypted.key");
    copyVaultKeyTo(destination, passphrase);
    const raw = readFileSync(destination, "utf8");

    expect(isWrappedVaultKey(raw)).toBe(true);
    expect(unwrapVaultKey(raw, passphrase).equals(ensureVaultKey())).toBe(true);
  });

  test("encrypts legacy plaintext sidecars", () => {
    const legacyDirectory = join(directory, "legacy");
    const legacyPath = join(legacyDirectory, "old.key");
    mkdirSync(legacyDirectory, { recursive: true });
    const key = ensureVaultKey();
    writeFileSync(legacyPath, `${key.toString("base64")}\n`, { mode: 0o600 });
    process.env.TEC_BACKUP_PASSPHRASE = passphrase;

    expect(protectLegacyBackupKeys(legacyDirectory)).toEqual({ protected: 1, failed: 0 });
    const raw = readFileSync(legacyPath, "utf8");
    expect(isWrappedVaultKey(raw)).toBe(true);
    expect(unwrapVaultKey(raw, passphrase).equals(key)).toBe(true);
    expect(protectLegacyBackupKeys(legacyDirectory)).toEqual({ protected: 0, failed: 0 });
  });
});
