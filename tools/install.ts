/**
 * TEC Station installer.
 *
 * Prepares a local installation without administrator rights:
 *   - verifies the Bun version and the pinned lockfile
 *   - downloads the newest app files from GitHub (branch main) and applies them
 *   - installs dependencies from the lockfile (no lifecycle scripts)
 *   - builds server and browser bundles
 *   - creates the data directory with permissions for the current user only
 *   - starts the server on loopback and opens the first-run setup
 *
 * Account creation and the administrator password stay in the browser setup
 * screen, so the installer never handles credentials or writes secrets.
 *
 * Usage:
 *   bun run setup
 *   bun run setup -- --port 8787 --data-dir ./data --no-start
 */

import { Database } from "bun:sqlite";
import { chmodSync, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { restoreManagedApp } from "../src/server/update-format";
import { applyLatestSource, GITHUB_SOURCE_REF, GITHUB_SOURCE_REPO } from "./install-github";

const root = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);

function argValue(name: string): string | undefined {
  const withEquals = args.find((arg) => arg.startsWith(`${name}=`));
  if (withEquals) return withEquals.slice(name.length + 1);
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function hasFlag(name: string): boolean {
  return args.includes(name);
}

function fail(message: string): never {
  throw new Error(message);
}

function say(step: string, message: string) {
  console.log(`${step.padEnd(9)} ${message}`);
}

function line() {
  console.log("─".repeat(68));
}

function validateArgs() {
  const flags = new Set([
    "--no-start",
    "--no-open",
    "--skip-update",
    "--skip-install",
    "--skip-build",
    "--allow-elevated",
    "--help",
    "-h",
  ]);

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--port" || arg === "--data-dir") {
      const value = args[i + 1];
      if (!value || value.startsWith("--")) fail(`Option ${arg} erwartet einen Wert.`);
      i++;
      continue;
    }
    if (arg.startsWith("--port=") || arg.startsWith("--data-dir=")) {
      if (arg.endsWith("=")) fail(`Option ${arg.slice(0, -1)} erwartet einen Wert.`);
      continue;
    }
    if (!flags.has(arg)) fail(`Unbekannte Option: ${arg}\n  Mit --help werden alle Optionen angezeigt.`);
  }
}

function printHelp() {
  console.log(`
TEC Station Installer

  bun run setup -- [Optionen]

Optionen:
  --port <1024-65535>   HTTP-Port (Standard: 8787)
  --data-dir <Pfad>     Datenverzeichnis (Standard: ./data)
  --no-start            Nur installieren, Server nicht starten
  --no-open             Browser nach dem Start nicht öffnen
  --skip-update         Lokale Dateien verwenden und nicht von GitHub laden
  --skip-install        Abhängigkeiten nicht erneut installieren
  --skip-build          Bundle nicht erneut bauen
  --allow-elevated      Ausführung mit Administratorrechten erlauben
  --help                Diese Hilfe anzeigen

Der Installer lädt vor der Installation immer die neueste Version von GitHub
(Gewinnernoah/tecstation, Zweig main) und ersetzt damit die Programmdateien.
Daten, .git, node_modules und .build bleiben unberührt. Mit --skip-update
werden nur die lokalen Dateien verwendet.

Der Installer bindet ausschließlich an 127.0.0.1. Die Ersteinrichtung
(Schule, Administrator, Passwort) erfolgt danach im Browser.
`.trim());
}

function ensureNotElevated() {
  if (hasFlag("--allow-elevated")) return;

  let elevated = false;
  if (process.platform === "win32") {
    // `net session` requires an elevated token. The installer does not.
    const probe = Bun.spawnSync(["net", "session"], { stdout: "ignore", stderr: "ignore" });
    elevated = probe.exitCode === 0;
  } else if (typeof process.getuid === "function") {
    elevated = process.getuid() === 0;
  }

  if (elevated) {
    fail(
      "Bitte den Installer ohne Administratorrechte ausführen.\n" +
        "  Das Datenverzeichnis soll dem angemeldeten Benutzer gehören.\n" +
        "  Nur falls wirklich nötig: --allow-elevated verwenden."
    );
  }
}

