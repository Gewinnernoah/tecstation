import { timingSafeEqual } from "node:crypto";
import { statSync } from "node:fs";
import { config } from "./config";
import { getSetting, now, q } from "./db";
import { getStoredBackupVerification, listBackupFiles } from "./backup-verification";
import { getSchedulerStatus } from "./scheduler";

/*
 * Small Prometheus-compatible metrics endpoint for production monitoring.
 * It exposes only aggregate operational values and never secrets, usernames
 * or record content. The endpoint requires TEC_METRICS_TOKEN.
 */

const requestStats = {
  count: 0,
  errors: 0,
  totalMs: 0,
  maxMs: 0,
};

export function recordHttpRequest(durationMs: number, status = 0) {
  const value = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
  requestStats.count += 1;
  requestStats.totalMs += value;
  if (value > requestStats.maxMs) requestStats.maxMs = value;
  if (status >= 500) requestStats.errors += 1;
}

export function metricsAuthorized(req: Request): boolean {
  const expected = config.metricsToken;
  if (!expected) return false;
  const header = req.headers.get("authorization") || "";
  const prefix = "Bearer ";
  if (!header.startsWith(prefix)) return false;
  const supplied = Buffer.from(header.slice(prefix.length), "utf8");
  const wanted = Buffer.from(expected, "utf8");
  return supplied.length === wanted.length && timingSafeEqual(supplied, wanted);
}

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function number(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sample(name: string, value: number, labels: Record<string, string> = {}) {
  const entries = Object.entries(labels);
  const suffix = entries.length
    ? `{${entries.map(([key, label]) => `${key}="${String(label).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`).join(",")}}`
    : "";
  return `${name}${suffix} ${Number.isFinite(value) ? value : 0}`;
}

function metric(lines: string[], name: string, help: string, type: "counter" | "gauge", values: string[]) {
  lines.push(`# HELP ${name} ${help}`);
  lines.push(`# TYPE ${name} ${type}`);
  lines.push(...values);
}

export function renderMetrics(): string {
  const lines: string[] = [];
  const memory = process.memoryUsage();

  let databaseOk = false;
  let schemaVersion = 0;
  let activeSessions = 0;
  try {
    const ts = now();
    schemaVersion = number((q<any>("PRAGMA user_version").get() as any)?.user_version);
    const security = getSetting("security") || {};
    const idleMinutes = Math.max(1, number(security.session_idle_minutes, 20));
    const maxHours = Math.max(1, number(security.session_max_hours, 12));
    activeSessions = number(
      (q<any>(
        `SELECT count(*) AS c FROM sessions s LEFT JOIN users u ON u.id = s.user_id
         WHERE s.revoked = 0
           AND (u.id IS NULL OR u.active = 1)
           AND (COALESCE(u.auto_logout_exempt, 0) = 1
             OR (? - s.last_seen <= COALESCE(NULLIF(u.idle_minutes, 0), ?) * 60000
                 AND ? - s.created_at <= ?))`
      ).get(ts, idleMinutes, ts, maxHours * 3600000) as any)?.c,
    );
    databaseOk = true;
  } catch {
    /* database may be unavailable; other metrics still report */
  }

  metric(lines, "tecstation_build_info", "Build information.", "gauge", [
    sample("tecstation_build_info", 1, { version: config.version }),
  ]);
  metric(lines, "tecstation_up", "1 when the metrics endpoint can serve application metrics.", "gauge", [
    sample("tecstation_up", 1),
  ]);
  metric(lines, "tecstation_database_ok", "1 when the SQLite database answered the metrics queries.", "gauge", [
    sample("tecstation_database_ok", databaseOk ? 1 : 0),
  ]);
  metric(lines, "tecstation_uptime_seconds", "Process uptime in seconds.", "gauge", [
    sample("tecstation_uptime_seconds", Math.round(process.uptime())),
  ]);
  metric(lines, "tecstation_process_resident_memory_bytes", "Resident memory size in bytes.", "gauge", [
    sample("tecstation_process_resident_memory_bytes", memory.rss),
  ]);

  metric(lines, "tecstation_http_requests_total", "HTTP requests served since process start.", "counter", [
    sample("tecstation_http_requests_total", requestStats.count),
  ]);
  metric(lines, "tecstation_http_errors_total", "HTTP responses with status 500 or higher since process start.", "counter", [
    sample("tecstation_http_errors_total", requestStats.errors),
  ]);
  metric(lines, "tecstation_http_request_duration_seconds_sum", "Total time spent serving HTTP requests.", "counter", [
    sample("tecstation_http_request_duration_seconds_sum", requestStats.totalMs / 1000),
  ]);
  metric(lines, "tecstation_http_request_duration_seconds_count", "Number of timed HTTP requests.", "counter", [
    sample("tecstation_http_request_duration_seconds_count", requestStats.count),
  ]);
  metric(lines, "tecstation_http_request_duration_seconds_max", "Longest observed HTTP request duration in seconds.", "gauge", [
    sample("tecstation_http_request_duration_seconds_max", requestStats.maxMs / 1000),
  ]);

  metric(lines, "tecstation_database_size_bytes", "SQLite database file sizes in bytes.", "gauge", [
    sample("tecstation_database_size_bytes", fileSize(config.dbPath), { kind: "main" }),
    sample("tecstation_database_size_bytes", fileSize(`${config.dbPath}-wal`), { kind: "wal" }),
    sample("tecstation_database_size_bytes", fileSize(`${config.dbPath}-shm`), { kind: "shm" }),
  ]);
  metric(lines, "tecstation_database_schema_version", "Current SQLite schema version.", "gauge", [
    sample("tecstation_database_schema_version", schemaVersion),
  ]);
  metric(lines, "tecstation_sessions_active", "Non-revoked server-side sessions within the configured idle and maximum lifetime.", "gauge", [
    sample("tecstation_sessions_active", activeSessions),
  ]);

  let backups: any[] = [];
  try {
    backups = listBackupFiles();
  } catch {
    backups = [];
  }
  const latest = backups[0];
  const verification = getStoredBackupVerification();
  metric(lines, "tecstation_backup_count", "Number of stored backup bundles.", "gauge", [
    sample("tecstation_backup_count", backups.length),
  ]);
  metric(lines, "tecstation_backup_latest_timestamp_seconds", "Creation time of the newest backup.", "gauge", [
    sample("tecstation_backup_latest_timestamp_seconds", latest ? Math.floor(number(latest.at) / 1000) : 0),
  ]);
  metric(lines, "tecstation_backup_latest_size_bytes", "Size of the newest backup database in bytes.", "gauge", [
    sample("tecstation_backup_latest_size_bytes", number(latest?.size)),
  ]);
  metric(lines, "tecstation_backup_verification_ok", "1 when the newest backup passed all verification checks.", "gauge", [
    sample("tecstation_backup_verification_ok", verification?.ok ? 1 : 0),
  ]);
  metric(lines, "tecstation_backup_verification_timestamp_seconds", "Time of the newest backup verification.", "gauge", [
    sample("tecstation_backup_verification_timestamp_seconds", verification?.checked_at ? Math.floor(number(verification.checked_at) / 1000) : 0),
  ]);

  let scheduler: any = {};
  try {
    scheduler = getSchedulerStatus();
  } catch {
    scheduler = {};
  }
  const failedTasks = Array.isArray(scheduler.tasks) ? scheduler.tasks.filter((task: any) => task && task.ok === false).length : 0;
  metric(lines, "tecstation_scheduler_running", "1 while the scheduler is active.", "gauge", [
    sample("tecstation_scheduler_running", scheduler.running ? 1 : 0),
  ]);
  metric(lines, "tecstation_scheduler_last_tick_timestamp_seconds", "Time of the last scheduler tick.", "gauge", [
    sample("tecstation_scheduler_last_tick_timestamp_seconds", scheduler.last_tick ? Math.floor(number(scheduler.last_tick) / 1000) : 0),
  ]);
  metric(lines, "tecstation_scheduler_failed_tasks", "Number of scheduler tasks that failed in the last run.", "gauge", [
    sample("tecstation_scheduler_failed_tasks", failedTasks),
  ]);

  return `${lines.join("\n")}\n`;
}
