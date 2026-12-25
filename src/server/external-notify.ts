import { connect as netConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { getSetting, now, q, uid } from "./db";
import { getPluginNotificationChannel, pluginNotificationChannels } from "./plugin-notify";
import { notificationAllowed, quietHoursActive, resolveChannelRule, type NotificationChannelRule } from "./notification-rules";
import { bad } from "./http";
import { log } from "./logger";

type ExternalRow = {
  id: string;
  notification_id: string | null;
  channel: string;
  target: string | null;
  payload: string;
  status: string;
  attempts: number;
  error: string | null;
  created_at: number;
  sent_at: number | null;
};

function webhookBody(payload: any) {
  const title = String(payload?.title || "TEC Station");
  const body = String(payload?.body || "");
  return {
    text: body ? `${title}\n${body}` : title,
    content: body ? `${title}\n${body}` : title,
    ...payload,
  };
}

async function sendWebhook(target: string, payload: any) {
  const url = new URL(target);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Webhook-URL muss mit http:// oder https:// beginnen.");
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "TEC-Station" },
    body: JSON.stringify(webhookBody(payload)),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Webhook antwortet mit HTTP ${response.status}.`);
  // Drain the response so the connection can be reused.
  await response.arrayBuffer().catch(() => {});
}

class SmtpSession {
  private buffer = "";
  private responses: { code: number; text: string; lines: string[] }[] = [];
  private waiters: { resolve: (value: { code: number; text: string; lines: string[] }) => void; reject: (error: Error) => void }[] = [];
  private failure: Error | null = null;
  private expectedCode: number | null = null;
  private collected: string[] = [];

  constructor(public socket: Socket) {
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => this.onData(chunk));
    socket.on("error", (error) => this.fail(error instanceof Error ? error : new Error(String(error))));
    socket.on("close", () => this.fail(new Error("SMTP-Verbindung wurde geschlossen.")));
  }

  private fail(error: Error) {
    this.failure = error;
    while (this.waiters.length) this.waiters.shift()?.reject(error);
  }

  private onData(chunk: string) {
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

  waitResponse(): Promise<{ code: number; text: string; lines: string[] }> {
    if (this.failure) return Promise.reject(this.failure);
    const queued = this.responses.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((entry) => entry.resolve === resolve);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error("SMTP-Zeitüberschreitung."));
      }, 10000);
      (timer as any).unref?.();
    });
  }

  async command(line: string, accepted: number[]): Promise<{ code: number; text: string }> {
    this.socket.write(`${line}\r\n`);
    const response = await this.waitResponse();
    if (!accepted.includes(response.code)) throw new Error(`SMTP-Fehler bei ${line.split(" ")[0]}: ${response.text.slice(0, 160)}`);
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

function connectSmtp(host: string, port: number, secure: boolean, servername?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = secure
      ? tlsConnect({ host, port, servername: servername || host })
      : netConnect({ host, port });
    const event = secure ? "secureConnect" : "connect";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("SMTP-Verbindung hat zu lange gedauert."));
    }, 10000);
    (timer as any).unref?.();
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

function upgradeStartTls(socket: Socket, host: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const tlsSocket = tlsConnect({ socket, servername: host });
    const timer = setTimeout(() => {
      tlsSocket.destroy();
      reject(new Error("STARTTLS hat zu lange gedauert."));
    }, 10000);
    (timer as any).unref?.();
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

function encodeHeader(value: string) {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function mailBody(payload: any, from: string, to: string) {
  const subject = encodeHeader(String(payload?.title || "TEC Station"));
  const text = `${payload?.title || ""}\r\n\r\n${payload?.body || ""}${payload?.link ? `\r\n\r\nLink: ${payload.link}` : ""}\r\n`;
  const encoded = Buffer.from(text, "utf8")
    .toString("base64")
    .replace(/(.{76})/g, "$1\r\n");
  return [
    `From: <${from}>`,
    `To: <${to}>`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${uid()}@tecstation.local>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    encoded,
  ].join("\r\n");
}

async function sendEmail(target: string, payload: any) {
  const settings = getSetting("notifications") || {};
  const host = String(settings.smtp_host || "").trim();
  if (!host) throw new Error("SMTP-Server ist nicht konfiguriert.");
  const port = Math.max(1, Math.min(65535, Number(settings.smtp_port) || 587));
  const secure = Boolean(settings.smtp_secure);
  const user = String(settings.smtp_user || "").trim();
  const password = process.env.TEC_SMTP_PASSWORD || process.env.TEC_SMTP_PASS || "";
  const from = String(settings.smtp_from || user || "tecstation@localhost").trim();
  const to = String(target || settings.email_to || "").trim();
  if (!to) throw new Error("Keine E-Mail-Empfängeradresse konfiguriert.");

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
    if (user && password) {
      await session.command("AUTH LOGIN", [334]);
      await session.command(Buffer.from(user, "utf8").toString("base64"), [334]);
      await session.command(Buffer.from(password, "utf8").toString("base64"), [235]);
    }
    await session.command(`MAIL FROM:<${from}>`, [250]);
    await session.command(`RCPT TO:<${to}>`, [250, 251]);
    await session.command("DATA", [354]);
    const message = mailBody(payload, from, to);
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

async function deliver(row: ExternalRow) {
  const payload = JSON.parse(row.payload || "{}");
  if (row.channel === "webhook") {
    if (!row.target) throw new Error("Webhook-URL fehlt.");
    await sendWebhook(row.target, payload);
    return;
  }
  if (row.channel === "email") {
    await sendEmail(row.target || "", payload);
    return;
  }
  if (row.channel.startsWith("plugin:")) {
    const id = row.channel.slice("plugin:".length);
    const channel = getPluginNotificationChannel(id);
    if (!channel) throw new Error(`Die Erweiterung für den Versandkanal „${id}“ ist nicht aktiv.`);
    await channel.send(payload, row.target || "");
    return;
  }
  throw new Error(`Unbekannter Versandkanal: ${row.channel}`);
}

export type ExternalDeliveryResult = { sent: number; failed: number; pending: number; errors: string[] };

export type ExternalNotificationQueueItem = {
  id: string;
  channel: string;
  target: string | null;
  status: string;
  attempts: number;
  error: string | null;
  created_at: number;
  sent_at: number | null;
  title: string;
  kind: string;
  level: string;
  can_retry: boolean;
};

export type ExternalNotificationQueue = {
  counts: { pending: number; failed: number; sent: number; filtered: number };
  deliveries: ExternalNotificationQueueItem[];
  page: {
    limit: number;
    offset: number;
    unresolved_total: number;
    has_more: boolean;
    next_offset: number;
    history: boolean;
  };
};

export type ExternalRetryResult = {
  ok: boolean;
  error: string | null;
  delivery: ExternalNotificationQueueItem;
};

// Short in-memory backoff so a temporary webhook/SMTP outage does not burn
// all attempts inside 90 seconds. Attempt numbers survive restarts in the outbox.
const retryAfter = new Map<string, { attempts: number; at: number }>();
const retryDelaysMs = [0, 2 * 60000, 5 * 60000];

// Scheduler sweeps are serialized among themselves. Manual retries only lock
// their own failed row so they never wait behind a slow delivery batch.
let externalProcessTail: Promise<void> = Promise.resolve();
function withExternalProcessLock<T>(task: () => Promise<T>): Promise<T> {
  const run = externalProcessTail.then(task, task);
  externalProcessTail = run.then(() => undefined, () => undefined);
  return run;
}
const activeRetries = new Set<string>();

type PendingEntry = { row: ExternalRow; payload: any };

type DeliveryAttemptOutcome = { ok: boolean; error: string | null; attempts: number; at: number };

function parsePayload(row: ExternalRow): any {
  try {
    const parsed = JSON.parse(row.payload || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function channelLabel(channel: string): string {
  if (channel === "webhook") return "Webhook";
  if (channel === "email") return "E-Mail";
  if (channel.startsWith("plugin:")) return `Erweiterung ${channel.slice("plugin:".length)}`;
  return channel || "Unbekannt";
}

function displayTarget(channel: string, target: string | null | undefined): string | null {
  const raw = String(target || "").trim();
  if (!raw) return null;
  if (channel === "webhook") {
    try {
      const url = new URL(raw);
      const hasPath = url.pathname && url.pathname !== "/";
      // Webhook paths often contain secret tokens; keep only protocol and host.
      return `${url.protocol}//${url.host}${hasPath ? "/…" : ""}`;
    } catch {
      return "Webhook";
    }
  }
  return raw.length > 200 ? `${raw.slice(0, 197)}…` : raw;
}

