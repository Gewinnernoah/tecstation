import { connect as netConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { getSetting, now, q, uid } from "./db";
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
    let collected: string[] = [];
    let expectedCode: number | null = null;
    for (const line of lines) {
      if (expectedCode === null) {
        expectedCode = Number(line.slice(0, 3)) || 0;
        collected = [];
      }
      collected.push(line);
      // A continuation line has '-' at position 3; the final line has a space.
      if (line.length < 4 || line[3] !== "-") {
        const response = { code: expectedCode, text: collected.join("\n"), lines: collected };
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(response);
        else this.responses.push(response);
        expectedCode = null;
        collected = [];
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
  throw new Error(`Unbekannter Versandkanal: ${row.channel}`);
}

export type ExternalDeliveryResult = { sent: number; failed: number; pending: number; errors: string[] };

// Short in-memory backoff so a temporary webhook/SMTP outage does not burn
// all attempts inside 90 seconds. Attempt numbers survive restarts in the outbox.
const retryAfter = new Map<string, { attempts: number; at: number }>();
const retryDelaysMs = [0, 2 * 60000, 5 * 60000];

/** Deliver pending webhook/e-mail notifications. Safe to call on every scheduler tick. */
export async function processExternalNotifications(): Promise<ExternalDeliveryResult> {
  const rows = q<ExternalRow>(
    "SELECT * FROM external_notifications WHERE status = 'pending' AND attempts < 3 ORDER BY created_at LIMIT 20"
  ).all();
  let sent = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const row of rows) {
    const wait = retryAfter.get(row.id);
    if (wait && wait.attempts === Number(row.attempts || 0) && now() - wait.at < retryDelaysMs[Math.min(wait.attempts, retryDelaysMs.length - 1)]) {
      continue;
    }
    let error: string | null = null;
    try {
      await deliver(row);
    } catch (err: any) {
      error = String(err?.message || err).slice(0, 500);
    }
    const attempts = Number(row.attempts || 0) + 1;
    if (error) {
      failed += 1;
      errors.push(`${row.channel}: ${error}`);
      q("UPDATE external_notifications SET attempts = ?, error = ?, status = ? WHERE id = ?").run(
        attempts,
        error,
        attempts >= 3 ? "failed" : "pending",
        row.id
      );
      if (attempts >= 3) retryAfter.delete(row.id);
      else retryAfter.set(row.id, { attempts, at: now() });
      log("warn", "external notification delivery failed", { channel: row.channel, attempts, error });
    } else {
      retryAfter.delete(row.id);
      sent += 1;
      q("UPDATE external_notifications SET attempts = ?, error = NULL, status = 'sent', sent_at = ? WHERE id = ?").run(
        attempts,
        now(),
        row.id
      );
    }
  }
  const pending = q<any>("SELECT count(*) AS c FROM external_notifications WHERE status = 'pending'").get()?.c || 0;
  return { sent, failed, pending, errors };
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
  if (!queued.length) {
    throw bad("Bitte zuerst eine Webhook-URL oder E-Mail-Empfänger und SMTP-Server konfigurieren.", 400, "NOT_CONFIGURED");
  }
  const result = await processExternalNotifications();
  return { ok: result.failed === 0 && result.sent > 0, channels: queued, ...result };
}
