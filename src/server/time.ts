/** Time and school-schedule helpers (timezone aware, no external deps). */

export function nowMs(): number {
  return Date.now();
}

export function startOfDay(ts: number, timezone: string): number {
  const parts = zonedParts(ts, timezone);
  return zonedTimeToUtc(parts.year, parts.month, parts.day, 0, 0, timezone);
}

export function endOfDay(ts: number, timezone: string): number {
  return startOfDay(ts, timezone) + 24 * 3600 * 1000 - 1;
}

/** Local midnight boundaries for the school timezone, stable across DST changes. */
export function localCalendarBounds(ts: number, timezone: string) {
  const parts = zonedParts(ts, timezone);
  const baseDay = Date.UTC(parts.year, parts.month - 1, parts.day);
  const start = zonedTimeToUtc(parts.year, parts.month, parts.day, 0, 0, timezone);
  const next = new Date(baseDay + 86400000);
  const week = new Date(baseDay + 7 * 86400000);
  const end = zonedTimeToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, timezone);
  const weekEnd = zonedTimeToUtc(week.getUTCFullYear(), week.getUTCMonth() + 1, week.getUTCDate(), 0, 0, timezone);
  return { start, end, weekEnd };
}

export function zonedParts(ts: number, timezone: string) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hour12: false,
  });
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(ts))) {
    if (p.type !== "literal") out[p.type] = p.value;
  }
  const weekdays: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour === "24" ? "0" : out.hour),
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: weekdays[out.weekday] ?? 0,
    dateKey: `${out.year}-${out.month}-${out.day}`,
    timeKey: `${out.hour === "24" ? "00" : out.hour}:${out.minute}`,
    minutes: Number(out.hour === "24" ? "0" : out.hour) * 60 + Number(out.minute),
  };
}

/** Offset of a timezone at a given instant, in ms (positive east of UTC). */
function tzOffset(ts: number, timezone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(new Date(ts));
  const map: Record<string, number> = {};
  for (const p of parts) if (p.type !== "literal") map[p.type] = Number(p.value);
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, map.hour === 24 ? 0 : map.hour, map.minute, map.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offset = tzOffset(guess, timezone);
  const first = guess - offset;
  const offset2 = tzOffset(first, timezone);
  return offset2 === offset ? first : guess - offset2;
}

