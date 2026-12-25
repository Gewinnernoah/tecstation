/**
 * TEC Station system settings CLI for all CLI-only settings groups.
 *
 * Only school, branding, login and security remain editable in the web UI.
 * All other settings groups are validated, written and reset here.
 */

import { writeFileSync } from "node:fs";
import { askYes, loadDb, readJsonFile, requireSettingsPermission, resolveActor } from "./cli-common";
import { DEFAULT_SETTINGS } from "../src/server/defaults";
import {
  CLI_ONLY_SETTING_GROUPS,
  SETTING_GROUP_LABELS,
  UI_SETTING_GROUPS,
  changedSettingPaths,
  isCliOnlySettingGroup,
  isUiSettingGroup,
  validateCliSettingsGroup,
} from "../src/server/settings-validation";

type Parsed = {
  help: boolean;
  command: string;
  group: string;
  file: string;
  json: boolean;
  dryRun: boolean;
  assumeYes: boolean;
  by: string;
  sets: string[];
};

function parseArgs(argv: string[]): Parsed {
  const parsed: Parsed = {
    help: false,
    command: "",
    group: "",
    file: "",
    json: false,
    dryRun: false,
    assumeYes: false,
    by: "",
    sets: [],
  };
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") parsed.help = true;
    else if (arg === "--json") parsed.json = true;
    else if (arg === "--dry-run") parsed.dryRun = true;
    else if (arg === "--yes" || arg === "-y") parsed.assumeYes = true;
    else if (arg === "--by") {
      const value = argv[++index];
      if (!value) throw new Error("Option --by erwartet einen Benutzernamen.");
      parsed.by = value;
    } else if (arg.startsWith("--by=")) parsed.by = arg.slice("--by=".length);
    else if (arg === "--set") {
      const value = argv[++index];
      if (value === undefined) throw new Error("Option --set erwartet die Form feld=wert.");
      parsed.sets.push(value);
    } else if (arg.startsWith("--set=")) parsed.sets.push(arg.slice("--set=".length));
    else if (arg.startsWith("-")) throw new Error(`Unbekannte Option „${arg}“. Hilfe: bun run settings -- --help`);
    else positional.push(arg);
  }
  parsed.command = (positional[0] || "").trim().toLowerCase();
  parsed.group = (positional[1] || "").trim().toLowerCase();
  if (parsed.command === "export" || parsed.command === "set") {
    parsed.file = positional[2] || "";
    if (positional.length > 3) throw new Error("Zu viele Argumente. Hilfe: bun run settings -- --help");
  } else if (positional.length > 2) {
    throw new Error("Zu viele Argumente. Hilfe: bun run settings -- --help");
  }
  if (parsed.command === "list" && positional.length > 1) {
    throw new Error("Der Befehl list akzeptiert keine weiteren Argumente.");
  }
  return parsed;
}

