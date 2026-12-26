import { DEFAULT_SETTINGS, PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "./defaults";
import { validateScheduleSettings } from "./schedule-settings";
import { LOGO_PATH_RE, normalizeHexColor } from "../shared/branding.js";
import { LOGIN_FEATURE_ICONS, LOGIN_LAYOUTS } from "../shared/login-page.js";
import { NOTIFICATION_CATEGORIES, defaultChannelRules, isPluginChannelKey } from "./notification-rules";

/** Group ownership and strict validation for settings edited via the settings CLI. */

export const UI_SETTING_GROUPS = ["school", "branding", "login", "security"] as const;
export const CLI_ONLY_SETTING_GROUPS = [
  "schedule",
  "lending",
  "monitoring",
  "prints",
  "inventory",
  "retention",
  "notifications",
  "tickets",
  "facilities",
] as const;

export const ALL_SETTING_GROUPS = [...UI_SETTING_GROUPS, ...CLI_ONLY_SETTING_GROUPS] as const;

export const SETTING_GROUP_LABELS: Record<string, string> = {
  school: "Schule",
  branding: "Erscheinungsbild",
  login: "Anmeldeseite",
  security: "Sicherheit",
  schedule: "Stundenplan",
  lending: "Ausleihe",
  monitoring: "Monitoring",
  prints: "3D-Druck",
  inventory: "Inventar & Etiketten",
  retention: "Aufbewahrung",
  notifications: "Benachrichtigungen",
  tickets: "Tickets",
  facilities: "Räume",
};

export function isUiSettingGroup(group: string): boolean {
  return (UI_SETTING_GROUPS as readonly string[]).includes(group);
}

export function isCliOnlySettingGroup(group: string): boolean {
  return (CLI_ONLY_SETTING_GROUPS as readonly string[]).includes(group);
}

function asObject(value: unknown, label: string): Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} muss ein JSON-Objekt sein.`);
  }
  return value as Record<string, any>;
}

function checkExactKeys(value: Record<string, any>, expected: string[], path: string): void {
  for (const key of expected) {
    if (!(key in value)) throw new Error(`Pflichtfeld „${path}.${key}“ fehlt.`);
  }
  for (const key of Object.keys(value)) {
    if (!expected.includes(key)) throw new Error(`Unbekanntes Feld „${key}“ in ${path}.`);
  }
}

function checkShape(value: unknown, template: unknown, path: string): void {
  if (typeof template === "boolean") {
    if (typeof value !== "boolean") throw new Error(`${path} muss true oder false sein.`);
    return;
  }
  if (typeof template === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${path} muss eine Zahl sein.`);
    return;
  }
  if (typeof template === "string") {
    if (typeof value !== "string") throw new Error(`${path} muss ein Text sein.`);
    return;
  }
  if (Array.isArray(template)) {
    if (!Array.isArray(value)) throw new Error(`${path} muss eine Liste sein.`);
    return;
  }
  if (template && typeof template === "object") {
    const item = asObject(value, path);
    const keys = Object.keys(template as Record<string, any>);
    checkExactKeys(item, keys, path);
    for (const key of keys) checkShape(item[key], (template as Record<string, any>)[key], `${path}.${key}`);
  }
}

function intVal(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${path} muss eine ganze Zahl von ${min} bis ${max} sein.`);
  }
  return value;
}

function numVal(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${path} muss eine Zahl von ${min} bis ${max} sein.`);
  }
  return value;
}

function strVal(value: unknown, path: string, max: number, allowEmpty = false): string {
  const text = String(value ?? "").trim();
  if (!text && !allowEmpty) throw new Error(`${path} darf nicht leer sein.`);
  if (text.length > max) throw new Error(`${path} darf höchstens ${max} Zeichen lang sein.`);
  return text;
}

function oneOfVal(value: unknown, path: string, allowed: string[]): string {
  const text = String(value ?? "").trim();
  if (!allowed.includes(text)) throw new Error(`${path} muss einer dieser Werte sein: ${allowed.join(", ")}.`);
  return text;
}