function presentExternalNotification(row: ExternalRow): ExternalNotificationQueueItem {
  const payload = parsePayload(row);
  return {
    id: row.id,
    channel: row.channel,
    target: displayTarget(row.channel, row.target),
    status: row.status,
    attempts: Number(row.attempts || 0),
    error: row.error || null,
    created_at: Number(row.created_at || 0),
    sent_at: row.sent_at ? Number(row.sent_at) : null,
    title: String(payload.title || "Benachrichtigung").slice(0, 200),
    kind: String(payload.kind || "").slice(0, 100),
    level: String(payload.level || "info").slice(0, 20),
    can_retry: row.status === "failed",
  };
}

/** List pending/failed deliveries first, followed by the newest completed deliveries. */
export function listExternalNotificationQueue(
  limit = 50,
  offset = 0,
  includeHistory = true,
): ExternalNotificationQueue {
  const unresolvedLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)));
  const unresolvedOffset = Math.max(0, Math.min(1_000_000, Math.floor(Number(offset) || 0)));
  const counts = { pending: 0, failed: 0, sent: 0, filtered: 0 };
  for (const row of q<{ status: string; c: number }>("SELECT status, count(*) AS c FROM external_notifications GROUP BY status").all()) {
    if (Object.prototype.hasOwnProperty.call(counts, row.status)) {
      counts[row.status as keyof typeof counts] = Number(row.c) || 0;
    }
  }
  const unresolvedTotal = counts.pending + counts.failed;
  const unresolved = q<ExternalRow>(
    `SELECT * FROM external_notifications WHERE status IN ('pending', 'failed')
     ORDER BY CASE status WHEN 'failed' THEN 0 ELSE 1 END, created_at DESC, id DESC LIMIT ? OFFSET ?`,
  ).all(unresolvedLimit, unresolvedOffset);
  const showHistory = includeHistory && unresolvedOffset === 0;
  const recent = showHistory
    ? q<ExternalRow>(
      `SELECT * FROM external_notifications WHERE status NOT IN ('pending', 'failed')
       ORDER BY created_at DESC, id DESC LIMIT 15`,
    ).all()
    : [];
  const nextOffset = unresolvedOffset + unresolved.length;
  return {
    counts,
    deliveries: [...unresolved, ...recent].map(presentExternalNotification),
    page: {
      limit: unresolvedLimit,
      offset: unresolvedOffset,
      unresolved_total: unresolvedTotal,
      has_more: nextOffset < unresolvedTotal,
      next_offset: nextOffset,
      history: showHistory,
    },
  };
}

