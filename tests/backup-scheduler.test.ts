import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Scheduler backups without a backup passphrase must create a normal backup
 * without a key sidecar, log warnings instead of errors and must not fail the
 * backup-verify task. Once a passphrase is configured, the recent unverified
 * backup is replaced by a verified one.
 */

const root = join(import.meta.dir, "..");
const base = mkdtempSync(join(tmpdir(), "tec-backup-scheduler-"));
const dataDir = join(base, "data");
const logFile = join(dataDir, "logs", "app.log");
const backupDir = join(dataDir, "backups");
let nextPort = 25100 + Math.floor(Math.random() * 500);
const processes: ReturnType<typeof Bun.spawn>[] = [];

async function waitFor(check: () => boolean, label: string, timeoutMs = 25000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (check()) return;
    await Bun.sleep(250);
  }
  throw new Error(`Timeout: ${label}`);
}

function sqliteBackups(): string[] {
  try {
    return readdirSync(backupDir).filter((name) => /^backup-.*\.sqlite$/.test(name));
  } catch {
    return [];
  }
}

function readLog(): string {
  try {
    return readFileSync(logFile, "utf8");
  } catch {
    return "";
  }
}

function readVerification(): any {
  try {
    return JSON.parse(readFileSync(join(backupDir, "backup-verification.json"), "utf8"));
  } catch {
    return null;
  }
}

async function startServer(extraEnv: Record<string, string>): Promise<() => Promise<void>> {
  const port = nextPort++;
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "test",
      TEC_DATA_DIR: dataDir,
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "",
      TEC_BACKUP_PASSPHRASE_FILE: "",
      TEC_UPDATE_URL: "",
      TEC_UPDATE_PUBLIC_KEY: "",
      TEC_UPDATE_AUTO: "false",
      TEC_METRICS_TOKEN: "",
      ...extraEnv,
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  processes.push(proc);

  const until = Date.now() + 20000;
  let ready = false;
  while (Date.now() < until) {
    if (proc.exitCode !== null) throw new Error(`Server wurde vorzeitig beendet (Exit-Code ${proc.exitCode}).`);
    try {
      if ((await fetch(`${baseUrl}/healthz`)).ok) {
        ready = true;
        break;
      }
    } catch {
      /* still starting */
    }
    await Bun.sleep(200);
  }
  if (!ready) throw new Error(`Server wurde nicht bereit: ${baseUrl}`);

  return async () => {
    try {
      proc.kill();
    } catch {
      /* already stopped */
    }
    await Promise.race([proc.exited, Bun.sleep(3000)]);
  };
}

afterAll(async () => {
  for (const proc of processes) {
    try {
      proc.kill();
    } catch {
      /* already stopped */
    }
  }
  for (const proc of processes) {
    await Promise.race([proc.exited, Bun.sleep(2000)]);
  }
  try {
    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  } catch {
    /* temp cleanup is best effort */
  }
});

describe("scheduled backups and passphrase handling", () => {
  test("without a passphrase the scheduler warns instead of failing backup tasks", async () => {
    const stop = await startServer({});
    try {
      await waitFor(() => sqliteBackups().length >= 1 && Boolean(readVerification()), "first backup");
      // Let the backup-verify task run in the same startup tick.
      await Bun.sleep(1500);
      const backups = sqliteBackups();
      expect(backups.length).toBeGreaterThanOrEqual(1);
      expect(existsSync(join(backupDir, backups[0].replace(/\.sqlite$/, ".key")))).toBe(false);
      const log = readLog();
      expect(log).toContain("backup created without vault key sidecar");
      expect(log).toContain("automatic backup created without key sidecar");
      expect(log).not.toContain("[ERROR]");
      expect(log).not.toContain("scheduler task failed: backup-verify");
      const verification = readVerification();
      expect(verification.ok).toBe(false);
      expect(String(verification.error)).toContain("Key-Sidecar fehlt");
    } finally {
      await stop();
    }
  }, 40000);

  test("a configured passphrase replaces a recent unverified backup with a verified one", async () => {
    const before = sqliteBackups().length;
    const stop = await startServer({ TEC_BACKUP_PASSPHRASE: "scheduler-test-passphrase-2026" });
    try {
      await waitFor(() => sqliteBackups().length > before, "new verified backup");
      await waitFor(() => readVerification()?.ok === true, "verification ok");
      const verification = readVerification();
      expect(verification.ok).toBe(true);
      expect(verification.checks.key_exists).toBe(true);
      expect(verification.error).toBeNull();
      const newest = String(verification.backup || "");
      expect(newest).toMatch(/^backup-.*\.sqlite$/);
      expect(existsSync(join(backupDir, newest.replace(/\.sqlite$/, ".key")))).toBe(true);
      const log = readLog();
      expect(log).not.toContain("[ERROR]");
      expect(log).not.toContain("scheduler task failed: backup-verify");
    } finally {
      await stop();
    }
  }, 40000);
});
