import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Database } from "bun:sqlite";

const directory = mkdtempSync(join(import.meta.dir, "vault-notes-"));
const databasePath = join(directory, "tecstation.sqlite");

function createLegacyDatabase() {
  const database = new Database(databasePath);
  database.exec(`
    CREATE TABLE vault_entries (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'external',
      username TEXT,
      secret_enc TEXT,
      url TEXT,
      notes TEXT,
      created_by TEXT,
      updated_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_revealed_at INTEGER,
      last_revealed_by TEXT,
      reveal_count INTEGER DEFAULT 0
    );
    INSERT INTO vault_entries (id, name, notes, created_at, updated_at)
    VALUES ('legacy-note', 'Testeintrag', 'vertrauliche Notiz', 1, 1);
  `);
  database.close();
}

createLegacyDatabase();

afterAll(() => {
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can briefly lock test files; temp cleanup is best effort. */
  }
});

describe("vault note encryption migration", () => {
  test("moves legacy plaintext notes into notes_enc", () => {
    const dbModule = pathToFileURL(join(import.meta.dir, "..", "src", "server", "db.ts")).href;
    const secretsModule = pathToFileURL(join(import.meta.dir, "..", "src", "server", "secrets.ts")).href;
    const script = `
      import { q } from ${JSON.stringify(dbModule)};
      import { decryptVaultSecret } from ${JSON.stringify(secretsModule)};
      const row = q("SELECT notes, notes_enc FROM vault_entries WHERE id = 'legacy-note'").get();
      console.log(JSON.stringify({
        notes: row?.notes ?? null,
        encrypted: row?.notes_enc ?? null,
        decrypted: row?.notes_enc ? decryptVaultSecret('legacy-note', 'notes_enc', row.notes_enc) : null
      }));
    `;
    const result = Bun.spawnSync({
      cmd: [process.execPath, "-e", script],
      cwd: join(import.meta.dir, ".."),
      env: { ...process.env, TEC_DATA_DIR: directory },
      stdout: "pipe",
      stderr: "pipe",
    });

    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout.toString().trim());
    expect(output.notes).toBeNull();
    expect(output.encrypted).toStartWith("v3.");
    expect(output.encrypted).not.toContain("vertrauliche Notiz");
    expect(output.decrypted).toBe("vertrauliche Notiz");
  }, 30_000);
});
