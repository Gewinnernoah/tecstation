/*
 * schul.cloud (Stashcat) notification channel for TEC Station.
 *
 * Delivery uses the Stashcat HTTP API and stores no passwords. Credentials
 * and the key passphrase are read from TEC_STASHCAT_PASSWORD and
 * TEC_STASHCAT_ENCRYPTION_PASSWORD at send time.
 */
import { createCipheriv, createPrivateKey, privateDecrypt, randomBytes, constants } from "node:crypto";

const STORE_KEY = "config";
const PASSWORD_ENV = "TEC_STASHCAT_PASSWORD";
const KEY_PASSPHRASE_ENV = "TEC_STASHCAT_ENCRYPTION_PASSWORD";
const LEVELS = ["info", "success", "warn", "crit"];
const DEFAULT_CONFIG = {
  enabled: false,
  min_level: "warn",
  base_url: "https://api.stashcat.com",
  email: "",
  channel_id: "",
  device_id: "tecstation",
  encrypted: true,
};
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_ID_PATTERN = /^[A-Za-z0-9._:@-]{1,160}$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const TEST_PAYLOAD = {
  kind: "test",
  title: "Testbenachrichtigung von TEC Station",
  body: "Wenn Sie diese Nachricht sehen, ist der Versand über schul.cloud korrekt konfiguriert.",
  level: "info",
  link: "",
};

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function secret(name) {
  const value = process.env[name];
  return typeof value === "string" && value.trim() ? value : "";
}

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

function baseUrlVal(value, strict) {
  if (value === undefined || value === null) return DEFAULT_CONFIG.base_url;
  if (typeof value !== "string") {
    if (strict) throw new Error("base_url muss eine Adresse sein.");
    return DEFAULT_CONFIG.base_url;
  }
  const text = value.trim().replace(/\/+$/, "");
  if (!text) {
    if (strict) throw new Error("base_url darf nicht leer sein.");
    return DEFAULT_CONFIG.base_url;
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    if (strict) throw new Error("base_url ist keine gültige Adresse.");
    return DEFAULT_CONFIG.base_url;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    if (strict) throw new Error("base_url darf keine Zugangsdaten, Parameter oder Anker enthalten.");
    return DEFAULT_CONFIG.base_url;
  }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname))) {
    if (strict) throw new Error("base_url muss mit https:// beginnen (http:// nur für localhost).");
    return DEFAULT_CONFIG.base_url;
  }
  return text;
}

/** Validate/normalize a stored configuration; strict mode throws on invalid input. */
export function normalizeConfig(input, strict = false) {
  if (strict && !isObject(input)) throw new Error("Konfiguration muss ein JSON-Objekt sein.");
  const raw = isObject(input) ? input : {};
  if (strict) {
    const unknown = Object.keys(raw).find((key) => !(key in DEFAULT_CONFIG));
    if (unknown) throw new Error(`Unbekanntes Feld „${unknown}“ in der Konfiguration.`);
  }
  const enabled = boolVal(raw.enabled, "enabled", strict, DEFAULT_CONFIG.enabled);
  let minLevel = DEFAULT_CONFIG.min_level;
  if (typeof raw.min_level === "string" && LEVELS.includes(raw.min_level)) minLevel = raw.min_level;
  else if (raw.min_level !== undefined && raw.min_level !== null && raw.min_level !== "" && strict) {
    throw new Error(`min_level muss einer dieser Werte sein: ${LEVELS.join(", ")}.`);
  }
  const baseUrl = baseUrlVal(raw.base_url, strict);
  const email = textVal(raw.email, "email", 254, strict);
  if (strict && email && !EMAIL_PATTERN.test(email)) throw new Error("email ist keine gültige E-Mail-Adresse.");
  const channelId = textVal(raw.channel_id, "channel_id", 160, strict);
  if (strict && channelId && !SAFE_ID_PATTERN.test(channelId)) {
    throw new Error("channel_id enthält unerlaubte Zeichen (erlaubt: Buchstaben, Ziffern, . _ : @ -).");
  }
  const deviceId = textVal(raw.device_id, "device_id", 80, strict, DEFAULT_CONFIG.device_id);
  if (strict && deviceId && !SAFE_ID_PATTERN.test(deviceId)) {
    throw new Error("device_id enthält unerlaubte Zeichen (erlaubt: Buchstaben, Ziffern, . _ : @ -).");
  }
  const encrypted = boolVal(raw.encrypted, "encrypted", strict, DEFAULT_CONFIG.encrypted);
  return {
    enabled,
    min_level: minLevel,
    base_url: baseUrl,
    email,
    channel_id: channelId,
    device_id: deviceId,
    encrypted,
  };
}

