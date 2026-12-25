import { randomBytes } from "node:crypto";
import { q, uid } from "./db";
import { assignRoleIssue } from "./account-policy";
import { CONDITION_LEVELS, ITEM_STATUSES, resolveRoomId } from "./domain";
import { bad } from "./http";
import { type ImportEntity } from "./import-templates";

export type { ImportEntity };

/*
 * CSV import library used by the CLI importer (tools/import.ts).
 *
 * The CSV file is parsed, validated against the current database state and
 * written in one transaction. No HTTP import endpoints exist.
 */

type FieldDef = {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
  hint?: string;
};

export type ImportDataset = {
  entity: ImportEntity;
  fileName: string;
  columns: string[];
  rows: { line: number; cells: string[] }[];
  delimiter: string;
};

export type Issue = { field?: string; message: string };
export type DuplicateInfo = { reason: string; value?: string; existing?: string };
export type RowStatus = "ready" | "duplicate" | "error";

export type PreviewRow = {
  line: number;
  status: RowStatus;
  values: Record<string, any>;
  issues: Issue[];
  warnings: string[];
  duplicate: DuplicateInfo | null;
};

export const MAX_ROWS = 1000;
export const MAX_USER_ROWS = 100;
export const MAX_FILE_BYTES = 3 * 1024 * 1024;
const MAX_COLUMNS = 60;

