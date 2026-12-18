import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The login must not fail when the stored TOTP seed cannot be decrypted (for
 * example after restoring a database without its matching key sidecar, or a
 * corrupted ciphertext). Recovery codes are hashed independently of the seed,
 * so they have to keep working. These cases run in their own data directory
 * because the vault key and its keyring are resolved per process.
 */

const root = join(import.meta.dir, "..");
const moduleUrl = (path: string) => pathToFileURL(join(root, "src", "server", path)).href;
const directories: string[] = [];

afterAll(() => {
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
});

function runRecoveryLogin(seedExpression: string) {
  const directory = mkdtempSync(join(import.meta.dir, "two-factor-recovery-"));
  directories.push(directory);

  const script = `
    import { db, q } from ${JSON.stringify(moduleUrl("db.ts"))};
    import { createTwoFactorChallenge, verifyTwoFactorChallenge } from ${JSON.stringify(moduleUrl("auth.ts"))};
    import { encryptTotpSecret, encryptTotpSecretWithKey } from ${JSON.stringify(moduleUrl("secrets.ts"))};
    import { currentTotpStep, generateRecoveryCodes, hashRecoveryCode, totpForStep } from ${JSON.stringify(moduleUrl("totp.ts"))};

    const seed = "JBSWY3DPEHPK3PXP";
    const seedCipher = ${seedExpression};
    const recovery = generateRecoveryCodes(1);
    q("INSERT INTO users (id, username, display_name, role, password_hash, totp_secret, totp_enabled, created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run("recovery-user", "recovery-user", "Recovery User", "admin", "x", seedCipher, 1, Date.now());
    q("INSERT INTO user_recovery_codes (id, user_id, code_hash, created_at) VALUES (?,?,?,?)")
      .run("recovery-code", "recovery-user", hashRecoveryCode(recovery.plain[0]), Date.now());

    // A correct code from the real seed must fail; that proves the seed itself
    // is unreadable, so a passing recovery login cannot have used TOTP.
    const totpAttempt = verifyTwoFactorChallenge(
      createTwoFactorChallenge("recovery-user").token,
      totpForStep(seed, currentTotpStep()),
      "127.0.0.1",
      "test-agent"
    );

    const recovered = verifyTwoFactorChallenge(
      createTwoFactorChallenge("recovery-user").token,
      recovery.plain[0],
      "127.0.0.1",
      "test-agent"
    );
    const session = recovered.ok
      ? q("SELECT id FROM sessions WHERE id = ?").get(recovered.sessionId)
      : null;
    const login = q("SELECT method FROM logins WHERE user_id = 'recovery-user' ORDER BY ts DESC, rowid DESC LIMIT 1").get();

    // Recovery codes stay one-time even when the TOTP seed is broken.
    const replay = verifyTwoFactorChallenge(
      createTwoFactorChallenge("recovery-user").token,
      recovery.plain[0],
      "127.0.0.1",
      "test-agent"
    );

    console.log(JSON.stringify({
      totpAttemptOk: totpAttempt.ok,
      recoveredOk: recovered.ok,
      hasSession: Boolean(session),
      method: login?.method ?? null,
      replayOk: replay.ok
    }));
    db.close();
  `;

  const result = Bun.spawnSync({
    cmd: [process.execPath, "-e", script],
    cwd: root,
    env: {
      ...process.env,
      TEC_DATA_DIR: directory,
      TEC_BACKUP_PASSPHRASE: "two-factor-recovery-passphrase-2026",
      TEC_VAULT_KEY: "",
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function expectRecoveryLogin(seedExpression: string) {
  const run = runRecoveryLogin(seedExpression);
  expect(run.stderr).toContain("TOTP seed could not be decrypted");
  expect(run.exitCode).toBe(0);
  const data = JSON.parse(run.stdout.trim());
  expect(data.totpAttemptOk).toBe(false);
  expect(data.recoveredOk).toBe(true);
  expect(data.hasSession).toBe(true);
  expect(data.method).toBe("password+recovery");
  expect(data.replayOk).toBe(false);
}

describe("2FA login with an unusable TOTP seed", () => {
  test("accepts a recovery code when the seed's key is missing from the keyring", () => {
    expectRecoveryLogin("encryptTotpSecretWithKey('recovery-user', seed, Buffer.alloc(32, 7))");
  });

  test("accepts a recovery code when the seed fails GCM authentication", () => {
    expectRecoveryLogin(`(() => {
      const parts = encryptTotpSecret('recovery-user', seed).split(".");
      parts[3] = Buffer.alloc(16, 1).toString("base64url");
      return parts.join(".");
    })()`);
  });

  test("rejects a planted plaintext seed and still accepts a recovery code", () => {
    // A plaintext seed is what an attacker with database write access would
    // plant to bypass 2FA; it must never verify a TOTP code.
    expectRecoveryLogin(`"JBSWY3DPEHPK3PXP"`);
  });
});
