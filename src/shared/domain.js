/*
 * Shared domain values and German labels.
 *
 * Server validation and browser controls import the same lists so that a
 * value offered in the UI can never drift away from the value the server
 * accepts. Presentation details such as badge tones stay in the web client.
 */

/** Consistent room number display: "103" and "R103" both become "R103". */
export function roomNumberLabel(number) {
  const raw = String(number ?? "").trim();
  if (!raw) return "";
  return /^r/i.test(raw) ? `R${raw.slice(1)}` : `R${raw}`;
}

/**
 * Room names that are plain numbers (e.g. "102" or "147a") are displayed
 * with an R prefix. Descriptive names such as "Aula" stay unchanged.
 */
export function roomText(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const match = /^(\d+[a-z]?)(?:\s|$)/i.exec(raw);
  if (match) return `${roomNumberLabel(match[1])}${raw.slice(match[1].length)}`;
  return raw;
}

/** Primary room display: number-like names get "R", descriptive names stay. */
export function roomDisplayLabel(room) {
  if (!room) return "";
  const name = String(room.name ?? "").trim();
  const number = String(room.number ?? "").trim();
  if (name && name !== number) return roomText(name);
  if (number) return roomNumberLabel(number);
  return roomText(name);
}

export const TASK_STATUS_LABELS = {
  backlog: "Backlog",
  planned: "Geplant",
  in_progress: "In Arbeit",
  review: "Review",
  test: "Test",
  done: "Erledigt",
};
export const TASK_STATUSES = Object.keys(TASK_STATUS_LABELS);

export const PRIORITY_LABELS = {
  low: "Niedrig",
  normal: "Normal",
  high: "Hoch",
  urgent: "Dringend",
};
export const PRIORITY_VALUES = Object.keys(PRIORITY_LABELS);

export const ITEM_STATUS_LABELS = {
  available: "Verfügbar",
  borrowed: "Ausgeliehen",
  maintenance: "Wartung",
  defective: "Defekt",
  internal: "Interner Gebrauch",
};
export const ITEM_STATUSES = Object.keys(ITEM_STATUS_LABELS);

export const ITEM_CONDITION_LABELS = {
  new: "Neu",
  good: "Gut",
  used: "Gebraucht",
  worn: "Abgenutzt",
  damaged: "Beschädigt",
};
export const ITEM_CONDITIONS = Object.keys(ITEM_CONDITION_LABELS);

export const LOAN_STATUS_LABELS = {
  requested: "Angefragt",
  approved: "Genehmigt",
  issued: "Ausgeliehen",
  overdue: "Überfällig",
  returned: "Zurückgegeben",
  rejected: "Abgelehnt",
  cancelled: "Storniert",
};
export const LOAN_STATUSES = Object.keys(LOAN_STATUS_LABELS);

export const TICKET_STATUS_LABELS = {
  open: "Offen",
  in_progress: "In Bearbeitung",
  waiting: "Wartend",
  resolved: "Gelöst",
  closed: "Geschlossen",
};
export const TICKET_STATUSES = Object.keys(TICKET_STATUS_LABELS);

export const PRINT_STATUS_LABELS = {
  queued: "In Warteschlange",
  approved: "Genehmigt",
  printing: "Druckt",
  paused: "Pausiert",
  completed: "Abgeschlossen",
  failed: "Fehlgeschlagen",
  rejected: "Abgelehnt",
};
export const PRINT_STATUSES = Object.keys(PRINT_STATUS_LABELS);

export const REPAIR_STATUS_LABELS = {
  open: "Offen",
  in_repair: "In Reparatur",
  done: "Erledigt",
  unrepairable: "Nicht reparierbar",
};
export const REPAIR_STATUSES = Object.keys(REPAIR_STATUS_LABELS);

export const REPAIR_SEVERITY_LABELS = {
  minor: "Gering",
  major: "Erheblich",
  critical: "Kritisch",
};
export const REPAIR_SEVERITIES = Object.keys(REPAIR_SEVERITY_LABELS);

export const PRINT_FAILURE_LABELS = {
  adhesion: "Haftung am Druckbett",
  spaghetti: "Spaghetti / verrutschtes Material",
  nozzle: "Düse verstopft",
  filament: "Filamentproblem",
  model: "Modellfehler",
  power: "Stromausfall",
  other: "Sonstiges",
};
export const PRINT_FAILURE_CATEGORIES = Object.keys(PRINT_FAILURE_LABELS);

