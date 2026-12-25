import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS } from "../src/server/defaults";
import { validateSettingGroup } from "../src/server/settings-validation";

/**
 * Integration smoke test for the feature pack: saved views, maintenance,
 * duplicates, conflicts, resources, tickets, events, calendar, print jobs,
 * permission presets and system check.
 */

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-feature-pack-"));
const port = 23000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof Bun.spawn> | null = null;
let cookie = "";

type ApiResult = { status: number; data: any; headers: Headers };
async function call(method: string, path: string, body?: any, withAuth = true): Promise<ApiResult> {
  const headers: Record<string, string> = { origin: base };
  if (withAuth && cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") || contentType.includes("+json")
    ? await response.json()
    : await response.text();
  return { status: response.status, data, headers: response.headers };
}

beforeAll(async () => {
  server = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "production",
      TEC_DATA_DIR: dataDir,
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* starting */
    }
    await Bun.sleep(150);
  }
  const setup = await fetch(`${base}/api/setup`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({
      username: "feature.admin",
      display_name: "Feature Admin",
      password: "FeatureTest2026!",
      school_name: "Testschule",
      timezone: "Europe/Berlin",
      load_demo: false,
    }),
  });
  expect(setup.status).toBe(200);
  cookie = setup.headers.get("set-cookie")?.split(";", 1)[0] || "";
  expect(cookie).toContain("tec_session=");
});

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already ended */
  }
  rmSync(dataDir, { recursive: true, force: true });
});

