import { describe, expect, test } from "bun:test";
import { match, page, registry } from "../src/web/js/router.js";
import { loginHtml, setupHtml } from "../src/web/js/views/login.js";
import { DEFAULT_LOGIN_SETTINGS } from "../src/shared/login-page.js";
import { brandMarkHtml, setBrandingContext } from "../src/shared/branding.js";
import "../src/web/js/views/dashboard.js";
import "../src/web/js/views/account.js";
import "../src/web/js/views/admin.js";
import "../src/web/js/views/analytics.js";
import "../src/web/js/views/calendar.js";
import "../src/web/js/views/events.js";
import "../src/web/js/views/insights.js";
import "../src/web/js/views/inventory.js";
import "../src/web/js/views/item.js";
import "../src/web/js/views/kb.js";
import * as kioskView from "../src/web/js/views/kiosk.js";
import "../src/web/js/views/lending.js";
import "../src/web/js/views/loans.js";
import "../src/web/js/views/monitoring.js";
import "../src/web/js/views/mobile-scan.js";
import "../src/web/js/views/my-day.js";
import "../src/web/js/views/prints.js";
import { baseName, buildCatalog, buildKitCards, catalogFilters, selection, selectionSummary } from "../src/web/js/views/reserve.js";
import { planHtml } from "../src/web/js/views/rooms.js";
import "../src/web/js/views/tickets.js";
import "../src/web/js/views/tasks.js";
import { columnCountLabel } from "../src/web/js/views/tasks.js";
import "../src/web/js/views/task-detail.js";
import "../src/web/js/views/system-check.js";
import { externalNotificationsSection } from "../src/web/js/views/admin-diagnostics.js";
import "../src/web/js/views/vault.js";
import "../src/web/js/views/wall.js";
import * as adminView from "../src/web/js/views/admin.js";
import { renderPluginsPanel } from "../src/web/js/views/plugin-panel.js";
import { roomComboboxHtml, roomComboboxOptions } from "../src/web/js/views/shared.js";
import * as inventoryView from "../src/web/js/views/inventory.js";
import { filtersHtml } from "../src/web/js/views/inventory-devices.js";
import { auditFooterHtml, auditReportHtml, auditScannerHtml, auditsHtml, printAuditReport } from "../src/web/js/views/inventory-audits.js";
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
import { loanDetailsHtml } from "../src/web/js/views/shared.js";
import { navHtml } from "../src/web/js/app-nav.js";
import { notificationRowsHtml } from "../src/web/js/app-overlays.js";
import { shellHtml } from "../src/web/js/app-shell.js";

