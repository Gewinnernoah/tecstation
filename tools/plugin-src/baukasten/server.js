const STORE_KEY = "config";
const MAX_CUSTOM_CSS = 20000;
const MAX_LINKS = 8;
const MAX_HIDDEN = 60;

const RADIUS_VALUES = ["default", "sharp", "soft", "round", "pill"];
const FONT_VALUES = ["default", "system", "serif", "rounded", "mono"];
const FONT_SIZE_VALUES = ["default", "compact", "large", "xlarge"];
const DENSITY_VALUES = ["default", "compact", "spacious"];
const SIDEBAR_VALUES = ["default", "narrow", "wide"];
const TONE_VALUES = ["info", "warn", "success", "crit"];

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
  brand: {
    title: "",
    sidebar_note: "",
  },
  banner: {
    enabled: false,
    tone: "info",
    text: "",
    link_label: "",
    link_href: "",
    dismissible: true,
  },
  navigation: {
    hidden: [],
    links: [],
  },
  custom_css: "",
};

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function textVal(value, path, max, strict, fallback = "") {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string") {
    if (strict) throw new Error(`${path} muss ein Text sein.`);
    return fallback;
  }
  const text = value.trim();
  if (text.length > max) {
    if (strict) throw new Error(`${path} darf höchstens ${max} Zeichen lang sein.`);
    return text.slice(0, max);
  }
  return text;
}

function boolVal(value, path, strict, fallback) {
  if (typeof value === "boolean") return value;
  if (value === undefined || value === null) return fallback;
  if (strict) throw new Error(`${path} muss true oder false sein.`);
  return fallback;
}

function enumVal(value, path, allowed, strict, fallback) {
  if (typeof value === "string" && allowed.includes(value)) return value;
  if (value === undefined || value === null || value === "") return fallback;
  if (strict) throw new Error(`${path} muss einer dieser Werte sein: ${allowed.join(", ")}.`);
  return fallback;
}

function colorVal(value, path, strict) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") {
    if (strict) throw new Error(`${path} muss eine Hex-Farbe wie #1f5c43 sein oder leer.`);
    return "";
  }
  let text = value.trim().toLowerCase();
  if (!text) return "";
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(text)) {
    if (strict) throw new Error(`${path} muss eine Hex-Farbe wie #1f5c43 sein oder leer.`);
    return "";
  }
  if (text.length === 4) text = `#${[...text.slice(1)].map((char) => char + char).join("")}`;
  return text;
}

function safeHref(value, path, strict, required = false) {
  const text = textVal(value, path, 300, strict);
  if (!text) {
    if (required && strict) throw new Error(`${path} darf nicht leer sein.`);
    return "";
  }
  if (text.startsWith("/") && !text.startsWith("//") && /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/.test(text) && !/\s/.test(text)) return text;
  try {
    const parsed = new URL(text);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return text;
  } catch {
    /* invalid URL */
  }
  if (strict) throw new Error(`${path} muss ein interner Pfad wie /tickets oder eine http(s)-Adresse sein.`);
  return "";
}

function navPathVal(value, path, strict, index) {
  if (typeof value !== "string") {
    if (strict) throw new Error(`${path}[${index}] muss ein Pfad sein.`);
    return "";
  }
  const text = value.trim();
  if (!/^\/[A-Za-z0-9][A-Za-z0-9/_:-]*$/.test(text) || text.length > 160 || text.includes("..")) {
    if (strict) throw new Error(`${path}[${index}] ist kein gültiger Navigationspfad.`);
    return "";
  }
  return text;
}