function httpUrlVal(value: unknown, path: string, allowEmpty = true): string {
  const text = String(value ?? "").trim();
  if (!text) {
    if (allowEmpty) return "";
    throw new Error(`${path} darf nicht leer sein.`);
  }
  if (text.length > 1000) throw new Error(`${path} darf höchstens 1000 Zeichen lang sein.`);
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error(`${path} muss eine gültige URL mit http:// oder https:// sein.`);
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error(`${path} muss mit http:// oder https:// beginnen.`);
  }
  return text;
}

function keyVal(value: unknown, path: string): string {
  const key = String(value ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(key)) {
    throw new Error(`${path} ist ungültig. Erlaubt sind 1–40 Zeichen aus Kleinbuchstaben, Ziffern, - und _.`);
  }
  return key;
}

function uniqueKeys<T extends { key: string }>(items: T[], path: string): T[] {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.key)) throw new Error(`Doppelter Schlüssel „${item.key}“ in ${path}.`);
    seen.add(item.key);
  }
  return items;
}

function logoVal(value: unknown, path: string): string {
  const text = strVal(value, path, 200, true);
  if (text && !LOGO_PATH_RE.test(text)) {
    throw new Error(`${path} muss ein hochgeladener Logo-Pfad aus uploads/branding/… sein oder leer.`);
  }
  return text;
}

function colorVal(value: unknown, path: string): string {
  const normalized = normalizeHexColor(String(value ?? "").trim(), "");
  if (!normalized) throw new Error(`${path} muss eine Hex-Farbe sein (z. B. #1f5c43).`);
  return normalized;
}

function validateSchool(root: Record<string, any>): any {
  const path = "school";
  return {
    name: strVal(root.name, `${path}.name`, 120),
    short_name: strVal(root.short_name, `${path}.short_name`, 24, true),
    address: strVal(root.address, `${path}.address`, 200, true),
    city: strVal(root.city, `${path}.city`, 120, true),
    website: strVal(root.website, `${path}.website`, 300, true),
    contact_email: strVal(root.contact_email, `${path}.contact_email`, 254, true),
    logo: logoVal(root.logo, `${path}.logo`),
    lending_desk: strVal(root.lending_desk, `${path}.lending_desk`, 200, true),
  };
}

function validateBranding(root: Record<string, any>): any {
  const path = "branding";
  return {
    accent: colorVal(root.accent, `${path}.accent`),
    accent_soft: colorVal(root.accent_soft, `${path}.accent_soft`),
    logo: logoVal(root.logo, `${path}.logo`),
    wall_title: strVal(root.wall_title, `${path}.wall_title`, 80, true),
  };
}

function validateLogin(root: Record<string, any>): any {
  const path = "login";
  if (!Array.isArray(root.features)) throw new Error(`${path}.features muss eine Liste sein.`);
  if (root.features.length > 6) throw new Error(`${path}.features darf höchstens 6 Bausteine enthalten.`);
  const features = root.features.map((entry: unknown, index: number) => {
    const itemPath = `${path}.features[${index}]`;
    const item = asObject(entry, itemPath);
    checkExactKeys(item, ["icon", "title", "text"], itemPath);
    return {
      icon: oneOfVal(item.icon, `${itemPath}.icon`, LOGIN_FEATURE_ICONS),
      title: strVal(item.title, `${itemPath}.title`, 60),
      text: strVal(item.text, `${itemPath}.text`, 120, true),
    };
  });
  return {
    badge: strVal(root.badge, `${path}.badge`, 6),
    portal_title: strVal(root.portal_title, `${path}.portal_title`, 50),
    welcome_title: strVal(root.welcome_title, `${path}.welcome_title`, 80),
    welcome_text: strVal(root.welcome_text, `${path}.welcome_text`, 240, true),
    login_note: strVal(root.login_note, `${path}.login_note`, 240, true),
    side_title: strVal(root.side_title, `${path}.side_title`, 140, true),
    side_text: strVal(root.side_text, `${path}.side_text`, 600, true),
    footer_left: strVal(root.footer_left, `${path}.footer_left`, 120, true),
    footer_note: strVal(root.footer_note, `${path}.footer_note`, 200, true),
    features,
    layout: oneOfVal(root.layout, `${path}.layout`, LOGIN_LAYOUTS.map(([value]) => value)),
    show_side: root.show_side,
  };
}

