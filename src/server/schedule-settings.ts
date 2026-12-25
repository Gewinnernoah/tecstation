import type { Period, ScheduleSettings } from "./time";

/** Validation and normalisation for the timetable settings edited via CLI. */

export const SCHEDULE_FIELDS = [
  "timezone",
  "school_days",
  "day_start",
  "day_end",
  "periods",
  "pickup_in_breaks_only",
  "break_grace_minutes",
  "lesson_presets",
] as const;

const PERIOD_FIELDS = ["key", "label", "start", "end", "break"];
const PRESET_FIELDS = ["key", "label", "minutes"];
const DAY_ALIASES: Record<string, number> = {
  mo: 1, montag: 1,
  di: 2, dienstag: 2,
  mi: 3, mittwoch: 3,
  do: 4, donnerstag: 4,
  fr: 5, freitag: 5,
  sa: 6, samstag: 6,
  so: 7, sonntag: 7,
};

function asObject(value: unknown, label: string): Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} muss ein JSON-Objekt sein.`);
  }
  return value as Record<string, any>;
}

function rejectUnknownFields(value: Record<string, any>, allowed: string[], label: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`Unbekanntes Feld „${key}“ in ${label}.`);
  }
}

export function parseSchoolDays(value: unknown): number[] {
  const entries: unknown[] = Array.isArray(value) ? value : String(value ?? "").split(/[,\s]+/);
  const days = new Set<number>();
  for (const entry of entries) {
    if (entry === null || entry === undefined) continue;
    const text = String(entry).trim().toLowerCase().replace(/\.$/, "");
    if (!text) continue;
    let day = Number(text);
    if (!Number.isInteger(day)) day = DAY_ALIASES[text] ?? Number.NaN;
    if (!Number.isInteger(day) || day < 1 || day > 7) {
      throw new Error(`Ungültiger Schultag „${entry}“. Erlaubt sind 1–7 oder Mo, Di, Mi, Do, Fr, Sa, So.`);
    }
    days.add(day);
  }
  if (!days.size) throw new Error("Mindestens ein Schultag ist erforderlich (1=Montag bis 7=Sonntag).");
  return [...days].sort((a, b) => a - b);
}

export function normalizeClockTime(value: unknown, label: string): string {
  const text = String(value ?? "").trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!match) throw new Error(`${label}: Ungültige Uhrzeit „${text}“. Erwartet wird HH:MM, z. B. 07:45.`);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) throw new Error(`${label}: Ungültige Uhrzeit „${text}“. Erlaubt ist 00:00 bis 23:59.`);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function minutesSinceMidnight(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function parseKey(value: unknown, label: string): string {
  const key = String(value ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(key)) {
    throw new Error(
      `${label}: Der Schlüssel „${value ?? ""}“ ist ungültig. Erlaubt sind 1–40 Zeichen aus Kleinbuchstaben, Ziffern, - und _ (Beginn mit Buchstabe oder Ziffer).`
    );
  }
  return key;
}

function parseLabel(value: unknown, label: string): string {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(`${label}: Die Bezeichnung darf nicht leer sein.`);
  if (text.length > 80) throw new Error(`${label}: Die Bezeichnung darf höchstens 80 Zeichen lang sein.`);
  return text;
}

function parseMinutes(value: unknown, label: string, max: number): number {
  const raw = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isInteger(raw) || raw < 1 || raw > max) {
    throw new Error(`${label}: Die Dauer muss eine ganze Zahl von 1 bis ${max} Minuten sein.`);
  }
  return raw;
}

export function validateScheduleSettings(input: unknown): ScheduleSettings {
  const root = asObject(input, "Der Stundenplan");
  rejectUnknownFields(root, [...SCHEDULE_FIELDS], "Stundenplan");
  for (const field of SCHEDULE_FIELDS) {
    if (!(field in root)) throw new Error(`Pflichtfeld „${field}“ fehlt im Stundenplan.`);
  }
  const timezone = String(root.timezone ?? "").trim();
  if (!timezone) throw new Error("timezone darf nicht leer sein. Beispiel: Europe/Berlin.");
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone });
  } catch {
    throw new Error(`Unbekannte Zeitzone „${timezone}“. Beispiel: Europe/Berlin.`);
  }
  const school_days = parseSchoolDays(root.school_days);
  const day_start = normalizeClockTime(root.day_start, "Schulbeginn (day_start)");
  const day_end = normalizeClockTime(root.day_end, "Schulende (day_end)");
  if (minutesSinceMidnight(day_start) >= minutesSinceMidnight(day_end)) {
    throw new Error("Schulbeginn (day_start) muss vor dem Schulende (day_end) liegen.");
  }
  if (typeof root.pickup_in_breaks_only !== "boolean") {
    throw new Error("pickup_in_breaks_only muss true oder false sein.");
  }
  const graceRaw = typeof root.break_grace_minutes === "number"
    ? root.break_grace_minutes
    : typeof root.break_grace_minutes === "string" && root.break_grace_minutes.trim()
      ? Number(root.break_grace_minutes)
      : Number.NaN;
  if (!Number.isInteger(graceRaw) || graceRaw < 0 || graceRaw > 240) {
    throw new Error("break_grace_minutes muss eine ganze Zahl von 0 bis 240 sein.");
  }

  if (!Array.isArray(root.periods) || root.periods.length === 0) {
    throw new Error("periods muss eine nicht leere Liste von Unterrichtsstunden und Pausen sein.");
  }
  const periods: Period[] = root.periods.map((entry: unknown, index: number) => {
    const label = `Eintrag ${index + 1} in periods`;
    const item = asObject(entry, label);
    rejectUnknownFields(item, PERIOD_FIELDS, label);
    const key = parseKey(item.key, label);
    const name = parseLabel(item.label, label);
    const start = normalizeClockTime(item.start, `${label} (Start)`);
    const end = normalizeClockTime(item.end, `${label} (Ende)`);
    if (minutesSinceMidnight(start) >= minutesSinceMidnight(end)) {
      throw new Error(`${label} („${name}“): Die Startzeit muss vor der Endzeit liegen.`);
    }
    if (item.break !== undefined && typeof item.break !== "boolean") {
      throw new Error(`${label}: Das Feld „break“ muss true oder false sein.`);
    }
    return { key, label: name, start, end, ...(item.break === true ? { break: true } : {}) };
  });
  const periodKeys = new Set<string>();
  periods.forEach((period, index) => {
    if (periodKeys.has(period.key)) throw new Error(`Doppelter Schlüssel „${period.key}“ in periods.`);
    periodKeys.add(period.key);
    if (index === 0) return;
    const previous = periods[index - 1];
    if (minutesSinceMidnight(period.start) < minutesSinceMidnight(previous.start)) {
      throw new Error(`periods muss chronologisch sortiert sein: „${period.label}“ beginnt vor „${previous.label}“.`);
    }
    if (minutesSinceMidnight(period.start) < minutesSinceMidnight(previous.end)) {
      throw new Error(`„${period.label}“ überschneidet sich mit „${previous.label}“.`);
    }
  });

  if (!Array.isArray(root.lesson_presets)) {
    throw new Error("lesson_presets muss eine Liste von Stunden-Voreinstellungen sein.");
  }
  const lesson_presets = root.lesson_presets.map((entry: unknown, index: number) => {
    const label = `Eintrag ${index + 1} in lesson_presets`;
    const item = asObject(entry, label);
    rejectUnknownFields(item, PRESET_FIELDS, label);
    const key = parseKey(item.key, label);
    const name = parseLabel(item.label, label);
    const minutes = parseMinutes(item.minutes, label, 1440);
    return { key, label: name, minutes };
  });
  const presetKeys = new Set<string>();
  for (const preset of lesson_presets) {
    if (presetKeys.has(preset.key)) throw new Error(`Doppelter Schlüssel „${preset.key}“ in lesson_presets.`);
    presetKeys.add(preset.key);
  }

  return {
    timezone,
    school_days,
    day_start,
    day_end,
    periods,
    pickup_in_breaks_only: root.pickup_in_breaks_only,
    break_grace_minutes: graceRaw,
    lesson_presets,
  };
}

export function scheduleChangedFields(previous: any, next: ScheduleSettings): string[] {
  const base = previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {};
  return SCHEDULE_FIELDS.filter((field) => JSON.stringify(base[field]) !== JSON.stringify((next as any)[field]));
}
