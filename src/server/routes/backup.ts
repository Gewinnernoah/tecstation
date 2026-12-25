import { audit, requireAdmin } from "../db";
import { bad, GET, POST } from "../http";
import { log } from "../logger";
import { backupPassphraseStatus, config } from "../config";
import {
  getExternalBackupStatus,
  newestExternalArchive,
  runExternalRestoreDrill,
} from "../backup-external";

/** Run a full decrypt + restore verification against the newest external archive. */
POST("/api/admin/backup/external-drill", async (ctx) => {
  requireAdmin(ctx.user);
  if (!config.backupExternalDir) {
    throw bad(
      "Kein zweites Sicherungsziel konfiguriert. Bitte TEC_BACKUP_EXTERNAL_DIR auf einen Ordner (USB-Laufwerk, Netzlaufwerk oder Download-Ordner) setzen.",
      400,
      "EXTERNAL_NOT_CONFIGURED",
    );
  }
  const passphrase = backupPassphraseStatus();
  if (!passphrase.ok) {
    throw bad(`Externe Sicherung nicht möglich: ${passphrase.message}`, 400, "BACKUP_PASSPHRASE_MISSING");
  }
  const result = await runExternalRestoreDrill();
  audit(ctx.user.id, "backup.external_drill", "system", null, {
    archive: result.archive,
    ok: result.ok,
    error: result.error,
  }, ctx.ip);
  log(result.ok ? "info" : "warn", "external backup restore drill requested", {
    archive: result.archive,
    ok: result.ok,
    by: ctx.user.username,
  });
  return ctx.json({ ok: result.ok, result, external: getExternalBackupStatus() });
}, { adminOnly: true });

/** Download the newest encrypted external archive for offline storage. */
GET("/api/admin/backup/external/latest/download", async (ctx) => {
  requireAdmin(ctx.user);
  const archive = newestExternalArchive();
  if (!archive) {
    throw bad("Keine verschlüsselte externe Sicherung vorhanden.", 404, "EXTERNAL_ARCHIVE_NOT_FOUND");
  }
  const safeName = archive.name.replace(/[^A-Za-z0-9._-]/g, "_");
  audit(ctx.user.id, "backup.external_downloaded", "system", null, {
    archive: archive.name,
    size: archive.size,
  }, ctx.ip);
  log("info", "external backup archive downloaded", { archive: archive.name, by: ctx.user.username });
  return new Response(Bun.file(archive.path), {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${safeName}"`,
      "content-length": String(archive.size),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}, { adminOnly: true });
