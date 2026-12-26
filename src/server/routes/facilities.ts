import { audit, can, getSetting, notifyStaff, now, parseJson, q, requireAdmin, requirePerm, setSetting, uid } from "../db";
import { bad, GET, PATCH, POST, DEL, csvResponse, parseForm, rateLimit, saveUpload } from "../http";
import { changed } from "../realtime";
import { assertFreshUpdate } from "../concurrency";
import { intParam } from "../domain";
import { metricThresholds, readNetworkMeasurements, recordNetworkSample, roomNetworkState, scoreSample } from "../net";
import { metricLevel, normalizeMetric, PLAN_METRICS } from "../../web/js/plan-metrics.js";
import { DEFAULT_SETTINGS } from "../defaults";
import { join } from "node:path";
import QRCode from "qrcode";

function planUrl(url: string): string {
  return url.startsWith("/") ? url : `/files/${url}`;
}

function hasPlanPosition(body: any): boolean {
  return Boolean(body) && (Object.prototype.hasOwnProperty.call(body, "plan_x") || Object.prototype.hasOwnProperty.call(body, "plan_y"));
}

function readTimestamp(value: unknown, label: string): number {
  const numeric = typeof value === "number" || (typeof value === "string" && value.trim() !== "");
  const timestamp = numeric ? Number(value) : NaN;
  if (!Number.isFinite(timestamp) || timestamp <= 0)
    throw bad(`${label} ist ungültig.`, 400, "INVALID_TIME");
  return timestamp;
}

function facilityPlans(facilities: any): any[] {
  const plans = (Array.isArray(facilities?.plans) ? facilities.plans : [])
    .filter((plan: any) => plan?.key && plan?.url)
    .map((plan: any) => ({ ...plan, url: planUrl(plan.url) }));
  if (plans.length)
    return plans;
  const legacy = facilities?.plan;
  return legacy?.url
    ? [{ key: "eg", label: "Erdgeschoss", ...legacy, url: planUrl(legacy.url) }]
    : [];
}

function roomWithMeta(room: any, network: any[]) {
  const net = network.find((n) => n.room_id === room.id);
  return {
    ...room,
    tech: parseJson(room.tech, []),
    connections: parseJson(room.connections, []),
    network: net || null,
  };
}

GET("/api/rooms", async (ctx) => {
  requirePerm(ctx.user, "members.view");
  const rooms = q<any>("SELECT * FROM rooms WHERE archived = 0 ORDER BY building, name").all();
  const network = roomNetworkState();
  const itemCounts = can(ctx.user, "inventory.view")
    ? q<any>(
        `SELECT s.room_id, count(i.id) AS c FROM items i JOIN storages s ON s.id = i.storage_id
         WHERE i.archived = 0 AND s.room_id IS NOT NULL GROUP BY s.room_id`
      ).all()
    : [];
  const archivedRooms = can(ctx.user, "monitoring.manage")
    ? q<any>(
        "SELECT id, name, number, building, floor, seed_key, updated_at FROM rooms WHERE archived = 1 ORDER BY updated_at DESC, building, name"
      ).all()
    : [];
  return ctx.json({
    rooms: rooms.map((r) => ({
      ...roomWithMeta(r, network),
      item_count: itemCounts.find((c: any) => c.room_id === r.id)?.c || 0,
    })),
    heatmap: network,
    archived_rooms: archivedRooms,
  });
}, { permission: "members.view" });

