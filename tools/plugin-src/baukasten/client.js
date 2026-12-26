/*
 * Baukasten client: applies a stored configuration to the whole app and
 * provides the admin editor page. No core imports so the module can be
 * loaded and tested standalone.
 */

export const DEFAULT_CONFIG = {
  enabled: true,
  theme: {
    accent: "",
    accent_soft: "",
    accent_2: "",
    background: "",
    surface: "",
    text: "",
    radius: "default",
    font: "default",
    font_size: "default",
    density: "default",
    sidebar: "default",
  },
  brand: { title: "", sidebar_note: "" },
  banner: { enabled: false, tone: "info", text: "", link_label: "", link_href: "", dismissible: true },
  navigation: { hidden: [], links: [] },
  custom_css: "",
};

const RADIUS_VALUES = ["default", "sharp", "soft", "round", "pill"];
const FONT_VALUES = ["default", "system", "serif", "rounded", "mono"];
const FONT_SIZE_VALUES = ["default", "compact", "large", "xlarge"];
const DENSITY_VALUES = ["default", "compact", "spacious"];
const SIDEBAR_VALUES = ["default", "narrow", "wide"];
const TONE_VALUES = ["info", "warn", "success", "crit"];
const MAX_CUSTOM_CSS = 20000;
const MAX_LINKS = 8;
const MAX_HIDDEN = 60;
const BANNER_DISMISS_KEY = "baukasten-banner-dismissed";

const ICON_LINK = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`;
const ICON_CLOSE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`;

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function cleanColor(value) {
  if (typeof value !== "string") return "";
  let text = value.trim().toLowerCase();
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(text)) return "";
  if (text.length === 4) text = `#${[...text.slice(1)].map((char) => char + char).join("")}`;
  return text;
}

const cleanText = (value, max, fallback = "") => (typeof value === "string" ? value.trim().slice(0, max) : fallback);
const cleanEnum = (value, list, fallback) => (typeof value === "string" && list.includes(value) ? value : fallback);
const cleanBool = (value, fallback) => (typeof value === "boolean" ? value : fallback);

function safeHref(value) {
  const text = cleanText(value, 300);
  if (!text) return "";
  if (text.startsWith("/") && !text.startsWith("//") && /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/.test(text) && !/\s/.test(text)) return text;
  try {
    const parsed = new URL(text);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return text;
  } catch {
    /* invalid */
  }
  return "";
}

/** Coerce arbitrary input to a complete, safe configuration. */
export function normalizeConfig(input) {
  const raw = isObject(input) ? input : {};
  const themeRaw = isObject(raw.theme) ? raw.theme : {};
  const brandRaw = isObject(raw.brand) ? raw.brand : {};
  const bannerRaw = isObject(raw.banner) ? raw.banner : {};
  const navRaw = isObject(raw.navigation) ? raw.navigation : {};

  const hidden = [];
  if (Array.isArray(navRaw.hidden)) {
    for (const entry of navRaw.hidden) {
      if (typeof entry !== "string") continue;
      const path = entry.trim();
      if (/^\/[A-Za-z0-9][A-Za-z0-9/_:-]*$/.test(path) && path.length <= 160 && !path.includes("..") && path !== "/plugins/baukasten" && !hidden.includes(path) && hidden.length < MAX_HIDDEN) {
        hidden.push(path);
      }
    }
  }

  const links = [];
  if (Array.isArray(navRaw.links)) {
    for (const entry of navRaw.links) {
      if (links.length >= MAX_LINKS) break;
      if (!isObject(entry)) continue;
      const label = cleanText(entry.label, 40);
      const href = safeHref(entry.href);
      if (label && href) links.push({ label, href });
    }
  }

  return {
    enabled: cleanBool(raw.enabled, true),
    theme: {
      accent: cleanColor(themeRaw.accent),
      accent_soft: cleanColor(themeRaw.accent_soft),
      accent_2: cleanColor(themeRaw.accent_2),
      background: cleanColor(themeRaw.background),
      surface: cleanColor(themeRaw.surface),
      text: cleanColor(themeRaw.text),
      radius: cleanEnum(themeRaw.radius, RADIUS_VALUES, "default"),
      font: cleanEnum(themeRaw.font, FONT_VALUES, "default"),
      font_size: cleanEnum(themeRaw.font_size, FONT_SIZE_VALUES, "default"),
      density: cleanEnum(themeRaw.density, DENSITY_VALUES, "default"),
      sidebar: cleanEnum(themeRaw.sidebar, SIDEBAR_VALUES, "default"),
    },
    brand: {
      title: cleanText(brandRaw.title, 60),
      sidebar_note: cleanText(brandRaw.sidebar_note, 160),
    },
    banner: {
      enabled: cleanBool(bannerRaw.enabled, false),
      tone: cleanEnum(bannerRaw.tone, TONE_VALUES, "info"),
      text: cleanText(bannerRaw.text, 240),
      link_label: cleanText(bannerRaw.link_label, 40),
      link_href: safeHref(bannerRaw.link_href),
      dismissible: cleanBool(bannerRaw.dismissible, true),
    },
    navigation: { hidden, links },
    custom_css: typeof raw.custom_css === "string" ? raw.custom_css.slice(0, MAX_CUSTOM_CSS) : "",
  };
}