function ensureBunVersion() {
  const [major, minor] = Bun.version.split(".").map(Number);
  if (major < 1 || (major === 1 && minor < 2)) {
    fail(`Bun 1.2 oder neuer wird benötigt (gefunden: ${Bun.version}).`);
  }
}

function readPackage() {
  const packagePath = join(root, "package.json");
  if (!existsSync(packagePath)) fail("package.json wurde nicht gefunden. Bitte den Installer im Projektordner ausführen.");
  let pkg: any;
  try {
    pkg = JSON.parse(readFileSync(packagePath, "utf8"));
  } catch {
    fail("package.json ist ungültig.");
  }
  if (pkg?.name !== "tecstation") fail("Dieser Ordner ist keine TEC-Station-Installation.");
  return pkg;
}

function parsePort(): number {
  const explicit = argValue("--port");
  const fromEnvironment = Number(process.env.PORT);
  const environmentPort =
    Number.isInteger(fromEnvironment) && fromEnvironment >= 1024 && fromEnvironment <= 65535
      ? String(fromEnvironment)
      : "8787";
  const port = Number(explicit ?? environmentPort);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    fail("Der Port muss eine ganze Zahl zwischen 1024 und 65535 sein.");
  }
  return port;
}

function parseDataDir(): string {
  const raw = argValue("--data-dir") || process.env.TEC_DATA_DIR || "data";
  const dir = resolve(root, raw);
  if (dir === root) fail("Das Datenverzeichnis darf nicht der Projektordner selbst sein.");
  if (existsSync(dir) && !statSync(dir).isDirectory()) fail(`Der Pfad ist kein Verzeichnis: ${dir}`);
  return dir;
}


