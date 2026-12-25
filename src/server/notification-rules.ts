/**
 * Per-channel rules for external notifications: selectable categories, quiet
 * hours and digest batching. Pure helpers are shared by queueing (db.ts),
 * validation (settings-validation.ts) and delivery (external-notify.ts).
 */

export const NOTIFICATION_CATEGORIES = [
  "loans",
  "inventory",
  "tickets",
  "prints",
  "events",
  "tasks",
  "system",
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CHANNEL_KEYS = ["webhook", "email"] as const;

export type NotificationChannelRule = {
  enabled: boolean;
  categories: NotificationCategory[];
  quiet_start: string;
  quiet_end: string;
  digest_minutes: number;
};

export function defaultChannelRule(): NotificationChannelRule {
  return {
    enabled: true,
    categories: [...NOTIFICATION_CATEGORIES],
    quiet_start: "",
    quiet_end: "",
    digest_minutes: 0,
  };
}

export function defaultChannelRules(): Record<string, NotificationChannelRule> {
  return {
    webhook: defaultChannelRule(),
    email: defaultChannelRule(),
  };
}

export function notificationCategory(kind: string): NotificationCategory {
  const value = String(kind || "").trim().toLowerCase();
  if (/^(loan|overdue|reservation)/.test(value)) return "loans";
  if (/^(repair|item|stock|consumable|filament|inventory|maintenance)/.test(value)) return "inventory";
  if (value.startsWith("ticket")) return "tickets";
  if (value.startsWith("print")) return "prints";
  if (value.startsWith("event")) return "events";
  if (value.startsWith("task")) return "tasks";
  return "system";
}

function validCategories(value: unknown): NotificationCategory[] {
  if (!Array.isArray(value)) return [...NOTIFICATION_CATEGORIES];
  return value.filter((entry): entry is NotificationCategory =>
    (NOTIFICATION_CATEGORIES as readonly string[]).includes(String(entry)),
  );
}

function clockMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ""));
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isPluginChannelKey(channel: string): boolean {
  return channel === "plugin:*" || /^plugin:[a-z0-9][a-z0-9_-]{0,39}$/.test(channel);
}

/** Resolve a channel's rule with backward-compatible defaults for old settings. */
export function resolveChannelRule(channelRules: unknown, channel: string): NotificationChannelRule {
  const fallback = defaultChannelRule();
  const rules = channelRules && typeof channelRules === "object" && !Array.isArray(channelRules)
    ? (channelRules as Record<string, any>)
    : {};
  const candidates = channel === "webhook" || channel === "email"
    ? [channel]
    : channel.startsWith("plugin:")
      ? [channel, "plugin:*"]
      : [channel];
  let raw: any = null;
  for (const key of candidates) {
    const entry = rules[key];
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      raw = entry;
      break;
    }
  }
  if (!raw) return fallback;
  const quietStart = typeof raw.quiet_start === "string" ? raw.quiet_start : "";
  const quietEnd = typeof raw.quiet_end === "string" ? raw.quiet_end : "";
  const digest = Number(raw.digest_minutes);
  return {
    enabled: raw.enabled !== false,
    categories: raw.categories === undefined ? [...NOTIFICATION_CATEGORIES] : validCategories(raw.categories),
    quiet_start: clockMinutes(quietStart) === null ? "" : quietStart,
    quiet_end: clockMinutes(quietEnd) === null ? "" : quietEnd,
    digest_minutes: Number.isFinite(digest) && digest > 0 ? Math.min(1440, Math.trunc(digest)) : 0,
  };
}

export function notificationAllowed(rule: NotificationChannelRule, kind: string): boolean {
  if (!rule.enabled) return false;
  return rule.categories.includes(notificationCategory(kind));
}

/** True while local time in `timezone` is inside the rule's quiet window. */
export function quietHoursActive(rule: Pick<NotificationChannelRule, "quiet_start" | "quiet_end">, ts: number, timezone: string): boolean {
  const start = clockMinutes(rule.quiet_start);
  const end = clockMinutes(rule.quiet_end);
  if (start === null || end === null || start === end) return false;
  let minutes: number;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone || "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(ts));
    const map: Record<string, string> = {};
    for (const part of parts) if (part.type !== "literal") map[part.type] = part.value;
    const hour = Number(map.hour === "24" ? "0" : map.hour);
    minutes = hour * 60 + Number(map.minute);
  } catch {
    const date = new Date(ts);
    minutes = date.getHours() * 60 + date.getMinutes();
  }
  if (start < end) return minutes >= start && minutes < end;
  // Overnight window, e.g. 22:00-07:00.
  return minutes >= start || minutes < end;
}
