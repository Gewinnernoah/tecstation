import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { backupBundlePaths } from "../src/server/backup-format";
import {
  clearInstalledPluginFolders,
  copyInstalledPluginFolders,
  snapshotInstalledPlugins,
  validateBackupPluginDirectory,
  validateBackupPluginEntries,
} from "../src/server/backup-plugins";

const root = join(import.meta.dir, "..");
const base = mkdtempSync(join(tmpdir(), "tec-backup-plugins-"));
const processes: ReturnType<typeof Bun.spawn>[] = [];
let nextPort = 28000 + Math.floor(Math.random() * 600);
const passphrase = "backup-plugins-test-passphrase-2026";
const adminPassword = "BackupPluginAdmin2026!";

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

function sessionCookie(headers: Headers): string {
  return headers.get("set-cookie")?.split(";", 1)[0] || "";
}

async function waitFor(check: () => boolean | Promise<boolean>, label: string, timeoutMs = 30000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if (await check()) return;
    } catch {
      /* keep waiting */
    }
    await Bun.sleep(200);
  }
  throw new Error(`Timeout: ${label}`);
}

function writeInstalledPlugin(pluginsDir: string, id: string, marker: string, extraFiles: Record<string, string> = {}): void {
  const directory = join(pluginsDir, id);
  mkdirSync(join(directory, "assets"), { recursive: true });
  writeFileSync(
    join(directory, "plugin.json"),
    `${JSON.stringify(
      {
        id,
        name: "Backup Demo",
        version: "1.0.0",
        description: "Erweiterung für den Sicherungstest",
        author: "TEC Test",
        permission: "authenticated",
        server: "server.js",
        client: "client.js",
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(directory, "package.json"),
    `${JSON.stringify({ name: `tec-plugin-${id}`, private: true, type: "module" }, null, 2)}\n`,
  );
  writeFileSync(
    join(directory, "server.js"),
    `export default function activate(api) {\n  api.get("/ping", (ctx) => ctx.json({ ok: true, marker: ${JSON.stringify(marker)} }));\n}\n`,
  );
  writeFileSync(join(directory, "client.js"), "export default function register() {}\n");
  writeFileSync(join(directory, "assets", "note.txt"), `${marker}-asset\n`);
  for (const [relativePath, content] of Object.entries(extraFiles)) {
    const target = join(directory, ...relativePath.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

async function bootServer(dataDir: string, pluginsDir: string, externalDir = "") {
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
      TEC_PLUGIN_DIR: pluginsDir,
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: passphrase,
      TEC_BACKUP_PASSPHRASE_FILE: "",
      TEC_BACKUP_EXTERNAL_DIR: externalDir,
      TEC_BACKUP_DRILL_HOURS: "24",
      TEC_BACKUP_KEEP: "5",
      TEC_PLUGIN_SCAN_SECONDS: "1",
      TEC_PLUGIN_UPDATE_CHECK_MINUTES: "0",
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
  }, "test server ready");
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
      /* plain text */
    }
    return { status: response.status, data, headers: response.headers };
  };
  const stop = async () => {
    try {
      proc.kill();
    } catch {
      /* already stopped */
    }
    await Promise.race([proc.exited, Bun.sleep(3000)]);
  };
  return { dataDir, pluginsDir, url, proc, stop, call };
}

describe("installed extensions in backup bundles", () => {
  test("validates extension files and rejects invalid paths or declarations", () => {
    const filesDir = join(base, "unit-files.files");
    writeInstalledPlugin(join(filesDir, "plugins"), "backup-demo", "unit-marker");
    const valid = [
      { path: "plugins/backup-demo/plugin.json" },
      { path: "plugins/backup-demo/package.json" },
      { path: "plugins/backup-demo/server.js" },
      { path: "plugins/backup-demo/client.js" },
      { path: "plugins/backup-demo/assets/note.txt" },
    ];
    expect(validateBackupPluginEntries(filesDir, valid)).toEqual([
      { id: "backup-demo", version: "1.0.0", files: 5 },
    ]);
    expect(validateBackupPluginDirectory(join(filesDir, "plugins"))).toEqual([
      { id: "backup-demo", version: "1.0.0", files: 5 },
    ]);

    expect(() => validateBackupPluginEntries(filesDir, [...valid, { path: "plugins/backup-demo/evil.sh" }])).toThrow(
      /Dateityp/,
    );
    expect(() => validateBackupPluginEntries(filesDir, [...valid, { path: "plugins/../escape.txt" }])).toThrow();
    expect(() => validateBackupPluginEntries(filesDir, [...valid, { path: "plugins/failed/plugin.json" }])).toThrow();
    expect(() =>
      validateBackupPluginEntries(
        filesDir,
        valid.filter((entry) => !entry.path.endsWith("server.js")),
      ),
    ).toThrow(/Serverdatei/);

    const extraRoot = join(base, "unit-extra.files", "plugins");
    mkdirSync(extraRoot, { recursive: true });
    writeFileSync(join(extraRoot, "stray.txt"), "not a plugin folder");
    expect(() => validateBackupPluginDirectory(extraRoot)).toThrow(/Unerwartete Datei/);

    const badJsonRoot = join(base, "unit-bad-json.files", "plugins", "bad-plugin");
    mkdirSync(badJsonRoot, { recursive: true });
    writeFileSync(join(badJsonRoot, "plugin.json"), "{not json");
    expect(() => validateBackupPluginDirectory(join(base, "unit-bad-json.files", "plugins"))).toThrow(/kein gültiges JSON/);
  });

  test("handles junk files, legacy folders and rollback copies; refuses unsupported plugin files", () => {
    const source = join(base, "unit-source");
    writeInstalledPlugin(source, "junk-demo", "junk", { "Thumbs.db": "windows-junk", "desktop.ini": "[.ShellClassInfo]" });
    writeInstalledPlugin(join(source, "installed"), "legacy-demo", "legacy");
    mkdirSync(join(source, "broken"), { recursive: true });
    writeFileSync(join(source, "broken", "notes.txt"), "no manifest");

    const destination = join(base, "unit-snapshot", "plugins");
    const snapshot = snapshotInstalledPlugins(source, destination);
    expect(snapshot.plugins.map((plugin) => plugin.id)).toEqual(["junk-demo", "legacy-demo"]);
    expect(snapshot.plugins.find((plugin) => plugin.id === "junk-demo")?.files).toBe(5);
    expect(snapshot.skipped.some((entry) => entry.startsWith("broken:"))).toBe(true);
    expect(existsSync(join(destination, "junk-demo", "Thumbs.db"))).toBe(false);
    expect(existsSync(join(destination, "junk-demo", "desktop.ini"))).toBe(false);
    expect(existsSync(join(destination, "legacy-demo", "plugin.json"))).toBe(true);
    expect(existsSync(join(destination, "legacy-demo", "assets", "note.txt"))).toBe(true);

    writeInstalledPlugin(source, "bad-demo", "bad");
    writeFileSync(join(source, "bad-demo", "tool.sh"), "echo bad");
    expect(() => snapshotInstalledPlugins(source, join(base, "unit-bad-snapshot", "plugins"))).toThrow(
      /nicht sicherbare Dateien/,
    );

    const live = join(base, "unit-live");
    writeInstalledPlugin(live, "old-root", "old-root");
    writeInstalledPlugin(join(live, "installed"), "old-legacy", "old-legacy");
    mkdirSync(join(live, "failed"), { recursive: true });
    writeFileSync(join(live, "failed", "keep.txt"), "keep");
    const safety = join(base, "unit-safety", "plugins");
    expect(copyInstalledPluginFolders(live, safety)).toBeGreaterThan(0);
    clearInstalledPluginFolders(live);
    expect(existsSync(join(live, "old-root"))).toBe(false);
    expect(existsSync(join(live, "installed", "old-legacy"))).toBe(false);
    expect(existsSync(join(live, "failed", "keep.txt"))).toBe(true);
    writeInstalledPlugin(live, "new-plugin", "new");
    clearInstalledPluginFolders(live);
    copyInstalledPluginFolders(safety, live);
    expect(existsSync(join(live, "old-root", "server.js"))).toBe(true);
    expect(existsSync(join(live, "installed", "old-legacy", "server.js"))).toBe(true);
    expect(existsSync(join(live, "new-plugin"))).toBe(false);
    expect(existsSync(join(live, "failed", "keep.txt"))).toBe(true);
  });

  test("includes installed extensions in local and external backups and restores them without GitHub", async () => {
    const work = mkdtempSync(join(base, "e2e-"));
    const dataDir = join(work, "data");
    const pluginsDir = join(work, "plugins");
    const externalDir = join(work, "external");
    writeInstalledPlugin(pluginsDir, "backup-demo", "plugin-from-backup", { "Thumbs.db": "windows-junk" });

    // Management folders and an invalid folder must never enter the backup.
    mkdirSync(join(pluginsDir, "failed"), { recursive: true });
    writeFileSync(join(pluginsDir, "failed", "keep.error.txt"), "failed-package");
    mkdirSync(join(pluginsDir, "tmp", "stage-junk"), { recursive: true });
    writeFileSync(join(pluginsDir, "tmp", "stage-junk", "x.txt"), "temporary");
    mkdirSync(join(pluginsDir, "recovery", "backup-old"), { recursive: true });
    writeFileSync(join(pluginsDir, "recovery", "backup-old", "x.txt"), "recovery");
    mkdirSync(join(pluginsDir, "broken-plugin"), { recursive: true });
    writeFileSync(join(pluginsDir, "broken-plugin", "readme.txt"), "no manifest");

    const app = await bootServer(dataDir, pluginsDir, externalDir);
    let backupFile = "";
    let archiveName = "";
    try {
      const setup = await app.call("POST", "/api/setup", {
        username: "backup.admin",
        display_name: "Backup Admin",
        password: adminPassword,
        school_name: "Sicherungsschule",
        timezone: "Europe/Berlin",
        load_demo: false,
      });
      expect(setup.status, JSON.stringify(setup.data)).toBe(200);
      const adminCookie = sessionCookie(setup.headers);
      expect(adminCookie).toContain("tec_session=");

      await waitFor(async () => {
        const ping = await app.call("GET", "/api/plugins/backup-demo/ping", undefined, adminCookie);
        return ping.status === 200 && ping.data?.marker === "plugin-from-backup";
      }, "installed plugin active");

      const backup = await app.call("POST", "/api/admin/backup", {}, adminCookie);
      expect(backup.status, JSON.stringify(backup.data)).toBe(200);
      expect(backup.data.ok).toBe(true);
      expect(backup.data.verification.ok, backup.data.verification.error || "").toBe(true);
      expect(backup.data.verification.checks.plugins).toBe(true);
      expect(backup.data.plugins).toEqual([{ id: "backup-demo", version: "1.0.0", files: 5 }]);
      expect(backup.data.external.ok, backup.data.external.error || "").toBe(true);
      backupFile = backup.data.file;
      archiveName = backup.data.external.archive.name;

      const backupPath = join(dataDir, "backups", backupFile);
      const paths = backupBundlePaths(backupPath);
      const manifest = JSON.parse(readFileSync(paths.manifestPath, "utf8"));
      const pluginPaths = (manifest.files as { path: string }[])
        .map((entry) => entry.path)
        .filter((path) => path.startsWith("plugins/"))
        .sort();
      expect(pluginPaths).toEqual([
        "plugins/backup-demo/assets/note.txt",
        "plugins/backup-demo/client.js",
        "plugins/backup-demo/package.json",
        "plugins/backup-demo/plugin.json",
        "plugins/backup-demo/server.js",
      ]);
      expect(
        (manifest.files as { path: string }[]).some(
          (entry) =>
            entry.path.includes("/failed/") ||
            entry.path.includes("/tmp/") ||
            entry.path.includes("/recovery/") ||
            entry.path.includes("broken-plugin"),
        ),
      ).toBe(false);
      expect(readFileSync(join(paths.filesDir, "plugins", "backup-demo", "server.js"), "utf8")).toContain(
        "plugin-from-backup",
      );
      const archiveBytes = readFileSync(join(externalDir, archiveName));
      expect(archiveBytes.includes(Buffer.from("plugin-from-backup"))).toBe(false);

      const drill = await app.call("POST", "/api/admin/backup/external-drill", {}, adminCookie);
      expect(drill.status, JSON.stringify(drill.data)).toBe(200);
      expect(drill.data.ok, JSON.stringify(drill.data)).toBe(true);
      expect(drill.data.result.checks.plugins).toBe(true);
      expect(drill.data.result.restore.plugins).toBe(1);
    } finally {
      await app.stop();
    }

    // Restore into a fresh target that already has a stale extension and management data.
    const restoreDataDir = join(work, "restore-data");
    const restorePluginsDir = join(work, "restore-plugins");
    writeInstalledPlugin(restorePluginsDir, "stale-extension", "stale");
    writeInstalledPlugin(join(restorePluginsDir, "installed"), "legacy-stale", "legacy-stale");
    mkdirSync(join(restorePluginsDir, "failed"), { recursive: true });
    writeFileSync(join(restorePluginsDir, "failed", "keep.txt"), "keep-me");

    const archivePath = join(externalDir, archiveName);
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
        TEC_PLUGIN_DIR: restorePluginsDir,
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
    expect(stdout).toContain("Erweiterungen: 1 (backup-demo v1.0.0)");
    expect(stdout).toContain("Restore abgeschlossen");
    expect(existsSync(join(restorePluginsDir, "backup-demo", "plugin.json"))).toBe(true);
    expect(readFileSync(join(restorePluginsDir, "backup-demo", "server.js"), "utf8")).toContain("plugin-from-backup");
    expect(readFileSync(join(restorePluginsDir, "backup-demo", "assets", "note.txt"), "utf8")).toBe(
      "plugin-from-backup-asset\n",
    );
    expect(existsSync(join(restorePluginsDir, "stale-extension"))).toBe(false);
    expect(existsSync(join(restorePluginsDir, "installed", "legacy-stale"))).toBe(false);
    expect(readFileSync(join(restorePluginsDir, "failed", "keep.txt"), "utf8")).toBe("keep-me");
    const safetyDirs = readdirSync(restoreDataDir).filter((name) => name.startsWith("restore-safety-"));
    expect(safetyDirs.length).toBe(1);
    expect(readFileSync(join(restoreDataDir, safetyDirs[0], "plugins", "stale-extension", "server.js"), "utf8")).toContain(
      "stale",
    );
    expect(
      existsSync(join(restoreDataDir, safetyDirs[0], "plugins", "installed", "legacy-stale", "server.js")),
    ).toBe(true);

    // Starting the restored server must activate the extension from restored files without any GitHub access.
    const restored = await bootServer(restoreDataDir, restorePluginsDir, "");
    try {
      const login = await restored.call("POST", "/api/auth/login", { username: "backup.admin", password: adminPassword });
      expect(login.status, JSON.stringify(login.data)).toBe(200);
      const cookie = /tec_session=[^;]+/.exec(login.headers.get("set-cookie") || "")?.[0] || "";
      expect(cookie).toContain("tec_session=");
      const ping = await restored.call("GET", "/api/plugins/backup-demo/ping", undefined, cookie);
      expect(ping.status, JSON.stringify(ping.data)).toBe(200);
      expect(ping.data).toMatchObject({ ok: true, marker: "plugin-from-backup" });
    } finally {
      await restored.stop();
    }
  }, 90000);

  test("restore with a plugin-free backup removes installed extensions at the target", async () => {
    const work = mkdtempSync(join(base, "empty-"));
    const dataDir = join(work, "data");
    const pluginsDir = join(work, "plugins");
    mkdirSync(join(pluginsDir, "failed"), { recursive: true });
    writeFileSync(join(pluginsDir, "failed", "source.txt"), "source-failed");
    const app = await bootServer(dataDir, pluginsDir, "");
    let backupFile = "";
    try {
      const setup = await app.call("POST", "/api/setup", {
        username: "backup.admin",
        display_name: "Backup Admin",
        password: adminPassword,
        school_name: "Sicherungsschule",
        timezone: "Europe/Berlin",
        load_demo: false,
      });
      expect(setup.status, JSON.stringify(setup.data)).toBe(200);
      const cookie = sessionCookie(setup.headers);
      const backup = await app.call("POST", "/api/admin/backup", {}, cookie);
      expect(backup.status, JSON.stringify(backup.data)).toBe(200);
      expect(backup.data.plugins).toEqual([]);
      expect(backup.data.verification.checks.plugins).toBe(true);
      backupFile = backup.data.file;
    } finally {
      await app.stop();
    }

    const restoreDataDir = join(work, "restore-data");
    const restorePluginsDir = join(work, "restore-plugins");
    writeInstalledPlugin(restorePluginsDir, "stale-root", "stale-root");
    writeInstalledPlugin(join(restorePluginsDir, "installed"), "stale-legacy", "stale-legacy");
    mkdirSync(join(restorePluginsDir, "failed"), { recursive: true });
    writeFileSync(join(restorePluginsDir, "failed", "keep.txt"), "keep-me");

    const restorePort = nextPort++;
    const child = Bun.spawnSync({
      cmd: [process.execPath, "run", "tools/restore-backup.ts", join(dataDir, "backups", backupFile), "--yes"],
      cwd: root,
      env: {
        ...process.env,
        PORT: String(restorePort),
        HOST: "127.0.0.1",
        NODE_ENV: "test",
        TEC_DATA_DIR: restoreDataDir,
        TEC_PLUGIN_DIR: restorePluginsDir,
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
    expect(stdout).toContain("Erweiterungen: 0");
    expect(existsSync(join(restorePluginsDir, "stale-root"))).toBe(false);
    expect(existsSync(join(restorePluginsDir, "installed", "stale-legacy"))).toBe(false);
    expect(readFileSync(join(restorePluginsDir, "failed", "keep.txt"), "utf8")).toBe("keep-me");
  }, 90000);
});
