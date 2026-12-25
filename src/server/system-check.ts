import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { backupPassphraseFileIssue, config } from "./config";
import { databaseHealth, db, getSetting, now, q } from "./db";
import { getMigrationStatus } from "./migrations";
import { getBackupVerification } from "./backup-verification";
import { getSchedulerStatus } from "./scheduler";
import { getKeyringStatus } from "./secrets";
import { getUpdateSettings, isServiceSupervised, readUpdateStatus, updateConfigurationIssues, updateKeyFingerprint } from "./update-format";
import { pluginStatus } from "./plugins";
import { pluginNotificationChannels } from "./plugin-notify";

export type SystemCheckStatus = "ok" | "warn" | "crit" | "info";
export type SystemCheckItem = {
  id: string;
  group: string;
  title: string;
  status: SystemCheckStatus;
  detail: string;
  link?: string;
};
export type SystemCheckResult = {
  generated_at: number;
  overall: SystemCheckStatus;
  counts: { ok: number; warn: number; crit: number; info: number };
  checks: SystemCheckItem[];
};

function latestSqliteBackup() {
  try {
    const files = readdirSync(config.backupDir)
      .filter((name) => name.endsWith(".sqlite"))
      .map((name) => {
        const stat = statSync(join(config.backupDir, name));
        return { name, at: stat.mtimeMs, size: stat.size };
      })
      .sort((a, b) => b.at - a.at);
    return files[0] || null;
  } catch {
    return null;
  }
}

