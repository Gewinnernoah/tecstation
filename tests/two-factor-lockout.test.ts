import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Second-factor failures must be counted per account, not per challenge:
 * otherwise every new password login hands out a fresh budget and the
 * challenge-local limit protects nothing. A short account lockout closes that
 * gap and is cleared by a successful login or an admin unlock.
 */

const root = join(import.meta.dir, "..");
const moduleUrl = (path: string) => pathToFileURL(join(root, "src", "server", path)).href;
const directory = mkdtempSync(join(import.meta.dir, "two-factor-lockout-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("2FA account lockout", () => {
  test("locks the account after repeated wrong codes across challenges", () => {
    const script = `
      import { db, q, saveSettingGroup } from ${JSON.stringify(moduleUrl("db.ts"))};
      import {
        authenticate,
        createTwoFactorChallenge,
        hashPassword,
        verifyTwoFactorChallenge,
      } from ${JSON.stringify(moduleUrl("auth.ts"))};
      import { encryptTotpSecretWithKey } from ${JSON.stringify(moduleUrl("secrets.ts"))};
      import { generateRecoveryCodes, hashRecoveryCode } from ${JSON.stringify(moduleUrl("totp.ts"))};

      const password = "Lockout2026!";
      const recovery = generateRecoveryCodes(1);
      q("INSERT INTO users (id, username, display_name, role, password_hash, totp_secret, totp_enabled, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .run(
          "lock-user",
          "lock-user",
          "Lock User",
          "admin",
          await hashPassword(password),
          // Unreadable seed: every TOTP code fails, so only recovery codes work.
          encryptTotpSecretWithKey("lock-user", "JBSWY3DPEHPK3PXP", Buffer.alloc(32, 5)),
          1,
          Date.now()
        );
      q("INSERT INTO user_recovery_codes (id, user_id, code_hash, created_at) VALUES (?,?,?,?)")
        .run("lock-recovery", "lock-user", hashRecoveryCode(recovery.plain[0]), Date.now());
      saveSettingGroup("security", { max_failed_logins: 3, lockout_minutes: 1 });

      const first = await authenticate("lock-user", password, "127.0.0.1", "test");
      const attempts = [];
      for (let i = 0; i < 3; i++) {
        const result = verifyTwoFactorChallenge(first.challengeToken, "000000", "127.0.0.1", "test");
        attempts.push({ ok: result.ok, locked: Boolean(result.locked), error: result.error });
      }

      const lockedUser = q("SELECT totp_failed_attempts, totp_locked_until FROM users WHERE id = 'lock-user'").get();
      const openChallenges = q("SELECT count(*) AS c FROM two_factor_challenges WHERE user_id = 'lock-user'").get().c;
      // A correct password must not hand out a new challenge during the lock.
      const blocked = await authenticate("lock-user", password, "127.0.0.1", "test");

      q("UPDATE users SET totp_locked_until = ? WHERE id = 'lock-user'").run(Date.now() - 1);
      const afterExpiry = await authenticate("lock-user", password, "127.0.0.1", "test");
      const recovered = verifyTwoFactorChallenge(afterExpiry.challengeToken, recovery.plain[0], "127.0.0.1", "test");
      const cleared = q("SELECT totp_failed_attempts, totp_locked_until FROM users WHERE id = 'lock-user'").get();

      console.log(JSON.stringify({
        firstRequires2fa: first.ok && Boolean(first.requires2fa),
        attempts,
        locked: lockedUser.totp_locked_until > Date.now(),
        counterReset: lockedUser.totp_failed_attempts === 0,
        challengesDeleted: openChallenges === 0,
        blocked: { ok: blocked.ok, locked: Boolean(blocked.locked), error: blocked.error },
        afterExpiryRequires2fa: afterExpiry.ok && Boolean(afterExpiry.requires2fa),
        recoveryOk: recovered.ok,
        cleared,
      }));
      db.close();
    `;

    const result = Bun.spawnSync({
      cmd: [process.execPath, "-e", script],
      cwd: root,
      env: {
        ...process.env,
        TEC_DATA_DIR: directory,
        TEC_BACKUP_PASSPHRASE: "two-factor-lockout-passphrase-2026",
        TEC_VAULT_KEY: "",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    expect(result.stderr.toString()).not.toContain("exception");
    expect(result.exitCode).toBe(0);
    const data = JSON.parse(result.stdout.toString().trim());

    expect(data.firstRequires2fa).toBe(true);
    expect(data.attempts[0]).toMatchObject({ ok: false, locked: false });
    expect(data.attempts[1]).toMatchObject({ ok: false, locked: false });
    expect(data.attempts[2]).toMatchObject({ ok: false, locked: true });
    expect(data.attempts[2].error).toContain("gesperrt");
    expect(data.locked).toBe(true);
    expect(data.counterReset).toBe(true);
    expect(data.challengesDeleted).toBe(true);
    expect(data.blocked).toMatchObject({ ok: false, locked: true });
    expect(data.blocked.error).toContain("gesperrt");
    expect(data.afterExpiryRequires2fa).toBe(true);
    expect(data.recoveryOk).toBe(true);
    expect(data.cleared.totp_locked_until).toBeNull();
    expect(data.cleared.totp_failed_attempts).toBe(0);
  });
});
