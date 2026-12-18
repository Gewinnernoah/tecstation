import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Runtime seed decryption must fail closed for anything that is not a v3 seed
 * bound to the owning user. Migration 8 converts legacy rows at startup, so a
 * plaintext or v1/v2 value at runtime indicates a restored/tampered row.
 */

const root = join(import.meta.dir, "..");
const directory = mkdtempSync(join(tmpdir(), "tec-totp-binding-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("TOTP seed binding", () => {
  test("accepts only v3 seeds bound to the owning user", () => {
    const secretsModule = pathToFileURL(join(root, "src", "server", "secrets.ts")).href;
    const script = `
      import { encryptSecret, encryptTotpSecret, decryptTotpSecret } from ${JSON.stringify(secretsModule)};
      const seed = "JBSWY3DPEHPK3PXP";
      const bound = encryptTotpSecret("user-a", seed);
      const unbound = encryptSecret(seed);
      const result = { boundPrefix: bound.startsWith("v3."), sameUser: null, otherUser: null, legacy: null, plaintext: null, empty: null };
      try { result.sameUser = decryptTotpSecret("user-a", bound); } catch (error) { result.sameUser = "error:" + error.message; }
      try { decryptTotpSecret("user-b", bound); } catch (error) { result.otherUser = String(error.message); }
      try { decryptTotpSecret("user-a", unbound); } catch (error) { result.legacy = String(error.message); }
      try { decryptTotpSecret("user-a", seed); } catch (error) { result.plaintext = String(error.message); }
      result.empty = decryptTotpSecret("user-a", "");
      console.log(JSON.stringify(result));
    `;

    const result = Bun.spawnSync({
      cmd: [process.execPath, "-e", script],
      cwd: root,
      env: {
        ...process.env,
        TEC_DATA_DIR: directory,
        TEC_VAULT_KEY: randomBytes(32).toString("base64"),
        TEC_BACKUP_PASSPHRASE: "totp-binding-passphrase-2026",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    expect(result.exitCode).toBe(0);
    expect(result.stderr.toString()).not.toContain("exception");
    const data = JSON.parse(result.stdout.toString().trim());

    expect(data.boundPrefix).toBe(true);
    expect(data.sameUser).toBe("JBSWY3DPEHPK3PXP");
    expect(data.otherUser).toBeTruthy();
    expect(data.legacy).toContain("nicht an den Benutzer gebunden");
    expect(data.plaintext).toContain("Klartext");
    expect(data.empty).toBe("");
  }, 30_000);
});