GET("/api/rooms/:id", async (ctx) => {
  requirePerm(ctx.user, "members.view");
  const room = q<any>("SELECT * FROM rooms WHERE id = ?").get(ctx.params.id);
  if (!room) throw bad("Raum nicht gefunden.", 404);
  const network = roomNetworkState().find((n) => n.room_id === room.id);
  const samples = q<any>(
    "SELECT * FROM network_samples WHERE room_id = ? AND ts > ? ORDER BY ts ASC LIMIT 500"
  ).all(room.id, now() - 7 * 86400000);
  const outages = q<any>("SELECT * FROM outages WHERE room_id = ? ORDER BY started_at DESC LIMIT 20").all(room.id);
  const canViewTickets = can(ctx.user, "tickets.view");
  const ticketViewAll = canViewTickets && can(ctx.user, "tickets.view_all");
  const tickets = canViewTickets
    ? q<any>(
        `SELECT t.id, t.code, t.title, t.status, t.priority, t.created_at, t.updated_at, t.due_at, t.item_id,
                c.name AS category_name, a.display_name AS assignee_name, i.name AS item_name
         FROM tickets t LEFT JOIN ticket_categories c ON c.key = t.category
         LEFT JOIN users a ON a.id = t.assigned_to LEFT JOIN items i ON i.id = t.item_id
         WHERE t.room_id = ? ${ticketViewAll ? "" : "AND (t.created_by = ? OR t.assigned_to = ?)"}
         ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END, t.created_at DESC LIMIT 30`
      ).all(room.id, ...(ticketViewAll ? [] : [ctx.user.id, ctx.user.id]))
    : [];
  const canLending = can(ctx.user, "lending.request");
  const lendingViewAll = can(ctx.user, "lending.view_all");
  const loanScope = lendingViewAll ? "" : " AND l.teacher_id = ?";
  const loanArgs = lendingViewAll ? [] : [ctx.user.id];
  const loansToday = canLending
    ? q<any>(
        `SELECT l.id, l.code, l.starts_at, l.due_at, l.status, u.display_name AS teacher_name
         FROM loans l LEFT JOIN users u ON u.id = l.teacher_id
         WHERE l.room_id = ? ${loanScope} AND l.starts_at <= ? AND l.due_at >= ? ORDER BY l.starts_at`
      ).all(room.id, ...loanArgs, now() + 86400000, now() - 86400000)
    : [];
  const loanHistory = canLending
    ? q<any>(
        `SELECT l.id, l.code, l.status, l.starts_at, l.due_at, l.returned_at, u.display_name AS teacher_name,
                (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
         FROM loans l LEFT JOIN users u ON u.id = l.teacher_id
         WHERE l.room_id = ? ${loanScope} ORDER BY l.created_at DESC LIMIT 20`
      ).all(room.id, ...loanArgs)
    : [];
  const items = can(ctx.user, "inventory.view")
    ? q<any>(
        `SELECT i.id, i.inv_no, i.name, i.category, i.status FROM items i
         JOIN storages s ON s.id = i.storage_id WHERE s.room_id = ? AND i.archived = 0 ORDER BY i.category, i.name`
      ).all(room.id)
    : [];
  const repairs = can(ctx.user, "inventory.view")
    ? q<any>(
        `SELECT r.id, r.code, r.item_id, r.status, r.severity, r.issue, r.created_at, r.resolved_at, r.cost_cents,
                i.name AS item_name, i.inv_no
         FROM repairs r JOIN items i ON i.id = r.item_id JOIN storages s ON s.id = i.storage_id
         WHERE s.room_id = ? ORDER BY r.created_at DESC LIMIT 20`
      ).all(room.id)
    : [];
  const events = can(ctx.user, "events.view")
    ? q<any>(
        "SELECT id, title, starts_at, ends_at, status FROM events WHERE room_id = ? AND ends_at >= ? ORDER BY starts_at LIMIT 10"
      ).all(room.id, now())
    : [];
  const eventHistory = can(ctx.user, "events.view")
    ? q<any>(
        "SELECT id, title, starts_at, ends_at, status FROM events WHERE room_id = ? ORDER BY starts_at DESC LIMIT 15"
      ).all(room.id)
    : [];
  return ctx.json({
    room: roomWithMeta(room, network ? [network] : []),
    network: network || null,
    samples: samples.map((s) => ({ ...s, quality: scoreSample(s) })),
    outages,
    tickets,
    loans_today: loansToday,
    items,
    events,
    history: { tickets, loans: loanHistory, repairs, events: eventHistory },
    school: getSetting("school"),
  });
}, { permission: "members.view" });