function missingSetup(cfg) {
  const missing = [];
  if (!cfg.base_url) missing.push("Stashcat-Adresse (base_url)");
  if (!cfg.email) missing.push("E-Mail-Adresse");
  if (!cfg.channel_id) missing.push("Kanal-ID (channel_id)");
  if (!cfg.device_id) missing.push("Geräte-ID (device_id)");
  if (!secret(PASSWORD_ENV)) missing.push(`Umgebungsvariable ${PASSWORD_ENV}`);
  if (cfg.encrypted && !secret(KEY_PASSPHRASE_ENV)) missing.push(`Umgebungsvariable ${KEY_PASSPHRASE_ENV}`);
  return missing;
}

function envStatus(cfg) {
  return {
    password_set: Boolean(secret(PASSWORD_ENV)),
    encryption_password_set: Boolean(secret(KEY_PASSPHRASE_ENV)),
    encryption_required: Boolean(cfg.encrypted),
  };
}

async function apiPost(cfg, path, fields = {}, clientKey = "") {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) body.set(key, String(value));
  if (clientKey) body.set("client_key", clientKey);
  body.set("device_id", cfg.device_id);
  let response;
  try {
    response = await fetch(`${cfg.base_url}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
        "user-agent": "TEC-Station/1.0",
      },
      body,
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    const reason = error?.name === "TimeoutError" ? "Zeitüberschreitung" : error?.message || "nicht erreichbar";
    throw new Error(`Stashcat ist ${reason}.`);
  }
  const rawText = await response.text();
  let json = null;
  try {
    json = rawText ? JSON.parse(rawText) : null;
  } catch {
    throw new Error(`Stashcat antwortet nicht mit JSON (HTTP ${response.status}).`);
  }
  const status = isObject(json) ? json.status : null;
  const statusValue = status && typeof status.value === "string" ? status.value.toUpperCase() : "";
  if (!response.ok || (statusValue && statusValue !== "OK")) {
    const message = (status && (status.message || status.value)) || `HTTP ${response.status}`;
    throw new Error(`Stashcat meldet: ${String(message).slice(0, 200)}`);
  }
  if (!isObject(json) || (status && status.value && statusValue !== "OK")) {
    throw new Error("Stashcat liefert eine unerwartete Antwort.");
  }
  return isObject(json.payload) ? json.payload : {};
}

function privateKeyPem(payload) {
  let value = payload?.keys?.private_key ?? payload?.private_key ?? payload?.key;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("-----BEGIN")) return trimmed;
    try {
      value = JSON.parse(trimmed);
    } catch {
      throw new Error("Privater Schlüssel hat ein unerwartetes Format.");
    }
  }
  if (isObject(value)) {
    return String(value.private ?? value.private_key ?? value.key ?? "").trim();
  }
  return "";
}

function channelKeyBase64(payload) {
  const channels = payload?.channels;
  const channel = Array.isArray(channels) ? channels[0] : channels ?? payload?.channel;
  return String(channel?.key ?? channel?.channel_key ?? "").trim();
}

function encryptMessageText(text, key) {
  if (![16, 24, 32].includes(key.length)) {
    throw new Error(`Unerwartete Kanalschlüssellänge (${key.length} Bytes).`);
  }
  const iv = randomBytes(16);
  const cipher = createCipheriv(`aes-${key.length * 8}-cbc`, key, iv);
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return { text: encrypted.toString("hex"), iv: iv.toString("hex") };
}

function messageText(payload) {
  const title = String(payload?.title || "TEC Station").replace(/\s+/g, " ").trim().slice(0, 200) || "TEC Station";
  const body = String(payload?.body || "").trim().slice(0, 3000);
  const link = String(payload?.link || "").trim().slice(0, 300);
  return [title, body, link ? `Details: ${link}` : ""].filter(Boolean).join("\n\n").slice(0, 4000);
}

async function sendMessage(cfg, payload) {
  const missing = missingSetup(cfg);
  if (missing.length) throw new Error(`Konfiguration unvollständig: ${missing.join(", ")}.`);
  const password = secret(PASSWORD_ENV);
  const login = await apiPost(cfg, "/auth/login", {
    email: cfg.email,
    password,
    app_name: "TEC Station",
    encrypted: "true",
    callable: "true",
  });
  const clientKey = String(login?.client_key ?? login?.clientKey ?? "").trim();
  if (!clientKey) throw new Error("Die Anmeldung bei Stashcat lieferte keinen client_key.");
  const fields = {
    target: "channel",
    channel_id: cfg.channel_id,
    files: "[]",
    url: "[]",
    verification: "",
    type: "text",
    is_forwarded: "false",
    encrypted: String(cfg.encrypted),
  };
  const text = messageText(payload);
  if (cfg.encrypted) {
    const passphrase = secret(KEY_PASSPHRASE_ENV);
    const keyPayload = await apiPost(cfg, "/security/get_private_key", {}, clientKey);
    const pem = privateKeyPem(keyPayload);
    if (!pem) throw new Error("Stashcat lieferte keinen privaten Schlüssel.");
    let privateKey;
    try {
      privateKey = createPrivateKey({ key: pem, passphrase });
    } catch {
      throw new Error(`Der private Schlüssel konnte nicht mit ${KEY_PASSPHRASE_ENV} entschlüsselt werden.`);
    }
    const info = await apiPost(cfg, "/channels/info", { channel_id: cfg.channel_id, without_members: "true" }, clientKey);
    const encryptedKey = channelKeyBase64(info);
    if (!encryptedKey) throw new Error("Stashcat lieferte keinen Kanalschlüssel.");
    let key;
    try {
      key = privateDecrypt(
        { key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha1" },
        Buffer.from(encryptedKey, "base64")
      );
    } catch {
      throw new Error("Der Kanalschlüssel konnte nicht entschlüsselt werden. Prüfen Sie das Verschlüsselungspasswort.");
    }
    const encrypted = encryptMessageText(text, key);
    fields.text = encrypted.text;
    fields.iv = encrypted.iv;
  } else {
    fields.text = text;
  }
  await apiPost(cfg, "/message/send", fields, clientKey);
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

  api.registerNotificationChannel({
    label: "schul.cloud (Stashcat)",
    isEnabled: () => {
      const cfg = readConfig();
      return cfg.enabled && missingSetup(cfg).length === 0;
    },
    minLevel: () => readConfig().min_level,
    target: () => {
      const cfg = readConfig();
      return cfg.channel_id ? `${cfg.email || "schul.cloud"}:${cfg.channel_id}` : null;
    },
    warning: () => {
      const cfg = readConfig();
      if (!cfg.enabled) return null;
      const missing = missingSetup(cfg);
      return missing.length ? `Aktiviert, aber unvollständig: ${missing.join(", ")}.` : null;
    },
    send: async (payload) => {
      await sendMessage(readConfig(), payload);
    },
  });

  api.get("/config", (ctx) => {
    if (!canManage(ctx)) return fail(ctx, 403, "Nur die Administration darf schul.cloud konfigurieren.");
    const config = readConfig();
    return ctx.json({
      config,
      defaults: defaults(),
      env: envStatus(config),
      can_manage: true,
    });
  });

  api.post("/config", async (ctx) => {
    if (!canManage(ctx)) return fail(ctx, 403, "Nur die Administration darf schul.cloud konfigurieren.");
    const body = await ctx.body();
    try {
      const raw = isObject(body) && "config" in body ? body.config : body;
      const config = normalizeConfig(raw, true);
      if (config.enabled) {
        const missing = missingSetup(config);
        if (missing.length) throw new Error(`Zum Aktivieren fehlt noch: ${missing.join(", ")}.`);
      }
      api.store.set(STORE_KEY, config);
      api.changed();
      api.log("info", "schul.cloud configuration saved", { by: ctx.user.username, enabled: config.enabled });
      return ctx.json({
        ok: true,
        config,
        defaults: defaults(),
        env: envStatus(config),
        can_manage: true,
      });
    } catch (error) {
      return fail(ctx, 400, error?.message || "Ungültige Konfiguration.");
    }
  });

  api.post("/test", async (ctx) => {
    if (!canManage(ctx)) return fail(ctx, 403, "Nur die Administration darf schul.cloud konfigurieren.");
    const config = readConfig();
    const missing = missingSetup(config);
    if (missing.length) return fail(ctx, 400, `Konfiguration unvollständig: ${missing.join(", ")}.`);
    try {
      await sendMessage(config, TEST_PAYLOAD);
      api.log("info", "schul.cloud test message sent", { by: ctx.user.username, channel_id: config.channel_id });
      return ctx.json({ ok: true, message: "Testnachricht wurde an schul.cloud gesendet." });
    } catch (error) {
      const message = String(error?.message || error).slice(0, 300);
      api.log("warn", "schul.cloud test message failed", { by: ctx.user.username, error: message });
      return fail(ctx, 502, `Versand über schul.cloud fehlgeschlagen: ${message}`);
    }
  });
}
