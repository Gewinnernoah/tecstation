import { describe, expect, test } from "bun:test";
import { currentPeriod, nextBreakWindow, zonedTimeToUtc, type ScheduleSettings } from "../src/server/time";

const schedule: ScheduleSettings = {
  timezone: "Europe/Berlin",
  school_days: [1, 2, 3, 4, 5],
  periods: [
    { key: "p1", label: "1. Stunde", start: "08:00", end: "08:45" },
    { key: "b1", label: "Pause 1", start: "09:30", end: "09:45", break: true },
    { key: "p2", label: "2. Stunde", start: "09:45", end: "10:30" },
    { key: "b2", label: "Mittagspause", start: "12:50", end: "13:35", break: true }
  ],
  pickup_in_breaks_only: false,
  break_grace_minutes: 0,
  day_start: "08:00",
  day_end: "14:00",
  lesson_presets: []
};

function at(year: number, month: number, day: number, hour: number, minute = 0) {
  return zonedTimeToUtc(year, month, day, hour, minute, schedule.timezone);
}

describe("school schedule", () => {
  test("does not treat a break as a lesson", () => {
    const duringBreak = currentPeriod(schedule, at(2026, 12, 23, 9, 35));
    expect(duringBreak.schoolDay).toBe(true);
    expect(duringBreak.period).toBeNull();
    const duringLesson = currentPeriod(schedule, at(2026, 12, 23, 9, 50));
    expect(duringLesson.period).toMatchObject({ key: "p2", label: "2. Stunde", start: "09:45", end: "10:30" });
  });

  test("returns the next break today and the next school day after the last break", () => {
    expect(nextBreakWindow(schedule, at(2026, 12, 23, 9, 0))).toEqual({
      key: "b1", label: "Pause 1", start: "09:30", end: "09:45", tomorrow: false, next_school_day: false
    });
    expect(nextBreakWindow(schedule, at(2026, 12, 23, 10, 0))).toMatchObject({ key: "b2", start: "12:50", end: "13:35", tomorrow: false, next_school_day: false });
    expect(nextBreakWindow(schedule, at(2026, 12, 23, 24 - 10))).toMatchObject({ key: "b1", tomorrow: true, next_school_day: false });
    expect(nextBreakWindow(schedule, at(2026, 12, 18, 14, 0))).toMatchObject({ key: "b1", tomorrow: false, next_school_day: true });
    expect(nextBreakWindow({ ...schedule, periods: schedule.periods.filter((period) => !period.break) }, at(2026, 12, 23, 8, 0))).toBeNull();
  });
});
