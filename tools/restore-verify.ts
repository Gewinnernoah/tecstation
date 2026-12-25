/**
 * Internal helper for tools/restore-backup.ts and the external backup drill.
 *
 * It opens TEC_DATA_DIR as the live data directory, applies all migrations and
 * verifies that every encrypted vault value and TOTP seed decrypts with the
 * staged key. It also validates restored extension folders in TEC_PLUGIN_DIR
 * (set by the caller to the staging plugins folder). This process is
 * deliberately separate so a failed migration cannot damage the running data
 * directory.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateBackupPluginDirectory, type BackupPluginInfo } from "../src/server/backup-plugins";
import { verifyDatabaseContents } from "../src/server/backup-verification";
import { config } from "../src/server/config";
import { db } from "../src/server/db";
import { parseVaultKey } from "../src/server/secrets";

function main() {
  const key = parseVaultKey(readFileSync(join(config.dataDir, "vault.key"), "utf8"));
  const integrity = db.query("PRAGMA integrity_check").all() as Record<string, unknown>[];
  const integrityOk =
    integrity.length > 0 &&
    integrity.every((row) => String(Object.values(row)[0] ?? "").toLowerCase() === "ok");
  const foreignKeyViolations = (db.query("PRAGMA foreign_key_check").all() as unknown[]).length;

  const content = verifyDatabaseContents(db, key);
  const plaintextNotes = db.query("SELECT count(*) AS c FROM vault_entries WHERE notes IS NOT NULL AND notes != ''").get() as { c?: number } | null;

  let plugins: BackupPluginInfo[] = [];
  let pluginError: string | null = null;
  try {
    plugins = validateBackupPluginDirectory(config.pluginsDir);
  } catch (error: any) {
    pluginError = String(error?.message || error);
  }

  const result = {
    ok:
      integrityOk &&
      foreignKeyViolations === 0 &&
      content.failures.length === 0 &&
      Number(plaintextNotes?.c || 0) === 0 &&
      !pluginError,
    entries: content.vault_entries,
    decrypted: content.vault_values_checked,
    totp_seeds: content.totp_seeds_checked,
    failures: content.failures.slice(0, 10),
    failure_count: content.failures.length,
    plaintext_notes: Number(plaintextNotes?.c || 0),
    integrity: integrityOk,
    foreign_key_violations: foreignKeyViolations,
    plugins: plugins.length,
    plugins_ok: !pluginError,
    plugin_error: pluginError,
  };

  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {
    /* closing the database below is still the important part */
  }
  db.close();
  console.log(JSON.stringify(result));
  process.exit(result.ok ? 0 : 1);
}

try {
  main();
} catch (error: any) {
  console.error(JSON.stringify({ ok: false, error: String(error?.stack || error?.message || error) }));
  process.exit(1);
}