async function deliverPendingBatch(
  batch: PendingEntry[],
  payload: any,
  options: { keepFailed?: boolean } = {},
): Promise<DeliveryAttemptOutcome> {
  const first = batch[0];
  const synthetic: ExternalRow = { ...first.row, payload: JSON.stringify(payload) };
  let error: string | null = null;
  try {
    await deliver(synthetic);
  } catch (err: any) {
    error = String(err?.message || err).slice(0, 500);
  }
  const at = now();
  let lastAttempts = 0;
  if (error) {
    for (const { row } of batch) {
      const attempts = Number(row.attempts || 0) + 1;
      lastAttempts = Math.max(lastAttempts, attempts);
      q("UPDATE external_notifications SET attempts = ?, error = ?, status = ? WHERE id = ?").run(
        attempts,
        error,
        options.keepFailed || attempts >= 3 ? "failed" : "pending",
        row.id,
      );
      if (attempts >= 3) retryAfter.delete(row.id);
      else retryAfter.set(row.id, { attempts, at });
    }
    log("warn", "external notification delivery failed", { channel: first.row.channel, attempts: lastAttempts, error });
  } else {
    for (const { row } of batch) {
      const attempts = Number(row.attempts || 0) + 1;
      lastAttempts = Math.max(lastAttempts, attempts);
      retryAfter.delete(row.id);
      q("UPDATE external_notifications SET attempts = ?, error = NULL, status = 'sent', sent_at = ? WHERE id = ?").run(
        attempts,
        at,
        row.id,
      );
    }
  }
  return { ok: !error, error, attempts: lastAttempts, at };
}

