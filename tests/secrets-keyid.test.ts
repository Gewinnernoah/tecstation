import { describe, expect, test } from "bun:test";
import { createCipheriv, randomBytes } from "node:crypto";
import {
  decryptSecretWithKey,
  decryptTotpSecretWithKey,
  decryptVaultSecretWithKey,
  encryptSecretWithKey,
  encryptTotpSecretWithKey,
  encryptVaultSecretWithKey,
  isEncryptedSecret,
  keyIdFor,
} from "../src/server/secrets";

function legacyV1(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${ciphertext.toString("base64url")}`;
}

describe("vault key IDs", () => {
  test("embeds a stable key ID and decrypts only with the matching key", () => {
    const key = randomBytes(32);
    const other = randomBytes(32);
    const payload = encryptSecretWithKey("key-id-test", key);

    expect(payload).toStartWith(`v2.${keyIdFor(key)}.`);
    expect(isEncryptedSecret(payload)).toBe(true);
    expect(decryptSecretWithKey(payload, key)).toBe("key-id-test");
    expect(() => decryptSecretWithKey(payload, other)).toThrow(/Key-ID/);
  });

  test("still reads legacy v1 ciphertexts", () => {
    const key = randomBytes(32);
    const payload = legacyV1("legacy-secret", key);

    expect(isEncryptedSecret(payload)).toBe(true);
    expect(decryptSecretWithKey(payload, key)).toBe("legacy-secret");
  });

  test("binds v3 ciphertext to entry ID and field name", () => {
    const key = randomBytes(32);
    const payload = encryptVaultSecretWithKey("entry-a", "secret_enc", "bound-secret", key);

    expect(payload).toStartWith(`v3.${keyIdFor(key)}.`);
    expect(decryptVaultSecretWithKey("entry-a", "secret_enc", payload, key)).toBe("bound-secret");
    expect(() => decryptVaultSecretWithKey("entry-b", "secret_enc", payload, key)).toThrow();
    expect(() => decryptVaultSecretWithKey("entry-a", "notes_enc", payload, key)).toThrow();
    expect(() => decryptSecretWithKey(payload, key)).toThrow(/Associated Data/);
  });

  test("still reads legacy v2 vault ciphertexts without associated data", () => {
    const key = randomBytes(32);
    const payload = encryptSecretWithKey("legacy-v2", key);

    expect(decryptVaultSecretWithKey("entry-a", "secret_enc", payload, key)).toBe("legacy-v2");
  });

  test("binds TOTP seeds to the user ID and rejects plaintext", () => {
    const key = randomBytes(32);
    const payload = encryptTotpSecretWithKey("user-a", "JBSWY3DPEHPK3PXP", key);

    expect(payload).toStartWith(`v3.${keyIdFor(key)}.`);
    expect(decryptTotpSecretWithKey("user-a", payload, key)).toBe("JBSWY3DPEHPK3PXP");
    expect(() => decryptTotpSecretWithKey("user-b", payload, key)).toThrow();
    expect(() => decryptTotpSecretWithKey("user-a", "JBSWY3DPEHPK3PXP", key)).toThrow(/Klartext/);
  });

  test("does not mistake a plaintext TOTP secret for ciphertext", () => {
    expect(isEncryptedSecret("JBSWY3DPEHPK3PXP")).toBe(false);
  });
});
