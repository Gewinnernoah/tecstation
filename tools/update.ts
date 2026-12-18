/**
 * TEC Station update CLI.
 *
 * Usage:
 *   bun run update -- check
 *   bun run update -- apply --yes
 *   bun run update -- rollback --yes
 *   bun run update -- status
 *
 * "apply" verifies a signed manifest, stages and tests the release in a
 * temporary directory, creates and verifies a complete backup, snapshots the
 * previous app files, swaps the managed app files and records a pending
 * transaction. The supervisor (tools/service.ts) starts the new server,
 * checks /healthz and finalizes the update or rolls app + data back.
 * Without the supervisor, stop the server, run "apply --yes", start the
 * server, verify it, and run "rollback --yes" if the new version fails.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  acquireUpdateLock,
  appVersion,
  assertAllowedUpdateUrl,
  compareVersions,
  copyTree,
  extractReleaseArchive,
  fetchReleaseArchive,
  fetchSignedManifest,
  getUpdateSettings,
  logUpdate,
  packageInfo,
  parseUpdatePublicKey,
  patchUpdateStatus,
  pruneRollbackSnapshots,
  readUpdateStatus,
  replaceManagedApp,
  restoreManagedApp,
  snapshotManagedApp,
  updateConfigurationIssues,
  updateKeyFingerprint,
  writeUpdateStatus,
  type UpdatePayload,
  type UpdatePending,
} from "../src/server/update-format";

const root = resolve(import.meta.dir, "..");
const dataDir = process.env.TEC_DATA_DIR ? resolve(process.env.TEC_DATA_DIR) : join(root, "data");

type Command = "check" | "apply" | "rollback" | "retry" | "finalize" | "status";
let command: Command | null = null;
let jsonOutput = false;
let assumeYes = false;
let skipChecks = false;

function usage(): string {
  return `
TEC Station · Updates prüfen, einspielen und zurückrollen

  bun run update -- <Befehl> [Optionen]

Befehle:
  check                  Signiertes Manifest laden und mit der lokalen Version vergleichen
  apply                  Neues Release prüfen, testen, sichern und einspielen (Server muss gestoppt sein)
  rollback               Letztes ausstehendes Update auf App-Dateien und Backup zurückrollen (Server gestoppt)
  finalize               Ausstehendes Update nach manuellem Neustart und gesundem /healthz abschließen
  retry                  Automatische Wiederholung einer bereits fehlgeschlagenen Version wieder erlauben
  status                 Gespeicherten Update-Status anzeigen

Optionen:
  --yes                  Bestätigung überspringen (für Skripte und automatische Updates)
  --skip-checks          Staging ohne Install/Build/Tests einspielen (nur für Notfälle)
  --json                 Maschinenlesbare Ausgabe auf stdout
  --help                 Diese Hilfe anzeigen

Umgebung:
  TEC_UPDATE_URL              HTTPS-URL des signierten Manifests (…/tecstation-update.json)
  TEC_UPDATE_PUBLIC_KEY       Öffentlicher Ed25519-Schlüssel (Base64, 32 Bytes)
  TEC_BACKUP_PASSPHRASE(_FILE) Passphrase für das vollständige Backup vor jedem Update
  TEC_VAULT_KEY               Muss für apply/rollback leer sein

"apply" verändert die Live-App erst nach erfolgreicher Signaturprüfung,
Staging-Tests, verifiziertem Backup und Rollback-Snapshot. Nach dem Austausch
startet der Dienst-Wrapper "bun run service" die neue Version, prüft /healthz
und schließt das Update ab oder rollt App und Daten automatisch zurück.
`.trim();
}

function say(line: string): void {
  if (jsonOutput) console.error(line);
  else console.log(line);
}

function warn(line: string): void {
  console.error(line);
}

function parseArgs(argv: string[]): void {
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    }
    if (arg === "--json") jsonOutput = true;
    else if (arg === "--yes" || arg === "-y") assumeYes = true;
    else if (arg === "--skip-checks") skipChecks = true;
    else if (arg.startsWith("--")) throw new Error(`Unbekannte Option: ${arg}`);
    else if (!command) {
      if (!["check", "apply", "rollback", "finalize", "retry", "status"].includes(arg)) throw new Error(`Unbekannter Befehl: ${arg}`);
      command = arg as Command;
    } else throw new Error(`Unerwartetes Argument: ${arg}`);
  }
  if (!command) throw new Error(`Bitte einen Befehl angeben.\n\n${usage()}`);
}

function backupPassphrase(): string {
  const file = process.env.TEC_BACKUP_PASSPHRASE_FILE?.trim();
  if (file) {
    try {
      return readFileSync(file, "utf8").trim();
    } catch (error: any) {
      throw new Error(`TEC_BACKUP_PASSPHRASE_FILE konnte nicht gelesen werden: ${String(error?.message || error)}`);
    }
  }
  return process.env.TEC_BACKUP_PASSPHRASE?.trim() || "";
}

function requireConfirmation(question: string): void {
  if (assumeYes) return;
  if (!process.stdin.isTTY) throw new Error("Keine interaktive Bestätigung möglich. Mit --yes erneut starten.");
  const answer = prompt(`${question} [y/N]`);
  if (!/^y(es)?$/i.test(String(answer || "").trim())) throw new Error("Vom Benutzer abgebrochen.");
}

function serverAddress(): { host: string; port: number } {
  const rawHost = process.env.HOST?.trim() || "127.0.0.1";
  const host = rawHost === "0.0.0.0" || rawHost === "::" ? "127.0.0.1" : rawHost;
  const portNumber = Number(process.env.PORT || 8787);
  return { host, port: Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65536 ? portNumber : 8787 };
}

async function serverIsRunning(): Promise<boolean> {
  const { host, port } = serverAddress();
  const urlHost = host.includes(":") ? `[${host}]` : host;
  try {
    const response = await fetch(`http://${urlHost}:${port}/api/health`, {
      signal: AbortSignal.timeout(700),
    });
    return response.status > 0;
  } catch (error: any) {
    // A timeout means the server may still be busy; never assume it is stopped.
    return error?.name === "TimeoutError" || error?.name === "AbortError";
  }
}

type CommandResult = { code: number; stdout: string; stderr: string; timedOut: boolean };

async function runCommand(
  label: string,
  cmd: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<CommandResult> {
  const child = Bun.spawn({
    cmd,
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdoutPromise = new Response(child.stdout).text();
  const stderrPromise = new Response(child.stderr).text();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }, timeoutMs);
  (timer as any).unref?.();
  const code = await child.exited;
  clearTimeout(timer);
  const [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);
  if (code !== 0 || timedOut) {
    const tail = `${stderr}\n${stdout}`.trim().slice(-1600);
    throw new Error(
      `${label} fehlgeschlagen${timedOut ? " (Zeitlimit)" : ` (Exit-Code ${code})`}.${tail ? `\n${tail}` : ""}`,
    );
  }
  return { code, stdout, stderr, timedOut };
}

function safeCheckEnv(staging: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    TEC_DATA_DIR: join(staging, ".update-check-data"),
    NODE_ENV: "test",
    TEC_VAULT_KEY: "",
    TEC_BACKUP_PASSPHRASE: "",
    TEC_BACKUP_PASSPHRASE_FILE: "",
    TEC_METRICS_TOKEN: "",
    TEC_UPDATE_URL: "",
    TEC_UPDATE_PUBLIC_KEY: "",
    TEC_UPDATE_AUTO: "false",
    TEC_UPDATE_PRIVATE_KEY_FILE: "",
    TEC_SMTP_PASSWORD: "",
    TEC_SMTP_PASS: "",
  };
}

async function prepareStaging(payload: UpdatePayload, archive: Buffer): Promise<string> {
  const staging = mkdtempSync(join(tmpdir(), "tecstation-update-"));
  try {
    const extracted = extractReleaseArchive(archive, staging);
    if (extracted.files <= 0) throw new Error("Update-Archiv enthält keine Dateien.");
    const pkg = packageInfo(staging);
    if (pkg.name !== "tecstation") throw new Error("Update-Archiv gehört nicht zu TEC Station.");
    if (pkg.version !== payload.version)
      throw new Error(`Version im Archiv (${pkg.version}) passt nicht zum Manifest (${payload.version}).`);
    for (const required of ["src/server/index.ts", "tools/update.ts", "src/server/update-format.ts", "bun.lock"]) {
      if (!existsSync(join(staging, required))) throw new Error(`Pflichtdatei fehlt im Update-Archiv: ${required}`);
    }
    if (skipChecks) {
      say("Staging-Prüfungen übersprungen (--skip-checks).");
      return staging;
    }
    const checkEnv = safeCheckEnv(staging);
    mkdirSync(String(checkEnv.TEC_DATA_DIR), { recursive: true, mode: 0o700 });
    const existingModules = join(root, "node_modules");
    if (existsSync(existingModules)) copyTree(existingModules, join(staging, "node_modules"));
    say("Installiere Abhängigkeiten im Staging …");
    await runCommand(
      "Abhängigkeiten installieren",
      [process.execPath, "install", "--frozen-lockfile", "--ignore-scripts", "--no-progress"],
      staging,
      checkEnv,
      10 * 60_000,
    );
    say("Baue Release im Staging …");
    await runCommand("Build", [process.execPath, "run", "build"], staging, checkEnv, 5 * 60_000);
    say("Führe Tests im Staging aus …");
    await runCommand("Tests", [process.execPath, "test"], staging, checkEnv, 10 * 60_000);
    return staging;
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

async function createUpdateBackup(): Promise<{ path: string; name: string; fileCount: number }> {
  let dbModule: any = null;
  try {
    dbModule = await import("../src/server/db");
    const backupModule: any = await import("../src/server/backup-bundle");
    const backup = await backupModule.createBackupBundle();
    if (!backup?.verification?.ok)
      throw new Error(`Backup-Verifikation fehlgeschlagen: ${backup?.verification?.error || "unbekannter Fehler"}`);
    if (!backup.keyIncluded)
      throw new Error("Backup enthält keinen Key-Sidecar. Ohne TEC_BACKUP_PASSPHRASE ist kein sicherer Rollback möglich.");
    return { path: backup.path, name: backup.name, fileCount: Number(backup.fileCount || 0) };
  } finally {
    try {
      dbModule?.db?.close?.();
    } catch {
      /* already closed */
    }
  }
}

