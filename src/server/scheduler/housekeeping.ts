import { existsSync, readdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { getSetting, now, q } from "../db";
import { config } from "../config";
import { log } from "../logger";

function collectReferencedFiles(): Set<string> {
  const referenced = new Set<string>();
  const add = (value: any) => {
    if (typeof value !== "string" || !value) return;
    const normalized = value.replace(/\\/g, "/").replace(/^\.\//, "");
    if (normalized.startsWith("uploads/")) referenced.add(normalized);
  };
  const addJson = (value: any) => {
    try {
      const parsed = typeof value === "string" ? JSON.parse(value) : value;
      if (Array.isArray(parsed)) parsed.forEach(add);
    } catch {
      /* malformed history must not stop retention */
    }
  };
  for (const row of q<any>("SELECT photo FROM items WHERE photo IS NOT NULL").all()) add(row.photo);
  for (const row of q<any>("SELECT photo FROM rooms WHERE photo IS NOT NULL").all()) add(row.photo);
  for (const row of q<any>("SELECT avatar_file FROM users WHERE avatar_file IS NOT NULL").all()) add(row.avatar_file);
  for (const row of q<any>("SELECT photo FROM maintenance_evidence WHERE photo IS NOT NULL").all()) add(row.photo);
  for (const row of q<any>("SELECT file FROM attachments WHERE file IS NOT NULL").all()) add(row.file);
  for (const row of q<any>("SELECT file FROM print_jobs WHERE file IS NOT NULL").all()) add(row.file);
  for (const row of q<any>("SELECT photo FROM event_logs WHERE photo IS NOT NULL").all()) add(row.photo);
  for (const row of q<any>("SELECT photos FROM repairs WHERE photos IS NOT NULL").all()) addJson(row.photos);
  for (const row of q<any>("SELECT photos FROM item_events WHERE photos IS NOT NULL").all()) addJson(row.photos);
  for (const row of q<any>("SELECT condition_photos_out, condition_photos_in FROM loan_items").all()) {
    addJson(row.condition_photos_out);
    addJson(row.condition_photos_in);
  }
  // Uploaded floor plans (and any future file references) live inside JSON
  // settings rather than a table column. Walk all settings recursively so
  // retention never deletes active files.
  const addDeep = (value: any, depth = 0) => {
    if (depth > 8 || value == null) return;
    if (typeof value === "string") {
      add(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((entry) => addDeep(entry, depth + 1));
      return;
    }
    if (typeof value === "object") Object.values(value).forEach((entry) => addDeep(entry, depth + 1));
  };
  for (const row of q<any>("SELECT value FROM settings").all()) {
    try {
      addDeep(typeof row.value === "string" ? JSON.parse(row.value) : row.value);
    } catch {
      /* ignore non-JSON settings */
    }
  }
  return referenced;
}

function pruneOrphanFiles(baseDir: string, prefix: string, cutoff: number, referenced: Set<string>) {
  let files = 0;
  let bytes = 0;
  if (!existsSync(baseDir)) return { files, bytes };
  const walk = (dir: string, rel: string) => {
    let entries: any[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, childRel);
        continue;
      }
      const key = `${prefix}/${childRel}`;
      if (referenced.has(key)) continue;
      try {
        const stat = statSync(full);
        if (stat.mtimeMs >= cutoff) continue;
        unlinkSync(full);
        files += 1;
        bytes += stat.size;
      } catch {
        /* skip locked or vanished files */
      }
    }
  };
  walk(baseDir, "");
  return { files, bytes };
}

/** Remove signature files left by older versions; signatures are no longer kept. */
function purgeLegacySignatures() {
  let files = 0;
  let bytes = 0;
  if (!existsSync(config.signatureDir)) return { files, bytes };
  const walk = (dir: string) => {
    let entries: any[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      try {
        const stat = statSync(full);
        unlinkSync(full);
        files += 1;
        bytes += stat.size;
      } catch {
        /* locked or vanished files are retried on the next pass */
      }
    }
  };
  walk(config.signatureDir);
  try {
    rmSync(config.signatureDir, { recursive: true, force: true });
  } catch {
    /* leftovers are retried on the next pass */
  }
  return { files, bytes };
}

export function housekeeping() {
  const ts = now();
  const retention = getSetting("retention") || {};
  const security = getSetting("security") || {};
  const days = (value: any, fallback: number) => Math.max(1, Number(value) || fallback);
  const readNotificationDays = days(retention.read_notifications_days, 60);
  const orphanDays = days(retention.orphan_uploads_days, 180);
  const importDays = days(retention.import_files_days, 365);
  const auditDays = days(security.audit_retention_days, 730);

  const sessions = q("DELETE FROM sessions WHERE revoked = 1 AND last_seen < ?").run(ts - 7 * 86400000);
  const challenges = q("DELETE FROM webauthn_challenges WHERE expires_at < ?").run(ts);
  const twoFactorChallenges = q("DELETE FROM two_factor_challenges WHERE expires_at < ? OR used = 1").run(ts);
  const oldNotifications = q("DELETE FROM notifications WHERE read = 1 AND user_id IS NOT NULL AND created_at < ?").run(ts - readNotificationDays * 86400000);
  q("DELETE FROM notification_reads WHERE notification_id NOT IN (SELECT id FROM notifications)").run();
  const oldLogins = q("DELETE FROM logins WHERE ts < ?").run(ts - 180 * 86400000);
  const oldAudit = q("DELETE FROM audit_log WHERE ts < ?").run(ts - auditDays * 86400000);
  const oldExternal = q("DELETE FROM external_notifications WHERE status != 'pending' AND created_at < ?").run(ts - 90 * 86400000);

  let orphan = { files: 0, bytes: 0 };
  try {
    const referenced = collectReferencedFiles();
    const cutoff = ts - orphanDays * 86400000;
    const uploads = pruneOrphanFiles(config.uploadDir, "uploads", cutoff, referenced);
    const legacySignatures = purgeLegacySignatures();
    orphan = { files: uploads.files + legacySignatures.files, bytes: uploads.bytes + legacySignatures.bytes };
  } catch (err: any) {
    log("warn", "retention upload cleanup failed", { error: String(err?.message || err) });
  }

  let importFiles = 0;
  let importBytes = 0;
  try {
    const importsDir = join(config.dataDir, "imports");
    if (existsSync(importsDir)) {
      const cutoff = ts - importDays * 86400000;
      for (const entry of readdirSync(importsDir, { withFileTypes: true }) as any[]) {
        if (entry.isDirectory()) continue;
        const full = join(importsDir, entry.name);
        try {
          const stat = statSync(full);
          if (stat.mtimeMs >= cutoff) continue;
          unlinkSync(full);
          importFiles += 1;
          importBytes += stat.size;
        } catch {
          /* skip locked files */
        }
      }
    }
  } catch (err: any) {
    log("warn", "retention import cleanup failed", { error: String(err?.message || err) });
  }

  return {
    sessions: sessions.changes,
    challenges: challenges.changes + twoFactorChallenges.changes,
    notifications: oldNotifications.changes,
    logins: oldLogins.changes,
    audit: oldAudit.changes,
    external: oldExternal.changes,
    orphan_files: orphan.files,
    orphan_bytes: orphan.bytes,
    import_files: importFiles,
    import_bytes: importBytes,
  };
}