export function parseTimeToMinutes(value: string): number {
  const [h, m] = String(value || "0:0").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export type Period = { key: string; label: string; start: string; end: string; break?: boolean };
export type ScheduleSettings = {
  timezone: string;
  school_days: number[];
  periods: Period[];
  pickup_in_breaks_only: boolean;
  break_grace_minutes: number;
  day_start: string;
  day_end: string;
  lesson_presets: { key: string; label: string; minutes: number }[];
};

export type BreakWindow = {
  key: string;
  label: string;
  start: string;
  end: string;
  startMin: number;
  endMin: number;
  activeNow: boolean;
  isToday: boolean;
};

export function breakWindows(schedule: ScheduleSettings, ts: number, graceMinutes = 0): BreakWindow[] {
  const parts = zonedParts(ts, schedule.timezone);
  const windows: BreakWindow[] = [];
  for (const p of schedule.periods) {
    if (!p.break) continue;
    const startMin = parseTimeToMinutes(p.start);
    const endMin = parseTimeToMinutes(p.end);
    const inWindow = parts.minutes >= startMin - graceMinutes && parts.minutes <= endMin + graceMinutes;
    windows.push({
      key: p.key,
      label: p.label,
      start: p.start,
      end: p.end,
      startMin,
      endMin,
      activeNow: inWindow && schedule.school_days.includes(parts.weekday),
      isToday: schedule.school_days.includes(parts.weekday),
    });
  }
  return windows;
}

export function currentBreak(schedule: ScheduleSettings, ts: number) {
  return breakWindows(schedule, ts, schedule.break_grace_minutes).find((w) => w.activeNow) || null;
}

export function isBreakAllowed(schedule: ScheduleSettings, ts: number): boolean {
  const parts = zonedParts(ts, schedule.timezone);
  if (!schedule.school_days.includes(parts.weekday)) return false;
  if (!schedule.pickup_in_breaks_only) return true;
  return Boolean(currentBreak(schedule, ts));
}

export function currentPeriod(schedule: ScheduleSettings, ts: number) {
  const parts = zonedParts(ts, schedule.timezone);
  if (!schedule.school_days.includes(parts.weekday)) return { period: null, parts, schoolDay: false };
  const period = schedule.periods.find(
    (p) => !p.break && parts.minutes >= parseTimeToMinutes(p.start) && parts.minutes < parseTimeToMinutes(p.end)
  );
  return { period: period || null, parts, schoolDay: true };
}

/** Next upcoming break window (strictly after `from`), including the next school day. */
export function nextBreakWindow(schedule: ScheduleSettings, from: number) {
  const breaks = schedule.periods
    .filter((p) => p.break)
    .map((p) => ({ key: p.key, label: p.label, start: p.start, end: p.end, startMin: parseTimeToMinutes(p.start) }))
    .sort((a, b) => a.startMin - b.startMin);
  if (!breaks.length) return null;
  for (let day = 0; day < 8; day++) {
    const base = startOfDay(from + day * 86400000, schedule.timezone);
    const parts = zonedParts(base, schedule.timezone);
    if (!schedule.school_days.includes(parts.weekday)) continue;
    for (const b of breaks) {
      const start = zonedTimeToUtc(parts.year, parts.month, parts.day, Math.floor(b.startMin / 60), b.startMin % 60, schedule.timezone);
      if (start > from) {
        return { key: b.key, label: b.label, start: b.start, end: b.end, tomorrow: day === 1, next_school_day: day > 1 };
      }
    }
  }
  return null;
}

/** Next moment in the future that falls inside a break window on a school day. */
export function nextBreakStart(schedule: ScheduleSettings, from: number): number | null {
  let ts = from;
  for (let day = 0; day < 8; day++) {
    const base = startOfDay(ts + day * 86400000, schedule.timezone);
    const parts = zonedParts(base, schedule.timezone);
    if (!schedule.school_days.includes(parts.weekday)) continue;
    const breaks = schedule.periods
      .filter((p) => p.break)
      .map((p) => ({ ...p, startMin: parseTimeToMinutes(p.start), endMin: parseTimeToMinutes(p.end) }))
      .sort((a, b) => a.startMin - b.startMin);
    for (const b of breaks) {
      const start = zonedTimeToUtc(parts.year, parts.month, parts.day, Math.floor(b.startMin / 60), b.startMin % 60, schedule.timezone);
      if (start > from) return start;
    }
    ts = base + 86400000;
  }
  return null;
}

export type AutoDueInfo = {
  due_at: number;
  kind: "big_break" | "next_day";
  label: string;
};

/** The "big break" is the longest configured break period (ties: earlier one). */
function bigBreakWindow(schedule: ScheduleSettings | null | undefined) {
  const breaks = (schedule?.periods || [])
    .filter((period) => period && period.break)
    .map((period) => ({
      key: period.key,
      label: period.label || "Große Pause",
      startMin: parseTimeToMinutes(period.start),
      endMin: parseTimeToMinutes(period.end),
    }))
    .filter((period) => period.endMin > period.startMin);
  if (!breaks.length) return null;
  return breaks.sort((a, b) => b.endMin - b.startMin - (a.endMin - a.startMin) || a.startMin - b.startMin)[0];
}

/**
 * Automatic return time for handed-out devices: the end of the next big break
 * on the same day, otherwise the end of the big break on the following school
 * day. Without configured breaks the device is due the next day at the same
 * local time. All arithmetic uses the school timezone and stays DST-safe.
 */
export function autoReturnDueInfo(from: number, schedule?: ScheduleSettings | null): AutoDueInfo {
  const timezone = schedule?.timezone || "Europe/Berlin";
  const schoolDays = Array.isArray(schedule?.school_days) && schedule!.school_days.length
    ? schedule!.school_days
    : [1, 2, 3, 4, 5];
  const big = bigBreakWindow(schedule);
  const partsAt = (ts: number) => zonedParts(ts, timezone);
  if (big) {
    const today = partsAt(from);
    if (schoolDays.includes(today.weekday)) {
      const endToday = zonedTimeToUtc(today.year, today.month, today.day, Math.floor(big.endMin / 60), big.endMin % 60, timezone);
      if (endToday > from) return { due_at: endToday, kind: "big_break", label: big.label };
    }
    for (let offset = 1; offset <= 14; offset++) {
      const baseDay = startOfDay(from + offset * 86400000, timezone);
      const day = partsAt(baseDay);
      if (!schoolDays.includes(day.weekday)) continue;
      const end = zonedTimeToUtc(day.year, day.month, day.day, Math.floor(big.endMin / 60), big.endMin % 60, timezone);
      return { due_at: end, kind: "next_day", label: big.label };
    }
  }
  const origin = partsAt(from);
  for (let offset = 1; offset <= 14; offset++) {
    const baseDay = startOfDay(from + offset * 86400000, timezone);
    const day = partsAt(baseDay);
    if (!schoolDays.includes(day.weekday)) continue;
    return {
      due_at: zonedTimeToUtc(day.year, day.month, day.day, origin.hour, origin.minute, timezone),
      kind: "next_day",
      label: "Folgetag",
    };
  }
  return { due_at: from + 86400000, kind: "next_day", label: "Folgetag" };
}

export function autoReturnDue(from: number, schedule?: ScheduleSettings | null): number {
  return autoReturnDueInfo(from, schedule).due_at;
}

export function formatDuration(minutes: number): string {
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Add school-period-aligned durations (single/double lesson) to a start time. */
export function addLessonPreset(ts: number, minutes: number): number {
  return ts + minutes * 60000;
}

export function humanTime(ts: number, timezone: string): string {
  const p = zonedParts(ts, timezone);
  return `${p.dateKey} ${String(Math.floor(p.minutes / 60)).padStart(2, "0")}:${String(p.minutes % 60).padStart(2, "0")}`;
}
