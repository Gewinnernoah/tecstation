/*
 * Shared branding contract for uploaded logos and runtime appearance settings.
 * Server validation, file access and the browser use the same rules.
 */

export const LOGO_PATH_RE = /^uploads\/branding\/[a-z0-9-]+\.(png|jpe?g|webp)$/i;

export const DEFAULT_BRANDING = Object.freeze({
  accent: "#1f5c43",
  accent_soft: "#cfe4d7",
  wall_title: "TEC-Raum",
});

/** Soft avatar colours of the light V2 palette (dark ink text stays legible). */
export const AVATAR_COLORS = Object.freeze(["#cfe4d7", "#d7e3ee", "#f0dfbe", "#e2d8ef", "#f3d3ca", "#d5e9e5", "#e6e0d0", "#d9e4cf"]);
export const DEFAULT_AVATAR_COLOR = AVATAR_COLORS[0];

export function logoPath(value) {
  const text = String(value || "");
  return LOGO_PATH_RE.test(text) ? text : "";
}

export function logoUrl(value) {
  const path = logoPath(value);
  return path ? `/files/${path}` : "";
}

export function firstLogo(...values) {
  for (const value of values) {
    const path = logoPath(value);
    if (path) return path;
  }
  return "";
}

// Runtime branding context for shared helpers such as printDocument. The app
// shell updates it whenever the reference data changes.
let activeBranding = null;
let activeSchool = null;

export function setBrandingContext(branding, school) {
  activeBranding = branding && typeof branding === "object" ? branding : null;
  activeSchool = school && typeof school === "object" ? school : null;
}

export function currentLogoPath() {
  return firstLogo(activeBranding?.logo, activeSchool?.logo);
}

export function currentLogoUrl() {
  return logoUrl(currentLogoPath());
}

export function currentSchoolName() {
  return String(activeSchool?.name || "").trim();
}

export function normalizeHexColor(value, fallback = "") {
  const raw = String(value || "").trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw
      .slice(1)
      .split("")
      .map((part) => part + part)
      .join("")}`.toLowerCase();
  }
  return fallback;
}

export function hexToRgb(hex) {
  const value = normalizeHexColor(hex, DEFAULT_BRANDING.accent);
  return [1, 3, 5].map((index) => Number.parseInt(value.slice(index, index + 2), 16));
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((part) => {
    const channel = part / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first, second) {
  const high = Math.max(first, second);
  const low = Math.min(first, second);
  return (high + 0.05) / (low + 0.05);
}

function mixHex(first, second, weightSecond = 0.5) {
  const left = hexToRgb(first);
  const right = hexToRgb(second);
  return `#${left
    .map((value, index) => Math.round(value * (1 - weightSecond) + right[index] * weightSecond).toString(16).padStart(2, "0"))
    .join("")}`;
}

export function accentInk(hex) {
  const accent = normalizeHexColor(hex, DEFAULT_BRANDING.accent);
  const accentLum = luminance(accent);
  const dark = "#04140e";
  return contrast(luminance(dark), accentLum) >= contrast(1, accentLum) ? dark : "#ffffff";
}

/** Normalize stored branding colours for the light V2 theme. */
export function normalizeBrandingColors(branding) {
  let accent = normalizeHexColor(branding?.accent, DEFAULT_BRANDING.accent);
  let soft = normalizeHexColor(branding?.accent_soft, DEFAULT_BRANDING.accent_soft);
  // The dark UI shipped a mint accent with a dark green soft tone. Stored
  // settings with those legacy defaults move to the V2 forest green.
  if (accent === "#5be3a6") accent = DEFAULT_BRANDING.accent;
  if (soft === "#1f3d33") soft = DEFAULT_BRANDING.accent_soft;
  // Soft tones from the dark UI were dark tints; the light V2 surfaces need a
  // light tint of the same hue for borders and highlights.
  if (luminance(soft) < 0.22) soft = mixHex(soft, "#fffdf9", 0.8);
  return { accent, soft };
}

/** Apply branding colours to the document root before rendering UI. */
export function applyBranding(branding) {
  if (typeof document === "undefined") return;
  const { accent, soft } = normalizeBrandingColors(branding);
  const accentRgb = hexToRgb(accent).join(", ");
  const softRgb = hexToRgb(soft).join(", ");
  const ink = accentInk(accent);
  const awayFromInk = ink === "#ffffff" ? "#000000" : "#ffffff";
  const root = document.documentElement;
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-rgb", accentRgb);
  root.style.setProperty("--accent-ink", ink);
  root.style.setProperty("--accent-soft", soft);
  root.style.setProperty("--accent-soft-rgb", softRgb);
  root.style.setProperty("--accent-btn-top", mixHex(accent, awayFromInk, 0.18));
  root.style.setProperty("--accent-btn-hover", mixHex(accent, awayFromInk, 0.32));
  root.style.setProperty("--accent-btn-border", mixHex(accent, awayFromInk, 0.28));
}

export function brandMarkHtml(branding, school, extraClass = "") {
  const logo = firstLogo(branding?.logo, school?.logo);
  const extra = String(extraClass || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((name) => ` ${name}`)
    .join("");
  if (logo) {
    return `<div class="brand-mark${extra} brand-mark--logo"><img src="${logoUrl(logo)}" alt="Schullogo" /></div>`;
  }
  return `<div class="brand-mark${extra}">TEC</div>`;
}