async function run(command: string[], label: string) {
  const child = Bun.spawn(command, {
    cwd: root,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await child.exited;
  if (code !== 0) fail(`${label} fehlgeschlagen (Exit-Code ${code}).`);
}

async function updateFromGitHub(): Promise<string> {
  if (hasFlag("--skip-update")) {
    say("GitHub", "Aktualisierung von GitHub übersprungen (--skip-update).");
    return "";
  }
  say("GitHub", `Lade neueste Version von GitHub (${GITHUB_SOURCE_REPO}, ${GITHUB_SOURCE_REF}) …`);
  try {
    const result = await applyLatestSource({
      appRoot: root,
      archiveUrl: process.env.TEC_INSTALL_SOURCE_URL?.trim() || undefined,
      keepSnapshot: true,
    });
    say(
      "GitHub",
      `Version ${result.version} geladen (${result.files} Dateien, ${Math.max(1, Math.round(result.bytes / 1024))} KB).`
    );
    return result.rollbackDir || "";
  } catch (error: any) {
    throw new Error(
      `Die neueste Version konnte nicht von GitHub geladen werden: ${String(error?.message || error)}\n` +
        "  Internetverbindung und GitHub-Erreichbarkeit prüfen.\n" +
        "  Ohne Aktualisierung die lokalen Dateien verwenden: --skip-update"
    );
  }
}

async function checkBackupPassphrase() {
  let status: { ok: boolean; message?: string };
  try {
    const { backupPassphraseStatus } = await import("../src/server/config");
    status = backupPassphraseStatus();
  } catch (error: any) {
    status = { ok: false, message: String(error?.message || error) };
  }
  if (status.ok) return;
  say("Hinweis", `Backup-Passphrase nicht nutzbar: ${status.message || "TEC_BACKUP_PASSPHRASE fehlt."}`);
  console.log("  Automatische Sicherungen enthalten dann keinen Schlüssel und sind nicht vollständig wiederherstellbar.");
  if (process.platform === "win32") {
    console.log('  Vor dem Start oder Neustart in PowerShell setzen: $env:TEC_BACKUP_PASSPHRASE = "mindestens-12-zeichen"');
  } else {
    console.log('  Vor dem Start oder Neustart setzen: TEC_BACKUP_PASSPHRASE="mindestens-12-zeichen"');
  }
  console.log("  Sichere Aufbewahrung und Wiederherstellung: BETRIEB.md, Abschnitt Sicherung (Backup).");
}

async function installDependencies() {
  const lockfile = ["bun.lock", "bun.lockb"].find((name) => existsSync(join(root, name)));
  if (!lockfile) fail("Keine Bun-Lockfile gefunden. Die Installation wird aus Sicherheitsgründen abgebrochen.");
  if (!existsSync(join(root, "node_modules"))) say("Schritt 2", "Installiere Abhängigkeiten …");
  else say("Schritt 2", "Prüfe Abhängigkeiten anhand der Lockfile …");

  await run(
    [
      process.execPath,
      "install",
      "--frozen-lockfile",
      "--ignore-scripts",
      "--production",
      "--registry=https://registry.npmjs.org",
      "--no-progress",
    ],
    "Abhängigkeiten installieren"
  );
}

async function buildApplication() {
  say("Schritt 3", "Baue Server und Web-App …");
  await run([process.execPath, "run", "build"], "Build");
}

async function prepareDataDir(dataDir: string) {
  process.umask(0o077);
  process.env.TEC_DATA_DIR = dataDir;
  const { ensureDirs } = await import("../src/server/config");
  ensureDirs();
  secureDataDir(dataDir);
}

function currentWindowsUser(): string {
  try {
    const whoami = join(process.env.SystemRoot || "C:\\Windows", "System32", "whoami.exe");
    const result = Bun.spawnSync([whoami], { stdout: "pipe", stderr: "ignore" });
    if (result.exitCode === 0) {
      const name = result.stdout.toString().trim();
      if (name) return name;
    }
  } catch {
    /* fall back to environment */
  }
  const domain = process.env.USERDOMAIN;
  const user = process.env.USERNAME;
  return [domain, user].filter(Boolean).join("\\");
}

function secureDataDir(dataDir: string) {
  say("Schritt 4", "Schütze das Datenverzeichnis …");
  say("", dataDir);

  if (process.platform !== "win32") {
    chmodSync(dataDir, 0o700);
    return;
  }

  const user = currentWindowsUser();
  if (!user) fail("Der aktuelle Windows-Benutzer konnte nicht ermittelt werden.");

  const grants = [
    `${user}:(OI)(CI)F`,
    "*S-1-5-18:(OI)(CI)F",
    "*S-1-5-32-544:(OI)(CI)F",
  ];

  // Set the private, inheritable ACL on the directory first. Do not pass /T
  // here: combining /inheritance:r with /T strips the ACLs of existing files.
  const directory = Bun.spawnSync(
    ["icacls", dataDir, "/inheritance:r", "/grant:r", ...grants],
    { stdout: "pipe", stderr: "pipe" }
  );
  if (directory.exitCode !== 0) {
    const details = directory.stderr.toString().trim() || directory.stdout.toString().trim();
    fail(
      "Die Zugriffsrechte des Datenverzeichnisses konnten nicht gesetzt werden.\n" +
        "  Der Ordner muss auf einem Dateisystem mit Windows-ACLs liegen (nicht FAT/exFAT).\n" +
        (details ? `  icacls: ${details}` : "")
    );
  }

  // Existing installs may contain files whose ACLs predate the private
  // directory ACL. Reset them so they inherit the protected permissions.
  const children = Bun.spawnSync(
    ["icacls", `${dataDir}\\*`, "/reset", "/T", "/C"],
    { stdout: "pipe", stderr: "pipe" }
  );
  if (children.exitCode !== 0) {
    const details = children.stderr.toString().trim() || children.stdout.toString().trim();
    fail(
      "Die Zugriffsrechte vorhandener Dateien konnten nicht gesetzt werden.\n" +
        (details ? `  icacls: ${details}` : "")
    );
  }
}

function needsSetup(dbPath: string): boolean {
  if (!existsSync(dbPath)) return true;

  let db: Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true });
    const row = db.query<any, []>("SELECT count(*) AS c FROM users").get();
    return Number(row?.c || 0) === 0;
  } catch (error: any) {
    if (String(error?.message || "").toLowerCase().includes("no such table")) return true;
    fail(
      "Die vorhandene Datenbank konnte nicht gelesen werden. Bitte zuerst sichern und prüfen.\n" +
        `  ${dbPath}\n  ${String(error?.message || error)}`
    );
  } finally {
    db?.close();
  }
  return true;
}

