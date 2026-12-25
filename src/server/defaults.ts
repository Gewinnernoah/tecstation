/**
 * Central defaults for permissions, settings, ticket categories and help content.
 * Every value here can be overridden at runtime through the admin UI (settings table).
 */

import { DEFAULT_BRANDING } from "../shared/branding.js";

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 64;

export type PermissionKey =
  | "inventory.view"
  | "inventory.manage"
  | "inventory.audit"
  | "lending.request"
  | "lending.process"
  | "lending.approve"
  | "lending.return"
  | "lending.override_break"
  | "lending.view_all"
  | "tickets.view"
  | "tickets.view_all"
  | "tickets.manage"
  | "tickets.configure"
  | "prints.request"
  | "prints.manage"
  | "prints.configure"
  | "monitoring.view"
  | "monitoring.manage"
  | "members.view"
  | "events.view"
  | "events.manage"
  | "tasks.view"
  | "tasks.manage"
  | "kb.manage"
  | "users.manage"
  | "settings.manage"
  | "passwords.view"
  | "passwords.manage"
  | "passwords.view_all"
  | "passwords.manage_all"
  | "passwords.category.external"
  | "passwords.category.subprogram"
  | "passwords.category.service"
  | "passwords.category.network"
  | "passwords.category.other"
  | "passwords.category_manage.external"
  | "passwords.category_manage.subprogram"
  | "passwords.category_manage.service"
  | "passwords.category_manage.network"
  | "passwords.category_manage.other"
  | "audit.view"
  | "kiosk.use"
  | "insights.view"
  | "export.data";

export const PERMISSIONS: PermissionKey[] = [
  "inventory.view",
  "inventory.manage",
  "inventory.audit",
  "lending.request",
  "lending.process",
  "lending.approve",
  "lending.return",
  "lending.override_break",
  "lending.view_all",
  "tickets.view",
  "tickets.view_all",
  "tickets.manage",
  "tickets.configure",
  "prints.request",
  "prints.manage",
  "prints.configure",
  "monitoring.view",
  "monitoring.manage",
  "members.view",
  "events.view",
  "events.manage",
  "tasks.view",
  "tasks.manage",
  "kb.manage",
  "users.manage",
  "settings.manage",
  "passwords.view",
  "passwords.manage",
  "passwords.view_all",
  "passwords.manage_all",
  "passwords.category.external",
  "passwords.category.subprogram",
  "passwords.category.service",
  "passwords.category.network",
  "passwords.category.other",
  "passwords.category_manage.external",
  "passwords.category_manage.subprogram",
  "passwords.category_manage.service",
  "passwords.category_manage.network",
  "passwords.category_manage.other",
  "audit.view",
  "kiosk.use",
  "insights.view",
  "export.data",
];

