import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dir, "..");
const moduleUrl = (path: string) => pathToFileURL(join(root, "src", "server", path)).href;
const directory = mkdtempSync(join(import.meta.dir, "key-rotation-"));

afterAll(() => {
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can briefly lock test files; temp cleanup is best effort. */
  }
});

function run(script: string) {
  return Bun.spawnSync({
    cmd: [process.execPath, "-e", script],
    cwd: root,
    env: {
      ...process.env,
      TEC_DATA_DIR: directory,
      TEC_BACKUP_PASSPHRASE: "key-rotation-test-passphrase-2026",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
}

describe("key rotation", () => {
  test("re-encrypts vault values and TOTP seeds and keeps the old key readable", () => {
    const rotateScript = `
      import { db, q } from ${JSON.stringify(moduleUrl("db.ts"))};
      import { encryptVaultSecret, decryptVaultSecret, encryptTotpSecret, decryptTotpSecret, activeKeyId, retiredKeyIds, isEncryptedSecret } from ${JSON.stringify(moduleUrl("secrets.ts"))};
      import { rotateEncryptionKeys } from ${JSON.stringify(moduleUrl("key-rotation.ts"))};
      q("INSERT INTO vault_entries (id, name, category, secret_enc, notes_enc, created_at, updated_at) VALUES (?,?,?,?,?,?,?)").run(
        "rotate-entry", "Rotation", "external",
        encryptVaultSecret("rotate-entry", "secret_enc", "rotation-secret"),
        encryptVaultSecret("rotate-entry", "notes_enc", "rotation-note"),
        Date.now(), Date.now()
      );
      q("INSERT INTO users (id, username, display_name, role, password_hash, totp_secret, totp_enabled, created_at) VALUES (?,?,?,?,?,?,?,?)").run(
        "rotate-user", "rotate-user", "Rotate User", "admin", "x", encryptTotpSecret("rotate-user", "JBSWY3DPEHPK3PXP"), 1, Date.now()
      );
      const before = activeKeyId();
      const report = rotateEncryptionKeys(db);
      const row = q("SELECT secret_enc, notes_enc FROM vault_entries WHERE id = 'rotate-entry'").get();
      const user = q("SELECT totp_secret FROM users WHERE id = 'rotate-user'").get();
      console.log(JSON.stringify({
        before, report, after: activeKeyId(), retired: retiredKeyIds(),
        secret: decryptVaultSecret("rotate-entry", "secret_enc", row.secret_enc),
        note: decryptVaultSecret("rotate-entry", "notes_enc", row.notes_enc),
        totp: decryptTotpSecret("rotate-user", user.totp_secret),
        totpEncrypted: isEncryptedSecret(user.totp_secret),
        prefix: row.secret_enc.slice(0, 22)
      }));
      db.close();
    `;
    const rotated = run(rotateScript);
    expect(rotated.exitCode).toBe(0);
    const result = JSON.parse(rotated.stdout.toString().trim());
    expect(result.before).not.toBe(result.after);
    expect(result.report.old_key_id).toBe(result.before);
    expect(result.report.new_key_id).toBe(result.after);
    expect(result.report.vault_secrets).toBe(1);
    expect(result.report.vault_notes).toBe(1);
    expect(result.report.totp_seeds).toBe(1);
    expect(result.retired).toContain(result.before);
    expect(result.secret).toBe("rotation-secret");
    expect(result.note).toBe("rotation-note");
    expect(result.totp).toBe("JBSWY3DPEHPK3PXP");
    expect(result.totpEncrypted).toBe(true);
    expect(result.prefix).toStartWith(`v3.${result.after}.`);

    const readScript = `
      import { db, q } from ${JSON.stringify(moduleUrl("db.ts"))};
      import { decryptTotpSecret, decryptVaultSecret, activeKeyId, retiredKeyIds } from ${JSON.stringify(moduleUrl("secrets.ts"))};
      const row = q("SELECT secret_enc, notes_enc FROM vault_entries WHERE id = 'rotate-entry'").get();
      const user = q("SELECT totp_secret FROM users WHERE id = 'rotate-user'").get();
      console.log(JSON.stringify({
        active: activeKeyId(), retired: retiredKeyIds(),
        secret: decryptVaultSecret("rotate-entry", "secret_enc", row.secret_enc),
        note: decryptVaultSecret("rotate-entry", "notes_enc", row.notes_enc),
        totp: decryptTotpSecret("rotate-user", user.totp_secret)
      }));
      db.close();
    `;
    const read = run(readScript);
    expect(read.exitCode).toBe(0);
    const reread = JSON.parse(read.stdout.toString().trim());
    expect(reread.active).toBe(result.after);
    expect(reread.retired).toContain(result.before);
    expect(reread.secret).toBe("rotation-secret");
    expect(reread.note).toBe("rotation-note");
    expect(reread.totp).toBe("JBSWY3DPEHPK3PXP");
  }, 30_000);
});
