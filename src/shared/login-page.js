/*
 * Shared defaults and placeholder handling for the customizable login page.
 * Used by the server (settings defaults/validation) and the browser shell.
 */

export const LOGIN_FEATURE_ICONS = [
  "scan",
  "printer",
  "wifi",
  "shield",
  "calendar",
  "ticket",
  "book",
  "users",
  "chart",
  "monitor",
  "search",
  "lock",
  "tag",
  "toolbox",
  "wrench",
];

export const LOGIN_FEATURE_ICON_LABELS = {
  scan: "Scan",
  printer: "Drucker",
  wifi: "WLAN",
  shield: "Schutz",
  calendar: "Kalender",
  ticket: "Ticket",
  book: "Buch",
  users: "Personen",
  chart: "Diagramm",
  monitor: "Bildschirm",
  search: "Suche",
  lock: "Schloss",
  tag: "Etikett",
  toolbox: "Werkzeug",
  wrench: "Schraubenschlüssel",
};

export const LOGIN_LAYOUTS = [
  ["split", "Geteilt (Anmeldung + Infoseite)"],
  ["centered", "Zentriert (nur Anmeldung)"],
];

export const DEFAULT_LOGIN_SETTINGS = {
  badge: "TEC",
  portal_title: "TEC Station",
  welcome_title: "Willkommen zurück",
  welcome_text: "Melden Sie sich an, um Geräte, Drucke und Support zu verwalten.",
  login_note: "Passwort vergessen? Bitte wenden Sie sich an die Administration.",
  side_title: "Alles, was den TEC-Raum am Laufen hält, an einem Ort.",
  side_text:
    "Inventar mit Barcode- und NFC-Scan, pausengerechte Ausleihe mit Unterschriften, eine Live-Druckwarteschlange, Support-Tickets und schulweite Netzwerküberwachung – entwickelt für den Schulalltag.",
  footer_left: "Inventar · Ausleihe · 3D-Druck · Support",
  footer_note: "Automatische Abmeldung bei Inaktivität. Alle Aktionen werden protokolliert.",
  features: [
    { icon: "scan", title: "Scan-first-Ausleihtheke", text: "Barcode, NFC und QR · Übergabe in Sekunden" },
    { icon: "printer", title: "Druckfarm-Überwachung", text: "Warteschlange, Schichtfortschritt und Filamentbestand" },
    { icon: "wifi", title: "Netzwerk-Heatmaps", text: "WLAN-Qualität pro Raum, auf Ihrem Gebäudeplan" },
    { icon: "shield", title: "Standardmäßig abgesichert", text: "Sitzungen laufen ab, jede Aktion wird protokolliert" },
  ],
  layout: "split",
  show_side: true,
};

/** Replace the supported placeholders in a login page text. */
export function fillLoginTemplate(text, context = {}) {
  const school = String(context.school ?? "").trim();
  const shortName = String(context.shortName ?? "").trim() || school.slice(0, 24);
  return String(text ?? "").replace(/\{(school|short_name)\}/g, (_, key) => (key === "school" ? school : shortName));
}

/** Merge stored settings with defaults, sanitize and fill placeholders. */
export function resolveLoginSettings(raw, context = {}) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const pickText = (key, max, fallback = DEFAULT_LOGIN_SETTINGS[key]) => {
    const value = typeof source[key] === "string" ? source[key] : fallback;
    return fillLoginTemplate(value, context).slice(0, max);
  };
  const featuresRaw = Array.isArray(source.features) ? source.features : DEFAULT_LOGIN_SETTINGS.features;
  const features = featuresRaw
    .filter((item) => item && typeof item === "object")
    .map((item) => ({
      icon: LOGIN_FEATURE_ICONS.includes(item.icon) ? item.icon : "star",
      title: fillLoginTemplate(typeof item.title === "string" ? item.title : "", context).slice(0, 60),
      text: fillLoginTemplate(typeof item.text === "string" ? item.text : "", context).slice(0, 120),
    }))
    .filter((item) => item.title)
    .slice(0, 6);
  return {
    badge: pickText("badge", 6),
    portal_title: pickText("portal_title", 50),
    welcome_title: pickText("welcome_title", 80),
    welcome_text: pickText("welcome_text", 240),
    login_note: pickText("login_note", 240),
    side_title: pickText("side_title", 140),
    side_text: pickText("side_text", 600),
    footer_left: pickText("footer_left", 120),
    footer_note: pickText("footer_note", 200),
    features,
    layout: source.layout === "centered" ? "centered" : "split",
    show_side: source.show_side !== false,
  };
}
