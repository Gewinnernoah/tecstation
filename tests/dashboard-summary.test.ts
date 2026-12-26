import { describe, expect, test } from "bun:test";
import { todaySummaryHtml } from "../src/web/js/views/dashboard.js";
import { roomDisplayLabel, roomNumberLabel, roomText } from "../src/shared/domain.js";

const ctx = (perms: string[]) => ({ has: (key: string) => perms.includes(key) });

describe("dashboard today summary", () => {
  test("shows duties, events, loans and tasks for the day", () => {
    const html = todaySummaryHtml(
      {
        today: {
          duties: [{ title: "Bereitschaft", start: "07:45", end: "08:30" }],
          events: [{ id: "ev-1", title: "Elternabend", starts_at: Date.UTC(2026, 0, 5, 17, 0) }],
          loans: { due: 2, overdue: 1, issued: 3, returned: 1, pickups: 2, requested: 1 },
          tasks: { due: 4, overdue: 2, completed: 1, open: 7 },
        },
      },
      ctx(["lending.request", "tasks.view"]),
      { staff: true }
    );
    expect(html).toContain("id=\"dash-today\"");
    expect(html).toContain("Bereitschaft");
    expect(html).toContain("Elternabend");
    expect(html).toContain("2 heute fällig");
    expect(html).toContain("1 überfällig");
    expect(html).toContain("2 Abholungen offen");
    expect(html).toContain("4 heute fällig");
    expect(html).toContain("7 offen");
    expect(html).not.toContain("undefined");
  });

  test("hides loans without lending right and tasks without task right", () => {
    const html = todaySummaryHtml(
      { today: { duties: [], events: [], loans: { due: 1 }, tasks: { due: 1 } } },
      ctx([])
    );
    expect(html).toContain("Heute keine Dienste oder Veranstaltungen.");
    expect(html).not.toContain("Ausleihen");
    expect(html).not.toContain("Aufgaben");
  });
});

describe("room number labels", () => {
  test("adds the R prefix to numeric room numbers and keeps descriptive names", () => {
    expect(roomText("102")).toBe("R102");
    expect(roomText("R103")).toBe("R103");
    expect(roomText("Aula")).toBe("Aula");
    expect(roomNumberLabel("204")).toBe("R204");
    expect(roomNumberLabel("")).toBe("");
    expect(roomDisplayLabel({ name: "102", number: null })).toBe("R102");
    expect(roomDisplayLabel({ name: "Aula", number: "204" })).toBe("Aula");
  });
});