export function parseJsonSafe<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export const IMPORT_FIELDS: Record<ImportEntity, FieldDef[]> = {
  users: [
    {
      key: "username",
      label: "Benutzername",
      required: true,
      aliases: ["username", "user name", "user", "login", "benutzername", "benutzer", "kürzel", "kuerzel"],
      hint: "3–40 Zeichen: Buchstaben, Zahlen, Punkt, Unterstrich oder Bindestrich.",
    },
    {
      key: "display_name",
      label: "Anzeigename",
      required: true,
      aliases: ["display name", "display_name", "full name", "name", "anzeigename", "vollständiger name", "vollstaendiger name"],
    },
    { key: "email", label: "E-Mail", aliases: ["email", "e mail", "mail", "e-mail", "dienstliche e-mail"] },
    {
      key: "role",
      label: "Rolle",
      aliases: ["role", "rolle", "usertype", "user type", "berechtigung"],
      hint: "teacher, student, staff oder admin. Standard: teacher.",
    },
    { key: "subject", label: "Fach", aliases: ["subject", "fach", "unterrichtsfach"] },
    { key: "class_code", label: "Klasse", aliases: ["class", "class code", "klasse", "klassenleitung"] },
    { key: "card_code", label: "Kartennummer", aliases: ["card", "card code", "card number", "ausweis", "ausweisnummer", "kartennummer"] },
    {
      key: "active",
      label: "Aktiv",
      aliases: ["active", "aktiv", "enabled", "status"],
      hint: "Ja/Nein. Standard: Ja; inaktive Konten können sich nicht anmelden.",
    },
  ],
  rooms: [
    {
      key: "name",
      label: "Raumname",
      required: true,
      aliases: ["name", "room", "room name", "raum", "raumname", "raumbezeichnung"],
    },
    { key: "building", label: "Gebäude", aliases: ["building", "gebäude", "gebaeude", "trakt", "haus"] },
    { key: "floor", label: "Etage", aliases: ["floor", "etage", "stock", "geschoss"] },
    { key: "seats", label: "Sitzplätze", aliases: ["seats", "seat count", "plätze", "plaetze", "sitze"] },
    { key: "gateway_ip", label: "Gateway-IP", aliases: ["gateway", "gateway ip", "gateway_ip", "ip", "router ip"] },
    {
      key: "requires_adapter",
      label: "Adapter",
      aliases: ["adapter", "requires adapter", "requires_adapter", "anschluss", "adapter type"],
      hint: "Zum Beispiel HDMI, VGA, USB-C.",
    },
    {
      key: "tech",
      label: "Installierte Technik",
      aliases: ["tech", "technology", "ausstattung", "technik"],
      hint: "Mehrere Einträge mit | oder ; trennen.",
    },
    {
      key: "connections",
      label: "Anschlüsse",
      aliases: ["connections", "anschlüsse", "anschluesse", "ports"],
      hint: "Mehrere Einträge mit | oder ; trennen.",
    },
    { key: "notes", label: "Notizen", aliases: ["notes", "note", "notiz", "bemerkung", "kommentar"] },
  ],
  devices: [
    {
      key: "inv_no",
      label: "Inventarnummer",
      aliases: ["inv no", "inv_no", "inventory number", "inventory no", "inventarnummer", "inventar nummer", "inv"],
      hint: "Leer lassen, um die nächste INV-Nummer automatisch zu vergeben.",
    },
    {
      key: "name",
      label: "Gerätename",
      required: true,
      aliases: ["name", "device", "device name", "gerät", "geraet", "bezeichnung"],
    },
    {
      key: "category",
      label: "Kategorie",
      required: true,
      aliases: ["category", "kategorie", "type", "typ", "art"],
    },
    { key: "manufacturer", label: "Hersteller", aliases: ["manufacturer", "hersteller", "marke"] },
    { key: "model", label: "Modell", aliases: ["model", "modell", "bezeichnung"] },
    { key: "serial", label: "Seriennummer", aliases: ["serial", "serial number", "seriennummer", "sn"] },
    {
      key: "barcode",
      label: "Barcode",
      aliases: ["barcode", "bar code", "scanner code"],
      hint: "Standard: die Inventarnummer in Großbuchstaben.",
    },
    { key: "nfc_uid", label: "NFC UID", aliases: ["nfc", "nfc uid", "nfc tag", "nfc_uid"] },
    {
      key: "status",
      label: "Status",
      aliases: ["status", "zustand status"],
      hint: "available, borrowed, maintenance, defective oder internal.",
    },
    {
      key: "condition",
      label: "Zustand",
      aliases: ["condition", "zustand", "cond"],
      hint: "new, good, used, worn oder damaged.",
    },
    {
      key: "value",
      label: "Wert in EUR",
      aliases: ["value", "value eur", "wert", "preis", "price", "kaufpreis"],
    },
    {
      key: "purchase_date",
      label: "Kaufdatum",
      aliases: ["purchase date", "purchased", "kaufdatum", "angeschafft"],
      hint: "YYYY-MM-DD or DD.MM.YYYY.",
    },
    {
      key: "warranty_end",
      label: "Garantieende",
      aliases: ["warranty", "warranty end", "garantie", "garantieende", "gewährleistung", "gewaehrleistung"],
      hint: "YYYY-MM-DD or DD.MM.YYYY.",
    },
    {
      key: "requires_charge",
      label: "Laden erforderlich",
      aliases: ["requires charge", "requires_charge", "charge", "aufladen", "ladepflicht"],
      hint: "Ja/Nein.",
    },
    { key: "building", label: "Lagergebäude", aliases: ["building", "gebäude", "gebaeude", "trakt"] },
    { key: "room", label: "Lagerraum", aliases: ["room", "storage room", "raum", "lagerraum"] },
    { key: "cabinet", label: "Schrank", aliases: ["cabinet", "schrank", "schranknummer"] },
    { key: "shelf", label: "Regal", aliases: ["shelf", "regal", "fach", "boden"] },
    { key: "notes", label: "Notizen", aliases: ["notes", "note", "notiz", "bemerkung", "kommentar"] },
  ],
  consumables: [
    {
      key: "name",
      label: "Artikelname",
      required: true,
      aliases: ["name", "item", "item name", "consumable", "verbrauchsmaterial", "bezeichnung"],
    },
    {
      key: "category",
      label: "Kategorie",
      aliases: ["category", "kategorie", "type", "typ", "art"],
      hint: "Standard: other.",
    },
    { key: "unit", label: "Einheit", aliases: ["unit", "einheit", "maßeinheit", "masseinheit"], hint: "Standard: pcs." },
    { key: "qty", label: "Menge", aliases: ["qty", "quantity", "menge", "bestand", "stock"] },
    { key: "min_qty", label: "Mindestbestand", aliases: ["min qty", "minimum", "mindestbestand", "min bestand"] },
    { key: "reorder_qty", label: "Nachbestellmenge", aliases: ["reorder qty", "reorder", "nachbestellmenge", "bestellmenge"] },
    { key: "supplier", label: "Lieferant", aliases: ["supplier", "lieferant", "hersteller"] },
    { key: "price", label: "Stückpreis in EUR", aliases: ["price", "unit price", "preis", "stückpreis", "stueckpreis"] },
    { key: "building", label: "Lagergebäude", aliases: ["building", "gebäude", "gebaeude", "trakt"] },
    { key: "room", label: "Lagerraum", aliases: ["room", "storage room", "raum", "lagerraum"] },
    { key: "cabinet", label: "Schrank", aliases: ["cabinet", "schrank", "schranknummer"] },
    { key: "shelf", label: "Regal", aliases: ["shelf", "regal", "fach", "boden"] },
    { key: "notes", label: "Notizen", aliases: ["notes", "note", "notiz", "bemerkung", "kommentar"] },
  ],
};