const EXPECTED_ROUTES = [
  "/account",
  "/admin/audit",
  "/admin/diagnostics",
  "/admin/settings",
  "/admin/users",
  "/admin/users/:id",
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

  test("shows analytics only to administrators", () => {
    expect(match("/analytics")?.route.view?.roles).toEqual(["admin"]);
    const admin = navHtml({ me: { user: { role: "admin", permissions: [] } }, badges: {} });
    const staff = navHtml({ me: { user: { role: "staff", permissions: ["monitoring.view"] } }, badges: {} });
    expect(admin).toContain('href="#/analytics"');
    expect(staff).not.toContain('href="#/analytics"');
  });

  test("hides Ausstattung, inventory and scan from teachers and keeps diagnostics admin-only", () => {
    const teacher = { role: "teacher", permissions: ["inventory.view", "lending.request", "prints.request", "events.view", "tasks.view"] };
    const teacherNav = navHtml({ me: { user: teacher }, badges: {} });
    expect(teacherNav).not.toContain('href="#/inventory"');
    expect(teacherNav).not.toContain('href="#/inventory/repairs"');
    expect(teacherNav).not.toContain('href="#/scan"');
    expect(teacherNav).not.toContain('href="#/reserve"');
    expect(teacherNav).not.toContain('href="#/lending"');
    expect(teacherNav).toContain('href="#/tasks"');
    expect(teacherNav).not.toContain("Ausstattung");
    expect(teacherNav).toContain('href="#/calendar"');
    const staffAllNav = navHtml({ me: { user: { role: "staff", permissions: ["inventory.view", "lending.request", "lending.process"] } }, badges: {} });
    expect(staffAllNav).toContain("Ausstattung");
    expect(staffAllNav).toContain('href="#/reserve"');
    expect(staffAllNav).toContain('href="#/lending"');
    for (const path of ["/inventory", "/inventory/repairs", "/inventory/i1", "/scan", "/reserve", "/lending"]) {
      expect(match(path)?.route.view?.hideRoles).toContain("teacher");
    }
    expect(match("/admin/diagnostics")?.route.view?.roles).toEqual(["admin"]);
    expect(match("/system-check")?.route.view?.roles).toEqual(["admin"]);
    const staffNav = navHtml({ me: { user: { role: "staff", permissions: ["inventory.view", "diagnostics.view"] } }, badges: {} });
    expect(staffNav).not.toContain('href="#/admin/diagnostics"');
    expect(staffNav).not.toContain('href="#/system-check"');
    const adminNav = navHtml({ me: { user: { role: "admin", permissions: [] } }, badges: {} });
    expect(adminNav).toContain('href="#/admin/diagnostics"');
    expect(adminNav).toContain('href="#/system-check"');
  });

  test("renders the external notification queue with errors and retry buttons", () => {
    const created = Date.now() - 5000;
    const html = externalNotificationsSection({
      counts: { pending: 1, failed: 1, sent: 2, filtered: 0 },
      deliveries: [
        {
          id: "d-failed",
          channel: "webhook",
          target: "https://hooks.example/…",
          status: "failed",
          attempts: 3,
          error: "<img src=x onerror=alert(1)>",
          created_at: created,
          sent_at: null,
          title: "Sicherung <b>kaputt</b>",
          kind: "backup.failed",
          level: "crit",
          can_retry: true,
        },
        {
          id: "d-pending",
          channel: "plugin:stashcat",
          target: "team@example.org:channel",
          status: "pending",
          attempts: 1,
          error: "SMTP-Zeitüberschreitung.",
          created_at: created,
          sent_at: null,
          title: "Ausleihe überfällig",
          kind: "loan.overdue",
          level: "warn",
          can_retry: false,
        },
        {
          id: "d-sent",
          channel: "email",
          target: "team@example.org",
          status: "sent",
          attempts: 1,
          error: null,
          created_at: created,
          sent_at: Date.now() - 1000,
          title: "Gesendet",
          kind: "ticket.created",
          level: "info",
          can_retry: false,
        },
      ],
    });
    expect(html).toContain("Externe Benachrichtigungen");
    expect(html).toContain("Versandwarteschlange");
    expect(html).toContain("1 fehlgeschlagen");
    expect(html).toContain("1 ausstehend");
    expect(html).toContain("2 gesendet");
    expect(html).toContain("Fehlgeschlagen");
    expect(html).toContain("Ausstehend");
    expect(html).toContain("Erweiterung stashcat");
    expect(html).toContain("Fehler:");
    expect(html).toContain("Letzter Fehler:");
    expect(html).toContain("SMTP-Zeitüberschreitung.");
    expect(html).toContain("Gesendet:");
    expect(html).toContain('data-retry-delivery="d-failed"');
    expect(html).not.toContain('data-retry-delivery="d-pending"');
    expect(html).not.toContain('data-retry-delivery="d-sent"');
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("Sicherung &lt;b&gt;kaputt&lt;/b&gt;");

    expect(html).toContain("2 von 2 offenen Einträgen angezeigt.");
    expect(html).not.toContain("data-more-deliveries");

    const more = externalNotificationsSection({
      counts: { pending: 1, failed: 2, sent: 0, filtered: 0 },
      deliveries: [
        {
          id: "d-old",
          channel: "webhook",
          target: "https://hooks.example/…",
          status: "failed",
          attempts: 3,
          error: "Fehler",
          created_at: created,
          sent_at: null,
          title: "Alter Fehler",
          kind: "backup.failed",
          level: "crit",
          can_retry: true,
        },
      ],
      page: { limit: 50, offset: 0, unresolved_total: 3, has_more: true, next_offset: 1, history: true },
    });
    expect(more).toContain("1 von 3 offenen Einträgen angezeigt.");
    expect(more).toContain("data-more-deliveries");
    expect(more).toContain('data-offset="1"');

    const empty = externalNotificationsSection({ counts: { pending: 0, failed: 0, sent: 0, filtered: 0 }, deliveries: [] });
    expect(empty).toContain("Keine externen Benachrichtigungen in der Warteschlange.");
    expect(empty).not.toContain("data-retry-delivery");
    expect(empty).not.toContain("data-more-deliveries");
  });

  test("shows the task page to teachers only with tasks.view", () => {
    const permissions = ["inventory.view", "lending.request", "prints.request", "events.view"];
    const without = navHtml({ me: { user: { role: "teacher", permissions } }, badges: {} });
    expect(without).not.toContain('href="#/tasks"');
    const withTasks = navHtml({ me: { user: { role: "teacher", permissions: [...permissions, "tasks.view"] } }, badges: {} });
    expect(withTasks).toContain('href="#/tasks"');
    for (const path of ["/tasks", "/tasks/task/t1"]) {
      const view = match(path)?.route.view;
      expect(view?.permission).toBe("tasks.view");
      expect(view?.hideRoles).toBeUndefined();
    }
  });

  test("shows ticket pages and navigation only with tickets.view", () => {
    const permissions = ["inventory.view", "lending.request", "prints.request", "events.view"];
    const without = navHtml({ me: { user: { role: "teacher", permissions } }, badges: {} });
    expect(without).not.toContain('href="#/tickets"');
    const withTickets = navHtml({ me: { user: { role: "teacher", permissions: [...permissions, "tickets.view"] } }, badges: {} });
    expect(withTickets).toContain('href="#/tickets"');
    for (const path of ["/tickets", "/tickets/t1"]) {
      const view = match(path)?.route.view;
      expect(view?.permissions).toEqual(["tickets.view"]);
      expect(view?.hideRoles).toBeUndefined();
    }
  });

  test("keeps Ausstattung links away from teacher loan and calendar views", () => {
    const perms = ["inventory.view", "lending.request"];
    const teacherCtx = { user: { role: "teacher" }, has: (perm: string) => perms.includes(perm), query: new URLSearchParams() };
    const loansHtml = match("/loans")?.route.view.render({ loans: [], total: 0, filter: "open", mine: false }, teacherCtx);
    expect(loansHtml).not.toContain('href="#/reserve"');
    expect(loansHtml).toContain('href="#/calendar"');
    const from = new Date(2026, 11, 14).getTime();
    const calendarData = { from, to: from + 7 * 86400000, anchor: "2026-12-16", week: "2026-12-14", view: "week", loans: [], events: [] };
    expect(match("/calendar")?.route.view.render(calendarData, teacherCtx)).not.toContain('href="#/reserve"');
    const staffCtx = { ...teacherCtx, user: { role: "staff" }, has: (perm: string) => [...perms, "lending.view_all"].includes(perm) };
    expect(match("/loans")?.route.view.render({ loans: [], total: 0, filter: "open", mine: false }, staffCtx)).toContain('href="#/reserve"');
    expect(match("/calendar")?.route.view.render(calendarData, staffCtx)).toContain('href="#/reserve"');
  });

  test("gates rooms, plan and the account e-mail with members.view", () => {
    expect(match("/rooms")?.route.view?.permission).toBe("members.view");
    expect(match("/rooms/r1")?.route.view?.permission).toBe("members.view");
    const memberNav = navHtml({ me: { user: { role: "teacher", permissions: ["members.view"] } }, badges: {} });
    expect(memberNav).toContain('href="#/rooms"');
    const plainNav = navHtml({ me: { user: { role: "teacher", permissions: ["monitoring.view"] } }, badges: {} });
    expect(plainNav).not.toContain('href="#/rooms"');
    const view = match("/account")?.route.view;
    const data = {
      me: { user: { id: "u1", username: "t", display_name: "Test", email: "test@example.org", role: "teacher", permissions: [], subject: null, class_code: null, card_code: null, last_login_at: null, avatar_color: null, avatar_file: "uploads/avatars/a.jpg", avatar_url: "/files/uploads/avatars/a.jpg", must_change_password: 0, idle_minutes_effective: 30 } },
      sessions: [],
      passkeys: [],
      twoFactor: { required: false },
    };
    const withMember = view.render(data, { has: (perm) => perm === "members.view" });
    expect(withMember).toContain("E-Mail");
    expect(withMember).toContain("test@example.org");
    expect(withMember).toContain('id="account-avatar-edit"');
    expect(withMember).toContain('<img src="/files/uploads/avatars/a.jpg"');
    expect(withMember).toContain('id="pw-current"');
    expect(withMember).toContain('id="account-logout"');
    const forced = view.render({ ...data, me: { ...data.me, user: { ...data.me.user, must_change_password: 1 } } }, { has: () => false });
    expect(forced).not.toContain('id="pw-current"');
    expect(forced).toContain('id="pw-new"');
    expect(forced).toContain('id="pw-repeat"');
    const without = view.render(data, { has: () => false });
    expect(without).not.toContain("E-Mail");
    expect(without).not.toContain("test@example.org");
    expect(without).toContain('id="account-logout"');
  });

  test("renders the full user management page with escaped profile data", () => {
    const view = match("/admin/users/:id")?.route.view;
    const html = view.render({
      user: { id: "u1", username: "x", display_name: "<img src=x onerror=alert(1)>", role: "teacher", active: true, permissions: [], denied_permissions: [] },
      meta: { permission_groups: [], permission_labels: {}, role_labels: { teacher: "Lehrkraft" } },
      presets: [],
      activity: { loans: [], tickets: [], audit: [], logins: [], passkeys: [], sessions: [] },
    });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
    expect(html).toContain('id="user-form"');
    expect(html).toContain('id="user-activity-card"');
    expect(html).toContain('href="#/admin/users"');
  });

  test("shows the fingerprint card only to staff and administrators", () => {
    const view = match("/account")?.route.view;
    const base = {
      me: { user: { id: "u1", username: "t", display_name: "Test", role: "teacher", permissions: [], idle_minutes_effective: 30 } },
      sessions: [],
      passkeys: [],
      twoFactor: { required: false, enabled: false },
    };
    const teacher = view.render(base, { has: () => false });
    expect(teacher).not.toContain("Fingerabdruck / Windows Hello");
    expect(teacher).not.toContain('id="add-passkey"');
    expect(teacher).not.toContain("Fingerabdrücke");
    const staff = view.render({ ...base, me: { ...base.me, user: { ...base.me.user, role: "staff" } } }, { has: () => false });
    expect(staff).toContain("Fingerabdruck / Windows Hello");
    expect(staff).toContain('id="add-passkey"');
  });

  test("shows the current user on the kiosk lock screen", () => {
    const view = match("/kiosk")?.route.view;
    const html = view.render(
      { queue: { pickups: [], returns: [], pending: [] }, today: { schedule: {} } },
      {
        user: { id: "u1", display_name: "Frau Kiosk", username: "kiosk.team" },
        refs: { branding: {}, school: {} },
        schoolName: () => "Testschule",
        has: () => true
      }
    );
    expect(html).toContain('id="kiosk-lock-user"');
    expect(html).toContain("Frau Kiosk");
    expect(html).toContain("@kiosk.team");
    expect(html).toContain('id="kiosk-unlock-logout"');
    expect(html).not.toContain('id="kiosk-unlock-cancel"');
    expect(html).toContain('id="kiosk-fullscreen"');
    expect(html).toContain('id="kiosk-exit" type="button"');
    expect(html).not.toContain('href="#/dashboard" id="kiosk-exit"');
    expect(html).toContain('id="kiosk-camera-btn"');
    expect(html).toContain('id="kiosk-camera-wrap" class="mt-2" hidden');
    expect(html).toContain('id="kiosk-camera"');
    expect(html).toContain('id="kiosk-camera-stop"');
    expect(html).toContain("auch per Kamera");
    expect(html).not.toContain("undefined");
  });

  test("keeps the last completed kiosk loan permanently available", () => {
    const view = match("/kiosk")?.route.view;
    const ctx = {
      user: { id: "u1", display_name: "Frau Kiosk", username: "kiosk.team" },
      refs: { branding: {}, school: {} },
      schoolName: () => "Testschule",
      has: () => true
    };
    const queue = { pickups: [], returns: [], pending: [] };
    const withLast = view.render({ queue, today: { schedule: {} }, last_completed: { id: "l1", code: "L-0042", kind: "return", at: Date.now() } }, ctx);
    expect(withLast).toContain('id="kiosk-last-completed"');
    expect(withLast).toContain("Letzter Vorgang");
    expect(withLast).toContain("L-0042");
    expect(withLast).toContain("Rückgabe abgeschlossen");
    expect(withLast).toContain('id="kiosk-last-details"');
    expect(withLast).toContain('id="kiosk-last-print"');
    expect(withLast).toContain("Beleg drucken");
    expect(withLast).not.toContain("undefined");
    const withoutLast = view.render({ queue, today: { schedule: {} } }, ctx);
    expect(withoutLast).not.toContain('id="kiosk-last-completed"');
    expect(withoutLast).not.toContain("undefined");
  });

  test("stores the last completed kiosk loan per account", () => {
    const store = new Map<string, string>();
    const previous = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)); }
    };
    try {
      kioskView.rememberCompletedLoan("user-a", "return", { id: "loan-9", code: "L-0009" });
      expect(kioskView.readLastCompleted("user-a")).toMatchObject({ id: "loan-9", code: "L-0009", kind: "return" });
      expect(kioskView.readLastCompleted("user-b")).toBeNull();
      kioskView.rememberCompletedLoan("user-b", "issue", { id: "loan-10", code: "L-0010" });
      expect(kioskView.readLastCompleted("user-a")?.code).toBe("L-0009");
      expect(kioskView.readLastCompleted("user-b")?.kind).toBe("issue");
    } finally {
      if (previous === undefined)
        delete (globalThis as any).localStorage;
      else
        (globalThis as any).localStorage = previous;
    }
  });

  test("opens, focuses and closes the kiosk window through the shared helper", async () => {
    const kioskWindow = await import("../src/web/js/kiosk-window.js");
    expect(kioskWindow.isKioskWindow()).toBe(false);
    const previousWindow = (globalThis as any).window;
    const previousLocation = (globalThis as any).location;
    try {
      const focusCalls: string[] = [];
      const opened: any = { name: "", opener: null, focus: () => focusCalls.push("focus") };
      const openCalls: any[] = [];
      (globalThis as any).location = { pathname: "/", hash: "" };
      (globalThis as any).window = { name: "", opener: null, closed: false, open: (...args: any[]) => { openCalls.push(args); return opened; } };
      expect(kioskWindow.openKioskWindow()).toBe(true);
      expect(openCalls[0]?.[0]).toBe("/#/kiosk");
      expect(openCalls[0]?.[1]).toBe(kioskWindow.KIOSK_WINDOW_NAME);
      expect(focusCalls).toEqual(["focus"]);

      (globalThis as any).window = { name: "", opener: null, closed: false, open: () => null };
      expect(kioskWindow.openKioskWindow()).toBe(false);
      expect((globalThis as any).location.hash).toBe("#/kiosk");

      (globalThis as any).location = { pathname: "/", hash: "" };
      (globalThis as any).window = { name: kioskWindow.KIOSK_WINDOW_NAME, opener: null, closed: false, close() { this.closed = true; } };
      expect(kioskWindow.isKioskWindow()).toBe(true);
      expect(kioskWindow.exitKiosk()).toBe(true);
      expect((globalThis as any).window.closed).toBe(true);
      expect((globalThis as any).location.hash).toBe("");

      (globalThis as any).window = { name: "", opener: null, closed: false, close() {} };
      expect(kioskWindow.exitKiosk()).toBe(false);
      expect((globalThis as any).location.hash).toBe("#/dashboard");

      let blocked = false;
      (globalThis as any).window = { name: "", opener: null, closed: false, close() {} };
      expect(kioskWindow.exitKiosk({ closeWindow: true, onBlocked: () => { blocked = true; } })).toBe(true);
      await Bun.sleep(180);
      expect(blocked).toBe(true);

      const lockStore = new Map<string, string>();
      const previousSession = (globalThis as any).sessionStorage;
      (globalThis as any).sessionStorage = {
        getItem: (key: string) => lockStore.get(key) ?? null,
        setItem: (key: string, value: string) => { lockStore.set(key, String(value)); },
        removeItem: (key: string) => { lockStore.delete(key); }
      };
      try {
        kioskWindow.setKioskLocked(true);
        expect(kioskWindow.isKioskLocked()).toBe(true);
        expect(lockStore.get(kioskWindow.KIOSK_LOCK_KEY)).toBe("1");
        kioskWindow.setKioskLocked(false);
        expect(kioskWindow.isKioskLocked()).toBe(false);
        expect(lockStore.has(kioskWindow.KIOSK_LOCK_KEY)).toBe(false);
      } finally {
        if (previousSession === undefined)
          delete (globalThis as any).sessionStorage;
        else
          (globalThis as any).sessionStorage = previousSession;
        kioskWindow.setKioskLocked(false);
      }
    } finally {
      if (previousWindow === undefined)
        delete (globalThis as any).window;
      else
        (globalThis as any).window = previousWindow;
      if (previousLocation === undefined)
        delete (globalThis as any).location;
      else
        (globalThis as any).location = previousLocation;
    }
  });

  test("keeps the dashboard compact with primary cards and collapsed overviews", () => {
    const view = match("/dashboard")?.route.view;
    const now = Date.now();
    const loans = Array.from({ length: 8 }, (_, index) => ({
      id: `l${index + 1}`, code: `L-${index + 1}`, status: index === 0 ? "overdue" : "issued",
      starts_at: now - 3600000, due_at: now + (index + 1) * 900000,
      teacher_name: `Lehrkraft ${index + 1}`, room_name: "R101", item_names: `Beamer ${index + 1}`
    }));
    const dashboard = {
      stats: {
        active_loans: 8, due_today: 2, pending_requests: 1, prints_active: 2,
        open_tickets: 3, urgent_tickets: 1, unread_notifications: 2,
        avg_network_score: 82, repairs_open: 1, low_stock: 2
      },
      loans: { list: loans, my_pending: 0 },
      prints: Array.from({ length: 6 }, (_, index) => ({ id: `p${index}`, title: `Druck ${index}`, code: `P-${index}`, status: index === 0 ? "printing" : "queued", progress: 40, printer_name: "Drucker 1", teacher_name: "Frau Test" })),
      tickets: { list: Array.from({ length: 6 }, (_, index) => ({ id: `t${index}`, code: `T-${index}`, title: `Ticket ${index}`, status: "open", priority: "normal", category_name: "Technik", created_at: now - index * 60000 })) },
      notifications: [{ id: "n1", title: "Hinweis", body: "Bitte prüfen", level: "warn", created_at: now - 60000 }],
      overdue_worklist: { total: 2, groups: [{ teacher_name: "Frau Test", count: 2, oldest_due_at: now - 7200000, loans: [{ item_names: "Beamer" }] }] },
      network: { score: 82, poor: [], outages: [] },
      inventory: [{ status: "available", c: 10 }, { status: "borrowed", c: 4 }, { status: "defective", c: 1 }],
      charging_due: 1,
      low_stock: { consumables: [{ name: "Tape", qty: 1, unit: "Rolle", min_qty: 3 }], filaments: [] },
      system: { uptime_seconds: 7200 },
      schedule: { school_day: true, current_period: { key: "p7", label: "7. Stunde", start: "13:35", end: "14:20" }, current_break: null, next_break: { key: "b1", label: "Große Pause", start: "09:30", end: "09:45", tomorrow: false }, pickup_in_breaks_only: false, breaks: [{ label: "Große Pause", start: "09:30", end: "09:45", activeNow: false }] }
    };
    const ctx = {
      user: { id: "u1", role: "staff", display_name: "Herr Team" },
      has: (permission: string) => ["lending.process", "lending.view_all", "lending.request", "lending.approve", "inventory.view", "inventory.manage", "monitoring.view", "prints.request", "tickets.view", "tickets.view_all", "insights.view", "members.view", "plugin.3d-print.use", "plugin.events.use", "plugin.network-diagnostics.use"].includes(permission),
      openNotifications: () => {}, openHelp: () => {}
    };
    const systemCheck = { overall: "warn", counts: { ok: 5, warn: 1, crit: 0 }, checks: [{ title: "Backup", detail: "Älter als 24 Stunden", status: "warn" }] };
    const insights = { insights: [{ severity: "warning", title: "Hinweis", detail: "Detail", action: null }] };
    const html = view.render({ dashboard, insights, systemCheck, myDay: null }, ctx);
    expect(html).toContain("dash-shortcuts");
    expect(html).toContain("dash-stats");
    expect(html).toContain('id="dash-fold-ops"');
    expect(html).toContain('id="dash-fold-service"');
    expect(html).not.toContain('<details class="dash-fold" open');
    expect(html).toContain("Betrieb &amp; System");
    expect(html).toContain("Druck, Support &amp; Hinweise");
    expect(html).not.toContain("System: Einige Punkte prüfen");
    expect(html).toContain("13:35–14:20");
    expect(html).toContain("Nächste Pause");
    expect(html).toContain("09:30–09:45");
    const adminHtml = view.render({ dashboard, insights, systemCheck, myDay: null }, {
      ...ctx,
      user: { id: "u3", role: "admin", display_name: "Herr Admin" },
      has: () => true
    });
    expect(adminHtml).toContain("System: Einige Punkte prüfen");
    expect(html).toContain("+3 weitere Ausleihen");
    expect(html).toContain("+2 weitere Tickets");
    expect(html).toContain("+2 weitere Aufträge");
    expect((html.match(/data-return-loan=/g) || []).length).toBe(5);
    expect(html).toContain("L-5");
    expect(html).not.toContain("L-6");
    expect(html).not.toContain("Ticket 4");
    expect(html).not.toContain("Druck 4");
    expect(html).not.toContain("undefined");

    const teacherData = {
      dashboard,
      insights: null,
      systemCheck: null,
      myDay: {
        tasks: { list: Array.from({ length: 6 }, (_, index) => ({ id: `tk${index}`, title: `Aufgabe ${index}`, priority: "normal", overdue: false })), overdue: [], today: [], open_count: 6 },
        events: [], event_tasks: [], prints: [], notifications: [], loans: { mine: [] }
      }
    };
    const teacherBasePermissions = ["events.view", "inventory.view", "lending.request", "prints.request", "plugin.events.use", "plugin.3d-print.use"];
    const teacherHtml = view.render(teacherData, {
      ...ctx,
      user: { id: "u2", role: "teacher", display_name: "Frau Test" },
      has: (permission: string) => teacherBasePermissions.includes(permission)
    });
    expect(teacherHtml).not.toContain("Meine Aufgaben");
    expect(teacherHtml).not.toContain("Aufgabe 3");
    expect(teacherHtml).not.toContain('href="#/tasks"');
    expect(teacherHtml).not.toContain("Gerätestatus");
    expect(teacherHtml).not.toContain('href="#/reserve"');
    expect(teacherHtml).not.toContain('href="#/lending"');
    expect(teacherHtml).not.toContain("Support-Tickets");
    expect(teacherHtml).not.toContain("Problem melden");
    expect(teacherHtml).not.toContain('href="#/tickets"');
    expect(teacherHtml).not.toContain("Meine Tickets");
    expect(teacherHtml).toContain("Meine Ausleihen");
    expect(teacherHtml).not.toContain("undefined");
    const teacherWithTasks = view.render(teacherData, {
      ...ctx,
      user: { id: "u2", role: "teacher", display_name: "Frau Test" },
      has: (permission: string) => [...teacherBasePermissions, "tasks.view"].includes(permission)
    });
    expect(teacherWithTasks).toContain("Meine Aufgaben");
    expect(teacherWithTasks).toContain("Aufgabe 3");
    expect(teacherWithTasks).toContain('href="#/tasks"');
    const teacherWithTickets = view.render(teacherData, {
      ...ctx,
      user: { id: "u2", role: "teacher", display_name: "Frau Test" },
      has: (permission: string) => [...teacherBasePermissions, "tickets.view"].includes(permission)
    });
    expect(teacherWithTickets).toContain("Support-Tickets");
    expect(teacherWithTickets).toContain("Problem melden");
    expect(teacherWithTickets).toContain('href="#/tickets"');
  });

  test("renders complete loan details for kiosk reopen and printing", () => {
    const start = new Date(2026, 11, 21, 9, 0).getTime();
    const html = loanDetailsHtml({
      id: "l1", code: "L-0042", status: "returned", teacher_name: "Frau Test", room_name: "R101",
      starts_at: start, due_at: start + 3600000, issued_at: start + 60000, returned_at: start + 120000,
      issued_by_name: "Herr Team", returned_by_name: "Frau Team", requested_by_name: "Frau Test",
      approved_by_name: "Frau Freigabe", notes: "Bitte Tragetasche mitgeben",
      purpose: "Beamer für die 8b", condition_out: "good", condition_in: "used",
      signature_issue: "signatures/issue.png", signature_return: "signatures/return.png",
      overrides: [{ reason: "Pause verpasst" }],
      comments: [{ author_name: "Herr Team", body: "Alles vollständig zurück", created_at: start + 180000 }],
      items: [{ id: "i1", loan_item_id: "li1", name: "Beamer", inv_no: "INV-1", category: "Präsentation", storage_label: "A · B", condition_out: "good", condition_in: "used", returned: 1, note: "Kratzer am Gehäuse", condition_photos_out: ["loans/out.jpg"], condition_photos_in: [] }]
    });
    for (const text of ["L-0042", "Frau Test", "R101", "Beamer für die 8b", "Beamer", "INV-1", "Kratzer am Gehäuse", "Pause verpasst", "Herr Team", "Frau Team", "Frau Freigabe", "Bitte Tragetasche mitgeben", "Alles vollständig zurück"])
      expect(html).toContain(text);
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("signatures/");
    expect(html).not.toContain("noch nicht unterschrieben");
    expect(html).toContain("nicht gespeichert");
  });

  test("keeps the receipt available without stored signature images", () => {
    const view = match("/loans/:id")?.route.view;
    const start = new Date(2026, 11, 21, 9, 0).getTime();
    const html = view.render({
      loan: {
        id: "l1", code: "L-0042", status: "returned", teacher_id: "u1", teacher_name: "Frau Test",
        room_name: "R101", starts_at: start, due_at: start + 3600000, issued_at: start + 60000,
        returned_at: start + 120000, issued_by_name: "Herr Team", returned_by_name: "Frau Team",
        signature_issue: "signatures/issue.png", signature_return: "signatures/return.png",
        overrides: [], condition_out: "good", condition_in: "used",
        items: [{ id: "i1", loan_item_id: "li1", name: "Beamer", inv_no: "INV-1", storage_label: "A · B", returned: 1, condition_out: "good", condition_in: "used", condition_photos_out: [], condition_photos_in: [] }],
        comments: []
      }
    }, { has: () => true, user: { id: "admin", role: "admin" }, query: new URLSearchParams() });
    expect(html).toContain('id="print-receipt"');
    expect(html).not.toContain("/files/signatures/");
    expect(html).toContain("nicht gespeichert");
  });

  test("keeps the calendar on one page without the print queue", () => {
    const view = match("/calendar")?.route.view;
    const from = new Date(2026, 11, 14).getTime();
    const to = from + 7 * 86400000;
    const loans = Array.from({ length: 6 }, (_, index) => ({
      id: `l${index}`, code: `L${index}`, status: index === 0 ? "overdue" : "approved",
      starts_at: from + 9 * 3600000 + index * 60000, due_at: from + 10 * 3600000 + index * 60000,
      teacher_name: "Frau Test", room_name: "R101", item_names: `Beamer ${index}`,
    }));
    const events = [{ id: "e1", title: "Konzert", starts_at: from + 16 * 3600000, ends_at: from + 18 * 3600000, status: "live" }];
    const base = { from, to, anchor: "2026-12-16", week: "2026-12-14", loans, events, prints: [{ id: "p1", title: "Druckauftrag", status: "queued" }] };
    const ctx = { has: (perm) => ["inventory.view", "lending.request"].includes(perm), query: new URLSearchParams() };
    const week = view.render({ ...base, view: "week" }, ctx);
    expect(week).toContain("calendar-page");
    expect(week).toContain("calendar-week-grid");
    expect(week).toContain("calendar-toolbar");
    expect(week).toContain("+3 weitere");
    expect(week).toMatch(/class="cal-more" href="[^"]*view=day"/);
    expect(week).not.toContain("Druckwarteschlange");
    expect(week).not.toContain("Druckauftrag");

    const month = view.render({ ...base, view: "month", anchor: "2026-12-01", from: new Date(2026, 10, 30).getTime(), to: new Date(2027, 0, 4).getTime() }, ctx);
    expect(month).toContain("calendar-month-grid");
    expect(month).toContain("--calendar-weeks:5");
    expect(month).toContain("month-more");
    expect(month).not.toContain("Druckwarteschlange");

    const manyLoans = Array.from({ length: 26 }, (_, index) => ({
      id: `m${index}`, code: `M${index}`, status: "approved",
      starts_at: from + 8 * 3600000 + index * 60000, due_at: from + 8 * 3600000 + index * 60000 + 1800000,
      teacher_name: "Frau Test", room_name: "R101", item_names: `Kamera ${index}`,
    }));
    const day = view.render({ ...base, view: "day", anchor: "2026-12-14", loans: manyLoans, events: [] }, ctx);
    expect(day).toContain("calendar-day-card");
    expect(day).toContain("day-agenda");
    expect((day.match(/class="cal-item/g) || []).length).toBe(26);
    expect(day).not.toContain("cal-more");
    expect(day).not.toContain("Druckwarteschlange");
    expect(day).not.toContain("undefined");
  });

  test("keeps the task overview compact and puts project filters behind a toggle", () => {
    const view = match("/tasks")?.route.view;
    const task = (index: number) => ({ id: `t${index}`, title: `Aufgabe ${index}`, project_key: "TEC", status: "open", priority: "normal", overdue: false, due_at: null, assignee_name: "Max", assignee_color: null });
    const dash = {
      projects: [{ id: "p1", key: "TEC", name: "Technik", description: "Alles", color: "#5cc8a0", visibility: "public", progress: 40, done: 2, total: 5, open: 3, overdue: 1 }],
      my_tasks: Array.from({ length: 10 }, (_, index) => task(index)),
      overdue: [{ ...task(0), overdue: true, priority: "high", due_at: Date.now() - 3600000 }],
      due_today: [{ ...task(1), due_at: Date.now() + 3600000 }],
      recent_done: [],
      active_sprints: [],
      workload: [{ user_id: "u1", name: "Max", color: null, open: 4, overdue: 1 }],
      stats: { my_open: 10, my_overdue: 1, my_due_today: 1, my_done_week: 3, open_bugs: 2, projects: 1 },
    };
    const ctx = { has: () => true, query: new URLSearchParams(), user: { id: "u1" } };
    const html = view.render({ mode: "overview", dash }, ctx);
    expect(html).toContain("task-hero-stats");
    expect(html).toContain("Dringend zuerst");
    expect(html).toContain("Meine Aufgaben");
    expect(html).toContain("Weitere 2 Aufgaben anzeigen");
    expect(html).toContain("data-overview-hidden");
    expect(html).toContain("Projekte");
    expect(html).not.toContain("undefined");

    const empty = view.render({ mode: "overview", dash: { ...dash, projects: [], my_tasks: [], overdue: [], due_today: [], recent_done: [], active_sprints: [], workload: [], stats: { my_open: 0, my_overdue: 0, my_due_today: 0, my_done_week: 0, open_bugs: 0, projects: 0 } } }, ctx);
    expect(empty).toContain("Noch kein Projekt");
    expect(empty).toContain('id="task-empty-project"');
    expect(empty).not.toContain("task-hero-stats");

    const projectData = {
      project: { id: "p1", key: "TEC", name: "Technik", description: "Test", color: "#5cc8a0", visibility: "public", can_manage: false },
      boards: [{ id: "b1", name: "Board", is_default: 1, columns: [{ id: "c1", name: "Offen", color: "#5cc8a0", wip_limit: null }] }],
      tasks: [], members: [], labels: [], sprints: [],
      stats: { total: 0, open: 0, done: 0, progress: 0, overdue: 0 },
    };
    const boardHtml = view.render({ mode: "project", view: "board", data: projectData }, ctx);
    expect(boardHtml).toContain('<details class="task-filters">');
    expect(boardHtml).not.toContain('<details class="task-filters" open');
    expect(boardHtml).toContain('id="task-filter-search"');
    const activeCtx = { ...ctx, query: new URLSearchParams("fstatus=open&fpriority=high") };
    const activeHtml = view.render({ mode: "project", view: "board", data: projectData }, activeCtx);
    expect(activeHtml).toContain('<details class="task-filters" open>');
    expect(activeHtml).toContain(">2 aktiv<");
  });

  test("renders the task page read-only when a teacher only has tasks.view", () => {
    const view = match("/tasks")?.route.view;
    const readOnly = { has: (permission: string) => permission === "tasks.view", query: new URLSearchParams(), user: { id: "u2", role: "teacher" } };
    const task = { id: "t1", title: "Aufgabe 1", description: "", project_key: "TEC", status: "open", priority: "normal", overdue: false, due_at: null, assignee_name: "Max", assignee_color: null, labels: [], checklist_done: 0, checklist_total: 0, comment_count: 0, dependency_open: 0, estimate_minutes: 0 };
    const dash = {
      projects: [{ id: "p1", key: "TEC", name: "Technik", description: "Alles", color: "#5cc8a0", visibility: "public", progress: 0, done: 0, total: 1, open: 1, overdue: 0 }],
      my_tasks: [task], overdue: [], due_today: [], recent_done: [], active_sprints: [], workload: [],
      stats: { my_open: 1, my_overdue: 0, my_due_today: 0, my_done_week: 0, open_bugs: 0, projects: 1 },
    };
    const overview = view.render({ mode: "overview", dash }, readOnly);
    expect(overview).not.toContain('id="task-new-project"');
    const emptyOverview = view.render({ mode: "overview", dash: { ...dash, projects: [], my_tasks: [], stats: { ...dash.stats, projects: 0 } } }, readOnly);
    expect(emptyOverview).not.toContain('id="task-empty-project"');
    expect(emptyOverview).toContain("noch keine Projekte freigegeben");
    const project = {
      project: { id: "p1", key: "TEC", name: "Technik", description: "Test", color: "#5cc8a0", visibility: "public", can_manage: false, can_contribute: false },
      boards: [{ id: "b1", name: "Board", is_default: 1, columns: [{ id: "c1", name: "Offen", color: "#5cc8a0", wip_limit: null }] }],
      tasks: [{ ...task, board_id: "b1", column_id: "c1", labels: [] }], members: [], labels: [], sprints: [], templates: [], events: [], activity: [],
      stats: { total: 1, open: 1, done: 0, progress: 0, overdue: 0, by_status: { open: 1 }, workload: [], velocity: [], burndown: [], sprints: [] },
    };
    const board = view.render({ mode: "project", view: "board", data: project }, readOnly);
    expect(board).not.toContain('id="task-new"');
    expect(board).not.toContain("data-add-task-column");
    expect(board).not.toContain("data-quick-add-column");
    expect(board).toContain('data-task-id="t1"');
    expect(board).not.toContain('draggable="true"');
    expect(board).not.toContain('id="task-settings"');
    const backlog = view.render({ mode: "project", view: "backlog", data: project }, readOnly);
    expect(backlog).not.toContain('id="backlog-new-task"');
    expect(backlog).not.toContain('id="backlog-new-sprint"');
    expect(backlog).not.toContain("data-assign-sprint");
    const sprints = view.render({ mode: "project", view: "sprints", data: project }, readOnly);
    expect(sprints).not.toContain('id="sprints-new"');
    expect(sprints).not.toContain('id="sprints-empty-new"');
    const writable = { ...project, project: { ...project.project, can_contribute: true, can_manage: true } };
    const writableCtx = { ...readOnly, has: (permission: string) => permission === "tasks.view" || permission === "tasks.manage" };
    const writableBoard = view.render({ mode: "project", view: "board", data: writable }, writableCtx);
    expect(writableBoard).toContain('id="task-new"');
    expect(writableBoard).toContain("data-add-task-column");
    expect(writableBoard).toContain("data-quick-add-column");
    expect(writableBoard).toContain('draggable="true"');
    expect(writableBoard).toContain('id="task-settings"');
    expect(view.render({ mode: "overview", dash }, writableCtx)).toContain('id="task-new-project"');
  });

  test("offers plan editing only to administrators", () => {
    const data = {
      plans: [{ key: "eg", label: "EG", url: "/files/plan.png" }],
      active_floor: "eg",
      rooms: [{ id: "r1", name: "Raum 1", building: "Schule", floor: "EG", plan_x: null, plan_y: null, tech: [], network: null }]
    };
    const context = (role) => ({ user: { role }, has: (perm) => perm === "monitoring.manage" || perm === "monitoring.view", query: new URLSearchParams() });
    const admin = planHtml(data, context("admin"));
    expect(admin).toContain('id="plan-reset"');
    expect(admin).toContain('id="plan-upload"');
    expect(admin).toContain('id="plan-edit-toggle"');
    expect(admin).toContain('id="plan-editbar"');
    const staff = planHtml(data, context("staff"));
    expect(staff).not.toContain('id="plan-reset"');
    expect(staff).not.toContain('id="plan-upload"');
    expect(staff).not.toContain('id="plan-edit-toggle"');
    expect(staff).not.toContain('id="plan-editbar"');
    expect(staff).toContain("Ein Administrator kann die Position festlegen.");
  });

  test("renders the admin analytics report with populated data", () => {
    const view = match("/analytics")?.route.view;
    const nowMs = Date.now();
    const hours = new Array(24).fill(0);
    hours[9] = 3;
    const html = view.render({
      days: 30,
      range: { from: nowMs - 30 * 86400000, to: nowMs, days: 30, timezone: "Europe/Berlin" },
      kpis: { loans: 5, loans_returned: 4, avg_duration_minutes: 45, overdue_rate: 5, tickets: 3, tickets_resolved: 2, avg_resolution_hours: 4, avg_response_minutes: 30, sla_breaches: 0, prints: 2, prints_completed: 2, prints_failed: 0, print_success_rate: 100, print_grams: 120, network_samples: 4, outages: 0, items: 10 },
      loans_by_day: [{ date: "2026-12-01", count: 2, returned: 1 }, { date: "2026-12-02", count: 3, returned: 3 }],
      tickets_by_day: [{ date: "2026-12-01", count: 1 }, { date: "2026-12-02", count: 2 }],
      prints_by_day: [{ date: "2026-12-01", count: 1 }, { date: "2026-12-02", count: 1 }],
      top_items: [{ name: "Beamer", count: 3 }],
      categories: [{ category: "Präsentation", count: 3 }],
      rooms: [{ room: "R101", count: 3 }],
      teachers: [{ name: "Frau Test", count: 3 }],
      ticket_categories: [{ category: "Technik", count: 3 }],
      ticket_rooms: [{ room: "R101", count: 2 }],
      print_materials: [{ material: "PLA", count: 2 }],
      network: [{ room: "R101", building: "Schule", score: 88, latency: 12, down: 90, loss: 0, samples: 4 }],
      consumption: [{ name: "Toner", unit: "Stk", used: 2, restocked: 1 }],
      seasonal: { weekdays: [1, 2, 3, 4, 5, 0, 0], hours },
      inventory_value: [{ category: "Präsentation", count: 4, value: 120000 }],
      utilisation: [{ name: "Beamer", loans: 3 }]
    }, { has: () => true });
    expect(html).toContain("Schulbetrieb auf einen Blick");
    expect(html).toContain("R101");
    expect(html).toContain("<svg");
    expect(html).not.toContain("undefined");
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

  test("legacy monitoring route redirects to the extension and falls back without it", () => {
    const route = match("/monitoring")?.route;
    expect(route?.view.permission).toBe("monitoring.view");
    const query = new URLSearchParams("from=legacy&tab=plan");
    expect(route?.view.redirect({ query })).toBeNull();
    expect(route?.view.render()).toContain("Erweiterung nicht installiert");
    expect(route?.view.render()).toContain("github.com/Gewinnernoah/tecstation-plugin-network-diagnostics");
    const noAccess = { has: () => false, user: { role: "teacher" } };
    expect(route?.view.render(null, noAccess)).toContain("Keine Berechtigung");
    expect(route?.view.render(null, noAccess)).not.toContain("github.com/");
    const routesBefore = registry.length;
    page("/plugins/network-diagnostics", { render: () => "" });
    try {
      expect(route?.view.redirect({ query })).toBe("/plugins/network-diagnostics?from=legacy&tab=plan");
      expect(route?.view.redirect({ query: new URLSearchParams() })).toBe("/plugins/network-diagnostics");
    } finally {
      registry.length = routesBefore;
    }
  });

  test("legacy vault route redirects to the extension and falls back without it", () => {
    const route = match("/vault")?.route;
    expect(route?.view.permission).toBe("passwords.view");
    const query = new URLSearchParams("from=legacy&entry=e1");
    expect(route?.view.redirect({ query })).toBeNull();
    expect(route?.view.render()).toContain("Erweiterung nicht installiert");
    expect(route?.view.render()).toContain("github.com/Gewinnernoah/tecstation-plugin-password-manager");
    const noAccess = { has: () => false, user: { role: "teacher" } };
    expect(route?.view.render(null, noAccess)).toContain("Keine Berechtigung");
    expect(route?.view.render(null, noAccess)).not.toContain("github.com/");
    const routesBefore = registry.length;
    page("/plugins/password-manager", { render: () => "" });
    try {
      expect(route?.view.redirect({ query })).toBe("/plugins/password-manager?from=legacy&entry=e1");
      expect(route?.view.redirect({ query: new URLSearchParams() })).toBe("/plugins/password-manager");
    } finally {
      registry.length = routesBefore;
    }
  });

  test("legacy print routes redirect to the 3d-print extension and fall back without it", () => {
    const listRoute = match("/prints")?.route;
    const detailRoute = match("/prints/job%2F1")?.route;
    expect(listRoute?.view.permission).toBe("prints.request");
    expect(detailRoute?.view.permission).toBe("prints.request");
    const query = new URLSearchParams("from=legacy&tab=jobs&status=printing");
    expect(listRoute?.view.redirect({ query })).toBeNull();
    expect(listRoute?.view.render()).toContain("Erweiterung nicht installiert");
    expect(listRoute?.view.render()).toContain("github.com/Gewinnernoah/tecstation-plugin-3d-print");
    const noAccess = { has: () => false, user: { role: "teacher" } };
    expect(listRoute?.view.render(null, noAccess)).toContain("Keine Berechtigung");
    expect(listRoute?.view.render(null, noAccess)).not.toContain("github.com/");
    const routesBefore = registry.length;
    page("/plugins/3d-print", { render: () => "" });
    page("/plugins/3d-print/:id", { render: () => "" });
    try {
      expect(listRoute?.view.redirect({ query })).toBe("/plugins/3d-print?from=legacy&tab=jobs&status=printing");
      expect(listRoute?.view.redirect({ query: new URLSearchParams() })).toBe("/plugins/3d-print");
      expect(detailRoute?.view.redirect({ params: { id: "job/1" }, query })).toBe(
        "/plugins/3d-print/job%2F1?from=legacy&tab=jobs&status=printing",
      );
      expect(detailRoute?.view.redirect({ params: { id: "job-1" }, query: new URLSearchParams() })).toBe("/plugins/3d-print/job-1");
    } finally {
      registry.length = routesBefore;
    }
  });

  test("plugin panel installs by GitHub link, offers updates and has no browser file upload", () => {
    const base = {
      load_errors: [],
      failed_packages: [],
      max_bytes: 5 * 1024 * 1024,
      update_check_minutes: 360,
      last_update_check_at: 1700000000000,
    };
    const html = renderPluginsPanel({
      ...base,
      active: [
        {
          id: "events",
          name: "Veranstaltungen",
          version: "1.0.0",
          description: "Planung",
          author: "TEC Station",
          permission: "events.view",
          access_permission: "plugin.events.use",
          access_permission_label: "Erweiterung „Veranstaltungen“ nutzen",
          server_loaded: true,
          has_client: true,
          installed_at: 1700000000000,
          routes: [],
          docs_url: "https://github.com/Gewinnernoah/tecstation-plugin-events#readme",
          repository_url: "https://github.com/Gewinnernoah/tecstation-plugin-events",
          update_available: false,
          source: {
            type: "github",
            repo: "Gewinnernoah/tecstation-plugin-events",
            repository_url: "https://github.com/Gewinnernoah/tecstation-plugin-events",
            release_tag: "v1.0.0",
            latest_version: "1.0.0",
            update_available: false,
            last_error: null,
            updated_at: null,
          },
        },
        {
          id: "demo-helper",
          name: "Demo-Helfer",
          version: "1.0.0",
          description: "Test",
          author: "TEC",
          permission: "inventory.view",
          access_permission: "plugin.demo-helper.use",
          access_permission_label: "Erweiterung „Demo-Helfer“ nutzen",
          server_loaded: false,
          has_client: true,
          installed_at: 1700000000000,
          routes: [],
          docs_url: "https://github.com/Gewinnernoah/tecstation-plugin-demo-helper#readme",
          repository_url: "https://github.com/Gewinnernoah/tecstation-plugin-demo-helper",
          update_available: true,
          source: {
            type: "github",
            repo: "Gewinnernoah/tecstation-plugin-demo-helper",
            repository_url: "https://github.com/Gewinnernoah/tecstation-plugin-demo-helper",
            release_tag: "v1.0.0",
            release_url: "https://github.com/Gewinnernoah/tecstation-plugin-demo-helper/releases/tag/v1.0.0",
            asset: "demo-helper-1.0.0.zip",
            installed_version: "1.0.0",
            installed_sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            latest_version: "1.1.0",
            latest_tag: "v1.1.0",
            latest_asset: "demo-helper-1.1.0.zip",
            latest_digest: "sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
            update_available: true,
            last_error: null,
            updated_at: null,
          },
        },
      ],
    });
    expect(html).toContain('id="plugin-github-url"');
    expect(html).toContain('id="plugin-github-install"');
    expect(html).toContain('id="plugin-check-updates"');
    expect(html).toContain('data-update-plugin="demo-helper"');
    expect(html).not.toContain('data-update-plugin="events"');
    expect(html).toContain("GitHub-Quelle");
    expect(html).toContain("Update verfügbar: 1.1.0");
    expect(html).toContain("Update auf 1.1.0 freigeben");
    expect(html).toContain("Die Freigabe durch die Administration ist erforderlich");
    expect(html).toContain("demo-helper-1.0.0.zip");
    expect(html).toContain("demo-helper-1.1.0.zip");
    expect(html).toContain("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    expect(html).toContain("Doku (GitHub)");
    expect(html).toContain("automatisch alle 360 Minuten");
    expect(html).toContain("plugin.events.use");
    expect(html).toContain("Erweiterung „Veranstaltungen“ nutzen");
    expect(html).toContain("standardmäßig nur für die Administration sichtbar");
    expect(html).not.toContain('type="file"');
    expect(html).not.toContain("/api/plugins/upload");
    expect(html).not.toContain("Plugin-ZIP");
  });

  test("formats task board column counts with an optional WIP limit", () => {
    expect(columnCountLabel(0, null)).toBe("0");
    expect(columnCountLabel(2, 1)).toBe("2/1");
    expect(columnCountLabel(0, 3)).toBe("0/3");
  });

  test("renders printable inventory reports with missing and unexpected devices and a CSV action", () => {
    const startedAt = new Date(2026, 11, 22, 9, 0).getTime();
    const data = {
      audit: {
        id: "audit-12345678",
        status: "finished",
        started_at: startedAt,
        finished_at: startedAt + 600000,
        started_by_name: "Frau <Team>",
        storage_filter_label: "Hauptgebäude · TEC",
        expected_count: 3,
        found_count: 2,
        notes: "Bitte <prüfen>\nZweite Zeile",
      },
      report: [
        {
          kind: "missing",
          report_type: "Fehlt",
          inv_no: "INV-1",
          scan_code: "",
          name: "Beamer <script>alert(1)</script>",
          category: "Beamer",
          expected_storage_label: "A · B",
          current_storage_label: "C · D",
          status: "Ausgeliehen",
          value_cents: 129900,
          value_eur: "1299.00",
          hint: "Nicht gescannt",
        },
        {
          kind: "unexpected",
          report_type: "Unerwartet",
          inv_no: "INV-2",
          scan_code: "SCAN-ALT-2",
          name: "Fremdgerät",
          category: "Adapter",
          expected_storage_label: "",
          current_storage_label: "X · Y",
          status: "Verfügbar",
          value_cents: 2500,
          value_eur: "25.00",
          hint: "Nicht im erwarteten Bestand",
        },
        {
          kind: "unknown",
          report_type: "Unbekannter Code",
          inv_no: "",
          scan_code: "<FREMD>",
          name: "Unbekannter Code",
          category: "",
          expected_storage_label: "",
          current_storage_label: "",
          status: "",
          value_cents: null,
          value_eur: "",
          hint: "Kein Gerät mit diesem Code im Inventar",
        },
      ],
      risk: "high",
      missing_value_cents: 129900,
    };
    const html = auditReportHtml(data);
    expect(html).toContain("Inventurbericht");
    expect(html).toContain("Abgeschlossen");
    expect(html).toContain("Abgeschlossen von");
    expect(html).toContain("Frau &lt;Team&gt;");
    expect(html).toContain("Hauptgebäude · TEC");
    expect(html).toContain("Fehlende Geräte (1)");
    expect(html).toContain("Unerwartete Geräte (2)");
    expect(html).toContain("Beamer &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("C · D");
    expect(html).toContain("SCAN-ALT-2");
    expect(html).toContain("&lt;FREMD&gt;");
    expect(html).toContain("Unbekannter Code");
    expect(html).not.toContain("1.299");
    expect(html).not.toContain("Risiko");
    expect(html).not.toContain("Wert");
    expect(html).toContain("Nicht gescannt");
    expect(html).toContain("Nicht im erwarteten Bestand");
    expect(html).toContain("Kein Gerät mit diesem Code im Inventar");
    expect(html).toContain("Bitte &lt;prüfen&gt;<br>Zweite Zeile");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("undefined");

    const clean = auditReportHtml({
      ...data,
      audit: { ...data.audit, status: "running", notes: null, finished_at: null, started_by_name: "Personal" },
      report: [],
      risk: "low",
      missing_value_cents: 0,
    });
    expect(clean).toContain("Läuft");
    expect(clean).toContain("Keine fehlenden Geräte.");
    expect(clean).toContain("Keine unerwarteten Geräte oder unbekannten Codes.");
    expect(clean).not.toContain("undefined");

    const exportCtx = { has: (permission: string) => permission === "export.data" };
    const finishedFooter = auditFooterHtml({ id: "audit-12345678" }, exportCtx, false, false);
    expect(finishedFooter).toContain('id="print-audit"');
    expect(finishedFooter).toContain("Bericht drucken");
    expect(finishedFooter).toContain('id="export-audit"');
    expect(finishedFooter).toContain('href="/api/inventory/audits/audit-12345678/export.csv"');
    expect(finishedFooter).not.toContain("finish-audit");
    const noExportFooter = auditFooterHtml({ id: "audit-12345678" }, { has: () => false }, false, false);
    expect(noExportFooter).toContain('id="print-audit"');
    expect(noExportFooter).not.toContain("export.csv");
    const runningFooter = auditFooterHtml({ id: "audit-12345678" }, exportCtx, true, true);
    expect(runningFooter).toContain('id="finish-audit"');
    expect(runningFooter).not.toContain('id="print-audit"');
    expect(runningFooter).not.toContain("export.csv");
    expect(runningFooter).toContain("Schließen");

    const list = auditsHtml(
      { audits: { audits: [{ id: "audit-12345678", started_at: startedAt, started_by_name: "Team", status: "finished", expected_count: 2, found_count: 2, missing_count: 0, unexpected_count: 1 }] } },
      { has: () => true },
    );
    expect(list).not.toContain("<th>Unerwartet</th>");
    expect(list).toContain("Bericht");
    expect(list).toContain("Bericht und CSV stehen erst nach Abschluss");
    expect(list).not.toContain("undefined");

    const scanner = auditScannerHtml();
    expect(scanner).toContain('id="audit-scan"');
    expect(scanner).toContain('id="audit-camera-btn"');
    expect(scanner).toContain('id="audit-camera-wrap" class="mt-2" hidden');
    expect(scanner).toContain('id="audit-camera"');
    expect(scanner).toContain('id="audit-camera-stop"');
    expect(scanner).toContain("Nach jedem Scan Enter drücken");
    expect(scanner).not.toContain("undefined");
  });

  test("printAuditReport loads the audit detail and prints the report", async () => {
    const previousFetch = (globalThis as any).fetch;
    const previousDocument = (globalThis as any).document;
    const frame: any = {
      style: {},
      srcdoc: "",
      addEventListener() {},
      remove() {},
      contentWindow: { focus() {}, print() {} },
    };
    const calls: string[] = [];
    (globalThis as any).fetch = async (path: string) => {
      calls.push(String(path));
      return new Response(
        JSON.stringify({
          audit: { id: "audit-12345678", status: "finished", started_at: Date.now(), expected_count: 1, found_count: 1 },
          report: [{
            kind: "missing", report_type: "Fehlt", inv_no: "INV-1", scan_code: "", name: "Projektor",
            category: "Beamer", expected_storage_label: "A · B", current_storage_label: "A · B",
            status: "Verfügbar", value_cents: 129900, value_eur: "1299.00", hint: "Nicht gescannt",
          }, {
            kind: "unexpected", report_type: "Unerwartet", inv_no: "INV-2", scan_code: "SCAN-ALT-2", name: "Adapter",
            category: "Adapter", expected_storage_label: "", current_storage_label: "X · Y",
            status: "Verfügbar", value_cents: 2500, value_eur: "25.00", hint: "Nicht im erwarteten Bestand",
          }],
          risk: "medium",
          missing_value_cents: 129900,
        }),
        { headers: { "content-type": "application/json" } },
      );
    };
    (globalThis as any).document = {
      createElement: () => frame,
      body: { appendChild() {} },
    };
    try {
      await printAuditReport("audit-12345678");
      expect(calls).toEqual(["/api/inventory/audits/audit-12345678"]);
      expect(frame.srcdoc).toContain("Inventurbericht");
      expect(frame.srcdoc).toContain("INV-1");
      expect(frame.srcdoc).toContain("SCAN-ALT-2");
    } finally {
      if (previousFetch === undefined) delete (globalThis as any).fetch;
      else (globalThis as any).fetch = previousFetch;
      if (previousDocument === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = previousDocument;
    }
  });

  test("keeps the view facades and their tab registries stable", () => {
    expect(inventoryView.TABS.map((tab) => tab.key)).toEqual(["devices", "map", "kits", "consumables", "audits", "repairs"]);

    const allPermissions = { has: () => true };
    const fullTabs = inventoryView.tabsHtml("devices", { items: { total: 7 } }, allPermissions);
    for (const label of ["Geräte", "Lagerortkarte", "Geräte-Sets", "Verbrauchsmaterial", "Inventuren", "Reparaturen"])
      expect(fullTabs).toContain(label);
    expect(fullTabs).toContain('<span class="count">7</span>');

    const viewOnly = { has: (permission) => permission === "inventory.view" };
    const limitedTabs = inventoryView.tabsHtml("devices", {}, viewOnly);
    expect(limitedTabs).toContain("Geräte");
    expect(limitedTabs).toContain("Lagerortkarte");
    expect(limitedTabs).not.toContain("Inventuren");
    expect(limitedTabs).not.toContain("Reparaturen");
  });

  test("highlights active inventory filters and offers a reset", () => {
    const html = filtersHtml(
      { summary: { status_counts: [], categories: [] }, storages: { storages: [] }, items: { total: 3 } },
      { has: () => true },
      new URLSearchParams("q=laptop&category=Audio")
    );
    expect(html).toContain('class="input-icon filter-active"');
    expect(html).toContain('class="select filter-active" name="category"');
    expect(html).toContain("2 Filter aktiv");
    expect(html).toContain('id="filter-reset"');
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

  test("renders permission groups as collapsible topics with selection counts", () => {
    const meta = {
      permission_groups: [
        { label: "Inventar", permissions: ["inventory.view", "inventory.manage"] },
        { label: "Ausleihe", permissions: ["lending.request"] }
      ],
      permission_labels: { "inventory.view": "Inventar ansehen", "inventory.manage": "Inventar verwalten", "lending.request": "Geräte reservieren" }
    };
    const html = adminView.permissionEditor(meta, { permissions: ["inventory.view"], denied_permissions: ["lending.request"] });
    expect(html).toContain("<details class=\"perm-group");
    expect(html).toContain("data-perm-group open");
    expect(html).toContain("1 von 2 zusätzlich ausgewählt");
    expect(html).toContain("1 verweigert");
    expect(html).toContain("data-perm-expand-all");
    expect(html).toContain("data-perm-collapse-all");
    const empty = adminView.permissionEditor(meta, null);
    expect(empty).not.toContain("data-perm-group open");
    expect(empty).toContain("0 von 2 zusätzlich ausgewählt");

    const presetHtml = adminView.permissionEditor(meta, { permissions: ["inventory.view"], denied_permissions: ["lending.request"] }, { presetMode: true });
    expect(presetHtml).toContain("data-perm-mode=\"preset\"");
    expect(presetHtml).toContain("1 von 2 ausgewählt");
    expect(presetHtml).not.toContain("zusätzlich ausgewählt");
    expect(presetHtml).not.toContain("data-deny");
  });

  test("renders multiple permission groups as selectable checkboxes", () => {
    const html = adminView.permissionPresetSelect([
      { id: "p1", name: "Gruppe A", permissions: ["inventory.view"] },
      { id: "p2", name: "Gruppe B", permissions: ["lending.request", "tickets.view"] },
    ], ["p1", "p2"]);
    expect(html).toContain("data-preset-options");
    expect(html.match(/data-user-preset value=/g)?.length).toBe(2);
    expect(html.match(/checked/g)?.length).toBe(2);
    expect(html).toContain("Mehrere Gruppen sind möglich");
    const one = adminView.permissionPresetSelect([{ id: "p1", name: "Gruppe A", permissions: [] }], ["p1"]);
    expect(one.match(/checked/g)?.length).toBe(1);
  });

  test("keeps explicit own permissions when they overlap role or group rights", () => {
    const meta = {
      permission_groups: [{ label: "Inventar", permissions: ["inventory.view", "inventory.manage"] }],
      permission_labels: {},
    };
    const html = adminView.permissionEditor(
      meta,
      { permissions: ["inventory.view"] },
      { roleKey: "teacher", rolePermissions: ["inventory.view"], presetPermissions: ["inventory.view"], openAll: true },
    );
    const input = html.match(/<input[^>]*data-perm="inventory\.view"[^>]*>/)?.[0] || "";
    expect(input).toContain('data-base="1"');
    expect(input).toContain('data-own="1"');
    expect(input).toContain("checked");

    const box = (attrs: Record<string, string>) => ({ getAttribute: (name: string) => attrs[name] ?? null });
    const fakeModal = {
      querySelector: (selector: string) => (selector === "[data-perm-mode]" ? { getAttribute: () => "user" } : null),
      querySelectorAll: (selector: string) =>
        selector === "[data-perm]:checked"
          ? [
              box({ "data-perm": "inventory.view", "data-base": "1", "data-own": "1" }),
              box({ "data-perm": "inventory.manage", "data-base": "1" }),
              box({ "data-perm": "tickets.view_all" }),
            ]
          : selector === "[data-deny]:checked"
            ? [box({ "data-deny": "tickets.manage" })]
            : [],
    };
    expect(adminView.collectPermissions(fakeModal as any)).toEqual({
      permissions: ["inventory.view", "tickets.view_all"],
      denied_permissions: ["tickets.manage"],
    });
  });

  test("validates each step of the add-user wizard", () => {
    expect(adminView.NEW_USER_STEPS.map((step) => step.label)).toEqual(["Person", "Zugang & Profil", "Berechtigungen", "Übersicht"]);
    expect(adminView.validateNewUserPerson({ username: "", display_name: "Max" })).toContain("Benutzernamen");
    expect(adminView.validateNewUserPerson({ username: "ab", display_name: "Max" })).toContain("3–40");
    expect(adminView.validateNewUserPerson({ username: "m.mustermann", display_name: "" })).toContain("Anzeigenamen");
    expect(adminView.validateNewUserPerson({ username: "m.mustermann", display_name: "Max" })).toBeNull();
    expect(adminView.validateNewUserAccess({ password: "kurz", minLength: 10 })).toContain("mindestens 10");
    expect(adminView.validateNewUserAccess({ password: "nurBuchstaben", minLength: 10 })).toContain("Ziffer");
    expect(adminView.validateNewUserAccess({ password: "Password123", minLength: 10 })).toContain("leicht");
    expect(adminView.validateNewUserAccess({ password: "Sicher2026!", minLength: 10 })).toBeNull();
    expect(adminView.validateNewUserAccess({ password: "KurzPa7" })).toContain("mindestens 8");
    expect(adminView.validateNewUserAccess({ password: "KurzPa88" })).toBeNull();
    expect(ui.passwordPolicyHint()).toContain("Mindestens 8");
    expect(ui.passwordPolicyHint(6)).toContain("Mindestens 8");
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

  test("renders notification rows with per-item read buttons for unread entries", () => {
    const html = notificationRowsHtml([
      { id: "n1", title: "Offen", body: "Prüfen", level: "warn", read: 0, link: "/tickets", created_at: Date.now() - 60000 },
      { id: "n2", title: "Erledigt", body: "Fertig", level: "success", read: 1, created_at: Date.now() },
    ]);
    expect(html).toContain("data-notif-open=\"0\"");
    expect(html).toContain("data-notif-read=\"0\"");
    expect(html).toContain("Als gelesen markieren");
    expect(html).toContain("data-notif-read=\"1\" disabled");
    expect(html).toContain("Gelesen");
    expect(html).toContain("notif-item--unread");
  });

  test("opens account settings directly from the topbar photo without a separate menu", () => {
    const html = shellHtml({
      me: { user: { id: "u1", display_name: "Frau Foto", role: "teacher", permissions: [], avatar_color: "#4fb3ff", avatar_url: "/files/uploads/avatars/a.jpg" }, schedule: {} },
      refs: { school: {}, branding: {} },
    });
    expect(html).toContain('<button class="icon-btn avatar-trigger" id="user-avatar" type="button" title="Konto & Sicherheit" aria-label="Konto & Sicherheit">');
    expect(html).not.toContain('title="Konto"');
    expect(html).not.toContain('id="user-open"');
    expect(html).not.toContain("user-menu-trigger");
    expect(html).toContain('<img src="/files/uploads/avatars/a.jpg"');
    expect(ui.avatar("Frau Foto", "#4fb3ff", "", "uploads/avatars/b.jpg")).toContain('src="/files/uploads/avatars/b.jpg"');
    expect(ui.avatar("Frau Foto", "#4fb3ff")).toContain("FF");
  });

  test("renders the login page from school-specific settings and placeholders", () => {
    const login = {
      ...DEFAULT_LOGIN_SETTINGS,
      badge: "KG",
      portal_title: "Medienzentrum {short_name}",
      welcome_title: "Willkommen am {short_name}",
      welcome_text: "Anmeldung für {school}",
      login_note: "Hilfe im Sekretariat",
      side_title: "Technik für {school}",
      side_text: "Alles im Blick.",
      features: [{ icon: "wifi", title: "WLAN", text: "Messung pro Raum" }],
      footer_left: "Kant · Technik",
      footer_note: "Nur für {school}",
      layout: "split",
      show_side: true,
    };
    const status = { school_name: "Kant-Gymnasium", school_short_name: "Kant", allow_password_login: true, branding: {}, login };
    const html = loginHtml(status);
    expect(html).toContain("KG");
    expect(html).toContain("Medienzentrum Kant");
    expect(html).toContain("Willkommen am Kant");
    expect(html).toContain("Anmeldung für Kant-Gymnasium");
    expect(html).toContain("Hilfe im Sekretariat");
    expect(html).toContain("Technik für Kant-Gymnasium");
    expect(html).toContain("WLAN");
    expect(html).toContain("Kant · Technik");
    expect(html).toContain("Nur für Kant-Gymnasium");
    expect(html).not.toContain("{school}");
    expect(html).toContain("auth-side");

    const compact = loginHtml({ ...status, login: { ...login, layout: "centered" } });
    expect(compact).toContain("auth--single");
    expect(compact).not.toContain("auth-side");

    const hiddenSide = loginHtml({ ...status, login: { ...login, show_side: false } });
    expect(hiddenSide).toContain("auth--single");
    expect(hiddenSide).not.toContain("auth-side");

    const fallback = loginHtml({ school_name: "Schule", school_short_name: "S", allow_password_login: true, branding: {} });
    expect(fallback).toContain("Willkommen zurück");
    expect(fallback).toContain("TEC Station");
    expect(fallback).toContain("Scan-first-Ausleihtheke");
    expect(html).not.toContain('class="site"');
  });

  test("shows the uploaded logo on login and setup pages with badge fallback", () => {
    const logoUrl = "/api/branding/logo?v=logo-abc.png";
    const login = loginHtml({
      school_name: "Kant-Gymnasium",
      school_short_name: "Kant",
      allow_password_login: true,
      branding: { logo_url: logoUrl },
      login: { ...DEFAULT_LOGIN_SETTINGS, badge: "KG" },
    });
    expect(login).toContain('class="brand-mark brand-mark--logo"');
    expect(login).toContain(`<img src="${logoUrl}" alt="Schullogo" />`);
    expect(login).not.toContain('font-size:15px">KG</div>');

    const fallback = loginHtml({
      school_name: "Kant-Gymnasium",
      allow_password_login: true,
      branding: {},
      login: { ...DEFAULT_LOGIN_SETTINGS, badge: "KG" },
    });
    expect(fallback).not.toContain("brand-mark--logo");
    expect(fallback).toContain('font-size:15px">KG</div>');

    const setup = setupHtml({
      school_name: null,
      branding: { logo_url: logoUrl },
      defaults: { login: { ...DEFAULT_LOGIN_SETTINGS, badge: "TEC" } },
    });
    expect(setup).toContain('class="brand-mark brand-mark--logo"');
    expect(setup).toContain(`<img src="${logoUrl}" alt="Schullogo" />`);
    const setupFallback = setupHtml({ school_name: null, branding: {}, defaults: { login: { ...DEFAULT_LOGIN_SETTINGS, badge: "TEC" } } });
    expect(setupFallback).not.toContain("brand-mark--logo");
    expect(setupFallback).toContain('font-size:15px">TEC</div>');
  });

  test("shows uploaded and legacy school logos in kiosk and wall display", () => {
    expect(brandMarkHtml({}, { logo: "uploads/branding/legacy.png" })).toContain(
      '<img src="/files/uploads/branding/legacy.png" alt="Schullogo" />',
    );
    const kiosk = match("/kiosk")?.route.view.render(
      { queue: { pickups: [], returns: [], pending: [] }, today: { schedule: {} } },
      {
        user: { id: "u1", display_name: "Frau Kiosk", username: "kiosk.team" },
        refs: { branding: { logo: "uploads/branding/kiosk.png" }, school: {} },
        schoolName: () => "Testschule",
        has: () => true,
      },
    );
    expect(kiosk).toContain('<img src="/files/uploads/branding/kiosk.png" alt="Schullogo" />');

    const wall = match("/wall")?.route.view.render(
      {
        dashboard: {
          stats: {},
          loans: { list: [] },
          prints: [],
          tickets: { list: [] },
          schedule: {},
          system: {},
        },
        monitor: { rooms: [], poor_rooms: [] },
        insights: [],
      },
      {
        has: () => true,
        refs: { branding: {}, school: { logo: "uploads/branding/wall-legacy.png" } },
        schoolName: () => "Testschule",
      },
    );
    expect(wall).toContain('<img src="/files/uploads/branding/wall-legacy.png" alt="Schullogo" />');
  });

  test("printDocument uses the current logo and school name", () => {
    const previousDocument = (globalThis as any).document;
    const fakeFrame: any = {
      style: {},
      srcdoc: "",
      addEventListener() {},
      remove() {},
      contentWindow: { focus() {}, print() {} },
    };
    (globalThis as any).document = {
      createElement: () => fakeFrame,
      body: { appendChild() {} },
    };
    try {
      setBrandingContext({ logo: "uploads/branding/print.png" }, { name: "Kant-Gymnasium" });
      ui.printDocument("Beleg", "<h1>Ausgabe</h1>");
      expect(fakeFrame.srcdoc).toContain('class="print-brand"');
      expect(fakeFrame.srcdoc).toContain('<img src="/files/uploads/branding/print.png" alt="Schullogo" />');
      expect(fakeFrame.srcdoc).toContain("<span>Kant-Gymnasium</span>");
      expect(fakeFrame.srcdoc).not.toContain("TEC Station");

      setBrandingContext({}, { name: "Legacy-Schule", logo: "uploads/branding/legacy-print.png" });
      fakeFrame.srcdoc = "";
      ui.printDocument("Etiketten", "<p>Inhalt</p>");
      expect(fakeFrame.srcdoc).toContain('<img src="/files/uploads/branding/legacy-print.png" alt="Schullogo" />');
      expect(fakeFrame.srcdoc).toContain("<span>Legacy-Schule</span>");
      expect(fakeFrame.srcdoc).not.toContain("TEC Station");
    } finally {
      setBrandingContext(null, null);
      if (previousDocument === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = previousDocument;
    }
  });

});

describe("media catalog reservation view", () => {
  const makeEntry = (id: string, name: string, category: string, opts: any = {}) => {
    const status = opts.status || (opts.available === false ? "borrowed" : "available");
    return {
      item_id: id,
      available: opts.available !== false,
      status,
      conflicts: opts.conflicts || [],
      item: {
        id,
        name,
        category,
        inv_no: opts.inv_no || id.toUpperCase(),
        status,
        manufacturer: opts.manufacturer || "Epson",
        model: opts.model || "X1",
        photo: opts.photo ?? null,
        storage_label: opts.storage || "Regal A · Fach 2",
      },
    };
  };

  test("strips trailing instance numbers for catalog product names", () => {
    expect(baseName("Beamer #12")).toBe("Beamer");
    expect(baseName("Kabel HDMI #2")).toBe("Kabel HDMI");
    expect(baseName("Presenter")).toBe("Presenter");
    expect(baseName("  ")).toBe("Medium");
    expect(catalogFilters).toEqual({ type: "all", category: "", availableOnly: false, search: "", sort: "recommended" });
  });

  test("groups identical devices into one product with live availability and photo", () => {
    const items = [
      makeEntry("b1", "Beamer #1", "Beamer", { photo: "uploads/items/beamer.jpg", available: true }),
      makeEntry("b2", "Beamer #2", "Beamer", { photo: "uploads/items/other.jpg", available: true }),
      makeEntry("b3", "Beamer #3", "Beamer", { available: false, conflicts: [{ due_at: Date.now() + 3600000 }] }),
      makeEntry("k1", "Kabel HDMI #1", "Kabel", { available: false, status: "defective" }),
      makeEntry("k2", "Kabel HDMI #2", "Kabel", { available: false, status: "defective" }),
    ];
    const groups = buildCatalog(items as any);
    expect(groups.length).toBe(2);
    const beamer = groups.find((group) => group.title === "Beamer")!;
    expect(beamer.category).toBe("Beamer");
    expect(beamer.entries.map((entry) => entry.item.id)).toEqual(["b1", "b2", "b3"]);
    expect(beamer.availableUnits).toBe(2);
    expect(beamer.totalUnits).toBe(3);
    expect(beamer.photo).toBe("uploads/items/beamer.jpg");
    expect(beamer.icon).toBe("projector");
    const cable = groups.find((group) => group.title === "Kabel HDMI")!;
    expect(cable.availableUnits).toBe(0);
    expect(cable.icon).toBe("cable");
    expect(groups[0].availableUnits).toBeGreaterThan(0);
    expect(groups[1].availableUnits).toBe(0);
  });

  test("keeps separate models apart and counts available kit parts", () => {
    const items = [
      makeEntry("k1", "Kabel #1", "Kabel", { model: "HDMI" }),
      makeEntry("k2", "Kabel #2", "Kabel", { model: "VGA" }),
      makeEntry("b1", "Beamer #1", "Beamer"),
      makeEntry("b2", "Beamer #2", "Beamer", { available: false }),
    ];
    expect(buildCatalog(items as any).filter((group) => group.title === "Kabel").length).toBe(2);
    const kits = buildKitCards([
      { id: "kit-1", name: "Presentation kit · HDMI", active: true, items: [{ id: "k1" }, { id: "b1" }, { id: "b2" }, { id: "missing" }] },
      { id: "kit-2", name: "Leeres Kit", active: true, items: [{ id: "missing" }] },
    ], items as any);
    expect(kits.length).toBe(1);
    expect(kits[0].totalUnits).toBe(3);
    expect(kits[0].availableUnits).toBe(2);
  });

  test("renders the catalog with filters, product cards, kit cards and German recommendations", () => {
    const items = [
      makeEntry("b1", "Beamer #1", "Beamer", { photo: "uploads/items/beamer.jpg", storage: "Regal A" }),
      makeEntry("b2", "Beamer #2", "Beamer"),
      makeEntry("b3", "Beamer #3", "Beamer", { available: false, conflicts: [{ due_at: Date.now() + 3600000 }] }),
      makeEntry("k1", "Kabel HDMI #1", "Kabel", { available: false, status: "defective", manufacturer: "StarTech", model: "HD2VGA" }),
      makeEntry("cam1", "Kamera #1", "Kamera"),
    ];
    const data = {
      from: Date.now(),
      to: Date.now() + 90 * 60000,
      date: "2026-12-23",
      start: "10:00",
      duration: 90,
      roomId: "r1",
      items,
      kits: [{ id: "kit-1", name: "Presentation kit · HDMI", active: true, items: [{ id: "b1" }, { id: "b3" }, { id: "cam1" }] }],
      recommendations: {
        room: { id: "r1", name: "Aula" },
        adapter_required: "HDMI",
        suggestions: [{ item: items[0].item, score: 10, reasons: ["Passend für den Raum"] }],
      },
    };
    const ctx = { refs: { rooms: [{ id: "r1", name: "Aula", number: "204", building: "Hauptgebäude", floor: "1. OG", requires_adapter: "HDMI" }], lending: { max_items_per_request: 7 } }, has: () => true };
    const view = match("/reserve")?.route.view;
    if (!view) throw new Error("Reserveansicht nicht gefunden.");
    const html = view.render(data, ctx);
    expect(html).toContain("Medien buchen");
    expect(html).toContain("Filter");
    expect(html).toContain("Kategorie");
    expect(html).toContain("Nur jetzt verfügbare");
    expect(html).toContain("Suchbegriff");
    expect(html).toContain("Zurücksetzen");
    expect(html).toContain('id="catalog-grid"');
    expect(html).toContain("Medienangebot");
    expect(html).toContain("Anzahl:");
    expect(html).toContain("Buchen");
    expect(html).toContain("Nicht verfügbar");
    expect(html).toContain("catalog-tag\">Beamer</span>");
    expect(html).toContain('/files/uploads/items/beamer.jpg');
    expect(html).toContain("catalog-art");
    expect(html).toContain('data-kind="set"');
    expect(html).toContain("Paket buchen");
    expect(html).toContain("Empfohlen für Aula");
    expect(html).toContain("HDMI-Adapter nötig");
    expect(html).toContain("Empfehlung übernehmen");
    expect(html).toContain("max. 7 pro Anfrage");
    expect(html).toContain("startech hd2vga");
    expect(html).toContain('id="reserve-heading"');
    expect(html).not.toContain("Smart recommendation");
    expect(html).not.toContain('id="res-category"');
    expect(html).not.toContain("device-picker");
    expect(html).toContain('data-combobox="res-room"');
    expect(html).toContain('id="res-room-search"');
    expect(html).toContain("R204 · Hauptgebäude · 1. OG");
    expect(html).toContain('value="Aula"');
    expect(html).not.toContain('<select class="select" id="res-room"');
  });

  test("room comboboxes expose name, number, building and floor as searchable details", () => {
    const rooms = [
      { id: "r1", name: "Aula", number: "204", building: "Hauptgebäude", floor: "1. OG" },
      { id: "r2", name: "Physik", building: "Nebengebäude" },
      null,
    ];
    expect(roomComboboxOptions(rooms)).toEqual([
      { id: "r1", label: "Aula", sub: "R204 · Hauptgebäude · 1. OG", keywords: "Aula 204 R204 Hauptgebäude 1. OG" },
      { id: "r2", label: "Physik", sub: "Nebengebäude", keywords: "Physik Nebengebäude" },
    ]);
    const html = roomComboboxHtml({ id: "test-room", rooms, value: "r1" } as any);
    expect(html).toContain('data-combobox="test-room"');
    expect(html).toContain('id="test-room-search"');
    expect(html).toContain('value="Aula"');
    expect(html).toContain('value="r1"');
    expect(html).toContain("Bitte Raumnamen, Nummer oder Gebäude eingeben");
  });

  test("escapes hostile item and category names in catalog cards", () => {
    const items = [
      makeEntry("x1", "<img src=x onerror=alert(1)> #1", "Kabel \"<b>"),
    ];
    const data = {
      from: Date.now(),
      to: Date.now() + 90 * 60000,
      date: "2026-12-23",
      start: "10:00",
      duration: 90,
      roomId: "",
      items,
      kits: [],
      recommendations: null,
    };
    const html = match("/reserve")?.route.view!.render(data, { refs: { rooms: [] }, has: () => true });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("Kabel &quot;&lt;b&gt;");
  });

  test("summarises selected products grouped by model", () => {
    const items = [
      makeEntry("b1", "Beamer #1", "Beamer"),
      makeEntry("b2", "Beamer #2", "Beamer"),
      makeEntry("c1", "Kabel #1", "Kabel"),
    ];
    selection.clear();
    try {
      selection.add("b1");
      selection.add("b2");
      selection.add("c1");
      const html = selectionSummary(items as any);
      expect(html).toContain("2× Beamer · 1× Kabel");
      expect(html).toContain("3 Medien ausgewählt");
      expect(html).toContain('id="reserve-submit"');
      expect(html).not.toContain('id="reserve-clear" hidden');
    } finally {
      selection.clear();
    }
    expect(selectionSummary(items as any)).toContain("Noch nichts ausgewählt");
    expect(selectionSummary(items as any)).toContain('id="reserve-clear" hidden');
  });
});

