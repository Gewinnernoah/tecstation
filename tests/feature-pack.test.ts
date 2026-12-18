import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

  test("system check, audit CSV, permission presets and import batches", async () => {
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

    const batches = await call("GET", "/api/imports/batches");
    expect(batches.status).toBe(200);
    expect(Array.isArray(batches.data.batches)).toBe(true);
  });
});