/* ------------------------------------------------------------ CSS generation */

function parseHex(hex) {
  const value = cleanColor(hex);
  if (!value) return null;
  return [1, 3, 5].map((index) => parseInt(value.slice(index, index + 2), 16));
}

function rgbText(rgb) {
  return rgb.join(", ");
}

function toHex(rgb) {
  return `#${rgb.map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("")}`;
}

function mixHex(from, to, amount) {
  const a = parseHex(from);
  const b = parseHex(to);
  if (!a || !b) return from;
  return toHex(a.map((value, index) => value + (b[index] - value) * amount));
}

function luminance(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  const channels = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

const RADIUS_MAP = {
  sharp: ["4px", "2px", "0px"],
  soft: ["10px", "7px", "4px"],
  round: ["18px", "13px", "8px"],
  pill: ["24px", "18px", "12px"],
};

const FONT_MAP = {
  system: 'Arial, "Helvetica Neue", Helvetica, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  rounded: '"Trebuchet MS", Verdana, "Segoe UI", sans-serif',
  mono: 'Consolas, "Liberation Mono", "Courier New", monospace',
};

/** Build the theme override stylesheet (empty for a disabled/default config). */
export function buildThemeCss(input) {
  const config = normalizeConfig(input);
  if (!config.enabled) return "";
  const t = config.theme;
  const root = [];

  if (t.accent) {
    const rgb = parseHex(t.accent);
    const ink = luminance(t.accent) > 0.45 ? "#06231a" : "#f5fff9";
    const awayFromInk = ink === "#f5fff9" ? "#000000" : "#ffffff";
    root.push(`--accent: ${t.accent} !important;`);
    root.push(`--accent-rgb: ${rgbText(rgb)} !important;`);
    root.push(`--accent-ink: ${ink} !important;`);
    root.push(`--accent-btn-top: ${mixHex(t.accent, awayFromInk, 0.18)} !important;`);
    root.push(`--accent-btn-hover: ${mixHex(t.accent, awayFromInk, 0.32)} !important;`);
    root.push(`--accent-btn-border: ${mixHex(t.accent, awayFromInk, 0.28)} !important;`);
  }
  if (t.accent_soft) {
    root.push(`--accent-soft: ${t.accent_soft} !important;`);
    root.push(`--accent-soft-rgb: ${rgbText(parseHex(t.accent_soft))} !important;`);
  } else if (t.accent) {
    const soft = mixHex(t.accent, "#fffdf9", 0.78);
    root.push(`--accent-soft: ${soft} !important;`);
    root.push(`--accent-soft-rgb: ${rgbText(parseHex(soft))} !important;`);
  }
  if (t.accent_2) {
    root.push(`--accent-2: ${t.accent_2} !important;`);
  }
  if (t.background) {
    const accentRgb = t.accent ? rgbText(parseHex(t.accent)) : "31, 92, 67";
    const secondRgb = t.accent_2 ? rgbText(parseHex(t.accent_2)) : "53, 103, 138";
    root.push(`--bg: ${t.background} !important;`);
    root.push(
      `--bg-glow: radial-gradient(1200px 700px at 82% -10%, rgba(${accentRgb}, 0.09), transparent 60%), radial-gradient(900px 600px at 0% 100%, rgba(${secondRgb}, 0.06), transparent 55%) !important;`
    );
  }
  if (t.surface) {
    const target = luminance(t.surface) > 0.45 ? "#000000" : "#ffffff";
    root.push(`--surface: ${t.surface} !important;`);
    root.push(`--surface-2: ${mixHex(t.surface, target, 0.03)} !important;`);
    root.push(`--surface-3: ${mixHex(t.surface, target, 0.07)} !important;`);
    root.push(`--surface-hover: ${mixHex(t.surface, target, 0.045)} !important;`);
    root.push(`--border: ${mixHex(t.surface, target, 0.11)} !important;`);
    root.push(`--border-soft: ${mixHex(t.surface, target, 0.06)} !important;`);
    root.push(`--border-strong: ${mixHex(t.surface, target, 0.24)} !important;`);
  }
  if (t.text) {
    const bg = t.background || "#f6f2e9";
    root.push(`--text: ${t.text} !important;`);
    root.push(`--text-dim: ${mixHex(t.text, bg, 0.35)} !important;`);
    root.push(`--text-faint: ${mixHex(t.text, bg, 0.52)} !important;`);
  }
  if (t.radius !== "default") {
    const [base, small, xs] = RADIUS_MAP[t.radius];
    root.push(`--radius: ${base} !important;`);
    root.push(`--radius-sm: ${small} !important;`);
    root.push(`--radius-xs: ${xs} !important;`);
  }
  if (t.font !== "default") {
    root.push(`--font: ${FONT_MAP[t.font]} !important;`);
  }
  if (t.sidebar !== "default") {
    root.push(`--sidebar: ${t.sidebar === "narrow" ? "220px" : "286px"} !important;`);
  }

  let extra = "";
  if (t.font_size !== "default") {
    const size = { compact: "13.5px", large: "15.5px", xlarge: "16.5px" }[t.font_size];
    extra += `body { font-size: ${size} !important; }\n`;
  }
  if (t.density !== "default") {
    const compact = t.density === "compact";
    extra += `@media (min-width: 901px) {\n  .content { padding: ${compact ? "16px 18px 40px" : "28px 32px 64px"} !important; }\n  .card-body { padding: ${compact ? "12px 14px" : "22px 24px"} !important; }\n  .page { gap: ${compact ? "14px" : "22px"} !important; }\n}\n`;
  }
  return `${root.length ? `:root {\n  ${root.join("\n  ")}\n}\n` : ""}${extra}`;
}

function navHref(href) {
  if (href.startsWith("http://") || href.startsWith("https://")) return href;
  if (href.startsWith("#/")) return href;
  return `#${href}`;
}

function isExternal(href) {
  return href.startsWith("http://") || href.startsWith("https://");
}

function storageGet(key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

/* ------------------------------------------------------------------ page UI */

function pageHead(title, sub, actions = "") {
  return `<div class="page-head"><div><h1>${title}</h1><p class="muted" style="margin:4px 0 0">${sub}</p></div><div class="page-actions">${actions}</div></div>`;
}

function configurePage(host) {
  const api = host.api;
  const esc = host.esc;
  let config = normalizeConfig({});
  let canManage = false;
  let applying = false;
  let applyTimer = null;
  let observer = null;

  const ensureStyle = (id, css) => {
    if (typeof document === "undefined") return;
    let el = document.getElementById(id);
    if (!css) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("style");
      el.id = id;
      document.head.appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
  };

  const applyStyles = (cfg) => {
    ensureStyle("baukasten-theme", buildThemeCss(cfg));
    ensureStyle("baukasten-custom-css", cfg.enabled ? cfg.custom_css : "");
  };

  const applyBrand = (shell, cfg) => {
    const titleEl = shell.querySelector(".sidebar .brand-title");
    if (titleEl) {
      if (!titleEl.dataset.baukastenOriginal) titleEl.dataset.baukastenOriginal = titleEl.textContent;
      const desired = cfg.enabled && cfg.brand.title ? cfg.brand.title : titleEl.dataset.baukastenOriginal;
      if (titleEl.textContent !== desired) titleEl.textContent = desired;
    }
    const foot = shell.querySelector(".sidebar-foot");
    if (!foot) return;
    const noteEl = foot.querySelector("[data-baukasten-sidebar-note]");
    const noteText = cfg.enabled ? cfg.brand.sidebar_note : "";
    if (!noteText) {
      if (noteEl) noteEl.remove();
      return;
    }
    if (!noteEl) {
      const created = document.createElement("div");
      created.className = "baukasten-sidebar-note";
      created.setAttribute("data-baukasten-sidebar-note", "");
      created.textContent = noteText;
      const actions = foot.querySelector(".sidebar-actions");
      if (actions) foot.insertBefore(created, actions);
      else foot.appendChild(created);
    } else if (noteEl.textContent !== noteText) {
      noteEl.textContent = noteText;
    }
  };

  const applyBanner = (shell, cfg) => {
    const main = shell.querySelector(".main");
    if (!main) return;
    const existing = main.querySelector("[data-baukasten-banner]");
    const banner = cfg.banner;
    const hasContent = cfg.enabled && banner.enabled && Boolean(banner.text || (banner.link_label && banner.link_href));
    if (!hasContent) {
      if (existing) existing.remove();
      return;
    }
    const sig = JSON.stringify([banner.tone, banner.text, banner.link_label, banner.link_href, banner.dismissible]);
    if (storageGet(BANNER_DISMISS_KEY) === sig) {
      if (existing) existing.remove();
      return;
    }
    if (existing && existing.dataset.sig === sig) return;
    if (existing) existing.remove();
    const el = document.createElement("div");
    el.className = `baukasten-banner baukasten-banner--${banner.tone}`;
    el.setAttribute("data-baukasten-banner", "");
    el.dataset.sig = sig;
    el.setAttribute("role", banner.tone === "crit" || banner.tone === "warn" ? "alert" : "status");
    const link =
      banner.link_label && banner.link_href
        ? `<a class="baukasten-banner-link" href="${esc(navHref(banner.link_href))}" ${isExternal(banner.link_href) ? 'target="_blank" rel="noopener noreferrer"' : ""}>${esc(banner.link_label)}</a>`
        : "";
    const close = banner.dismissible
      ? `<button type="button" class="baukasten-banner-close" data-baukasten-banner-close aria-label="Hinweis ausblenden">${ICON_CLOSE}</button>`
      : "";
    el.innerHTML = `<span class="baukasten-banner-text">${esc(banner.text)}</span>${link}${close}`;
    el.querySelector("[data-baukasten-banner-close]")?.addEventListener("click", () => {
      storageSet(BANNER_DISMISS_KEY, sig);
      el.remove();
    });
    const viewRoot = main.querySelector("#view-root");
    if (viewRoot) main.insertBefore(el, viewRoot);
    else main.appendChild(el);
  };

  const applyNav = (cfg) => {
    if (typeof document === "undefined") return;
    const hiddenSet = new Set(cfg.enabled ? cfg.navigation.hidden : []);
    if (!canManage) hiddenSet.add("/plugins/baukasten");
    const links = cfg.enabled ? cfg.navigation.links : [];
    const sig = links.length ? JSON.stringify(links) : "";
    document.querySelectorAll("#main-nav, .mobile-nav").forEach((nav) => {
      nav.querySelectorAll(".nav-link[data-nav-path]").forEach((link) => {
        const hide = hiddenSet.has(link.getAttribute("data-nav-path") || "");
        if (link.hidden !== hide) link.hidden = hide;
      });
      let group = nav.querySelector("[data-baukasten-links]");
      if (!sig) {
        if (group) group.remove();
      } else if (!group || group.dataset.sig !== sig) {
        if (group) group.remove();
        group = document.createElement("div");
        group.className = "nav-group baukasten-links-group";
        group.setAttribute("data-baukasten-links", "");
        group.dataset.sig = sig;
        group.innerHTML = `<div class="nav-group-title">Eigene Links</div>${links
          .map(
            (link) =>
              `<a class="nav-link" href="${esc(navHref(link.href))}" ${isExternal(link.href) ? 'target="_blank" rel="noopener noreferrer"' : ""} title="${esc(link.label)}">${ICON_LINK}<span class="nav-label">${esc(link.label)}</span></a>`
          )
          .join("")}`;
        nav.appendChild(group);
      }
      nav.querySelectorAll(".nav-group").forEach((grp) => {
        const anyVisible = [...grp.querySelectorAll(".nav-link")].some((link) => !link.hidden);
        if (grp.hidden !== !anyVisible) grp.hidden = !anyVisible;
      });
    });
  };

  const applyDom = () => {
    if (typeof document === "undefined") return;
    const shell = document.getElementById("shell");
    if (!shell) return;
    applying = true;
    try {
      applyBrand(shell, config);
      applyBanner(shell, config);
      applyNav(config);
    } finally {
      applying = false;
    }
  };

  const scheduleApply = () => {
    if (typeof document === "undefined" || applyTimer) return;
    applyTimer = setTimeout(() => {
      applyTimer = null;
      applyDom();
    }, 40);
  };

  const applyAll = () => {
    applyStyles(config);
    applyDom();
  };

  let navRegistered = false;
  const ensureNav = () => {
    if (!canManage || navRegistered) return;
    navRegistered = true;
    host.registerNav({ label: "Baukasten", icon: "toolbox", section: "Anpassung" });
  };

  const refreshConfig = async () => {
    try {
      const data = await api.get("/config");
      config = normalizeConfig(data?.config);
      canManage = Boolean(data?.can_manage);
      applyAll();
      ensureNav();
    } catch {
      /* keep last known configuration */
    }
  };

  const setFormValues = (root, cfg) => {
    const readPath = (path) => path.split(".").reduce((value, key) => (value == null ? undefined : value[key]), cfg);
    root.querySelectorAll("[data-k]").forEach((input) => {
      const key = input.getAttribute("data-k");
      const value = readPath(key);
      if (input.type === "checkbox") input.checked = Boolean(value);
      else input.value = value == null ? "" : String(value);
    });
    root.querySelectorAll("[data-color-for]").forEach((picker) => {
      const key = picker.getAttribute("data-color-for");
      const input = root.querySelector(`[data-k="${key}"]`);
      const desired = cleanColor(input?.value || "") || COLOR_FALLBACK[key] || "#000000";
      if (picker.value !== desired) picker.value = desired;
    });
    root.querySelectorAll("[data-baukasten-hidden]").forEach((box) => {
      box.checked = cfg.navigation.hidden.includes(box.value);
    });
    const linkList = root.querySelector("[data-link-list]");
    if (linkList) {
      linkList.innerHTML = cfg.navigation.links.map((link) => linkRowHtml(link)).join("");
    }
  };

  const collectConfig = (root) => {
    const val = (key) => root.querySelector(`[data-k="${key}"]`)?.value.trim() ?? "";
    const checked = (key) => Boolean(root.querySelector(`[data-k="${key}"]`)?.checked);
    const linkRows = typeof root.querySelectorAll === "function" ? [...root.querySelectorAll("[data-link-row]")] : [];
    const links = linkRows
      .map((row) => ({
        label: row.querySelector("[data-link-label]")?.value.trim() || "",
        href: row.querySelector("[data-link-href]")?.value.trim() || "",
      }))
      .filter((link) => link.label || link.href);
    return {
      enabled: checked("enabled"),
      theme: {
        accent: val("theme.accent"),
        accent_soft: val("theme.accent_soft"),
        accent_2: val("theme.accent_2"),
        background: val("theme.background"),
        surface: val("theme.surface"),
        text: val("theme.text"),
        radius: val("theme.radius"),
        font: val("theme.font"),
        font_size: val("theme.font_size"),
        density: val("theme.density"),
        sidebar: val("theme.sidebar"),
      },
      brand: { title: val("brand.title"), sidebar_note: val("brand.sidebar_note") },
      banner: {
        enabled: checked("banner.enabled"),
        tone: val("banner.tone"),
        text: val("banner.text"),
        link_label: val("banner.link_label"),
        link_href: val("banner.link_href"),
        dismissible: checked("banner.dismissible"),
      },
      navigation: {
        hidden:
          typeof root.querySelectorAll === "function"
            ? [...root.querySelectorAll("[data-baukasten-hidden]:checked")].map((box) => box.value)
            : [],
        links,
      },
      custom_css: root.querySelector('[data-k="custom_css"]')?.value ?? "",
    };
  };

  const PRESETS = {
    standard: {
      accent: "", accent_soft: "", accent_2: "", background: "", surface: "", text: "",
      radius: "default", font: "default", font_size: "default", density: "default", sidebar: "default",
    },
    ocean: {
      accent: "#4cc9f0", accent_soft: "#173b4a", accent_2: "#8ecae6", background: "#071019", surface: "#0d1b26", text: "#e8f4fb",
      radius: "round", font: "default", font_size: "default", density: "default", sidebar: "default",
    },
    sunset: {
      accent: "#ff9f68", accent_soft: "#4a2a1e", accent_2: "#ffd166", background: "#140d0b", surface: "#1e1512", text: "#f7ede8",
      radius: "round", font: "default", font_size: "default", density: "default", sidebar: "default",
    },
    contrast: {
      accent: "#ffe066", accent_soft: "#3a3418", accent_2: "#ffffff", background: "#000000", surface: "#111111", text: "#ffffff",
      radius: "sharp", font: "system", font_size: "large", density: "default", sidebar: "default",
    },
  };

  const COLOR_FALLBACK = {
    "theme.accent": "#1f5c43",
    "theme.accent_soft": "#cfe4d7",
    "theme.accent_2": "#35678a",
    "theme.background": "#f6f2e9",
    "theme.surface": "#fffdf9",
    "theme.text": "#1d2420",
  };

  function colorField(label, key, value, hint = "") {
    const parsed = cleanColor(value);
    return `<div class="field"><label>${esc(label)}</label>
      <div class="row" style="gap:6px">
        <input class="input grow" data-k="${key}" maxlength="7" placeholder="${COLOR_FALLBACK[key]} (leer = Standard)" value="${esc(parsed)}" />
        <input type="color" data-color-for="${key}" value="${parsed || COLOR_FALLBACK[key]}" title="Farbe wählen" style="width:44px;height:38px;padding:2px;flex:none" />
      </div>${hint ? `<div class="hint">${esc(hint)}</div>` : ""}</div>`;
  }

  function textField(label, key, value, options = {}) {
    const max = options.max || 120;
    const hint = options.hint ? `<div class="hint">${esc(options.hint)}</div>` : "";
    if (options.textarea) {
      return `<div class="field span-all"><label>${esc(label)}</label><textarea class="textarea" style="min-height:${options.rows === 8 ? "140px" : "76px"}" maxlength="${max}" data-k="${key}">${esc(value || "")}</textarea>${hint}</div>`;
    }
    return `<div class="field"><label>${esc(label)}</label><input class="input" maxlength="${max}" placeholder="${esc(options.placeholder || "")}" data-k="${key}" value="${esc(value || "")}" />${hint}</div>`;
  }

  function selectField(label, key, value, options, hint = "") {
    return `<div class="field"><label>${esc(label)}</label><select class="select" data-k="${key}">${options.map(([optionValue, optionLabel]) => `<option value="${esc(optionValue)}" ${String(value) === optionValue ? "selected" : ""}>${esc(optionLabel)}</option>`).join("")}</select>${hint ? `<div class="hint">${esc(hint)}</div>` : ""}</div>`;
  }

  function checkField(label, key, checked, hint = "") {
    return `<label class="check" style="margin:6px 0"><input type="checkbox" data-k="${key}" ${checked ? "checked" : ""} /><span><b class="small">${esc(label)}</b>${hint ? `<small>${esc(hint)}</small>` : ""}</span></label>`;
  }

  function section(title, text, body) {
    return `<div class="card"><div class="card-body"><div class="row between mb-2"><div><b>${esc(title)}</b><div class="faint tiny">${esc(text)}</div></div></div>${body}</div></div>`;
  }

  function linkRowHtml(link = {}) {
    return `<div class="baukasten-link-row" data-link-row>
      <input class="input" data-link-label maxlength="40" placeholder="Beschriftung" value="${esc(link.label || "")}" />
      <input class="input" data-link-href maxlength="300" placeholder="/tickets oder https://…" value="${esc(link.href || "")}" />
      <button type="button" class="btn btn--sm btn--ghost" data-link-remove title="Link entfernen" aria-label="Link entfernen">${esc("Entfernen")}</button>
    </div>`;
  }

  function renderPage(data) {
    const cfg = normalizeConfig(data?.config);
    if (!data?.can_manage) {
      return `<div class="page"><div class="card"><div class="card-body"><h2>Kein Zugriff</h2><p class="muted">Der Baukasten steht nur Konten mit dem Recht „Einstellungen verwalten“ zur Verfügung.</p></div></div></div>`;
    }
    const navItems = Array.isArray(data?.nav) ? data.nav.filter((item) => item && typeof item.path === "string" && item.path && item.path !== "/plugins/baukasten") : [];
    const t = cfg.theme;
    const b = cfg.banner;
    const themeFields = `
      <div class="form-grid form-grid--2">
        ${colorField("Akzentfarbe", "theme.accent", t.accent, "Buttons, aktive Navigation und Hervorhebungen.")}
        ${colorField("Zweite Akzentfarbe (Rahmen & Flächen)", "theme.accent_soft", t.accent_soft)}
        ${colorField("Zusatzfarbe (Links & Hinweise)", "theme.accent_2", t.accent_2)}
        ${colorField("Hintergrund", "theme.background", t.background)}
        ${colorField("Oberfläche (Karten & Seitenleiste)", "theme.surface", t.surface)}
        ${colorField("Textfarbe", "theme.text", t.text)}
        ${selectField("Eckenradius", "theme.radius", t.radius, [["default", "Standard"], ["sharp", "Eckig"], ["soft", "Leicht rund"], ["round", "Rund"], ["pill", "Sehr rund"]])}
        ${selectField("Schriftart", "theme.font", t.font, [["default", "Standard (Plus Jakarta Sans / DM Sans)"], ["system", "Arial / Helvetica"], ["serif", "Serifenschrift"], ["rounded", "Rund & freundlich"], ["mono", "Monospace"]])}
        ${selectField("Schriftgröße", "theme.font_size", t.font_size, [["default", "Standard"], ["compact", "Kompakt"], ["large", "Groß"], ["xlarge", "Sehr groß"]])}
        ${selectField("Dichte", "theme.density", t.density, [["default", "Standard"], ["compact", "Kompakt"], ["spacious", "Luftig"]])}
        ${selectField("Breite der Seitenleiste", "theme.sidebar", t.sidebar, [["default", "Standard"], ["narrow", "Schmal"], ["wide", "Breit"]])}
      </div>`;

    const brandFields = `
      <div class="form-grid form-grid--2">
        ${textField("Titel in der Seitenleiste", "brand.title", cfg.brand.title, { max: 60, placeholder: "Leer = TEC Station" })}
        ${textField("Notiz in der Seitenleiste", "brand.sidebar_note", cfg.brand.sidebar_note, { max: 160, placeholder: "z. B. Öffnungszeiten der Ausleihe" })}
      </div>`;

    const bannerFields = `
      ${checkField("Hinweisleiste anzeigen", "banner.enabled", b.enabled, "Erscheint oberhalb des Inhalts auf allen Seiten.")}
      <div class="form-grid form-grid--2">
        ${selectField("Ton", "banner.tone", b.tone, [["info", "Info"], ["warn", "Warnung"], ["success", "Erfolg"], ["crit", "Kritisch"]])}
        ${checkField("Ausblenden je Sitzung erlauben", "banner.dismissible", b.dismissible)}
      </div>
      ${textField("Text", "banner.text", b.text, { max: 240, textarea: true })}
      <div class="form-grid form-grid--2">
        ${textField("Link-Beschriftung (optional)", "banner.link_label", b.link_label, { max: 40, placeholder: "z. B. Zu den Tickets" })}
        ${textField("Link-Ziel", "banner.link_href", b.link_href, { max: 300, placeholder: "/tickets oder https://…" })}
      </div>`;

    const navFields = `
      <div class="field"><label>Navigationspunkte ausblenden</label>
        ${navItems.length
          ? `<div class="row" style="gap:10px 16px;flex-wrap:wrap">${navItems.map((item) => `<label class="check"><input type="checkbox" data-baukasten-hidden value="${esc(item.path)}" ${cfg.navigation.hidden.includes(item.path) ? "checked" : ""} /><span>${esc(item.label || item.path)} <span class="faint tiny">${esc(item.path)}</span></span></label>`).join("")}</div>`
          : `<div class="hint">Es wurden keine Navigationspunkte gefunden. Laden Sie die Seite neu und versuchen Sie es erneut.</div>`}
        <div class="hint">Ausgeblendete Punkte bleiben per Direktlink erreichbar. Der Baukasten selbst kann nicht ausgeblendet werden.</div>
      </div>
      <div class="field" style="margin-top:12px"><label>Eigene Links</label>
        <div class="hint">Bis zu 8 Links am Ende der Navigation. Interne Pfade wie <code>/tickets</code> oder vollständige <code>https://…</code>-Adressen.</div>
        <div class="baukasten-link-list" data-link-list>${cfg.navigation.links.map((link) => linkRowHtml(link)).join("")}</div>
        <div><button type="button" class="btn btn--soft btn--sm" data-link-add>${esc("Link hinzufügen")}</button></div>
      </div>`;

    const cssFields = textField("Eigenes CSS", "custom_css", cfg.custom_css, {
      max: MAX_CUSTOM_CSS,
      textarea: true,
      rows: 8,
      hint: "Wird als eigener Stilblock eingebunden (maximal 20.000 Zeichen). Nur für erfahrene Administration – bei Fehlern hilft Zurücksetzen.",
    });

    const actions = `<button type="button" class="btn btn--ghost btn--sm" data-reset>Zurücksetzen</button>
      <button type="button" class="btn btn--soft btn--sm" data-export>Exportieren</button>
      <button type="button" class="btn btn--soft btn--sm" data-import>Importieren</button>
      <input type="file" accept="application/json,.json" data-import-file hidden />
      <button type="button" class="btn btn--primary" data-save>Speichern</button>`;

    return `<div class="page">
      ${pageHead("Baukasten", "Farben, Texte, Navigation und Bausteine der Oberfläche festlegen. Gespeicherte Änderungen gelten für alle angemeldeten Konten.", actions)}
      <div class="note note--info"><div><b>Vorlagen:</b>
        <button type="button" class="btn btn--ghost btn--sm" data-preset="standard">Standard</button>
        <button type="button" class="btn btn--ghost btn--sm" data-preset="ocean">Ozean</button>
        <button type="button" class="btn btn--ghost btn--sm" data-preset="sunset">Abendrot</button>
        <button type="button" class="btn btn--ghost btn--sm" data-preset="contrast">Hoher Kontrast</button>
      </div></div>
      ${section("Status", "Anpassungen aktivieren oder vorübergehend abschalten.", checkField("Anpassungen aktiv", "enabled", cfg.enabled, "Wenn deaktiviert, bleibt die Konfiguration gespeichert, wird aber nicht angewendet."))}
      ${section("Farben & Form", "Akzentfarben, Hintergrund, Oberfläche, Schrift und Dichte. Leere Farbfelder nutzen die Werte aus Erscheinungsbild bzw. Standard.", themeFields)}
      ${section("Marke & Seitenleiste", "Titel und Notiz in der Seitenleiste.", brandFields)}
      ${section("Hinweisleiste", "Ankündigung oberhalb des Seiteninhalts.", bannerFields)}
      ${section("Navigation & eigene Links", "Navigationspunkte ausblenden und eigene Links ergänzen.", navFields)}
      ${section("Eigenes CSS", "Zusätzliche Gestaltung für die gesamte Oberfläche.", cssFields)}
      <div class="right"><button type="button" class="btn btn--primary" data-save>Speichern</button></div>
    </div>`;
  }

  const collectNav = () => {
    const items = [];
    if (typeof document === "undefined") return items;
    document.querySelectorAll("#main-nav .nav-link[data-nav-path]").forEach((link) => {
      const path = link.getAttribute("data-nav-path") || "";
      if (!path || path === "/plugins/baukasten" || items.some((item) => item.path === path)) return;
      items.push({ path, label: link.querySelector(".nav-label")?.textContent?.trim() || path });
    });
    return items;
  };

  const register = () => {
    host.registerPage({
      path: "/plugins/baukasten",
      title: "Baukasten",
      refreshOn: ["plugin:baukasten"],
      async load() {
        const data = await api.get("/config");
        config = normalizeConfig(data?.config);
        canManage = Boolean(data?.can_manage);
        applyAll();
        ensureNav();
        return {
          config: data?.config ?? config,
          can_manage: canManage,
          nav: collectNav(),
        };
      },
      render(data) {
        return renderPage(data);
      },
      mount(root, data, ctx = {}) {
        if (!data?.can_manage) return undefined;
        const q = (selector) => (typeof root.querySelector === "function" ? root.querySelector(selector) : null);
        const qa = (selector) => (typeof root.querySelectorAll === "function" ? [...root.querySelectorAll(selector)] : []);

        qa("[data-color-for]").forEach((picker) => {
          const key = picker.getAttribute("data-color-for");
          const input = q(`[data-k="${key}"]`);
          picker.addEventListener("input", () => {
            if (input) input.value = picker.value;
          });
          input?.addEventListener("input", () => {
            const parsed = cleanColor(input.value);
            if (parsed) picker.value = parsed;
          });
        });

        const linkList = q("[data-link-list]");
        const addLink = q("[data-link-add]");
        addLink?.addEventListener("click", () => {
          if (!linkList) return;
          if (qa("[data-link-row]").length >= MAX_LINKS) {
            host.toast(`Es sind höchstens ${MAX_LINKS} eigene Links möglich.`, "error");
            return;
          }
          linkList.insertAdjacentHTML("beforeend", linkRowHtml());
        });
        linkList?.addEventListener("click", (event) => {
          const button = event.target?.closest?.("[data-link-remove]");
          if (!button) return;
          button.closest("[data-link-row]")?.remove();
        });

        qa("[data-preset]").forEach((button) => {
          button.addEventListener("click", () => {
            const preset = PRESETS[button.getAttribute("data-preset")];
            if (!preset) return;
            Object.entries(preset).forEach(([name, value]) => {
              const input = q(`[data-k="theme.${name}"]`);
              if (!input) return;
              input.value = value;
              if (name === "accent" || name === "accent_soft" || name === "accent_2" || name === "background" || name === "surface" || name === "text") {
                const picker = q(`[data-color-for="theme.${name}"]`);
                if (picker && cleanColor(value)) picker.value = value;
              }
            });
            host.toast("Vorlage übernommen. Bitte zum Anwenden speichern.");
          });
        });

        qa("[data-save]").forEach((button) => {
          button.addEventListener("click", async () => {
            const payload = collectConfig(root);
            button.disabled = true;
            try {
              const result = await api.post("/config", { config: payload });
              config = normalizeConfig(result?.config ?? payload);
              canManage = true;
              applyAll();
              host.toast("Baukasten gespeichert");
              await ctx.refresh?.();
            } catch (error) {
              host.toast(error?.message || "Speichern fehlgeschlagen.", "error");
            } finally {
              button.disabled = false;
            }
          });
        });

        q("[data-reset]")?.addEventListener("click", async (event) => {
          const confirmFn = typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm.bind(window) : () => false;
          if (!confirmFn("Alle Anpassungen des Baukastens zurücksetzen?")) return;
          const button = event.currentTarget;
          button.disabled = true;
          try {
            const result = await api.post("/reset", {});
            config = normalizeConfig(result?.config);
            applyAll();
            setFormValues(root, config);
            host.toast("Baukasten zurückgesetzt");
            await ctx.refresh?.();
          } catch (error) {
            host.toast(error?.message || "Zurücksetzen fehlgeschlagen.", "error");
          } finally {
            button.disabled = false;
          }
        });

        q("[data-export]")?.addEventListener("click", () => {
          if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
          const blob = new Blob([JSON.stringify(collectConfig(root), null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = "baukasten.json";
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          host.toast("Konfiguration exportiert");
        });

        const fileInput = q("[data-import-file]");
        q("[data-import]")?.addEventListener("click", () => fileInput?.click());
        fileInput?.addEventListener("change", async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          try {
            const parsed = JSON.parse(await file.text());
            const imported = normalizeConfig(parsed?.config ?? parsed);
            setFormValues(root, imported);
            host.toast("Konfiguration importiert. Bitte prüfen und speichern.");
          } catch {
            host.toast("Die Datei enthält kein gültiges Baukasten-JSON.", "error");
          } finally {
            fileInput.value = "";
          }
        });

        return undefined;
      },
    });
  };

  const init = async () => {
    register();
    await refreshConfig();
    if (typeof window !== "undefined" && typeof document !== "undefined") {
      window.addEventListener("tec:data:changed", (event) => {
        if (event?.detail?.resource === "plugin:baukasten") refreshConfig();
      });
      if (typeof MutationObserver !== "undefined") {
        observer = new MutationObserver(() => {
          if (!applying) scheduleApply();
        });
        const start = () => {
          if (document.documentElement) observer.observe(document.documentElement, { childList: true, subtree: true });
        };
        if (document.documentElement) start();
        else document.addEventListener("DOMContentLoaded", start, { once: true });
      }
    }
  };

  return { init, refreshConfig, applyAll };
}

export default async function register(host) {
  const instance = configurePage(host);
  await instance.init();
}