function normalizeHeader(value: string): string {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') i += 1;
      else quoted = !quoted;
      continue;
    }
    if (!quoted && (ch === "\n" || ch === "\r")) break;
    if (!quoted && ch in counts) counts[ch] += 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || ",";
}

export function parseDelimited(text: string): { columns: string[]; rows: { line: number; cells: string[] }[]; delimiter: string } {
  const source = String(text || "").replace(/^\uFEFF/, "");
  if (!source.trim()) throw bad("Die CSV-Datei ist leer.", 400, "EMPTY_CSV");
  const delimiter = detectDelimiter(source);
  if (delimiter === ",") {
    // Delimiter detection is deliberately conservative. A file with a single
    // column is much more likely to be malformed than an intentional import.
    const firstLine = source.split(/\r?\n/, 1)[0] || "";
    if (!firstLine.includes(delimiter) && !firstLine.includes(";") && !firstLine.includes("\t")) {
      throw bad("Kein CSV-Trennzeichen gefunden. Bitte Komma, Semikolon oder Tabulator verwenden.", 400, "INVALID_CSV");
    }
  }

  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        if (ch === "\n") line += 1;
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      quoted = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
      if (cells.length > MAX_COLUMNS) throw bad(`Die CSV-Datei hat mehr als ${MAX_COLUMNS} Spalten.`, 400, "TOO_MANY_COLUMNS");
    } else if (ch === "\n") {
      cells.push(cell);
      if (cells.some((value) => value.trim() !== "")) rows.push({ line: rowLine, cells });
      cells = [];
      cell = "";
      line += 1;
      rowLine = line;
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (quoted) throw bad("Die CSV-Datei enthält ein nicht geschlossenes Anführungszeichen.", 400, "INVALID_CSV");
  if (cell.length || cells.length) {
    cells.push(cell);
    if (cells.some((value) => value.trim() !== "")) rows.push({ line: rowLine, cells });
  }
  if (!rows.length) throw bad("Die CSV-Datei hat keine Kopfzeile.", 400, "EMPTY_CSV");

  const header = rows.shift()!;
  const columns = header.cells.map((value) => value.trim());
  if (columns.some((value) => !value)) throw bad("Jede CSV-Spalte braucht eine Überschrift.", 400, "MISSING_HEADER");
  const normalized = columns.map(normalizeHeader);
  const seen = new Set<string>();
  for (const name of normalized) {
    if (seen.has(name)) throw bad(`Die CSV-Datei enthält die Spalte „${columns[normalized.indexOf(name)]}“ doppelt.`, 400, "DUPLICATE_HEADER");
    seen.add(name);
  }
  if (!rows.length) throw bad("Die CSV-Datei enthält nur eine Kopfzeile.", 400, "NO_ROWS");
  if (rows.length > MAX_ROWS) throw bad(`Es können höchstens ${MAX_ROWS} Zeilen auf einmal importiert werden.`, 413, "TOO_MANY_ROWS");

  return {
    columns,
    rows: rows.map((row) => ({ ...row, cells: columns.map((_, index) => String(row.cells[index] ?? "").trim()) })),
    delimiter,
  };
}

