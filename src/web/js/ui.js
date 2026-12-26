
import {
  ITEM_CONDITION_LABELS,
  ITEM_STATUS_LABELS,
  LOAN_STATUS_LABELS,
  PRINT_STATUS_LABELS,
  PRIORITY_LABELS,
  REPAIR_SEVERITY_LABELS,
  REPAIR_STATUS_LABELS,
  TICKET_STATUS_LABELS,
} from "../../shared/domain.js";
import { currentLogoUrl, currentSchoolName } from "../../shared/branding.js";

var esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
var ICONS = {
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
  box: "M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16zM3.3 7 12 12l8.7-5M12 22V12",
  scan: "M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8v8M11 8v8M15 8v8M19 8v8",
  calendar: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  ticket: "M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2zM13 5v2M13 17v2M13 11v2",
  printer: "M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z",
  building: "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18ZM6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2M10 6h4M10 10h4M10 14h4M10 18h4",
  chart: "M3 3v18h18M7 16v-4M12 16V8M17 16v-7",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z",
  star: "m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z",
  lock: "M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2zM7 11V7a5 5 0 0 1 10 0v4",
  bell: "M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35",
  plus: "M12 5v14M5 12h14",
  "chevron-left": "m15 18-6-6 6-6",
  "chevron-right": "m9 18 6-6-6-6",
  "chevron-down": "m6 9 6 6 6-6",
  x: "M18 6 6 18M6 6l12 12",
  check: "m20 6-11 11-5-5",
  wifi: "M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01",
  alert: "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01",
  wrench: "M14.7 6.3a4 4 0 0 0 5 5l-9.4 9.4a2.1 2.1 0 0 1-3-3l9.4-9.4a4 4 0 0 0-2-2z",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  menu: "M3 12h18M3 6h18M3 18h18",
  fingerprint: "M12 10a2 2 0 0 0-2 2c0 2.5-.5 4-1.5 6M12 6a6 6 0 0 0-6 6c0 1.5-.2 2.5-.7 4M12 2a10 10 0 0 0-10 10M16 12a4 4 0 0 0-4-4M15.5 15.5c.2 2-.3 3.5-1 5M12 14a3 3 0 0 0 3 3M19.5 9.5A8 8 0 0 0 12 4",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  send: "m22 2-7 20-4-9-9-4zM22 2 11 13",
  refresh: "M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15",
  filter: "M22 3H2l8 9.46V19l4 2v-8.54z",
  cpu: "M4 4h16v16H4zM9 9h6v6H9zM9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3",
  database: "M12 8c4.97 0 9-1.34 9-3s-4.03-3-9-3-9 1.34-9 3 4.03 3 9 3zM3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  activity: "M22 12h-4l-3 9L9 3l-3 9H2",
  speaker: "M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14",
  projector: "M3 5h18v10H3zM7 19h10M12 15v4M8 10h.01M12 10h.01M16 10h.01",
  cable: "M4 4v6a4 4 0 0 0 8 0V4M6 4v2M10 4v2M8 14v6M16 8h6v4a2 2 0 0 1-2 2h-4z",
  laptop: "M4 5h16v11H4zM2 19h20",
  tablet: "M5 2h14v20H5zM12 18h.01",
  camera: "M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  mic: "M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v1a7 7 0 0 1-14 0v-1M12 18v4M8 22h8",
  tag: "M20.59 13.41 12 22l-9-9V3h10zM7 7h.01",
  edit: "M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z",
  trash: "M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
  "arrow-right": "M5 12h14M12 5l7 7-7 7",
  external: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3",
  map: "m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  play: "m5 3 14 9-14 9z",
  pause: "M6 4h4v16H6zM14 4h4v16h-4z",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8",
  image: "M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21",
  "arrow-left": "M19 12H5M12 19l-7-7 7-7",
  zap: "M13 2 3 14h9l-1 8 10-12h-9z",
  toolbox: "M2 7h20v13H2zM16 7V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v3M2 12h20",
  monitor: "M3 3h18v13H3zM8 21h8M12 16v5",
  key: "m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4",
  copy: "M9 9h11v11H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  layers: "m12 2 9 5-9 5-9-5zM3 12l9 5 9-5M3 17l9 5 9-5",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  wind: "M9.6 4.6A2 2 0 1 1 11 8H2M12.6 19.4A2 2 0 1 0 14 16H2M17.7 7.7A2.5 2.5 0 1 1 19.5 12H2",
  flag: "M4 22V4m0 0h13l-2 4 2 4H4",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  qr: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14h1M14 20h1M17 20h4v1M20 17v3",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"
};
function icon(name, size = 18, cls = "") {
  const path = ICONS[name] || ICONS.box;
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
}
var fmtDate = (ts) => ts ? new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(ts)) : "—";
var fmtTime = (ts) => ts ? new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" }).format(new Date(ts)) : "—";
var fmtDateTime = (ts) => ts ? `${new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "short" }).format(new Date(ts))}, ${fmtTime(ts)}` : "—";
function fmtUptime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days} T. ${hours} Std. ${minutes} Min.`;
  if (hours > 0) return `${hours} Std. ${minutes} Min.`;
  return `${minutes} Min.`;
}
function timeAgo(ts) {
  if (!ts)
    return "—";
  const diff = Date.now() - ts;
  const future = diff < 0;
  const sec = Math.abs(diff) / 1000;
  let text;
  if (sec < 45)
    text = "gerade eben";
  else if (sec < 90)
    text = "1 Min.";
  else if (sec < 3600)
    text = `${Math.round(sec / 60)} Min.`;
  else if (sec < 7200)
    text = "1 Std.";
  else if (sec < 86400)
    text = `${Math.round(sec / 3600)} Std.`;
  else if (sec < 604800)
    text = `${Math.round(sec / 86400)} Tg.`;
  else
    text = fmtDate(ts);
  if (text === "gerade eben")
    return text;
  if (sec >= 604800)
    return future ? `am ${text}` : text;
  return future ? `in ${text}` : `vor ${text}`;
}
function fmtDur(minutes) {
  if (minutes == null)
    return "—";
  if (minutes < 1)
    return "< 1 Min.";
  if (minutes < 60)
    return `${Math.round(minutes)} Min.`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h} Std. ${m} Min.` : `${h} Std.`;
}
function money(cents) {
  return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format((Number(cents) || 0) / 100);
}
function bytes(n) {
  if (n == null)
    return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = Number(n);
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
function initials(name) {
  return String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}
function avatarPhotoSrc(photo) {
  const value = String(photo || "").trim();
  if (!value) return "";
  if (/^(?:https?:)?\/\//i.test(value) || value.startsWith("/") || value.startsWith("data:") || value.startsWith("blob:"))
    return value;
  return `/files/${value.replace(/^\/+/, "")}`;
}
function avatar(name, color, extra = "", photo = "") {
  const src = avatarPhotoSrc(photo);
  return `<span class="avatar ${extra}" style="background:${esc(color || "var(--accent-soft)")}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" />` : esc(initials(name))}</span>`;
}
var toneMap = (labels, tones) => Object.fromEntries(Object.entries(labels).map(([value, label]) => [value, [label, tones[value] || "neutral"]]));
var ITEM_STATUS = toneMap(ITEM_STATUS_LABELS, { available: "ok", borrowed: "info", maintenance: "warn", defective: "crit", internal: "purple" });
var ITEM_CONDITION = toneMap(ITEM_CONDITION_LABELS, { new: "ok", good: "ok", used: "info", worn: "warn", damaged: "crit" });
var LOAN_STATUS = toneMap(LOAN_STATUS_LABELS, { requested: "warn", approved: "info", issued: "info", overdue: "crit", returned: "ok", rejected: "neutral", cancelled: "neutral" });
var TICKET_STATUS = toneMap(TICKET_STATUS_LABELS, { open: "warn", in_progress: "info", waiting: "purple", resolved: "ok", closed: "neutral" });
var PRINT_STATUS = toneMap(PRINT_STATUS_LABELS, { queued: "warn", approved: "info", printing: "info", paused: "warn", completed: "ok", failed: "crit", rejected: "neutral" });
var PRIORITY = { urgent: [PRIORITY_LABELS.urgent, "crit", "var(--priority-urgent)"], high: [PRIORITY_LABELS.high, "warn", "var(--priority-high)"], normal: [PRIORITY_LABELS.normal, "info", "var(--priority-normal)"], low: [PRIORITY_LABELS.low, "neutral", "var(--priority-low)"] };
var REPAIR_STATUS = toneMap(REPAIR_STATUS_LABELS, { open: "warn", in_repair: "info", done: "ok", unrepairable: "crit" });
var REPAIR_SEVERITY = toneMap(REPAIR_SEVERITY_LABELS, { minor: "neutral", major: "warn", critical: "crit" });
var NETWORK_SOURCE_LABELS = { ticket: "Ticket", web: "Web", probe: "Dauerprobe", monitor: "Monitoring", manual: "Manuell" };
function networkSourceLabel(source) {
  return NETWORK_SOURCE_LABELS[source] || source || "Web";
}
function badge(text, kind = "neutral", extraClass = "") {
  return `<span class="badge badge--${kind} ${extraClass}">${esc(text)}</span>`;
}
function itemStatusBadge(status) {
  const [label, kind] = ITEM_STATUS[status] || [status, "neutral"];
  return badge(label, kind);
}
function loanStatusBadge(status) {
  const [label, kind] = LOAN_STATUS[status] || [status, "neutral"];
  return badge(label, kind);
}
function ticketStatusBadge(status) {
  const [label, kind] = TICKET_STATUS[status] || [status, "neutral"];
  return badge(label, kind);
}
function printStatusBadge(status) {
  const [label, kind] = PRINT_STATUS[status] || [status, "neutral"];
  return badge(label, kind);
}
function priorityBadge(priority) {
  const [label, kind] = PRIORITY[priority] || [priority, "neutral"];
  return badge(label, kind);
}
function traffic(level, label) {
  const map = { good: "ok", ok: "ok", warn: "warn", crit: "crit", unknown: "idle" };
  return `<span class="row" style="gap:6px"><span class="traffic traffic--${map[level] || "idle"}" aria-hidden="true"></span>${label ? `<span>${esc(label)}</span>` : ""}</span>`;
}
function toast(message, kind = "ok", timeout = kind === "error" ? 8000 : kind === "warn" ? 6500 : 4500, action = null) {
  const root = document.getElementById("toast-root");
  if (!root)
    return null;
  const el = document.createElement("div");
  el.className = `toast toast--${kind === "ok" ? "ok" : kind === "error" ? "error" : kind === "warn" ? "warn" : "default"}`;
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.setAttribute("aria-atomic", "true");
  const iconName = kind === "error" ? "alert" : kind === "warn" ? "alert" : "check";
  el.innerHTML = `${icon(iconName, 16)}<div class="grow"></div>${action ? `<button class="toast-action" type="button"></button>` : ""}<button class="toast-close" type="button" aria-label="Meldung ausblenden">${icon("x", 14)}</button>`;
  el.querySelector(".grow").textContent = message;
  if (action) {
    const button = el.querySelector(".toast-action");
    button.textContent = action.label || "Rückgängig";
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await action.onClick?.();
      } finally {
        el.remove();
      }
    });
  }
  el.querySelector(".toast-close").addEventListener("click", () => el.remove());
  root.appendChild(el);
  if (timeout > 0)
    setTimeout(() => el.remove(), timeout);
  return el;
}
function toastUndo(message, onUndo, { timeout = 9000, kind = "ok", label = "Rückgängig" } = {}) {
  return toast(message, kind, timeout, { label, onClick: onUndo });
}
let audioContext = null;
function beep(frequency = 880, duration = 0.09, volume = 0.04) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx)
      return;
    audioContext = audioContext || new AudioCtx();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.value = volume;
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + duration);
  } catch {}
}
function scanFeedback(ok, text, { sound = true, toastKind = null } = {}) {
  if (typeof document === "undefined")
    return;
  const old = document.querySelector(".scan-feedback");
  if (old)
    old.remove();
  const el = document.createElement("div");
  el.className = `scan-feedback ${ok ? "scan-feedback--ok" : "scan-feedback--error"}`;
  el.setAttribute("role", ok ? "status" : "alert");
  el.setAttribute("aria-live", ok ? "polite" : "assertive");
  el.setAttribute("aria-atomic", "true");
  el.innerHTML = `${icon(ok ? "check" : "alert", 42)}<b></b>`;
  el.querySelector("b").textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1200);
  if (sound) {
    if (ok) {
      beep(880, 0.09);
      setTimeout(() => beep(1320, 0.11), 100);
    } else {
      beep(220, 0.22, 0.05);
    }
  }
  try {
    navigator.vibrate?.(ok ? 60 : [80, 50, 80]);
  } catch {}
  if (toastKind)
    toast(text, toastKind);
}
const modalStack = [];
let modalSequence = 0;

function modalFocusables(modal) {
  return [...modal.querySelectorAll('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((element) => element.offsetParent !== null);
}

function updateModalLayer() {
  document.body.classList.toggle("modal-open", modalStack.length > 0);
  const shell = document.getElementById("app");
  if (shell)
    shell.inert = modalStack.length > 0;
  modalStack.forEach((entry, index) => {
    entry.backdrop.style.zIndex = String(100 + index);
  });
}

function focusModal(entry) {
  const preferred = entry.modal.querySelector("[autofocus], input:not([disabled]):not([type=\"hidden\"]):not([hidden]), textarea:not([disabled]):not([hidden]), select:not([disabled]):not([hidden]), button:not([disabled]):not([data-close]):not([hidden])");
  (preferred || modalFocusables(entry.modal)[0] || entry.modal).focus();
}

function closeTopModal() {
  const top = modalStack[modalStack.length - 1];
  if (top?.dismissable)
    top.close();
}

function onModalKeydown(event) {
  const top = modalStack[modalStack.length - 1];
  if (!top)
    return;
  if (event.key === "Escape" && top.dismissable) {
    event.preventDefault();
    top.close();
    return;
  }
  if (event.key !== "Tab")
    return;
  const focusable = modalFocusables(top.modal);
  if (!focusable.length) {
    event.preventDefault();
    top.modal.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (!top.modal.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && (active === first || active === top.modal)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function comboboxOptionList(options = []) {
  return (Array.isArray(options) ? options : [])
    .filter((option) => option && option.id !== undefined && option.id !== null && String(option.id) !== "")
    .map((option) => ({
      id: String(option.id),
      label: String(option.label ?? option.display_name ?? option.name ?? option.id),
      sub: String(option.sub ?? ""),
      keywords: String(option.keywords ?? ""),
      data: option.data && typeof option.data === "object" ? option.data : {}
    }));
}

/** Searchable single picker: the user must type and then pick a matching hit. */
function comboboxHtml({ id, name = "", value = "", options = [], placeholder = "Name eingeben und aus Treffern wählen …", allowEmpty = false, emptyHint = "Bitte Namen oder Begriff eingeben, um Treffer zu sehen." }) {
  const list = comboboxOptionList(options);
  const selected = list.find((option) => option.id === String(value || "")) || null;
  const required = !allowEmpty;
  return `<div class="combobox" data-combobox="${esc(id)}" data-combobox-options="${esc(JSON.stringify(list))}" data-combobox-required="${required ? "1" : "0"}" data-combobox-empty="${esc(emptyHint)}">
    <input type="hidden" id="${esc(id)}" ${name ? `name="${esc(name)}"` : ""} value="${selected ? esc(selected.id) : ""}" data-selected="${esc(JSON.stringify(selected?.data || {}))}" />
    <input class="input combobox-input" id="${esc(id)}-search" type="text" role="combobox" autocomplete="off" spellcheck="false" placeholder="${esc(placeholder)}" aria-autocomplete="list" aria-expanded="false" aria-controls="${esc(id)}-list" aria-haspopup="listbox" aria-required="${required}" aria-invalid="false" value="${selected ? esc(selected.label) : ""}" />
    <div class="combobox-list" id="${esc(id)}-list" role="listbox" aria-label="Auswahlliste" hidden></div>
  </div>`;
}

function comboboxBox(root, id) {
  if (!root?.querySelector) return null;
  return [...root.querySelectorAll("[data-combobox]")].find((box) => box.getAttribute("data-combobox") === String(id)) || null;
}

/** Bind accessible show/hide toggles for password inputs. */
function wirePasswordToggles(root = document) {
  if (!root?.querySelectorAll) return;
  root.querySelectorAll("[data-password-toggle]").forEach((button) => {
    if (button.dataset.passwordToggleWired) return;
    button.dataset.passwordToggleWired = "1";
    button.addEventListener("click", () => {
      const inputId = button.getAttribute("data-password-toggle");
      const input = inputId ? document.getElementById(inputId) : null;
      if (!(input instanceof HTMLInputElement)) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      button.setAttribute("aria-pressed", show ? "true" : "false");
      const label = show ? "Passwort verbergen" : "Passwort anzeigen";
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
      input.focus();
    });
  });
}

function wireComboboxes(root = document) {
  if (!root?.querySelectorAll) return;
  root.querySelectorAll("[data-combobox]").forEach((box) => {
    if (box.dataset.comboboxWired) return;
    box.dataset.comboboxWired = "1";
    let options = [];
    try {
      options = comboboxOptionList(JSON.parse(box.getAttribute("data-combobox-options") || "[]"));
    } catch {
      options = [];
    }
    const hidden = box.querySelector('input[type="hidden"]');
    const input = box.querySelector(".combobox-input");
    const list = box.querySelector(".combobox-list");
    if (!hidden || !input || !list) return;
    const required = box.getAttribute("data-combobox-required") === "1";
    const comboId = box.getAttribute("data-combobox") || "";
    const emptyHint = box.getAttribute("data-combobox-empty") || "Bitte Namen oder Begriff eingeben, um Treffer zu sehen.";
    input.required = required;
    let matches = [];
    let activeIndex = -1;
    const syncValidity = () => {
      input.setCustomValidity("");
      if (required) {
        if (!input.value.trim()) input.setCustomValidity("Bitte Namen eingeben und aus den Treffern auswählen.");
        else if (!hidden.value) input.setCustomValidity("Bitte einen Treffer aus der angezeigten Liste auswählen.");
      }
      input.setAttribute("aria-invalid", input.validationMessage ? "true" : "false");
    };
    const syncActiveOption = () => {
      list.querySelectorAll(".combobox-option").forEach((button, index) => {
        const active = index === activeIndex;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-selected", active ? "true" : "false");
      });
      if (activeIndex >= 0 && matches[activeIndex])
        input.setAttribute("aria-activedescendant", `${comboId}-opt-${activeIndex}`);
      else
        input.removeAttribute("aria-activedescendant");
    };
    const closeList = () => {
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      activeIndex = -1;
    };
    const renderMatches = () => {
      const term = input.value.trim().toLowerCase();
      const current = options.find((option) => option.id === hidden.value);
      if (current && input.value === current.label) {
        closeList();
        return;
      }
      if (!term) {
        matches = [];
        activeIndex = -1;
        list.innerHTML = `<div class="combobox-hint">${esc(emptyHint)}</div>`;
        list.hidden = false;
        input.setAttribute("aria-expanded", "true");
        input.removeAttribute("aria-activedescendant");
        return;
      }
      matches = options.filter((option) => `${option.label} ${option.sub} ${option.keywords}`.toLowerCase().includes(term)).slice(0, 12);
      activeIndex = matches.length ? 0 : -1;
      list.innerHTML = matches.length
        ? matches.map((option, index) => `<button type="button" class="combobox-option${index === activeIndex ? " is-active" : ""}" id="${esc(comboId)}-opt-${index}" role="option" aria-selected="${index === activeIndex ? "true" : "false"}" data-combobox-index="${index}"><span>${esc(option.label)}</span>${option.sub ? `<small>${esc(option.sub)}</small>` : ""}</button>`).join("")
        : `<div class="combobox-hint">Keine Treffer für „${esc(input.value.trim())}“.</div>`;
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      syncActiveOption();
    };
    const selectOption = (option) => {
      hidden.value = option.id;
      hidden.dataset.selected = JSON.stringify(option.data || {});
      input.value = option.label;
      input.setCustomValidity("");
      closeList();
      hidden.dispatchEvent(new Event("change", { bubbles: true }));
    };
    input.addEventListener("focus", () => renderMatches());
    input.addEventListener("input", () => {
      if (hidden.value) {
        hidden.value = "";
        hidden.dataset.selected = "{}";
        hidden.dispatchEvent(new Event("change", { bubbles: true }));
      }
      syncValidity();
      renderMatches();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (list.hidden) renderMatches();
        if (!matches.length) return;
        event.preventDefault();
        activeIndex = (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
        syncActiveOption();
      } else if (event.key === "Enter") {
        if (!list.hidden && matches.length && activeIndex >= 0) {
          event.preventDefault();
          selectOption(matches[activeIndex]);
        }
      } else if (event.key === "Escape") {
        closeList();
      }
    });
    input.addEventListener("blur", () => {
      setTimeout(() => {
        closeList();
        syncValidity();
      }, 140);
    });
    list.addEventListener("mousedown", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-combobox-index]") : null;
      if (!button) return;
      event.preventDefault();
      const option = matches[Number(button.getAttribute("data-combobox-index"))];
      if (option) selectOption(option);
    });
  });
}

function comboboxData(root, id) {
  const box = comboboxBox(root, id);
  const hidden = box?.querySelector('input[type="hidden"]');
  if (!hidden) return {};
  try {
    return JSON.parse(hidden.dataset.selected || "{}");
  } catch {
    return {};
  }
}

function setComboboxValue(root, id, value) {
  const box = comboboxBox(root, id);
  const hidden = box?.querySelector('input[type="hidden"]');
  const input = box?.querySelector(".combobox-input");
  if (!box || !hidden || !input) return false;
  let options = [];
  try {
    options = comboboxOptionList(JSON.parse(box.getAttribute("data-combobox-options") || "[]"));
  } catch {
    options = [];
  }
  const option = options.find((entry) => entry.id === String(value || ""));
  hidden.value = option ? option.id : "";
  hidden.dataset.selected = JSON.stringify(option?.data || {});
  input.value = option ? option.label : "";
  input.setCustomValidity("");
  return Boolean(option);
}

function validateCombobox(root, id, options = {}) {
  const box = comboboxBox(root, id);
  const hidden = box?.querySelector('input[type="hidden"]');
  const input = box?.querySelector(".combobox-input");
  if (!box || !hidden || !input) return true;
  if (hidden.value) return true;
  if (options.allowEmpty && !input.value.trim()) return true;
  input.setCustomValidity(input.value.trim() ? "Bitte einen Treffer aus der angezeigten Liste auswählen." : "Bitte Namen eingeben und aus den Treffern auswählen.");
  input.reportValidity();
  input.focus();
  return false;
}

function openSurface({ title, body, footer = "", size = "", onMount, onClose, dismissable = true, variant = "modal" }) {
  const root = document.getElementById("modal-root");
  const titleId = `modal-title-${++modalSequence}`;
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const isDrawer = variant === "drawer";
  const backdrop = document.createElement("div");
  backdrop.className = isDrawer ? "modal-backdrop modal-backdrop--drawer" : "modal-backdrop";
  const panelClass = isDrawer ? "drawer" : `modal ${size === "wide" ? "modal--wide" : size === "narrow" ? "modal--narrow" : ""}`;
  backdrop.innerHTML = `<div class="${panelClass}" role="dialog" aria-modal="true" aria-labelledby="${titleId}" tabindex="-1">
      <div class="modal-head"><h3 id="${titleId}">${esc(title || "")}</h3>${dismissable ? `<button class="icon-btn modal-close" type="button" data-close aria-label="Schließen">${icon("x", 18)}</button>` : ""}</div>
      <div class="modal-body">${body || ""}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ""}
    </div>`;
  const modal = backdrop.querySelector(isDrawer ? ".drawer" : ".modal");
  const entry = { backdrop, modal, dismissable, onClose, close: () => {} };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    const index = modalStack.indexOf(entry);
    const wasTop = index === modalStack.length - 1;
    if (index !== -1) modalStack.splice(index, 1);
    backdrop.remove();
    updateModalLayer();
    try {
      onClose?.();
    } finally {
      if (wasTop) {
        setTimeout(() => {
          const next = modalStack[modalStack.length - 1];
          if (next) focusModal(next);
          else if (previousFocus?.isConnected) previousFocus.focus();
        }, 0);
      }
    }
  };
  entry.close = close;
  root.appendChild(backdrop);
  modalStack.push(entry);
  updateModalLayer();
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop && dismissable)
      close();
    if (event.target.closest("[data-close], [data-modal-close]") && dismissable)
      close();
  });
  setTimeout(() => {
    if (modalStack.includes(entry) && modalStack[modalStack.length - 1] === entry)
      focusModal(entry);
  }, 40);
  wireComboboxes(modal);
  onMount?.(modal, close);
  return { modal, close, backdrop };
}

function openModal(options) {
  return openSurface({ ...options, variant: "modal" });
}

/** Right-hand side panel that shares the modal stack, focus trap and Escape handling. */
function openDrawer(options) {
  return openSurface({ ...options, variant: "drawer" });
}

if (typeof document !== "undefined")
  document.addEventListener("keydown", onModalKeydown);

function closeAllModals() {
  [...modalStack].reverse().forEach((entry) => entry.close());
}

function conflictDialog({ title = "Eintrag wurde geändert", message = "", reloadLabel = "Aktuellen Stand laden" }) {
  return new Promise((resolve) => {
    let settled = false;
    const { modal, close } = openModal({
      title,
      size: "narrow",
      body: `<p class="muted">${esc(message)}</p>
        <div class="note note--warn mt-2">${icon("alert", 15)}<div>Ihre Eingaben wurden nicht gespeichert. Laden Sie den aktuellen Stand neu und übernehmen Sie Ihre Änderungen erneut.</div></div>`,
      footer: `<button class="btn" data-close>Im Formular bleiben</button><button class="btn btn--primary" id="conflict-reload">${esc(reloadLabel)}</button>`,
      onClose: () => {
        if (!settled)
          resolve(false);
      }
    });
    modal.querySelector("#conflict-reload")?.addEventListener("click", () => {
      settled = true;
      close();
      resolve(true);
    });
  });
}

/** Show the stale-update dialog; return false for ordinary errors so callers can keep their normal handling. */
async function handleFormError(error, { close, refresh } = {}) {
  if (error?.code !== "STALE_UPDATE") {
    toast(error?.message || "Speichern fehlgeschlagen.", "error");
    return false;
  }
  const reload = await conflictDialog({ message: error.message });
  if (reload) {
    close?.();
    await refresh?.();
  }
  return true;
}

function confirmDialog({ title = "Sind Sie sicher?", text = "", confirmLabel = "Bestätigen", danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const { modal, close } = openModal({
      title,
      size: "narrow",
      body: `<p class="muted">${esc(text)}</p>`,
      footer: `<button class="btn" data-close>Abbrechen</button><button class="btn ${danger ? "btn--danger" : "btn--primary"}" id="confirm-yes">${esc(confirmLabel)}</button>`,
      onClose: () => {
        if (!settled)
          resolve(false);
      }
    });
    modal.querySelector("#confirm-yes")?.addEventListener("click", () => {
      settled = true;
      close();
      resolve(true);
    });
  });
}

/* --------------------------------------------------------------- busy state */

const busyNodes = new WeakSet();

function busyTargets(target) {
  const node = target instanceof Event ? target.currentTarget : target;
  if (!node) return [];
  if (typeof node === "string")
    return [...document.querySelectorAll(node)];
  if (node instanceof HTMLFormElement)
    return [node, ...node.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])')];
  if (node instanceof HTMLElement)
    return [node];
  return [];
}

/** Disable a button or form while an async action is running, then restore it exactly. */
async function withBusy(target, task) {
  const nodes = [...new Set(busyTargets(target))];
  if (!nodes.length)
    return task();
  if (nodes.some((node) => busyNodes.has(node)))
    return undefined;
  const states = nodes.map((node) => ({
    node,
    disabled: "disabled" in node ? Boolean(node.disabled) : null,
    ariaBusy: node.getAttribute("aria-busy")
  }));
  nodes.forEach((node) => {
    busyNodes.add(node);
    node.setAttribute("aria-busy", "true");
    if ("disabled" in node)
      node.disabled = true;
  });
  try {
    return await task();
  } finally {
    states.forEach(({ node, disabled, ariaBusy }) => {
      busyNodes.delete(node);
      if (disabled !== null)
        node.disabled = disabled;
      if (ariaBusy === null)
        node.removeAttribute("aria-busy");
      else
        node.setAttribute("aria-busy", ariaBusy);
    });
  }
}
/** Run one async action at a time; double clicks return undefined instead of starting a second run. */
function singleFlight(task) {
  let active = false;
  return async function (...args) {
    if (active) return undefined;
    active = true;
    try {
      return await task.apply(this, args);
    } finally {
      active = false;
    }
  };
}
function initSignaturePad(canvas) {
  const ctx = canvas.getContext("2d");
  let drawing = false;
  let dirty = false;
  const resize = () => {
    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width)
      return;
    if (canvas.width !== Math.round(rect.width * ratio)) {
      canvas.width = Math.round(rect.width * ratio);
      canvas.height = Math.round(rect.height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#1d2420";
      clear();
    }
  };
  const clear = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    dirty = false;
  };
  const pos = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const down = (event) => {
    resize();
    drawing = true;
    const p = pos(event);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    canvas.setPointerCapture?.(event.pointerId);
  };
  const move = (event) => {
    if (!drawing)
      return;
    const p = pos(event);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    dirty = true;
  };
  const up = () => {
    drawing = false;
  };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointerleave", up);
  canvas.addEventListener("pointercancel", up);
  resize();
  return {
    clear,
    isEmpty: () => !dirty,
    toDataURL: () => canvas.toDataURL("image/png")
  };
}
function parseMarkdown(md) {
  const safe = esc(md || "");
  const lines = safe.split(/\r?\n/);
  const out = [];
  let inCode = false;
  let code = [];
  let list = null;
  let table = null;
  const inline = (text) => text.replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|\W)\*([^*\n]+)\*/g, "$1<em>$2</em>").replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  const closeList = () => {
    if (list) {
      out.push(`</${list}>`);
      list = null;
    }
  };
  const closeTable = () => {
    if (table) {
      out.push("</tbody></table>");
      table = null;
    }
  };
  for (let i = 0;i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) {
      if (inCode) {
        out.push(`<pre><code>${code.join(`
`)}</code></pre>`);
        code = [];
        inCode = false;
      } else {
        closeList();
        closeTable();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      code.push(line);
      continue;
    }
    if (!line.trim()) {
      closeList();
      closeTable();
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      closeList();
      closeTable();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }
    if (/^---+$/.test(line.trim())) {
      closeList();
      closeTable();
      out.push("<hr>");
      continue;
    }
    if (/^&gt;\s?/.test(line)) {
      closeList();
      out.push(`<blockquote>${inline(line.replace(/^&gt;\s?/, ""))}</blockquote>`);
      continue;
    }
    if (/^\|.*\|$/.test(line.trim())) {
      const cells = line.trim().slice(1, -1).split("|").map((c) => c.trim());
      if (/^\|?[\s:|-]+\|?$/.test(lines[i + 1] || "")) {
        closeList();
        out.push(`<table><thead><tr>${cells.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>`);
        table = true;
        i += 1;
        continue;
      }
      if (table) {
        out.push(`<tr>${cells.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`);
        continue;
      }
    } else {
      closeTable();
    }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      if (list !== "ul") {
        closeList();
        out.push("<ul>");
        list = "ul";
      }
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (numbered) {
      if (list !== "ol") {
        closeList();
        out.push("<ol>");
        list = "ol";
      }
      out.push(`<li>${inline(numbered[1])}</li>`);
      continue;
    }
    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }
  if (inCode)
    out.push(`<pre><code>${code.join(`
`)}</code></pre>`);
  closeList();
  closeTable();
  return out.join(`
`);
}
function accentColor() {
  if (typeof document === "undefined") return "#1f5c43";
  const value = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  return value || "#1f5c43";
}
function lineChart({ series = [], labels = [], height = 190, valueFormat = (v) => v, area = true }) {
  const width = 720;
  const pad = { top: 12, right: 12, bottom: 24, left: 34 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const allValues = series.flatMap((s) => s.values.filter((v) => Number.isFinite(v)));
  const max = Math.max(1, ...allValues);
  const min = 0;
  const xFor = (i) => pad.left + (labels.length <= 1 ? innerW / 2 : i / (labels.length - 1) * innerW);
  const yFor = (v) => pad.top + innerH - (v - min) / (max - min || 1) * innerH;
  const gridLines = 4;
  let grid = "";
  for (let g = 0;g <= gridLines; g++) {
    const y = pad.top + innerH / gridLines * g;
    const value = Math.round(max - max / gridLines * g);
    grid += `<line class="chart-grid" x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}"/>`;
    grid += `<text class="chart-axis" x="${pad.left - 6}" y="${y + 3}" text-anchor="end">${esc(valueFormat(value))}</text>`;
  }
  let paths = "";
  for (const s of series) {
    if (!s.values.length)
      continue;
    const points = s.values.map((v, i) => `${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`);
    if (area && series.length === 1) {
      paths += `<polygon class="chart-area" style="fill:${esc(s.color || accentColor())}" points="${pad.left},${pad.top + innerH} ${points.join(" ")} ${xFor(s.values.length - 1)},${pad.top + innerH}"/>`;
    }
    paths += `<polyline class="chart-line" style="stroke:${esc(s.color || accentColor())}" points="${points.join(" ")}"/>`;
  }
  const step = Math.max(1, Math.ceil(labels.length / 8));
  let xLabels = "";
  labels.forEach((label, i) => {
    if (i % step !== 0 && i !== labels.length - 1)
      return;
    xLabels += `<text class="chart-axis" x="${xFor(i)}" y="${height - 6}" text-anchor="middle">${esc(label)}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img">${grid}${paths}${xLabels}</svg>`;
}
function barList(items, { labelKey = "label", valueKey = "value", format = (v) => v, color } = {}) {
  const max = Math.max(1, ...items.map((i) => Number(i[valueKey]) || 0));
  if (!items.length)
    return `<div class="empty"><p>Keine Daten für diesen Zeitraum.</p></div>`;
  return `<div class="bar-list">${items.map((item) => `<div class="bar-row">
        <span title="${esc(item[labelKey])}">${esc(item[labelKey])}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, (Number(item[valueKey]) || 0) / max * 100)}%;${color ? `background:${esc(color)}` : ""}"></div></div>
        <b>${esc(format(item[valueKey]))}</b>
      </div>`).join("")}</div>`;
}
function donut({ segments = [], total, centerLabel = "", centerSub = "" }) {
  const sum = total ?? segments.reduce((s, x) => s + (Number(x.value) || 0), 0);
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const circles = segments.map((seg) => {
    const frac = sum ? (Number(seg.value) || 0) / sum : 0;
    const dash = frac * circumference;
    const circle = `<circle cx="60" cy="60" r="${radius}" fill="none" style="stroke:${esc(seg.color)}" stroke-width="13"
        stroke-dasharray="${dash} ${circumference - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 60 60)"
        stroke-linecap="butt"><title>${esc(seg.label)}: ${esc(String(seg.value))}</title></circle>`;
    offset += dash;
    return circle;
  }).join("");
  return `<div class="donut-wrap">
    <svg width="120" height="120" viewBox="0 0 120 120" role="img">
      <circle cx="60" cy="60" r="${radius}" fill="none" style="stroke:var(--chart-track, #ece5d7)" stroke-width="13"/>
      ${circles}
      <text class="donut-center" x="60" y="59" text-anchor="middle">${esc(String(total ?? sum))}</text>
      <text class="donut-center-sub" x="60" y="74" text-anchor="middle">${esc(centerSub)}</text>
    </svg>
    <div class="legend">${segments.map((s) => `<span><i style="background:${esc(s.color)}"></i>${esc(s.label)} <b class="num">${esc(String(s.value))}</b></span>`).join("")}</div>
  </div>`;
}
var CHART_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)", "var(--chart-7)", "var(--chart-8)"];
function printDocument(title, bodyHtml, { landscape = false, schoolName = "", logoUrl = "" } = {}) {
  const resolvedSchoolName = String(schoolName || "").trim() || currentSchoolName() || "TEC Station";
  const resolvedLogoUrl = String(logoUrl || "").trim() || currentLogoUrl();
  const printBrand = resolvedLogoUrl
    ? `<div class="print-brand"><img src="${esc(resolvedLogoUrl)}" alt="Schullogo" /></div>`
    : "";
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
  <style>
    @page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: "DM Sans", "Segoe UI", Arial, sans-serif; color: #111; font-size: 11pt; line-height: 1.45; margin: 0; }
    h1 { font-size: 20pt; margin: 0 0 2mm; }
    h2 { font-size: 13pt; margin: 7mm 0 2mm; border-bottom: 1px solid #bbb; padding-bottom: 1mm; }
    h3 { font-size: 11.5pt; margin: 4mm 0 1.5mm; }
    p { margin: 0 0 2mm; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 3mm; margin-bottom: 5mm; }
    .head .school { font-size: 9pt; color: #444; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 1mm 8mm; font-size: 10pt; margin-bottom: 4mm; }
    .meta div { display: flex; gap: 4mm; }
    .meta b { min-width: 32mm; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; margin: 2mm 0 4mm; font-size: 10pt; }
    th, td { border: 1px solid #999; padding: 1.8mm 2.2mm; text-align: left; vertical-align: top; }
    th { background: #eee; font-size: 9pt; text-transform: uppercase; letter-spacing: .04em; }
    .badge { display: inline-block; border: 1px solid #666; border-radius: 2mm; padding: 0 2mm; font-size: 9pt; }
    .sig-row { display: flex; gap: 18mm; margin-top: 10mm; }
    .sig { flex: 1; border-top: 1px solid #333; padding-top: 2mm; font-size: 9pt; color: #444; }
    .sig img { height: 18mm; display: block; margin-bottom: 1mm; }
    .muted { color: #666; font-size: 9pt; }
    .avoid { break-inside: avoid; }
    .label-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; }
    .label { border: 1px dashed #666; padding: 2mm; display: flex; gap: 3mm; align-items: center; break-inside: avoid; }
    .label img, .label svg { width: 22mm; height: 22mm; }
    .label b { display: block; font-size: 10pt; }
    .label small { color: #444; font-size: 8pt; }
    .qr { width: 22mm; height: 22mm; }
    .print-brand { display: flex; justify-content: flex-end; margin-bottom: 2mm; }
    .print-brand img { max-height: 14mm; max-width: 56mm; width: auto; height: auto; object-fit: contain; display: block; }
    .footer { margin-top: 12mm; border-top: 1px solid #ccc; padding-top: 2mm; font-size: 8pt; color: #777; display: flex; justify-content: space-between; }
    ul { margin: 0 0 3mm 4mm; padding: 0; }
    li { margin-bottom: 1mm; }
  </style></head><body>${printBrand}${bodyHtml}
  <div class="footer"><span>${esc(resolvedSchoolName)}</span><span>Gedruckt ${esc(fmtDateTime(Date.now()))}</span></div>
  </body></html>`;
  const frame = document.createElement("iframe");
  frame.style.position = "fixed";
  frame.style.right = "0";
  frame.style.bottom = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  frame.srcdoc = html;
  document.body.appendChild(frame);
  frame.addEventListener("load", () => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch {
      toast("Der Browser hat den Druck blockiert.", "warn");
    }
    setTimeout(() => frame.remove(), 60000);
  });
}
function emptyState({ iconName = "box", title = "Noch nichts vorhanden", text = "", action = "" }) {
  return `<div class="empty"><div class="empty-icon">${icon(iconName, 22)}</div><h4>${esc(title)}</h4>${text ? `<p>${esc(text)}</p>` : ""}${action}</div>`;
}
function skeletonPage(title = "Wird geladen") {
  return `<div class="page" role="status" aria-live="polite" aria-busy="true"><span class="sr-only">${esc(title)} …</span><div class="skeleton skeleton-line" aria-hidden="true" style="width:240px;height:26px"></div>
  <div class="widgets" aria-hidden="true">${Array.from({ length: 4 }).map(() => `<div class="card w-3"><div class="card-body"><div class="skeleton skeleton-line" style="width:40%"></div><div class="skeleton skeleton-line" style="width:65%;height:26px"></div><div class="skeleton skeleton-line" style="width:30%"></div></div></div>`).join("")}</div>
  <div class="card" aria-hidden="true"><div class="card-body">${Array.from({ length: 5 }).map(() => `<div class="skeleton skeleton-line" style="height:16px"></div>`).join("")}</div></div></div>`;
}
function errorPage(message, retryId = "retry") {
  return `<div class="page" role="alert"><div class="card"><div class="card-body empty">
    <div class="empty-icon">${icon("alert", 22)}</div><h2>Diese Seite konnte nicht geladen werden</h2><p>${esc(message)}</p>
    <button class="btn btn--primary" id="${retryId}" type="button">Erneut versuchen</button></div></div></div>`;
}

const PASSWORD_MIN_LENGTH = 8;

function clampPasswordMinLength(value) {
  return Math.max(PASSWORD_MIN_LENGTH, Math.floor(Number(value) || PASSWORD_MIN_LENGTH));
}

function passwordPolicyHint(min = PASSWORD_MIN_LENGTH) {
  const value = clampPasswordMinLength(min);
  return `Mindestens ${value} Zeichen, mit Buchstaben und mindestens einer Ziffer.`;
}

export { CHART_COLORS, ICONS, ITEM_CONDITION, PASSWORD_MIN_LENGTH, accentColor, ITEM_STATUS, LOAN_STATUS, PRINT_STATUS, PRIORITY, REPAIR_SEVERITY, REPAIR_STATUS, TICKET_STATUS, avatar, avatarPhotoSrc, badge, barList, beep, bytes, clampPasswordMinLength, closeAllModals, comboboxData, comboboxHtml, confirmDialog, conflictDialog, donut, emptyState, errorPage, esc, fmtDate, fmtDateTime, fmtDur, fmtTime, fmtUptime, handleFormError, icon, initSignaturePad, initials, itemStatusBadge, lineChart, loanStatusBadge, money, networkSourceLabel, openDrawer, openModal, parseMarkdown, passwordPolicyHint, printDocument, printStatusBadge, priorityBadge, scanFeedback, setComboboxValue, singleFlight, skeletonPage, ticketStatusBadge, timeAgo, toast, toastUndo, traffic, validateCombobox, wireComboboxes, wirePasswordToggles, withBusy };
