/*
 * E-mail notification channel for TEC Station.
 *
 * Delivery uses SMTP. Passwords are never stored: the SMTP password comes
 * from TEC_SMTP_PASSWORD (or TEC_SMTP_PASS) at send time.
 */
import { randomUUID } from "node:crypto";
import { connect as netConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";

const STORE_KEY = "config";
const PASSWORD_ENVS = ["TEC_SMTP_PASSWORD", "TEC_SMTP_PASS"];
const LEVELS = ["info", "success", "warn", "crit"];
const MAX_RECIPIENTS = 10;
const DEFAULT_CONFIG = {
  enabled: false,
  min_level: "warn",
  smtp_host: "",
  smtp_port: 587,
  smtp_secure: false,
  smtp_user: "",
  smtp_from: "",
  email_to: "",
};
const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const HOST_PATTERN = /^[A-Za-z0-9.:_\-\[\]]{1,254}$/;
const TEST_PAYLOAD = {
  kind: "test",
  title: "Testbenachrichtigung von TEC Station",
  body: "Wenn Sie diese Nachricht sehen, ist der E-Mail-Versand korrekt konfiguriert.",
  level: "info",
  link: "",
};

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function smtpPassword() {
  for (const name of PASSWORD_ENVS) {
    const value = process.env[name];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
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

function portVal(value, strict) {
  if (value === undefined || value === null || value === "") return DEFAULT_CONFIG.smtp_port;
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isInteger(number) || number < 1 || number > 65535) {
    if (strict) throw new Error("smtp_port muss eine ganze Zahl von 1 bis 65535 sein.");
    return DEFAULT_CONFIG.smtp_port;
  }
  return number;
}

function parseRecipients(value, strict) {
  if (value === undefined || value === null) return [];
  if (typeof value !== "string") {
    if (strict) throw new Error("email_to muss ein Text sein.");
    return [];
  }
  const raw = value.trim();
  if (raw.length > 2540) {
    if (strict) throw new Error("email_to darf höchstens 2540 Zeichen lang sein.");
  }
  const parts = raw
    .slice(0, 2540)
    .split(/[,;\r\n]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const recipients = [];
  const seen = new Set();
  for (const part of parts) {
    if (part.length > 254) {
      if (strict) throw new Error("Eine E-Mail-Adresse darf höchstens 254 Zeichen lang sein.");
      continue;
    }
    if (!EMAIL_PATTERN.test(part)) {
      if (strict) throw new Error(`Ungültige E-Mail-Adresse: ${part.slice(0, 80)}`);
      continue;
    }
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    recipients.push(part);
  }
  if (recipients.length > MAX_RECIPIENTS) {
    if (strict) throw new Error(`email_to darf höchstens ${MAX_RECIPIENTS} Empfänger enthalten.`);
    return recipients.slice(0, MAX_RECIPIENTS);
  }
  return recipients;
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
  const smtpHost = textVal(raw.smtp_host, "smtp_host", 254, strict);
  if (smtpHost && !HOST_PATTERN.test(smtpHost)) {
    if (strict) throw new Error("smtp_host ist kein gültiger Servername (ohne Protokoll, Pfad oder Leerzeichen).");
  }
  const smtpPort = portVal(raw.smtp_port, strict);
  const smtpSecure = boolVal(raw.smtp_secure, "smtp_secure", strict, DEFAULT_CONFIG.smtp_secure);
  const smtpUser = textVal(raw.smtp_user, "smtp_user", 254, strict).replace(/[\r\n]+/g, "");
  const smtpFrom = textVal(raw.smtp_from, "smtp_from", 254, strict);
  if (smtpFrom && !EMAIL_PATTERN.test(smtpFrom)) {
    if (strict) throw new Error("smtp_from ist keine gültige E-Mail-Adresse.");
  }
  const recipients = parseRecipients(raw.email_to, strict);
  return {
    enabled,
    min_level: minLevel,
    smtp_host: smtpHost && HOST_PATTERN.test(smtpHost) ? smtpHost : "",
    smtp_port: smtpPort,
    smtp_secure: smtpSecure,
    smtp_user: smtpUser,
    smtp_from: smtpFrom && EMAIL_PATTERN.test(smtpFrom) ? smtpFrom : "",
    email_to: recipients.join(", "),
  };
}

function missingSetup(cfg) {
  const missing = [];
  if (!cfg.smtp_host) missing.push("SMTP-Server (smtp_host)");
  if (!parseRecipients(cfg.email_to, false).length) missing.push("E-Mail-Empfänger (email_to)");
  if (cfg.smtp_user && !smtpPassword()) missing.push(`Umgebungsvariable ${PASSWORD_ENVS[0]}`);
  return missing;
}

function envStatus() {
  return {
    password_set: Boolean(smtpPassword()),
  };
}

class SmtpSession {
  constructor(socket) {
    this.socket = socket;
    this.buffer = "";
    this.responses = [];
    this.waiters = [];
    this.failure = null;
    this.expectedCode = null;
    this.collected = [];
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => this.onData(chunk));
    socket.on("error", (error) => this.fail(error instanceof Error ? error : new Error(String(error))));
    socket.on("close", () => this.fail(new Error("SMTP-Verbindung wurde geschlossen.")));
  }

  fail(error) {
    this.failure = error;
    while (this.waiters.length) this.waiters.shift()?.reject(error);
  }

  onData(chunk) {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    for (const line of lines) {
      // Keep multiline state on the session so a response split across TCP
      // chunks does not lose continuation lines such as STARTTLS.
      if (this.expectedCode === null) {
        this.expectedCode = Number(line.slice(0, 3)) || 0;
        this.collected = [];
      }
      this.collected.push(line);
      // A continuation line has '-' at position 3; the final line has a space.
      if (line.length < 4 || line[3] !== "-") {
        const response = { code: this.expectedCode, text: this.collected.join("\n"), lines: this.collected };
        this.expectedCode = null;
        this.collected = [];
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(response);
        else this.responses.push(response);
      }
    }
  }

  waitResponse() {
    if (this.failure) return Promise.reject(this.failure);
    const queued = this.responses.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      this.waiters.push(waiter);
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error("SMTP-Zeitüberschreitung."));
      }, 10000);
      timer.unref?.();
    });
  }

  async command(line, accepted) {
    this.socket.write(`${line}\r\n`);
    const response = await this.waitResponse();
    if (!accepted.includes(response.code)) {
      throw new Error(`SMTP-Fehler bei ${line.split(" ")[0]}: ${response.text.slice(0, 160)}`);
    }
    return response;
  }

  close() {
    try {
      this.socket.destroy();
    } catch {
      /* already closed */
    }
  }
}

