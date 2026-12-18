import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The policy forces selected roles to enroll in TOTP 2FA. Existing accounts get
 * a per-user grace deadline instead of an immediate lockout; after the deadline
 * password sign-in is refused until they enroll or an admin resets the account.
 */

const root = join(import.meta.dir, "..");
const moduleUrl = (path: string) => pathToFileURL(join(root, "src", "server", path)).href;
const directory = mkdtempSync(join(import.meta.dir, "two-factor-policy-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("2FA role policy", () => {
  test("enforces the deadline, grants grace and clears it on enrollment", () => {
    const script = `
      import { db, q, saveSettingGroup } from ${JSON.stringify(moduleUrl("db.ts"))};
      import { authenticate, hashPassword, publicUser } from ${JSON.stringify(moduleUrl("auth.ts"))};
      import { ensureTwoFactorRequirement } from ${JSON.stringify(moduleUrl("two-factor-policy.ts"))};
      import { encryptTotpSecret } from ${JSON.stringify(moduleUrl("secrets.ts"))};

      const password = "Policy2026!";
      const hash = await hashPassword(password);
      const insert = (id, role) =>
        q("INSERT INTO users (id, username, display_name, role, password_hash, totp_enabled, created_at) VALUES (?,?,?,?,?,0,?)")
          .run(id, id, id, role, hash, Date.now());

      saveSettingGroup("security", { require_2fa_roles: ["admin"], require_2fa_grace_days: 0 });
      insert("policy-admin-expired", "admin");
      const blocked = await authenticate("policy-admin-expired", password, "127.0.0.1", "test");

      saveSettingGroup("security", { require_2fa_grace_days: 3 });
      insert("policy-admin-grace", "admin");
      const before = Date.now();
      const allowed = await authenticate("policy-admin-grace", password, "127.0.0.1", "test");
      const graceRow = q("SELECT totp_required_until FROM users WHERE id = 'policy-admin-grace'").get();

      insert("policy-teacher", "teacher");
      const teacher = await authenticate("policy-teacher", password, "127.0.0.1", "test");
      const teacherRow = q("SELECT totp_required_until FROM users WHERE id = 'policy-teacher'").get();

      // Enrolling clears a deadline that already expired.
      q("UPDATE users SET totp_enabled = 1, totp_secret = ? WHERE id = 'policy-admin-expired'")
        .run(encryptTotpSecret("policy-admin-expired", "JBSWY3DPEHPK3PXP"));
      const enrolled = await authenticate("policy-admin-expired", password, "127.0.0.1", "test");
      const enrolledRow = q("SELECT totp_required_until FROM users WHERE id = 'policy-admin-expired'").get();

      // Removing the role also removes the deadline.
      saveSettingGroup("security", { require_2fa_roles: [] });
      const cleared = ensureTwoFactorRequirement(q("SELECT * FROM users WHERE id = 'policy-admin-grace'").get());
      const clearedRow = q("SELECT totp_required_until FROM users WHERE id = 'policy-admin-grace'").get();

      const publicAccount = publicUser(q("SELECT * FROM users WHERE id = 'policy-teacher'").get());

      console.log(JSON.stringify({
        blocked: { ok: blocked.ok, locked: Boolean(blocked.locked), error: blocked.error },
        allowed: { ok: allowed.ok, hasSession: Boolean(allowed.ok && allowed.token) },
        grace: {
          deadline: graceRow.totp_required_until,
          withinWindow:
            graceRow.totp_required_until >= before + 3 * 86400000 - 5000 &&
            graceRow.totp_required_until <= Date.now() + 3 * 86400000 + 5000,
        },
        teacherDeadline: teacherRow.totp_required_until,
        teacherOk: teacher.ok,
        enrolled: { requires2fa: enrolled.ok && Boolean(enrolled.requires2fa), deadline: enrolledRow.totp_required_until },
        cleared: { returned: cleared, deadline: clearedRow.totp_required_until },
        publicField: publicAccount.two_factor_required_until,
      }));
      db.close();
    `;

    const result = Bun.spawnSync({
      cmd: [process.execPath, "-e", script],
      cwd: root,
      env: {
        ...process.env,
        TEC_DATA_DIR: directory,
        TEC_BACKUP_PASSPHRASE: "two-factor-policy-passphrase-2026",
        TEC_VAULT_KEY: "",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    expect(result.stderr.toString()).not.toContain("exception");
    expect(result.exitCode).toBe(0);
    const data = JSON.parse(result.stdout.toString().trim());

    expect(data.blocked.ok).toBe(false);
    expect(data.blocked.locked).toBe(true);
    expect(data.blocked.error).toContain("verpflichtend");
    expect(data.blocked.error).toContain("abgelaufen");

    expect(data.allowed.ok).toBe(true);
    expect(data.allowed.hasSession).toBe(true);
    expect(data.grace.withinWindow).toBe(true);

    expect(data.teacherOk).toBe(true);
    expect(data.teacherDeadline).toBeNull();

    expect(data.enrolled.requires2fa).toBe(true);
    expect(data.enrolled.deadline).toBeNull();

    expect(data.cleared.returned).toBeNull();
    expect(data.cleared.deadline).toBeNull();
    expect(data.publicField).toBeNull();
  });
});
