/**
 * TEC Station timetable (schedule) settings CLI.
 *
 * Usage:
 *   bun run schedule -- show [--json]
 *   bun run schedule -- export [datei.json]
 *   bun run schedule -- template
 *   bun run schedule -- set [datei.json] [Optionen]
 *   bun run schedule -- reset [Optionen]
 *
 * The former Admin → Settings → Stundenplan page was removed on purpose:
 * timetable settings are only changed from the command line on the server.
 */

import { writeFileSync } from "node:fs";
import { askYes, loadDb, readJsonFile, requireSettingsPermission, resolveActor } from "./cli-common";
import { DEFAULT_SETTINGS } from "../src/server/defaults";
import { SCHEDULE_FIELDS, scheduleChangedFields, validateScheduleSettings } from "../src/server/schedule-settings";
import type { ScheduleSettings } from "../src/server/time";

type Parsed = {
  help: boolean;
  command: string;
  file: string;
  json: boolean;
  dryRun: boolean;
  assumeYes: boolean;
  by: string;
  timezone?: string;
  schoolDays?: string;
  dayStart?: string;
  dayEnd?: string;
  pickupOnly?: string;
  graceMinutes?: string;
};

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

function usage(): string {
  return `
TEC Station · Stundenplan (nur CLI)

  bun run schedule -- show [--json]
  bun run schedule -- export [datei.json]
  bun run schedule -- template
  bun run schedule -- set [datei.json] [Optionen]
  bun run schedule -- reset [Optionen]

Befehle:
  show              Aktuellen Stundenplan anzeigen
  export [datei]    Stundenplan als JSON ausgeben oder in Datei schreiben
  template          Standard-Stundenplan als JSON ausgeben
  set [datei]       Stundenplan aus JSON-Datei und/oder Optionen setzen
  reset             Standard-Stundenplan wiederherstellen; Optionen werden auf die Standardwerte angewendet

Optionen für set/reset:
  --timezone <IANA>                     Zeitzone, z. B. Europe/Berlin
  --school-days <liste>                 Schultage, z. B. 1,2,3,4,5 oder Mo,Di,Mi,Do,Fr
  --day-start <HH:MM>                   Schulbeginn, z. B. 07:45
  --day-end <HH:MM>                     Schulende, z. B. 16:30
  --pickup-in-breaks-only <true|false>  Abholung nur in Pausen erlauben
  --break-grace-minutes <n>             Kulanz in Pausen (0–240 Minuten)
  --dry-run                             Nur prüfen und anzeigen, nichts schreiben
  --yes, -y                             Bestätigung überspringen (für Skripte)
  --by <benutzer>                       Konto für Berechtigung und Audit
                                        (Standard: erste aktive Administration)
  --json                                Bei show: JSON statt Tabelle ausgeben
  --help, -h                            Diese Hilfe anzeigen

Unterrichtsstunden, Pausen und Stunden-Voreinstellungen bearbeiten:
  bun run schedule -- export schedule.json
  # schedule.json bearbeiten
  bun run schedule -- set schedule.json --dry-run
  bun run schedule -- set schedule.json --yes

Beispiele:
  bun run schedule -- show
  bun run schedule -- set --school-days Mo,Di,Mi,Do,Fr --day-end 15:30 --yes
  bun run schedule -- set --timezone Europe/Berlin --break-grace-minutes 5 --yes
  bun run schedule -- reset --dry-run

Die Datenbank wird direkt im Datenverzeichnis (TEC_DATA_DIR, Standard data/)
bearbeitet. Vorher den Server stoppen (ein Datenverzeichnis darf nur von einem
TEC-Station-Prozess geöffnet werden), danach wieder starten. Vor größeren
Änderungen eine Sicherung über Admin → Sicherung erstellen. Die Seite
Admin → Einstellungen → Stundenplan wurde entfernt; die Gruppe „schedule“ wird
über die HTTP-API abgelehnt. Alternativ: bun run settings -- show schedule
`.trim();
}

