import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import {
  createExternalBackupArchive,
  getExternalBackupStatus,
  mirrorBackupBundle,
  pruneExternalArchives,
  runExternalRestoreDrill,
  unpackExternalBackupArchive,
} from "../src/server/backup-external";
import { backupKeyPath } from "../src/server/backup-verification";
import {
  backupBundlePaths,
  hashFile,
  manifestFiles,
  verifyBackupBundle,
  type BackupManifest,
} from "../src/server/backup-format";
import { SCHEMA_INDEXES, SCHEMA_TABLES } from "../src/server/schema";

const root = join(import.meta.dir, "..");
const base = mkdtempSync(join(tmpdir(), "tec-backup-external-test-"));
const processes: ReturnType<typeof Bun.spawn>[] = [];
let nextPort = 26800 + Math.floor(Math.random() * 600);
const passphrase = "external-backup-test-passphrase-2026";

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

type ApiResult = { status: number; data: any; headers: Headers };

function sessionCookie(response: Response): string {
  return response.headers.get("set-cookie")?.split(";", 1)[0] || "";
}

async function createSyntheticBundle(
  directory: string,
  name: string,
  marker: string,
): Promise<{ bundlePath: string; keyPath: string; manifest: BackupManifest }> {
  mkdirSync(directory, { recursive: true });
  const bundlePath = join(directory, name);
  const database = new Database(bundlePath);
  database.exec(SCHEMA_TABLES);
  database.exec(SCHEMA_INDEXES);
  database.exec("PRAGMA user_version = 27");
  database.close();
  const keyPath = backupKeyPath(bundlePath);
  writeFileSync(keyPath, `${randomBytes(32).toString("base64")}\n`, { mode: 0o600 });
  const paths = backupBundlePaths(bundlePath);
  mkdirSync(join(paths.filesDir, "uploads", "rooms"), { recursive: true });
  writeFileSync(join(paths.filesDir, "uploads", "rooms", "plan.txt"), marker);
  const files = await manifestFiles(paths.filesDir);
  const manifest: BackupManifest = {
    version: 1,
    name,
    created_at: Date.now(),
    database: { name, size: statSync(bundlePath).size, sha256: await hashFile(bundlePath) },
    key: { name: keyPath.split(/[\\/]/).pop() || "", size: statSync(keyPath).size, sha256: await hashFile(keyPath) },
    files,
  };
  writeFileSync(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { bundlePath, keyPath, manifest };
}

async function waitFor(check: () => boolean | Promise<boolean>, label: string, timeoutMs = 30000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if (await check()) return;
    } catch {
      /* keep waiting */
    }
    await Bun.sleep(250);
  }
  throw new Error(`Timeout: ${label}`);
}

async function bootServer(options: { passphrase: string; externalDir: string; drillHours?: number }) {
  const dataDir = mkdtempSync(join(base, "server-"));
  const port = nextPort++;
  const url = `http://127.0.0.1:${port}`;
  const proc = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "test",
      TEC_DATA_DIR: dataDir,
      TEC_PLUGIN_DIR: join(dataDir, "plugins"),
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: options.passphrase,
      TEC_BACKUP_PASSPHRASE_FILE: "",
      TEC_BACKUP_EXTERNAL_DIR: options.externalDir,
      TEC_BACKUP_DRILL_HOURS: String(options.drillHours ?? 24),
      TEC_BACKUP_KEEP: "3",
      TEC_UPDATE_URL: "",
      TEC_UPDATE_AUTO: "false",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  processes.push(proc);
  await waitFor(async () => {
    if (proc.exitCode !== null) throw new Error(`Server vorzeitig beendet (${proc.exitCode}).`);
    return (await fetch(`${url}/healthz`)).ok;
  }, "test server ready", 25000);
  const stop = async () => {
    try {
      proc.kill();
    } catch {
      /* already stopped */
    }
    await Promise.race([proc.exited, Bun.sleep(3000)]);
  };
  const call = async (method: string, path: string, body?: any, cookie = ""): Promise<ApiResult> => {
    const headers: Record<string, string> = { origin: url };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(url + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let data: any = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* binary or plain text */
    }
    return { status: response.status, data, headers: response.headers };
  };
  return { dataDir, url, proc, stop, call };
}

