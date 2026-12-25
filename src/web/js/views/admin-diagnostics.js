import { api } from "../api.js";
import { page } from "../router.js";
import { badge, bytes, confirmDialog, esc, fmtDateTime, fmtUptime, icon, toast, withBusy } from "../ui.js";
import { pageHeader } from "./shared.js";

const SCHEDULER_LABELS = {
  "network-probe": "Netzwerkmessung",
  housekeeping: "Hausputz",
  backup: "Sicherung erstellen",
  "backup-verify": "Sicherung prüfen",
  "backup-external": "Externe Sicherung prüfen",
};

function schedulerTaskLabel(name) {
  return SCHEDULER_LABELS[name] || name;
}

function verificationRow(label, content) {
  return `<div class="row between" style="gap:10px;padding:3px 0"><span class="faint small">${esc(label)}</span>${content}</div>`;
}

const DELIVERY_STATUS = {
  pending: ["Ausstehend", "warn"],
  failed: ["Fehlgeschlagen", "crit"],
  sent: ["Gesendet", "ok"],
  filtered: ["Gefiltert", "neutral"],
};
const DELIVERY_PAGE_SIZE = 50;

function deliveryChannelLabel(channel) {
  const value = String(channel || "");
  if (value === "webhook") return "Webhook";
  if (value === "email") return "E-Mail";
  if (value.startsWith("plugin:")) return `Erweiterung ${value.slice("plugin:".length)}`;
  return value || "Unbekannt";
}

export function externalNotificationRowHtml(row) {
  const status = String(row.status || "");
  const [label, tone] = DELIVERY_STATUS[status] || [status || "Unbekannt", "neutral"];
  const attempts = Number(row.attempts) || 0;
  const when = row.sent_at ? `Gesendet: ${fmtDateTime(row.sent_at)}` : `Erstellt: ${fmtDateTime(row.created_at)}`;
  const error = row.error
    ? `<div class="note ${status === "failed" ? "note--danger" : "note--warn"} tiny" style="margin:8px 0 0;padding:6px 9px">${icon("alert", 13)}<div><b>${status === "failed" ? "Fehler" : "Letzter Fehler"}:</b> ${esc(row.error)}</div></div>`
    : "";
  const retry = row.can_retry
    ? `<button class="btn btn--sm btn--soft" type="button" data-retry-delivery="${esc(row.id)}">${icon("refresh", 14)} Erneut senden</button>`
    : "";
  return `<tr data-delivery-row="${esc(row.id)}">
    <td>${badge(label, tone)}</td>
    <td><span class="small">${esc(deliveryChannelLabel(row.channel))}</span></td>
    <td style="min-width:200px"><div class="cell-main">${esc(row.title || "Benachrichtigung")}</div>${row.kind ? `<div class="cell-sub">${esc(row.kind)}</div>` : ""}${error}</td>
    <td class="cell-sub" style="max-width:240px;overflow-wrap:anywhere">${esc(row.target || "—")}</td>
    <td class="num">${attempts}</td>
    <td class="cell-sub" style="white-space:nowrap">${esc(when)}</td>
    <td class="num">${retry}</td>
  </tr>`;
}