function digestPayload(entries: PendingEntry[], createdAt: number) {
  const rank: Record<string, number> = { info: 0, success: 1, warn: 2, crit: 3 };
  let level = "info";
  const lines = entries.map(({ payload }) => {
    const entryLevel = String(payload.level || "info");
    if ((rank[entryLevel] ?? 0) > (rank[level] ?? 0)) level = entryLevel;
    const title = String(payload.title || "Benachrichtigung");
    const body = String(payload.body || "").trim();
    return `• ${title}${body ? `: ${body}` : ""}`;
  });
  return {
    kind: "digest",
    digest: true,
    title: entries.length === 1 ? "Zusammenfassung: 1 Benachrichtigung" : `Zusammenfassung: ${entries.length} Benachrichtigungen`,
    body: lines.join("\n"),
    level,
    link: "",
    count: entries.length,
    created_at: createdAt,
  };
}

/** Deliver pending webhook, e-mail and extension notifications. Safe to call on every scheduler tick. */
async function processExternalNotificationsUnlocked(): Promise<ExternalDeliveryResult> {
  const current = now();
  const settings = getSetting("notifications") || {};
  const timezone = String(getSetting("schedule")?.timezone || "UTC");
  const rows = q<ExternalRow>(
    "SELECT * FROM external_notifications WHERE status = 'pending' AND attempts < 3 ORDER BY created_at LIMIT 100"
  ).all();
  const entries: PendingEntry[] = rows.map((row) => ({ row, payload: parsePayload(row) }));
  const rules = new Map<string, NotificationChannelRule>();
  const ruleFor = (channel: string) => {
    if (!rules.has(channel)) rules.set(channel, resolveChannelRule(settings.channel_rules, channel));
    return rules.get(channel)!;
  };
  const eligible = (entry: PendingEntry) => {
    const { row, payload } = entry;
    if (payload.kind === "test") return true;
    const rule = ruleFor(row.channel);
    if (!rule.enabled) return false;
    if (!notificationAllowed(rule, String(payload.kind || ""))) return false;
    if (quietHoursActive(rule, current, timezone)) return false;
    const wait = retryAfter.get(row.id);
    if (wait && wait.attempts === Number(row.attempts || 0) && current - wait.at < retryDelaysMs[Math.min(wait.attempts, retryDelaysMs.length - 1)]) {
      return false;
    }
    if (rule.digest_minutes > 0 && Number(row.attempts || 0) === 0 && current - Number(row.created_at || 0) < rule.digest_minutes * 60000) {
      return false;
    }
    return true;
  };

  let sent = 0;
  let failed = 0;
  const errors: string[] = [];
  const processed = new Set<string>();
  const runBatch = async (batch: PendingEntry[], payload: any) => {
    for (const { row } of batch) processed.add(row.id);
    const outcome = await deliverPendingBatch(batch, payload);
    if (outcome.ok) {
      sent += batch.length;
    } else {
      failed += batch.length;
      errors.push(`${batch[0].row.channel}: ${outcome.error}`);
    }
  };

  for (const entry of entries) {
    if (processed.has(entry.row.id)) continue;
    if (entry.payload.kind !== "test") {
      const rule = ruleFor(entry.row.channel);
      if (rule.enabled && !notificationAllowed(rule, String(entry.payload.kind || ""))) {
        processed.add(entry.row.id);
        q("UPDATE external_notifications SET status = 'filtered', error = ? WHERE id = ?").run(
          "Kategorie ist für diesen Kanal nicht freigegeben.",
          entry.row.id
        );
        continue;
      }
    }
    if (!eligible(entry)) continue;
    const rule = ruleFor(entry.row.channel);
    if (entry.payload.kind === "test" || rule.digest_minutes <= 0) {
      await runBatch([entry], entry.payload);
      continue;
    }
    const batch = entries.filter((other) =>
      !processed.has(other.row.id)
      && other.payload.kind !== "test"
      && other.row.channel === entry.row.channel
      && (other.row.target || "") === (entry.row.target || "")
      && eligible(other),
    );
    await runBatch(batch, digestPayload(batch, current));
  }
  const pending = q<any>("SELECT count(*) AS c FROM external_notifications WHERE status = 'pending'").get()?.c || 0;
  return { sent, failed, pending, errors };
}