export const LABEL_TEMPLATES = {
  small: { label: "Klein · 50 × 25 mm", sheetWidth: "210mm", columns: 4, qr: "18mm", name: "8.5pt", code: "7pt" },
  medium: { label: "Mittel · 70 × 40 mm", sheetWidth: "210mm", columns: 2, qr: "26mm", name: "10pt", code: "8pt" },
  large: { label: "Groß · 100 × 60 mm", sheetWidth: "210mm", columns: 2, qr: "36mm", name: "13pt", code: "10pt" },
};
export const LABEL_TEMPLATE_KEYS = Object.keys(LABEL_TEMPLATES);

export const ITEM_EVENT_LABELS = {
  created: "Angelegt",
  updated: "Geändert",
  status: "Statuswechsel",
  loan_out: "Ausgegeben",
  loan_in: "Zurückgegeben",
  repair: "Reparatur",
  maintenance: "Wartung",
  condition: "Zustand",
  audit: "Inventur",
};
export const ITEM_EVENT_KINDS = Object.keys(ITEM_EVENT_LABELS);

export const RECURRENCE_LABELS = {
  none: "Keine",
  daily: "Täglich",
  weekly: "Wöchentlich",
  biweekly: "Alle zwei Wochen",
  monthly: "Monatlich",
};
export const RECURRENCES = Object.keys(RECURRENCE_LABELS);

export const PROJECT_ROLE_LABELS = {
  lead: "Projektleitung",
  developer: "Entwickler",
  tester: "Tester",
  member: "Mitglied",
  viewer: "Gast (nur lesen)",
};
export const PROJECT_ROLES = Object.keys(PROJECT_ROLE_LABELS);

export const EVENT_TYPE_LABELS = {
  concert: "Konzert",
  theater: "Theater",
  school_festival: "Schulfest",
  open_day: "Tag der offenen Tür",
  talk: "Vortrag",
  graduation: "Abschlussfeier",
  sports: "Sport",
  other: "Sonstiges",
};
export const EVENT_TYPES = Object.keys(EVENT_TYPE_LABELS);

export const EVENT_STATUS_LABELS = {
  planning: "Planung",
  confirmed: "Bestätigt",
  setup: "Aufbau",
  live: "Durchführung",
  teardown: "Nachbereitung",
  done: "Abgeschlossen",
  cancelled: "Abgesagt",
};
export const EVENT_STATUSES = Object.keys(EVENT_STATUS_LABELS);

export const EVENT_TASK_STATUS_LABELS = {
  open: "Offen",
  in_progress: "In Arbeit",
  done: "Erledigt",
};
export const EVENT_TASK_STATUSES = Object.keys(EVENT_TASK_STATUS_LABELS);

export const MATERIAL_AREA_LABELS = {
  ton: "Ton",
  licht: "Licht",
  video: "Video",
  strom: "Strom",
  buehne: "Bühne",
  sonstiges: "Sonstiges",
};
export const MATERIAL_AREAS = Object.keys(MATERIAL_AREA_LABELS);

export const SCHEDULE_KIND_LABELS = {
  setup: "Aufbau",
  soundcheck: "Soundcheck",
  rehearsal: "Generalprobe",
  doors: "Einlass",
  start: "Beginn",
  break: "Pause",
  teardown: "Abbau",
  custom: "Programmpunkt",
};
export const SCHEDULE_KINDS = Object.keys(SCHEDULE_KIND_LABELS);

export const APPROVAL_LABELS = {
  pending: "Freigabe offen",
  approved: "Freigegeben",
  rejected: "Abgelehnt",
};
export const APPROVAL_STATUSES = Object.keys(APPROVAL_LABELS);

export const CONSUMABLE_CATEGORY_LABELS = {
  tape: "Klebeband",
  battery: "Batterie",
  adapter: "Adapter",
  cable: "Kabel",
  other: "Sonstiges",
};
export const CONSUMABLE_CATEGORIES = Object.keys(CONSUMABLE_CATEGORY_LABELS);

export const CONSUMABLE_INITIAL_REASON = "initial";
export const CONSUMABLE_CONSUME_REASON = "consume";
export const CONSUMABLE_RESTOCK_REASON = "restock";

export const CONSUMABLE_REASON_LABELS = {
  usage: "Verbrauch",
  consume: "Verbrauch",
  restock: "Nachbestellung",
  adjustment: "Korrektur",
  initial: "Anfangsbestand",
  "initial stock": "Anfangsbestand",
};
