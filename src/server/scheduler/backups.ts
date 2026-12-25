import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { notify, now } from "../db";
import { backupPassphraseStatus, config } from "../config";
import { log } from "../logger";
import { backupKeyPath } from "../backup-verification";
import { createBackupBundle, pruneBackups } from "../backup-bundle";
import { hasExternalArchiveFor, mirrorBackupBundle } from "../backup-external";
import { state } from "./state";

/**
 * True when the backup verification failed only because no passphrase is
 * configured and therefore no key sidecar exists. The database itself is
 * intact; the backup is still reported as unverified by the system check.
 */
export function backupVerificationOnlyMissingKey(verification: any): boolean {
  const status = backupPassphraseStatus();
  if (status.ok || status.reason !== "missing") return false;
  const checks = verification?.checks || {};
  return (
    checks.backup_exists === true &&
    checks.integrity === true &&
    checks.foreign_keys === true &&
    checks.key_exists === false
  );
}

export function backupWarnings() {
  const status = backupPassphraseStatus();
  if (!status.ok) {
    notify({
      role: "admin",
      kind: "backup.passphrase",
      title: "Backup-Passphrase fehlt",
      body: `${status.message} Ohne gültige Backup-Passphrase enthalten Sicherungen keinen geschützten Vault-Schlüssel und sind nicht vollständig wiederherstellbar.`,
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
  let newestPath = "";
  try {
    for (const f of readdirSync(config.backupDir)) {
      if (!f.endsWith(".sqlite")) continue;
      const path = join(config.backupDir, f);
      const mtime = statSync(path).mtimeMs;
      if (mtime > newest) {
        newest = mtime;
        newestPath = path;
      }
    }
  } catch {
    /* ignore */
  }
  const passphraseUsable = backupPassphraseStatus().ok;
  const newestHasKey = newestPath ? existsSync(backupKeyPath(newestPath)) : false;
  // A recent backup without a key sidecar does not count as fresh once a
  // usable passphrase is configured: add a new restorable backup right away.
  if (now() - newest < 20 * 3600000 && (!passphraseUsable || newestHasKey)) {
    state.lastDailyBackup = now();
    // A newly configured second target or a missed mirror is filled from the
    // fresh local bundle without waiting for a new daily backup.
    if (config.backupExternalDir && newestPath && !hasExternalArchiveFor(newestPath)) {
      try {
        await mirrorBackupBundle(newestPath);
      } catch (error) {
        log("error", "automatic external backup mirror failed", { error: String((error as any)?.message || error) });
      }
    }
    return "fresh";
  }

  const bundle = await createBackupBundle();
  const verification = bundle.verification;
  if (!verification.ok) {
    if (backupVerificationOnlyMissingKey(verification)) {
      log("warn", "automatic backup created without key sidecar", {
        file: bundle.name,
        reason: verification.error,
      });
    } else {
      log("error", "automatic backup verification failed", {
        file: bundle.name,
        error: verification.error,
      });
    }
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