export function externalNotificationsSection(queue) {
  const counts = queue?.counts || {};
  const rows = Array.isArray(queue?.deliveries) ? queue.deliveries : [];
  const page = queue?.page || {};
  const pending = Number(counts.pending) || 0;
  const failed = Number(counts.failed) || 0;
  const sent = Number(counts.sent) || 0;
  const filtered = Number(counts.filtered) || 0;
  const unresolvedTotal = Number(page.unresolved_total ?? pending + failed) || 0;
  const shownUnresolved = rows.filter((row) => row.status === "failed" || row.status === "pending").length;
  const nextOffset = Number(page.next_offset ?? shownUnresolved) || 0;
  const summary = [
    failed ? badge(`${failed} fehlgeschlagen`, "crit") : "",
    pending ? badge(`${pending} ausstehend`, "warn") : "",
    sent ? badge(`${sent} gesendet`, "ok") : "",
    filtered ? badge(`${filtered} gefiltert`, "neutral") : "",
  ].filter(Boolean).join("");
  const table = rows.length
    ? `<div class="table-wrap mt-2"><table class="table table-compact">
        <thead><tr><th>Status</th><th>Kanal</th><th>Nachricht</th><th>Ziel</th><th class="num">Versuche</th><th>Zeitpunkt</th><th></th></tr></thead>
        <tbody data-delivery-rows>${rows.map(externalNotificationRowHtml).join("")}</tbody>
      </table></div>`
    : `<div class="empty" style="padding:20px"><p class="faint">Keine externen Benachrichtigungen in der Warteschlange.</p></div>`;
  const pagination = unresolvedTotal > 0
    ? `<div class="row between mt-2" style="gap:10px;flex-wrap:wrap">
        <span class="faint tiny" data-delivery-count data-shown="${shownUnresolved}">${shownUnresolved} von ${unresolvedTotal} offenen Einträgen angezeigt.</span>
        ${page.has_more ? `<button class="btn btn--sm btn--soft" type="button" data-more-deliveries data-offset="${nextOffset}">${icon("refresh", 14)} Weitere laden</button>` : ""}
      </div>`
    : "";
  return `<div class="card w-12">
    <div class="card-head">${icon("mail", 17)}<h3>Externe Benachrichtigungen</h3><span class="grow"></span>${summary || badge("Leer", "neutral")}</div>
    <div class="card-body">
      <div><b>Versandwarteschlange</b><div class="faint tiny" style="margin-top:2px">Ausstehende und fehlgeschlagene Zustellungen zuerst; danach folgen die neuesten gesendeten und gefilterten Einträge. Fehlgeschlagene Nachrichten lassen sich mit dem aktuell konfigurierten Ziel erneut senden.</div></div>
      ${table}
      ${pagination}
    </div>
  </div>`;
}

function externalBackupSection(external) {
  if (!external?.configured) {
    return `<div class="card-body" style="border-top:1px solid var(--border-soft)">
      <div class="row between" style="gap:10px"><div><b>Zweite Sicherung (verschlüsselt)</b><div class="faint tiny">Zusätzliche Kopie auf USB-Laufwerk, Netzlaufwerk oder im Download-Ordner.</div></div>${badge("Nicht konfiguriert", "neutral")}</div>
      <div class="note note--info" style="margin-top:10px">${icon("database", 15)}<div>Für eine verschlüsselte Zweitsicherung <span class="mono">TEC_BACKUP_EXTERNAL_DIR</span> auf einen Ordner (z. B. gemountetes USB- oder Netzlaufwerk) setzen und eine gültige <span class="mono">TEC_BACKUP_PASSPHRASE</span> konfigurieren. Die Archive werden mit AES-256-GCM verschlüsselt und können hier heruntergeladen werden.</div></div>
    </div>`;
  }
  const latest = external.latest_archive || null;
  const mirror = external.last_mirror || null;
  const drill = external.last_drill || null;
  const statusBadge = drill
    ? (drill.ok ? badge("Wiederherstellbar", "ok") : badge("Probelauf fehlgeschlagen", "crit"))
    : badge("Noch nicht geprüft", "warn");
  const mirrorLine = mirror
    ? `${fmtDateTime(mirror.checked_at)} · ${mirror.ok ? (mirror.archive?.name || "OK") : "fehlgeschlagen"}`
    : latest
      ? `${fmtDateTime(latest.at)} · ${latest.name}`
      : "Noch keine externe Sicherung";
  return `<div class="card-body" style="border-top:1px solid var(--border-soft)">
    <div class="row between" style="gap:10px;align-items:flex-start">
      <div><b>Zweite Sicherung (verschlüsselt)</b><div class="faint tiny">${esc(external.encryption || "AES-256-GCM")} · voller Probelauf alle ${Number(external.drill_interval_hours || 24)} h</div></div>
      <span class="row" style="gap:6px;flex-wrap:wrap">${badge("AES-256-GCM", "neutral")}${statusBadge}</span>
    </div>
    <div class="mt-2">
      ${verificationRow("Ziel", `<span class="mono tiny" style="overflow-wrap:anywhere;text-align:right">${esc(external.target || "—")}</span>`)}
      ${verificationRow("Letzte Spiegelung", `<span class="small" style="text-align:right;overflow-wrap:anywhere">${esc(mirrorLine)}</span>`)}
      ${verificationRow("Archiv", latest ? `<span class="small" style="text-align:right;overflow-wrap:anywhere">${esc(latest.name)} · ${bytes(latest.size)}</span>` : `<span class="faint small">—</span>`)}
      ${verificationRow("Letzter Probelauf", drill ? `<span class="small" style="text-align:right">${drill.ok ? "OK" : "Fehler"} · ${esc(fmtDateTime(drill.checked_at))}${drill.ok ? ` · ${drill.file_count || 0} Dateien` : ""}</span>` : `<span class="faint small">Noch nicht geprüft</span>`)}
    </div>
    ${!external.passphrase_ready ? `<div class="note note--warn" style="margin-top:10px">${icon("alert", 15)}<div>${esc(external.passphrase_message || "Backup-Passphrase fehlt.")}</div></div>` : ""}
    ${mirror && !mirror.ok && mirror.error ? `<div class="note note--danger" style="margin-top:10px">${icon("alert", 15)}<div><b>Spiegelung fehlgeschlagen:</b> ${esc(mirror.error)}</div></div>` : ""}
    ${drill && !drill.ok && drill.error ? `<div class="note note--danger" style="margin-top:10px">${icon("alert", 15)}<div><b>Probelauf fehlgeschlagen:</b> ${esc(drill.error)}</div></div>` : ""}
    ${external.target_ready === false ? `<div class="hint mt-2">Das Zielverzeichnis wird beim nächsten Sichern angelegt, sofern der Pfad beschreibbar ist.</div>` : ""}
    <div class="row mt-2" style="gap:8px;flex-wrap:wrap">
      <button class="btn btn--sm btn--soft" id="external-drill" type="button" ${latest && external.passphrase_ready ? "" : "disabled"}>${icon("shield", 15)} Externe Sicherung jetzt prüfen</button>
      ${external.download_available ? `<a class="btn btn--sm btn--soft" href="/api/admin/backup/external/latest/download">${icon("download", 15)} Verschlüsselt herunterladen</a>` : ""}
    </div>
    <div class="hint mt-2">Das verschlüsselte Archiv kann auf ein USB- oder Netzlaufwerk kopiert werden. Wiederherstellung: <span class="mono">bun run restore -- &lt;datei&gt;.tecbackup</span></div>
  </div>`;
}

