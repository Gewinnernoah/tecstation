import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_SETTINGS } from "../src/server/defaults";
import { validateSettingGroup } from "../src/server/settings-validation";
import {
  NOTIFICATION_CATEGORIES,
  notificationAllowed,
  notificationCategory,
  quietHoursActive,
  resolveChannelRule,
} from "../src/server/notification-rules";
import { zonedTimeToUtc } from "../src/server/time";

const root = join(import.meta.dir, "..");
const temp = mkdtempSync(join(tmpdir(), "tec-notify-rules-"));
const helperPath = join(temp, "helper.mjs");
const dbUrl = pathToFileURL(join(root, "src/server/db.ts")).href;
const externalUrl = pathToFileURL(join(root, "src/server/external-notify.ts")).href;
const pluginNotifyUrl = pathToFileURL(join(root, "src/server/plugin-notify.ts")).href;
writeFileSync(
  helperPath,
  `import { q, setSetting, notify, now } from ${JSON.stringify(dbUrl)};
import { processExternalNotifications, retryExternalNotification, listExternalNotificationQueue } from ${JSON.stringify(externalUrl)};
import { registerPluginNotificationChannel } from ${JSON.stringify(pluginNotifyUrl)};
const input = JSON.parse(await Bun.stdin.text());
let pluginSent = 0;
if (input.reset) q("DELETE FROM external_notifications").run();
if (input.settings) setSetting("notifications", input.settings);
if (input.timezone) setSetting("schedule", { ...(input.scheduleDefaults || {}), timezone: input.timezone });
if (input.pluginChannel) {
  registerPluginNotificationChannel({
    id: input.pluginChannel.id,
    label: "Stub",
    isEnabled: () => input.pluginChannel.enabled !== false,
    minLevel: () => "info",
    target: () => input.pluginChannel.target,
    send: async () => {
      pluginSent += 1;
      if (input.pluginChannel.deleteIdDuringSend) q("DELETE FROM external_notifications WHERE id = ?").run(input.pluginChannel.deleteIdDuringSend);
      if (input.pluginChannel.fail) throw new Error("Erweiterung nicht erreichbar");
    },
  });
}
if (input.insert) {
  for (const row of input.insert) {
    const createdAt = now() - (row.age_ms || 0);
    q("INSERT INTO external_notifications (id, notification_id, channel, target, payload, status, attempts, error, created_at, sent_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(
      row.id,
      null,
      row.channel,
      row.target,
      JSON.stringify(row.payload),
      row.status || "pending",
      row.attempts || 0,
      row.error || null,
      createdAt,
      row.sent_at || null,
    );
  }
}
if (input.notify) {
  for (const item of input.notify) {
    notify({
      role: item.role || "staff",
      kind: item.kind,
      title: item.title || item.kind,
      body: item.body || "",
      level: item.level || "crit",
    });
  }
}
if (input.backdatePending) {
  q("UPDATE external_notifications SET created_at = ? WHERE status = 'pending' AND payload NOT LIKE '%\\\"kind\\\":\\\"test\\\"%'").run(now() - input.backdatePending);
}
const result = input.skipProcess ? null : await processExternalNotifications();
const captureError = (error) => ({ status: error?.status || 500, code: error?.code || "ERROR", message: String(error?.message || error) });
let retry = null;
let retryError = null;
if (input.retryId) {
  try {
    retry = await retryExternalNotification(input.retryId);
  } catch (error) {
    retryError = captureError(error);
  }
}
let concurrentRetries = null;
if (input.retryTwiceId) {
  concurrentRetries = await Promise.all([
    retryExternalNotification(input.retryTwiceId).then((value) => ({ ok: true, value }), (error) => ({ ok: false, error: captureError(error) })),
    retryExternalNotification(input.retryTwiceId).then((value) => ({ ok: true, value }), (error) => ({ ok: false, error: captureError(error) })),
  ]);
}
const queue = input.listLimit ? listExternalNotificationQueue(input.listLimit, input.listOffset || 0, input.listHistory !== false) : null;
const rows = q("SELECT id, channel, target, payload, status, attempts, error, sent_at FROM external_notifications ORDER BY created_at, id").all();
console.log(JSON.stringify({ result, rows, queue, retry, retryError, concurrentRetries, pluginSent }));
`,
);

