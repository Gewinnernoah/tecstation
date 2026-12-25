import { chmodSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { isValidBackupPassphrase, MIN_BACKUP_PASSPHRASE_LENGTH } from "../shared/backup";

/**
 * Central configuration. Everything is resolved once at boot so that
 * filesystem locations, limits and defaults live in exactly one place.
 * Runtime-editable values live in the `settings` table (admin UI) and are
 * layered on top of these safe defaults.
 */

const root = resolve(import.meta.dir, "..", "..");

function readPackageVersion(rootDir: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8"));
    if (typeof pkg?.version === "string" && /^\d+\.\d+\.\d+$/.test(pkg.version)) return pkg.version;
  } catch {
    /* fall back below */
  }
  return "0.0.0";
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function envFlag(name: string): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export const config = {
  root,
  webDir: join(root, "src", "web"),
  dataDir: process.env.TEC_DATA_DIR ? resolve(process.env.TEC_DATA_DIR) : join(root, "data"),
  get dbPath() {
    return join(this.dataDir, "tecstation.sqlite");
  },
  get uploadDir() {
    return join(this.dataDir, "uploads");
  },
  get signatureDir() {
    return join(this.dataDir, "signatures");
  },
  get backupDir() {
    return join(this.dataDir, "backups");
  },
  get logDir() {
    return join(this.dataDir, "logs");
  },
  get pluginsDir() {
    const custom = process.env.TEC_PLUGIN_DIR?.trim();
    return custom ? resolve(custom) : join(this.dataDir, "plugins");
  },
  host: process.env.HOST || "127.0.0.1",
  port: envInt("PORT", 8787, 1, 65535),
  isProduction: process.env.NODE_ENV === "production",
  /**
   * Only enable behind a reverse proxy that overwrites X-Forwarded-* headers.
   * Otherwise a client could spoof its address and the request scheme.
   */
  trustProxy: envFlag("TEC_TRUST_PROXY"),
  sessionCookie: "tec_session",
  maxJsonBytes: 2 * 1024 * 1024,
  maxUploadBytes: envInt("TEC_MAX_UPLOAD_MB", 250, 1, 2048) * 1024 * 1024,
  pluginMaxBytes: envInt("TEC_PLUGIN_MAX_MB", 5, 1, 50) * 1024 * 1024,
  pluginScanSeconds: envInt("TEC_PLUGIN_SCAN_SECONDS", 2, 1, 60),
  /** Minutes between automatic GitHub release checks for installed extensions; 0 disables the timer. */
  pluginUpdateCheckMinutes: envInt("TEC_PLUGIN_UPDATE_CHECK_MINUTES", 360, 0, 10080),
  /** Optional token for private extension repositories or higher GitHub API rate limits. */
  githubToken: process.env.TEC_GITHUB_TOKEN?.trim() || "",
  backupKeep: envInt("TEC_BACKUP_KEEP", 14, 1, 365),
  /** Optional second backup target directory (USB drive, network share, sync folder). */
  get backupExternalDir() {
    const raw = process.env.TEC_BACKUP_EXTERNAL_DIR?.trim();
    return raw ? resolve(raw) : "";
  },
  /** Hours between automatic full restore drills against the encrypted external archive. */
  backupDrillHours: envInt("TEC_BACKUP_DRILL_HOURS", 24, 1, 720),
  /**
   * WAL plus NORMAL stays consistent across application crashes. Set
   * TEC_SQLITE_SYNCHRONOUS=FULL or EXTRA to also fsync every commit for
   * power-loss durability (slower on Windows and network storage).
   */
  sqliteSynchronous: (() => {
    const raw = process.env.TEC_SQLITE_SYNCHRONOUS?.trim().toUpperCase();
    return raw === "FULL" || raw === "EXTRA" ? raw : "NORMAL";
  })() as "NORMAL" | "FULL" | "EXTRA",
  get backupPassphraseFile() {
    return process.env.TEC_BACKUP_PASSPHRASE_FILE?.trim() || "";
  },
  get backupPassphrase() {
    const file = process.env.TEC_BACKUP_PASSPHRASE_FILE?.trim();
    if (file) return readFileSync(file, "utf8").trim();
    return process.env.TEC_BACKUP_PASSPHRASE?.trim() || "";
  },
  /** True when TEC_VAULT_KEY overrides the file key; production should keep it unset. */
  vaultKeyFromEnv: Boolean(process.env.TEC_VAULT_KEY?.trim()),
  /** Optional bearer token that enables the read-only /metrics endpoint. */
  metricsToken: process.env.TEC_METRICS_TOKEN?.trim() || "",
  appName: "TEC Station",
  version: readPackageVersion(root),
};

/** Describe problems with TEC_BACKUP_PASSPHRASE_FILE without reading its content. */
export function backupPassphraseFileIssue(): string | null {
  const file = config.backupPassphraseFile;
  if (!file) return null;
  try {
    const stat = statSync(file);
    if (!stat.isFile()) return "TEC_BACKUP_PASSPHRASE_FILE zeigt nicht auf eine Datei.";
    if (process.platform !== "win32" && (stat.mode & 0o077) !== 0)
      return "TEC_BACKUP_PASSPHRASE_FILE ist für andere Benutzer lesbar. Setze die Dateirechte auf 600.";
  } catch {
    return "TEC_BACKUP_PASSPHRASE_FILE ist nicht lesbar.";
  }
  return null;
}

export type BackupPassphraseStatus =
  | { ok: true; source: "env" | "file" }
  | { ok: false; reason: "missing" | "too_short" | "unreadable"; message: string };

/** Describe whether a usable backup passphrase is configured, without exposing its value. */
export function backupPassphraseStatus(): BackupPassphraseStatus {
  const file = config.backupPassphraseFile;
  let value = "";
  if (file) {
    try {
      value = readFileSync(file, "utf8").trim();
    } catch {
      return {
        ok: false,
        reason: "unreadable",
        message: "TEC_BACKUP_PASSPHRASE_FILE ist nicht lesbar. Dateipfad und Zugriffsrechte prüfen.",
      };
    }
  } else {
    value = String(process.env.TEC_BACKUP_PASSPHRASE || "").trim();
  }
  if (!value) {
    return {
      ok: false,
      reason: "missing",
      message: "TEC_BACKUP_PASSPHRASE oder TEC_BACKUP_PASSPHRASE_FILE ist nicht gesetzt.",
    };
  }
  if (!isValidBackupPassphrase(value)) {
    return {
      ok: false,
      reason: "too_short",
      message: `Die Backup-Passphrase muss mindestens ${MIN_BACKUP_PASSPHRASE_LENGTH} Zeichen lang sein.`,
    };
  }
  return { ok: true, source: file ? "file" : "env" };
}

export function ensureDirs() {
  for (const dir of [
    config.dataDir,
    config.uploadDir,
    config.backupDir,
    config.logDir,
    join(config.uploadDir, "rooms"),
    join(config.uploadDir, "tickets"),
    join(config.uploadDir, "repairs"),
    join(config.uploadDir, "prints"),
    join(config.uploadDir, "plan"),
  ]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Windows only maps the write bit; Linux/macOS must not expose the
    // database, uploaded files or logs to other local accounts.
    try {
      chmodSync(dir, 0o700);
    } catch {
      /* read-only media or a Windows ACL managed by the installer */
    }
  }
}
