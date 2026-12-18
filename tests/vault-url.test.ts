import { describe, expect, test } from "bun:test";
import { sanitizeVaultUrl, stripUrlCredentials, validateVaultUrl } from "../src/server/vault-url";

describe("vault URLs", () => {
  test("rejects a URL with embedded username and password", () => {
    expect(validateVaultUrl("https://benutzer:geheim@example.org")).toEqual({
      url: null,
      error: "URL_CREDENTIALS",
    });
  });

  test("rejects a URL with only an embedded username", () => {
    expect(validateVaultUrl("https://benutzer@example.org")).toEqual({
      url: null,
      error: "URL_CREDENTIALS",
    });
  });

  test("accepts a normal HTTPS URL", () => {
    expect(validateVaultUrl("https://example.org/login")).toEqual({
      url: "https://example.org/login",
    });
  });

  test("removes credentials when displaying legacy entries", () => {
    expect(sanitizeVaultUrl("https://benutzer:geheim@example.org")).toBe("https://example.org/");
  });

  test("keeps path, query and fragment while removing legacy credentials", () => {
    expect(sanitizeVaultUrl("https://benutzer:geheim@example.org/pfad?x=1#teil")).toBe(
      "https://example.org/pfad?x=1#teil"
    );
  });

  test("rejects an encoded username embedded in the URL", () => {
    expect(validateVaultUrl("https://benutzer%40name:geheim@example.org")).toEqual({
      url: null,
      error: "URL_CREDENTIALS",
    });
  });

  test("only returns a cleaning result when credentials were present", () => {
    expect(stripUrlCredentials("https://example.org")).toBeNull();
    expect(stripUrlCredentials("https://benutzer:geheim@example.org/path")).toBe("https://example.org/path");
  });
});
