import { describe, expect, test } from "bun:test";
import { assertFreshUpdate } from "../src/server/concurrency";

describe("optimistic concurrency", () => {
  test("keeps older clients compatible when no version is sent", () => {
    expect(() => assertFreshUpdate({}, 100)).not.toThrow();
    expect(() => assertFreshUpdate({ updated_at: null }, 100)).not.toThrow();
    expect(() => assertFreshUpdate({ updated_at: "" }, 100)).not.toThrow();
  });

  test("accepts the loaded version as a number or string", () => {
    expect(() => assertFreshUpdate({ updated_at: 100 }, 100)).not.toThrow();
    expect(() => assertFreshUpdate({ updated_at: "100" }, 100)).not.toThrow();
    expect(() => assertFreshUpdate({ version: 100 }, 100)).not.toThrow();
  });

  test("rejects a stale version with a visible conflict error", () => {
    try {
      assertFreshUpdate({ updated_at: 99 }, 100, "Der Passwort-Eintrag");
      throw new Error("expected a conflict");
    } catch (error: any) {
      expect(error.status).toBe(409);
      expect(error.code).toBe("STALE_UPDATE");
      expect(error.message).toContain("Passwort-Eintrag");
      expect(error.details).toEqual({ current_updated_at: 100 });
    }
  });
});
