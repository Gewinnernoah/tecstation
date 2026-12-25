import { getSetting, notify, now } from "../db";
import { log } from "../logger";
import { verifyLatestBackup } from "../backup-verification";
import { processExternalNotifications } from "../external-notify";
import { runTask, state } from "./state";
import { runProbesNow } from "./network-probes";
import { dueSoonAndOverdue } from "./loan-reminders";
import { ticketAutomation } from "./ticket-automation";
import { taskReminders } from "./task-reminders";
import { stockAndMaintenance } from "./maintenance";
import { backupVerificationOnlyMissingKey, backupWarnings, dailyBackup } from "./backups";
import { externalDrillDue, runExternalRestoreDrill } from "../backup-external";
import { housekeeping } from "./housekeeping";

async function tick() {
  if (state.running) return;
  state.running = true;
  state.lastTick = now();
  try {
    await runTask("loan-lifecycle", () => dueSoonAndOverdue());
    await runTask("ticket-automation", () => ticketAutomation());
    await runTask("task-reminders", () => taskReminders());
    await runTask("stock-and-maintenance", () => stockAndMaintenance());
    await runTask("backup-warnings", () => backupWarnings());
    await runTask("external-notifications", () => processExternalNotifications());
    const monitoring = getSetting("monitoring");
    if (monitoring.auto_probe) {
      const interval = Math.max(60, Number(monitoring.probe_interval_seconds) || 300) * 1000;
      if (!state.lastProbeAt || now() - state.lastProbeAt >= interval) {
        await runTask("network-probe", async () => (await runProbesNow()).map((r) => `${r.key}:${r.ok ? "ok" : "fail"}${r.ms != null ? ` ${r.ms}ms` : ""}`));
      }
    }
    if (!state.tasks.get("housekeeping")?.last_run || now() - (state.tasks.get("housekeeping")?.last_run || 0) > 3600000) {
      await runTask("housekeeping", () => housekeeping());
    }
    if (!state.tasks.get("backup")?.last_run || now() - (state.tasks.get("backup")?.last_run || 0) > 6 * 3600000) {
      await runTask("backup", () => dailyBackup());
    }
    if (!state.tasks.get("backup-verify")?.last_run || now() - (state.tasks.get("backup-verify")?.last_run || 0) > 6 * 3600000) {
      await runTask("backup-verify", async () => {
        const verification = await verifyLatestBackup();
        if (!verification.ok) {
          if (backupVerificationOnlyMissingKey(verification)) {
            // Without a passphrase backups have no key sidecar by design. The
            // backup-warnings task and the system check already report this;
            // do not add a failed scheduler task and error log every six hours.
            return { skipped: "backup-passphrase-missing" };
          }
          notify({
            role: "admin",
            kind: "backup.failed",
            title: "Sicherung konnte nicht verifiziert werden",
            body: verification.error || "Die Wiederherstellungsprüfung der letzten Sicherung ist fehlgeschlagen.",
            level: "crit",
            link: "/admin/diagnostics",
            dedupeKey: "backup-verification-failed",
            dedupeHours: 24,
          });
          throw new Error(verification.error || "Sicherung konnte nicht verifiziert werden.");
        }
        return { backup: verification.backup, checked_at: verification.checked_at };
      });
    }
    if (externalDrillDue()) {
      await runTask("backup-external", async () => {
        const result = await runExternalRestoreDrill();
        if (!result.ok) {
          notify({
            role: "admin",
            kind: "backup.external",
            title: "Externe Sicherung nicht wiederherstellbar",
            body: result.error || "Der Wiederherstellungs-Probelauf der verschlüsselten externen Sicherung ist fehlgeschlagen.",
            level: "crit",
            link: "/admin/diagnostics",
            dedupeKey: "backup-external-drill-failed",
            dedupeHours: 24,
          });
          throw new Error(result.error || "Externe Wiederherstellungsprüfung fehlgeschlagen.");
        }
        return {
          archive: result.archive,
          backup: result.backup,
          checked_at: result.checked_at,
          files: result.file_count,
        };
      });
    }
  } finally {
    state.running = false;
  }
}

export function startScheduler() {
  if (state.timer) return;
  state.timer = setInterval(() => {
    void tick();
  }, 30000);
  state.startupTimer = setTimeout(() => {
    state.startupTimer = null;
    void tick();
  }, 5000);
  log("info", "scheduler started", { interval_seconds: 30 });
}

export function stopScheduler() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  if (state.startupTimer) clearTimeout(state.startupTimer);
  state.startupTimer = null;
}

export function getSchedulerStatus() {
  return {
    started_at: state.startedAt,
    last_tick: state.lastTick,
    last_probe_at: state.lastProbeAt,
    probe_sequence: state.probeSequence,
    consecutive_failures: state.consecutiveFailures,
    running: state.running,
    tasks: [...state.tasks.entries()].map(([name, info]) => ({ name, ...info })),
  };
}