export const PERMISSION_GROUPS: { label: string; permissions: PermissionKey[] }[] = [
  {
    label: "Inventar",
    permissions: ["inventory.view", "inventory.manage", "inventory.audit"],
  },
  {
    label: "Ausleihe",
    permissions: [
      "lending.request",
      "lending.process",
      "lending.approve",
      "lending.return",
      "lending.override_break",
      "lending.view_all",
    ],
  },
  {
    label: "Support",
    permissions: ["tickets.view", "tickets.view_all", "tickets.manage", "tickets.configure"],
  },
  {
    label: "3D-Druck",
    permissions: ["prints.request", "prints.manage", "prints.configure"],
  },
  {
    label: "Gebäude & Netzwerk",
    permissions: ["monitoring.view", "monitoring.manage"],
  },
  {
    label: "Mitgliederbereich",
    permissions: ["members.view"],
  },
  {
    label: "Aufgaben, Veranstaltungen & Hinweise",
    permissions: ["insights.view", "events.view", "events.manage", "tasks.view", "tasks.manage", "kb.manage"],
  },
  {
    label: "Sicherheit",
    permissions: ["passwords.view", "passwords.manage", "passwords.view_all", "passwords.manage_all"],
  },
  {
    label: "Passwortmanager – Kategorien",
    permissions: [
      "passwords.category.external",
      "passwords.category.subprogram",
      "passwords.category.service",
      "passwords.category.network",
      "passwords.category.other",
      "passwords.category_manage.external",
      "passwords.category_manage.subprogram",
      "passwords.category_manage.service",
      "passwords.category_manage.network",
      "passwords.category_manage.other",
    ],
  },
  {
    label: "Administration",
    permissions: [
      "users.manage",
      "settings.manage",
      "audit.view",
      "kiosk.use",
      "export.data",
    ],
  },
];

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  "inventory.view": "Inventar & Verfügbarkeit ansehen",
  "inventory.manage": "Geräte anlegen, bearbeiten & ausmustern",
  "inventory.audit": "Inventuren durchführen",
  "lending.request": "Geräte reservieren",
  "lending.process": "Ausleihe an der Theke abwickeln",
  "lending.approve": "Ausleihanfragen genehmigen",
  "lending.return": "Rückgaben annehmen",
  "lending.override_break": "Außerhalb der Pausen ausgeben",
  "lending.view_all": "Alle Ausleihen sehen (nicht nur eigene)",
  "tickets.view": "Eigene Support-Tickets melden & ansehen",
  "tickets.view_all": "Alle Support-Tickets sehen",
  "tickets.manage": "Tickets bearbeiten & schließen",
  "tickets.configure": "Ticketkategorien & SLAs konfigurieren",
  "prints.request": "3D-Druckaufträge einreichen",
  "prints.manage": "Druckaufträge genehmigen & ausführen",
  "prints.configure": "Drucker & Filamentbestand verwalten",
  "monitoring.view": "Netzwerküberwachung & Wandanzeige ansehen",
  "monitoring.manage": "Räume, Pläne & Überwachung bearbeiten",
  "members.view": "E-Mail und „Räume & Plan“ sehen",
  "events.view": "Veranstaltungspläne ansehen",
  "events.manage": "Veranstaltungen, Aufgaben & Material planen",
  "tasks.view": "Projekte und Aufgaben ansehen",
  "tasks.manage": "Projekte, Boards und alle Aufgaben verwalten",
  "kb.manage": "Hilfeartikel verfassen",
  "users.manage": "Benutzer, Rollen & Berechtigungen verwalten",
  "settings.manage": "Systemeinstellungen ändern",
  "passwords.view": "Passwortmanager öffnen – eigene & zugewiesene Kategorien ansehen",
  "passwords.manage": "Eigene Passwort-Einträge anlegen & bearbeiten",
  "passwords.view_all": "Alle Passwort-Einträge sehen",
  "passwords.manage_all": "Alle Passwort-Einträge bearbeiten & löschen",
  "passwords.category.external": "Kategorie „Externe Programme“ ansehen",
  "passwords.category.subprogram": "Kategorie „Unterprogramme“ ansehen",
  "passwords.category.service": "Kategorie „Dienste / APIs“ ansehen",
  "passwords.category.network": "Kategorie „Netzwerk / Geräte“ ansehen",
  "passwords.category.other": "Kategorie „Sonstiges“ ansehen",
  "passwords.category_manage.external": "Kategorie „Externe Programme“ bearbeiten",
  "passwords.category_manage.subprogram": "Kategorie „Unterprogramme“ bearbeiten",
  "passwords.category_manage.service": "Kategorie „Dienste / APIs“ bearbeiten",
  "passwords.category_manage.network": "Kategorie „Netzwerk / Geräte“ bearbeiten",
  "passwords.category_manage.other": "Kategorie „Sonstiges“ bearbeiten",
  "audit.view": "Audit-Protokolle lesen",
  "kiosk.use": "Ausleihkiosk verwenden",
  "insights.view": "Automatische Hinweise ansehen",
  "export.data": "Daten exportieren (CSV)",
};

export const ROLE_LABELS: Record<string, string> = {
  admin: "Administrator",
  staff: "Ausleihteam / AG",
  teacher: "Lehrkraft",
  student: "Schüler/in",
};

export const ROLE_PERMISSIONS: Record<string, PermissionKey[]> = {
  admin: [...PERMISSIONS],
  staff: [
    "inventory.view",
    "inventory.manage",
    "inventory.audit",
    "lending.request",
    "lending.process",
    "lending.approve",
    "lending.return",
    "lending.override_break",
    "lending.view_all",
    "tickets.view",
    "tickets.view_all",
    "tickets.manage",
    "prints.request",
    "prints.manage",
    "prints.configure",
    "monitoring.view",
    "monitoring.manage",
    "members.view",
    "events.view",
    "events.manage",
    "tasks.view",
    "tasks.manage",
    "kb.manage",
    "passwords.view",
    "passwords.manage",
    "kiosk.use",
    "insights.view",
    "export.data",
  ],
  teacher: ["inventory.view", "lending.request", "prints.request", "events.view"],
  student: ["inventory.view", "lending.request", "prints.request", "events.view", "tickets.view", "tasks.view"],
};

export const TICKET_CATEGORY_DEFAULTS = [
  {
    key: "technical_problem",
    name: "Technisches Problem",
    icon: "wrench",
    description: "Ein Gerät, Beamer oder Anschluss ist defekt.",
    requires_room: 1,
    auto_network_test: 0,
    default_priority: "normal",
    sort: 10,
  },
  {
    key: "technical_question",
    name: "Technische Frage",
    icon: "help",
    description: "Wie verwende ich Geräte oder Software?",
    requires_room: 0,
    auto_network_test: 0,
    default_priority: "low",
    sort: 20,
  },
  {
    key: "wifi",
    name: "WLAN-/Netzwerkproblem",
    icon: "wifi",
    description: "Langsames oder fehlendes Netzwerk in einem Raum.",
    requires_room: 1,
    auto_network_test: 1,
    default_priority: "high",
    sort: 30,
  },
  {
    key: "room",
    name: "Raum-/Gebäudeproblem",
    icon: "building",
    description: "Defekte Möbel, Strom, Beleuchtung oder Akustik.",
    requires_room: 1,
    auto_network_test: 0,
    default_priority: "normal",
    sort: 40,
  },
  {
    key: "event",
    name: "Aula-/Veranstaltungsanfrage",
    icon: "stage",
    description: "Technische Unterstützung für eine Veranstaltung oder Probe.",
    requires_room: 0,
    auto_network_test: 0,
    default_priority: "high",
    sort: 50,
  },
];