/** Validate/normalize a full configuration; strict mode throws on invalid input. */
export function normalizeConfig(input, strict = false) {
  if (strict && !isObject(input)) throw new Error("Konfiguration muss ein JSON-Objekt sein.");
  const raw = isObject(input) ? input : {};
  if (strict) {
    const unknown = Object.keys(raw).find((key) => !(key in DEFAULT_CONFIG));
    if (unknown) throw new Error(`Unbekanntes Feld „${unknown}“ in der Konfiguration.`);
  }
  const themeRaw = isObject(raw.theme) ? raw.theme : {};
  const brandRaw = isObject(raw.brand) ? raw.brand : {};
  const bannerRaw = isObject(raw.banner) ? raw.banner : {};
  const navRaw = isObject(raw.navigation) ? raw.navigation : {};

  const hidden = [];
  if (Array.isArray(navRaw.hidden)) {
    navRaw.hidden.forEach((entry, index) => {
      const path = navPathVal(entry, "navigation.hidden", strict, index);
      if (path && path !== "/plugins/baukasten" && !hidden.includes(path) && hidden.length < MAX_HIDDEN) hidden.push(path);
    });
  } else if (navRaw.hidden !== undefined && strict) {
    throw new Error("navigation.hidden muss eine Liste sein.");
  }

  const links = [];
  if (Array.isArray(navRaw.links)) {
    navRaw.links.forEach((entry, index) => {
      const itemPath = `navigation.links[${index}]`;
      if (!isObject(entry)) {
        if (strict) throw new Error(`${itemPath} muss ein Objekt sein.`);
        return;
      }
      const label = textVal(entry.label, `${itemPath}.label`, 40, strict);
      const rawHref = entry.href;
      const hasAny = Boolean(label) || (typeof rawHref === "string" && rawHref.trim() !== "");
      if (!hasAny) return;
      if (links.length >= MAX_LINKS) {
        if (strict) throw new Error(`navigation.links darf höchstens ${MAX_LINKS} Einträge enthalten.`);
        return;
      }
      if (!label) {
        if (strict) throw new Error(`${itemPath}.label darf nicht leer sein.`);
        return;
      }
      const href = safeHref(rawHref, `${itemPath}.href`, strict, true);
      if (!href) return;
      links.push({ label, href });
    });
  } else if (navRaw.links !== undefined && strict) {
    throw new Error("navigation.links muss eine Liste sein.");
  }

  const customCssRaw = raw.custom_css;
  let customCss = "";
  if (typeof customCssRaw === "string") {
    if (customCssRaw.length > MAX_CUSTOM_CSS) {
      if (strict) throw new Error(`custom_css darf höchstens ${MAX_CUSTOM_CSS} Zeichen lang sein.`);
      customCss = customCssRaw.slice(0, MAX_CUSTOM_CSS);
    } else {
      customCss = customCssRaw;
    }
  } else if (customCssRaw !== undefined && customCssRaw !== null && strict) {
    throw new Error("custom_css muss ein Text sein.");
  }

  return {
    enabled: boolVal(raw.enabled, "enabled", strict, DEFAULT_CONFIG.enabled),
    theme: {
      accent: colorVal(themeRaw.accent, "theme.accent", strict),
      accent_soft: colorVal(themeRaw.accent_soft, "theme.accent_soft", strict),
      accent_2: colorVal(themeRaw.accent_2, "theme.accent_2", strict),
      background: colorVal(themeRaw.background, "theme.background", strict),
      surface: colorVal(themeRaw.surface, "theme.surface", strict),
      text: colorVal(themeRaw.text, "theme.text", strict),
      radius: enumVal(themeRaw.radius, "theme.radius", RADIUS_VALUES, strict, DEFAULT_CONFIG.theme.radius),
      font: enumVal(themeRaw.font, "theme.font", FONT_VALUES, strict, DEFAULT_CONFIG.theme.font),
      font_size: enumVal(themeRaw.font_size, "theme.font_size", FONT_SIZE_VALUES, strict, DEFAULT_CONFIG.theme.font_size),
      density: enumVal(themeRaw.density, "theme.density", DENSITY_VALUES, strict, DEFAULT_CONFIG.theme.density),
      sidebar: enumVal(themeRaw.sidebar, "theme.sidebar", SIDEBAR_VALUES, strict, DEFAULT_CONFIG.theme.sidebar),
    },
    brand: {
      title: textVal(brandRaw.title, "brand.title", 60, strict),
      sidebar_note: textVal(brandRaw.sidebar_note, "brand.sidebar_note", 160, strict),
    },
    banner: {
      enabled: boolVal(bannerRaw.enabled, "banner.enabled", strict, DEFAULT_CONFIG.banner.enabled),
      tone: enumVal(bannerRaw.tone, "banner.tone", TONE_VALUES, strict, DEFAULT_CONFIG.banner.tone),
      text: textVal(bannerRaw.text, "banner.text", 240, strict),
      link_label: textVal(bannerRaw.link_label, "banner.link_label", 40, strict),
      link_href: safeHref(bannerRaw.link_href, "banner.link_href", strict),
      dismissible: boolVal(bannerRaw.dismissible, "banner.dismissible", strict, DEFAULT_CONFIG.banner.dismissible),
    },
    navigation: { hidden, links },
    custom_css: customCss,
  };
}

export default function activate(api) {
  const fail = (ctx, status, error) => ctx.json({ error }, status);
  const canManage = (ctx) => api.can(ctx.user, "settings.manage");
  const defaults = () => normalizeConfig({});
  const readConfig = () => {
    try {
      return normalizeConfig(api.store.get(STORE_KEY, {}));
    } catch {
      return defaults();
    }
  };

  api.get("/config", (ctx) =>
    ctx.json({
      config: readConfig(),
      defaults: defaults(),
      can_manage: canManage(ctx),
    })
  );

  api.post("/config", async (ctx) => {
    if (!canManage(ctx)) return fail(ctx, 403, "Nur die Administration darf den Baukasten ändern.");
    const body = await ctx.body();
    try {
      const raw = isObject(body) && "config" in body ? body.config : body;
      const config = normalizeConfig(raw, true);
      api.store.set(STORE_KEY, config);
      api.changed();
      api.log("info", "customization saved", { by: ctx.user.username });
      return ctx.json({ ok: true, config, defaults: defaults(), can_manage: true });
    } catch (error) {
      return fail(ctx, 400, error?.message || "Ungültige Konfiguration.");
    }
  });

  api.post("/reset", (ctx) => {
    if (!canManage(ctx)) return fail(ctx, 403, "Nur die Administration darf den Baukasten ändern.");
    api.store.delete(STORE_KEY);
    api.changed();
    api.log("info", "customization reset", { by: ctx.user.username });
    return ctx.json({ ok: true, config: defaults(), defaults: defaults(), can_manage: true });
  });
}
