import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { notify, now } from "../db";
import { config } from "../config";
import { log } from "../logger";
import { createBackupBundle, pruneBackups } from "../backup-bundle";
import { state } from "./state";

export function backupWarnings() {
  if (!config.backupPassphrase) {
    notify({
      role: "admin",
      kind: "backup.passphrase",
      title: "Backup-Passphrase fehlt",
      body: "Ohne TEC_BACKUP_PASSPHRASE enthalten Sicherungen keinen geschützten Vault-Schlüssel und sind nicht vollständig wiederherstellbar.",
      level: "warn",
      link: "/system-check",
      dedupeKey: "backup-passphrase-missing",
      dedupeHours: 24,
    });
    return "missing";
  }
  return "ok";
}

export async function dailyBackup() {
  if (now() - state.lastDailyBackup < 20 * 3600000) return "skipped";
  let newest = 0;
  try {
    for (const f of readdirSync(config.backupDir)) {
      if (!f.endsWith(".sqlite")) continue;
      const mtime = statSync(join(config.backupDir, f)).mtimeMs;
      if (mtime > newest) newest = mtime;
    }
  } catch {
    /* ignore */
  }
  if (now() - newest < 20 * 3600000) {
    state.lastDailyBackup = now();
    return "fresh";
  }

  const bundle = await createBackupBundle();
  const verification = bundle.verification;
  if (!verification.ok) {
    log("error", "automatic backup verification failed", {
      file: bundle.name,
      error: verification.error,
    });
  }
  state.lastDailyBackup = now();
  log("info", "automatic backup created", {
    file: bundle.name,
    verified: verification.ok,
    bundle_files: bundle.fileCount,
  });
  try {
    pruneBackups();
  } catch {
    /* ignore prune errors */
  }
  return verification.ok ? "created" : "created-unverified";
}