POST("/api/rooms", async (ctx) => {
  requirePerm(ctx.user, "members.view");
  requirePerm(ctx.user, "monitoring.manage");
  const b = await ctx.body();
  if (hasPlanPosition(b)) requireAdmin(ctx.user);
  if (!String(b.name || "").trim()) throw bad("Bitte einen Raumnamen eingeben.", 400);
  const id = uid();
  q(
    `INSERT INTO rooms (id, name, number, building, floor, plan_x, plan_y, seats, tech, connections, status, notes, gateway_ip, requires_adapter, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    String(b.name).trim(),
    String(b.number || "").trim() || null,
    String(b.building || "").trim() || null,
    String(b.floor || "").trim() || null,
    b.plan_x == null ? null : Number(b.plan_x),
    b.plan_y == null ? null : Number(b.plan_y),
    b.seats ? intParam(b.seats, 0, 0, 5000) : null,
    JSON.stringify(Array.isArray(b.tech) ? b.tech : []),
    JSON.stringify(Array.isArray(b.connections) ? b.connections : []),
    ["ok", "maintenance", "closed"].includes(b.status) ? b.status : "ok",
    String(b.notes || "") || null,
    String(b.gateway_ip || "") || null,
    String(b.requires_adapter || "").toUpperCase() || null,
    now(),
    now()
  );
  audit(ctx.user.id, "room.created", "room", id, { name: b.name }, ctx.ip);
  changed("rooms");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "monitoring.manage" });

PATCH("/api/rooms/:id", async (ctx) => {
  requirePerm(ctx.user, "members.view");
  requirePerm(ctx.user, "monitoring.manage");
  const room = q<any>("SELECT * FROM rooms WHERE id = ?").get(ctx.params.id);
  if (!room) throw bad("Raum nicht gefunden.", 404);
  const b = await ctx.body();
  if (hasPlanPosition(b)) requireAdmin(ctx.user);
  assertFreshUpdate(b, room.updated_at, "Der Raum");
  if (b.status !== undefined && !["ok", "maintenance", "closed"].includes(b.status))
    throw bad("Unbekannter Raumstatus.", 400, "INVALID_STATUS");
  const nextName = b.name ?? room.name;
  const nextBuilding = b.building ?? room.building;
  const nextNumber = b.number === undefined ? room.number : String(b.number || "").trim() || null;
  q(
    `UPDATE rooms SET name=?, number=?, building=?, floor=?, plan_x=?, plan_y=?, seats=?, tech=?, connections=?, status=?, notes=?, gateway_ip=?, requires_adapter=?, archived=?, updated_at=? WHERE id=?`
  ).run(
    nextName,
    nextNumber,
    nextBuilding,
    b.floor ?? room.floor,
    b.plan_x === undefined ? room.plan_x : b.plan_x === null ? null : Number(b.plan_x),
    b.plan_y === undefined ? room.plan_y : b.plan_y === null ? null : Number(b.plan_y),
    b.seats === undefined ? room.seats : b.seats === null ? null : intParam(b.seats, 0, 0, 5000),
    b.tech === undefined ? room.tech : JSON.stringify(b.tech),
    b.connections === undefined ? room.connections : JSON.stringify(b.connections),
    b.status ?? room.status,
    b.notes ?? room.notes,
    b.gateway_ip ?? room.gateway_ip,
    b.requires_adapter === undefined ? room.requires_adapter : String(b.requires_adapter || "").toUpperCase() || null,
    b.archived === undefined ? (room.archived ?? 0) : b.archived ? 1 : 0,
    now(),
    room.id
  );
  if (nextName !== room.name || nextBuilding !== room.building)
    q("UPDATE storages SET room = ?, building = ? WHERE room_id = ?").run(nextName, nextBuilding || "", room.id);
  audit(ctx.user.id, "room.updated", "room", room.id, b, ctx.ip);
  changed("rooms");
  return ctx.json({ ok: true });
}, { permission: "monitoring.manage" });

DEL("/api/rooms/:id", async (ctx) => {
  requirePerm(ctx.user, "members.view");
  requirePerm(ctx.user, "monitoring.manage");
  const room = q<any>("SELECT * FROM rooms WHERE id = ?").get(ctx.params.id);
  if (!room) throw bad("Raum nicht gefunden.", 404);
  if (room.seed_key) {
    // Baseline rooms keep their identity and references; deleting one only
    // hides it until it is restored through a normal room update.
    if (!room.archived) {
      q("UPDATE rooms SET archived = 1, updated_at = ? WHERE id = ?").run(now(), room.id);
      audit(ctx.user.id, "room.archived", "room", room.id, { name: room.name }, ctx.ip);
      changed("rooms");
    }
    return ctx.json({ ok: true, archived: true });
  }
  // Keep the location label for legacy data, but drop the reference to the
  // room that is about to disappear.
  q("UPDATE storages SET room_id = NULL WHERE room_id = ?").run(room.id);
  q("DELETE FROM rooms WHERE id = ?").run(room.id);
  audit(ctx.user.id, "room.deleted", "room", room.id, { name: room.name }, ctx.ip);
  changed("rooms");
  return ctx.json({ ok: true });
}, { permission: "monitoring.manage" });

GET("/api/rooms/:id/qr.svg", async (ctx) => {
  requirePerm(ctx.user, "members.view");
  const room = q<any>("SELECT id, name FROM rooms WHERE id = ?").get(ctx.params.id);
  if (!room) throw bad("Raum nicht gefunden.", 404);
  const target = `${ctx.origin}/#/tickets?new=1&room_id=${encodeURIComponent(room.id)}`;
  const svg = await QRCode.toString(target, {
    type: "svg",
    margin: 1,
    width: 320,
    errorCorrectionLevel: "M",
    color: { dark: "#0b1210", light: "#ffffff" },
  });
  return new Response(svg, {
    headers: { "content-type": "image/svg+xml", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
  });
}, { permission: "members.view" });

POST("/api/rooms/:id/photo", async (ctx) => {
  requirePerm(ctx.user, "members.view");
  requirePerm(ctx.user, "monitoring.manage");
  const room = q<any>("SELECT * FROM rooms WHERE id = ?").get(ctx.params.id);
  if (!room) throw bad("Raum nicht gefunden.", 404);
  const { files } = await parseForm(ctx.req);
  const file = files.find((f) => f.field === "photo");
  if (!file) throw bad("Kein Foto hochgeladen.", 400);
  const saved = await saveUpload(file.file, "rooms", { allowed: ["jpg", "jpeg", "png", "webp"] });
  q("UPDATE rooms SET photo = ?, updated_at = ? WHERE id = ?").run(saved.file, now(), room.id);
  changed("rooms");
  return ctx.json({ ok: true, photo: saved.file });
}, { permission: "monitoring.manage" });

/* --------------------------------------------------------------- clock probe */

GET("/api/facilities/monitor", async (ctx) => {
  requirePerm(ctx.user, "monitoring.view");
  const settings = getSetting("monitoring");
  const network = roomNetworkState();
  const poor = network.filter((n) => n.level === "crit" || n.level === "warn").sort((a, b) => a.score - b.score);
  const probes = q<any>(
    `SELECT * FROM network_samples WHERE source = 'probe' AND ts > ? ORDER BY ts DESC LIMIT 240`
  ).all(now() - 24 * 3600000);
  const outages = q<any>(
    `SELECT o.*, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name FROM outages o LEFT JOIN rooms r ON r.id = o.room_id
     ORDER BY o.started_at DESC LIMIT 20`
  ).all();
  const ticketViewAll = can(ctx.user, "tickets.view_all");
  const ticketScopeArgs = ticketViewAll ? [] : [ctx.user.id, ctx.user.id];
  const ticketsByRoom = can(ctx.user, "tickets.view")
    ? q<any>(
        `SELECT t.room_id, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, count(*) AS c FROM tickets t JOIN rooms r ON r.id = t.room_id
         WHERE t.status IN ('open','in_progress','waiting') AND t.created_at > ? ${ticketViewAll ? "" : "AND (t.created_by = ? OR t.assigned_to = ?)"} GROUP BY t.room_id ORDER BY c DESC LIMIT 10`
      ).all(now() - 30 * 86400000, ...ticketScopeArgs)
    : [];
  const online = network.filter((n) => (n.sample?.ts || 0) > now() - 6 * 3600000).length;
  const avgScore = network.filter((n) => n.sample).length
    ? Math.round(network.filter((n) => n.sample).reduce((s, n) => s + n.score, 0) / network.filter((n) => n.sample).length)
    : null;
  const latestProbe = probes[0] || null;
  const probeSuccess = probes.filter((p) => (p.loss_pct || 0) < 100).length;
  return ctx.json({
    rooms: network,
    poor_rooms: poor,
    outages: outages.map((o) => ({ ...o, open: !o.ended_at })),
    tickets_by_room: ticketsByRoom,
    probes: probes.slice(0, 60),
    probe_uptime: probes.length ? Math.round((probeSuccess / probes.length) * 1000) / 10 : null,
    latest_probe: latestProbe,
    summary: {
      rooms: network.length,
      measured: network.filter((n) => n.sample).length,
      online,
      avg_score: avgScore,
      active_outages: outages.filter((o) => !o.ended_at).length,
      targets: settings.targets,
      interval_seconds: settings.probe_interval_seconds,
      auto_probe: settings.auto_probe,
    },
    settings,
    updated_at: now(),
  });
}, { permission: "monitoring.view" });

GET("/api/facilities/plan", async (ctx) => {
  requirePerm(ctx.user, "members.view");
  const facilities = getSetting("facilities") || {};
  const plans = facilityPlans(facilities);
  const requestedFloor = String(ctx.query.get("floor") || "");
  const activeFloor = plans.some((plan) => plan.key === requestedFloor) ? requestedFloor : plans[0]?.key || "";
  const rooms = q<any>(
    "SELECT id, name, building, floor, plan_x, plan_y, seats, tech, notes, status, photo, requires_adapter FROM rooms WHERE archived = 0 ORDER BY name"
  ).all();
  const network = roomNetworkState();
  const heat = q<any>(
    `SELECT room_id, avg(latency_ms) AS latency, avg(down_mbps) AS down, avg(loss_pct) AS loss, max(ts) AS last_ts, count(*) AS samples
     FROM network_samples WHERE ts > ? AND room_id IS NOT NULL GROUP BY room_id`
  ).all(now() - 24 * 3600000);
  return ctx.json({
    plan: facilities.plan ? { ...facilities.plan, url: planUrl(facilities.plan.url) } : null,
    plans,
    active_floor: activeFloor,
    rooms: rooms.map((r) => {
      const net = network.find((n) => n.room_id === r.id);
      const h = heat.find((x: any) => x.room_id === r.id);
      return { ...r, tech: parseJson(r.tech, []), network: net || null, heat: h || null };
    }),
    updated_at: now(),
  });
}, { permission: "members.view" });

POST("/api/facilities/plan", async (ctx) => {
  requireAdmin(ctx.user);
  const { fields, files } = await parseForm(ctx.req);
  const file = files.find((f) => f.field === "plan");
  if (!file) throw bad("Kein Planbild hochgeladen.", 400);
  const saved = await saveUpload(file.file, "plan", { allowed: ["png", "jpg", "jpeg", "webp", "svg"] });
  const facilities = getSetting("facilities") || {};
  const plans = (Array.isArray(facilities.plans) ? facilities.plans : []).map((plan: any) => ({ ...plan }));
  const floor = String(fields.floor || "eg").trim() || "eg";
  const index = plans.findIndex((plan: any) => plan.key === floor);
  const stored = {
    key: floor,
    label: index >= 0 ? plans[index].label : floor,
    url: saved.file,
    name: saved.name,
    uploaded_at: now(),
    uploaded_by: ctx.user.id,
    ...(index >= 0 && plans[index].building ? { building: plans[index].building } : {}),
  };
  if (index >= 0)
    plans[index] = stored;
  else
    plans.push(stored);
  setSetting("facilities", { ...facilities, plans });
  audit(ctx.user.id, "facilities.plan_uploaded", "facilities", null, { file: saved.file, floor }, ctx.ip);
  changed("rooms");
  return ctx.json({ ok: true, plan: saved.file, floor });
}, { adminOnly: true });

DEL("/api/facilities/plan", async (ctx) => {
  requireAdmin(ctx.user);
  const facilities = getSetting("facilities") || {};
  const defaults = (DEFAULT_SETTINGS.facilities?.plans || []) as any[];
  const floor = String(ctx.query.get("floor") || "");
  let plans = (Array.isArray(facilities.plans) ? facilities.plans : []).map((plan: any) => ({ ...plan }));
  if (floor) {
    const fallback = defaults.find((plan) => plan.key === floor);
    const index = plans.findIndex((plan: any) => plan.key === floor);
    if (fallback && index >= 0)
      plans[index] = fallback;
    else if (index >= 0)
      plans.splice(index, 1);
  } else {
    plans = defaults.map((plan) => ({ ...plan }));
  }
  setSetting("facilities", { ...facilities, plan: null, plans });
  audit(ctx.user.id, "facilities.plan_removed", "facilities", null, { floor }, ctx.ip);
  changed("rooms");
  return ctx.json({ ok: true });
}, { adminOnly: true });

POST("/api/facilities/outages", async (ctx) => {
  requirePerm(ctx.user, "monitoring.manage");
  const b = await ctx.body();
  const room = q<any>("SELECT * FROM rooms WHERE id = ? AND archived = 0").get(b.room_id);
  if (!room) throw bad("Bitte einen aktiven Raum angeben.", 400);
  const startedAt = b.started_at === undefined ? now() : readTimestamp(b.started_at, "Startzeitpunkt");
  const id = uid();
  q("INSERT INTO outages (id, room_id, building, started_at, severity, cause, auto) VALUES (?,?,?,?,?,?,0)").run(
    id,
    room.id,
    room.building,
    startedAt,
    ["minor", "major", "critical"].includes(b.severity) ? b.severity : "major",
    String(b.cause || "").trim() || null
  );
  notifyStaff("outage.reported", `Ausfall gemeldet: ${room.name}`, String(b.cause || "Keine Ursache angegeben"), `/rooms/${room.id}`, "crit", `outage:${id}`);
  audit(ctx.user.id, "outage.created", "outage", id, { room: room.name }, ctx.ip);
  changed("network");
  return ctx.json({ ok: true, id }, 201);
}, { permission: "monitoring.manage" });

PATCH("/api/facilities/outages/:id", async (ctx) => {
  requirePerm(ctx.user, "monitoring.manage");
  const outage = q<any>("SELECT * FROM outages WHERE id = ?").get(ctx.params.id);
  if (!outage) throw bad("Ausfall nicht gefunden.", 404);
  const b = await ctx.body();
  if (b.severity !== undefined && !["minor", "major", "critical"].includes(b.severity))
    throw bad("Unbekannter Schweregrad.", 400, "INVALID_SEVERITY");
  let nextEndedAt = outage.ended_at;
  if (b.ended_at === null) nextEndedAt = null;
  else if (b.ended_at !== undefined) {
    nextEndedAt = readTimestamp(b.ended_at, "Endzeitpunkt");
    if (nextEndedAt < outage.started_at)
      throw bad("Das Ende darf nicht vor dem Start liegen.", 400, "INVALID_TIME");
  }
  q("UPDATE outages SET ended_at = ?, cause = coalesce(?, cause), severity = coalesce(?, severity) WHERE id = ?").run(
    nextEndedAt,
    b.cause || null,
    b.severity || null,
    outage.id
  );
  const closing = nextEndedAt !== null && outage.ended_at === null;
  audit(ctx.user.id, closing ? "outage.closed" : "outage.updated", "outage", outage.id, {}, ctx.ip);
  changed("network");
  return ctx.json({ ok: true });
}, { permission: "monitoring.manage" });

POST("/api/facilities/samples", async (ctx) => {
  requirePerm(ctx.user, "monitoring.manage");
  if (!rateLimit(`facility-sample:${ctx.user.id}`, 30, 60_000))
    throw bad("Zu viele Messungen. Bitte eine Minute warten.", 429, "RATE_LIMITED");
  const b = await ctx.body();
  if (!b.room_id) throw bad("Bitte einen Raum angeben.", 400);
  if (!q<any>("SELECT id FROM rooms WHERE id = ? AND archived = 0").get(b.room_id))
    throw bad("Raum nicht gefunden.", 404);
  const { id, quality } = recordNetworkSample(
    {
      room_id: b.room_id,
      ...readNetworkMeasurements(b),
      source: "web",
      kind: "continuous",
      note: b.note ? String(b.note).slice(0, 500) : null,
    },
    ctx.user.id
  );
  changed("network");
  return ctx.json({ ok: true, id, quality });
}, { permission: "monitoring.manage" });

GET("/api/facilities/heatmap", async (ctx) => {
  requirePerm(ctx.user, "members.view");
  const hours = intParam(ctx.query.get("hours"), 24, 1, 24 * 14);
  const metric = normalizeMetric(ctx.query.get("metric"));
  const thresholds = metricThresholds();
  const rooms = q<any>("SELECT id, name, building, floor, plan_x, plan_y, status FROM rooms WHERE archived = 0").all();
  const rows = q<any>(
    `SELECT room_id, avg(latency_ms) AS latency, avg(jitter_ms) AS jitter, avg(down_mbps) AS down,
            avg(loss_pct) AS loss, max(ts) AS last_ts, count(*) AS samples
     FROM network_samples WHERE ts > ? AND room_id IS NOT NULL GROUP BY room_id`
  ).all(now() - hours * 3600000);
  // Freshness must not depend on the selected window: a room measured three
  // days ago is stale even when the map currently shows the last hour.
  const lastRows = q<any>(
    "SELECT room_id, max(ts) AS last_ts FROM network_samples WHERE room_id IS NOT NULL GROUP BY room_id"
  ).all();
  const lastById = new Map(lastRows.map((row: any) => [row.room_id, row.last_ts]));
  const cells = rooms.map((room) => {
    const row = rows.find((r: any) => r.room_id === room.id);
    const quality = row
      ? scoreSample({ latency_ms: row.latency, jitter_ms: row.jitter, down_mbps: row.down, loss_pct: row.loss })
      : { score: 0, level: "unknown", reasons: ["Keine Daten"] };
    const value = metric === "latency" ? row?.latency ?? null : metric === "down" ? row?.down ?? null : metric === "loss" ? row?.loss ?? null : quality.score;
    const lastTs = lastById.get(room.id) ?? null;
    return {
      room_id: room.id,
      name: room.name,
      building: room.building,
      plan_x: room.plan_x,
      plan_y: room.plan_y,
      value,
      level: row ? metricLevel(metric, value, thresholds) : "unknown",
      unit: PLAN_METRICS[metric].unit,
      quality,
      last_ts: lastTs,
      raw: row ? { ...row, last_ts: lastTs } : null,
    };
  });
  return ctx.json({ cells, metric, hours, thresholds, updated_at: now() });
}, { permission: "members.view" });

GET("/api/facilities/export/network", async (ctx) => {
  requirePerm(ctx.user, "export.data");
  requirePerm(ctx.user, "monitoring.view");
  const hours = intParam(ctx.query.get("hours"), 24 * 7, 1, 24 * 90);
  const rows = q<any>(
    `SELECT r.name AS room, r.building, n.ts, n.source, n.latency_ms, n.jitter_ms, n.down_mbps, n.loss_pct, n.signal_dbm
     FROM network_samples n LEFT JOIN rooms r ON r.id = n.room_id WHERE n.ts > ? ORDER BY n.ts`
  ).all(now() - hours * 3600000);
  return csvResponse(
    rows.map((r) => ({ ...r, ts: new Date(r.ts).toISOString() })),
    `network-samples-${new Date().toISOString().slice(0, 10)}.csv`
  );
}, { permission: "export.data" });