export function processExternalNotifications(): Promise<ExternalDeliveryResult> {
  return withExternalProcessLock(processExternalNotificationsUnlocked);
}

function assertChannelAllowsRetry(row: ExternalRow, payload: any, settings: any): void {
  if (payload.kind === "test") return;
  const rule = resolveChannelRule(settings.channel_rules, row.channel);
  if (!rule.enabled) {
    throw bad(
      `Der Versandkanal „${channelLabel(row.channel)}“ ist deaktiviert. Bitte zuerst den Kanal aktivieren.`,
      409,
      "CHANNEL_DISABLED",
    );
  }
  if (!notificationAllowed(rule, String(payload.kind || ""))) {
    throw bad(
      `Die Kategorie dieser Nachricht ist für den Versandkanal „${channelLabel(row.channel)}“ nicht freigegeben.`,
      409,
      "CATEGORY_DISABLED",
    );
  }
  if (row.channel === "webhook" || row.channel === "email") {
    if (!settings.external_enabled) {
      throw bad("Der externe Benachrichtigungsversand ist deaktiviert.", 409, "CHANNEL_DISABLED");
    }
    if (row.channel === "email" && !settings.email_enabled) {
      throw bad("Der E-Mail-Versand ist deaktiviert.", 409, "CHANNEL_DISABLED");
    }
  }
}

function currentRetryTarget(row: ExternalRow, settings: any): string | null {
  if (row.channel === "webhook") {
    const current = String(settings.webhook_url || "").trim();
    if (!current) throw bad("Für den Webhook-Versand ist keine URL konfiguriert.", 409, "CHANNEL_NOT_CONFIGURED");
    return current;
  }
  if (row.channel === "email") {
    const current = String(settings.email_to || "").trim();
    if (current) return current;
    const stored = String(row.target || "").trim();
    if (!stored) throw bad("Keine E-Mail-Empfängeradresse konfiguriert.", 409, "CHANNEL_NOT_CONFIGURED");
    return stored;
  }
  if (row.channel.startsWith("plugin:")) {
    const id = row.channel.slice("plugin:".length);
    const channel = getPluginNotificationChannel(id);
    // A removed extension stays a failed row; deliver() records its error.
    if (!channel) return row.target;
    let enabled = false;
    try {
      enabled = Boolean(channel.isEnabled());
    } catch {
      enabled = false;
    }
    if (!enabled) {
      throw bad(
        `Der Erweiterungskanal „${channel.label || id}“ ist deaktiviert oder nicht vollständig konfiguriert.`,
        409,
        "CHANNEL_DISABLED",
      );
    }
    let current = "";
    try {
      current = String(channel.target() || "").trim();
    } catch {
      current = "";
    }
    if (!current) {
      throw bad(`Für den Erweiterungskanal „${channel.label || id}“ ist kein Ziel konfiguriert.`, 409, "CHANNEL_NOT_CONFIGURED");
    }
    return current;
  }
  return row.target;
}

/**
 * Send one failed outbox row again immediately. The attempt uses the current
 * target and enabled channel configuration, respects channel/category rules
 * and ignores quiet hours, digests and the retry backoff because an
 * administrator explicitly requested it.
 */