async function serverHealth(port: number): Promise<"ok" | "degraded" | "other" | "down"> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(900),
    });
    const data: any = await response.json().catch(() => null);
    // A TEC Station with a degraded database still answers 503 with its health JSON.
    if (data && typeof data.version === "string" && (data.status === "ok" || data.status === "degraded")) {
      return data.status === "ok" ? "ok" : "degraded";
    }
    return "other";
  } catch {
    return "down";
  }
}

async function setupStatus(port: number): Promise<any> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/setup/status`, {
      signal: AbortSignal.timeout(900),
    });
    return await response.json();
  } catch {
    return null;
  }
}

function openBrowser(url: string) {
  try {
    const command =
      process.platform === "win32"
        ? ["cmd", "/c", "start", "", url]
        : process.platform === "darwin"
          ? ["open", url]
          : ["xdg-open", url];
    const child = Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    (child as any).unref?.();
  } catch {
    console.log(`  Bitte manuell öffnen: ${url}`);
  }
}

async function waitForServer(port: number, child: ReturnType<typeof Bun.spawn>): Promise<boolean> {
  let exited = false;
  child.exited.then(() => {
    exited = true;
  });

  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    if (exited) return false;
    if ((await serverHealth(port)) === "ok") return true;
    await Bun.sleep(300);
  }
  return false;
}

async function startServer(port: number, dataDir: string, open: boolean) {
  const running = await serverHealth(port);
  if (running === "other") {
    fail(`Port ${port} ist bereits durch eine andere Anwendung belegt. Bitte --port verwenden.`);
  }
  if (running === "degraded") {
    fail(`Auf Port ${port} antwortet TEC Station, meldet aber eine gestörte Datenbank. Bitte zuerst die Ursache beheben und die Daten sichern.`);
  }
  if (running === "ok") {
    const url = `http://127.0.0.1:${port}/`;
    console.log(`\nTEC Station läuft bereits unter ${url}`);
    if (open) openBrowser(url);
    return;
  }

  say("Schritt 5", `Starte TEC Station auf http://127.0.0.1:${port} …`);
  const child = Bun.spawn([process.execPath, "run", "src/server/index.ts"], {
    cwd: root,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "production",
      TEC_DATA_DIR: dataDir,
    },
  });

  const shutdown = () => {
    try {
      child.kill();
    } catch {
      /* already stopped */
    }
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  if (!(await waitForServer(port, child))) {
    shutdown();
    fail(
      "Der Server wurde nicht rechtzeitig bereit.\n" +
        "  Bitte die Ausgabe oben und data/logs/app.log prüfen."
    );
  }

  const status = await setupStatus(port);
  const url = `http://127.0.0.1:${port}/`;
  console.log("\n" + "─".repeat(68));
  if (status?.needs_setup) {
    console.log("Ersteinrichtung: Schule, Administrator und Passwort im Browser festlegen.");
  } else {
    console.log("Installation ist eingerichtet. Anmeldung im Browser.");
  }
  console.log(`  ${url}`);
  console.log("  Stoppen mit Strg+C.");
  console.log("─".repeat(68));

  if (open) openBrowser(url);

  const code = await child.exited;
  if (code && code !== 130) process.exitCode = code;
}