import { DEFAULT_LOGIN_SETTINGS } from "../shared/login-page.js";

export const DEFAULT_SETTINGS: Record<string, any> = {
  school: {
    name: "Ihre Schule",
    short_name: "Schule",
    address: "",
    city: "",
    website: "",
    contact_email: "",
    logo: "",
    lending_desk: "TEC-Raum, Gebäude A",
  },
  branding: {
    accent: DEFAULT_BRANDING.accent,
    accent_soft: DEFAULT_BRANDING.accent_soft,
    logo: "",
    wall_title: DEFAULT_BRANDING.wall_title,
  },
  login: structuredClone(DEFAULT_LOGIN_SETTINGS),
  security: {
    session_idle_minutes: 20,
    admin_idle_exempt: false,
    staff_fingerprint_required: false,
    max_failed_logins: 6,
    lockout_minutes: 10,
    password_min_length: PASSWORD_MIN_LENGTH,
    allow_password_login: true,
    webauthn_rp_name: "TEC Station",
    kiosk_idle_minutes: 5,
    audit_retention_days: 730,
    session_max_hours: 12,
    require_2fa_roles: [] as string[],
    require_2fa_grace_days: 14,
  },
  schedule: {
    timezone: "Europe/Berlin",
    school_days: [1, 2, 3, 4, 5],
    day_start: "07:45",
    day_end: "16:30",
    periods: [
      { key: "p1", label: "1. Stunde", start: "07:45", end: "08:30" },
      { key: "p2", label: "2. Stunde", start: "08:30", end: "09:15" },
      { key: "b1", label: "Pause 1", start: "09:15", end: "09:35", break: true },
      { key: "p3", label: "3. Stunde", start: "09:35", end: "10:20" },
      { key: "p4", label: "4. Stunde", start: "10:20", end: "11:05" },
      { key: "b2", label: "Pause 2", start: "11:05", end: "11:20", break: true },
      { key: "p5", label: "5. Stunde", start: "11:20", end: "12:05" },
      { key: "p6", label: "6. Stunde", start: "12:05", end: "12:50" },
      { key: "lunch", label: "Mittagspause", start: "12:50", end: "13:35", break: true },
      { key: "p7", label: "7. Stunde", start: "13:35", end: "14:20" },
      { key: "p8", label: "8. Stunde", start: "14:20", end: "15:05" },
    ],
    pickup_in_breaks_only: true,
    break_grace_minutes: 5,
    lesson_presets: [
      { key: "single", label: "Einzelstunde", minutes: 45 },
      { key: "double", label: "Doppelstunde", minutes: 90 },
      { key: "half_day", label: "Halber Tag", minutes: 240 },
      { key: "day", label: "Schultag", minutes: 540 },
    ],
  },
  lending: {
    require_approval: true,
    max_items_per_request: 50,
    max_advance_days: 30,
    default_duration_minutes: 90,
    overdue_grace_minutes: 10,
    auto_cancel_unpicked_minutes: 90,
    require_signature_issue: true,
    require_signature_return: true,
    allow_teacher_cancel: true,
    require_condition_on_return: true,
    max_active_loans_per_teacher: 15,
  },
  facilities: {
    plans: [
      { key: "eg", label: "Erdgeschoss", url: "/assets/plans/erdgeschoss.webp" },
      { key: "1og", label: "1. Obergeschoss", url: "/assets/plans/1-obergeschoss.webp" },
      { key: "2og", label: "2. Obergeschoss", url: "/assets/plans/2-obergeschoss.webp" },
      { key: "3og", label: "3. Obergeschoss", url: "/assets/plans/3-obergeschoss.webp" },
    ],
  },
  monitoring: {
    auto_probe: true,
    probe_interval_seconds: 300,
    probe_timeout_ms: 4000,
    latency_warn_ms: 60,
    latency_crit_ms: 140,
    loss_warn_pct: 2,
    loss_crit_pct: 6,
    down_warn_mbps: 25,
    down_crit_mbps: 8,
    outage_after_failures: 3,
    wifi_warn_dbm: -67,
    wifi_crit_dbm: -75,
    targets: [
      { key: "internet", label: "Internet", type: "http", url: "https://www.cloudflare.com/cdn-cgi/trace" },
      { key: "dns", label: "DNS-Auflöser", type: "dns", url: "" },
    ],
  },
  prints: {
    allowed_extensions: ["stl", "obj", "3mf", "gcode"],
    max_file_mb: 200,
    require_approval: true,
    default_layer_height: 0.2,
    default_infill: 20,
    max_copies: 10,
    queue_alert_minutes: 30,
    default_grams: 40,
    pickup_location: "TEC-Raum, Regal A",
  },
  inventory: {
    label_template: "medium",
    duplicate_similarity: 0.82,
  },
  retention: {
    orphan_uploads_days: 180,
    import_files_days: 365,
    read_notifications_days: 60,
  },
  notifications: {
    low_stock: true,
    overdue: true,
    due_soon_minutes: 30,
    reservation_prep_minutes: 60,
    repair_reminder_days: 7,
    charge_reminders: true,
    ticket_sla: true,
    outage: true,
    digest_hour: 7,
    overdue_staff_after_hours: 24,
    overdue_admin_after_hours: 72,
    external_enabled: false,
    webhook_url: "",
    webhook_min_level: "warn",
    channel_rules: {
      webhook: {
        enabled: true,
        categories: ["loans", "inventory", "tickets", "prints", "events", "tasks", "system"],
        quiet_start: "",
        quiet_end: "",
        digest_minutes: 0,
      },
      email: {
        enabled: true,
        categories: ["loans", "inventory", "tickets", "prints", "events", "tasks", "system"],
        quiet_start: "",
        quiet_end: "",
        digest_minutes: 0,
      },
    },
    email_enabled: false,
    email_to: "",
    smtp_host: "",
    smtp_port: 587,
    smtp_secure: false,
    smtp_user: "",
    smtp_from: "",
  },
  tickets: {
    first_response_minutes: { urgent: 15, high: 60, normal: 240, low: 1440 },
    resolve_minutes: { urgent: 120, high: 480, normal: 2880, low: 7200 },
    escalation_after_minutes: 240,
    allow_requester_close: true,
  },
};