function parseArgs(argv: string[]): Parsed {
  const out: Parsed = {
    help: false,
    command: "",
    file: "",
    json: false,
    dryRun: false,
    assumeYes: false,
    by: "",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const nextValue = (name: string): string => {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        throw new Error(`Option ${name} braucht einen Wert.`);
      }
      index += 1;
      return value;
    };
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--yes" || arg === "-y") out.assumeYes = true;
    else if (arg === "--by") out.by = nextValue("--by");
    else if (arg === "--timezone") out.timezone = nextValue("--timezone");
    else if (arg === "--school-days") out.schoolDays = nextValue("--school-days");
    else if (arg === "--day-start") out.dayStart = nextValue("--day-start");
    else if (arg === "--day-end") out.dayEnd = nextValue("--day-end");
    else if (arg === "--pickup-in-breaks-only") out.pickupOnly = nextValue("--pickup-in-breaks-only");
    else if (arg === "--break-grace-minutes") out.graceMinutes = nextValue("--break-grace-minutes");
    else if (arg.startsWith("--")) throw new Error(`Unbekannte Option: ${arg}`);
    else if (!out.command) out.command = arg.toLowerCase();
    else if (!out.file) out.file = arg;
    else throw new Error(`Unerwartetes Argument: ${arg}`);
  }
  return out;
}

function hasFlagOverrides(parsed: Parsed): boolean {
  return (
    parsed.timezone !== undefined ||
    parsed.schoolDays !== undefined ||
    parsed.dayStart !== undefined ||
    parsed.dayEnd !== undefined ||
    parsed.pickupOnly !== undefined ||
    parsed.graceMinutes !== undefined
  );
}

function parseBooleanFlag(value: string, name: string): boolean {
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "ja", "j", "yes", "y", "an"].includes(normalized)) return true;
  if (["false", "0", "nein", "n", "no", "aus"].includes(normalized)) return false;
  throw new Error(`Option ${name} erwartet true oder false (erhalten: „${value}“).`);
}

