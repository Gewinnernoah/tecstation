import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { VAULT_UNLOCK_TTL_MS, grantVaultUnlock, hasVaultUnlock } from "../src/server/vault-unlock";

afterEach(() => setSystemTime());

describe("vault unlock window", () => {
  test("opens a short window only for the session that unlocked", () => {
    const before = Date.now();
    const expiresAt = grantVaultUnlock("session-a");
    expect(expiresAt).not.toBeNull();
    expect(expiresAt!).toBeGreaterThanOrEqual(before + VAULT_UNLOCK_TTL_MS);
    expect(hasVaultUnlock("session-a")).toBe(true);
    expect(hasVaultUnlock("session-b")).toBe(false);
    expect(hasVaultUnlock(null)).toBe(false);
    expect(grantVaultUnlock(null)).toBeNull();
  });

  test("refreshing extends the remaining window", () => {
    setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    const first = grantVaultUnlock("session-refresh")!;
    setSystemTime(new Date(Date.now() + 30_000));
    const second = grantVaultUnlock("session-refresh")!;
    expect(second).toBe(first + 30_000);
  });

  test("treats an elapsed window as locked", () => {
    setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    expect(grantVaultUnlock("session-expired")).not.toBeNull();
    setSystemTime(new Date(Date.now() + VAULT_UNLOCK_TTL_MS - 1));
    expect(hasVaultUnlock("session-expired")).toBe(true);
    setSystemTime(new Date(Date.now() + 1));
    expect(hasVaultUnlock("session-expired")).toBe(false);
  });
});