export const TICKET_TEMPLATE_DEFAULTS = [
  {
    id: "tpl-request-wifi",
    name: "Kein WLAN",
    kind: "request",
    category_key: "wifi",
    title: "Kein WLAN in Raum ",
    description: "In Raum … besteht seit … kein WLAN. Betroffene Geräte: … Bereits geprüft: Neustart des Geräts, WLAN an/aus.",
    reply_body: null,
    sort: 10,
  },
  {
    id: "tpl-request-projector",
    name: "Beamer defekt",
    kind: "request",
    category_key: "technical_problem",
    title: "Beamer in Raum … ohne Bild",
    description: "Der Beamer in Raum … zeigt kein Bild. Signalquelle geprüft, Kabel getestet: …",
    reply_body: null,
    sort: 20,
  },
  {
    id: "tpl-request-room",
    name: "Raumproblem",
    kind: "request",
    category_key: "room",
    title: "Problem in Raum ",
    description: "In Raum … ist Folgendes defekt: … Seit wann: …",
    reply_body: null,
    sort: 30,
  },
  {
    id: "tpl-reply-restart",
    name: "Neustart und Kabelprüfung",
    kind: "reply",
    category_key: null,
    title: null,
    description: null,
    reply_body: "Bitte prüfen Sie zuerst Folgendes: Gerät neu starten, Kabel beidseitig fest einstecken, richtige Signalquelle wählen. Melden Sie sich gern wieder, wenn das Problem bleibt.",
    sort: 40,
  },
  {
    id: "tpl-reply-onsite",
    name: "Vor Ort prüfen",
    kind: "reply",
    category_key: null,
    title: null,
    description: null,
    reply_body: "Wir schauen uns das vor Ort an. Bitte lassen Sie den Raum in der nächsten Pause zugänglich.",
    sort: 50,
  },
  {
    id: "tpl-reply-resolved",
    name: "Gelöst – Rückmeldung",
    kind: "reply",
    category_key: null,
    title: null,
    description: null,
    reply_body: "Das Problem wurde behoben. Bitte geben Sie kurz Bescheid, falls es erneut auftritt.",
    sort: 60,
  },
];

export const PERMISSION_PRESETS = [
  {
    id: "preset-substitute",
    name: "Vertretung",
    description: "Ausleihe bearbeiten und Inventar ansehen, ohne Administration.",
    permissions: ["inventory.view", "lending.request", "lending.process", "lending.approve", "lending.return", "lending.override_break", "lending.view_all", "tickets.view_all", "tickets.manage"],
  },
  {
    id: "preset-caretaker",
    name: "Hausmeister",
    description: "Räume, Reparaturen und Tickets verwalten.",
    permissions: ["inventory.view", "inventory.manage", "tickets.view_all", "tickets.manage", "monitoring.view", "monitoring.manage", "members.view", "events.view"],
  },
  {
    id: "preset-media-scouts",
    name: "Medien-Scouts",
    description: "Veranstaltungen und Aufgaben planen, Ausleihe ansehen.",
    permissions: ["inventory.view", "lending.request", "tickets.view_all", "events.view", "events.manage", "tasks.view", "tasks.manage", "prints.request"],
  },
];