function validateSecurity(root: Record<string, any>): any {
  const path = "security";
  if (!Array.isArray(root.require_2fa_roles)) throw new Error(`${path}.require_2fa_roles muss eine Liste sein.`);
  const roles = ["admin", "staff", "teacher", "student"];
  const selected = new Set<string>();
  for (const entry of root.require_2fa_roles) {
    if (typeof entry !== "string" || !roles.includes(entry.trim())) {
      throw new Error(`${path}.require_2fa_roles enthält eine unbekannte Rolle: „${entry}“.`);
    }
    selected.add(entry.trim());
  }
  const graceDays = intVal(root.require_2fa_grace_days, `${path}.require_2fa_grace_days`, 0, 365);
  if (selected.size > 0 && graceDays < 1) {
    throw new Error(`${path}.require_2fa_grace_days muss mindestens 1 Tag betragen, sobald Rollen für verpflichtende 2FA gewählt sind, damit sich Konten anmelden und 2FA einrichten können.`);
  }
  return {
    session_idle_minutes: intVal(root.session_idle_minutes, `${path}.session_idle_minutes`, 1, 1440),
    admin_idle_exempt: root.admin_idle_exempt,
    staff_fingerprint_required: root.staff_fingerprint_required,
    max_failed_logins: intVal(root.max_failed_logins, `${path}.max_failed_logins`, 3, 20),
    lockout_minutes: intVal(root.lockout_minutes, `${path}.lockout_minutes`, 1, 240),
    password_min_length: intVal(root.password_min_length, `${path}.password_min_length`, PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH),
    allow_password_login: root.allow_password_login,
    webauthn_rp_name: strVal(root.webauthn_rp_name, `${path}.webauthn_rp_name`, 100),
    kiosk_idle_minutes: intVal(root.kiosk_idle_minutes, `${path}.kiosk_idle_minutes`, 1, 240),
    audit_retention_days: intVal(root.audit_retention_days, `${path}.audit_retention_days`, 1, 3650),
    session_max_hours: intVal(root.session_max_hours, `${path}.session_max_hours`, 1, 720),
    require_2fa_roles: roles.filter((role) => selected.has(role)),
    require_2fa_grace_days: graceDays,
  };
}

function validateLending(root: Record<string, any>): any {
  const path = "lending";
  return {
    require_approval: root.require_approval,
    max_items_per_request: intVal(root.max_items_per_request, `${path}.max_items_per_request`, 1, 365),
    max_advance_days: intVal(root.max_advance_days, `${path}.max_advance_days`, 0, 365),
    default_duration_minutes: intVal(root.default_duration_minutes, `${path}.default_duration_minutes`, 15, 43200),
    overdue_grace_minutes: intVal(root.overdue_grace_minutes, `${path}.overdue_grace_minutes`, 0, 365),
    auto_cancel_unpicked_minutes: intVal(root.auto_cancel_unpicked_minutes, `${path}.auto_cancel_unpicked_minutes`, 1, 10080),
    require_signature_issue: root.require_signature_issue,
    require_signature_return: root.require_signature_return,
    allow_teacher_cancel: root.allow_teacher_cancel,
    require_condition_on_return: root.require_condition_on_return,
    max_active_loans_per_teacher: intVal(root.max_active_loans_per_teacher, `${path}.max_active_loans_per_teacher`, 0, 365),
  };
}