export async function retryExternalNotification(id: string): Promise<ExternalRetryResult> {
  const rowId = String(id || "").trim();
  if (activeRetries.has(rowId)) {
    throw bad("Diese Benachrichtigung wird bereits zugestellt.", 409, "DELIVERY_IN_PROGRESS");
  }
  const row = q<ExternalRow>("SELECT * FROM external_notifications WHERE id = ?").get(rowId);
  if (!row) throw bad("Benachrichtigung nicht gefunden.", 404, "DELIVERY_NOT_FOUND");
  if (row.status !== "failed") {
    throw bad("Nur fehlgeschlagene Benachrichtigungen können erneut gesendet werden.", 409, "NOT_FAILED");
  }
  const payload = parsePayload(row);
  const settings = getSetting("notifications") || {};
  assertChannelAllowsRetry(row, payload, settings);
  const target = currentRetryTarget(row, settings);
  if ((target || null) !== (row.target || null)) {
    q("UPDATE external_notifications SET target = ? WHERE id = ?").run(target || null, row.id);
    row.target = target;
  }
  // Reserve before the first await; a concurrent click gets 409 in progress.
  activeRetries.add(rowId);
  try {
    retryAfter.delete(row.id);
    const outcome = await deliverPendingBatch([{ row, payload }], payload, { keepFailed: true });
    const updated = q<ExternalRow>("SELECT * FROM external_notifications WHERE id = ?").get(row.id);
    if (!updated) {
      log("warn", "external notification disappeared during retry", { id: row.id, channel: row.channel, ok: outcome.ok });
      throw bad("Die Benachrichtigung wurde während des erneuten Sendens gelöscht.", 404, "DELIVERY_NOT_FOUND");
    }
    return { ok: outcome.ok, error: outcome.error, delivery: presentExternalNotification(updated) };
  } finally {
    activeRetries.delete(rowId);
  }
}

/**
 * Queue and immediately attempt a test delivery through every configured
 * channel. This works even when external notifications are disabled so an
 * administrator can validate the configuration before enabling them.
 */
export async function testExternalNotifications() {
  const settings = getSetting("notifications") || {};
  const nowTs = now();
  const payload = {
    kind: "test",
    title: "Testbenachrichtigung von TEC Station",
    body: "Wenn Sie diese Nachricht sehen, ist der externe Versand korrekt konfiguriert.",
    level: "info",
    link: "",
    created_at: nowTs,
  };
  const queued: string[] = [];
  const webhook = String(settings.webhook_url || "").trim();
  if (webhook) {
    const id = uid();
    q(
      "INSERT INTO external_notifications (id, notification_id, channel, target, payload, status, attempts, created_at) VALUES (?,NULL,'webhook',?,?,'pending',0,?)"
    ).run(id, webhook, JSON.stringify(payload), nowTs);
    queued.push("webhook");
  }
  const email = String(settings.email_to || "").trim();
  if (email && String(settings.smtp_host || "").trim()) {
    const id = uid();
    q(
      "INSERT INTO external_notifications (id, notification_id, channel, target, payload, status, attempts, created_at) VALUES (?,NULL,'email',?,?,'pending',0,?)"
    ).run(id, email, JSON.stringify(payload), nowTs);
    queued.push("email");
  }
  for (const channel of pluginNotificationChannels()) {
    try {
      if (!channel.isEnabled()) continue;
      const target = channel.target();
      if (!target) continue;
      const id = uid();
      q(
        "INSERT INTO external_notifications (id, notification_id, channel, target, payload, status, attempts, created_at) VALUES (?,NULL,?,?,?,'pending',0,?)"
      ).run(id, `plugin:${channel.id}`, target, JSON.stringify(payload), nowTs);
      queued.push(`plugin:${channel.id}`);
    } catch {
      /* skip a failing extension channel during the test sweep */
    }
  }
  if (!queued.length) {
    throw bad("Bitte zuerst eine Webhook-URL, E-Mail-Empfänger mit SMTP-Server oder einen aktivierten Erweiterungskanal konfigurieren.", 400, "NOT_CONFIGURED");
  }
  const result = await processExternalNotifications();
  return { ok: result.failed === 0 && result.sent > 0, channels: queued, ...result };
}
