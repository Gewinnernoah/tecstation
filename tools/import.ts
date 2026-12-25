/**
 * TEC Station CSV import CLI.
 *
 * Usage:
 *   bun run import -- <users|rooms|devices|consumables> <datei.csv> [Optionen]
 *   bun run import -- --template <entity>
 *   bun run import -- --list [--by <benutzer>]
 *   bun run import -- --undo <batch-id> [--yes]
 *
 * The browser import page and HTTP import endpoints were removed on purpose:
 * data imports are only possible from the command line on the server.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { askYes, ensureDatabase, resolveActor } from "./cli-common";
import { IMPORT_ENTITIES, TEMPLATE_ROWS, type ImportEntity } from "../src/server/import-templates";

type Parsed = {
  help: boolean;
  templateEntity: string;
  undoId: string;
  list: boolean;
  dryRun: boolean;
  allowPartial: boolean;
  assumeYes: boolean;
  by: string;
  maps: Record<string, string>;
  positional: string[];
};

function usage(): string {
  return `
TEC Station · CSV-Import (nur CLI)

  bun run import -- <typ> <datei.csv> [Optionen]

Typen:
  users         Benutzer (erzeugt einmalige Anfangspasswörter)
  rooms         Räume
  devices       Geräte
  consumables   Verbrauchsmaterial

Optionen:
  --dry-run         Nur prüfen und Vorschau anzeigen, nichts schreiben
  --allow-partial   Gültige Zeilen importieren, auch wenn andere Zeilen Fehler haben
  --yes, -y         Bestätigung überspringen (für Skripte)
  --by <benutzer>   Benutzer für Audit und Importverlauf (Standard: aktive Administration)
  --map feld=spalte CSV-Spalte einem Feld fest zuordnen, z. B. --map name=Bezeichnung
                    (mehrfach möglich; --map feld= entfernt die Zuordnung).
                    Feldnamen siehe CSV-Vorlage (--template <typ>).

Weitere Befehle:
  --template <typ>  CSV-Vorlage auf der Konsole ausgeben
  --list            Letzte Importe anzeigen
  --undo <id>       Import rückgängig machen
  --help, -h        Diese Hilfe anzeigen

Beispiele:
  bun run import -- devices data/imports/geraete.csv --dry-run
  bun run import -- devices data/imports/geraete.csv --yes
  bun run import -- --template devices > vorlage.csv
  bun run import -- --list
  bun run import -- --undo <batch-id> --yes

Die Datenbank wird direkt im Datenverzeichnis (TEC_DATA_DIR, Standard data/)
bearbeitet. Vorher den Server stoppen (ein Datenverzeichnis darf nur von einem
TEC-Station-Prozess geöffnet werden), danach wieder starten. Vor größeren
Importen eine Sicherung über Admin → Sicherung erstellen.
`.trim();
}

function parseArgs(argv: string[]): Parsed {
  const out: Parsed = {
    help: false,
    templateEntity: "",
    undoId: "",
    list: false,
    dryRun: false,
    allowPartial: false,
    assumeYes: false,
    by: "",
    maps: {},
    positional: [],
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const nextValue = (name: string): string => {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`Option ${name} braucht einen Wert.`);
      index += 1;
      return value;
    };
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--allow-partial") out.allowPartial = true;
    else if (arg === "--yes" || arg === "-y") out.assumeYes = true;
    else if (arg === "--list") out.list = true;
    else if (arg === "--template") out.templateEntity = nextValue("--template");
    else if (arg === "--undo") out.undoId = nextValue("--undo");
    else if (arg === "--by") out.by = nextValue("--by");
    else if (arg === "--map") {
      const pair = nextValue("--map");
      const separator = pair.indexOf("=");
      if (separator <= 0) throw new Error("--map erwartet die Form feld=spalte.");
      const key = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      out.maps[key] = value;
    } else if (arg.startsWith("--")) {
      throw new Error(`Unbekannte Option: ${arg}`);
    } else {
      out.positional.push(arg);
    }
  }
  if (out.help) return out;
  if (!out.templateEntity && out.positional[0] === "template") {
    out.templateEntity = out.positional[1] || "";
  }
  if (!out.undoId && out.positional[0] === "undo") {
    out.undoId = out.positional[1] || "";
  }
  if (!out.list && out.positional[0] === "list") out.list = true;
  return out;
}

function entityOrFail(value: string): ImportEntity {
  const entity = String(value || "").trim().toLowerCase() as ImportEntity;
  if (!IMPORT_ENTITIES.includes(entity)) {
    throw new Error(`Unbekannter Importtyp „${value || ""}“. Erlaubt: ${IMPORT_ENTITIES.join(", ")}.`);
  }
  return entity;
}

function csvCell(value: any): string {
  const text = value === null || value === undefined ? "" : String(value);
  const numeric = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(text.trim());
  const neutralized = !numeric && /^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[";\n\r]/.test(neutralized) ? `"${neutralized.replace(/"/g, '""')}"` : neutralized;
}

function templateCsv(entity: ImportEntity): string {
  const rows = TEMPLATE_ROWS[entity];
  const headers = rows.length ? Object.keys(rows[0]) : [];
  return `\uFEFF${[headers.join(";"), ...rows.map((row) => headers.map((key) => csvCell(row[key])).join(";"))].join("\r\n")}\r\n`;
}

function printRowNotes(report: any): void {
  const noted = report.rows.filter((row: any) => row.status !== "ready" || (row.warnings && row.warnings.length > 0));
  const shown = noted.slice(0, 40);
  for (const row of shown) {
    const parts: string[] = [];
    if (row.duplicate?.reason) parts.push(row.duplicate.reason);
    for (const issue of row.issues || []) parts.push(issue.message);
    for (const warning of row.warnings || []) parts.push(warning);
    const label = row.status === "duplicate" ? "Duplikat" : row.status === "error" ? "Fehler" : "Hinweis";
    console.log(`  Zeile ${row.line}: ${label} – ${parts.join(" ")}`);
  }
  if (noted.length > shown.length) console.log(`  … und ${noted.length - shown.length} weitere Zeilen mit Hinweisen.`);
}

async function runImport(parsed: Parsed): Promise<void> {
  if (parsed.positional.length !== 2) {
    throw new Error("Bitte Importtyp und CSV-Datei angeben. Hilfe: bun run import -- --help");
  }
  const entity = entityOrFail(parsed.positional[0]);
  const filePath = parsed.positional[1];
  if (!existsSync(filePath) || !statSync(filePath).isFile()) throw new Error(`Datei nicht gefunden: ${filePath}`);
  if (!/\.(csv|txt)$/i.test(filePath)) throw new Error("Bitte eine .csv- oder .txt-Datei verwenden. Excel-Tabellen vorher als CSV exportieren.");
  await ensureDatabase();
  const [service, actions] = await Promise.all([import("../src/server/import-service"), import("../src/server/import-actions")]);
  const { MAX_FILE_BYTES, MAX_USER_ROWS, parseDelimited, suggestedMapping, resolveMapping, validateRows, IMPORT_FIELDS } = service;
  const { assertImportPermission, commitImport } = actions;
  const actor = await resolveActor(parsed.by);
  assertImportPermission(actor, entity);
  if (statSync(filePath).size > MAX_FILE_BYTES) throw new Error("CSV-Dateien dürfen höchstens 3 MB groß sein.");
  const raw = readFileSync(filePath, "utf8");
  const parsedCsv = parseDelimited(raw);
  if (entity === "users" && parsedCsv.rows.length > MAX_USER_ROWS) {
    throw new Error(`Es können höchstens ${MAX_USER_ROWS} Benutzer auf einmal importiert werden, da jedes Passwort gehasht wird.`);
  }
  const dataset = {
    entity,
    fileName: basename(filePath),
    columns: parsedCsv.columns,
    rows: parsedCsv.rows,
    delimiter: parsedCsv.delimiter,
  };

  const mapping: Record<string, string> = suggestedMapping(entity, dataset.columns);
  for (const [fieldKey, columnRaw] of Object.entries(parsed.maps)) {
    const field = IMPORT_FIELDS[entity].find((entry) => entry.key === fieldKey);
    if (!field) {
      throw new Error(`Unbekanntes Feld „${fieldKey}“. Erlaubte Felder: ${IMPORT_FIELDS[entity].map((entry) => entry.key).join(", ")}.`);
    }
    const wanted = String(columnRaw || "").trim();
    if (!wanted) {
      delete mapping[fieldKey];
      continue;
    }
    const column = dataset.columns.find((entry) => entry === wanted) || dataset.columns.find((entry) => entry.trim().toLowerCase() === wanted.toLowerCase());
    if (!column) throw new Error(`Die Spalte „${wanted}“ fehlt in der CSV-Datei. Vorhanden: ${dataset.columns.join(", ")}.`);
    for (const [otherKey, otherColumn] of Object.entries(mapping)) {
      if (otherKey !== fieldKey && otherColumn === column) delete mapping[otherKey];
    }
    mapping[fieldKey] = column;
  }
  const resolvedMapping = resolveMapping(entity, mapping, dataset.columns);
  const report = validateRows(dataset, resolvedMapping, actor);

  console.log(`Datei: ${dataset.fileName}`);
  console.log(`Typ: ${entity} · ${dataset.rows.length} Zeile(n) · ${dataset.columns.length} Spalte(n)`);
  console.log(`Zuordnung: ${Object.entries(resolvedMapping).map(([field, column]) => `${field}=${column}`).join(", ")}`);
  console.log(
    `Ergebnis: ${report.summary.ready} bereit, ${report.summary.duplicates} Duplikat(e), ${report.summary.errors} Fehler, ${report.summary.warnings} Warnung(en)`
  );
  if (report.summary.errors || report.summary.duplicates || report.summary.warnings) printRowNotes(report);

  if (parsed.dryRun) {
    console.log("\nProbelauf beendet – es wurden keine Daten geschrieben.");
    if (report.summary.errors > 0) process.exitCode = 2;
    return;
  }
  if (report.summary.errors > 0 && !parsed.allowPartial) {
    throw new Error(`${report.summary.errors} Zeile(n) haben Prüffehler. Datei korrigieren oder --allow-partial verwenden.`);
  }
  if (report.summary.ready === 0) throw new Error("Es gibt keine gültigen Zeilen zum Importieren.");

  if (!parsed.assumeYes) {
    if (!process.stdin.isTTY) throw new Error("Kein interaktives Terminal. Bitte --yes verwenden, um den Import zu bestätigen.");
    const ok = await askYes(`${report.summary.ready} gültige Zeile(n) als ${entity} importieren?`);
    if (!ok) {
      console.log("Import abgebrochen. Es wurden keine Daten geschrieben.");
      return;
    }
  }

  const result = await commitImport({ dataset, mapping: resolvedMapping, actor, allowPartial: parsed.allowPartial });
  console.log(`\nImport abgeschlossen: ${result.created} angelegt, ${result.skipped} übersprungen.`);
  console.log(`Batch-ID: ${result.batch_id}`);
  if (result.credentials.length) {
    console.log("\nEinmalige Zugangsdaten – jetzt sicher notieren, sie werden nicht erneut angezeigt:");
    for (const entry of result.credentials) {
      console.log(`  ${entry.username}  |  ${entry.display_name}  |  Passwort: ${entry.password}`);
    }
  }
  console.log("Hinweis: Server nach dem Import neu starten, falls er vorher lief.");
  console.log(`Rückgängig machen: bun run import -- --undo ${result.batch_id} --yes`);
}

async function runList(parsed: Parsed): Promise<void> {
  await ensureDatabase();
  const actor = await resolveActor(parsed.by);
  const { allowedImportEntities, listImportBatches } = await import("../src/server/import-actions");
  if (!allowedImportEntities(actor).length) {
    throw new Error("Für den Importverlauf fehlt die Berechtigung für alle Importtypen (users.manage, monitoring.manage, inventory.manage).");
  }
  const batches = listImportBatches(actor, 30);
  if (!batches.length) {
    console.log("Keine Importe vorhanden.");
    return;
  }
  for (const batch of batches) {
    const created = batch.summary?.created ?? "–";
    const skipped = batch.summary?.skipped ?? "–";
    const when = new Date(batch.created_at).toLocaleString("de-DE");
    console.log(
      `${batch.id}  ${when}  ${String(batch.entity).padEnd(11)}  ${batch.status === "undone" ? "rückgängig" : "importiert"}  ` +
        `${created} angelegt, ${skipped} übersprungen  ${batch.filename || "–"}  (${batch.user_name || "CLI"})`
    );
  }
}

async function runUndo(parsed: Parsed): Promise<void> {
  if (!parsed.undoId) throw new Error("Bitte mit --undo <batch-id> die Import-ID angeben.");
  await ensureDatabase();
  const actor = await resolveActor(parsed.by);
  const { getUndoableImportBatch, undoImportBatch } = await import("../src/server/import-actions");
  getUndoableImportBatch(parsed.undoId, actor);
  if (!parsed.assumeYes) {
    if (!process.stdin.isTTY) throw new Error("Kein interaktives Terminal. Bitte --yes verwenden, um das Rückgängigmachen zu bestätigen.");
    const ok = await askYes(`Import ${parsed.undoId} rückgängig machen?`);
    if (!ok) {
      console.log("Abgebrochen.");
      return;
    }
  }
  const result = undoImportBatch(parsed.undoId, actor);
  console.log(`Import ${result.batch_id} rückgängig gemacht: ${result.removed} Datensatz/Datensätze entfernt.`);
  console.log("Hinweis: Server nach dem Rückgängigmachen neu starten, falls er vorher lief.");
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log(usage());
    return;
  }
  if (parsed.templateEntity) {
    process.stdout.write(templateCsv(entityOrFail(parsed.templateEntity)));
    return;
  }
  if (parsed.list) {
    await runList(parsed);
    return;
  }
  if (parsed.undoId || parsed.positional[0] === "undo") {
    await runUndo(parsed);
    return;
  }
  if (parsed.positional[0] === "template") {
    throw new Error("Bitte einen Importtyp angeben. Hilfe: bun run import -- --help");
  }
  await runImport(parsed);
}

main().catch((err: any) => {
  console.error(`Import fehlgeschlagen: ${err?.message || err}`);
  process.exitCode = 1;
});