function validateMonitoring(root: Record<string, any>): any {
  const path = "monitoring";
  const targets = (root.targets as unknown[]).map((entry, index) => {
    const itemPath = `${path}.targets[${index}]`;
    const item = asObject(entry, itemPath);
    checkExactKeys(item, ["key", "label", "type", "url"], itemPath);
    const key = keyVal(item.key, `${itemPath}.key`);
    const label = strVal(item.label, `${itemPath}.label`, 80);
    const type = oneOfVal(item.type, `${itemPath}.type`, ["http", "dns", "tcp"]);
    let url = strVal(item.url, `${itemPath}.url`, 500, true);
    if (type === "http") {
      if (!url) throw new Error(`${itemPath}.url darf bei Typ „http“ nicht leer sein.`);
      url = httpUrlVal(url, `${itemPath}.url`, false);
    } else if (type === "tcp") {
      if (!url || /\s/.test(url)) throw new Error(`${itemPath}.url muss bei Typ „tcp“ die Form host oder host:port haben.`);
    }
    return { key, label, type, url };
  });
  uniqueKeys(targets, `${path}.targets`);
  return {
    auto_probe: root.auto_probe,
    probe_interval_seconds: intVal(root.probe_interval_seconds, `${path}.probe_interval_seconds`, 60, 86400),
    probe_timeout_ms: intVal(root.probe_timeout_ms, `${path}.probe_timeout_ms`, 100, 60000),
    latency_warn_ms: intVal(root.latency_warn_ms, `${path}.latency_warn_ms`, 1, 60000),
    latency_crit_ms: intVal(root.latency_crit_ms, `${path}.latency_crit_ms`, 1, 60000),
    loss_warn_pct: numVal(root.loss_warn_pct, `${path}.loss_warn_pct`, 0, 100),
    loss_crit_pct: numVal(root.loss_crit_pct, `${path}.loss_crit_pct`, 0, 100),
    down_warn_mbps: numVal(root.down_warn_mbps, `${path}.down_warn_mbps`, 0, 100000),
    down_crit_mbps: numVal(root.down_crit_mbps, `${path}.down_crit_mbps`, 0, 100000),
    outage_after_failures: intVal(root.outage_after_failures, `${path}.outage_after_failures`, 1, 100),
    wifi_warn_dbm: intVal(root.wifi_warn_dbm, `${path}.wifi_warn_dbm`, -120, 0),
    wifi_crit_dbm: intVal(root.wifi_crit_dbm, `${path}.wifi_crit_dbm`, -120, 0),
    targets,
  };
}

function validatePrints(root: Record<string, any>): any {
  const path = "prints";
  if (!Array.isArray(root.allowed_extensions)) throw new Error(`${path}.allowed_extensions muss eine Liste sein.`);
  const seen = new Set<string>();
  const allowed_extensions = root.allowed_extensions.map((entry: unknown, index: number) => {
    const itemPath = `${path}.allowed_extensions[${index}]`;
    if (typeof entry !== "string") throw new Error(`${itemPath} muss ein Text sein.`);
    const ext = entry.trim().replace(/^\./, "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9+_-]{0,15}$/.test(ext)) {
      throw new Error(`${itemPath} ist keine gültige Dateiendung (erlaubt: Buchstaben, Ziffern, +, _, -).`);
    }
    if (seen.has(ext)) throw new Error(`Doppelte Dateiendung „${ext}“ in ${path}.allowed_extensions.`);
    seen.add(ext);
    return ext;
  });
  if (allowed_extensions.length > 50) throw new Error(`${path}.allowed_extensions darf höchstens 50 Einträge haben.`);
  return {
    allowed_extensions,
    max_file_mb: intVal(root.max_file_mb, `${path}.max_file_mb`, 1, 10000),
    require_approval: root.require_approval,
    default_layer_height: numVal(root.default_layer_height, `${path}.default_layer_height`, 0.01, 10),
    default_infill: numVal(root.default_infill, `${path}.default_infill`, 0, 100),
    max_copies: intVal(root.max_copies, `${path}.max_copies`, 1, 100),
    queue_alert_minutes: intVal(root.queue_alert_minutes, `${path}.queue_alert_minutes`, 1, 10080),
    default_grams: numVal(root.default_grams, `${path}.default_grams`, 0, 100000),
    pickup_location: strVal(root.pickup_location, `${path}.pickup_location`, 200, true),
  };
}

