import { randomBytes } from "node:crypto";
import { hashPassword } from "../auth";
import { audit, can, nextCode, now, q, requirePerm, tx, uid } from "../db";
import { assignRoleIssue } from "../account-policy";
import { CONDITION_LEVELS, ITEM_STATUSES, resolveRoomId } from "../domain";
import { bad, csvResponse, GET, POST, parseForm } from "../http";
import { log } from "../logger";
import { changed } from "../realtime";

/*
 * Guided CSV import.
 *
 * The uploaded file is parsed once and kept in a short-lived server-side
 * session. The browser can change field mappings and dry-run the exact same
 * rows without re-uploading, and the final commit revalidates everything
 * before writing inside one transaction.
 */

type ImportEntity = "users" | "rooms" | "devices" | "consumables";

type FieldDef = {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
  hint?: string;
};

type ImportSession = {
  token: string;
  entity: ImportEntity;
  userId: string;
  fileName: string;
  columns: string[];
  rows: { line: number; cells: string[] }[];
  delimiter: string;
  createdAt: number;
};

type Issue = { field?: string; message: string };
type DuplicateInfo = { reason: string; value?: string; existing?: string };
type RowStatus = "ready" | "duplicate" | "error";

type PreviewRow = {
  line: number;
  status: RowStatus;
  values: Record<string, any>;
  issues: Issue[];
  warnings: string[];
  duplicate: DuplicateInfo | null;
};

const SESSION_TTL = 30 * 60 * 1000;
const MAX_ROWS = 1000;
const MAX_USER_ROWS = 100;
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const MAX_COLUMNS = 60;
const sessions = new Map<string, ImportSession>();

const ENTITY_LABELS: Record<ImportEntity, string> = {
  users: "Benutzer",
  rooms: "Räume",
  devices: "Geräte",
  consumables: "Verbrauchsmaterial",
};

const ENTITY_PERMISSION: Record<ImportEntity, string> = {
  users: "users.manage",
  rooms: "monitoring.manage",
  devices: "inventory.manage",
  consumables: "inventory.manage",
};

function canImport(user: any, entity: ImportEntity): boolean {
  return can(user, ENTITY_PERMISSION[entity]);
}

function parseJsonSafe<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