async function setupAdmin(call: (method: string, path: string, body?: any, cookie?: string) => Promise<ApiResult>, baseUrl: string): Promise<string> {
  const setup = await fetch(`${baseUrl}/api/setup`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({
      username: "backup.admin",
      display_name: "Backup Admin",
      password: "BackupAdmin2026!",
      school_name: "Sicherungsschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    }),
  });
  expect(setup.status).toBe(200);
  const cookie = sessionCookie(setup);
  expect(cookie).toContain("tec_session=");
  return cookie;
}

async function login(call: (method: string, path: string, body?: any, cookie?: string) => Promise<ApiResult>, baseUrl: string, username: string, password: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({ username, password }),
  });
  expect(response.status).toBe(200);
  return sessionCookie(response);
}

describe("encrypted external backup archives", () => {
  test("encrypts the complete bundle and round-trips database, key, manifest and uploads", async () => {
    const work = mkdtempSync(join(base, "unit-roundtrip-"));
    const externalDir = join(work, "external");
    const marker = "upload-marker-external-backup";
    const bundle = await createSyntheticBundle(join(work, "local"), "unit-backup.sqlite", marker);
    const rawKey = readFileSync(bundle.keyPath, "utf8").trim();

    const archive = await createExternalBackupArchive(bundle.bundlePath, { externalDir, passphrase });
    expect(archive.name).toBe("unit-backup.sqlite.tecbackup");
    expect(archive.path).toBe(join(externalDir, archive.name));
    expect(archive.size).toBe(statSync(archive.path).size);
    expect(archive.sha256).toMatch(/^[0-9a-f]{64}$/);

    const bytes = readFileSync(archive.path);
    expect(bytes.subarray(0, 8).toString("ascii")).toBe("TECEXT1\n");
    expect(bytes.includes(Buffer.from("SQLite format 3"))).toBe(false);
    expect(bytes.includes(Buffer.from(marker))).toBe(false);
    expect(bytes.includes(Buffer.from(rawKey))).toBe(false);
    expect(bytes.includes(Buffer.from(passphrase))).toBe(false);

    const target = join(work, "unpacked");
    const unpacked = await unpackExternalBackupArchive(archive.path, target, { passphrase });
    expect(unpacked.manifest.name).toBe("unit-backup.sqlite");
    const verified = await verifyBackupBundle(unpacked.bundlePath);
    expect(verified.ok).toBe(true);
    expect(verified.verification?.checks.manifest).toBe(true);
    expect(verified.verification?.checks.files).toBe(true);
    expect(readFileSync(join(unpacked.filesDir, "uploads", "rooms", "plan.txt"), "utf8")).toBe(marker);
    expect(readFileSync(unpacked.bundlePath).subarray(0, 15).toString("ascii")).toBe("SQLite format 3");

    const wrongTarget = join(work, "wrong");
    await expect(unpackExternalBackupArchive(archive.path, wrongTarget, { passphrase: "wrong-backup-passphrase-2026" })).rejects.toThrow(/entschlüsselt|Passphrase/);
    expect(readdirSync(wrongTarget)).toEqual([]);

    const tampered = join(work, "tampered.tecbackup");
    copyFileSync(archive.path, tampered);
    const tamperedBytes = readFileSync(tampered);
    tamperedBytes[tamperedBytes.length - 20] ^= 0xff;
    writeFileSync(tampered, tamperedBytes);
    const tamperedTarget = join(work, "tampered-target");
    await expect(unpackExternalBackupArchive(tampered, tamperedTarget, { passphrase })).rejects.toThrow(/entschlüsselt|Passphrase|gültig|beschädigt/);
    expect(readdirSync(tamperedTarget)).toEqual([]);
  }, 30000);

  test("mirror and restore drill verify the archive, record status and clean temporary files", async () => {
    const work = mkdtempSync(join(base, "unit-drill-"));
    const externalDir = join(work, "external");
    const status = join(work, "external-status.json");
    const bundle = await createSyntheticBundle(join(work, "local"), "drill-backup.sqlite", "drill-upload");

    const mirrored = await mirrorBackupBundle(bundle.bundlePath, {
      externalDir,
      passphrase,
      statusFile: status,
      assumeVerified: true,
    });
    expect(mirrored.configured).toBe(true);
    expect(mirrored.ok).toBe(true);
    expect(mirrored.archive?.name).toBe("drill-backup.sqlite.tecbackup");
    expect(existsSync(mirrored.archive!.path)).toBe(true);

    const beforeTemps = new Set(readdirSync(tmpdir()).filter((name) => name.startsWith("tec-backup-drill-")));
    const drill = await runExternalRestoreDrill({ externalDir, passphrase, statusFile: status });
    const afterTemps = readdirSync(tmpdir()).filter((name) => name.startsWith("tec-backup-drill-"));
    expect(drill.configured).toBe(true);
    expect(drill.ok, drill.error || "").toBe(true);
    expect(drill.archive).toBe("drill-backup.sqlite.tecbackup");
    expect(drill.backup).toBe("drill-backup.sqlite");
    expect(drill.file_count).toBe(1);
    expect(drill.checks?.manifest).toBe(true);
    expect(drill.checks?.files).toBe(true);
    expect(drill.checks?.full_restore).toBe(true);
    expect(drill.checks?.migrations).toBe(true);
    expect(drill.restore_ok).toBe(true);
    expect(drill.restore?.integrity).toBe(true);
    expect(afterTemps.filter((name) => !beforeTemps.has(name))).toEqual([]);

    const stored = getExternalBackupStatus({ externalDir, statusFile: status });
    expect(stored.configured).toBe(true);
    expect(stored.latest_archive?.name).toBe("drill-backup.sqlite.tecbackup");
    expect(stored.last_mirror?.ok).toBe(true);
    expect(stored.last_drill?.ok).toBe(true);
    expect(stored.archive_count).toBe(1);

    // A damaged external archive must fail the full restore drill.
    const archivePath = mirrored.archive!.path;
    const damaged = readFileSync(archivePath);
    damaged[damaged.length - 20] ^= 0xff;
    writeFileSync(archivePath, damaged);
    const failed = await runExternalRestoreDrill({ externalDir, passphrase, statusFile: status });
    expect(failed.ok).toBe(false);
    expect(failed.error).toBeTruthy();
    const failedStatus = getExternalBackupStatus({ externalDir, statusFile: status });
    expect(failedStatus.last_drill?.ok).toBe(false);
    expect(String(failedStatus.last_drill?.error || "")).not.toBe("");
  }, 30000);

  test("restore drill fails when staging migrations cannot run", async () => {
    const work = mkdtempSync(join(base, "unit-migration-fail-"));
    const externalDir = join(work, "external");
    const status = join(work, "status.json");
    const bundle = await createSyntheticBundle(join(work, "local"), "future-backup.sqlite", "future-upload");
    const database = new Database(bundle.bundlePath);
    database.exec("PRAGMA user_version = 999");
    database.close();
    const paths = backupBundlePaths(bundle.bundlePath);
    const manifest = JSON.parse(readFileSync(paths.manifestPath, "utf8")) as BackupManifest;
    manifest.database.size = statSync(bundle.bundlePath).size;
    manifest.database.sha256 = await hashFile(bundle.bundlePath);
    writeFileSync(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const mirrored = await mirrorBackupBundle(bundle.bundlePath, { externalDir, passphrase, statusFile: status });
    expect(mirrored.ok, mirrored.error || "").toBe(true);
    const drill = await runExternalRestoreDrill({ externalDir, passphrase, statusFile: status });
    expect(drill.ok).toBe(false);
    expect(String(drill.error || "")).toContain("Wiederherstellungs-Staging");
  }, 30000);

  test("refuses unsafe targets or a missing passphrase without damaging the local bundle", async () => {
    const work = mkdtempSync(join(base, "unit-fail-"));
    const externalDir = join(work, "external");
    const status = join(work, "status.json");
    const bundle = await createSyntheticBundle(join(work, "local"), "fail-backup.sqlite", "fail-upload");

    const missingPassphrase = await mirrorBackupBundle(bundle.bundlePath, {
      externalDir,
      passphrase: "",
      statusFile: status,
      assumeVerified: true,
    });
    expect(missingPassphrase.configured).toBe(true);
    expect(missingPassphrase.ok).toBe(false);
    expect(String(missingPassphrase.error)).toContain("Passphrase");
    expect(existsSync(bundle.bundlePath)).toBe(true);
    expect(existsSync(externalDir) ? readdirSync(externalDir).filter((name) => name.endsWith(".tecbackup")) : []).toEqual([]);

    const invalidTarget = join(work, "not-a-directory");
    writeFileSync(invalidTarget, "file");
    const invalid = await mirrorBackupBundle(bundle.bundlePath, {
      externalDir: invalidTarget,
      passphrase,
      statusFile: status,
      assumeVerified: true,
    });
    expect(invalid.ok).toBe(false);
    expect(String(invalid.error)).not.toBe("");
    expect(existsSync(bundle.bundlePath)).toBe(true);
    const verified = await verifyBackupBundle(bundle.bundlePath);
    expect(verified.ok).toBe(true);

    // Missing external settings is a skipped, non-error result.
    const unconfigured = await mirrorBackupBundle(bundle.bundlePath, {
      externalDir: "",
      passphrase,
      statusFile: status,
      assumeVerified: true,
    });
    expect(unconfigured.configured).toBe(false);
    expect(unconfigured.ok).toBe(true);
    expect(unconfigured.skipped).toBe(true);
  }, 30000);

  test("prunes old external archives by retention count", async () => {
    const work = mkdtempSync(join(base, "unit-prune-"));
    const externalDir = join(work, "external");
    const local = join(work, "local");
    for (const index of [1, 2, 3]) {
      const bundle = await createSyntheticBundle(local, `prune-${index}.sqlite`, `prune-${index}`);
      await createExternalBackupArchive(bundle.bundlePath, { externalDir, passphrase });
      await Bun.sleep(20);
    }
    expect(readdirSync(externalDir).filter((name) => name.endsWith(".tecbackup")).length).toBe(3);
    expect(pruneExternalArchives(2, externalDir)).toBe(1);
    const remaining = readdirSync(externalDir).filter((name) => name.endsWith(".tecbackup")).sort();
    expect(remaining.length).toBe(2);
    expect(remaining).toContain("prune-3.sqlite.tecbackup");
    expect(remaining).toContain("prune-2.sqlite.tecbackup");
  }, 30000);
});

describe("external backup API and scheduler", () => {
  test("manual backup mirrors, drills, downloads and protects the archive", async () => {
    const externalDir = mkdtempSync(join(base, "api-external-"));
    const app = await bootServer({ passphrase, externalDir });
    try {
      const adminCookie = await setupAdmin(app.call, app.url);
      mkdirSync(join(app.dataDir, "uploads", "rooms"), { recursive: true });
      const uploadMarker = "api-upload-secret-marker";
      writeFileSync(join(app.dataDir, "uploads", "rooms", "probe.txt"), uploadMarker);

      const backup = await app.call("POST", "/api/admin/backup", {}, adminCookie);
      expect(backup.status, JSON.stringify(backup.data)).toBe(200);
      expect(backup.data.ok).toBe(true);
      expect(backup.data.external.configured).toBe(true);
      expect(backup.data.external.ok, backup.data.external.error || "").toBe(true);
      const archive = backup.data.external.archive;
      expect(archive.name).toMatch(/\.sqlite\.tecbackup$/);
      expect(existsSync(join(externalDir, archive.name))).toBe(true);

      const bytes = readFileSync(join(externalDir, archive.name));
      expect(bytes.subarray(0, 8).toString("ascii")).toBe("TECEXT1\n");
      expect(bytes.includes(Buffer.from(uploadMarker))).toBe(false);
      expect(bytes.includes(Buffer.from("SQLite format 3"))).toBe(false);

      // Only administrators may download the encrypted archive.
      const download = await fetch(`${app.url}/api/admin/backup/external/latest/download`, {
        headers: { cookie: adminCookie },
      });
      expect(download.status).toBe(200);
      expect(download.headers.get("content-disposition") || "").toContain("attachment");
      expect(download.headers.get("content-disposition") || "").toContain(".tecbackup");
      const downloaded = new Uint8Array(await download.arrayBuffer());
      expect(new TextDecoder().decode(downloaded.slice(0, 8))).toBe("TECEXT1\n");

      const diagnostics = await app.call("GET", "/api/admin/diagnostics", undefined, adminCookie);
      expect(diagnostics.status).toBe(200);
      expect(diagnostics.data.external_backup.configured).toBe(true);
      expect(diagnostics.data.external_backup.target).toBe(externalDir);
      expect(diagnostics.data.external_backup.latest_archive?.name).toBe(archive.name);
      expect(diagnostics.data.external_backup.last_mirror?.ok).toBe(true);
      expect(diagnostics.data.external_backup.download_available).toBe(true);

      const drill = await app.call("POST", "/api/admin/backup/external-drill", {}, adminCookie);
      expect(drill.status, JSON.stringify(drill.data)).toBe(200);
      expect(drill.data.ok, drill.data.result?.error || "").toBe(true);
      expect(drill.data.result.backup).toBe(backup.data.file);
      expect(drill.data.result.file_count).toBeGreaterThanOrEqual(1);
      expect(drill.data.result.checks.manifest).toBe(true);
      expect(drill.data.result.checks.files).toBe(true);
      expect(drill.data.result.checks.key_valid).toBe(true);
      expect(drill.data.external.last_drill?.ok).toBe(true);
      expect(drill.data.external.drill_due).toBe(false);

      const teacher = await app.call(
        "POST",
        "/api/admin/users",
        {
          username: "backup.teacher",
          display_name: "Backup Teacher",
          role: "teacher",
          password: "BackupTeacher2026!",
          must_change_password: false,
        },
        adminCookie,
      );
      expect(teacher.status).toBe(201);
      const teacherCookie = await login(app.call, app.url, "backup.teacher", "BackupTeacher2026!");
      expect((await fetch(`${app.url}/api/admin/backup/external/latest/download`)).status).toBe(401);
      expect((await fetch(`${app.url}/api/admin/backup/external/latest/download`, { headers: { cookie: teacherCookie } })).status).toBe(403);
      expect((await app.call("POST", "/api/admin/backup/external-drill", {}, teacherCookie)).status).toBe(403);
      expect((await app.call("GET", "/api/admin/diagnostics", undefined, teacherCookie)).status).toBe(403);

      // Tamper with the newest archive: the next drill must report a failure.
      const archivePath = join(externalDir, archive.name);
      const damaged = readFileSync(archivePath);
      damaged[damaged.length - 20] ^= 0xff;
      writeFileSync(archivePath, damaged);
      const badDrill = await app.call("POST", "/api/admin/backup/external-drill", {}, adminCookie);
      expect(badDrill.status).toBe(200);
      expect(badDrill.data.ok).toBe(false);
      expect(String(badDrill.data.result.error || "")).not.toBe("");
      expect(badDrill.data.external.last_drill?.ok).toBe(false);
    } finally {
      await app.stop();
    }
  }, 60000);

  test("external target without a passphrase does not break the local backup", async () => {
    const externalDir = mkdtempSync(join(base, "api-no-pass-external-"));
    const app = await bootServer({ passphrase: "", externalDir });
    try {
      const adminCookie = await setupAdmin(app.call, app.url);
      const backup = await app.call("POST", "/api/admin/backup", {}, adminCookie);
      expect(backup.status).toBe(200);
      expect(backup.data.ok).toBe(true);
      expect(backup.data.file).toMatch(/\.sqlite$/);
      expect(existsSync(join(app.dataDir, "backups", backup.data.file))).toBe(true);
      expect(backup.data.external.configured).toBe(true);
      expect(backup.data.external.ok).toBe(false);
      expect(readdirSync(externalDir).filter((name) => name.endsWith(".tecbackup"))).toEqual([]);

      const diagnostics = await app.call("GET", "/api/admin/diagnostics", undefined, adminCookie);
      expect(diagnostics.data.external_backup.configured).toBe(true);
      expect(diagnostics.data.external_backup.passphrase_ready).toBe(false);
      expect(diagnostics.data.external_backup.latest_archive).toBeNull();
      expect(diagnostics.data.external_backup.download_available).toBe(false);
      expect(String(diagnostics.data.external_backup.passphrase_message || "")).toContain("TEC_BACKUP_PASSPHRASE");

      const drill = await app.call("POST", "/api/admin/backup/external-drill", {}, adminCookie);
      expect(drill.status).toBe(400);
      expect(drill.data.code).toBe("BACKUP_PASSPHRASE_MISSING");
      const download = await app.call("GET", "/api/admin/backup/external/latest/download", undefined, adminCookie);
      expect(download.status).toBe(404);
      expect(download.data.code).toBe("EXTERNAL_ARCHIVE_NOT_FOUND");
    } finally {
      await app.stop();
    }
  }, 45000);

  test("scheduler mirrors the automatic backup and runs the restore drill periodically", async () => {
    const externalDir = mkdtempSync(join(base, "scheduler-external-"));
    const app = await bootServer({ passphrase, externalDir, drillHours: 1 });
    try {
      const statusPath = join(app.dataDir, "backups", "backup-external-status.json");
      await waitFor(() => {
        const status = readFileSync(statusPath, "utf8");
        return JSON.parse(status).last_drill?.ok === true;
      }, "automatic external mirror and drill", 30000);
      const archives = readdirSync(externalDir).filter((name) => name.endsWith(".tecbackup"));
      expect(archives.length).toBeGreaterThanOrEqual(1);
      const status = JSON.parse(readFileSync(statusPath, "utf8"));
      expect(status.last_mirror?.ok).toBe(true);
      expect(status.last_drill?.ok).toBe(true);
      expect(status.last_drill?.file_count).toBeGreaterThanOrEqual(0);
      expect(readdirSync(join(app.dataDir, "backups")).some((name) => name.endsWith(".sqlite"))).toBe(true);
    } finally {
      await app.stop();
    }
  }, 60000);

  test("restore tool accepts an encrypted external archive and restores database, key and uploads", async () => {
    const externalDir = mkdtempSync(join(base, "restore-external-"));
    const app = await bootServer({ passphrase, externalDir });
    let archivePath = "";
    let backupName = "";
    try {
      const adminCookie = await setupAdmin(app.call, app.url);
      mkdirSync(join(app.dataDir, "uploads", "rooms"), { recursive: true });
      const marker = "restore-upload-marker";
      writeFileSync(join(app.dataDir, "uploads", "rooms", "restore.txt"), marker);
      const backup = await app.call("POST", "/api/admin/backup", {}, adminCookie);
      expect(backup.status).toBe(200);
      expect(backup.data.external.ok, backup.data.external.error || "").toBe(true);
      archivePath = join(externalDir, backup.data.external.archive.name);
      backupName = backup.data.file;
      expect(existsSync(archivePath)).toBe(true);
    } finally {
      await app.stop();
    }

    const restoreDataDir = mkdtempSync(join(base, "restore-target-"));
    const restorePort = nextPort++;
    const child = Bun.spawnSync({
      cmd: [process.execPath, "run", "tools/restore-backup.ts", archivePath, "--yes"],
      cwd: root,
      env: {
        ...process.env,
        PORT: String(restorePort),
        HOST: "127.0.0.1",
        NODE_ENV: "test",
        TEC_DATA_DIR: restoreDataDir,
        TEC_VAULT_KEY: "",
        TEC_BACKUP_PASSPHRASE: passphrase,
        TEC_BACKUP_PASSPHRASE_FILE: "",
        TEC_BACKUP_EXTERNAL_DIR: "",
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60000,
    });
    const stdout = child.stdout.toString();
    const stderr = child.stderr.toString();
    expect(child.exitCode, `${stdout}\n${stderr}`).toBe(0);
    expect(stdout).toContain("Entschlüssele externe Sicherung");
    expect(stdout).toContain("Restore abgeschlossen");
    const restoredDb = join(restoreDataDir, "tecstation.sqlite");
    expect(existsSync(restoredDb)).toBe(true);
    expect(existsSync(join(restoreDataDir, "vault.key"))).toBe(true);
    expect(readFileSync(join(restoreDataDir, "uploads", "rooms", "restore.txt"), "utf8")).toBe("restore-upload-marker");
    const database = new Database(restoredDb, { readonly: true });
    try {
      const admin = database.query("SELECT username FROM users WHERE username = 'backup.admin'").get() as { username?: string } | null;
      expect(admin?.username).toBe("backup.admin");
      const integrity = database.query("PRAGMA integrity_check").get() as Record<string, unknown>;
      expect(String(Object.values(integrity)[0]).toLowerCase()).toBe("ok");
    } finally {
      database.close();
    }
    expect(backupName).toMatch(/\.sqlite$/);
  }, 90000);
});