function validateInventory(root: Record<string, any>): any {
  const path = "inventory";
  return {
    label_template: oneOfVal(root.label_template, `${path}.label_template`, ["small", "medium", "large"]),
    duplicate_similarity: numVal(root.duplicate_similarity, `${path}.duplicate_similarity`, 0.5, 1),
  };
}

function validateRetention(root: Record<string, any>): any {
  const path = "retention";
  return {
    orphan_uploads_days: intVal(root.orphan_uploads_days, `${path}.orphan_uploads_days`, 1, 3650),
    import_files_days: intVal(root.import_files_days, `${path}.import_files_days`, 1, 3650),
    read_notifications_days: intVal(root.read_notifications_days, `${path}.read_notifications_days`, 1, 3650),
  };
}

function validateNotificationChannelRule(value: unknown, path: string): any {
  const rule = asObject(value, path);
  checkExactKeys(rule, ["enabled", "categories", "quiet_start", "quiet_end", "digest_minutes"], path);
  if (typeof rule.enabled !== "boolean") throw new Error(`${path}.enabled muss true oder false sein.`);
  if (!Array.isArray(rule.categories)) throw new Error(`${path}.categories muss eine Liste sein.`);
  const categories: string[] = [];
  for (const [index, entry] of rule.categories.entries()) {
    const category = oneOfVal(entry, `${path}.categories[${index}]`, [...NOTIFICATION_CATEGORIES]);
    if (categories.includes(category)) throw new Error(`Doppelte Kategorie „${category}“ in ${path}.categories.`);
    categories.push(category);
  }
  const quietStart = strVal(rule.quiet_start, `${path}.quiet_start`, 5, true);
  const quietEnd = strVal(rule.quiet_end, `${path}.quiet_end`, 5, true);
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (quietStart && !timePattern.test(quietStart)) throw new Error(`${path}.quiet_start muss im Format HH:MM sein oder leer bleiben.`);
  if (quietEnd && !timePattern.test(quietEnd)) throw new Error(`${path}.quiet_end muss im Format HH:MM sein oder leer bleiben.`);
  if (Boolean(quietStart) !== Boolean(quietEnd)) throw new Error(`${path}.quiet_start und quiet_end müssen gemeinsam gesetzt oder leer sein.`);
  if (quietStart && quietStart === quietEnd) throw new Error(`${path}.quiet_start und quiet_end dürfen nicht gleich sein.`);
  return {
    enabled: rule.enabled,
    categories,
    quiet_start: quietStart,
    quiet_end: quietEnd,
    digest_minutes: intVal(rule.digest_minutes, `${path}.digest_minutes`, 0, 1440),
  };
}

function validateChannelRules(value: unknown): Record<string, any> {
  const path = "notifications.channel_rules";
  const defaults = defaultChannelRules();
  if (value === undefined) return defaults;
  const source = asObject(value, path);
  const out: Record<string, any> = { ...defaults };
  for (const key of Object.keys(source)) {
    const keyPath = `${path}.${key}`;
    if (key !== "webhook" && key !== "email" && !isPluginChannelKey(key)) {
      throw new Error(`${keyPath} ist kein gültiger Kanal. Erlaubt sind webhook, email, plugin:* und plugin:<id>.`);
    }
    out[key] = validateNotificationChannelRule(source[key], keyPath);
  }
  return out;
}