function formatSchedule(schedule: ScheduleSettings): string {
  const days = (Array.isArray(schedule.school_days) ? schedule.school_days : [])
    .map((day) => WEEKDAYS[Number(day) - 1] || String(day))
    .join(", ");
  const periods = Array.isArray(schedule.periods) ? schedule.periods : [];
  const presets = Array.isArray(schedule.lesson_presets) ? schedule.lesson_presets : [];
  const lines = [
    "Stundenplan",
    `Zeitzone: ${schedule.timezone || "—"}`,
    `Schultage: ${days || "—"}`,
    `Schulbeginn: ${schedule.day_start || "—"} · Schulende: ${schedule.day_end || "—"}`,
    `Abholung nur in Pausen: ${schedule.pickup_in_breaks_only ? "ja" : "nein"} · Kulanz: ${schedule.break_grace_minutes ?? "—"} min`,
    "",
    "Unterricht & Pausen:",
  ];
  if (!periods.length) lines.push("  (keine)");
  for (const period of periods) {
    lines.push(`  ${period.start}–${period.end}  ${period.label} (${period.key})${period.break ? " [Pause]" : ""}`);
  }
  lines.push("", "Stunden-Voreinstellungen:");
  if (!presets.length) lines.push("  (keine)");
  for (const preset of presets) {
    lines.push(`  ${preset.label} (${preset.key}): ${preset.minutes} min`);
  }
  return lines.join("\n");
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function withOverrides(base: unknown, parsed: Parsed): unknown {
  if (!hasFlagOverrides(parsed)) return base;
  if (!base || typeof base !== "object" || Array.isArray(base)) {
    throw new Error("Der Stundenplan muss als JSON-Objekt vorliegen, um Optionen anzuwenden.");
  }
  const next: Record<string, any> = { ...(base as Record<string, any>) };
  if (parsed.timezone !== undefined) next.timezone = parsed.timezone;
  if (parsed.schoolDays !== undefined) next.school_days = parsed.schoolDays;
  if (parsed.dayStart !== undefined) next.day_start = parsed.dayStart;
  if (parsed.dayEnd !== undefined) next.day_end = parsed.dayEnd;
  if (parsed.pickupOnly !== undefined) {
    next.pickup_in_breaks_only = parseBooleanFlag(parsed.pickupOnly, "--pickup-in-breaks-only");
  }
  if (parsed.graceMinutes !== undefined) next.break_grace_minutes = parsed.graceMinutes;
  return next;
}

async function showSchedule(parsed: Parsed): Promise<void> {
  const db = await loadDb();
  const schedule = db.getSetting("schedule") as ScheduleSettings;
  if (parsed.json) printJson(schedule);
  else console.log(formatSchedule(schedule));
}

async function exportSchedule(parsed: Parsed): Promise<void> {
  const db = await loadDb();
  const raw = db.getSetting("schedule") as Record<string, any>;
  const known: Record<string, any> = {};
  for (const field of SCHEDULE_FIELDS) {
    if (raw && field in raw) known[field] = raw[field];
  }
  const normalized = validateScheduleSettings(known);
  const json = `${JSON.stringify(normalized, null, 2)}\n`;
  if (parsed.file) {
    try {
      writeFileSync(parsed.file, json, "utf8");
    } catch (error: any) {
      throw new Error(`Export nach ${parsed.file} fehlgeschlagen: ${error?.message || error}`);
    }
    console.log(`Stundenplan exportiert nach ${parsed.file}.`);
  } else {
    process.stdout.write(json);
  }
}

async function commitSchedule(
  parsed: Parsed,
  db: any,
  actor: any,
  currentRaw: unknown,
  next: ScheduleSettings
): Promise<void> {
  let comparisonBase: unknown = currentRaw;
  try {
    comparisonBase = validateScheduleSettings(currentRaw);
  } catch {
    /* fall back to raw comparison for legacy or malformed stored values */
  }
  const changed = scheduleChangedFields(comparisonBase, next);
  if (!changed.length) {
    console.log("Keine Änderungen – der Stundenplan ist bereits aktuell.");
    return;
  }
  console.log(`Geplante Änderungen: ${changed.join(", ")}`);
  console.log("");
  console.log(formatSchedule(next));
  console.log("");
  if (parsed.dryRun) {
    console.log("Probelauf beendet – es wurden keine Daten geschrieben.");
    return;
  }
  if (!parsed.assumeYes) {
    if (!process.stdin.isTTY) {
      throw new Error("Kein interaktives Terminal. Bitte --yes verwenden, um den Stundenplan zu speichern.");
    }
    const ok = await askYes("Stundenplan speichern?");
    if (!ok) {
      console.log("Abgebrochen. Es wurden keine Daten geschrieben.");
      return;
    }
  }
  // Replace the whole group instead of merging: set/reset own the complete timetable
  // and remove outdated or legacy fields from older versions.
  db.setSetting("schedule", next);
  db.audit(
    actor.id,
    "settings.updated",
    "settings",
    "schedule",
    { groups: ["schedule"], source: "cli", changed },
    null
  );
  console.log("Stundenplan gespeichert.");
  console.log("Hinweis: Falls der Server läuft, ihn neu starten, damit die Änderungen geladen werden.");
}

async function prepareChange(parsed: Parsed): Promise<{ db: any; actor: any; currentRaw: unknown; next: ScheduleSettings }> {
  if (parsed.command === "set" && !parsed.file && !hasFlagOverrides(parsed)) {
    throw new Error("Bitte eine JSON-Datei oder mindestens eine Option angeben. Hilfe: bun run schedule -- --help");
  }
  const db = await loadDb();
  const actor = await resolveActor(parsed.by);
  requireSettingsPermission(db, actor, "am Stundenplan");
  const currentRaw = db.getSetting("schedule");
  if (parsed.command === "reset") {
    const defaults = validateScheduleSettings(DEFAULT_SETTINGS.schedule);
    return { db, actor, currentRaw, next: validateScheduleSettings(withOverrides(defaults, parsed)) };
  }
  let base: unknown = currentRaw;
  if (parsed.file) base = readJsonFile(parsed.file, "Stundenplan-Datei");
  const candidate = withOverrides(base, parsed);
  const next = validateScheduleSettings(candidate);
  return { db, actor, currentRaw, next };
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help || !parsed.command) {
    console.log(usage());
    return;
  }
  if (parsed.command === "show") {
    if (parsed.file) throw new Error("Der Befehl show akzeptiert keine Datei.");
    await showSchedule(parsed);
    return;
  }
  if (parsed.command === "export") {
    await exportSchedule(parsed);
    return;
  }
  if (parsed.command === "template") {
    if (parsed.file) throw new Error("Der Befehl template gibt JSON auf der Konsole aus; bitte mit > in eine Datei umleiten.");
    printJson(validateScheduleSettings(DEFAULT_SETTINGS.schedule));
    return;
  }
  if (parsed.command === "set") {
    const prepared = await prepareChange(parsed);
    await commitSchedule(parsed, prepared.db, prepared.actor, prepared.currentRaw, prepared.next);
    return;
  }
  if (parsed.command === "reset") {
    if (parsed.file) throw new Error("Der Befehl reset akzeptiert keine Datei.");
    const prepared = await prepareChange(parsed);
    await commitSchedule(parsed, prepared.db, prepared.actor, prepared.currentRaw, prepared.next);
    return;
  }
  throw new Error(`Unbekannter Befehl „${parsed.command}“. Hilfe: bun run schedule -- --help`);
}

main().catch((error: any) => {
  console.error(`Stundenplan-Befehl fehlgeschlagen: ${error?.message || error}`);
  process.exitCode = 1;
});