export function suggestedMapping(entity: ImportEntity, columns: string[]) {
  const mapping: Record<string, string> = {};
  const used = new Set<string>();
  const byNormalized = new Map(columns.map((column) => [normalizeHeader(column), column]));
  for (const field of IMPORT_FIELDS[entity]) {
    const candidates = [normalizeHeader(field.key), normalizeHeader(field.label), ...field.aliases.map(normalizeHeader)];
    const match = candidates.map((candidate) => byNormalized.get(candidate)).find((column) => Boolean(column) && !used.has(column!));
    if (match) {
      mapping[field.key] = match;
      used.add(match);
    }
  }
  return mapping;
}

export function resolveMapping(entity: ImportEntity, raw: any, columns: string[]) {
  const mapping: Record<string, string> = {};
  const used = new Map<string, string>();
  for (const field of IMPORT_FIELDS[entity]) {
    const value = raw && typeof raw[field.key] === "string" ? String(raw[field.key]) : "";
    if (!value) continue;
    if (!columns.includes(value)) throw bad(`Die zugeordnete Spalte „${value}“ fehlt in der CSV-Datei.`, 400, "UNKNOWN_COLUMN");
    if (used.has(value)) {
      throw bad(`Die Spalte „${value}“ ist mehreren Feldern zugeordnet (${used.get(value)} und ${field.label}). Bitte je Spalte nur ein Feld zuordnen.`, 400, "DUPLICATE_MAPPING");
    }
    mapping[field.key] = value;
    used.set(value, field.label);
  }
  const missing = IMPORT_FIELDS[entity].filter((field) => field.required && !mapping[field.key]);
  if (missing.length) {
    throw bad(`Bitte die Pflichtfelder zuordnen: ${missing.map((field) => field.label).join(", ")}.`, 400, "MISSING_MAPPING");
  }
  return mapping;
}

function clean(value: any): string {
  return String(value ?? "").trim();
}

function nullable(value: any): string | null {
  const text = clean(value);
  return text || null;
}

function parseBoolean(raw: any, fallback: boolean, issues: Issue[], label: string): boolean {
  const value = clean(raw).toLowerCase();
  if (!value) return fallback;
  if (["1", "true", "yes", "y", "ja", "j", "x", "active", "aktiv"].includes(value)) return true;
  if (["0", "false", "no", "n", "nein", "inactive", "inaktiv"].includes(value)) return false;
  issues.push({ field: label, message: `${label} muss Ja oder Nein sein.` });
  return fallback;
}

function parseNumber(raw: any, issues: Issue[], label: string, opts: { integer?: boolean; min?: number; max?: number } = {}): number | null {
  const value = clean(raw);
  if (!value) return null;
  let normalized = value.replace(/\s/g, "").replace(/€/g, "").replace(/eur/gi, "");
  if (normalized.includes(",") && normalized.includes(".")) {
    if (normalized.lastIndexOf(",") > normalized.lastIndexOf(".")) normalized = normalized.replace(/\./g, "").replace(",", ".");
    else normalized = normalized.replace(/,/g, "");
  } else if (normalized.includes(",")) {
    normalized = normalized.replace(",", ".");
  }
  const number = Number(normalized);
  if (!Number.isFinite(number)) {
    issues.push({ field: label, message: `${label} muss eine Zahl sein.` });
    return null;
  }
  if (opts.integer && !Number.isInteger(number)) {
    issues.push({ field: label, message: `${label} muss eine ganze Zahl sein.` });
    return null;
  }
  if (opts.min !== undefined && number < opts.min) {
    issues.push({ field: label, message: `${label} muss mindestens ${opts.min} sein.` });
    return null;
  }
  if (opts.max !== undefined && number > opts.max) {
    issues.push({ field: label, message: `${label} darf höchstens ${opts.max} sein.` });
    return null;
  }
  return number;
}

