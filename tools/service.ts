/**
 * TEC Station service supervisor with optional automatic updates.
 *
 * Usage:
 *   bun run service
 *
 * Starts the server as a child process, restarts it after crashes and keeps
 * the process alive for systemd, NSSM, Windows Task Scheduler or another
 * supervisor. When TEC_UPDATE_AUTO=1 and TEC_UPDATE_URL + TEC_UPDATE_PUBLIC_KEY
 * are configured, it checks the signed manifest during TEC_UPDATE_WINDOW
 * (default 02:00-05:00). A newer release is staged, tested, backed up and
 * swapped while the server is stopped; the supervisor then starts the new
 * version, verifies /healthz with the new version string, and either finalizes
 * the update or restores the previous app files and the pre-update backup.
 *
 * Pending update transactions are also recovered after a crash or power loss:
 * an incomplete swap ("swapping") is rolled back before the server starts; a
 * completed swap ("swapped") is started and finalized when healthy.
 */

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  appVersion,
  compareVersions,
  fetchSignedManifest,
  getUpdateSettings,
  isWithinUpdateWindow,
  logUpdate,
  patchUpdateStatus,
  pruneRollbackSnapshots,
  readUpdateStatus,
  restoreManagedApp,
  shouldAttemptUpdate,
  updateConfigurationIssues,
  writeUpdateStatus,
  type UpdatePayload,
  type UpdatePending,
} from "../src/server/update-format";

const root = resolve(import.meta.dir, "..");
const dataDir = process.env.TEC_DATA_DIR ? resolve(process.env.TEC_DATA_DIR) : join(root, "data");
const settings = getUpdateSettings();
const configurationIssues = updateConfigurationIssues();
const autoEnabled = settings.auto && configurationIssues.length === 0;

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const stopTimeoutMs = envNumber("TEC_SERVICE_STOP_TIMEOUT_SECONDS", 15, 1, 120) * 1000;
const restartDelayMs = envNumber("TEC_SERVICE_RESTART_DELAY_SECONDS", 2, 0.1, 300) * 1000;
const healthTimeoutMs = settings.healthTimeoutSeconds * 1000;

type Child = ReturnType<typeof Bun.spawn>;
let child: Child | null = null;
let activeUpdater: Child | null = null;
let shuttingDown = false;
let shutdownStarted = false;
let updating = false;
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let checkTimer: ReturnType<typeof setTimeout> | null = null;

function serverBaseUrl(): string {
  const rawHost = process.env.HOST?.trim() || "127.0.0.1";
  const host = rawHost === "0.0.0.0" || rawHost === "::" ? "127.0.0.1" : rawHost;
  const urlHost = host.includes(":") ? `[${host}]` : host;
  const parsedPort = Number(process.env.PORT || 8787);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : 8787;
  return `http://${urlHost}:${port}`;
}