function installRoot(): Promise<CommandResult> {
  return runCommand(
    "Abhängigkeiten der neuen Version installieren",
    [process.execPath, "install", "--frozen-lockfile", "--ignore-scripts", "--production", "--no-progress"],
    root,
    process.env,
    10 * 60_000,
  );
}

async function performRollback(pending: UpdatePending, reason: string): Promise<Record<string, unknown>> {
  say(`Rollback auf Version ${pending.from_version} …`);
  restoreManagedApp(root, pending.rollback_dir);
  logUpdate(dataDir, "warn", "update.rollback.app_restored", {
    from_version: pending.to_version,
    to_version: pending.from_version,
  });
  const passphrase = backupPassphrase();
  if (!passphrase) throw new Error("TEC_BACKUP_PASSPHRASE fehlt für die Datenwiederherstellung beim Rollback.");
  say("Stelle Datenbank, Schlüssel und Dateien aus dem Backup wieder her …");
  await runCommand(
    "Datenwiederherstellung",
    [process.execPath, "run", join(root, "tools", "restore-backup.ts"), "--", pending.backup_path, "--yes"],
    root,
    { ...process.env, TEC_VAULT_KEY: "" },
    10 * 60_000,
  );
  say("Stelle Abhängigkeiten der vorherigen Version wieder her …");
  await runCommand(
    "Abhängigkeiten der vorherigen Version installieren",
    [process.execPath, "install", "--frozen-lockfile", "--ignore-scripts", "--production", "--no-progress"],
    root,
    process.env,
    10 * 60_000,
  );
  const now = Date.now();
  const current = readUpdateStatus(dataDir);
  writeUpdateStatus(dataDir, {
    ...current,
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
  pruneRollbackSnapshots(dataDir, getUpdateSettings().rollbackKeep);
  logUpdate(dataDir, "warn", "update.rolled_back", {
    from_version: pending.from_version,
    to_version: pending.to_version,
    reason,
    backup_path: pending.backup_path,
  });
  return {
    ok: false,
    updated: false,
    rolled_back: true,
    from_version: pending.from_version,
    to_version: pending.to_version,
    error: reason,
    backup_path: pending.backup_path,
  };
}

function output(data: Record<string, unknown>): void {
  if (jsonOutput) console.log(JSON.stringify(data));
  else {
    for (const [key, value] of Object.entries(data)) {
      if (key === "ok") continue;
      console.log(`${key}: ${typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)}`);
    }
  }
}

async function commandCheck(): Promise<void> {
  const settings = getUpdateSettings();
  if (!settings.url) throw new Error("TEC_UPDATE_URL ist nicht gesetzt.");
  if (!settings.publicKey) throw new Error("TEC_UPDATE_PUBLIC_KEY ist nicht gesetzt.");
  assertAllowedUpdateUrl(settings.url);
  parseUpdatePublicKey(settings.publicKey);
  const current = appVersion(root);
  try {
    const { payload } = await fetchSignedManifest(settings.url, settings.publicKey);
    const available = compareVersions(payload.version, current) > 0;
    const checkedAt = Date.now();
    patchUpdateStatus(dataDir, {
      checked_at: checkedAt,
      latest_version: payload.version,
      update_available: available,
      last_check_error: null,
    });
    logUpdate(dataDir, "info", "update.check", {
      current_version: current,
      latest_version: payload.version,
      update_available: available,
    });
    const result = {
      ok: true,
      current_version: current,
      latest_version: payload.version,
      update_available: available,
      notes: payload.notes,
      published_at: payload.published_at,
      archive_sha256: payload.archive.sha256,
      key_fingerprint: updateKeyFingerprint(settings.publicKey),
    };
    if (jsonOutput) output(result);
    else {
      console.log(`Installierte Version: ${current}`);
      console.log(`Verfügbare Version:   ${payload.version} (${payload.published_at ? new Date(payload.published_at).toLocaleString("de-DE") : "Zeit unbekannt"})`);
      console.log(available ? `Update verfügbar:    ja` : "Update verfügbar:    nein");
      if (available && payload.notes) console.log(`Hinweise:             ${payload.notes}`);
      console.log(`Signatur:             gültig (Schlüssel ${updateKeyFingerprint(settings.publicKey)})`);
    }
  } catch (error: any) {
    const text = String(error?.message || error);
    patchUpdateStatus(dataDir, { checked_at: Date.now(), last_check_error: text });
    logUpdate(dataDir, "error", "update.check.failed", { error: text });
    throw error;
  }
}

async function commandApply(): Promise<void> {
  requireConfirmation("Update jetzt einspielen?");
  const settings = getUpdateSettings();
  const settingsIssues = updateConfigurationIssues().filter(
    (issue) => !issue.startsWith("TEC_UPDATE_WINDOW") && !issue.startsWith("TEC_UPDATE_AUTO"),
  );
  if (settingsIssues.length) throw new Error(settingsIssues.join(" "));
  if (!settings.url || !settings.publicKey) throw new Error("TEC_UPDATE_URL und TEC_UPDATE_PUBLIC_KEY müssen gesetzt sein.");
  if (process.env.TEC_VAULT_KEY?.trim())
    throw new Error("TEC_VAULT_KEY ist gesetzt. Bitte die Variable vor einem Update leeren.");
  const passphrase = backupPassphrase();
  if (!passphrase) throw new Error("TEC_BACKUP_PASSPHRASE oder TEC_BACKUP_PASSPHRASE_FILE fehlt. Ohne Backup wird nicht aktualisiert.");
  if (await serverIsRunning())
    throw new Error(`TEC Station antwortet auf Port ${serverAddress().port}. Bitte den Server zuerst stoppen (oder "bun run service" verwenden).`);
  if (process.env.TEC_UPDATE_PRIVATE_KEY_FILE?.trim())
    warn("Warnung: TEC_UPDATE_PRIVATE_KEY_FILE ist auf dem Server gesetzt. Der private Signierschlüssel gehört nicht auf den Produktionsserver.");

  const current = appVersion(root);
  say(`Prüfe Update für Version ${current} …`);
  const { payload } = await fetchSignedManifest(settings.url, settings.publicKey);
  const available = compareVersions(payload.version, current) > 0;
  patchUpdateStatus(dataDir, {
    checked_at: Date.now(),
    latest_version: payload.version,
    update_available: available,
    last_check_error: null,
  });
  if (!available) {
    say(`Kein neueres Update verfügbar (Manifest: ${payload.version}).`);
    output({ ok: true, updated: false, up_to_date: true, current_version: current, latest_version: payload.version });
    return;
  }

  const lock = acquireUpdateLock(dataDir);
  let staging = "";
  let backup: { path: string; name: string; fileCount: number } | null = null;
  let pending: UpdatePending | null = null;
  let rollbackDir = "";
  try {
    say(`Signiertes Update ${payload.version} gefunden (Schlüssel ${updateKeyFingerprint(settings.publicKey)}).`);
    logUpdate(dataDir, "info", "update.apply.started", {
      from_version: current,
      to_version: payload.version,
      skip_checks: skipChecks,
    });
    const archive = await fetchReleaseArchive(payload, settings.url);
    say(`Lade und entpacke Release (${archive.length} Bytes) …`);
    staging = await prepareStaging(payload, archive);
    if (await serverIsRunning())
      throw new Error("TEC Station läuft wieder. Update abgebrochen, bevor Live-Dateien verändert wurden.");
    say("Erstelle vollständiges, verifiziertes Backup …");
    backup = await createUpdateBackup();
    say(`Backup: ${backup.name} (${backup.fileCount} Dateien, verifiziert)`);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    rollbackDir = join(dataDir, "updates", "rollback", `${current}-${stamp}`);
    const saved = snapshotManagedApp(root, rollbackDir);
    pending = {
      from_version: current,
      to_version: payload.version,
      backup_path: backup.path,
      rollback_dir: rollbackDir,
      started_at: Date.now(),
      phase: "swapping",
    };
    patchUpdateStatus(dataDir, { pending });
    logUpdate(dataDir, "info", "update.apply.swapping", {
      from_version: current,
      to_version: payload.version,
      rollback_paths: saved,
    });
    say("Tausche Anwendungsdateien aus …");
    replaceManagedApp(root, staging);
    say("Installiere Laufzeit-Abhängigkeiten der neuen Version …");
    await installRoot();
    pending = { ...pending, phase: "swapped" };
    patchUpdateStatus(dataDir, { pending });
    logUpdate(dataDir, "info", "update.apply.swapped", {
      from_version: current,
      to_version: payload.version,
      backup_path: backup.path,
      rollback_dir: rollbackDir,
    });
    say(`Update ${payload.version} ist vorbereitet. Server starten und /healthz prüfen; bei Problemen "bun run update -- rollback --yes" ausführen.`);
    output({
      ok: true,
      updated: true,
      phase: "swapped",
      from_version: current,
      to_version: payload.version,
      backup_path: backup.path,
      rollback_dir: rollbackDir,
      restart_required: true,
    });
  } catch (error: any) {
    const text = String(error?.message || error);
    if (pending) {
      warn("Update fehlgeschlagen; stelle vorherige Version wieder her …");
      try {
        await performRollback(pending, `Update auf ${payload.version} fehlgeschlagen: ${text}`);
        throw new Error(`Update fehlgeschlagen und zurückgerollt: ${text}`);
      } catch (rollbackError: any) {
        if (String(rollbackError?.message || "").startsWith("Update fehlgeschlagen und zurückgerollt:")) throw rollbackError;
        logUpdate(dataDir, "error", "update.rollback.failed", {
          from_version: current,
          to_version: payload.version,
          error: String(rollbackError?.message || rollbackError),
        });
        throw new Error(`Update fehlgeschlagen; automatischer Rollback ebenfalls fehlgeschlagen: ${String(rollbackError?.message || rollbackError)}\nUrsprünglicher Fehler: ${text}`);
      }
    }
    const failedAt = Date.now();
    try {
      const status = readUpdateStatus(dataDir);
      if (!status.pending) {
        writeUpdateStatus(dataDir, {
          ...status,
          last_update: {
            at: failedAt,
            from_version: current,
            to_version: payload.version,
            ok: false,
            rolled_back: false,
            error: text,
            backup_path: backup?.path || null,
          },
          last_failure_at: failedAt,
          failed_version: payload.version,
        });
      }
    } catch {
      /* status must not hide the original failure */
    }
    logUpdate(dataDir, "error", "update.apply.failed", {
      from_version: current,
      to_version: payload.version,
      error: text,
      backup_path: backup?.path || null,
    });
    throw error;
  } finally {
    lock.release();
    if (staging) {
      try {
        rmSync(staging, { recursive: true, force: true });
      } catch {
        /* temp cleanup is best effort */
      }
    }
  }
}

async function commandRollback(): Promise<void> {
  requireConfirmation("Vorherige Version und Backup jetzt wiederherstellen?");
  if (process.env.TEC_VAULT_KEY?.trim())
    throw new Error("TEC_VAULT_KEY ist gesetzt. Bitte die Variable vor einem Rollback leeren.");
  if (!backupPassphrase()) throw new Error("TEC_BACKUP_PASSPHRASE oder TEC_BACKUP_PASSPHRASE_FILE fehlt für den Rollback.");
  if (await serverIsRunning())
    throw new Error(`TEC Station antwortet auf Port ${serverAddress().port}. Bitte den Server zuerst stoppen.`);
  const status = readUpdateStatus(dataDir);
  if (!status.pending) throw new Error("Kein ausstehendes Update zum Zurückrollen vorhanden.");
  const pending = status.pending;
  const lock = acquireUpdateLock(dataDir);
  try {
    const result = await performRollback(pending, "Manueller Rollback");
    output(result);
  } catch (error: any) {
    logUpdate(dataDir, "error", "update.rollback.failed", { error: String(error?.message || error) });
    throw error;
  } finally {
    lock.release();
  }
}

async function commandFinalize(): Promise<void> {
  const status = readUpdateStatus(dataDir);
  const pending = status.pending;
  if (!pending) throw new Error("Kein ausstehendes Update zum Abschließen vorhanden.");
  if (pending.phase !== "swapped")
    throw new Error(`Update ist noch nicht vollständig ausgetauscht (Phase ${pending.phase}). Zuerst rollback oder Dienst starten.`);
  const { host, port } = serverAddress();
  const urlHost = host.includes(":") ? `[${host}]` : host;
  let health: any = null;
  try {
    const response = await fetch(`http://${urlHost}:${port}/healthz`, { signal: AbortSignal.timeout(2000) });
    if (response.ok) health = await response.json().catch(() => null);
  } catch {
    /* reported below */
  }
  if (!health?.ok || health?.database !== "ok" || health?.version !== pending.to_version)
    throw new Error(`Server ist nicht gesund oder meldet nicht Version ${pending.to_version}. Update bleibt ausstehend.`);
  const lock = acquireUpdateLock(dataDir);
  try {
    const now = Date.now();
    const current = readUpdateStatus(dataDir);
    writeUpdateStatus(dataDir, {
      ...current,
      pending: null,
      last_update: {
        at: now,
        from_version: pending.from_version,
        to_version: pending.to_version,
        ok: true,
        rolled_back: false,
        error: null,
        backup_path: pending.backup_path,
      },
      last_success_at: now,
      failed_version: null,
    });
    pruneRollbackSnapshots(dataDir, getUpdateSettings().rollbackKeep);
    logUpdate(dataDir, "info", "update.finalized", {
      from_version: pending.from_version,
      to_version: pending.to_version,
      backup_path: pending.backup_path,
    });
    output({
      ok: true,
      updated: true,
      finalized: true,
      from_version: pending.from_version,
      to_version: pending.to_version,
      version: health.version,
      backup_path: pending.backup_path,
    });
  } finally {
    lock.release();
  }
}

async function commandRetry(): Promise<void> {
  const status = readUpdateStatus(dataDir);
  if (status.pending) throw new Error("Ein Update ist ausstehend. Zuerst abschließen oder zurückrollen.");
  const blocked = status.failed_version || (status.last_update && !status.last_update.ok ? status.last_update.to_version : null);
  if (!blocked) {
    output({ ok: true, retried: false, message: "Kein fehlgeschlagenes Update gespeichert." });
    return;
  }
  const lock = acquireUpdateLock(dataDir);
  try {
    const current = readUpdateStatus(dataDir);
    writeUpdateStatus(dataDir, { ...current, failed_version: null });
    logUpdate(dataDir, "info", "update.retry_enabled", { version: blocked });
    output({ ok: true, retried: true, version: blocked, message: "Automatische Wiederholung ist beim nächsten Prüflauf wieder erlaubt." });
  } finally {
    lock.release();
  }
}

async function commandStatus(): Promise<void> {
  const settings = getUpdateSettings();
  const status = readUpdateStatus(dataDir);
  const result = {
    current_version: appVersion(root),
    configured: Boolean(settings.url && settings.publicKey),
    auto: settings.auto,
    window: settings.window,
    key_fingerprint: settings.publicKey ? (() => {
      try {
        return updateKeyFingerprint(settings.publicKey);
      } catch {
        return null;
      }
    })() : null,
    configuration_issues: updateConfigurationIssues(),
    pending: status.pending || null,
    last_update: status.last_update || null,
    last_success_at: status.last_success_at || null,
    last_failure_at: status.last_failure_at || null,
    checked_at: status.checked_at || null,
    latest_version: status.latest_version || null,
    update_available: Boolean(status.update_available),
    last_check_error: status.last_check_error || null,
    failed_version: status.failed_version || null,
    rollback_keep: settings.rollbackKeep,
  };
  output({ ok: true, ...result });
  if (!jsonOutput && result.pending)
    console.log("Hinweis: Ein Update ist ausstehend. Dienst starten prüft es; sonst rollback ausführen.");
}

async function main(): Promise<void> {
  parseArgs(process.argv.slice(2));
  if (command === "check") await commandCheck();
  else if (command === "apply") await commandApply();
  else if (command === "rollback") await commandRollback();
  else if (command === "finalize") await commandFinalize();
  else if (command === "retry") await commandRetry();
  else await commandStatus();
}

try {
  await main();
} catch (error: any) {
  const text = String(error?.message || error);
  warn(text);
  if (jsonOutput) console.log(JSON.stringify({ ok: false, error: text }));
  process.exitCode = 1;
}