function validateNotifications(root: Record<string, any>): any {
  const path = "notifications";
  return {
    low_stock: root.low_stock,
    overdue: root.overdue,
    due_soon_minutes: intVal(root.due_soon_minutes, `${path}.due_soon_minutes`, 0, 10080),
    reservation_prep_minutes: intVal(root.reservation_prep_minutes, `${path}.reservation_prep_minutes`, 0, 10080),
    repair_reminder_days: intVal(root.repair_reminder_days, `${path}.repair_reminder_days`, 0, 365),
    charge_reminders: root.charge_reminders,
    ticket_sla: root.ticket_sla,
    outage: root.outage,
    digest_hour: intVal(root.digest_hour, `${path}.digest_hour`, 0, 23),
    overdue_staff_after_hours: intVal(root.overdue_staff_after_hours, `${path}.overdue_staff_after_hours`, 1, 720),
    overdue_admin_after_hours: intVal(root.overdue_admin_after_hours, `${path}.overdue_admin_after_hours`, 1, 1440),
    external_enabled: root.external_enabled,
    webhook_url: httpUrlVal(root.webhook_url, `${path}.webhook_url`, true),
    webhook_min_level: oneOfVal(root.webhook_min_level, `${path}.webhook_min_level`, ["info", "success", "warn", "crit"]),
    channel_rules: validateChannelRules(root.channel_rules),
    email_enabled: root.email_enabled,
    email_to: strVal(root.email_to, `${path}.email_to`, 254, true),
    smtp_host: strVal(root.smtp_host, `${path}.smtp_host`, 254, true),
    smtp_port: intVal(root.smtp_port, `${path}.smtp_port`, 1, 65535),
    smtp_secure: root.smtp_secure,
    smtp_user: strVal(root.smtp_user, `${path}.smtp_user`, 254, true),
    smtp_from: strVal(root.smtp_from, `${path}.smtp_from`, 254, true),
  };
}

function minutesMap(source: Record<string, any>, template: Record<string, number>, path: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of Object.keys(template)) {
    out[key] = intVal(source[key], `${path}.${key}`, 1, 525600);
  }
  return out;
}

function validateTickets(root: Record<string, any>): any {
  const path = "tickets";
  return {
    first_response_minutes: minutesMap(root.first_response_minutes, DEFAULT_SETTINGS.tickets.first_response_minutes, `${path}.first_response_minutes`),
    resolve_minutes: minutesMap(root.resolve_minutes, DEFAULT_SETTINGS.tickets.resolve_minutes, `${path}.resolve_minutes`),
    escalation_after_minutes: intVal(root.escalation_after_minutes, `${path}.escalation_after_minutes`, 1, 525600),
    allow_requester_close: root.allow_requester_close,
  };
}

function planUrlVal(value: unknown, path: string): string {
  const text = strVal(value, path, 500);
  if (text.startsWith("//") || /\s/.test(text) || text.includes("..")) {
    throw new Error(`${path} ist kein gültiger Pfad.`);
  }
  if (text.startsWith("/") || /^[a-z0-9][a-z0-9._/-]*$/i.test(text)) return text;
  throw new Error(`${path} muss ein gültiger Pfad sein (z. B. /assets/plans/eg.webp oder plan/datei.webp).`);
}

function validateFacilities(root: Record<string, any>): any {
  const path = "facilities";
  if (!Array.isArray(root.plans)) throw new Error(`${path}.plans muss eine Liste sein.`);
  const allowed = ["key", "label", "url", "building", "name", "uploaded_at", "uploaded_by"];
  const plans = root.plans.map((entry: unknown, index: number) => {
    const itemPath = `${path}.plans[${index}]`;
    const item = asObject(entry, itemPath);
    for (const key of Object.keys(item)) {
      if (!allowed.includes(key)) throw new Error(`Unbekanntes Feld „${key}“ in ${itemPath}.`);
    }
    for (const key of ["key", "label", "url"]) {
      if (!(key in item)) throw new Error(`Pflichtfeld „${itemPath}.${key}“ fehlt.`);
    }
    const out: Record<string, any> = {
      key: keyVal(item.key, `${itemPath}.key`),
      label: strVal(item.label, `${itemPath}.label`, 80),
      url: planUrlVal(item.url, `${itemPath}.url`),
    };
    if ("building" in item) out.building = strVal(item.building, `${itemPath}.building`, 120, true);
    if ("name" in item) out.name = strVal(item.name, `${itemPath}.name`, 255, true);
    if ("uploaded_at" in item) out.uploaded_at = intVal(item.uploaded_at, `${itemPath}.uploaded_at`, 1, Number.MAX_SAFE_INTEGER);
    if ("uploaded_by" in item) out.uploaded_by = strVal(item.uploaded_by, `${itemPath}.uploaded_by`, 100, true);
    return out;
  });
  uniqueKeys(plans as { key: string }[], `${path}.plans`);
  return { plans };
}