describe("feature pack integration", () => {
  test("saved views are personal and validated", async () => {
    const shell = await fetch(base + "/", { headers: { cookie } });
    expect(shell.headers.get("permissions-policy") || "").toContain("camera=(self)");
    const empty = await call("GET", "/api/saved-views?scope=inventory");
    expect(empty.status).toBe(200);
    expect(empty.data.views).toEqual([]);

    const created = await call("POST", "/api/saved-views", {
      scope: "inventory",
      name: "Beamer im EG",
      query: "category=Beamer&building=EG&offset=60",
    });
    expect(created.status).toBe(201);
    expect(created.data.view.name).toBe("Beamer im EG");
    expect(created.data.view.query).not.toContain("offset");

    const listed = await call("GET", "/api/saved-views?scope=inventory");
    expect(listed.data.views).toHaveLength(1);

    const invalid = await call("POST", "/api/saved-views", { scope: "nonsense", name: "X", query: "" });
    expect(invalid.status).toBe(400);

    const removed = await call("DELETE", `/api/saved-views/${created.data.view.id}`);
    expect(removed.status).toBe(200);
    expect((await call("GET", "/api/saved-views?scope=inventory")).data.views).toEqual([]);
  });

  test("inventory maintenance, bulk undo, duplicates and kit scan work", async () => {
    const first = await call("POST", "/api/inventory/items", {
      name: "Testprojektor Alpha",
      category: "Beamer",
      serial: "SERIAL-ALPHA-1",
      model: "TX-100",
    });
    expect(first.status).toBe(201);
    const primary = first.data.item;
    const second = await call("POST", "/api/inventory/items", {
      name: "Testprojektor Alpha",
      category: "Beamer",
      serial: "SERIAL-ALPHA-1",
      model: "TX-100",
    });
    expect(second.status).toBe(201);
    const duplicate = second.data.item;
    expect(primary.id).not.toBe(duplicate.id);

    const maintenance = await call("POST", `/api/inventory/items/${primary.id}/maintenance`, {
      note: "Lampe gereinigt",
      vendor: "Testwerkstatt",
      cost_cents: 2500,
      maintenance_interval_days: 30,
    });
    expect(maintenance.status).toBe(200);
    expect(maintenance.data.last_maintenance_at).toBeGreaterThan(0);
    expect(maintenance.data.next_maintenance_at).toBeGreaterThan(Date.now());

    const bulk = await call("PATCH", "/api/inventory/items/bulk", {
      ids: [primary.id],
      status: "maintenance",
      category: "Beamer Test",
    });
    expect(bulk.status).toBe(200);
    expect(bulk.data.updated).toBe(1);
    expect(bulk.data.previous[0].status).toBe("available");
    const undo = await call("PATCH", "/api/inventory/items/bulk", { snapshots: bulk.data.previous });
    expect(undo.status).toBe(200);
    const afterUndo = await call("GET", `/api/inventory/items/${primary.id}`);
    expect(afterUndo.data.item.status).toBe("available");

    const duplicates = await call("GET", "/api/inventory/duplicates");
    expect(duplicates.status).toBe(200);
    const group = duplicates.data.groups.find((entry: any) => entry.items.some((item: any) => item.id === primary.id));
    expect(group).toBeTruthy();
    const merged = await call("POST", "/api/inventory/duplicates/merge", {
      primary_id: primary.id,
      duplicate_ids: [duplicate.id],
    });
    expect(merged.status).toBe(200);
    expect(merged.data.merged).toBe(1);

    const itemDetail = await call("GET", `/api/inventory/items/${primary.id}`);
    expect(itemDetail.status).toBe(200);
    expect(Array.isArray(itemDetail.data.item.events || itemDetail.data.events || [])).toBe(true);

    const due = await call("GET", "/api/inventory/maintenance-due");
    expect(due.status).toBe(200);
    expect(Array.isArray(due.data.maintenance)).toBe(true);

    const kit = await call("POST", "/api/inventory/kits", {
      name: "Test-Set",
      items: [],
    });
    expect(kit.status).toBe(201);
    const kitId = kit.data.id;
    const assignKit = await call("PATCH", "/api/inventory/items/bulk", { ids: [primary.id], kit_id: kitId });
    expect(assignKit.status).toBe(200);
    expect(assignKit.data.previous[0].kit_ids).toEqual([]);
    const kitAfterUndo = await call("GET", "/api/inventory/kits");
    expect(kitAfterUndo.data.kits.find((entry: any) => entry.id === kitId).items.some((entry: any) => entry.id === primary.id)).toBe(true);
    const restoreKit = await call("PATCH", "/api/inventory/items/bulk", { snapshots: assignKit.data.previous });
    expect(restoreKit.status).toBe(200);
    const kitAfterRestore = await call("GET", "/api/inventory/kits");
    expect(kitAfterRestore.data.kits.find((entry: any) => entry.id === kitId).items.some((entry: any) => entry.id === primary.id)).toBe(false);
    const scan = await call("POST", `/api/inventory/kits/${kitId}/scan`, { codes: [primary.inv_no] });
    expect([200, 201]).toContain(scan.status);
  });

  test("ticket templates, suggestions, item tickets, team view, room history and QR", async () => {
    const templates = await call("GET", "/api/ticket-templates");
    expect(templates.status).toBe(200);
    expect(templates.data.templates.length).toBeGreaterThan(0);

    const createdTemplate = await call("POST", "/api/ticket-templates", {
      name: "Testantwort",
      kind: "reply",
      reply_body: "Vielen Dank für Ihre Meldung, wir kümmern uns darum.",
    });
    expect(createdTemplate.status).toBe(201);
    const deletedTemplate = await call("DELETE", `/api/ticket-templates/${createdTemplate.data.id}`);
    expect(deletedTemplate.status).toBe(200);

    const ticketsList = await call("GET", "/api/tickets");
    expect(ticketsList.status).toBe(200);
    const category = (ticketsList.data.categories || []).find((entry: any) => entry.enabled) || ticketsList.data.categories?.[0];
    expect(category).toBeTruthy();
    const rooms = await call("GET", "/api/rooms");
    const room = rooms.data.rooms[0];
    expect(room).toBeTruthy();
    const items = await call("GET", "/api/inventory/items?q=Testprojektor");
    const item = items.data.items[0];
    expect(item).toBeTruthy();

    const ticket = await call("POST", "/api/tickets", {
      category: category.key,
      title: "Testprojektor flackert im Unterricht",
      description: "Der Testprojektor Alpha zeigt seit heute ein Flackern.",
      room_id: room.id,
      item_id: item.id,
    });
    expect(ticket.status).toBe(201);
    const ticketDetail = await call("GET", `/api/tickets/${ticket.data.id}`);
    expect(ticketDetail.status).toBe(200);
    expect(ticketDetail.data.ticket.item_id).toBe(item.id);
    expect(Array.isArray(ticketDetail.data.reply_templates)).toBe(true);

    const suggestions = await call("GET", `/api/tickets/suggestions?q=${encodeURIComponent("Projektor flackert")}&room_id=${room.id}`);
    expect(suggestions.status).toBe(200);
    expect(suggestions.data).toHaveProperty("articles");
    expect(suggestions.data).toHaveProperty("similar");
    expect(suggestions.data.similar.some((entry: any) => entry.id === ticket.data.id)).toBe(true);

    const team = await call("GET", "/api/tickets/team");
    expect(team.status).toBe(200);
    expect(team.data).toHaveProperty("groups");

    const roomDetail = await call("GET", `/api/rooms/${room.id}`);
    expect(roomDetail.status).toBe(200);
    expect(roomDetail.data.history).toBeTruthy();
    expect(roomDetail.data.history.tickets.some((entry: any) => entry.id === ticket.data.id)).toBe(true);

    const qr = await call("GET", `/api/rooms/${room.id}/qr.svg`);
    expect(qr.status).toBe(200);
    expect(String(qr.headers.get("content-type"))).toContain("image/svg+xml");
    expect(String(qr.data)).toContain("<svg");
  });

  test("event conflicts, review, copy, calendar feed and personal day", async () => {
    const rooms = await call("GET", "/api/rooms");
    const room = rooms.data.rooms[0];
    const starts = Date.now() + 3 * 86400000;
    const ends = starts + 2 * 3600000;

    const event = await call("POST", "/api/events", {
      title: "Testkonzert",
      event_type: "concert",
      room_id: room.id,
      starts_at: starts,
      ends_at: ends,
      budget_cents: 50000,
    });
    expect(event.status).toBe(201);
    const eventId = event.data.id;

    const conflicts = await call(
      "GET",
      `/api/events/conflicts?starts_at=${starts}&ends_at=${ends}&room_id=${room.id}&check_loans=0`
    );
    expect(conflicts.status).toBe(200);
    expect(conflicts.data.conflicts.some((entry: any) => entry.id === eventId && entry.kind === "room")).toBe(true);

    const reviewed = await call("PATCH", `/api/events/${eventId}`, {
      actual_budget_cents: 42000,
      attendance: 120,
      review_notes: "Guter Ablauf, Ton etwas leise.",
    });
    expect(reviewed.status).toBe(200);
    const detail = await call("GET", `/api/events/${eventId}`);
    expect(detail.data.event.actual_budget_cents).toBe(42000);
    expect(detail.data.event.attendance).toBe(120);
    expect(detail.data.event.review_notes).toContain("Guter Ablauf");

    const copied = await call("POST", `/api/events/${eventId}/copy`, {});
    expect(copied.status).toBe(201);
    expect(copied.data.id).not.toBe(eventId);

    const exported = await call("GET", "/api/calendar/export.ics");
    expect(exported.status).toBe(200);
    expect(String(exported.headers.get("content-type"))).toContain("text/calendar");
    expect(String(exported.data)).toContain("BEGIN:VCALENDAR");
    expect(String(exported.data)).toContain("Testkonzert");

    const token = await call("POST", "/api/calendar/token", {});
    expect(token.status).toBe(200);
    const feed = await call("GET", `/api/calendar/${token.data.token}.ics`, undefined, false);
    expect(feed.status).toBe(200);
    expect(String(feed.data)).toContain("BEGIN:VCALENDAR");
    expect((await call("DELETE", "/api/calendar/token")).status).toBe(200);

    const day = await call("GET", "/api/my-day");
    expect(day.status).toBe(200);
    expect(day.data).toHaveProperty("tasks");
    expect(day.data).toHaveProperty("events");
    expect(day.data).toHaveProperty("loans");
    expect(day.data).toHaveProperty("prints");
    expect(day.data.events.some((entry: any) => entry.id === eventId)).toBe(true);
  });

  test("reservation conflict check, overdue worklist and dashboard data", async () => {
    const items = await call("GET", "/api/inventory/items?q=Testprojektor");
    const item = items.data.items[0];
    const starts = Date.now() + 5 * 86400000;
    const due = starts + 3600000;
    const check = await call(
      "GET",
      `/api/lending/conflict-check?item_ids=${item.id}&starts_at=${starts}&due_at=${due}`
    );
    expect(check.status).toBe(200);
    expect(check.data).toHaveProperty("conflicts");
    expect(check.data).toHaveProperty("alternative_items");
    expect(check.data).toHaveProperty("alternative_windows");

    const overdue = await call("GET", "/api/lending/overdue");
    expect(overdue.status).toBe(200);
    expect(overdue.data).toHaveProperty("groups");

    const dashboard = await call("GET", "/api/dashboard");
    expect(dashboard.status).toBe(200);
    expect(dashboard.data).toHaveProperty("overdue_worklist");
  });

  test("printers, maintenance counters and failure analytics", async () => {
    const printer = await call("POST", "/api/printers", {
      name: "Testdrucker",
      model: "Test X1",
      bed: "220x220x250",
      maintenance_interval_hours: 100,
      cleaning_interval_hours: 20,
    });
    expect(printer.status).toBe(201);
    const printerId = printer.data.id;

    const list = await call("GET", "/api/printers");
    expect(list.status).toBe(200);
    const found = list.data.printers.find((entry: any) => entry.id === printerId);
    expect(found.bed).toContain("220x220x250");

    const maint = await call("POST", `/api/printers/${printerId}/maintenance`, {
      type: "cleaning",
      notes: "Düse gereinigt",
    });
    expect(maint.status).toBe(200);
    expect(maint.data.printer.last_cleaned_at).toBeGreaterThan(0);

    const stats = await call("GET", "/api/prints/stats/summary?days=30");
    expect(stats.status).toBe(200);
    expect(stats.data).toHaveProperty("days", 30);
    expect(stats.data).toHaveProperty("failure_reasons");
    expect(stats.data).toHaveProperty("by_printer");
  });

  test("system check, audit CSV and permission presets", async () => {
    const check = await call("GET", "/api/system-check");
    expect(check.status).toBe(200);
    expect(check.data.checks.length).toBeGreaterThan(0);
    expect(check.data).toHaveProperty("overall");
    expect(check.data).toHaveProperty("counts");
    expect(check.data.checks.some((item: any) => item.id === "runtime-config")).toBe(true);
    expect(check.data.checks.some((item: any) => item.id === "admin-2fa")).toBe(true);
    expect(check.data.checks.some((item: any) => item.id === "auto-update")).toBe(true);

    const audit = await call("GET", "/api/admin/audit/export?action=item.created");
    expect(audit.status).toBe(200);
    expect(String(audit.headers.get("content-type"))).toContain("text/csv");
    expect(String(audit.data)).toContain("Testprojektor Alpha");

    const presets = await call("GET", "/api/admin/permission-presets");
    expect(presets.status).toBe(200);
    expect(presets.data.presets.length).toBeGreaterThan(0);
    const builtin = presets.data.presets.find((entry: any) => entry.builtin);
    expect(builtin).toBeTruthy();
    expect((await call("DELETE", `/api/admin/permission-presets/${builtin.id}`)).status).toBe(409);

    const createdPreset = await call("POST", "/api/admin/permission-presets", {
      name: "Testvorlage",
      description: "Nur für Integrationstests",
      permissions: ["inventory.view", "tickets.manage", "not-a-real-permission"],
    });
    expect(createdPreset.status).toBe(201);
    expect(createdPreset.data.preset.permissions).toEqual(["inventory.view", "tickets.manage"]);
    expect((await call("DELETE", `/api/admin/permission-presets/${createdPreset.data.preset.id}`)).status).toBe(200);

    expect((await call("GET", "/api/imports/batches")).status).toBe(404);
    expect((await call("POST", "/api/imports/commit", { token: "x", mapping: {} })).status).toBe(404);
  });

  test("permission group edits apply immediately to all assigned users", async () => {
    const group = await call("POST", "/api/admin/permission-presets", {
      name: "Gruppe Automatik",
      description: "Wird sofort auf Mitglieder angewendet",
      permissions: ["tickets.view_all"],
    });
    expect(group.status).toBe(201);
    const presetId = group.data.preset.id;
    expect(group.data.preset.assigned_users).toBe(0);

    const login = (username: string, password: string) =>
      call("POST", "/api/auth/login", { username, password }, false);

    const member1 = await call("POST", "/api/admin/users", {
      username: "group.member",
      display_name: "Gruppenmitglied Eins",
      role: "teacher",
      password: "GroupTest2026!",
      must_change_password: false,
      permission_preset_id: presetId,
      permissions: ["inventory.audit"],
    });
    expect(member1.status).toBe(201);
    const member2 = await call("POST", "/api/admin/users", {
      username: "group.member2",
      display_name: "Gruppenmitglied Zwei",
      role: "teacher",
      password: "GroupTest2026!",
      must_change_password: false,
      permission_preset_id: presetId,
      denied_permissions: ["tickets.view_all"],
    });
    expect(member2.status).toBe(201);

    const before1 = await login("group.member", "GroupTest2026!");
    expect(before1.status).toBe(200);
    const liveCookie = before1.headers.get("set-cookie")?.split(";", 1)[0] || "";
    expect(before1.data.user.permissions).toContain("tickets.view_all");
    expect(before1.data.user.permissions).toContain("inventory.audit");
    expect(before1.data.user.permissions).not.toContain("tickets.manage");
    const before2 = await login("group.member2", "GroupTest2026!");
    expect(before2.status).toBe(200);
    expect(before2.data.user.permissions).not.toContain("tickets.view_all");

    const listed = await call("GET", "/api/admin/permission-presets");
    expect(listed.data.presets.find((entry: any) => entry.id === presetId).assigned_users).toBe(2);

    const updated = await call("PATCH", `/api/admin/permission-presets/${presetId}`, {
      name: "Gruppe Automatik Neu",
      permissions: ["tickets.view_all", "tickets.manage"],
    });
    expect(updated.status).toBe(200);
    expect(updated.data.affected_users).toBe(2);
    expect(updated.data.preset.permissions).toEqual(["tickets.view_all", "tickets.manage"]);

    const after1 = await login("group.member", "GroupTest2026!");
    expect(after1.status).toBe(200);
    expect(after1.data.user.permissions).toContain("tickets.view_all");
    expect(after1.data.user.permissions).toContain("tickets.manage");
    expect(after1.data.user.permissions).toContain("inventory.audit");
    const liveMe = await fetch(base + "/api/auth/me", { headers: { cookie: liveCookie } });
    expect(liveMe.status).toBe(200);
    expect((await liveMe.json()).user.permissions).toContain("tickets.manage");
    const after2 = await login("group.member2", "GroupTest2026!");
    expect(after2.status).toBe(200);
    expect(after2.data.user.permissions).not.toContain("tickets.view_all");
    expect(after2.data.user.permissions).toContain("tickets.manage");

    const usersAfterUpdate = await call("GET", "/api/admin/users");
    for (const id of [member1.data.id, member2.data.id]) {
      const row = usersAfterUpdate.data.users.find((entry: any) => entry.id === id);
      expect(row.permission_preset_id).toBe(presetId);
      expect(row.permission_preset_name).toBe("Gruppe Automatik Neu");
    }

    const removed = await call("DELETE", `/api/admin/permission-presets/${presetId}`);
    expect(removed.status).toBe(200);
    expect(removed.data.detached_users).toBe(2);

    const afterDelete = await login("group.member", "GroupTest2026!");
    expect(afterDelete.status).toBe(200);
    expect(afterDelete.data.user.permissions).not.toContain("tickets.view_all");
    expect(afterDelete.data.user.permissions).not.toContain("tickets.manage");
    expect(afterDelete.data.user.permissions).toContain("inventory.audit");
    const usersAfterDelete = await call("GET", "/api/admin/users");
    const detached = usersAfterDelete.data.users.find((entry: any) => entry.id === member1.data.id);
    expect(detached.permission_preset_id).toBeNull();
    expect(detached.permission_preset_name).toBeNull();

    const invalid = await call("POST", "/api/admin/users", {
      username: "group.invalid",
      display_name: "Ungültige Gruppe",
      role: "teacher",
      password: "GroupTest2026!",
      permission_preset_id: "does-not-exist",
    });
    expect(invalid.status).toBe(400);
    expect(invalid.data.code).toBe("INVALID_PRESET");
  });

  test("users can belong to multiple permission groups", async () => {
    const groupA = await call("POST", "/api/admin/permission-presets", {
      name: "Mehrfachgruppe A",
      permissions: ["tickets.view_all"],
    });
    expect(groupA.status).toBe(201);
    const groupB = await call("POST", "/api/admin/permission-presets", {
      name: "Mehrfachgruppe B",
      permissions: ["inventory.audit", "tickets.manage"],
    });
    expect(groupB.status).toBe(201);
    const groupAId = groupA.data.preset.id;
    const groupBId = groupB.data.preset.id;

    const created = await call("POST", "/api/admin/users", {
      username: "multi.member",
      display_name: "Mehrfachmitglied",
      role: "teacher",
      password: "MultiTest2026!",
      must_change_password: false,
      permission_preset_ids: [groupAId, groupBId],
      denied_permissions: ["tickets.manage"],
    });
    expect(created.status).toBe(201);
    const userId = created.data.id;

    const login = await call("POST", "/api/auth/login", { username: "multi.member", password: "MultiTest2026!" }, false);
    expect(login.status).toBe(200);
    const liveCookie = login.headers.get("set-cookie")?.split(";", 1)[0] || "";
    expect(login.data.user.permissions).toContain("tickets.view_all");
    expect(login.data.user.permissions).toContain("inventory.audit");
    expect(login.data.user.permissions).not.toContain("tickets.manage");

    const listedUsers = await call("GET", "/api/admin/users");
    const row = listedUsers.data.users.find((entry: any) => entry.id === userId);
    expect(row.permission_preset_ids).toEqual([groupAId, groupBId]);
    expect(row.permission_preset_names).toEqual(["Mehrfachgruppe A", "Mehrfachgruppe B"]);
    expect(row.permission_preset_id).toBe(groupAId);
    expect(row.permission_preset_name).toBe("Mehrfachgruppe A");

    const listedPresets = await call("GET", "/api/admin/permission-presets");
    expect(listedPresets.data.presets.find((entry: any) => entry.id === groupAId).assigned_users).toBe(1);
    expect(listedPresets.data.presets.find((entry: any) => entry.id === groupBId).assigned_users).toBe(1);

    const changed = await call("PATCH", `/api/admin/permission-presets/${groupBId}`, {
      permissions: ["inventory.audit", "events.manage"],
    });
    expect(changed.status).toBe(200);
    expect(changed.data.affected_users).toBe(1);
    const liveMe = await fetch(base + "/api/auth/me", { headers: { cookie: liveCookie } });
    expect(liveMe.status).toBe(200);
    const liveUser = (await liveMe.json()).user;
    expect(liveUser.permissions).toContain("tickets.view_all");
    expect(liveUser.permissions).toContain("inventory.audit");
    expect(liveUser.permissions).toContain("events.manage");

    const switched = await call("PATCH", `/api/admin/users/${userId}`, {
      permission_preset_ids: [groupBId, groupBId],
    });
    expect(switched.status).toBe(200);
    const switchedRow = (await call("GET", "/api/admin/users")).data.users.find((entry: any) => entry.id === userId);
    expect(switchedRow.permission_preset_ids).toEqual([groupBId]);
    expect(switchedRow.permission_preset_id).toBe(groupBId);
    const switchedMe = await fetch(base + "/api/auth/me", { headers: { cookie: liveCookie } });
    expect(switchedMe.status).toBe(200);
    const switchedUser = (await switchedMe.json()).user;
    expect(switchedUser.permissions).toContain("inventory.audit");
    expect(switchedUser.permissions).not.toContain("tickets.view_all");

    const bothAgain = await call("PATCH", `/api/admin/users/${userId}`, {
      permission_preset_ids: [groupAId, groupBId],
    });
    expect(bothAgain.status).toBe(200);
    const removed = await call("DELETE", `/api/admin/permission-presets/${groupBId}`);
    expect(removed.status).toBe(200);
    expect(removed.data.detached_users).toBe(1);
    const remaining = (await call("GET", "/api/admin/users")).data.users.find((entry: any) => entry.id === userId);
    expect(remaining.permission_preset_ids).toEqual([groupAId]);
    expect(remaining.permission_preset_names).toEqual(["Mehrfachgruppe A"]);
    expect(remaining.permission_preset_id).toBe(groupAId);
    expect(remaining.permission_preset_name).toBe("Mehrfachgruppe A");
    const remainingMe = await fetch(base + "/api/auth/me", { headers: { cookie: liveCookie } });
    expect(remainingMe.status).toBe(200);
    const remainingUser = (await remainingMe.json()).user;
    expect(remainingUser.permissions).toContain("tickets.view_all");
    expect(remainingUser.permissions).not.toContain("inventory.audit");

    const invalidList = await call("PATCH", `/api/admin/users/${userId}`, {
      permission_preset_ids: [groupAId, "does-not-exist"],
    });
    expect(invalidList.status).toBe(400);
    expect(invalidList.data.code).toBe("INVALID_PRESET");
    const notAList = await call("PATCH", `/api/admin/users/${userId}`, { permission_preset_ids: groupAId });
    expect(notAList.status).toBe(400);
    expect(notAList.data.code).toBe("INVALID_PRESET");

    const cleared = await call("PATCH", `/api/admin/users/${userId}`, { permission_preset_ids: [] });
    expect(cleared.status).toBe(200);
    const clearedRow = (await call("GET", "/api/admin/users")).data.users.find((entry: any) => entry.id === userId);
    expect(clearedRow.permission_preset_ids).toEqual([]);
    expect(clearedRow.permission_preset_id).toBeNull();
    expect(clearedRow.permission_preset_name).toBeNull();
    const clearedMe = await fetch(base + "/api/auth/me", { headers: { cookie: liveCookie } });
    expect(clearedMe.status).toBe(200);
    expect((await clearedMe.json()).user.permissions).not.toContain("tickets.view_all");
  });

  test("keeps notification read state per user and validates avatar uploads", async () => {
    const password = "AvatarTest2026!";
    const login = (username: string) =>
      call("POST", "/api/auth/login", { username, password }, false);
    for (const username of ["notify.one", "notify.two"]) {
      const created = await call("POST", "/api/admin/users", {
        username,
        display_name: username,
        role: "staff",
        password,
        must_change_password: false,
      });
      expect(created.status).toBe(201);
    }
    const one = await login("notify.one");
    const two = await login("notify.two");
    expect(one.status).toBe(200);
    expect(two.status).toBe(200);
    const cookieOne = one.headers.get("set-cookie")?.split(";", 1)[0] || "";
    const cookieTwo = two.headers.get("set-cookie")?.split(";", 1)[0] || "";
    const notificationId = "notif-per-user-test";
    const db = new Database(join(dataDir, "tecstation.sqlite"));
    db.query("INSERT INTO notifications (id, user_id, role, kind, title, body, level, link, read, created_at, dedupe_key) VALUES (?, NULL, 'staff', 'test', 'Teamhinweis', 'Nur einmal lesen', 'info', NULL, 0, ?, NULL)")
      .run(notificationId, Date.now());
    db.close();
    const list = async (authCookie: string) => {
      const response = await fetch(base + "/api/notifications", { headers: { cookie: authCookie } });
      return { status: response.status, data: await response.json() };
    };
    const readAll = await fetch(base + "/api/notifications/read", {
      method: "POST",
      headers: { cookie: cookieOne, "content-type": "application/json", origin: base },
      body: JSON.stringify({ all: true }),
    });
    expect(readAll.status).toBe(200);
    const listOne = await list(cookieOne);
    const listTwo = await list(cookieTwo);
    expect(listOne.data.notifications.find((entry: any) => entry.id === notificationId)?.read).toBe(1);
    expect(listTwo.data.notifications.find((entry: any) => entry.id === notificationId)?.read).toBe(0);
    expect(listTwo.data.unread).toBeGreaterThan(0);
    const readOne = await fetch(base + "/api/notifications/read", {
      method: "POST",
      headers: { cookie: cookieTwo, "content-type": "application/json", origin: base },
      body: JSON.stringify({ ids: [notificationId] }),
    });
    expect(readOne.status).toBe(200);
    expect((await list(cookieTwo)).data.notifications.find((entry: any) => entry.id === notificationId)?.read).toBe(1);

    const upload = async (bytes: Uint8Array, name: string, type: string) => {
      const form = new FormData();
      form.append("file", new File([bytes as any], name, { type }));
      return fetch(base + "/api/account/avatar", {
        method: "POST",
        headers: { cookie: cookieOne, origin: base },
        body: form,
      });
    };
    const broken = await upload(new TextEncoder().encode("RIFF\x04\x00\x00\x00WEBP"), "broken.webp", "image/webp");
    expect(broken.status).toBe(400);
    expect((await broken.json()).code).toBe("INVALID_IMAGE");
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
    const uploaded = await upload(png, "avatar.png", "image/png");
    expect(uploaded.status).toBe(201);
    const uploadedData = await uploaded.json();
    expect(uploadedData.avatar_url).toMatch(/^\/files\/uploads\/avatars\//);
    const removed = await fetch(base + "/api/account/avatar", {
      method: "DELETE",
      headers: { cookie: cookieOne, origin: base },
    });
    expect(removed.status).toBe(200);
    expect((await removed.json()).avatar_url).toBeNull();
  });

  test("customizes and validates the login page settings", async () => {
    const before = await call("GET", "/api/admin/settings");
    expect(before.status).toBe(200);
    expect(before.data.groups).toContain("login");
    const login = before.data.settings.login;
    expect(login.badge).toBe("TEC");
    expect(login.features).toHaveLength(4);

    const saved = await call("PATCH", "/api/admin/settings", {
      group: "login",
      patch: {
        badge: "KG",
        portal_title: "Medienzentrum {short_name}",
        welcome_title: "Willkommen am {short_name}",
        side_title: "Technik für {school}",
        layout: "centered",
        show_side: false,
        features: [{ icon: "wifi", title: "WLAN", text: "Messung pro Raum" }],
      },
    });
    expect(saved.status).toBe(200);
    expect(saved.data.settings.login.badge).toBe("KG");
    expect(saved.data.settings.login.welcome_text).toBe(login.welcome_text);
    expect(saved.data.settings.login.features).toEqual([{ icon: "wifi", title: "WLAN", text: "Messung pro Raum" }]);

    const status = await call("GET", "/api/setup/status", undefined, false);
    expect(status.status).toBe(200);
    expect(status.data.school_short_name).toBe("Testschule");
    expect(status.data.login.badge).toBe("KG");
    expect(status.data.login.layout).toBe("centered");

    const badColor = await call("PATCH", "/api/admin/settings", { group: "login", patch: { features: [{ icon: "unbekannt", title: "X", text: "" }] } });
    expect(badColor.status).toBe(400);
    const tooMany = await call("PATCH", "/api/admin/settings", {
      group: "login",
      patch: { features: Array.from({ length: 7 }, (_, index) => ({ icon: "scan", title: `Karte ${index}`, text: "" })) },
    });
    expect(tooMany.status).toBe(400);
    const badLayout = await call("PATCH", "/api/admin/settings", { group: "login", patch: { layout: "grid" } });
    expect(badLayout.status).toBe(400);

    const afterErrors = await call("GET", "/api/admin/settings");
    expect(afterErrors.data.settings.login.badge).toBe("KG");

    const reset = await call("POST", "/api/admin/settings/reset", { group: "login" });
    expect(reset.status).toBe(200);
    const afterReset = await call("GET", "/api/admin/settings");
    expect(afterReset.data.settings.login.badge).toBe("TEC");
    expect(afterReset.data.settings.login.layout).toBe("split");
    expect(afterReset.data.settings.login.features).toHaveLength(4);
  });

  test("enforces an 8-character password minimum and changes one-time passwords without the current password", async () => {
    const strictSecurity = validateSettingGroup("security", { ...DEFAULT_SETTINGS.security, password_min_length: 8 });
    expect(strictSecurity.password_min_length).toBe(8);
    expect(() => validateSettingGroup("security", { ...DEFAULT_SETTINGS.security, password_min_length: 7 })).toThrow();

    const status = await call("GET", "/api/setup/status", undefined, false);
    expect(status.status).toBe(200);
    expect(status.data.password_min_length).toBe(8);
    expect(status.data.defaults.security.password_min_length).toBe(8);

    const clamped = await call("PATCH", "/api/admin/settings", { group: "security", patch: { password_min_length: 7 } });
    expect(clamped.status).toBe(200);
    expect(clamped.data.settings.security.password_min_length).toBe(8);

    const tooShort = await call("POST", "/api/admin/users", {
      username: "pw.short", display_name: "Kurz", role: "teacher", password: "KurzPa7", must_change_password: false,
    });
    expect(tooShort.status).toBe(400);
    expect(tooShort.data.code).toBe("WEAK_PASSWORD");

    const created = await call("POST", "/api/admin/users", {
      username: "pw.one", display_name: "Einmal", role: "teacher", password: "KurzPa8!",
    });
    expect(created.status).toBe(201);

    const firstLogin = await call("POST", "/api/auth/login", { username: "pw.one", password: "KurzPa8!" }, false);
    expect(firstLogin.status).toBe(200);
    expect(firstLogin.data.user.must_change_password).toBe(1);
    const userCookie = firstLogin.headers.get("set-cookie")?.split(";", 1)[0] || "";
    expect(userCookie).toContain("tec_session=");
    const secondLogin = await call("POST", "/api/auth/login", { username: "pw.one", password: "KurzPa8!" }, false);
    expect(secondLogin.status).toBe(200);
    const otherCookie = secondLogin.headers.get("set-cookie")?.split(";", 1)[0] || "";
    expect(otherCookie).toContain("tec_session=");

    const asUser = async (method: string, path: string, body?: any, session = userCookie) => {
      const headers: Record<string, string> = { origin: base, cookie: session };
      if (body !== undefined) headers["content-type"] = "application/json";
      const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const type = response.headers.get("content-type") || "";
      const data = type.includes("json") ? await response.json() : await response.text();
      return { status: response.status, data };
    };

    const weak = await asUser("POST", "/api/auth/password", { next: "KurzPa7" });
    expect(weak.status).toBe(400);
    expect(weak.data.code).toBe("WEAK_PASSWORD");
    const same = await asUser("POST", "/api/auth/password", { next: "KurzPa8!" });
    expect(same.status).toBe(400);
    expect(same.data.code).toBe("SAME_PASSWORD");

    const replaced = await asUser("POST", "/api/auth/password", { next: "NeuPass8" });
    expect(replaced.status).toBe(200);
    const me = await asUser("GET", "/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.data.user.must_change_password).toBe(0);
    const otherSession = await asUser("GET", "/api/auth/me", undefined, otherCookie);
    expect(otherSession.status).toBe(401);

    const oldLogin = await call("POST", "/api/auth/login", { username: "pw.one", password: "KurzPa8!" }, false);
    expect(oldLogin.status).toBe(401);
    const newLogin = await call("POST", "/api/auth/login", { username: "pw.one", password: "NeuPass8" }, false);
    expect(newLogin.status).toBe(200);

    const withoutCurrent = await asUser("POST", "/api/auth/password", { next: "Anders9x" });
    expect(withoutCurrent.status).toBe(400);
    expect(withoutCurrent.data.code).toBe("WRONG_PASSWORD");
    const withCurrent = await asUser("POST", "/api/auth/password", { current: "NeuPass8", next: "Anders9x" });
    expect(withCurrent.status).toBe(200);
  });
});