const IMPORT_FIELDS: Record<ImportEntity, FieldDef[]> = {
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

const TEMPLATE_ROWS: Record<ImportEntity, Record<string, any>[]> = {
  users: [
    {
      username: "m.beispiel",
      display_name: "Maria Beispiel",
      email: "maria.beispiel@schule.example",
      role: "teacher",
      subject: "Physik",
      class_code: "10a",
      card_code: "STU-1001",
      active: "yes",
    },
  ],
  rooms: [
    {
      name: "204",
      building: "Gebäude A",
      floor: "2",
      seats: 30,
      gateway_ip: "10.20.4.1",
      requires_adapter: "HDMI",
      tech: "Beamer|Dokumentenkamera",
      connections: "HDMI|USB-C",
      notes: "Physikraum",
    },
  ],
  devices: [
    {
      inv_no: "",
      name: "Lenovo ThinkPad E14",
      category: "Laptop",
      manufacturer: "Lenovo",
      model: "E14 Gen 5",
      serial: "PF123456",
      barcode: "",
      nfc_uid: "",
      status: "available",
      condition: "good",
      value: "780.00",
      purchase_date: "2025-08-15",
      warranty_end: "2028-08-15",
      requires_charge: "no",
      building: "Gebäude A",
      room: "C105",
      cabinet: "Schrank 1",
      shelf: "Fach 2",
      notes: "",
    },
  ],
  consumables: [
    {
      name: "Gaffa-Tape 50 mm schwarz",
      category: "tape",
      unit: "Rolle",
      qty: 12,
      min_qty: 4,
      reorder_qty: 12,
      supplier: "Bürobedarf Nord",
      price: "6.90",
      building: "Gebäude A",
      room: "Lagerraum",
      cabinet: "Schrank S1",
      shelf: "Fach 2",
      notes: "",
    },
  ],
};

function assertEntity(value: any): ImportEntity {
  const entity = String(value || "");
  if (!Object.prototype.hasOwnProperty.call(IMPORT_FIELDS, entity)) {
    throw bad("Bitte Benutzer, Räume, Geräte oder Verbrauchsmaterial wählen.", 400, "INVALID_ENTITY");
  }
  return entity as ImportEntity;
}

function requireEntityPermission(user: any, entity: ImportEntity) {
  requirePerm(user, ENTITY_PERMISSION[entity]);
}

function cleanupSessions() {
  const cutoff = Date.now() - SESSION_TTL;
  for (const [token, session] of sessions) {
    if (session.createdAt < cutoff) sessions.delete(token);
  }
  while (sessions.size > 40) {
    const oldest = [...sessions.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!oldest) break;
    sessions.delete(oldest.token);
  }
}

function getSession(token: string, userId: string): ImportSession {
  cleanupSessions();
  const session = sessions.get(String(token || ""));
  if (!session) throw bad("Dieser Import ist abgelaufen. Bitte die CSV-Datei erneut hochladen.", 410, "IMPORT_EXPIRED");
  if (session.userId !== userId) throw bad("Dieser Import gehört zu einer anderen Sitzung.", 403, "FORBIDDEN");
  return session;
}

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

function parseDelimited(text: string): { columns: string[]; rows: { line: number; cells: string[] }[]; delimiter: string } {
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

function suggestedMapping(entity: ImportEntity, columns: string[]) {
  const mapping: Record<string, string> = {};
  const byNormalized = new Map(columns.map((column) => [normalizeHeader(column), column]));
  for (const field of IMPORT_FIELDS[entity]) {
    const candidates = [normalizeHeader(field.key), normalizeHeader(field.label), ...field.aliases.map(normalizeHeader)];
    const match = candidates.map((candidate) => byNormalized.get(candidate)).find(Boolean);
    if (match) mapping[field.key] = match;
  }
  return mapping;
}

function resolveMapping(entity: ImportEntity, raw: any, columns: string[]) {
  const mapping: Record<string, string> = {};
  for (const field of IMPORT_FIELDS[entity]) {
    const value = raw && typeof raw[field.key] === "string" ? String(raw[field.key]) : "";
    if (!value) continue;
    if (!columns.includes(value)) throw bad(`Die zugeordnete Spalte „${value}“ fehlt in der CSV-Datei.`, 400, "UNKNOWN_COLUMN");
    mapping[field.key] = value;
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

function tempPassword(): string {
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

function validateRows(session: ImportSession, mapping: Record<string, string>, actor?: any) {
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

function createStorageLookup() {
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

POST(
  "/api/imports/analyze",
  async (ctx) => {
    const form = await parseForm(ctx.req);
    const entity = assertEntity(form.fields.entity);
    requireEntityPermission(ctx.user, entity);
    const file = form.files.find((entry) => entry.field === "file") || form.files[0];
    if (!file) throw bad("Bitte eine CSV-Datei zum Importieren wählen.", 400, "NO_FILE");
    if (file.file.size > MAX_FILE_BYTES) throw bad("CSV-Dateien dürfen höchstens 3 MB groß sein.", 413, "FILE_TOO_LARGE");
    const name = file.file.name || "import.csv";
    if (!/\.(csv|txt)$/i.test(name)) {
      throw bad("Bitte eine .csv- oder .txt-Datei hochladen. Excel-Tabellen vorher als CSV exportieren.", 415, "UNSUPPORTED_TYPE");
    }
    const parsed = parseDelimited(await file.file.text());
    if (entity === "users" && parsed.rows.length > MAX_USER_ROWS) {
      throw bad(`Es können höchstens ${MAX_USER_ROWS} Benutzer auf einmal importiert werden, da jedes Passwort gehasht wird.`, 413, "TOO_MANY_USERS");
    }

    cleanupSessions();
    for (const [token, session] of sessions) {
      if (session.userId === ctx.user.id && session.entity === entity) sessions.delete(token);
    }
    const token = randomBytes(24).toString("base64url");
    const session: ImportSession = {
      token,
      entity,
      userId: ctx.user.id,
      fileName: name,
      columns: parsed.columns,
      rows: parsed.rows,
      delimiter: parsed.delimiter,
      createdAt: Date.now(),
    };
    sessions.set(token, session);

    return ctx.json({
      token,
      entity,
      entity_label: ENTITY_LABELS[entity],
      file_name: name,
      columns: parsed.columns,
      row_count: parsed.rows.length,
      delimiter: parsed.delimiter === "\t" ? "tab" : parsed.delimiter,
      sample_rows: parsed.rows.slice(0, 3).map((row) => row.cells),
      fields: IMPORT_FIELDS[entity],
      suggested_mapping: suggestedMapping(entity, parsed.columns),
    });
  }
);

POST(
  "/api/imports/preview",
  async (ctx) => {
    const body = await ctx.body();
    const session = getSession(String(body.token || ""), ctx.user.id);
    requireEntityPermission(ctx.user, session.entity);
    const mapping = resolveMapping(session.entity, body.mapping, session.columns);
    const report = validateRows(session, mapping, ctx.user);
    return ctx.json({
      token: session.token,
      entity: session.entity,
      entity_label: ENTITY_LABELS[session.entity],
      columns: session.columns,
      mapping,
      ...report,
      can_commit: report.summary.ready > 0,
    });
  }
);

POST(
  "/api/imports/commit",
  async (ctx) => {
    const body = await ctx.body();
    const token = String(body.token || "");
    const session = getSession(token, ctx.user.id);
    requireEntityPermission(ctx.user, session.entity);
    const mapping = resolveMapping(session.entity, body.mapping, session.columns);
    let report = validateRows(session, mapping, ctx.user);

    const checkAllowed = () => {
      if (report.summary.errors > 0 && !body.allow_partial) {
        throw bad(
          `${report.summary.errors} row${report.summary.errors === 1 ? " has" : "s have"} validation errors. Fix them or import only the valid rows.`,
          409,
          "IMPORT_HAS_ERRORS",
          { summary: report.summary }
        );
      }
      if (report.summary.ready === 0) throw bad("Es gibt keine gültigen Zeilen zum Importieren.", 409, "NOTHING_TO_IMPORT", { summary: report.summary });
    };
    checkAllowed();

    const passwordHashes = new Map<number, { password: string; hash: string }>();
    if (session.entity === "users") {
      for (const row of report.rows.filter((row) => row.status === "ready")) {
        const password = tempPassword();
        passwordHashes.set(row.line, { password, hash: await hashPassword(password) });
      }
    }

    // Revalidate after the asynchronous password hashing. This catches a
    // duplicate created by another request while the passwords were hashed.
    report = validateRows(session, mapping, ctx.user);
    checkAllowed();

    const readyRows = report.rows.filter((row) => row.status === "ready");
    const storageLookup = createStorageLookup();
    const ts = now();
    const batchId = uid();
    let result: {
      created: number;
      skipped: number;
      item_ids: string[];
      credentials: { username: string; display_name: string; password: string }[];
      batch_id: string;
    };
    try {
      result = tx(() => {
        const created = {
          created: 0,
          skipped: report.summary.total - readyRows.length,
          item_ids: [] as string[],
          credentials: [] as { username: string; display_name: string; password: string }[],
          batch_id: batchId,
        };
        const ledger: { table: string; itemId: string }[] = [];
        for (const row of readyRows) {
          const values = row.values;
          if (session.entity === "users") {
            const prepared = passwordHashes.get(row.line);
            if (!prepared) continue;
            const userId = uid();
            q(
              `INSERT INTO users (id, username, display_name, email, role, password_hash, must_change_password, active, permissions,
                denied_permissions, auto_logout_exempt, idle_minutes, subject, class_code, card_code, avatar_color, created_at)
               VALUES (?,?,?,?,?,?,1,?,?,'[]',0,NULL,?,?,?,?,?)`
            ).run(
              userId,
              values.username,
              values.display_name,
              values.email,
              values.role,
              prepared.hash,
              values.active ? 1 : 0,
              "[]",
              values.subject,
              values.class_code,
              values.card_code,
              "#5be3a6",
              ts
            );
            ledger.push({ table: "users", itemId: userId });
            created.credentials.push({ username: values.username, display_name: values.display_name, password: prepared.password });
          } else if (session.entity === "rooms") {
            const roomId = uid();
            q(
              `INSERT INTO rooms (id, name, building, floor, plan_x, plan_y, seats, tech, connections, status, notes, gateway_ip, requires_adapter, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,'ok',?,?,?,?,?)`
            ).run(
              roomId,
              values.name,
              values.building,
              values.floor,
              values.plan_x,
              values.plan_y,
              values.seats,
              JSON.stringify(values.tech || []),
              JSON.stringify(values.connections || []),
              values.notes,
              values.gateway_ip,
              values.requires_adapter,
              ts,
              ts
            );
            ledger.push({ table: "rooms", itemId: roomId });
          } else if (session.entity === "devices") {
            const id = uid();
            const invNo = values.inv_no || nextCode("INV", 4);
            const storageId = storageLookup.ensure(values);
            q(
              `INSERT INTO items (id, inv_no, name, category, manufacturer, model, serial, barcode, nfc_uid, status, condition,
                storage_id, value_cents, purchase_date, warranty_end, notes, requires_charge, archived, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`
            ).run(
              id,
              invNo,
              values.name,
              values.category,
              values.manufacturer,
              values.model,
              values.serial,
              values.barcode || invNo.toUpperCase(),
              values.nfc_uid,
              values.status,
              values.condition,
              storageId,
              values.value_cents || 0,
              values.purchase_date,
              values.warranty_end,
              values.notes,
              values.requires_charge ? 1 : 0,
              ts,
              ts
            );
            ledger.push({ table: "items", itemId: id });
            created.item_ids.push(id);
          } else if (session.entity === "consumables") {
            const id = uid();
            const storageId = storageLookup.ensure(values);
            q(
              `INSERT INTO consumables (id, name, category, unit, qty, min_qty, reorder_qty, supplier, storage_id, price_cents, notes, active, created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)`
            ).run(
              id,
              values.name,
              values.category,
              values.unit,
              values.qty,
              values.min_qty,
              values.reorder_qty,
              values.supplier,
              storageId,
              values.price_cents || 0,
              values.notes,
              ts
            );
            ledger.push({ table: "consumables", itemId: id });
            if (Number(values.qty) > 0) {
              q(
                "INSERT INTO consumable_moves (id, consumable_id, ts, delta, reason, user_id, balance) VALUES (?,?,?,?,?,?,?)"
              ).run(uid(), id, ts, Number(values.qty), "CSV import", ctx.user.id, Number(values.qty));
            }
          }
          created.created += 1;
        }
        for (const storageId of storageLookup.created) ledger.push({ table: "storages", itemId: storageId });
        q(
          "INSERT INTO import_batches (id, entity, filename, user_id, status, summary, created_at) VALUES (?,?,?,?,'done',?,?)"
        ).run(batchId, session.entity, session.fileName, ctx.user.id, JSON.stringify({ ...report.summary, created: created.created, skipped: created.skipped }), ts);
        for (const entry of ledger) {
          q(
            "INSERT INTO import_batch_rows (id, batch_id, table_name, item_id, action, previous) VALUES (?,?,?,?,?,?)"
          ).run(uid(), batchId, entry.table, entry.itemId, "created", null);
        }
        return created;
      });
    } catch (err: any) {
      if (String(err?.message || "").includes("UNIQUE constraint")) {
        throw bad("Die Daten haben sich während des Imports geändert. Bitte die CSV-Datei erneut hochladen, damit Duplikate geprüft werden.", 409, "IMPORT_CONFLICT");
      }
      throw err;
    }

    if (session.entity === "users") changed("users");
    if (session.entity === "rooms") changed("rooms");
    if (session.entity === "devices") changed("inventory");
    if (session.entity === "consumables") changed("consumables");

    audit(
      ctx.user.id,
      "import.completed",
      session.entity,
      null,
      {
        created: result.created,
        skipped: result.skipped,
        errors: report.summary.errors,
        duplicates: report.summary.duplicates,
        file: session.fileName,
      },
      ctx.ip
    );
    log("info", "CSV import completed", {
      entity: session.entity,
      created: result.created,
      skipped: result.skipped,
      by: ctx.user.username,
    });
    sessions.delete(token);

    return ctx.json({
      ok: true,
      entity: session.entity,
      entity_label: ENTITY_LABELS[session.entity],
      created: result.created,
      skipped: result.skipped,
      duplicates: report.summary.duplicates,
      errors: report.summary.errors,
      item_ids: result.item_ids,
      credentials: result.credentials,
      batch_id: result.batch_id,
      summary: report.summary,
    });
  }
);

GET(
  "/api/imports/batches",
  async (ctx) => {
    const allowed = (Object.keys(ENTITY_PERMISSION) as ImportEntity[]).filter((entity) => canImport(ctx.user, entity));
    if (!allowed.length) throw bad("Für diese Aktion fehlt die Berechtigung.", 403, "FORBIDDEN");
    const rows = q<any>(
      `SELECT b.*, u.display_name AS user_name FROM import_batches b LEFT JOIN users u ON u.id = b.user_id
       WHERE b.entity IN (${allowed.map(() => "?").join(",")}) ORDER BY b.created_at DESC LIMIT 30`
    ).all(...allowed);
    return ctx.json({
      batches: rows.map((row) => ({ ...row, summary: parseJsonSafe(row.summary, null), entity_label: ENTITY_LABELS[row.entity as ImportEntity] || row.entity })),
    });
  }
);

POST(
  "/api/imports/batches/:id/undo",
  async (ctx) => {
    const batch = q<any>("SELECT * FROM import_batches WHERE id = ?").get(ctx.params.id);
    if (!batch) throw bad("Importvorgang nicht gefunden.", 404, "NOT_FOUND");
    const entity = batch.entity as ImportEntity;
    if (!ENTITY_PERMISSION[entity]) throw bad("Importvorgang nicht gefunden.", 404, "NOT_FOUND");
    requirePerm(ctx.user, ENTITY_PERMISSION[entity]);
    if (batch.status === "undone") throw bad("Dieser Import wurde bereits rückgängig gemacht.", 409, "ALREADY_UNDONE");
    const rows = q<any>("SELECT * FROM import_batch_rows WHERE batch_id = ?").all(batch.id);
    const checkEmpty = (sql: string, args: any[], message: string) => {
      if (q<any>(sql).get(...args)) throw bad(message, 409, "IMPORT_IN_USE");
    };
    let removed = 0;
    tx(() => {
      for (const entry of rows.filter((row) => row.table_name === "items")) {
        if (!q<any>("SELECT id FROM items WHERE id = ?").get(entry.item_id)) continue;
        checkEmpty("SELECT 1 FROM loan_items WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits in einer Ausleihe verwendet. Bitte zuerst die Ausleihe entfernen.");
        checkEmpty("SELECT 1 FROM repairs WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät hat bereits eine Reparaturmeldung. Bitte zuerst die Meldung entfernen.");
        checkEmpty("SELECT 1 FROM kit_items WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits in einem Set verwendet. Bitte zuerst aus dem Set entfernen.");
        checkEmpty("SELECT 1 FROM event_equipment WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits einer Veranstaltung zugeordnet.");
        checkEmpty("SELECT 1 FROM tickets WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits mit einem Ticket verknüpft.");
        q("DELETE FROM comments WHERE entity_type = 'item' AND entity_id = ?").run(entry.item_id);
        q("DELETE FROM attachments WHERE entity_type = 'item' AND entity_id = ?").run(entry.item_id);
        q("DELETE FROM item_events WHERE item_id = ?").run(entry.item_id);
        q("DELETE FROM items WHERE id = ?").run(entry.item_id);
        removed += 1;
      }
      for (const entry of rows.filter((row) => row.table_name === "consumables")) {
        if (!q<any>("SELECT id FROM consumables WHERE id = ?").get(entry.item_id)) continue;
        q("DELETE FROM consumable_moves WHERE consumable_id = ?").run(entry.item_id);
        q("DELETE FROM consumables WHERE id = ?").run(entry.item_id);
        removed += 1;
      }
      for (const entry of rows.filter((row) => row.table_name === "storages")) {
        if (!q<any>("SELECT id FROM storages WHERE id = ?").get(entry.item_id)) continue;
        checkEmpty("SELECT 1 FROM items WHERE storage_id = ? LIMIT 1", [entry.item_id], "Ein durch den Import angelegter Lagerort wird noch von Geräten verwendet.");
        q("DELETE FROM storages WHERE id = ?").run(entry.item_id);
        removed += 1;
      }
      for (const entry of rows.filter((row) => row.table_name === "rooms")) {
        if (!q<any>("SELECT id FROM rooms WHERE id = ?").get(entry.item_id)) continue;
        for (const table of ["storages", "loans", "tickets", "events", "network_samples", "outages"]) {
          checkEmpty(`SELECT 1 FROM ${table} WHERE room_id = ? LIMIT 1`, [entry.item_id], "Ein importierter Raum wird bereits verwendet und kann nicht automatisch entfernt werden.");
        }
        q("DELETE FROM rooms WHERE id = ?").run(entry.item_id);
        removed += 1;
      }
      for (const entry of rows.filter((row) => row.table_name === "users")) {
        const importedUser = q<any>("SELECT id, role, active FROM users WHERE id = ?").get(entry.item_id);
        if (!importedUser) continue;
        if (importedUser.role === "admin" && importedUser.active) {
          const admins = q<any>("SELECT count(*) AS c FROM users WHERE role = 'admin' AND active = 1").get()?.c || 0;
          if (admins <= 1) throw bad("Mindestens ein aktiver Administrator muss erhalten bleiben.", 409, "LAST_ADMIN");
        }
        for (const [sql, label] of [
          ["SELECT 1 FROM loans WHERE teacher_id = ? LIMIT 1", "Ausleihen"],
          ["SELECT 1 FROM tickets WHERE created_by = ? OR assigned_to = ? LIMIT 1", "Tickets"],
          ["SELECT 1 FROM comments WHERE author_id = ? LIMIT 1", "Kommentare"],
        ]) {
          const args = sql.includes("OR assigned_to") ? [entry.item_id, entry.item_id] : [entry.item_id];
          const existing = q<any>(sql).get(...args);
          if (existing) throw bad(`Ein importierter Benutzer hat bereits ${label} und kann nicht automatisch entfernt werden.`, 409, "IMPORT_IN_USE");
        }
        for (const table of ["sessions", "webauthn_credentials", "two_factor_challenges", "user_recovery_codes"]) q(`DELETE FROM ${table} WHERE user_id = ?`).run(entry.item_id);
        q("DELETE FROM notifications WHERE user_id = ?").run(entry.item_id);
        q("DELETE FROM users WHERE id = ?").run(entry.item_id);
        removed += 1;
      }
      q("UPDATE import_batches SET status = 'undone', undone_at = ?, undone_by = ? WHERE id = ?").run(now(), ctx.user.id, batch.id);
    });
    if (entity === "users") changed("users");
    if (entity === "rooms") changed("rooms");
    if (entity === "devices") changed("inventory");
    if (entity === "consumables") changed("consumables");
    audit(ctx.user.id, "import.undone", entity, batch.id, { removed, file: batch.filename }, ctx.ip);
    return ctx.json({ ok: true, removed, batch_id: batch.id });
  }
);

GET(
  "/api/imports/template/:entity",
  async (ctx) => {
    const entity = assertEntity(ctx.params.entity);
    requireEntityPermission(ctx.user, entity);
    const rows = TEMPLATE_ROWS[entity];
    return csvResponse(rows, `${entity}-template.csv`);
  }
);