page("/admin/diagnostics", {
  roles: ["admin"],
  title: "Diagnose & Wartung",
  async load() {
    const [diagnostics, logs, deliveries] = await Promise.all([
      api.get("/api/admin/diagnostics"),
      api.get("/api/admin/logs", { lines: 250 }),
      api.get("/api/admin/notifications/deliveries", { limit: DELIVERY_PAGE_SIZE }),
    ]);
    return { diagnostics, logs, deliveries };
  },
  render(data) {
    const d = data.diagnostics;
    const verification = d.backup_verification || null;
    const checks = verification?.checks || {};
    const backups = d.backups || [];
    const schema = d.database.schema || null;
    const keyring = d.database.keyring || null;
    const schemaPending = Number(schema?.pending || 0);
    const preMigration = schema?.latest_backup || null;
    const tableEntries = Object.entries(d.database.tables || {});
    const systemChecks = d.system_check?.checks || [];
    const attention = systemChecks
      .filter((check) => check.status === "crit" || check.status === "warn")
      .sort((a, b) => (a.status === "crit" ? 0 : 1) - (b.status === "crit" ? 0 : 1));
    const scheduler = d.scheduler || {};
    const schedulerTasks = scheduler.tasks || [];
    const failedTasks = schedulerTasks.filter((task) => !task.ok);
    const recentErrors = d.recent_errors || [];
    const missingKeyOnly = Boolean(
      verification && !verification.ok && checks.backup_exists && checks.integrity && checks.foreign_keys && checks.key_exists === false
    );
    const logLines = (data.logs.lines || []).slice(-120);

    const keyBadge = !checks.key_exists ? badge(missingKeyOnly ? "Ohne Schlüssel" : "Fehlt", missingKeyOnly ? "warn" : "crit") : !checks.key_valid ? badge("Ungültig", "crit") : badge("Gültig", "ok");
    const integrityBadge = !checks.key_exists ? badge("Nicht geprüft", "neutral") : checks.integrity ? badge("OK", "ok") : badge("Fehler", "crit");
    const manifestBadge = missingKeyOnly ? badge("Nicht geprüft", "neutral") : checks.manifest === true ? badge("OK", "ok") : checks.manifest === false ? badge("Fehler", "crit") : badge("Nicht geprüft", "neutral");
    const filesBadge = missingKeyOnly ? badge("Nicht geprüft", "neutral") : checks.files === true ? badge("OK", "ok") : checks.files === false ? badge("Fehler", "crit") : badge("Nicht geprüft", "neutral");
    const pluginsBadge = missingKeyOnly ? badge("Nicht geprüft", "neutral") : checks.plugins === true ? badge("OK", "ok") : checks.plugins === false ? badge("Fehler", "crit") : badge("Nicht geprüft", "neutral");
    const decryptBadge = !checks.key_exists ? badge("Nicht geprüft", "neutral") : checks.vault_decrypt === null ? badge(checks.vault_entries ? "Nicht geprüft" : "Keine Einträge", "neutral") : checks.vault_decrypt ? badge("OK", "ok") : badge("Fehler", "crit");
    const totpBadge = !checks.key_exists ? badge("Nicht geprüft", "neutral") : checks.totp_decrypt === null ? badge("Keine Seeds", "neutral") : checks.totp_decrypt ? badge("OK", "ok") : badge("Fehler", "crit");

    return `<div class="page">
      ${pageHeader({
      title: "Diagnose & Wartung",
      sub: "Technische Details für die Fehlersuche: Laufzeit, Datenbank, Wartung, Sicherungen und Protokolle. Den schnellen Überblick zeigt der Systemcheck.",
      actions: `<a class="btn" href="#/system-check">${icon("shield", 15)} Systemcheck</a><button class="btn btn--soft" id="probe-now">${icon("activity", 15)} Netzwerkmessung starten</button><button class="btn btn--primary" id="backup-now">${icon("database", 15)} Jetzt sichern</button>`
    })}
      ${attention.length ? `<div class="note ${attention.some((check) => check.status === "crit") ? "note--danger" : "note--warn"}" style="margin-bottom:12px">${icon("alert", 16)}
        <div><b>${attention.length} ${attention.length === 1 ? "Punkt" : "Punkte"} aus dem Systemcheck ${attention.length === 1 ? "braucht" : "brauchen"} Aufmerksamkeit:</b> ${esc(attention.slice(0, 3).map((check) => check.title).join(", "))}${attention.length > 3 ? " …" : ""} · <a href="#/system-check">Zum Systemcheck</a></div></div>` : ""}
      <div class="widgets">
        <div class="card stat w-3"><div class="stat-label">Server-Laufzeit</div><div class="stat-value" style="font-size:22px">${esc(fmtUptime(d.app.uptime_seconds))}</div><div class="stat-foot">PID ${d.app.pid} · Bun ${esc(d.app.bun)}</div></div>
        <div class="card stat ${d.database.integrity_ok ? "stat--ok" : "stat--crit"} w-3"><div class="stat-label">Datenbank</div><div class="stat-value">${esc(d.database.integrity_ok ? "OK" : d.database.integrity)}</div><div class="stat-foot">${bytes(d.database.sizeBytes)} · ${esc(String(d.database.journal || "").toUpperCase())}</div></div>
        <div class="card stat w-3"><div class="stat-label">Arbeitsspeicher</div><div class="stat-value" style="font-size:22px">${bytes(d.memory.rss)}</div><div class="stat-foot">Heap ${bytes(d.memory.heap_used)} von ${bytes(d.memory.heap_total)}</div></div>
        <div class="card stat w-3"><div class="stat-label">API-Routen</div><div class="stat-value">${d.app.routes}</div><div class="stat-foot">${esc(d.app.platform)}</div></div>

        <div class="card w-6"><div class="card-head">${icon("database", 17)}<h3>Sicherungen</h3><span class="grow"></span>${verification ? badge(missingKeyOnly ? "Ohne Schlüssel" : verification.ok ? "Wiederherstellbar" : "Prüfung fehlgeschlagen", verification.ok ? "ok" : missingKeyOnly ? "warn" : "crit") : badge("Noch nicht geprüft", "warn")}</div>
          <div class="card-body">
            <div class="row between" style="gap:10px">
              <div><b>Wiederherstellungsprüfung</b><div class="faint tiny">${verification?.checked_at ? `Zuletzt ${esc(fmtDateTime(verification.checked_at))}` : "Noch nicht geprüft"}</div></div>
              <button class="btn btn--sm btn--soft" data-maintenance="verify-backup">Jetzt prüfen</button>
            </div>
            ${verification?.error ? `<div class="note ${missingKeyOnly ? "note--warn" : "note--danger"}" style="margin-top:10px">${icon("alert", 15)}<div>${esc(missingKeyOnly ? "Keine Schlüsseldatei in der Sicherung, weil keine Backup-Passphrase gesetzt ist. Die Datenbank ist gesichert; für den Passwort-Tresor eine Backup-Passphrase setzen." : verification.error)}</div></div>` : ""}
            <div class="mt-2">
              ${verificationRow("Schlüsseldatei", keyBadge)}
              ${verificationRow("SQLite-Integrität", integrityBadge)}
              ${verificationRow("Manifest & Prüfsummen", manifestBadge)}
              ${verificationRow("Uploads & alte Signaturen", filesBadge)}
              ${verificationRow("Erweiterungen im Paket", pluginsBadge)}
              ${verificationRow("Vault-Entschlüsselung", decryptBadge)}
              ${verificationRow("TOTP-Seeds in Sicherung", totpBadge)}
              ${verificationRow("Vault-Einträge in Sicherung", `<b class="small">${checks.vault_entries || 0}</b>`)}
            </div>
          </div>
          ${externalBackupSection(d.external_backup)}
          <div class="card-body card-body--flush">
            <div class="section-title" style="padding:12px 18px 0;margin:0 0 4px">Gespeicherte Sicherungen (${backups.length})</div>
            ${backups.length ? `<div class="list">${backups.map((backup) => `<div class="list-item"><div class="list-dot">${icon("database", 16)}</div>
                  <div class="list-main"><div class="list-title mono small">${esc(backup.name)} ${backup.key ? (backup.key_encrypted ? badge("Schlüssel geschützt", "ok") : badge("Schlüssel im Klartext", "warn")) : badge(missingKeyOnly ? "Ohne Schlüssel" : "Schlüssel fehlt", missingKeyOnly ? "warn" : "crit")} ${backup.bundle ? badge("Dateipaket", "neutral") : badge("Ohne Dateien", "warn")}</div><div class="list-sub">${esc(fmtDateTime(backup.at))} · ${bytes(backup.size)}</div></div></div>`).join("")}</div>` : `<div class="empty" style="padding:20px"><p class="faint">Noch keine Sicherungen vorhanden.</p></div>`}
          </div>
        </div>

        <div class="card w-6"><div class="card-head">${icon("cpu", 17)}<h3>Datenbank & Wartung</h3><span class="grow"></span>${d.database.integrity_ok ? badge("Integrität OK", "ok") : badge("Integrität fehlerhaft", "crit")}</div>
          <div class="card-body">
            <dl class="sc-kv">
              <dt>Dateigröße</dt><dd>${bytes(d.database.sizeBytes)}</dd>
              <dt>Journal-Modus</dt><dd>${esc(String(d.database.journal || "—").toUpperCase())}</dd>
              ${schema ? `<dt>Schema-Version</dt><dd>v${schema.current} / v${schema.latest}${schemaPending ? ` · ${schemaPending} Migration(en) ausstehend` : " · aktuell"}</dd>
              <dt>Angewandte Migrationen</dt><dd>${schema.history.length}</dd>` : ""}
              ${keyring ? `<dt>Aktive Schlüssel-ID</dt><dd class="mono tiny">${esc(keyring.active_id || "—")}</dd><dt>Schlüsselring</dt><dd>${keyring.keys.length} Schlüssel</dd>` : ""}
              <dt>Verwaiste Verweise</dt><dd>${d.database.orphan_records || 0}</dd>
              <dt>Fremdschlüsselverletzungen</dt><dd>${d.database.foreign_key_violations || 0}</dd>
              <dt>Freie Datenbankseiten</dt><dd>${d.database.freelist || 0}</dd>
            </dl>
            ${preMigration ? `<div class="divider"></div><div class="row between" style="gap:10px"><div><b class="small">Sicherung vor Migration</b><div class="faint tiny mono" style="overflow-wrap:anywhere">${esc(preMigration.name)}</div><div class="faint tiny">${preMigration.key_included ? "Datenbank + Schlüsseldatei" : "Datenbank; aktiver Schlüssel geprüft"}</div></div>${badge(preMigration.verified ? "Geprüft" : "Fehler", preMigration.verified ? "ok" : "crit")}</div>` : ""}
            <div class="divider"></div>
            <div class="section-title">Wartung</div>
            <div class="hint mb-2">Nur bei Bedarf ausführen. Die Aktionen prüfen oder optimieren die Datenbank; „Sitzungen bereinigen“ meldet abgelaufene Sitzungen ab.</div>
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <button class="btn btn--sm btn--soft" data-maintenance="checkpoint" title="Prüft den WAL-Journalmodus und schreibt ausstehende Änderungen in die Datenbankdatei.">WAL-Prüfung</button>
              <button class="btn btn--sm btn--soft" data-maintenance="optimize" title="Lässt SQLite die Abfragestatistik neu aufbauen.">Statistiken neu aufbauen</button>
              <button class="btn btn--sm btn--soft" data-maintenance="integrity" title="Prüft die SQLite-Datei auf Beschädigungen.">Integritätsprüfung</button>
              <button class="btn btn--sm btn--soft" data-maintenance="vacuum" title="Verkleinert die Datenbankdatei durch Neuanordnung der Daten.">Datenbank komprimieren</button>
              <button class="btn btn--sm btn--soft" data-maintenance="prune" title="Entfernt abgelaufene und abgemeldete Sitzungen.">Sitzungen bereinigen</button>
            </div>
            <div class="mt-2">
              <details class="sc-fold">
                <summary>Datenbanktabellen (${tableEntries.length}) anzeigen</summary>
                <div class="table-wrap" style="border-top:1px solid var(--border-soft)"><table class="table table-compact"><thead><tr><th>Tabelle</th><th class="num">Zeilen</th></tr></thead>
                  <tbody>${tableEntries.map(([table, count]) => `<tr><td>${esc(table)}</td><td class="num">${count}</td></tr>`).join("")}</tbody></table></div>
              </details>
            </div>
          </div>
        </div>

        ${externalNotificationsSection(data.deliveries)}

        <div class="card w-6"><div class="card-head">${icon("activity", 17)}<h3>Betrieb</h3><span class="grow"></span>${failedTasks.length ? badge(`${failedTasks.length} Aufgabe(n) fehlgeschlagen`, "warn") : badge("Scheduler aktiv", "ok")}</div>
          <div class="card-body">
            <div class="section-title">Hintergrundaufgaben</div>
            <div class="row between" style="gap:10px"><span class="faint small">Status</span><span class="small">${scheduler.running ? "Läuft gerade" : "Aktiv"}${scheduler.last_tick ? ` · zuletzt ${esc(fmtDateTime(scheduler.last_tick))}` : " · noch nicht ausgeführt"}</span></div>
            ${schedulerTasks.length ? `<div class="mt-1">${schedulerTasks.map((task) => `<div class="row between" style="gap:10px;padding:4px 0"><span class="small">${esc(schedulerTaskLabel(task.name))}</span><span class="row" style="gap:8px">${task.last_run ? `<span class="faint tiny">${esc(fmtDateTime(task.last_run))}</span>` : `<span class="faint tiny">noch nicht gelaufen</span>`}${badge(task.ok ? "OK" : "Fehler", task.ok ? "ok" : "warn")}</span></div>`).join("")}</div>` : `<p class="faint small mt-1" style="margin-bottom:0">Noch keine Aufgabe ausgeführt.</p>`}
            <div class="divider"></div>
            <div class="section-title">Uploads</div>
            <div class="row between"><span class="faint small">Dateien</span><b class="small">${d.uploads.files}</b></div>
            <div class="row between mt-1"><span class="faint small">Gesamtgröße</span><b class="small">${bytes(d.uploads.bytes)}</b></div>
            <div class="divider"></div>
            <div class="section-title">Demodaten</div>
            <p class="faint small" style="margin:0 0 10px">Beispieldaten nur bei leerem System laden bzw. vor dem Produktivbetrieb entfernen.</p>
            <div class="row" style="gap:8px"><button class="btn btn--sm btn--soft" id="demo-load">Demodaten laden</button>
              <button class="btn btn--sm btn--danger" id="demo-purge">Demodaten entfernen</button></div>
            <div class="mt-2">
              <details class="sc-fold">
                <summary>Ordner & Pfade anzeigen</summary>
                <dl class="sc-kv sc-fold-body">
                  <dt>Daten</dt><dd class="mono tiny">${esc(d.paths.data)}</dd>
                  <dt>Uploads</dt><dd class="mono tiny">${esc(d.paths.uploads)}</dd>
                  <dt>Sicherungen</dt><dd class="mono tiny">${esc(d.paths.backups)}</dd>
                  <dt>Protokolle</dt><dd class="mono tiny">${esc(d.paths.logs)}</dd>
                  <dt>Erweiterungen</dt><dd class="mono tiny">${esc(d.paths.plugins)}</dd>
                </dl>
              </details>
            </div>
          </div>
        </div>

        <div class="card w-6"><div class="card-head">${icon("list", 17)}<h3>Warnungen & Protokoll</h3><span class="grow"></span>${recentErrors.length ? badge(`${recentErrors.length} ${recentErrors.length === 1 ? "Warnung" : "Warnungen"}`, "warn") : badge("Keine Warnungen", "ok")}</div>
          <div class="card-body">
            <div class="section-title">Letzte Warnungen und Fehler (7 Tage)</div>
            ${recentErrors.length ? `<div class="log-view" style="max-height:180px">${recentErrors.map((line) => `<div class="log-line ${line.includes("[ERROR]") ? "danger-text" : "warn-text"}">${esc(line)}</div>`).join("")}</div>` : `<p class="faint small" style="margin:0 0 8px">Keine Fehler oder Warnungen der letzten 7 Tage im Protokoll.</p>`}
            <div class="divider"></div>
            <details class="sc-fold">
              <summary>Anwendungsprotokoll anzeigen (letzte ${logLines.length} Zeilen)</summary>
              <div class="sc-fold-body"><div class="log-view">${logLines.map((line) => `<div class="log-line">${esc(line)}</div>`).join("") || `<p class="faint small">Keine Protokollausgabe.</p>`}</div></div>
            </details>
          </div>
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelector("#backup-now")?.addEventListener("click", async (event) => {
      await withBusy(event.currentTarget, async () => {
        try {
          const result = await api.post("/api/admin/backup", {});
          const external = result.external || null;
          if (result.verification && !result.verification.ok) {
            toast(`Sicherung erstellt, aber Prüfung fehlgeschlagen: ${result.verification.error || "unbekannter Fehler"}`, "error");
          } else if (external?.configured && !external.ok) {
            toast(`Sicherung erstellt und geprüft, aber die verschlüsselte Zweitsicherung ist fehlgeschlagen: ${external.error || "unbekannter Fehler"}`, "warn");
          } else {
            const externalNote = external?.configured && external.ok ? ` · verschlüsselte Zweitsicherung: ${external.archive?.name || "OK"}` : "";
            toast(`Sicherung erstellt und geprüft: ${result.file || "OK"}${result.key ? " (inkl. verschlüsseltem Passwort-Schlüssel)" : ""}${result.files ? ` · ${result.files} Dateien` : ""}${externalNote}`);
          }
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#probe-now")?.addEventListener("click", async (event) => {
      await withBusy(event.currentTarget, async () => {
        try {
          const result = await api.post("/api/admin/probe", {});
          toast(`Messung abgeschlossen: ${result.results?.length || 0} Ziele`);
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelectorAll("[data-maintenance]").forEach((button) => button.addEventListener("click", async () => {
      await withBusy(button, async () => {
        try {
          const action = button.getAttribute("data-maintenance");
          const result = await api.post("/api/admin/maintenance", { action });
          if (action === "verify-backup") {
            if (result.detail?.ok) toast("Wiederherstellungsprüfung erfolgreich");
            else toast(`Wiederherstellungsprüfung fehlgeschlagen: ${result.detail?.error || "unbekannter Fehler"}`, "error");
          } else if (result.ok === false) {
            toast(`Wartung fehlgeschlagen: ${result.detail ? String(result.detail).slice(0, 80) : action}`, "error");
          } else {
            toast(`Wartung abgeschlossen: ${result.detail ? String(result.detail).slice(0, 80) : action}`);
          }
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }));
    root.addEventListener("click", async (event) => {
      const button = event.target?.closest?.("[data-retry-delivery]");
      if (!button || !root.contains(button)) return;
      await withBusy(button, async () => {
        try {
          const id = button.getAttribute("data-retry-delivery") || "";
          const result = await api.post(
            `/api/admin/notifications/deliveries/${encodeURIComponent(id)}/retry`,
            {},
            { timeoutMs: 30000 },
          );
          if (result.ok) {
            toast("Benachrichtigung erneut gesendet.");
          } else {
            toast(`Erneut senden fehlgeschlagen: ${result.error || result.delivery?.error || "unbekannter Fehler"}`, "error");
          }
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
          ctx.refresh();
        }
      });
    });
    root.querySelector("[data-more-deliveries]")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      await withBusy(button, async () => {
        try {
          const offset = Number(button.getAttribute("data-offset")) || 0;
          const result = await api.get("/api/admin/notifications/deliveries", {
            limit: DELIVERY_PAGE_SIZE,
            offset,
            history: 0,
          });
          const nextRows = Array.isArray(result.deliveries) ? result.deliveries : [];
          const tbody = root.querySelector("[data-delivery-rows]");
          if (tbody && nextRows.length) tbody.insertAdjacentHTML("beforeend", nextRows.map(externalNotificationRowHtml).join(""));
          const counter = root.querySelector("[data-delivery-count]");
          if (counter) {
            const shown = (Number(counter.getAttribute("data-shown")) || 0) + nextRows.length;
            const total = Number(result.page?.unresolved_total) || shown;
            counter.setAttribute("data-shown", String(shown));
            counter.textContent = `${shown} von ${total} offenen Einträgen angezeigt.`;
          }
          if (result.page?.has_more) {
            button.setAttribute("data-offset", String(result.page.next_offset ?? offset + nextRows.length));
          } else {
            button.remove();
          }
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#external-drill")?.addEventListener("click", async (event) => {
      await withBusy(event.currentTarget, async () => {
        try {
          const result = await api.post("/api/admin/backup/external-drill", {});
          if (result.ok) {
            const detail = result.result || {};
            toast(`Externe Sicherung vollständig geprüft: ${detail.backup || detail.archive || "OK"}${detail.file_count ? ` · ${detail.file_count} Dateien` : ""}`);
          } else {
            toast(`Probelauf der externen Sicherung fehlgeschlagen: ${result.result?.error || "unbekannter Fehler"}`, "error");
          }
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#demo-load")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const ok = await confirmDialog({ title: "Demodatensatz laden?", text: "Funktioniert nur, wenn keine Demo-Räume oder Geräte vorhanden sind. Es werden Beispielinventar, Ausleihen, Tickets und Netzwerkdaten hinzugefügt.", confirmLabel: "Demodaten laden" });
      if (!ok)
        return;
      await withBusy(button, async () => {
        try {
          const result = await api.post("/api/admin/demo/load", {});
          toast(`Demodaten geladen: ${result.summary?.items || 0} Geräte`);
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#demo-purge")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const ok = await confirmDialog({ title: "Demodaten entfernen?", text: "Entfernt alle Demodaten (Geräte, Ausleihen, Tickets, Drucke, Demo-Räume, Veranstaltungen), behält aber Benutzer, Einstellungen und die 66 Lintorf-Räume. Dies kann nicht rückgängig gemacht werden.", confirmLabel: "Alles entfernen", danger: true });
      if (!ok)
        return;
      await withBusy(button, async () => {
        try {
          await api.post("/api/admin/demo/purge", { confirm: "PURGE" });
          toast("Betriebsdaten entfernt");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
  }
});