function usage(): string {
  return `TEC Station – Systemeinstellungen per CLI

In der Oberfläche (Admin → Einstellungen) bleiben:
  ${UI_SETTING_GROUPS.join(", ")}

Nur per CLI änderbar:
  ${CLI_ONLY_SETTING_GROUPS.join(", ")}

Befehle:
  bun run settings -- list [--json]
  bun run settings -- show <gruppe>
  bun run settings -- export <gruppe> [datei.json]
  bun run settings -- template <gruppe>
  bun run settings -- set <gruppe> [datei.json] [--set feld=wert ...] [--dry-run] [--yes] [--by <benutzer>]
  bun run settings -- reset <gruppe> [--set feld=wert ...] [--dry-run] [--yes] [--by <benutzer>]

Beispiele:
  bun run settings -- show notifications
  bun run settings -- export lending lending.json
  bun run settings -- set notifications --set webhook_url=https://example.org/hook --set email_enabled=true
  bun run settings -- set tickets --set first_response_minutes.high=90
  bun run settings -- reset retention --set orphan_uploads_days=90 --yes
  bun run settings -- set monitoring monitoring.json --dry-run

Hinweise:
  - --set akzeptiert Punktpfade; Werte werden als JSON gelesen (true, false, Zahlen, Listen), sonst als Text.
  - Gruppen werden vollständig ersetzt; unbekannte oder fehlende Felder lehnt die CLI ab.
  - Ohne --yes ist eine interaktive Bestätigung nötig (nicht interaktiv: --yes verwenden).
  - Für den Stundenplan gibt es zusätzlich den Kurzbefehl: bun run schedule -- --help
  - Änderungen werden im Audit-Protokoll (settings.updated) erfasst.
  - Falls der Server läuft, ihn danach neu starten.`;
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function cliGroupOrFail(value: string): string {
  const group = String(value || "").trim().toLowerCase();
  if (!group) throw new Error("Bitte eine Einstellungsgruppe angeben. Hilfe: bun run settings -- --help");
  if (isUiSettingGroup(group)) {
    throw new Error(
      `Die Gruppe „${group}“ (${SETTING_GROUP_LABELS[group] || group}) bleibt bewusst in der Oberfläche unter Admin → Einstellungen und wird nicht über die CLI geändert.`
    );
  }
  if (!isCliOnlySettingGroup(group)) {
    throw new Error(`Unbekannte Einstellungsgruppe „${value}“. CLI-Gruppen: ${CLI_ONLY_SETTING_GROUPS.join(", ")}.`);
  }
  return group;
}

function parseOverrideValue(raw: string): unknown {
  if (raw === "") return "";
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function applyOverrides(group: string, base: unknown, assignments: string[]): unknown {
  if (!assignments.length) return base;
  if (!base || typeof base !== "object" || Array.isArray(base)) {
    throw new Error("Die Einstellungen müssen als JSON-Objekt vorliegen, um --set anzuwenden.");
  }
  const next = structuredClone(base) as Record<string, any>;
  for (const assignment of assignments) {
    const eq = assignment.indexOf("=");
    if (eq <= 0) throw new Error(`Option --set erwartet die Form feld=wert (erhalten: „${assignment}“).`);
    const key = assignment.slice(0, eq).trim();
    const raw = assignment.slice(eq + 1);
    const parts = key.split(".").map((part) => part.trim());
    if (!parts.length || parts.some((part) => !part)) {
      throw new Error(`Ungültiger Feldpfad in --set: „${assignment}“`);
    }
    if (parts.some((part) => ["__proto__", "prototype", "constructor"].includes(part))) {
      throw new Error(`Ungültiger Feldpfad in --set: „${key}“`);
    }
    let cursor: any = next;
    for (let index = 0; index < parts.length - 1; index += 1) {
      const part = parts[index];
      if (cursor === null || typeof cursor !== "object" || !(part in cursor)) {
        throw new Error(`Feld „${key}“ existiert in Gruppe „${group}“ nicht („${parts.slice(0, index + 1).join(".")}“ fehlt).`);
      }
      cursor = cursor[part];
    }
    const leaf = parts[parts.length - 1];
    if (cursor === null || typeof cursor !== "object" || Array.isArray(cursor)) {
      throw new Error(`Feld „${key}“ existiert in Gruppe „${group}“ nicht.`);
    }
    // Missing leaves are allowed here so optional fields can be added; strict validation rejects unknown fields afterwards.
    cursor[leaf] = parseOverrideValue(raw);
  }
  return next;
}

/** Fill missing fields from defaults while dropping unknown fields (arrays stay as stored for strict validation). */
function mergeKnownWithDefaults(template: any, current: any): any {
  if (template && typeof template === "object" && !Array.isArray(template)) {
    const source = current && typeof current === "object" && !Array.isArray(current) ? current : {};
    const out: Record<string, any> = {};
    for (const key of Object.keys(template)) {
      out[key] = key in source ? mergeKnownWithDefaults(template[key], source[key]) : structuredClone(template[key]);
    }
    return out;
  }
  return current === undefined ? structuredClone(template) : current;
}

/** Dotted paths that exist in the stored group but not in the fully replaced target (legacy cleanup). */
function removedSettingPaths(raw: any, next: any, prefix = ""): string[] {
  if (Array.isArray(raw) && Array.isArray(next)) {
    const out: string[] = [];
    for (let index = 0; index < raw.length; index += 1) {
      const path = `${prefix}[${index}]`;
      if (index >= next.length) out.push(path);
      else out.push(...removedSettingPaths(raw[index], next[index], path));
    }
    return out;
  }
  if (
    raw && next &&
    typeof raw === "object" && typeof next === "object" &&
    !Array.isArray(raw) && !Array.isArray(next)
  ) {
    const out: string[] = [];
    for (const key of Object.keys(raw)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (!(key in next)) out.push(path);
      else out.push(...removedSettingPaths(raw[key], next[key], path));
    }
    return out;
  }
  return [];
}

function listGroups(parsed: Parsed): void {
  if (parsed.json) {
    printJson({
      ui_groups: UI_SETTING_GROUPS.map((group) => ({ group, label: SETTING_GROUP_LABELS[group] || group })),
      cli_groups: CLI_ONLY_SETTING_GROUPS.map((group) => ({ group, label: SETTING_GROUP_LABELS[group] || group })),
    });
    return;
  }
  console.log("In der Oberfläche (Admin → Einstellungen):");
  for (const group of UI_SETTING_GROUPS) console.log(`  ${group.padEnd(15)} ${SETTING_GROUP_LABELS[group] || group}`);
  console.log("");
  console.log("Nur per CLI änderbar:");
  for (const group of CLI_ONLY_SETTING_GROUPS) {
    const extra = group === "schedule" ? "  (auch: bun run schedule -- --help)" : "";
    console.log(`  ${group.padEnd(15)} ${(SETTING_GROUP_LABELS[group] || group)}${extra}`);
  }
  console.log("");
  console.log("Tipp: bun run settings -- show <gruppe> · Hilfe: bun run settings -- --help");
}

async function showGroup(parsed: Parsed): Promise<void> {
  const group = cliGroupOrFail(parsed.group);
  const db = await loadDb();
  printJson(db.getSetting(group));
}

async function exportGroup(parsed: Parsed): Promise<void> {
  const group = cliGroupOrFail(parsed.group);
  const db = await loadDb();
  const currentRaw = db.getSetting(group);
  const candidate = mergeKnownWithDefaults(DEFAULT_SETTINGS[group], currentRaw);
  const next = validateCliSettingsGroup(group, candidate);
  const text = `${JSON.stringify(next, null, 2)}\n`;
  if (parsed.file) {
    writeFileSync(parsed.file, text, "utf8");
    console.log(`Einstellungen der Gruppe „${group}“ nach ${parsed.file} exportiert.`);
  } else {
    process.stdout.write(text);
  }
}

function templateGroup(parsed: Parsed): void {
  const group = cliGroupOrFail(parsed.group);
  printJson(validateCliSettingsGroup(group, structuredClone(DEFAULT_SETTINGS[group])));
}

async function commitSettings(
  parsed: Parsed,
  db: any,
  actor: any,
  group: string,
  currentRaw: unknown,
  next: any
): Promise<void> {
  const defaults = DEFAULT_SETTINGS[group];
  const previous = mergeKnownWithDefaults(defaults, currentRaw);
  const changed = changedSettingPaths(previous, next);
  const removed = removedSettingPaths(currentRaw, next).sort();
  if (!changed.length && !removed.length) {
    console.log("Keine Änderungen – die Einstellungen sind bereits aktuell.");
    return;
  }
  const label = SETTING_GROUP_LABELS[group] || group;
  console.log(`Geplante Änderungen (${label}):`);
  if (!changed.length) console.log("  (keine Wertänderungen)");
  for (const item of changed) console.log(`  - ${item}`);
  if (removed.length) console.log(`  - Entfernte Altfelder: ${removed.join(", ")}`);
  console.log("Neue Einstellungen:");
  printJson(next);
  if (parsed.dryRun) {
    console.log("Testlauf (--dry-run): Es wurde nichts gespeichert.");
    return;
  }
  if (!parsed.assumeYes) {
    const ok = await askYes(`Einstellungen der Gruppe „${group}“ speichern?`);
    if (!ok) {
      console.log("Abgebrochen – es wurde nichts gespeichert.");
      return;
    }
  }
  const auditChanged = [...changed, ...removed.map((item) => `entfernt:${item}`)];
  db.setSetting(group, next);
  db.audit(
    actor.id,
    "settings.updated",
    "settings",
    group,
    { groups: [group], source: "cli", changed: auditChanged },
    null
  );
  console.log(`Einstellungen der Gruppe „${label}“ gespeichert.`);
  console.log("Hinweis: Falls der Server läuft, ihn neu starten, damit die Änderungen geladen werden.");
}

async function prepareChange(parsed: Parsed): Promise<{ db: any; actor: any; group: string; currentRaw: unknown; next: any }> {
  const group = cliGroupOrFail(parsed.group);
  if (parsed.command === "set" && !parsed.file && !parsed.sets.length) {
    throw new Error("Bitte eine JSON-Datei oder mindestens eine --set-Option angeben. Hilfe: bun run settings -- --help");
  }
  if (parsed.command === "reset" && parsed.file) {
    throw new Error("Der Befehl reset akzeptiert keine Datei.");
  }
  const db = await loadDb();
  const actor = await resolveActor(parsed.by);
  requireSettingsPermission(db, actor);
  const currentRaw = db.getSetting(group);
  let candidate: unknown;
  if (parsed.command === "reset") {
    candidate = applyOverrides(group, structuredClone(DEFAULT_SETTINGS[group]), parsed.sets);
  } else if (parsed.file) {
    const raw = readJsonFile(parsed.file, `Einstellungsdatei für „${group}“`);
    candidate = applyOverrides(group, raw, parsed.sets);
  } else {
    const base = mergeKnownWithDefaults(DEFAULT_SETTINGS[group], currentRaw);
    candidate = applyOverrides(group, base, parsed.sets);
  }
  const next = validateCliSettingsGroup(group, candidate);
  return { db, actor, group, currentRaw, next };
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help || !parsed.command) {
    console.log(usage());
    return;
  }
  if (parsed.command === "list") {
    listGroups(parsed);
    return;
  }
  if (parsed.command === "show") {
    await showGroup(parsed);
    return;
  }
  if (parsed.command === "export") {
    await exportGroup(parsed);
    return;
  }
  if (parsed.command === "template") {
    templateGroup(parsed);
    return;
  }
  if (parsed.command === "set" || parsed.command === "reset") {
    const prepared = await prepareChange(parsed);
    await commitSettings(parsed, prepared.db, prepared.actor, prepared.group, prepared.currentRaw, prepared.next);
    return;
  }
  throw new Error(`Unbekannter Befehl „${parsed.command}“. Hilfe: bun run settings -- --help`);
}

main().catch((error: any) => {
  console.error(`Einstellungs-Befehl fehlgeschlagen: ${error?.message || error}`);
  process.exitCode = 1;
});