function event(level: "info" | "warn" | "error", name: string, fields: Record<string, unknown> = {}): void {
  const line = `${new Date().toISOString()} [${level.toUpperCase()}] service: ${name}${Object.keys(fields).length ? " " + JSON.stringify(fields) : ""}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
  logUpdate(dataDir, level, name, fields);
}

function currentVersionSafe(): string | null {
  try {
    return appVersion(root);
  } catch {
    return null;
  }
}

type CommandResult = { code: number; stdout: string; stderr: string };

async function runHidden(cmd: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<CommandResult> {
  const processHandle = Bun.spawn({
    cmd,
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdoutPromise = new Response(processHandle.stdout).text();
  const stderrPromise = new Response(processHandle.stderr).text();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      processHandle.kill();
    } catch {
      /* already ended */
    }
  }, timeoutMs);
  (timer as any).unref?.();
  const code = await processHandle.exited;
  clearTimeout(timer);
  const [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);
  return {
    code: timedOut ? 124 : code,
    stdout: timedOut ? `${stdout}\nZeitlimit erreicht.` : stdout,
    stderr,
  };
}

async function stopChild(): Promise<void> {
  const running = child;
  if (!running) return;
  // Detach the exit handler first: stopping is intentional, not a crash.
  child = null;
  try {
    running.kill("SIGTERM");
  } catch {
    try {
      running.kill();
    } catch {
      /* already ended */
    }
  }
  const exited = await Promise.race([
    running.exited.then(() => true),
    Bun.sleep(stopTimeoutMs).then(() => false),
  ]);
  if (!exited) {
    try {
      running.kill("SIGKILL");
    } catch {
      try {
        running.kill();
      } catch {
        /* already ended */
      }
    }
    await Promise.race([running.exited, Bun.sleep(2000)]);
  }
}

function spawnServer(): Child {
  const proc = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env: {
      ...process.env,
      TEC_SERVICE_SUPERVISED: "1",
      TEC_SERVICE_PID: String(process.pid),
    },
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
  });
  child = proc;
  proc.exited.then((code) => {
    if (child === proc) child = null;
    if (shuttingDown || updating) return;
    event("warn", "service.server_exited", { code });
    scheduleRestart();
  });
  return proc;
}

async function waitForHealth(expectedVersion: string | null, timeoutMs: number): Promise<{ version?: string } | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!child || shuttingDown) return null;
    try {
      const response = await fetch(`${serverBaseUrl()}/healthz`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        const data: any = await response.json().catch(() => null);
        if (data?.ok && data?.database === "ok" && (!expectedVersion || data.version === expectedVersion))
          return data;
      }
    } catch {
      /* server still starting or restarting */
    }
    await Bun.sleep(250);
  }
  return null;
}

async function startAndWait(expectedVersion: string | null): Promise<boolean> {
  if (shuttingDown) return false;
  spawnServer();
  const health = await waitForHealth(expectedVersion, healthTimeoutMs);
  if (!health) {
    event("error", "service.server_unhealthy", { expected_version: expectedVersion, timeout_ms: healthTimeoutMs });
    return false;
  }
  event("info", "service.server_ready", { version: health.version || expectedVersion || currentVersionSafe() });
  return true;
}

function scheduleRestart(): void {
  if (shuttingDown || restartTimer || child) return;
  restartTimer = setTimeout(async () => {
    restartTimer = null;
    if (shuttingDown || child) return;
    if (updating) {
      scheduleRestart();
      return;
    }
    const expected = currentVersionSafe();
    const ok = await startAndWait(expected);
    if (!ok) {
      await stopChild();
      scheduleRestart();
    }
  }, restartDelayMs);
}

async function rollbackPending(pending: UpdatePending, reason: string): Promise<boolean> {
  event("warn", "service.rollback_started", {
    from_version: pending.to_version,
    to_version: pending.from_version,
    reason,
  });
  await stopChild();
  try {
    if (!existsSync(pending.rollback_dir)) throw new Error("Rollback-Snapshot der Anwendung fehlt.");
    restoreManagedApp(root, pending.rollback_dir);
    event("info", "service.rollback_app_restored", { version: pending.from_version });
    const hasPassphrase = Boolean(
      process.env.TEC_BACKUP_PASSPHRASE?.trim() || process.env.TEC_BACKUP_PASSPHRASE_FILE?.trim(),
    );
    if (!hasPassphrase) throw new Error("TEC_BACKUP_PASSPHRASE oder TEC_BACKUP_PASSPHRASE_FILE fehlt für den Rollback.");
    const restore = await runHidden(
      [process.execPath, "run", join(root, "tools", "restore-backup.ts"), "--", pending.backup_path, "--yes"],
      root,
      { ...process.env, TEC_VAULT_KEY: "" },
      10 * 60_000,
    );
    if (restore.code !== 0) {
      const details = `${restore.stderr}\n${restore.stdout}`.trim().slice(-1600);
      throw new Error(`Datenwiederherstellung fehlgeschlagen (Exit-Code ${restore.code}).${details ? `\n${details}` : ""}`);
    }
    event("info", "service.rollback_data_restored", { backup_path: pending.backup_path });
    const install = await runHidden(
      [process.execPath, "install", "--frozen-lockfile", "--ignore-scripts", "--production", "--no-progress"],
      root,
      process.env,
      10 * 60_000,
    );
    if (install.code !== 0) {
      const details = `${install.stderr}\n${install.stdout}`.trim().slice(-1200);
      throw new Error(`Abhängigkeiten der vorherigen Version fehlgeschlagen (Exit-Code ${install.code}).${details ? `\n${details}` : ""}`);
    }
    const now = Date.now();
    const status = readUpdateStatus(dataDir);
    writeUpdateStatus(dataDir, {
      ...status,
      pending: null,
      last_update: {
        at: now,
        from_version: pending.from_version,
        to_version: pending.to_version,
        ok: false,
        rolled_back: true,
        error: reason,
        backup_path: pending.backup_path,
      },
      last_failure_at: now,
      failed_version: pending.to_version,
    });
    pruneRollbackSnapshots(dataDir, settings.rollbackKeep);
    event("warn", "service.rollback_completed", {
      from_version: pending.to_version,
      to_version: pending.from_version,
      backup_path: pending.backup_path,
    });
    return true;
  } catch (error: any) {
    event("error", "service.rollback_failed", { error: String(error?.message || error) });
    return false;
  }
}

function finalizeSuccess(pending: UpdatePending, startedAt: number): void {
  const now = Date.now();
  const status = readUpdateStatus(dataDir);
  writeUpdateStatus(dataDir, {
    ...status,
    pending: null,
    last_update: {
      at: now,
      from_version: pending.from_version,
      to_version: pending.to_version,
      ok: true,
      rolled_back: false,
      error: null,
      backup_path: pending.backup_path,
      duration_ms: Math.max(0, now - startedAt),
    },
    last_success_at: now,
    failed_version: null,
  });
  pruneRollbackSnapshots(dataDir, settings.rollbackKeep);
  event("info", "service.update_completed", {
    from_version: pending.from_version,
    to_version: pending.to_version,
    backup_path: pending.backup_path,
  });
}

async function handlePendingAtStartup(): Promise<void> {
  const pending = readUpdateStatus(dataDir).pending || null;
  if (!pending) {
    const started = await startAndWait(currentVersionSafe());
    if (!started) {
      await stopChild();
      scheduleRestart();
    }
    return;
  }
  updating = true;
  try {
    if (pending.phase === "swapping") {
      event("warn", "service.interrupted_update_detected", { to_version: pending.to_version });
      const rolled = await rollbackPending(pending, "Unterbrochenes Update beim Start erkannt.");
      if (!rolled) process.exit(1);
      const started = await startAndWait(pending.from_version);
      if (!started) {
        await stopChild();
        scheduleRestart();
      }
      return;
    }
    if (pending.phase === "swapped") {
      const started = await startAndWait(pending.to_version);
      if (started) {
        finalizeSuccess(pending, pending.started_at);
        return;
      }
      await stopChild();
      const rolled = await rollbackPending(pending, `Version ${pending.to_version} wurde nach dem Neustart nicht gesund.`);
      if (!rolled) process.exit(1);
      if (!(await startAndWait(pending.from_version))) {
        await stopChild();
        scheduleRestart();
      }
      return;
    }
    event("warn", "service.unknown_pending_phase", { phase: String((pending as any).phase) });
    const rolled = await rollbackPending(pending, "Unbekannter Update-Zustand.");
    if (!rolled) process.exit(1);
    if (!(await startAndWait(pending.from_version))) {
      await stopChild();
      scheduleRestart();
    }
  } finally {
    updating = false;
  }
}

async function applyUpdate(payload: UpdatePayload): Promise<void> {
  if (updating || shuttingDown) return;
  updating = true;
  const startedAt = Date.now();
  let updater: Child | null = null;
  try {
    event("info", "service.update_started", { from_version: currentVersionSafe(), to_version: payload.version });
    await stopChild();
    const proc = Bun.spawn({
      cmd: [process.execPath, "run", "tools/update.ts", "apply", "--yes", "--json"],
      cwd: root,
      env: process.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    });
    updater = proc;
    activeUpdater = proc;
    const stdoutPromise = new Response(proc.stdout).text();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill();
      } catch {
        /* already ended */
      }
    }, 15 * 60_000);
    (timer as any).unref?.();
    const code = await proc.exited;
    clearTimeout(timer);
    updater = null;
    activeUpdater = null;
    const stdout = await stdoutPromise;
    if (shuttingDown) return;
    let result: any = null;
    for (const line of stdout.trim().split(/\r?\n/).reverse()) {
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === "object") {
          result = parsed;
          break;
        }
      } catch {
        /* ignore log lines */
      }
    }
    const pending = readUpdateStatus(dataDir).pending || null;
    const failureReason =
      result?.error ||
      (timedOut ? "Update-Prozess hat das Zeitlimit überschritten." : `Update-Prozess endete mit Exit-Code ${code}.`);
    if (code !== 0 || !pending || pending.phase !== "swapped") {
      event("error", "service.update_failed", {
        to_version: payload.version,
        code,
        error: failureReason,
      });
      if (pending) {
        const rolled = await rollbackPending(pending, failureReason);
        if (!rolled) {
          event("error", "service.rollback_requires_manual_action", { backup_path: pending.backup_path });
          process.exit(1);
        }
      }
      const expected = pending ? pending.from_version : currentVersionSafe();
      if (!(await startAndWait(expected))) {
        await stopChild();
        scheduleRestart();
      }
      return;
    }
    event("info", "service.update_swapped", { to_version: pending.to_version, backup_path: pending.backup_path });
    if (await startAndWait(pending.to_version)) {
      finalizeSuccess(pending, startedAt);
      return;
    }
    await stopChild();
    event("error", "service.update_health_failed", { to_version: pending.to_version });
    const rolled = await rollbackPending(
      pending,
      `Neue Version ${pending.to_version} wurde nach dem Start nicht gesund.`,
    );
    if (!rolled) {
      event("error", "service.rollback_requires_manual_action", { backup_path: pending.backup_path });
      process.exit(1);
    }
    if (!(await startAndWait(pending.from_version))) {
      await stopChild();
      scheduleRestart();
    }
  } catch (error: any) {
    event("error", "service.update_exception", { to_version: payload.version, error: String(error?.message || error) });
    if (updater) {
      try {
        updater.kill();
      } catch {
        /* already ended */
      }
    }
    activeUpdater = null;
    if (shuttingDown) return;
    const pending = readUpdateStatus(dataDir).pending || null;
    if (pending) {
      const rolled = await rollbackPending(pending, `Update-Ausnahme: ${String(error?.message || error)}`);
      if (!rolled) process.exit(1);
    }
    if (!shuttingDown && !child) {
      const expected = pending?.from_version || currentVersionSafe();
      if (!(await startAndWait(expected))) {
        await stopChild();
        scheduleRestart();
      }
    }
  } finally {
    updating = false;
  }
}

async function runAutoCheck(): Promise<void> {
  if (!autoEnabled || updating || shuttingDown || !child) return;
  if (!isWithinUpdateWindow(settings.window, new Date())) return;
  try {
    const current = appVersion(root);
    const { payload } = await fetchSignedManifest(settings.url, settings.publicKey);
    const available = compareVersions(payload.version, current) > 0;
    patchUpdateStatus(dataDir, {
      checked_at: Date.now(),
      latest_version: payload.version,
      update_available: available,
      last_check_error: null,
    });
    logUpdate(dataDir, "info", "service.update_check", {
      current_version: current,
      latest_version: payload.version,
      update_available: available,
    });
    if (!available) return;
    const status = readUpdateStatus(dataDir);
    if (!shouldAttemptUpdate(status, payload.version)) {
      logUpdate(dataDir, "info", "service.update_skipped_failed_version", {
        version: payload.version,
        failed_version: status.failed_version || null,
      });
      return;
    }
    await applyUpdate(payload);
  } catch (error: any) {
    const text = String(error?.message || error);
    patchUpdateStatus(dataDir, { checked_at: Date.now(), last_check_error: text });
    event("error", "service.update_check_failed", { error: text });
  }
}

function scheduleCheck(delayMs: number): void {
  if (!autoEnabled || shuttingDown) return;
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = setTimeout(async () => {
    checkTimer = null;
    if (shuttingDown) return;
    await runAutoCheck();
    if (!shuttingDown) scheduleCheck(settings.checkMinutes * 60_000);
  }, Math.max(0, delayMs));
  (checkTimer as any).unref?.();
}

async function shutdown(signal: string): Promise<void> {
  if (shutdownStarted) return;
  shutdownStarted = true;
  shuttingDown = true;
  if (restartTimer) clearTimeout(restartTimer);
  if (checkTimer) clearTimeout(checkTimer);
  event("info", "service.stopping", { signal, pending_update: Boolean(readUpdateStatus(dataDir).pending) });
  const updater = activeUpdater;
  if (updater) {
    try {
      updater.kill("SIGTERM");
    } catch {
      try {
        updater.kill();
      } catch {
        /* already ended */
      }
    }
    const stopped = await Promise.race([updater.exited.then(() => true), Bun.sleep(2000).then(() => false)]);
    if (!stopped) {
      try {
        updater.kill("SIGKILL");
      } catch {
        try {
          updater.kill();
        } catch {
          /* already ended */
        }
      }
      await Promise.race([updater.exited, Bun.sleep(1000)]);
    }
  }
  await stopChild();
  event("info", "service.stopped", { signal });
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("uncaughtException", (error) => {
  event("error", "service.uncaught_exception", { error: String((error as any)?.stack || error) });
  process.exit(1);
});

async function main(): Promise<void> {
  event("info", "service.starting", {
    pid: process.pid,
    version: currentVersionSafe(),
    port: process.env.PORT || "8787",
    host: process.env.HOST || "127.0.0.1",
    automatic_updates: autoEnabled,
    window: settings.window,
    check_minutes: settings.checkMinutes,
  });
  if (settings.auto && configurationIssues.length) {
    for (const issue of configurationIssues) event("error", "service.update_configuration_issue", { issue });
    event("error", "service.automatic_updates_disabled", { reason: "Konfiguration unvollständig oder ungültig." });
  } else if (!settings.auto) {
    event("info", "service.automatic_updates_disabled", { reason: "TEC_UPDATE_AUTO ist nicht gesetzt." });
  }
  await handlePendingAtStartup();
  if (autoEnabled && !shuttingDown) scheduleCheck(settings.initialDelaySeconds * 1000);
}

main().catch((error: any) => {
  event("error", "service.fatal", { error: String(error?.stack || error) });
  process.exit(1);
});