function parseDate(raw: any, issues: Issue[], label: string): string | null {
  const value = clean(raw);
  if (!value) return null;
  let year: number;
  let month: number;
  let day: number;
  let match = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    match = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (!match) {
      issues.push({ field: label, message: `${label} muss im Format JJJJ-MM-TT oder TT.MM.JJJJ angegeben werden.` });
      return null;
    }
    day = Number(match[1]);
    month = Number(match[2]);
    year = Number(match[3]);
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    issues.push({ field: label, message: `${label} ist kein gültiges Datum.` });
    return null;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function splitList(raw: any): string[] {
  return clean(raw)
    .split(/[|;]/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function storageKey(building: string, room: string, cabinet: string, shelf: string): string {
  return [building, room, cabinet, shelf].map((value) => value.trim().toLowerCase()).join("|");
}

function parseStorage(raw: Record<string, any>, issues: Issue[]) {
  const building = clean(raw.building);
  const room = clean(raw.room);
  const cabinet = clean(raw.cabinet);
  const shelf = clean(raw.shelf);
  const label = [building, room, cabinet, shelf].filter(Boolean).join(" · ");
  if (!label) return { storage_id: null, storage_key: null, storage_label: null, building: null, room: null, cabinet: null, shelf: null };
  if (!building) {
    issues.push({ field: "Lagergebäude", message: "Wenn ein Lagerort angegeben ist, wird ein Lagergebäude benötigt." });
    return { storage_id: null, storage_key: null, storage_label: label, building: null, room: room || null, cabinet: cabinet || null, shelf: shelf || null };
  }
  return {
    storage_id: null,
    storage_key: storageKey(building, room, cabinet, shelf),
    storage_label: label,
    building,
    room: room || null,
    cabinet: cabinet || null,
    shelf: shelf || null,
  };
}

function roleValue(raw: string): string | null {
  const value = raw.toLowerCase();
  const map: Record<string, string> = {
    teacher: "teacher",
    lehrer: "teacher",
    lehrerin: "teacher",
    lehrkraft: "teacher",
    student: "student",
    schueler: "student",
    schüler: "student",
    schuelerin: "student",
    schülerin: "student",
    staff: "staff",
    mitarbeiter: "staff",
    mitarbeiterin: "staff",
    ag: "staff",
    admin: "admin",
    administrator: "admin",
    administratorin: "admin",
  };
  return map[value] || null;
}

export function tempPassword(): string {
  // Avoid ambiguous characters and guarantee the policy requirements:
  // lowercase, uppercase, digit and symbol, with length above the minimum.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let random = "";
  for (const byte of randomBytes(11)) random += alphabet[byte % alphabet.length];
  return `${random}aA1!`;
}

function existingUserMaps() {
  const rows = q<any>("SELECT id, username, display_name, email FROM users").all();
  return {
    byUsername: new Map(rows.map((row) => [String(row.username).toLowerCase(), row])),
    byEmail: new Map(rows.filter((row) => row.email).map((row) => [String(row.email).toLowerCase(), row])),
  };
}

function existingRoomMap() {
  const rows = q<any>("SELECT id, name, building FROM rooms").all();
  return new Map(rows.map((row) => [storageKey(clean(row.name), clean(row.building), "", ""), row]));
}

function existingItemMaps() {
  const rows = q<any>("SELECT id, inv_no, name, barcode, nfc_uid FROM items").all();
  return {
    byInv: new Map(rows.map((row) => [String(row.inv_no).toLowerCase(), row])),
    byBarcode: new Map(rows.filter((row) => row.barcode).map((row) => [String(row.barcode).toLowerCase(), row])),
    byNfc: new Map(rows.filter((row) => row.nfc_uid).map((row) => [String(row.nfc_uid).toUpperCase(), row])),
  };
}

function existingConsumableMap() {
  const rows = q<any>("SELECT id, name FROM consumables").all();
  return new Map(rows.map((row) => [String(row.name).toLowerCase(), row]));
}

function existingStorageMap() {
  const rows = q<any>("SELECT id, building, room, cabinet, shelf FROM storages").all();
  return new Map(rows.map((row) => [storageKey(clean(row.building), clean(row.room), clean(row.cabinet), clean(row.shelf)), row]));
}

function remarkDuplicate(
  value: string,
  existing: any,
  seen: Set<string>,
  reason: string
): DuplicateInfo | null {
  if (!value) return null;
  const key = value.toLowerCase();
  if (existing) return { reason: `${reason} existiert bereits.`, value, existing: existing.name || existing.display_name || existing.username || value };
  if (seen.has(key)) return { reason: `${reason} kommt in der CSV mehrfach vor.`, value };
  seen.add(key);
  return null;
}

export function validateRows(session: ImportDataset, mapping: Record<string, string>, actor?: any) {
  const entity = session.entity;
  const columns = new Map(session.columns.map((column, index) => [column, index]));
  const storageLookup = existingStorageMap();
  const userMaps = entity === "users" ? existingUserMaps() : null;
  const roomMap = entity === "rooms" ? existingRoomMap() : null;
  const itemMaps = entity === "devices" ? existingItemMaps() : null;
  const consumableMap = entity === "consumables" ? existingConsumableMap() : null;
  const seenUsernames = new Set<string>();
  const seenEmails = new Set<string>();
  const seenRoomNames = new Set<string>();
  const seenInv = new Set<string>();
  const seenBarcodes = new Set<string>();
  const seenNfc = new Set<string>();
  const seenConsumables = new Set<string>();

  const rows: PreviewRow[] = [];
  for (const source of session.rows) {
    const raw: Record<string, any> = {};
    for (const [key, column] of Object.entries(mapping)) {
      const index = columns.get(column);
      raw[key] = index === undefined ? "" : source.cells[index];
    }
    const issues: Issue[] = [];
    const warnings: string[] = [];
    let duplicate: DuplicateInfo | null = null;
    const values: Record<string, any> = {};

    if (entity === "users") {
      const username = clean(raw.username);
      const displayName = clean(raw.display_name);
      if (!username) issues.push({ field: "Benutzername", message: "Benutzername ist erforderlich." });
      else if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
        issues.push({ field: "Benutzername", message: "3–40 Buchstaben, Zahlen, Punkte, Unterstriche oder Bindestriche verwenden." });
      }
      if (!displayName) issues.push({ field: "Anzeigename", message: "Anzeigename ist erforderlich." });
      const email = clean(raw.email).toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.push({ field: "E-Mail", message: "E-Mail-Adresse ist ungültig." });
      const roleRaw = clean(raw.role);
      const role = roleRaw ? roleValue(roleRaw) : "teacher";
      if (!role) issues.push({ field: "Rolle", message: "Rolle muss teacher, student, staff oder admin sein." });
      else if (actor) {
        const roleIssue = assignRoleIssue(actor, role);
        if (roleIssue) issues.push({ field: "Rolle", message: roleIssue });
      }
      const active = parseBoolean(raw.active, true, issues, "Aktiv");
      values.username = username;
      values.display_name = displayName;
      values.email = email || null;
      values.role = role || "teacher";
      values.subject = nullable(raw.subject);
      values.class_code = nullable(raw.class_code);
      values.card_code = nullable(raw.card_code)?.toUpperCase() || null;
      values.active = active;
      if (role === "admin") warnings.push("Dieses Konto erhält Administratorrechte.");
      if (!active) warnings.push("Dieses Konto wird inaktiv.");
      if (username) {
        duplicate = remarkDuplicate(username, userMaps?.byUsername.get(username.toLowerCase()), seenUsernames, "Benutzername");
      }
      if (!duplicate && email) {
        duplicate = remarkDuplicate(email, userMaps?.byEmail.get(email), seenEmails, "E-Mail");
      }
    }

    if (entity === "rooms") {
      const name = clean(raw.name);
      const building = clean(raw.building);
      if (!name) issues.push({ field: "Raumname", message: "Raumname ist erforderlich." });
      const seats = parseNumber(raw.seats, issues, "Sitzplätze", { integer: true, min: 0, max: 5000 });
      const planX = parseNumber(raw.plan_x, issues, "Plan X");
      const planY = parseNumber(raw.plan_y, issues, "Plan Y");
      if (actor && actor.role !== "admin" && (clean(raw.plan_x) || clean(raw.plan_y))) {
        issues.push({ field: "Planposition", message: "Nur Administratorinnen und Administratoren dürfen Planpositionen setzen." });
      }
      values.name = name;
      values.building = building || null;
      values.floor = nullable(raw.floor);
      values.seats = seats;
      values.gateway_ip = nullable(raw.gateway_ip);
      values.requires_adapter = clean(raw.requires_adapter).toUpperCase() || null;
      values.tech = splitList(raw.tech);
      values.connections = splitList(raw.connections);
      values.notes = nullable(raw.notes);
      values.plan_x = planX;
      values.plan_y = planY;
      if (name) {
        const key = storageKey(name, building, "", "");
        duplicate = remarkDuplicate(key, roomMap?.get(key), seenRoomNames, "Raum in diesem Gebäude");
      }
    }

    if (entity === "devices") {
      const name = clean(raw.name);
      const category = clean(raw.category);
      if (!name) issues.push({ field: "Gerätename", message: "Gerätename ist erforderlich." });
      if (!category) issues.push({ field: "Kategorie", message: "Kategorie ist erforderlich." });
      const invNo = clean(raw.inv_no);
      const nfc = clean(raw.nfc_uid).toUpperCase();
      const barcode = clean(raw.barcode);
      const statusRaw = clean(raw.status).toLowerCase().replace(/[\s-]+/g, "_");
      const status = statusRaw || "available";
      const conditionRaw = clean(raw.condition).toLowerCase();
      const condition = conditionRaw || "good";
      if (!(ITEM_STATUSES as readonly string[]).includes(status)) {
        issues.push({ field: "Status", message: `Status muss einer dieser Werte sein: ${ITEM_STATUSES.join(", ")}.` });
      }
      if (!(CONDITION_LEVELS as readonly string[]).includes(condition)) {
        issues.push({ field: "Zustand", message: `Zustand muss einer dieser Werte sein: ${CONDITION_LEVELS.join(", ")}.` });
      }
      const value = parseNumber(raw.value, issues, "Wert", { min: 0, max: 1000000 });
      const purchaseDate = parseDate(raw.purchase_date, issues, "Kaufdatum");
      const warrantyEnd = parseDate(raw.warranty_end, issues, "Garantieende");
      const requiresCharge = parseBoolean(raw.requires_charge, false, issues, "Laden erforderlich");
      const storage = parseStorage(raw, issues);
      values.name = name;
      values.category = category;
      values.inv_no = invNo || null;
      values.manufacturer = nullable(raw.manufacturer);
      values.model = nullable(raw.model);
      values.serial = nullable(raw.serial);
      values.barcode = barcode || null;
      values.nfc_uid = nfc || null;
      values.status = status;
      values.condition = condition;
      values.value_cents = value === null ? 0 : Math.round(value * 100);
      values.purchase_date = purchaseDate;
      values.warranty_end = warrantyEnd;
      values.requires_charge = requiresCharge;
      values.notes = nullable(raw.notes);
      Object.assign(values, storage);
      if (!invNo) warnings.push("Inventarnummer und Barcode werden automatisch erzeugt.");
      if (storage.storage_key && !storage.storage_id) {
        const existingStorage = storageLookup.get(storage.storage_key);
        if (existingStorage) values.storage_id = existingStorage.id;
        else warnings.push(`Neuer Lagerort „${storage.storage_label}“ wird angelegt.`);
      }
      if (invNo) duplicate = remarkDuplicate(invNo, itemMaps?.byInv.get(invNo.toLowerCase()), seenInv, "Inventarnummer");
      if (!duplicate && nfc) duplicate = remarkDuplicate(nfc, itemMaps?.byNfc.get(nfc), seenNfc, "NFC-Tag");
      if (!duplicate && barcode) duplicate = remarkDuplicate(barcode, itemMaps?.byBarcode.get(barcode.toLowerCase()), seenBarcodes, "Barcode");
    }

    if (entity === "consumables") {
      const name = clean(raw.name);
      if (!name) issues.push({ field: "Artikelname", message: "Artikelname ist erforderlich." });
      const qty = parseNumber(raw.qty, issues, "Menge", { min: 0, max: 10000000 });
      const minQty = parseNumber(raw.min_qty, issues, "Mindestbestand", { min: 0, max: 10000000 });
      const reorderQty = parseNumber(raw.reorder_qty, issues, "Nachbestellmenge", { min: 0, max: 10000000 });
      const price = parseNumber(raw.price, issues, "Stückpreis", { min: 0, max: 1000000 });
      const storage = parseStorage(raw, issues);
      values.name = name;
      values.category = clean(raw.category) || "other";
      values.unit = clean(raw.unit) || "pcs";
      values.qty = qty ?? 0;
      values.min_qty = minQty ?? 0;
      values.reorder_qty = reorderQty ?? 0;
      values.supplier = nullable(raw.supplier);
      values.price_cents = price === null ? 0 : Math.round(price * 100);
      values.notes = nullable(raw.notes);
      Object.assign(values, storage);
      if (storage.storage_key && !storage.storage_id) {
        const existingStorage = storageLookup.get(storage.storage_key);
        if (existingStorage) values.storage_id = existingStorage.id;
        else warnings.push(`Neuer Lagerort „${storage.storage_label}“ wird angelegt.`);
      }
      if (name) duplicate = remarkDuplicate(name, consumableMap?.get(name.toLowerCase()), seenConsumables, "Artikel");
    }

    const status: RowStatus = issues.length ? "error" : duplicate ? "duplicate" : "ready";
    rows.push({ line: source.line, status, values, issues, warnings, duplicate });
  }

  const summary = {
    total: rows.length,
    ready: rows.filter((row) => row.status === "ready").length,
    duplicates: rows.filter((row) => row.status === "duplicate").length,
    errors: rows.filter((row) => row.status === "error").length,
    warnings: rows.filter((row) => row.warnings.length > 0).length,
  };
  return { rows, summary };
}

export function createStorageLookup() {
  const map = existingStorageMap();
  const created: string[] = [];
  return {
    created,
    get(key: string) {
      return map.get(key)?.id || null;
    },
    ensure(values: Record<string, any>): string | null {
      if (!values.storage_key) return null;
      if (values.storage_id) return values.storage_id;
      const existing = map.get(values.storage_key);
      if (existing) return existing.id;
      const id = uid();
      const roomId = resolveRoomId(values.building, values.room);
      q(
        "INSERT INTO storages (id, building, room, room_id, cabinet, shelf, code, notes) VALUES (?,?,?,?,?,?,?,NULL)"
      ).run(id, values.building, values.room || null, roomId, values.cabinet || null, values.shelf || null, values.storage_label);
      map.set(values.storage_key, { id, building: values.building, room: values.room, room_id: roomId, cabinet: values.cabinet, shelf: values.shelf });
      created.push(id);
      return id;
    },
  };
}