/** Validate and normalize one settings group (UI or CLI-only). */
export function validateSettingGroup(group: string, input: unknown): any {
  if (group === "schedule") return validateScheduleSettings(input);
  if (!DEFAULT_SETTINGS[group] || (!isUiSettingGroup(group) && !isCliOnlySettingGroup(group))) {
    throw new Error(`Unbekannte Einstellungsgruppe „${group}“.`);
  }
  const defaults = DEFAULT_SETTINGS[group];
  const root = asObject(input, `Einstellungen der Gruppe „${group}“`);
  const keys = Object.keys(defaults);
  const optionalKeys = group === "notifications" ? ["channel_rules"] : [];
  for (const key of keys) {
    if (!(key in root) && !optionalKeys.includes(key)) throw new Error(`Pflichtfeld „${group}.${key}“ fehlt.`);
  }
  for (const key of Object.keys(root)) {
    if (!keys.includes(key)) throw new Error(`Unbekanntes Feld „${key}“ in ${group}.`);
  }
  for (const key of keys) {
    // channel_rules supports optional plugin channels and is validated below.
    if (!(key in root) || (group === "notifications" && key === "channel_rules")) continue;
    checkShape(root[key], defaults[key], `${group}.${key}`);
  }
  switch (group) {
    case "school": return validateSchool(root);
    case "branding": return validateBranding(root);
    case "login": return validateLogin(root);
    case "security": return validateSecurity(root);
    case "lending": return validateLending(root);
    case "monitoring": return validateMonitoring(root);
    case "prints": return validatePrints(root);
    case "inventory": return validateInventory(root);
    case "retention": return validateRetention(root);
    case "notifications": return validateNotifications(root);
    case "tickets": return validateTickets(root);
    case "facilities": return validateFacilities(root);
    default: throw new Error(`Für die Einstellungsgruppe „${group}“ gibt es keine Validierung.`);
  }
}

/** Validate and normalize one CLI-only settings group. */
export function validateCliSettingsGroup(group: string, input: unknown): any {
  if (!isCliOnlySettingGroup(group)) {
    throw new Error(`Unbekannte CLI-Einstellungsgruppe „${group}“.`);
  }
  return validateSettingGroup(group, input);
}

/** Dotted list of changed leaf fields (arrays are compared as a whole). */
export function changedSettingPaths(previous: any, next: any, prefix = ""): string[] {
  if (
    previous && next &&
    typeof previous === "object" && typeof next === "object" &&
    !Array.isArray(previous) && !Array.isArray(next)
  ) {
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
    const changed: string[] = [];
    for (const key of keys) {
      const path = prefix ? `${prefix}.${key}` : key;
      const before = previous[key];
      const after = next[key];
      if (
        before && after &&
        typeof before === "object" && typeof after === "object" &&
        !Array.isArray(before) && !Array.isArray(after)
      ) {
        changed.push(...changedSettingPaths(before, after, path));
      } else if (JSON.stringify(before) !== JSON.stringify(after)) {
        changed.push(path);
      }
    }
    return changed;
  }
  return JSON.stringify(previous) === JSON.stringify(next) ? [] : [prefix || "Wert"];
}