type Received = { path: string; body: any };
const received: Received[] = [];
const receiver = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const url = new URL(request.url);
    const body = await request.json().catch(() => ({}));
    received.push({ path: url.pathname, body });
    if (url.pathname === "/fail") return new Response("kaputt", { status: 500 });
    return new Response("ok");
  },
});
const webhookUrl = `http://127.0.0.1:${receiver.port}/hook`;
const failingWebhook = `http://127.0.0.1:${receiver.port}/fail`;

function settingsWith(overrides: Record<string, any> = {}, rules: Record<string, any> = {}) {
  const base = structuredClone(DEFAULT_SETTINGS.notifications);
  return {
    ...base,
    external_enabled: true,
    webhook_url: webhookUrl,
    webhook_min_level: "info",
    ...overrides,
    channel_rules: {
      ...base.channel_rules,
      ...rules,
    },
  };
}

async function runHelper(input: Record<string, any>): Promise<Record<string, any>> {
  const proc = Bun.spawn({
    cmd: [process.execPath, "run", helperPath],
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "test",
      TEC_DATA_DIR: temp,
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "",
      TEC_UPDATE_URL: "",
      TEC_UPDATE_PUBLIC_KEY: "",
      TEC_UPDATE_AUTO: "false",
      TEC_METRICS_TOKEN: "",
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(JSON.stringify(input));
  proc.stdin.end();
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  expect(exitCode, stderr).toBe(0);
  const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

afterAll(() => {
  receiver.stop(true);
  try {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* best effort on Windows */
  }
});

describe("notification channel rules", () => {
  test("maps kinds to categories and detects quiet hours across midnight", () => {
    expect(notificationCategory("loan.overdue")).toBe("loans");
    expect(notificationCategory("reservation.reminder")).toBe("loans");
    expect(notificationCategory("repair.new")).toBe("inventory");
    expect(notificationCategory("consumable.low")).toBe("inventory");
    expect(notificationCategory("ticket.sla")).toBe("tickets");
    expect(notificationCategory("print.ready")).toBe("prints");
    expect(notificationCategory("event.reminder")).toBe("events");
    expect(notificationCategory("task.due")).toBe("tasks");
    expect(notificationCategory("backup.failed")).toBe("system");
    expect(notificationCategory("test")).toBe("system");

    const night = { quiet_start: "22:00", quiet_end: "07:00" };
    expect(quietHoursActive(night, zonedTimeToUtc(2026, 12, 24, 23, 30, "Europe/Berlin"), "Europe/Berlin")).toBe(true);
    expect(quietHoursActive(night, zonedTimeToUtc(2026, 12, 25, 6, 59, "Europe/Berlin"), "Europe/Berlin")).toBe(true);
    expect(quietHoursActive(night, zonedTimeToUtc(2026, 12, 25, 7, 0, "Europe/Berlin"), "Europe/Berlin")).toBe(false);
    expect(quietHoursActive(night, zonedTimeToUtc(2026, 12, 25, 12, 0, "Europe/Berlin"), "Europe/Berlin")).toBe(false);
    expect(quietHoursActive({ quiet_start: "09:00", quiet_end: "10:00" }, zonedTimeToUtc(2026, 12, 25, 9, 30, "Europe/Berlin"), "Europe/Berlin")).toBe(true);
    expect(quietHoursActive({ quiet_start: "09:00", quiet_end: "10:00" }, zonedTimeToUtc(2026, 12, 25, 10, 0, "Europe/Berlin"), "Europe/Berlin")).toBe(false);
  });

  test("validates channel rules strictly and fills defaults for old settings", () => {
    const withoutRules: any = structuredClone(DEFAULT_SETTINGS.notifications);
    delete withoutRules.channel_rules;
    const normalized = validateSettingGroup("notifications", withoutRules);
    expect(normalized.channel_rules.webhook).toEqual({
      enabled: true,
      categories: [...NOTIFICATION_CATEGORIES],
      quiet_start: "",
      quiet_end: "",
      digest_minutes: 0,
    });
    expect(normalized.channel_rules.email.digest_minutes).toBe(0);

    const pluginRule = {
      enabled: false,
      categories: ["tickets"],
      quiet_start: "22:00",
      quiet_end: "06:30",
      digest_minutes: 30,
    };
    const valid = validateSettingGroup("notifications", {
      ...DEFAULT_SETTINGS.notifications,
      channel_rules: { webhook: pluginRule, "plugin:stashcat": { ...pluginRule, enabled: true }, "plugin:*": { ...pluginRule, digest_minutes: 0 } },
    });
    expect(valid.channel_rules.webhook).toEqual(pluginRule);
    expect(valid.channel_rules.email.categories.length).toBe(NOTIFICATION_CATEGORIES.length);
    expect(valid.channel_rules["plugin:stashcat"].categories).toEqual(["tickets"]);

    const base = structuredClone(DEFAULT_SETTINGS.notifications) as any;
    const withRule = (patch: Record<string, any>) => ({
      ...base,
      channel_rules: { webhook: { ...base.channel_rules.webhook, ...patch } },
    });
    expect(() => validateSettingGroup("notifications", withRule({ categories: ["unknown"] }))).toThrow("categories");
    expect(() => validateSettingGroup("notifications", withRule({ quiet_start: "25:00", quiet_end: "07:00" }))).toThrow("quiet_start");
    expect(() => validateSettingGroup("notifications", withRule({ quiet_start: "22:00", quiet_end: "" }))).toThrow("gemeinsam");
    expect(() => validateSettingGroup("notifications", withRule({ digest_minutes: 1441 }))).toThrow("digest_minutes");
    expect(() =>
      validateSettingGroup("notifications", {
        ...base,
        channel_rules: { slack: base.channel_rules.webhook },
      }),
    ).toThrow("gültiger Kanal");

    const fallback = resolveChannelRule({ "plugin:*": { ...pluginRule, enabled: true, digest_minutes: 5 } }, "plugin:unknown");
    expect(fallback.enabled).toBe(true);
    expect(fallback.categories).toEqual(["tickets"]);
    expect(fallback.digest_minutes).toBe(5);
    expect(notificationAllowed(fallback, "ticket.created")).toBe(true);
    expect(notificationAllowed(fallback, "loan.overdue")).toBe(false);
    expect(notificationAllowed({ ...fallback, enabled: false }, "ticket.created")).toBe(false);
  });

  test("filters queued notifications per channel, including disabled and plugin channels", async () => {
    const settings = settingsWith(
      { email_enabled: true, email_to: "team@example.test", smtp_host: "smtp.example.test" },
      {
        webhook: { enabled: true, categories: ["tickets"], quiet_start: "", quiet_end: "", digest_minutes: 0 },
        email: { enabled: true, categories: ["loans"], quiet_start: "", quiet_end: "", digest_minutes: 0 },
        "plugin:*": { enabled: true, categories: ["prints"], quiet_start: "", quiet_end: "", digest_minutes: 0 },
      },
    );
    const run = await runHelper({
      reset: true,
      skipProcess: true,
      settings,
      pluginChannel: { id: "stub", target: "stub-target" },
      notify: [
        { kind: "loan.overdue", level: "warn" },
        { kind: "ticket.created", level: "warn" },
        { kind: "print.queued", level: "warn" },
        { kind: "backup.failed", level: "crit" },
      ],
    });
    expect(run.rows.map((row) => [row.channel, JSON.parse(row.payload).kind]).sort()).toEqual([
      ["email", "loan.overdue"],
      ["plugin:stub", "print.queued"],
      ["webhook", "ticket.created"],
    ]);

    const disabled = settingsWith(
      { email_enabled: true, email_to: "team@example.test", smtp_host: "smtp.example.test" },
      {
        webhook: { enabled: false, categories: ["tickets"], quiet_start: "", quiet_end: "", digest_minutes: 0 },
        email: { enabled: true, categories: ["tickets"], quiet_start: "", quiet_end: "", digest_minutes: 0 },
      },
    );
    const runDisabled = await runHelper({
      reset: true,
      skipProcess: true,
      settings: disabled,
      notify: [{ kind: "ticket.created", level: "warn" }],
    });
    expect(runDisabled.rows.map((row) => row.channel)).toEqual(["email"]);
  });

  test("holds non-test notifications during quiet hours and releases them afterwards", async () => {
    const berlin = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    const map: Record<string, string> = {};
    for (const part of berlin) if (part.type !== "literal") map[part.type] = part.value;
    const minutes = Number(map.hour) * 60 + Number(map.minute);
    const clock = (value: number) => `${String(Math.floor(((value % 1440) + 1440) % 1440 / 60)).padStart(2, "0")}:${String(((value % 1440) + 1440) % 1440 % 60).padStart(2, "0")}`;
    const quietStart = clock(minutes - 60);
    const quietEnd = clock(minutes + 60);
    const quietSettings = settingsWith(
      {},
      { webhook: { enabled: true, categories: ["loans", "system"], quiet_start: quietStart, quiet_end: quietEnd, digest_minutes: 0 } },
    );
    received.length = 0;
    const atNight = await runHelper({
      reset: true,
      timezone: "Europe/Berlin",
      settings: quietSettings,
      insert: [
        { id: "quiet-normal", channel: "webhook", target: webhookUrl, payload: { kind: "loan.overdue", title: "Fällig", body: "Bitte zurückgeben", level: "warn" } },
        { id: "quiet-test", channel: "webhook", target: webhookUrl, payload: { kind: "test", title: "Test", body: "Sofort", level: "info" } },
      ],
    });
    expect(received.map((entry) => entry.body.title)).toEqual(["Test"]);
    expect(atNight.rows.find((row) => row.id === "quiet-normal")).toMatchObject({ status: "pending", attempts: 0 });
    expect(atNight.rows.find((row) => row.id === "quiet-test")).toMatchObject({ status: "sent", attempts: 1 });

    const releasedSettings = settingsWith(
      {},
      { webhook: { enabled: true, categories: ["loans", "system"], quiet_start: "", quiet_end: "", digest_minutes: 0 } },
    );
    received.length = 0;
    const released = await runHelper({ timezone: "Europe/Berlin", settings: releasedSettings });
    expect(received.map((entry) => entry.body.title)).toEqual(["Fällig"]);
    expect(released.rows.find((row) => row.id === "quiet-normal")).toMatchObject({ status: "sent", attempts: 1 });
  });

  test("bundles due notifications into one digest per channel and waits for the digest window", async () => {
    const digestSettings = settingsWith(
      {},
      { webhook: { enabled: true, categories: [...NOTIFICATION_CATEGORIES], quiet_start: "", quiet_end: "", digest_minutes: 60 } },
    );
    received.length = 0;
    const run = await runHelper({
      reset: true,
      timezone: "Europe/Berlin",
      settings: digestSettings,
      insert: [
        { id: "digest-1", age_ms: 2 * 3600000, channel: "webhook", target: webhookUrl, payload: { kind: "loan.overdue", title: "Ausleihe überfällig", body: "L-1", level: "warn" } },
        { id: "digest-2", age_ms: 2 * 3600000, channel: "webhook", target: webhookUrl, payload: { kind: "ticket.created", title: "Neues Ticket", body: "T-1", level: "crit" } },
        { id: "digest-recent", age_ms: 0, channel: "webhook", target: webhookUrl, payload: { kind: "loan.overdue", title: "Noch nicht fällig", body: "L-2", level: "warn" } },
      ],
    });
    expect(received).toHaveLength(1);
    expect(received[0].body.kind).toBe("digest");
    expect(received[0].body.title).toBe("Zusammenfassung: 2 Benachrichtigungen");
    expect(received[0].body.body).toContain("Ausleihe überfällig");
    expect(received[0].body.body).toContain("Neues Ticket");
    expect(received[0].body.level).toBe("crit");
    expect(run.rows.find((row) => row.id === "digest-1")).toMatchObject({ status: "sent", attempts: 1 });
    expect(run.rows.find((row) => row.id === "digest-2")).toMatchObject({ status: "sent", attempts: 1 });
    expect(run.rows.find((row) => row.id === "digest-recent")).toMatchObject({ status: "pending", attempts: 0 });

    const later = await runHelper({ timezone: "Europe/Berlin", settings: digestSettings, backdatePending: 2 * 3600000 });
    expect(received).toHaveLength(2);
    expect(received[1].body.title).toBe("Zusammenfassung: 1 Benachrichtigung");
    expect(later.rows.find((row) => row.id === "digest-recent")).toMatchObject({ status: "sent", attempts: 1 });
  });

  test("drops pending rows whose category is excluded before delivery", async () => {
    const settings = settingsWith(
      {},
      { webhook: { enabled: true, categories: ["loans"], quiet_start: "", quiet_end: "", digest_minutes: 0 } },
    );
    received.length = 0;
    const run = await runHelper({
      reset: true,
      settings,
      insert: [
        { id: "filter-at-delivery", channel: "webhook", target: webhookUrl, payload: { kind: "ticket.created", title: "Ticket", body: "Nicht mehr erlaubt", level: "warn" } },
        { id: "still-allowed", channel: "webhook", target: webhookUrl, payload: { kind: "loan.overdue", title: "Fällig", body: "Erlaubt", level: "warn" } },
      ],
    });
    expect(received.map((entry) => entry.body.title)).toEqual(["Fällig"]);
    expect(run.rows.find((row) => row.id === "filter-at-delivery")).toMatchObject({ status: "filtered", attempts: 0 });
    expect(run.rows.find((row) => row.id === "still-allowed")).toMatchObject({ status: "sent", attempts: 1 });
    expect(run.result.pending).toBe(0);
  });

  test("records delivery failures and keeps rows retryable", async () => {
    const settings = settingsWith(
      { webhook_url: failingWebhook },
      { webhook: { enabled: true, categories: ["system"], quiet_start: "", quiet_end: "", digest_minutes: 0 } },
    );
    const run = await runHelper({
      reset: true,
      settings,
      insert: [
        { id: "retry-1", channel: "webhook", target: failingWebhook, payload: { kind: "backup.failed", title: "Fehler", body: "Test", level: "crit" } },
      ],
    });
    expect(run.result.failed).toBe(1);
    expect(run.rows[0]).toMatchObject({ status: "pending", attempts: 1 });
    expect(String(run.rows[0].error)).toContain("HTTP 500");
  });

  test("lists delivery status and errors without exposing payload bodies or webhook tokens", async () => {
    const run = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith(),
      listLimit: 10,
      insert: [
        {
          id: "q-sent", channel: "webhook", target: `${webhookUrl}?token=sent-secret`,
          payload: { kind: "ticket.created", title: "Ticket erstellt", body: "Gesendeter Inhalt", level: "info" },
          status: "sent", attempts: 1, sent_at: Date.now(), age_ms: 1000,
        },
        {
          id: "q-failed", channel: "webhook", target: `${failingWebhook}?token=super-secret`,
          payload: { kind: "backup.failed", title: "Sicherung fehlgeschlagen", body: "Geheimer Inhalt", level: "crit" },
          status: "failed", attempts: 3, error: "Webhook antwortet mit HTTP 500.", age_ms: 5000,
        },
        {
          id: "q-pending", channel: "email", target: "team@example.test",
          payload: { kind: "loan.overdue", title: "Ausleihe überfällig", body: "Geheimer Inhalt", level: "warn" },
          status: "pending", attempts: 1, error: "SMTP-Zeitüberschreitung.", age_ms: 2000,
        },
        {
          id: "q-filtered", channel: "webhook", target: webhookUrl,
          payload: { kind: "ticket.created", title: "Ticket gefiltert", body: "Inhalt", level: "warn" },
          status: "filtered", attempts: 0, error: "Kategorie ist für diesen Kanal nicht freigegeben.", age_ms: 500,
        },
      ],
    });
    expect(run.queue.counts).toEqual({ pending: 1, failed: 1, sent: 1, filtered: 1 });
    expect(run.queue.page).toEqual({ limit: 10, offset: 0, unresolved_total: 2, has_more: false, next_offset: 2, history: true });
    expect(run.queue.deliveries.map((entry: any) => entry.status)).toEqual(["failed", "pending", "filtered", "sent"]);
    expect(run.queue.deliveries[0]).toMatchObject({
      id: "q-failed",
      channel: "webhook",
      status: "failed",
      attempts: 3,
      error: "Webhook antwortet mit HTTP 500.",
      title: "Sicherung fehlgeschlagen",
      kind: "backup.failed",
      level: "crit",
      can_retry: true,
    });
    expect(run.queue.deliveries[0].target).toBe(`http://127.0.0.1:${receiver.port}/…`);
    expect(run.queue.deliveries[0]).not.toHaveProperty("body");
    expect(run.queue.deliveries[1]).toMatchObject({
      id: "q-pending",
      channel: "email",
      target: "team@example.test",
      status: "pending",
      error: "SMTP-Zeitüberschreitung.",
      can_retry: false,
    });
    expect(run.queue.deliveries.find((entry: any) => entry.id === "q-sent")).toMatchObject({ status: "sent", sent_at: expect.any(Number), can_retry: false });
    expect(JSON.stringify(run.queue)).not.toContain("super-secret");
    expect(JSON.stringify(run.queue)).not.toContain("Geheimer Inhalt");
  });

  test("retries a failed delivery immediately with the current webhook target", async () => {
    received.length = 0;
    const run = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith(),
      retryId: "retry-ok",
      listLimit: 10,
      insert: [
        {
          id: "retry-ok", channel: "webhook", target: failingWebhook,
          payload: { kind: "backup.failed", title: "Erneut senden", body: "Inhalt", level: "crit" },
          status: "failed", attempts: 3, error: "alter Fehler",
        },
      ],
    });
    expect(run.retry).toMatchObject({ ok: true, error: null, delivery: { id: "retry-ok", status: "sent", attempts: 4, error: null, can_retry: false } });
    expect(run.rows.find((row: any) => row.id === "retry-ok")).toMatchObject({ status: "sent", attempts: 4, target: webhookUrl });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ path: "/hook", body: { title: "Erneut senden", body: "Inhalt" } });
    expect(run.queue.counts).toMatchObject({ pending: 0, failed: 0, sent: 1 });
  });

  test("keeps a failed delivery failed when a manual retry fails again", async () => {
    received.length = 0;
    const run = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith({ webhook_url: failingWebhook }),
      retryId: "retry-fail",
      listLimit: 10,
      insert: [
        {
          id: "retry-fail", channel: "webhook", target: webhookUrl,
          payload: { kind: "backup.failed", title: "Weiter kaputt", body: "Inhalt", level: "crit" },
          status: "failed", attempts: 3, error: "alter Fehler",
        },
      ],
    });
    expect(run.retry.ok).toBe(false);
    expect(run.retry.error).toContain("HTTP 500");
    expect(run.retry.delivery).toMatchObject({ status: "failed", attempts: 4, can_retry: true });
    expect(run.retry.delivery.error).toContain("HTTP 500");
    const stored = run.rows.find((row: any) => row.id === "retry-fail");
    expect(stored).toMatchObject({ status: "failed", attempts: 4, target: failingWebhook });
    expect(stored.error).toContain("HTTP 500");
    expect(run.queue.counts).toMatchObject({ pending: 0, failed: 1, sent: 0 });
  });

  test("rejects retries for non-failed rows and deactivated channel rules", async () => {
    const pending = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith(),
      retryId: "pending-row",
      insert: [
        { id: "pending-row", channel: "webhook", target: webhookUrl, payload: { kind: "backup.failed", title: "Ausstehend", level: "crit" } },
      ],
    });
    expect(pending.retryError).toMatchObject({ status: 409, code: "NOT_FAILED" });
    expect(pending.rows[0]).toMatchObject({ status: "pending", attempts: 0 });

    received.length = 0;
    const disabled = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith({}, { webhook: { enabled: false, categories: ["system"], quiet_start: "", quiet_end: "", digest_minutes: 0 } }),
      retryId: "rule-off",
      insert: [
        { id: "rule-off", channel: "webhook", target: webhookUrl, payload: { kind: "backup.failed", title: "Kanal aus", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(disabled.retryError).toMatchObject({ status: 409, code: "CHANNEL_DISABLED" });
    expect(disabled.rows[0]).toMatchObject({ status: "failed", attempts: 3, error: "alter Fehler" });
    expect(received).toHaveLength(0);

    const category = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith({}, { webhook: { enabled: true, categories: ["loans"], quiet_start: "", quiet_end: "", digest_minutes: 0 } }),
      retryId: "rule-category",
      insert: [
        { id: "rule-category", channel: "webhook", target: webhookUrl, payload: { kind: "backup.failed", title: "Kategorie aus", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(category.retryError).toMatchObject({ status: 409, code: "CATEGORY_DISABLED" });
    expect(category.rows[0]).toMatchObject({ status: "failed", attempts: 3, error: "alter Fehler" });
    expect(received).toHaveLength(0);
  });

  test("sends a failed row only once when two retries overlap", async () => {
    received.length = 0;
    const run = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith(),
      retryTwiceId: "retry-once",
      insert: [
        { id: "retry-once", channel: "webhook", target: failingWebhook, payload: { kind: "backup.failed", title: "Nur einmal", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(run.concurrentRetries.filter((entry: any) => entry.ok)).toHaveLength(1);
    const rejected = run.concurrentRetries.find((entry: any) => !entry.ok);
    expect(rejected.error).toMatchObject({ status: 409, code: "DELIVERY_IN_PROGRESS" });
    expect(received).toHaveLength(1);
    expect(run.rows[0]).toMatchObject({ status: "sent", attempts: 4, target: webhookUrl });
  });

  test("retries plugin channel deliveries with the current channel target", async () => {
    received.length = 0;
    const pluginSettings = settingsWith({}, {
      "plugin:*": { enabled: true, categories: ["system"], quiet_start: "", quiet_end: "", digest_minutes: 0 },
    });
    const run = await runHelper({
      reset: true,
      skipProcess: true,
      settings: pluginSettings,
      pluginChannel: { id: "stub", target: "new-target" },
      retryId: "plugin-retry",
      insert: [
        { id: "plugin-retry", channel: "plugin:stub", target: "old-target", payload: { kind: "backup.failed", title: "Erweiterung", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(run.retry).toMatchObject({ ok: true, error: null, delivery: { status: "sent", attempts: 4, can_retry: false } });
    expect(run.pluginSent).toBe(1);
    expect(run.rows[0]).toMatchObject({ status: "sent", attempts: 4, target: "new-target" });

    const disabled = await runHelper({
      reset: true,
      skipProcess: true,
      settings: pluginSettings,
      pluginChannel: { id: "stub", target: "new-target", enabled: false },
      retryId: "plugin-disabled",
      insert: [
        { id: "plugin-disabled", channel: "plugin:stub", target: "old-target", payload: { kind: "backup.failed", title: "Deaktiviert", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(disabled.retryError).toMatchObject({ status: 409, code: "CHANNEL_DISABLED" });
    expect(disabled.rows[0]).toMatchObject({ status: "failed", attempts: 3, error: "alter Fehler" });
    expect(disabled.pluginSent).toBe(0);

    const missing = await runHelper({
      reset: true,
      skipProcess: true,
      settings: pluginSettings,
      retryId: "plugin-missing",
      insert: [
        { id: "plugin-missing", channel: "plugin:missing", target: "old-target", payload: { kind: "backup.failed", title: "Fehlt", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(missing.retry.ok).toBe(false);
    expect(missing.retry.delivery.status).toBe("failed");
    expect(String(missing.retry.error)).toContain("nicht aktiv");
    expect(missing.rows[0]).toMatchObject({ status: "failed", attempts: 4 });
  });

  test("rejects retries for disabled external, e-mail and incomplete channel configuration", async () => {
    received.length = 0;
    const externalOff = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith({ external_enabled: false }),
      retryId: "external-off",
      insert: [
        { id: "external-off", channel: "webhook", target: webhookUrl, payload: { kind: "backup.failed", title: "Aus", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(externalOff.retryError).toMatchObject({ status: 409, code: "CHANNEL_DISABLED" });
    expect(externalOff.rows[0]).toMatchObject({ status: "failed", attempts: 3, error: "alter Fehler" });
    expect(received).toHaveLength(0);

    const emailOff = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith({ email_enabled: false, email_to: "team@example.test", smtp_host: "smtp.example.test" }),
      retryId: "email-off",
      insert: [
        { id: "email-off", channel: "email", target: "team@example.test", payload: { kind: "backup.failed", title: "Mail aus", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(emailOff.retryError).toMatchObject({ status: 409, code: "CHANNEL_DISABLED" });
    expect(emailOff.rows[0]).toMatchObject({ status: "failed", attempts: 3, error: "alter Fehler" });

    received.length = 0;
    const noUrl = await runHelper({
      reset: true,
      skipProcess: true,
      settings: settingsWith({ webhook_url: "" }),
      retryId: "no-url",
      insert: [
        { id: "no-url", channel: "webhook", target: webhookUrl, payload: { kind: "backup.failed", title: "Ohne URL", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(noUrl.retryError).toMatchObject({ status: 409, code: "CHANNEL_NOT_CONFIGURED" });
    expect(received).toHaveLength(0);
  });

  test("retries a failed e-mail row with the current recipient and SMTP settings", async () => {
    const mails: { to: string[]; raw: string }[] = [];
    const sockets = new Set<any>();
    const smtp = createNetServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.setEncoding("utf8");
      let buffer = "";
      let mode: "command" | "data" = "command";
      let to: string[] = [];
      let dataLines: string[] = [];
      const write = (line: string) => socket.write(line + "\r\n");
      write("220 mock.local ESMTP");
      const handleLine = (line: string) => {
        if (mode === "data") {
          if (line === ".") {
            mails.push({ to, raw: dataLines.join("\r\n") });
            dataLines = [];
            mode = "command";
            write("250 2.0.0 OK");
          } else {
            dataLines.push(line.startsWith("..") ? line.slice(1) : line);
          }
          return;
        }
        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO")) {
          write("250-mock.local");
          write("250 OK");
          return;
        }
        if (upper.startsWith("MAIL FROM:")) {
          to = [];
          write("250 OK");
          return;
        }
        if (upper.startsWith("RCPT TO:")) {
          to.push(line.slice(line.indexOf(":") + 1).replace(/[<>]/g, "").trim());
          write("250 OK");
          return;
        }
        if (upper === "DATA") {
          mode = "data";
          dataLines = [];
          write("354 End data");
          return;
        }
        if (upper === "QUIT") {
          write("221 Bye");
          socket.end();
          return;
        }
        write("250 OK");
      };
      socket.on("data", (chunk: string) => {
        buffer += chunk;
        let index: number;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, "");
          buffer = buffer.slice(index + 1);
          handleLine(line);
        }
      });
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve, reject) => {
      smtp.once("error", reject);
      smtp.listen(0, "127.0.0.1", () => resolve());
    });
    const smtpPort = Number((smtp.address() as any).port);
    try {
      const settings = settingsWith(
        {
          email_enabled: true,
          email_to: "new@example.test",
          smtp_host: "127.0.0.1",
          smtp_port: smtpPort,
          smtp_secure: false,
          smtp_user: "",
          smtp_from: "sender@example.test",
        },
        { email: { enabled: true, categories: ["system"], quiet_start: "", quiet_end: "", digest_minutes: 0 } },
      );
      const run = await runHelper({
        reset: true,
        skipProcess: true,
        settings,
        retryId: "email-retry",
        insert: [
          {
            id: "email-retry",
            channel: "email",
            target: "old@example.test",
            payload: { kind: "backup.failed", title: "E-Mail erneut", body: "Inhalt", level: "crit" },
            status: "failed",
            attempts: 3,
            error: "alter Fehler",
          },
        ],
      });
      expect(run.retry).toMatchObject({ ok: true, error: null, delivery: { status: "sent", attempts: 4, can_retry: false } });
      expect(run.rows[0]).toMatchObject({ status: "sent", attempts: 4, target: "new@example.test" });
      expect(mails).toHaveLength(1);
      expect(mails[0].to).toEqual(["new@example.test"]);
      expect(mails[0].raw).toContain("To: <new@example.test>");
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => smtp.close(() => resolve()));
    }
  });

  test("returns not found when the row disappears during a retry", async () => {
    const pluginSettings = settingsWith({}, {
      "plugin:*": { enabled: true, categories: ["system"], quiet_start: "", quiet_end: "", digest_minutes: 0 },
    });
    const run = await runHelper({
      reset: true,
      skipProcess: true,
      settings: pluginSettings,
      pluginChannel: { id: "stub", target: "target", deleteIdDuringSend: "plugin-deleted" },
      retryId: "plugin-deleted",
      insert: [
        { id: "plugin-deleted", channel: "plugin:stub", target: "target", payload: { kind: "backup.failed", title: "Gelöscht", level: "crit" }, status: "failed", attempts: 3, error: "alter Fehler" },
      ],
    });
    expect(run.pluginSent).toBe(1);
    expect(run.retryError).toMatchObject({ status: 404, code: "DELIVERY_NOT_FOUND" });
    expect(run.rows).toHaveLength(0);
  });
});