async function main() {
  if (hasFlag("--help") || hasFlag("-h")) {
    printHelp();
    return;
  }
  validateArgs();

  line();
  console.log("  TEC Station · Installer");
  line();

  say("Schritt 1", "Prüfe Voraussetzungen …");
  ensureBunVersion();
  readPackage();
  ensureNotElevated();

  const port = parsePort();
  const dataDir = parseDataDir();
  const noStart = hasFlag("--no-start");
  const open = !hasFlag("--no-open") && Boolean(process.stdout.isTTY);

  // Check the port before touching app files: a running server keeps serving
  // src/web from disk and must not see replaced files without a restart.
  const runningBeforeUpdate = await serverHealth(port);
  if (runningBeforeUpdate === "other") {
    fail(`Port ${port} ist bereits durch eine andere Anwendung belegt. Bitte --port verwenden.`);
  }
  if (runningBeforeUpdate === "degraded") {
    fail(
      `Auf Port ${port} antwortet TEC Station, meldet aber eine gestörte Datenbank. Bitte zuerst die Ursache beheben und die Daten sichern.`
    );
  }
  if (runningBeforeUpdate === "ok") {
    const url = `http://127.0.0.1:${port}/`;
    console.log(`\nTEC Station läuft bereits unter ${url}`);
    console.log("  Programmdateien werden nicht verändert. Zum Aktualisieren TEC Station zuerst stoppen.");
    if (open && !noStart) openBrowser(url);
    return;
  }

  let rollbackDir = "";
  let keepRollback = false;
  try {
    rollbackDir = await updateFromGitHub();
    readPackage();

    if (!hasFlag("--skip-install")) {
      await installDependencies();
    } else {
      say("Schritt 2", "Abhängigkeiten übersprungen.");
    }

    if (!hasFlag("--skip-build")) {
      await buildApplication();
    } else {
      say("Schritt 3", "Build übersprungen.");
    }

    await prepareDataDir(dataDir);
    const dbPath = join(dataDir, "tecstation.sqlite");
    const freshInstall = needsSetup(dbPath);

    await checkBackupPassphrase();

    if (freshInstall) {
      console.log("\nNeue Installation: Die Einrichtung wird nach dem Start im Browser geöffnet.");
    } else {
      console.log("\nBestehende Installation erkannt: Datenbank und Daten bleiben unverändert.");
    }

    if (noStart) {
      console.log("\n" + "─".repeat(68));
      console.log("Installation abgeschlossen.");
      console.log(`  Daten: ${dataDir}`);
      console.log(`  Port:  ${port}`);
      console.log(process.platform === "win32" ? "\nStarten (PowerShell):" : "\nStarten:");
      if (process.platform === "win32") {
        console.log(`  $env:PORT = "${port}"`);
        console.log(`  $env:TEC_DATA_DIR = "${dataDir}"`);
        console.log("  bun run start");
      } else {
        console.log(`  PORT=${port} TEC_DATA_DIR="${dataDir}" bun run start`);
      }
      console.log("\nOder als Kiosk: bun run desktop");
      console.log("─".repeat(68));
      return;
    }

    await startServer(port, dataDir, open);
  } catch (error: any) {
    if (rollbackDir) {
      try {
        restoreManagedApp(root, rollbackDir);
        console.error("\nHinweis: Die vorherige Programmversion wurde wiederhergestellt.");
      } catch (restoreError: any) {
        keepRollback = true;
        console.error(`\nWiederherstellen der vorherigen Programmversion fehlgeschlagen: ${String(restoreError?.message || restoreError)}`);
        console.error(`  Sicherung der vorherigen Programmdateien: ${rollbackDir}`);
      }
    }
    throw error;
  } finally {
    if (rollbackDir && !keepRollback) {
      try {
        rmSync(rollbackDir, { recursive: true, force: true });
      } catch {
        /* temp cleanup is best effort */
      }
    }
  }
}

main().catch((error: any) => {
  console.error("\n" + "─".repeat(68));
  console.error("Installation fehlgeschlagen:");
  console.error(`  ${String(error?.message || error)}`);
  console.error("─".repeat(68));
  process.exit(1);
});