/** Build the status list shown on the Systemcheck page and backup traffic light. */
export async function runSystemCheck(): Promise<SystemCheckResult> {
  const ts = now();
  const checks: SystemCheckItem[] = [];
  const add = (item: SystemCheckItem) => checks.push(item);

  let passphrase = false;
  let passphraseError = "";
  try {
    passphrase = Boolean(config.backupPassphrase);
  } catch (error: any) {
    passphraseError = String(error?.message || error);
  }
  const passphraseFileIssue = backupPassphraseFileIssue();
  add({
    id: "backup-passphrase",
    group: "Sicherung",
    title: "Backup-Passphrase",
    status: passphrase && !passphraseError && !passphraseFileIssue ? "ok" : "warn",
    detail: passphraseError
      ? `Passphrase-Datei konnte nicht gelesen werden: ${passphraseError}`
      : passphraseFileIssue
        ? passphraseFileIssue
        : passphrase
          ? `${config.backupPassphraseFile ? "TEC_BACKUP_PASSPHRASE_FILE" : "TEC_BACKUP_PASSPHRASE"} ist gesetzt. Schlüsseldateien in Sicherungen sind geschützt.`
          : "Keine Backup-Passphrase gesetzt (TEC_BACKUP_PASSPHRASE oder TEC_BACKUP_PASSPHRASE_FILE). Neue Sicherungen sind dadurch nicht vollständig wiederherstellbar.",
    link: "/admin/diagnostics",
  });

  const latest = latestSqliteBackup();
  if (!latest) {
    add({
      id: "backup-latest",
      group: "Sicherung",
      title: "Letzte Sicherung",
      status: "crit",
      detail: "Noch keine Sicherung erstellt. Unter „Diagnose & Wartung“ mit „Jetzt sichern“ eine Sicherung anlegen.",
      link: "/admin/diagnostics",
    });
  } else {
    const ageHours = (ts - latest.at) / 3600000;
    add({
      id: "backup-latest",
      group: "Sicherung",
      title: "Letzte Sicherung",
      status: ageHours > 168 ? "crit" : ageHours > 48 ? "warn" : "ok",
      detail: `${latest.name} · ${Math.round(ageHours)} Stunden alt`,
      link: "/admin/diagnostics",
    });
  }

  let verification: any = null;
  try {
    verification = await getBackupVerification();
  } catch (error: any) {
    verification = { ok: false, error: String(error?.message || error), checked_at: ts };
  }
  const vchecks = verification?.checks || {};
  const missingKeyOnly = Boolean(
    verification &&
      !verification.ok &&
      vchecks.backup_exists &&
      vchecks.integrity &&
      vchecks.foreign_keys &&
      vchecks.key_exists === false &&
      !passphrase &&
      !passphraseError &&
      !passphraseFileIssue,
  );
  add({
    id: "backup-verification",
    group: "Sicherung",
    title: "Wiederherstellungsprüfung",
    status: !verification?.backup && !latest ? "crit" : verification?.ok ? "ok" : missingKeyOnly ? "warn" : "crit",
    detail: verification?.ok
      ? `Erfolgreich geprüft${verification.checked_at ? ` · ${new Date(verification.checked_at).toLocaleString("de-DE")}` : ""}`
      : missingKeyOnly
        ? "Die Sicherung enthält keine Schlüsseldatei, weil keine Backup-Passphrase gesetzt ist. Die Datenbank ist gesichert; für eine vollständige Wiederherstellung inklusive Passwort-Tresor eine Backup-Passphrase setzen."
        : verification?.error || "Die letzte Sicherung konnte nicht geprüft werden.",
    link: "/admin/diagnostics",
  });

  let keyringOk = false;
  let keyDetail = "Vault-Schlüsselring konnte nicht gelesen werden.";
  try {
    const keyring = getKeyringStatus();
    keyringOk = Boolean(keyring?.active_id) && existsSync(join(config.dataDir, "vault.key"));
    keyDetail = keyringOk ? `Aktive Schlüssel-ID ${keyring.active_id} · ${keyring.keys?.length || 1} Schlüssel` : keyDetail;
  } catch (error: any) {
    keyDetail = String(error?.message || error);
  }
  add({
    id: "vault-key",
    group: "Sicherheit",
    title: "Schlüssel für den Passwort-Tresor",
    status: keyringOk ? "ok" : "crit",
    detail: keyDetail,
    link: "/admin/diagnostics",
  });

  const runtimeIssues: string[] = [];
  if (config.vaultKeyFromEnv)
    runtimeIssues.push("TEC_VAULT_KEY ist gesetzt. Im Normalbetrieb muss die Variable leer sein, sonst wird der Dateischlüssel data/vault.key ignoriert.");
  const runtimeDetail = [
    ...runtimeIssues,
    config.isProduction ? "NODE_ENV=production ist gesetzt." : "NODE_ENV=production ist nicht gesetzt (Entwicklungsmodus).",
    `SQLite synchronous: ${config.sqliteSynchronous}`,
    `Bind: ${config.host} · Trust-Proxy ${config.trustProxy ? "aktiv" : "inaktiv"}`,
  ].join(" · ");
  add({
    id: "runtime-config",
    group: "Sicherheit",
    title: "Produktionskonfiguration",
    status: runtimeIssues.length ? "warn" : config.isProduction ? "ok" : "info",
    detail: runtimeDetail,
    link: "/admin/diagnostics",
  });

  const updateSettings = getUpdateSettings();
  const updateIssues = updateConfigurationIssues();
  const updateStatus = readUpdateStatus(config.dataDir);
  const updateConfigured = Boolean(updateSettings.url);
  const retryHint =
    updateStatus.failed_version && updateStatus.last_update?.to_version === updateStatus.failed_version
      ? ' Automatischer Wiederholungsversuch ist gesperrt; neue Version veröffentlichen oder "bun run update -- retry" ausführen.'
      : "";
  let updateLevel: SystemCheckStatus = "info";
  let updateDetail = "";
  if (updateStatus.pending) {
    updateLevel = "warn";
    updateDetail = `Update ${updateStatus.pending.from_version} → ${updateStatus.pending.to_version} ist ausstehend (Phase ${updateStatus.pending.phase}). Dienst starten, mit "bun run update -- finalize" abschließen oder Rollback ausführen.`;
  } else if (updateIssues.length) {
    updateLevel = "warn";
    updateDetail = updateIssues.join(" · ");
  } else if (updateStatus.last_check_error) {
    updateLevel = "warn";
    updateDetail = `Letzte Update-Prüfung fehlgeschlagen: ${updateStatus.last_check_error}`;
  } else if (updateStatus.last_update?.rolled_back) {
    updateLevel = "crit";
    updateDetail = `Letztes Update auf Version ${updateStatus.last_update.to_version} wurde zurückgerollt: ${updateStatus.last_update.error || "ohne Fehlermeldung"}. Version ${updateStatus.last_update.from_version} ist wieder aktiv.${retryHint}`;
  } else if (updateStatus.last_update && !updateStatus.last_update.ok && !updateStatus.last_update.rolled_back) {
    updateLevel = "warn";
    updateDetail = `Letztes Update auf Version ${updateStatus.last_update.to_version} ist fehlgeschlagen: ${updateStatus.last_update.error || "ohne Fehlermeldung"}.${retryHint}`;
  } else if (!updateConfigured && !updateSettings.auto) {
    updateLevel = "info";
    updateDetail = "Automatische Updates sind nicht konfiguriert (TEC_UPDATE_URL und TEC_UPDATE_PUBLIC_KEY fehlen). Updates erfolgen manuell nach BETRIEB.md.";
  } else if (!updateSettings.auto) {
    updateLevel = updateStatus.last_update?.ok ? "ok" : "info";
    updateDetail = `Update-Prüfung ist konfiguriert (Schlüssel ${updateKeyFingerprint(updateSettings.publicKey)}), automatische Installation ist aus (TEC_UPDATE_AUTO nicht gesetzt).`;
  } else if (!isServiceSupervised()) {
    updateLevel = "warn";
    updateDetail =
      'Automatische Updates sind eingeschaltet (TEC_UPDATE_AUTO), aber der Server läuft nicht unter dem Dienst-Wrapper "bun run service". Es werden keine Updates automatisch eingespielt; den Dienst auf tools/service.ts umstellen.';
  } else if (updateStatus.last_update?.ok) {
    updateLevel = "ok";
    updateDetail = `Automatische Updates aktiv (Fenster ${updateSettings.window}) · zuletzt ${updateStatus.last_update.from_version} → ${updateStatus.last_update.to_version} erfolgreich am ${new Date(updateStatus.last_success_at || updateStatus.last_update.at).toLocaleString("de-DE")}.`;
  } else if (updateStatus.checked_at) {
    updateLevel = "ok";
    updateDetail = `Automatische Updates aktiv (Fenster ${updateSettings.window}) · zuletzt geprüft am ${new Date(updateStatus.checked_at).toLocaleString("de-DE")} · verfügbar: ${updateStatus.latest_version || "unbekannt"}.`;
  } else {
    updateLevel = "info";
    updateDetail = `Automatische Updates sind aktiv (Fenster ${updateSettings.window}, Dienst-Wrapper bun run service), aber es liegt noch keine Update-Prüfung vor.`;
  }
  add({
    id: "auto-update",
    group: "Betrieb",
    title: "Automatische Updates",
    status: updateLevel,
    detail: updateDetail,
    link: "/admin/diagnostics",
  });

  try {
    const plugins = pluginStatus();
    const pluginProblems = [
      ...plugins.load_errors.map((entry) => `Ladefehler ${entry.id}: ${entry.error}`),
      ...plugins.failed_packages.slice(0, 3).map((entry) => `${entry.file}: ${entry.error}`),
    ];
    add({
      id: "plugins",
      group: "Betrieb",
      title: "Erweiterungen",
      status: pluginProblems.length ? "warn" : plugins.active.length ? "ok" : "info",
      detail: pluginProblems.length
        ? `${plugins.active.length} aktiv, aber ${pluginProblems.length} Problem(e): ${pluginProblems.join(" · ").slice(0, 420)}`
        : plugins.active.length
          ? `${plugins.active.length} Erweiterung(en) aktiv: ${plugins.active.map((plugin) => plugin.name).join(", ")}. Neue Erweiterungen unter Einstellungen → Erweiterungen hochladen.`
          : "Keine Erweiterungen installiert. Neue Erweiterungen unter Einstellungen → Erweiterungen hochladen.",
      link: "/admin/settings?tab=plugins",
    });
  } catch (error: any) {
    add({
      id: "plugins",
      group: "Betrieb",
      title: "Erweiterungen",
      status: "warn",
      detail: `Plugin-Status konnte nicht gelesen werden: ${String(error?.message || error)}`,
      link: "/admin/settings?tab=plugins",
    });
  }

  const security = getSetting("security") || {};
  const requiredRoles = Array.isArray(security.require_2fa_roles)
    ? security.require_2fa_roles.map((role: any) => String(role))
    : [];
  const activeAdmins = Number(q<any>("SELECT count(*) AS c FROM users WHERE role = 'admin' AND active = 1").get()?.c || 0);
  const unenrolledPrivileged = Number(
    q<any>(
      `SELECT count(*) AS c FROM users u
       WHERE u.active = 1 AND u.role IN ('admin','staff') AND u.totp_enabled = 0
         AND NOT EXISTS (SELECT 1 FROM webauthn_credentials w WHERE w.user_id = u.id)`,
    ).get()?.c || 0,
  );
  const policyIssues: string[] = [];
  const missingRoles = ["admin", "staff"].filter((role) => !requiredRoles.includes(role));
  if (missingRoles.length)
    policyIssues.push(`security.require_2fa_roles deckt ${missingRoles.join(" und ")} nicht ab`);
  if (activeAdmins < 2) policyIssues.push(`${activeAdmins} aktives Administratorkonto (mindestens 2 empfohlen)`);
  if (unenrolledPrivileged) policyIssues.push(`${unenrolledPrivileged} aktive Admin-/Staff-Konten ohne TOTP und ohne Passkey`);
  add({
    id: "admin-2fa",
    group: "Sicherheit",
    title: "2FA-Pflicht und Administratorkonten",
    status: policyIssues.length ? "info" : "ok",
    detail: policyIssues.length
      ? `${policyIssues.join(" · ")}.`
      : `2FA-Pflicht aktiv für ${requiredRoles.join(", ")} · ${activeAdmins} aktive Administratorkonten · alle Admin-/Staff-Konten mit TOTP oder Passkey.`,
    link: "/admin/settings?tab=security",
  });

  const schema = getMigrationStatus(db);
  add({
    id: "migrations",
    group: "Datenbank",
    title: "Datenbankschema & Migrationen",
    status: schema.pending > 0 ? "crit" : "ok",
    detail: schema.pending > 0 ? `${schema.pending} Migration(en) ausstehend (v${schema.current} / v${schema.latest}).` : `Schema v${schema.current} / v${schema.latest} ist aktuell.`,
    link: "/admin/diagnostics",
  });

  let health = { ok: false, quick_check: "nicht geprüft", foreign_key_violations: 0, orphan_records: 0, orphan_relations: [] as { relation: string; count: number }[] };
  try {
    health = databaseHealth();
  } catch (error: any) {
    health = { ok: false, quick_check: String(error?.message || error), foreign_key_violations: 0, orphan_records: 0, orphan_relations: [] };
  }
  const orphanDetail = health.orphan_relations
    .slice(0, 3)
    .map((item) => `${item.relation} (${item.count})`)
    .join(", ");
  add({
    id: "database-integrity",
    group: "Datenbank",
    title: "Datenbank-Integrität",
    status: !health.ok ? "crit" : health.orphan_records > 0 ? "warn" : "ok",
    detail: !health.ok
      ? `SQLite-Prüfung fehlgeschlagen: ${health.quick_check}${health.foreign_key_violations ? ` · ${health.foreign_key_violations} Fremdschlüsselverletzungen` : ""}`
      : health.orphan_records > 0
        ? `SQLite-Prüfung bestanden, aber ${health.orphan_records} verwaiste Verweise: ${orphanDetail}${health.orphan_relations.length > 3 ? " …" : ""}`
        : `SQLite-Prüfung bestanden · Schema v${schema.current} · keine verwaisten Verweise.`,
    link: "/admin/diagnostics",
  });

  const scheduler = getSchedulerStatus();
  const failedTasks = (scheduler.tasks || []).filter((task: any) => !task.ok);
  add({
    id: "scheduler",
    group: "Betrieb",
    title: "Hintergrundaufgaben",
    status: failedTasks.length ? "warn" : "ok",
    detail: failedTasks.length
      ? `${failedTasks.length} Aufgabe(n) zuletzt fehlgeschlagen: ${failedTasks.map((task: any) => task.name).join(", ")}`
      : scheduler.running
        ? "Scheduler läuft gerade."
        : scheduler.last_tick
          ? "Scheduler aktiv, letzte Ausführung ohne Fehler."
          : "Scheduler startet nach dem Hochfahren.",
    link: "/admin/diagnostics",
  });

  try {
    const printers = q<any>("SELECT name, last_seen_at FROM printers ORDER BY name").all();
    const stalePrinters = printers.filter((p) => p.last_seen_at != null && p.last_seen_at < ts - 15 * 60000);
    const unseenPrinters = printers.filter((p) => p.last_seen_at == null);
    add({
      id: "printers",
      group: "3D-Druck",
      title: "Drucker-Verbindungen",
      status: stalePrinters.length ? "warn" : unseenPrinters.length ? "info" : "ok",
      detail: stalePrinters.length
        ? `${stalePrinters.length} Drucker ohne Lebenszeichen: ${stalePrinters.map((p) => p.name).join(", ")}`
        : unseenPrinters.length
          ? `${unseenPrinters.length} Drucker noch nicht verbunden: ${unseenPrinters.map((p) => p.name).join(", ")}`
          : "Alle Drucker melden sich regelmäßig.",
      link: "/prints?tab=printers",
    });
  } catch (error: any) {
    add({ id: "printers", group: "3D-Druck", title: "Drucker-Verbindungen", status: "info", detail: String(error?.message || error) });
  }

  const openOutages = q<any>("SELECT count(*) AS c FROM outages WHERE ended_at IS NULL").get()?.c || 0;
  add({
    id: "outages",
    group: "Netzwerk",
    title: "Offene Störungen",
    status: openOutages ? "crit" : "ok",
    detail: openOutages ? `${openOutages} aktive Netzwerkstörung(en) sind offen.` : "Keine offenen Störungen.",
    link: "/monitoring",
  });

  const lowConsumables = q<any>("SELECT count(*) AS c FROM consumables WHERE active = 1 AND qty <= min_qty").get()?.c || 0;
  const lowFilaments = q<any>("SELECT count(*) AS c FROM filaments WHERE active = 1 AND remaining_g <= low_g").get()?.c || 0;
  add({
    id: "stock",
    group: "Bestand",
    title: "Niedriger Bestand",
    status: lowConsumables + lowFilaments > 0 ? "info" : "ok",
    detail: `${lowConsumables} Verbrauchsmaterial(ien) und ${lowFilaments} Filamentrolle(n) unter Mindestbestand.`,
    link: "/inventory?tab=consumables",
  });

  const notifications = getSetting("notifications") || {};
  if (notifications.external_enabled) {
    const hasWebhook = Boolean(String(notifications.webhook_url || "").trim());
    const hasEmail = Boolean(
      notifications.email_enabled &&
        String(notifications.email_to || "").trim() &&
        String(notifications.smtp_host || "").trim()
    );
    add({
      id: "external-notifications",
      group: "Benachrichtigungen",
      title: "Externer Versand",
      status: hasWebhook || hasEmail ? "ok" : "warn",
      detail: hasWebhook || hasEmail
        ? `Aktiv · ${[hasWebhook ? "Webhook" : "", hasEmail ? "E-Mail" : ""].filter(Boolean).join(" + ")}`
        : "Externer Versand ist aktiviert, aber weder Webhook noch E-Mail sind vollständig konfiguriert. Konfiguration per CLI: bun run settings -- set notifications",
    });
    if (hasEmail) {
      const missingSmtpPassword = Boolean(notifications.smtp_user && !(process.env.TEC_SMTP_PASSWORD || process.env.TEC_SMTP_PASS));
      add({
        id: "smtp-password",
        group: "Benachrichtigungen",
        title: "SMTP-Zugangsdaten",
        status: missingSmtpPassword ? "warn" : "info",
        detail: missingSmtpPassword
          ? "SMTP-Benutzer ist gesetzt, aber die Umgebungsvariable TEC_SMTP_PASSWORD fehlt."
          : "SMTP-Passwort wird über die Umgebungsvariable TEC_SMTP_PASSWORD bereitgestellt (oder SMTP benötigt keine Anmeldung).",
      });
    }
  }

  try {
    const pluginChannels = pluginNotificationChannels();
    if (pluginChannels.length) {
      const activeLabels: string[] = [];
      const warnings: string[] = [];
      for (const channel of pluginChannels) {
        try {
          if (channel.isEnabled()) activeLabels.push(channel.label);
        } catch {
          /* ignore a failing channel status */
        }
        try {
          const warning = channel.warning ? channel.warning() : null;
          if (warning) warnings.push(`${channel.label}: ${warning}`);
        } catch {
          /* ignore a failing channel warning */
        }
      }
      add({
        id: "plugin-notification-channels",
        group: "Benachrichtigungen",
        title: "Erweiterungskanäle",
        status: warnings.length ? "warn" : activeLabels.length ? "ok" : "info",
        detail: warnings.length
          ? `${warnings.join(" ")}${activeLabels.length ? ` Aktiv: ${activeLabels.join(", ")}.` : ""}`
          : activeLabels.length
            ? `Aktiv: ${activeLabels.join(", ")}.`
            : "Keine Erweiterungskanäle aktiviert.",
      });
    }
  } catch {
    /* optional extension channels */
  }

  try {
    const pendingExternal = q<any>("SELECT count(*) AS c FROM external_notifications WHERE status = 'pending'").get()?.c || 0;
    const failedExternal = q<any>("SELECT count(*) AS c FROM external_notifications WHERE status = 'failed'").get()?.c || 0;
    if (pendingExternal || failedExternal) {
      add({
        id: "external-queue",
        group: "Benachrichtigungen",
        title: "Versandwarteschlange",
        status: failedExternal ? "warn" : "info",
        detail: `${pendingExternal} ausstehend, ${failedExternal} fehlgeschlagen. Fehlgeschlagene Nachrichten lassen sich in der Diagnose erneut senden.`,
        link: "/admin/diagnostics",
      });
    }
  } catch {
    /* optional queue table */
  }

  const retention = getSetting("retention") || {};
  add({
    id: "retention",
    group: "Datenschutz",
    title: "Aufbewahrungsregeln",
    status: "info",
    detail: `Gelesene Hinweise ${Number(retention.read_notifications_days) || 60} Tage · verwaiste Dateien ${Number(retention.orphan_uploads_days) || 180} Tage · Importe ${Number(retention.import_files_days) || 365} Tage. Änderbar per CLI: bun run settings -- set retention`,
  });

  const counts = { ok: 0, warn: 0, crit: 0, info: 0 };
  for (const check of checks) counts[check.status] += 1;
  const overall: SystemCheckStatus = counts.crit ? "crit" : counts.warn ? "warn" : "ok";
  return { generated_at: ts, overall, counts, checks };
}
