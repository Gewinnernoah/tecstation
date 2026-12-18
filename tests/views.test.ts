import { describe, expect, test } from "bun:test";
import { match, registry } from "../src/web/js/router.js";
import "../src/web/js/views/login.js";
import "../src/web/js/views/dashboard.js";
import "../src/web/js/views/account.js";
import "../src/web/js/views/admin.js";
import "../src/web/js/views/analytics.js";
import "../src/web/js/views/calendar.js";
import "../src/web/js/views/events.js";
import "../src/web/js/views/import.js";
import "../src/web/js/views/insights.js";
import "../src/web/js/views/inventory.js";
import "../src/web/js/views/item.js";
import "../src/web/js/views/kb.js";
import "../src/web/js/views/kiosk.js";
import "../src/web/js/views/lending.js";
import "../src/web/js/views/loans.js";
import "../src/web/js/views/mobile-scan.js";
import "../src/web/js/views/my-day.js";
import "../src/web/js/views/prints.js";
import "../src/web/js/views/reserve.js";
import "../src/web/js/views/rooms.js";
import "../src/web/js/views/tickets.js";
import "../src/web/js/views/tasks.js";
import { columnCountLabel } from "../src/web/js/views/tasks.js";
import "../src/web/js/views/task-detail.js";
import "../src/web/js/views/system-check.js";
import "../src/web/js/views/vault.js";
import "../src/web/js/views/wall.js";
import * as eventsView from "../src/web/js/views/events.js";
import * as inventoryView from "../src/web/js/views/inventory.js";
import {
  PRIORITY,
  RECURRENCE,
  ROLE_LABELS,
  STATUS,
  priorityLabel,
  statusLabel,
} from "../src/web/js/views/task-shared.js";
import {
  APPROVAL_STATUSES,
  CONSUMABLE_CATEGORIES,
  CONSUMABLE_REASON_LABELS,
  EVENT_STATUS_LABELS,
  EVENT_STATUSES,
  EVENT_TASK_STATUSES,
  EVENT_TYPES,
  ITEM_CONDITION_LABELS,
  ITEM_STATUS_LABELS,
  LOAN_STATUS_LABELS,
  MATERIAL_AREAS,
  PRINT_STATUS_LABELS,
  PRIORITY_LABELS,
  PRIORITY_VALUES,
  PROJECT_ROLES,
  RECURRENCE_LABELS,
  RECURRENCES,
  REPAIR_SEVERITY_LABELS,
  REPAIR_STATUS_LABELS,
  SCHEDULE_KINDS,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  TICKET_STATUS_LABELS,
  TICKET_STATUSES,
} from "../src/shared/domain.js";
import * as ui from "../src/web/js/ui.js";

const EXPECTED_ROUTES = [
  "/account",
  "/admin/audit",
  "/admin/diagnostics",
  "/admin/import",
  "/admin/settings",
  "/admin/users",
  "/analytics",
  "/calendar",
  "/dashboard",
  "/events",
  "/events/:id",
  "/insights",
  "/inventory",
  "/inventory/:id",
  "/inventory/repairs",
  "/kb",
  "/kb/:slug",
  "/kiosk",
  "/lending",
  "/loans",
  "/loans/:id",
  "/monitoring",
  "/my-day",
  "/prints",
  "/prints/:id",
  "/reserve",
  "/rooms",
  "/rooms/:id",
  "/scan",
  "/system-check",
  "/tasks",
  "/tasks/task/:id",
  "/tickets",
  "/tickets/:id",
  "/vault",
  "/wall",
];