export const KB_SEED = [
  {
    title: "Geräte ausleihen: Regeln, Abholung und Rückgabe",
    slug: "borrowing-equipment",
    category: "Ausleihe",
    tags: "Ausleihe, Regeln, Abholung, Rückgabe",
    body: `# Geräte ausleihen

Geräte werden ausschließlich in den Pausen vom Ausleihteam (AG-Mitglieder) ausgegeben. Online reservierte Geräte werden vorab vorbereitet, sodass die Abholung weniger als eine Minute dauert.

## So reservieren Sie

1. Öffnen Sie **Reservieren** in der Seitenleiste oder den Verfügbarkeitskalender.
2. Wählen Sie Raum und Zeitraum (Einzelstunde, Doppelstunde oder eigener Zeitraum).
3. Das System schlägt passendes Zubehör für den Raum vor – zum Beispiel einen VGA-Adapter, wenn der Beamer nur VGA unterstützt.
4. Senden Sie die Anfrage ab. Sie erhalten eine Benachrichtigung, sobald sie genehmigt wurde.

## Abholung

- Kommen Sie in der Pause an die Ausleihtheke.
- Unterschreiben Sie auf dem Tablet. Die Unterschrift wird mit der Ausleihe gespeichert und auf Ihrem Beleg gedruckt.
- Nehmen Sie das komplette Set mit: Jedes Gerät steht mit Inventarnummer auf dem Beleg.

## Rückgabe

Rückgaben werden nur vom Team bearbeitet – Lehrkräfte können Geräte nicht selbst zurückbuchen. Übergeben Sie das Gerät einem Teammitglied, das den Zustand dokumentiert und die Rückgabe im System abschließt.

> Nach der Rückgabezeit zurückgegebene Geräte werden als überfällig markiert und erscheinen auf dem TEC-Dashboard.
`,
  },
  {
    title: "Laptop mit dem Beamer verbinden (HDMI, VGA, USB-C)",
    slug: "projector-connections",
    category: "Räume",
    tags: "HDMI, VGA, USB-C, Beamer, Adapter",
    item_category: "Adapter",
    body: `# Beamer-Verbindungen

Die meisten Klassenräume nutzen HDMI, einige ältere Räume haben jedoch noch reine VGA-Beamer. Das Inventarsystem kennt den benötigten Adapter je Raum und schlägt ihn automatisch vor, wenn Sie ein Gerät für diesen Raum reservieren.

## Schnelle Fehlersuche

1. Prüfen Sie die Signalquelle am Beamer (HDMI 1 / HDMI 2 / VGA).
2. Drücken Sie unter Windows **Win + P** und wählen Sie *Duplizieren* oder *Erweitern*.
3. Öffnen Sie unter macOS **Systemeinstellungen → Displays → Anordnen** und spiegeln Sie bei Bedarf.
4. Kein Bild, aber der Laptop erkennt einen Bildschirm? Testen Sie ein anderes Kabel – Kabel sind häufiger defekt als Beamer.

## Vorrätige Adapter

| Adapter | Typischer Einsatz |
| --- | --- |
| USB-C → HDMI | Moderne Laptops, 4K-Beamer |
| Mini-DP → HDMI | Ältere MacBooks, Surface-Geräte |
| HDMI → VGA | Räume mit reinem VGA-Beamer |
| VGA-Verlängerung | Lange Kabelwege in der Aula |

Buchen Sie Adapter zusammen mit Beamer oder Lautsprecher-Set; sie gehören zum Präsentationspaket.
`,
  },
  {
    title: "WLAN-Probleme beheben und Netzwerkstörungen melden",
    slug: "wifi-troubleshooting",
    category: "Netzwerk",
    tags: "WLAN, Netzwerk, eduroam, Speedtest",
    body: `# WLAN-Probleme beheben

Bevor Sie ein Ticket anlegen, prüfen Sie diese Punkte – sie lösen die meisten Probleme:

1. Schalten Sie WLAN aus und wieder ein und verbinden Sie sich erneut mit dem Schulnetz.
2. Entfernen Sie das Netzwerk und verbinden Sie sich neu (das erneuert das Zertifikat für eduroam).
3. Gehen Sie näher an den Access Point; unter −70 dBm ist das Signal für Video unzuverlässig.
4. Testen Sie ein zweites Gerät, um zu sehen, ob das Problem gerätespezifisch ist.

## Störung melden

Öffnen Sie ein Ticket der Kategorie **WLAN / Netzwerk** und wählen Sie den Raum. Das Formular misst Latenz, Jitter, Paketverlust und Download aus Ihrem Browser und hängt das Ergebnis an. So sehen wir sofort, ob die Ursache lokal, am Access Point oder upstream liegt.

Das Monitoring-Dashboard gleicht Ihre Messung mit den Dauerproben des Gebäudes ab und markiert betroffene Räume im Gebäudeplan.
`,
  },
  {
    title: "3D-Druck: Dateianforderungen und Ablauf der Anfrage",
    slug: "3d-print-process",
    category: "3D-Druck",
    tags: "3D-Druck, STL, 3MF, GCODE, Filament",
    body: `# 3D-Druck am TEC

## Unterstützte Dateien

- **STL** (binär oder ASCII) – reines Mesh, wir slicen es für Sie
- **OBJ** – Mesh mit optionalen Gruppen
- **3MF** – bevorzugt, enthält Einheiten und mehrere Objekte
- **GCODE** – nur wenn für einen unserer Drucker geslict; Druckermodell in den Notizen angeben

Maximale Größe: 200 MB. Der Upload wird geprüft und die Dreieckszahl automatisch kontrolliert, sodass ein defekter Export aussortiert wird, bevor er in die Warteschlange gelangt.

## Auftrag einreichen

1. Öffnen Sie **3D-Druck → Neue Anfrage**.
2. Ziehen Sie die Datei hinein. Der Browser zeigt eine Vorschau, damit Sie das richtige Teil und die richtige Ausrichtung prüfen können.
3. Wählen Sie Material und Farbe aus der von der Administration gepflegten Liste sowie Schichthöhe und Füllung.
4. Beschreiben Sie den Zweck – das hilft uns, Unterrichtsmaterial zu priorisieren.

Das Team prüft die Anfrage, schätzt den Filamentverbrauch und startet den Druck. Fortschritt, aktuelle Schicht und voraussichtliches Ende aktualisieren sich live auf Ihrer Druckseite. Wenn ein Druck fehlschlägt, nutzen Sie **Fehldruck melden**; der Grund wird gespeichert und der Auftrag kommt für einen neuen Versuch zurück in die Warteschlange.

## Konstruktionsregeln

- Mindestwandstärke 1,2 mm, kleinste Struktur 0,8 mm.
- 0,3 mm Spiel für Teile einplanen, die ineinanderpassen sollen.
- Modelle müssen auf die Druckplatte passen: 250 × 210 × 210 mm.
`,
  },
  {
    title: "Slicer-Schnellstart (PrusaSlicer / Bambu Studio)",
    slug: "slicer-quick-start",
    category: "3D-Druck",
    tags: "Slicer, PrusaSlicer, Bambu Studio, Anleitung",
    body: `# Slicer-Schnellstart

1. **Importieren** Sie STL/3MF und prüfen Sie, ob das Modell flach auf der Platte liegt. Nutzen Sie *Auf Fläche legen*.
2. **Skalieren** Sie in Millimetern. Ein 20-mm-Würfel muss 20 mm messen, nicht 20 cm.
3. **Schichthöhe** 0,2 mm ist der Standardkompromiss. 0,12 mm für feine Details, 0,28 mm für schnelle Entwürfe.
4. **Umfänge** 3, **obere/untere Schichten** 4 – stabil genug für Unterrichtsmaterial.
5. **Füllung** 15–20 % reichen für die meisten Teile. 40 %+ nur für tragende Bauteile.
6. **Stützen** nur wo nötig; sie kosten Zeit und hinterlassen Spuren.
7. **G-code exportieren** für den verwendeten Drucker und STL oder 3MF im TEC hochladen – wir slicen mit dem Schulprofil, damit die Qualität gleichbleibt.

> Tipp: Projektdatei (.3mf) aufbewahren – sie speichert Farbe und Material und macht einen Nachdruck einfach.
`,
  },
  {
    title: "Aula: Checkliste für Ton, Licht und Bühne",
    slug: "auditorium-checklist",
    category: "Veranstaltungen",
    tags: "Aula, Ton, Licht, Bühne, Veranstaltung",
    body: `# Checkliste Aula

## Vor der Veranstaltung

- Raumbuchung bestätigen und die Veranstaltung mit Beginn, Ende und Probenzeit im Plan anlegen.
- Präsentationspaket, Funkmikrofone und Stagebox in der Materialliste der Veranstaltung reservieren.
- Bühne begehen: Kabelwege abkleben, keine Stolperfallen, Ersatzbatterien in der TEC-Kiste.
- Beamer mit dem tatsächlichen Laptop und der tatsächlichen Präsentationsdatei testen.

## 30 Minuten vorher

1. Tonpult einschalten, Master-Regler auf null.
2. Jeden Mikrofonkanal prüfen und beschriften.
3. Bühnenlicht auf das Proben-Preset stellen und eine Szene speichern.
4. Videoquelle und den richtigen HDMI-Eingang bestätigen.
5. Handmikrofone laden – das System erinnert am Vortag.

## Während der Veranstaltung

Lassen Sie die Monitoring-Wand im TEC-Raum offen: Sie zeigt die aktuelle Stunde, laufende Ausleihen und offene dringende Tickets. Der Bühnenplan auf der Veranstaltungsseite listet Gerätepositionen und Zuständigkeiten.
`,
  },
  {
    title: "Akkugeräte laden und pflegen",
    slug: "charging-devices",
    category: "Geräte",
    tags: "Akku, Laden, Wartung, Laptopwagen",
    body: `# Laderoutine

Akkugeräte (Tablets, Mikrofone, Lautsprecher, Presenter) müssen nach jeder Rückgabe geladen werden. Das Ausleihsystem weiß, welche Geräte geladen werden müssen, und erstellt bei der Rückgabe automatisch eine Erinnerung.

## Täglicher Ablauf

1. Öffnen Sie am Tagesende **Inventar → Zu laden**.
2. Schließen Sie jedes aufgeführte Gerät an seinen beschrifteten Ladeplatz an.
3. Markieren Sie es mit einem Klick als geladen – damit wird der Zeitpunkt der letzten Ladung aktualisiert.

## Akkuzustand

Hält ein Gerät weniger als zwei Stunden durch, legen Sie eine Reparaturmeldung mit Schweregrad **hoch** an und notieren Sie die Laufzeit. Wiederkehrende Akkuprobleme erscheinen automatisch in den Auswertungen, damit Ersatz mit dem Budget geplant werden kann.
`,
  },
];