function connectSmtp(host, port, secure, servername) {
  return new Promise((resolve, reject) => {
    const socket = secure
      ? tlsConnect({ host, port, servername: servername || host })
      : netConnect({ host, port });
    const event = secure ? "secureConnect" : "connect";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("SMTP-Verbindung hat zu lange gedauert."));
    }, 10000);
    timer.unref?.();
    socket.once(event, () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function upgradeStartTls(socket, host) {
  return new Promise((resolve, reject) => {
    const tlsSocket = tlsConnect({ socket, servername: host });
    const timer = setTimeout(() => {
      tlsSocket.destroy();
      reject(new Error("STARTTLS hat zu lange gedauert."));
    }, 10000);
    timer.unref?.();
    tlsSocket.once("secureConnect", () => {
      clearTimeout(timer);
      resolve(tlsSocket);
    });
    tlsSocket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function encodeHeader(value) {
  const clean = String(value ?? "").replace(/[\r\n]+/g, " ").trim() || "TEC Station";
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function mailBody(payload, from, recipients) {
  const subject = encodeHeader(String(payload?.title || "TEC Station"));
  const text = `${payload?.title || ""}\r\n\r\n${payload?.body || ""}${payload?.link ? `\r\n\r\nLink: ${payload.link}` : ""}\r\n`;
  const encoded = Buffer.from(text, "utf8")
    .toString("base64")
    .replace(/(.{76})/g, "$1\r\n");
  return [
    `From: <${from}>`,
    `To: ${recipients.map((address) => `<${address}>`).join(", ")}`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@tecstation.local>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    encoded,
  ].join("\r\n");
}

async function sendEmail(cfg, payload, target = "") {
  const host = cfg.smtp_host;
  if (!host) throw new Error("SMTP-Server ist nicht konfiguriert.");
  const recipients = parseRecipients(target || cfg.email_to, false);
  if (!recipients.length) throw new Error("Keine gültige E-Mail-Empfängeradresse konfiguriert.");
  const port = cfg.smtp_port || 587;
  const secure = Boolean(cfg.smtp_secure);
  const user = cfg.smtp_user;
  const password = smtpPassword();
  if (user && !password) throw new Error(`SMTP-Passwort fehlt in ${PASSWORD_ENVS[0]}.`);
  const from = cfg.smtp_from || user || "tecstation@localhost";

  let socket = await connectSmtp(host, port, secure);
  let session = new SmtpSession(socket);
  try {
    const greeting = await session.waitResponse();
    if (greeting.code !== 220) throw new Error(`SMTP-Begrüßung fehlgeschlagen: ${greeting.text.slice(0, 120)}`);
    let ehlo = await session.command("EHLO tecstation.local", [250]);
    if (!secure && /\bSTARTTLS\b/i.test(ehlo.text)) {
      await session.command("STARTTLS", [220]);
      const plainSocket = session.socket;
      plainSocket.removeAllListeners("data");
      plainSocket.removeAllListeners("error");
      plainSocket.removeAllListeners("close");
      socket = await upgradeStartTls(plainSocket, host);
      session = new SmtpSession(socket);
      ehlo = await session.command("EHLO tecstation.local", [250]);
    }
    if (user) {
      await session.command("AUTH LOGIN", [334]);
      await session.command(Buffer.from(user, "utf8").toString("base64"), [334]);
      await session.command(Buffer.from(password, "utf8").toString("base64"), [235]);
    }
    await session.command(`MAIL FROM:<${from}>`, [250]);
    for (const recipient of recipients) {
      await session.command(`RCPT TO:<${recipient}>`, [250, 251]);
    }
    await session.command("DATA", [354]);
    const message = mailBody(payload, from, recipients);
    const dotStuffed = message
      .split(/\r?\n/)
      .map((line) => (line.startsWith(".") ? `.${line}` : line))
      .join("\r\n");
    socket.write(`${dotStuffed}\r\n.\r\n`);
    const accepted = await session.waitResponse();
    if (accepted.code !== 250) throw new Error(`SMTP hat die Nachricht abgelehnt: ${accepted.text.slice(0, 160)}`);
    await session.command("QUIT", [221]).catch(() => {});
  } finally {
    session.close();
  }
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
    label: "E-Mail",
    isEnabled: () => {
      const cfg = readConfig();
      return cfg.enabled && missingSetup(cfg).length === 0;
    },
    minLevel: () => readConfig().min_level,
    target: () => parseRecipients(readConfig().email_to, false).join(", ") || null,
    warning: () => {
      const cfg = readConfig();
      if (!cfg.enabled) return null;
      const missing = missingSetup(cfg);
      return missing.length ? `Aktiviert, aber unvollständig: ${missing.join(", ")}.` : null;
    },
    send: async (payload, target) => {
      await sendEmail(readConfig(), payload, target || "");
    },
  });

  api.get("/config", (ctx) => {
    if (!canManage(ctx)) return fail(ctx, 403, "Nur die Administration darf den E-Mail-Versand konfigurieren.");
    const config = readConfig();
    return ctx.json({
      config,
      defaults: defaults(),
      env: envStatus(),
      can_manage: true,
    });
  });

  api.post("/config", async (ctx) => {
    if (!canManage(ctx)) return fail(ctx, 403, "Nur die Administration darf den E-Mail-Versand konfigurieren.");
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
      api.log("info", "e-mail notification configuration saved", { by: ctx.user.username, enabled: config.enabled });
      return ctx.json({
        ok: true,
        config,
        defaults: defaults(),
        env: envStatus(),
        can_manage: true,
      });
    } catch (error) {
      return fail(ctx, 400, error?.message || "Ungültige Konfiguration.");
    }
  });

  api.post("/test", async (ctx) => {
    if (!canManage(ctx)) return fail(ctx, 403, "Nur die Administration darf den E-Mail-Versand konfigurieren.");
    const config = readConfig();
    const missing = missingSetup(config);
    if (missing.length) return fail(ctx, 400, `Konfiguration unvollständig: ${missing.join(", ")}.`);
    try {
      await sendEmail(config, TEST_PAYLOAD);
      api.log("info", "e-mail test message sent", { by: ctx.user.username });
      return ctx.json({ ok: true, message: "Testnachricht wurde per E-Mail versendet." });
    } catch (error) {
      const message = String(error?.message || error).slice(0, 300);
      api.log("warn", "e-mail test message failed", { by: ctx.user.username, error: message });
      return fail(ctx, 502, `E-Mail-Versand fehlgeschlagen: ${message}`);
    }
  });
}