describe("view registration", () => {
  test("loads every page view and registers each route once", () => {
    const paths = registry.map((route) => route.path);
    expect(paths.length).toBe(new Set(paths).size);
    expect([...paths].sort()).toEqual([...EXPECTED_ROUTES].sort());
  });

  test("keeps literal routes ahead of their detail routes", () => {
    expect(match("/inventory/repairs")?.route.path).toBe("/inventory/repairs");
    expect(match("/events")?.route.path).toBe("/events");
    expect(match("/events/ev%2F1")?.route.path).toBe("/events/:id");
    expect(match("/events/ev%2F1")?.params).toEqual({ id: "ev/1" });
    expect(match("/tasks/task/t%2F1")?.route.path).toBe("/tasks/task/:id");
    expect(match("/kb/wlan-gast")?.route.path).toBe("/kb/:slug");
    expect(match("/rooms/r1")?.route.path).toBe("/rooms/:id");
    expect(match("/monitoring")?.route.path).toBe("/monitoring");
    expect(match("/unbekannt")).toBeNull();
  });

  test("formats task board column counts with an optional WIP limit", () => {
    expect(columnCountLabel(0, null)).toBe("0");
    expect(columnCountLabel(2, 1)).toBe("2/1");
    expect(columnCountLabel(0, 3)).toBe("0/3");
  });

  test("keeps the view facades and their tab registries stable", () => {
    expect(typeof eventsView.openEventModal).toBe("function");
    expect(typeof eventsView.statusKind).toBe("function");
    expect(typeof eventsView.toInput).toBe("function");
    expect(inventoryView.TABS.map((tab) => tab.key)).toEqual(["devices", "map", "consumables", "audits", "repairs"]);

    const allPermissions = { has: () => true };
    const fullTabs = inventoryView.tabsHtml("devices", { items: { total: 7 } }, allPermissions);
    for (const label of ["Geräte", "Lagerortkarte", "Verbrauchsmaterial", "Inventuren", "Reparaturen"])
      expect(fullTabs).toContain(label);
    expect(fullTabs).toContain('<span class="count">7</span>');

    const viewOnly = { has: (permission) => permission === "inventory.view" };
    const limitedTabs = inventoryView.tabsHtml("devices", {}, viewOnly);
    expect(limitedTabs).toContain("Geräte");
    expect(limitedTabs).toContain("Lagerortkarte");
    expect(limitedTabs).not.toContain("Inventuren");
    expect(limitedTabs).not.toContain("Reparaturen");
  });
});

describe("shared domain labels", () => {
  test("exposes one source for allowed values and German labels", () => {
    expect(TASK_STATUSES).toEqual(Object.keys(TASK_STATUS_LABELS));
    expect(PRIORITY_VALUES).toEqual(Object.keys(PRIORITY_LABELS));
    expect(RECURRENCES).toEqual(Object.keys(RECURRENCE_LABELS));
    expect(PROJECT_ROLES).toContain("lead");
    expect(EVENT_TYPES).toContain("concert");
    expect(EVENT_STATUSES).toEqual(Object.keys(EVENT_STATUS_LABELS));
    expect(EVENT_TASK_STATUSES).toEqual(["open", "in_progress", "done"]);
    expect(MATERIAL_AREAS).toContain("ton");
    expect(SCHEDULE_KINDS).toContain("soundcheck");
    expect(APPROVAL_STATUSES).toEqual(["pending", "approved", "rejected"]);
    expect(CONSUMABLE_CATEGORIES).toContain("tape");
    expect(CONSUMABLE_REASON_LABELS.consume).toBe("Verbrauch");
    expect(PRIORITY_LABELS.urgent).toBe("Dringend");
  });

  test("uses the shared labels in task badges and selects", () => {
    expect(PRIORITY.urgent[0]).toBe(PRIORITY_LABELS.urgent);
    expect(statusLabel("in_progress")).toBe(TASK_STATUS_LABELS.in_progress);
    expect(priorityLabel("urgent")).toBe("Dringend");
    expect(STATUS.review[0]).toBe("Review");
    expect(RECURRENCE.weekly).toBe("Wöchentlich");
    expect(ROLE_LABELS.lead).toBe("Projektleitung");
    expect(TICKET_STATUSES).toEqual(Object.keys(TICKET_STATUS_LABELS));
  });

  test("builds UI status maps from the shared labels", () => {
    expect(ui.ITEM_STATUS.available[0]).toBe(ITEM_STATUS_LABELS.available);
    expect(ui.ITEM_CONDITION.damaged[0]).toBe(ITEM_CONDITION_LABELS.damaged);
    expect(ui.LOAN_STATUS.overdue[0]).toBe(LOAN_STATUS_LABELS.overdue);
    expect(ui.TICKET_STATUS.in_progress[0]).toBe(TICKET_STATUS_LABELS.in_progress);
    expect(ui.PRINT_STATUS.paused[0]).toBe(PRINT_STATUS_LABELS.paused);
    expect(ui.REPAIR_STATUS.in_repair[0]).toBe(REPAIR_STATUS_LABELS.in_repair);
    expect(ui.REPAIR_SEVERITY.critical[0]).toBe(REPAIR_SEVERITY_LABELS.critical);
    expect(ui.PRIORITY.urgent[0]).toBe("Dringend");
  });
});