/**
 * Built-in event blueprints. Offsets are minutes relative to the event start.
 * They are copied into a new event so every recurring format starts complete.
 */
export const DEFAULT_EVENT_TEMPLATES = [
  {
    id: "tpl-concert",
    name: "Konzert",
    event_type: "concert",
    description: "Bühnenkonzert mit Ton, Licht, Funkstrecken und Aufbauplan.",
    budget_cents: 150000,
    tasks: [
      { title: "Bühne aufbauen", category: "Aufbau", priority: "high", due_offset_days: -2 },
      { title: "Mischpult konfigurieren", category: "Ton", priority: "high", due_offset_days: -1 },
      { title: "Mikrofone und Funkstrecken testen", category: "Ton", priority: "high", due_offset_days: 0 },
      { title: "Kabelwege verlegen und sichern", category: "Aufbau", priority: "normal", due_offset_days: -1 },
      { title: "Licht programmieren", category: "Licht", priority: "normal", due_offset_days: -1 },
      { title: "Notausgänge und Fluchtwege kontrollieren", category: "Sicherheit", priority: "urgent", due_offset_days: 0 },
      { title: "Stromversorgung prüfen", category: "Strom", priority: "urgent", due_offset_days: 0 },
    ],
    materials: [
      { area: "ton", name: "Digitalmischpult", qty: 1, unit: "Stk." },
      { area: "ton", name: "Lautsprecher", qty: 2, unit: "Stk." },
      { area: "ton", name: "Mikrofone", qty: 8, unit: "Stk." },
      { area: "ton", name: "Funkstrecken", qty: 3, unit: "Stk." },
      { area: "licht", name: "Scheinwerfer", qty: 6, unit: "Stk." },
      { area: "video", name: "Beamer", qty: 1, unit: "Stk." },
      { area: "strom", name: "Verlängerungskabel", qty: 6, unit: "Stk." },
      { area: "strom", name: "Mehrfachsteckdosen", qty: 4, unit: "Stk." },
    ],
    schedule: [
      { kind: "setup", label: "Aufbau", start_offset: -480, end_offset: -240 },
      { kind: "soundcheck", label: "Soundcheck", start_offset: -180, end_offset: -90 },
      { kind: "rehearsal", label: "Generalprobe", start_offset: -90, end_offset: -30 },
      { kind: "doors", label: "Einlass", start_offset: -30, end_offset: 0 },
      { kind: "start", label: "Beginn", start_offset: 0, end_offset: 90 },
      { kind: "break", label: "Pause", start_offset: 45, end_offset: 60 },
      { kind: "teardown", label: "Abbau", start_offset: 120, end_offset: 180 },
    ],
  },
  {
    id: "tpl-theater",
    name: "Theateraufführung",
    event_type: "theater",
    description: "Aufführung mit Bühne, Lichtstimmung, Requisiten und Einlass.",
    budget_cents: 80000,
    tasks: [
      { title: "Bühnenbild aufbauen", category: "Aufbau", priority: "high", due_offset_days: -3 },
      { title: "Requisiten bereitstellen", category: "Aufbau", priority: "normal", due_offset_days: -1 },
      { title: "Lichtstimmung einrichten", category: "Licht", priority: "high", due_offset_days: -1 },
      { title: "Mikrofone testen", category: "Ton", priority: "high", due_offset_days: 0 },
      { title: "Einlass und Publikumswege prüfen", category: "Sicherheit", priority: "urgent", due_offset_days: 0 },
    ],
    materials: [
      { area: "ton", name: "Mikrofone", qty: 6, unit: "Stk." },
      { area: "ton", name: "Lautsprecher", qty: 2, unit: "Stk." },
      { area: "licht", name: "Scheinwerfer", qty: 8, unit: "Stk." },
      { area: "licht", name: "DMX-Controller", qty: 1, unit: "Stk." },
      { area: "strom", name: "Verteiler", qty: 2, unit: "Stk." },
    ],
    schedule: [
      { kind: "setup", label: "Aufbau", start_offset: -360, end_offset: -180 },
      { kind: "rehearsal", label: "Generalprobe", start_offset: -120, end_offset: -45 },
      { kind: "doors", label: "Einlass", start_offset: -30, end_offset: 0 },
      { kind: "start", label: "Beginn", start_offset: 0, end_offset: 120 },
      { kind: "teardown", label: "Abbau", start_offset: 120, end_offset: 180 },
    ],
  },
  {
    id: "tpl-schoolfest",
    name: "Schulfest",
    event_type: "school_festival",
    description: "Dezentrale Bühne, Durchsagen, Strom und Betreuung über den Tag.",
    budget_cents: 200000,
    tasks: [
      { title: "Bühne und Zelte aufbauen", category: "Aufbau", priority: "high", due_offset_days: -1 },
      { title: "Stromverteilung prüfen", category: "Strom", priority: "urgent", due_offset_days: 0 },
      { title: "Funkmikrofone für Durchsagen testen", category: "Ton", priority: "high", due_offset_days: 0 },
      { title: "Fluchtwege freihalten", category: "Sicherheit", priority: "urgent", due_offset_days: 0 },
      { title: "Abbau und Rückgabe einteilen", category: "Nachbereitung", priority: "normal", due_offset_days: 1 },
    ],
    materials: [
      { area: "ton", name: "Funkmikrofone", qty: 2, unit: "Stk." },
      { area: "ton", name: "Lautsprecher", qty: 4, unit: "Stk." },
      { area: "strom", name: "Verlängerungskabel", qty: 10, unit: "Stk." },
      { area: "strom", name: "Mehrfachsteckdosen", qty: 8, unit: "Stk." },
    ],
    schedule: [
      { kind: "setup", label: "Aufbau", start_offset: -180, end_offset: -60 },
      { kind: "soundcheck", label: "Technikcheck", start_offset: -60, end_offset: -30 },
      { kind: "start", label: "Eröffnung", start_offset: 0, end_offset: 300 },
      { kind: "teardown", label: "Abbau", start_offset: 300, end_offset: 420 },
    ],
  },
  {
    id: "tpl-open-day",
    name: "Tag der offenen Tür",
    event_type: "open_day",
    description: "Präsentationen, Führungen und Technik in mehreren Räumen.",
    budget_cents: 50000,
    tasks: [
      { title: "Räume und Stationen beschriften", category: "Organisation", priority: "normal", due_offset_days: -2 },
      { title: "Beamer und Präsentationen testen", category: "Video", priority: "high", due_offset_days: -1 },
      { title: "Wegweiser und Aufsicht einteilen", category: "Organisation", priority: "normal", due_offset_days: -1 },
      { title: "Notausgänge kontrollieren", category: "Sicherheit", priority: "urgent", due_offset_days: 0 },
    ],
    materials: [
      { area: "video", name: "Beamer", qty: 3, unit: "Stk." },
      { area: "video", name: "Leinwand", qty: 2, unit: "Stk." },
      { area: "ton", name: "Lautsprecher", qty: 2, unit: "Stk." },
    ],
    schedule: [
      { kind: "setup", label: "Aufbau der Stationen", start_offset: -120, end_offset: -30 },
      { kind: "doors", label: "Einlass", start_offset: -15, end_offset: 0 },
      { kind: "start", label: "Beginn", start_offset: 0, end_offset: 240 },
      { kind: "teardown", label: "Abbau", start_offset: 240, end_offset: 300 },
    ],
  },
  {
    id: "tpl-talk",
    name: "Vortrag",
    event_type: "talk",
    description: "Vortrag mit Präsentation, Mikrofon und Aufzeichnung.",
    budget_cents: 20000,
    tasks: [
      { title: "Präsentation und Laptop prüfen", category: "Video", priority: "high", due_offset_days: -1 },
      { title: "Mikrofon und Ton testen", category: "Ton", priority: "high", due_offset_days: 0 },
      { title: "Raum bestuhlen und Technik positionieren", category: "Aufbau", priority: "normal", due_offset_days: 0 },
    ],
    materials: [
      { area: "video", name: "Beamer", qty: 1, unit: "Stk." },
      { area: "ton", name: "Funkmikrofon", qty: 1, unit: "Stk." },
      { area: "video", name: "Kamera", qty: 1, unit: "Stk." },
    ],
    schedule: [
      { kind: "setup", label: "Aufbau", start_offset: -60, end_offset: -20 },
      { kind: "soundcheck", label: "Technikcheck", start_offset: -20, end_offset: -5 },
      { kind: "start", label: "Vortrag", start_offset: 0, end_offset: 60 },
      { kind: "teardown", label: "Abbau", start_offset: 60, end_offset: 75 },
    ],
  },
  {
    id: "tpl-graduation",
    name: "Abschlussfeier",
    event_type: "graduation",
    description: "Feier mit Reden, Musik, Fototechnik und geordnetem Abbau.",
    budget_cents: 120000,
    tasks: [
      { title: "Bühne und Bestuhlung aufbauen", category: "Aufbau", priority: "high", due_offset_days: -1 },
      { title: "Rednerpult und Mikrofone testen", category: "Ton", priority: "high", due_offset_days: 0 },
      { title: "Musik-Einspielungen prüfen", category: "Ton", priority: "normal", due_offset_days: 0 },
      { title: "Foto- und Videoaufnahme vorbereiten", category: "Video", priority: "normal", due_offset_days: 0 },
      { title: "Sicherheitskonzept und Fluchtwege prüfen", category: "Sicherheit", priority: "urgent", due_offset_days: 0 },
    ],
    materials: [
      { area: "ton", name: "Mikrofone", qty: 4, unit: "Stk." },
      { area: "ton", name: "Lautsprecher", qty: 2, unit: "Stk." },
      { area: "video", name: "Beamer", qty: 1, unit: "Stk." },
      { area: "video", name: "Kamera", qty: 1, unit: "Stk." },
      { area: "licht", name: "Scheinwerfer", qty: 4, unit: "Stk." },
    ],
    schedule: [
      { kind: "setup", label: "Aufbau", start_offset: -240, end_offset: -120 },
      { kind: "soundcheck", label: "Technikcheck", start_offset: -90, end_offset: -45 },
      { kind: "doors", label: "Einlass", start_offset: -30, end_offset: 0 },
      { kind: "start", label: "Beginn", start_offset: 0, end_offset: 120 },
      { kind: "teardown", label: "Abbau", start_offset: 120, end_offset: 180 },
    ],
  },
];
