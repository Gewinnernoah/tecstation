import { can as canDo, dbStats, getSetting, now, q, requireAdmin, requirePerm } from "../db";
import { bad, GET, POST, DEL } from "../http";
import { changed, hub } from "../realtime";
import { config } from "../config";
import { refreshOverdueLoans, scheduleState } from "../domain";
import { roomNetworkState, scoreSample } from "../net";
import { hiddenTicketNotificationsSql } from "../ticket-scope";
import { maintenanceDueSummary } from "./maintenance";

const startedAt = Date.now();

function tz() {
  return getSetting("schedule").timezone || "Europe/Berlin";
}

export function localDate(ts: number, timezone = tz()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
}

function fmtTime(ts: number) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz(), hour: "2-digit", minute: "2-digit" }).format(new Date(ts));
}

/* ---------------------------------------------------------------- dashboard */

GET("/api/dashboard", async (ctx) => {
  refreshOverdueLoans();
  const isStaff = canDo(ctx.user, "lending.view_all");
  const canProcessLoans = canDo(ctx.user, "lending.process");
  const canViewMonitoring = canDo(ctx.user, "monitoring.view");
  const canViewInventory = canDo(ctx.user, "inventory.view");
  const canManageInventory = canDo(ctx.user, "inventory.manage");
  const canViewPrints = canDo(ctx.user, "prints.request") || canDo(ctx.user, "prints.manage");
  const canDiagnose = ctx.user?.role === "admin";
  const ts = now();
  const todayStart = new Date(ts);
  todayStart.setHours(0, 0, 0, 0);
  const activeLoans = q<any>(
    `SELECT l.id, l.code, l.status, l.starts_at, l.due_at, l.room_id, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name,
            u.display_name AS teacher_name,
            (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names,
            (SELECT count(*) FROM loan_items li WHERE li.loan_id = l.id) AS item_count
     FROM loans l LEFT JOIN users u ON u.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id
     WHERE l.status IN ('issued','overdue') ${isStaff ? "" : "AND l.teacher_id = ?"}
     ORDER BY l.due_at ASC LIMIT 12`
  ).all(...(isStaff ? [] : [ctx.user.id]));
  const activeLoanCount = q<any>(
    `SELECT count(*) AS c FROM loans l WHERE l.status IN ('issued','overdue') ${isStaff ? "" : "AND l.teacher_id = ?"}`
  ).get(...(isStaff ? [] : [ctx.user.id]))?.c || 0;
  const dueToday = q<any>(
    `SELECT count(*) AS c FROM loans WHERE status IN ('issued','overdue') AND due_at < ? ${isStaff ? "" : "AND teacher_id = ?"}`
  ).get(...(isStaff ? [ts + 86400000] : [ts + 86400000, ctx.user.id]))?.c || 0;
  const myPending = q<any>("SELECT count(*) AS c FROM loans WHERE teacher_id = ? AND status IN ('requested','approved')").get(ctx.user.id)?.c || 0;
  const pendingRequests = canProcessLoans
    ? q<any>("SELECT count(*) AS c FROM loans WHERE status = 'requested'").get()?.c || 0
    : myPending;

  const prints = canViewPrints
    ? q<any>(
        `SELECT p.id, p.code, p.title, p.status, p.progress, p.current_layer, p.total_layers, p.eta_at, p.created_at,
                u.display_name AS teacher_name, f.color, f.color_hex, f.material, pr.name AS printer_name
         FROM print_jobs p LEFT JOIN users u ON u.id = p.teacher_id
         LEFT JOIN filaments f ON f.id = p.material_id LEFT JOIN printers pr ON pr.id = p.printer_id
         WHERE p.status IN ('printing','paused','queued','approved')
           ${canDo(ctx.user, "prints.manage") ? "" : "AND p.teacher_id = ?"}
         ORDER BY CASE p.status WHEN 'printing' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, p.created_at LIMIT 8`
      ).all(...(canDo(ctx.user, "prints.manage") ? [] : [ctx.user.id]))
    : [];
  const printsActiveCount = canViewPrints
    ? q<any>(
        `SELECT count(*) AS c FROM print_jobs p WHERE p.status IN ('printing','paused','queued','approved')
           ${canDo(ctx.user, "prints.manage") ? "" : "AND p.teacher_id = ?"}`
      ).get(...(canDo(ctx.user, "prints.manage") ? [] : [ctx.user.id]))?.c || 0
    : 0;

  const canViewTickets = canDo(ctx.user, "tickets.view");
  const viewAllTickets = canViewTickets && canDo(ctx.user, "tickets.view_all");
  const ticketScope = viewAllTickets ? "1=1" : "(t.created_by = ? OR t.assigned_to = ?)";
  const ticketScopeArgs = viewAllTickets ? [] : [ctx.user.id, ctx.user.id];
  const openTickets = canViewTickets
    ? q<any>(
        `SELECT t.id, t.code, t.title, t.priority, t.status, t.created_at, t.assigned_to,
                c.name AS category_name, c.icon AS category_icon, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, u.display_name AS requester_name,
                (SELECT count(*) FROM comments cm WHERE cm.entity_type='ticket' AND cm.entity_id=t.id) AS comment_count
         FROM tickets t LEFT JOIN ticket_categories c ON c.key = t.category
         LEFT JOIN rooms r ON r.id = t.room_id LEFT JOIN users u ON u.id = t.created_by
         WHERE t.status IN ('open','in_progress','waiting') AND ${ticketScope}
         ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.created_at DESC
         LIMIT 8`
      ).all(...ticketScopeArgs)
    : [];
  const ticketCounts = canViewTickets
    ? q<any>(`SELECT status, count(*) AS c FROM tickets t WHERE ${ticketScope} GROUP BY status`).all(...ticketScopeArgs)
    : [];
  const urgentTickets = canViewTickets
    ? q<any>(
        `SELECT count(*) AS c FROM tickets t WHERE t.status IN ('open','in_progress','waiting') AND t.priority = 'urgent' AND ${ticketScope}`
      ).get(...ticketScopeArgs)?.c || 0
    : 0;
  const unassigned = canViewTickets && canDo(ctx.user, "tickets.manage")
    ? q<any>("SELECT count(*) AS c FROM tickets WHERE status IN ('open','in_progress') AND assigned_to IS NULL").get()?.c || 0
    : 0;

  const network = canViewMonitoring ? roomNetworkState() : [];
  const measured = network.filter((n) => n.sample);
  const poorRoomCount = network.filter((n) => n.level === "crit" || n.level === "warn").length;
  const poorRooms = network.filter((n) => n.level === "crit" || n.level === "warn").sort((a, b) => a.score - b.score).slice(0, 5);
  const activeOutages = canViewMonitoring
    ? q<any>(
        `SELECT o.*, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name FROM outages o LEFT JOIN rooms r ON r.id = o.room_id WHERE o.ended_at IS NULL ORDER BY o.started_at DESC`
      ).all()
    : [];
  const lastProbe = canViewMonitoring ? q<any>("SELECT * FROM network_samples WHERE source = 'probe' ORDER BY ts DESC LIMIT 1").get() : null;

  const inventory = canViewInventory ? q<any>("SELECT status, count(*) AS c FROM items WHERE archived = 0 GROUP BY status").all() : [];
  const charging = canViewInventory
    ? q<any>(
        "SELECT count(*) AS c FROM items WHERE archived = 0 AND requires_charge = 1 AND (last_charged_at IS NULL OR last_charged_at < ?)"
      ).get(ts - 20 * 3600000)?.c || 0
    : 0;
  const lowConsumables = canViewInventory
    ? q<any>("SELECT * FROM consumables WHERE active = 1 AND qty <= min_qty ORDER BY (qty - min_qty) ASC LIMIT 6").all()
    : [];
  const lowFilaments = canViewInventory
    ? q<any>("SELECT * FROM filaments WHERE active = 1 AND remaining_g <= low_g LIMIT 6").all()
    : [];
  const lowConsumableCount = canViewInventory
    ? q<any>("SELECT count(*) AS c FROM consumables WHERE active = 1 AND qty <= min_qty").get()?.c || 0
    : 0;
  const lowFilamentCount = canViewInventory
    ? q<any>("SELECT count(*) AS c FROM filaments WHERE active = 1 AND remaining_g <= low_g").get()?.c || 0
    : 0;
  const repairsOpen = canManageInventory
    ? q<any>("SELECT count(*) AS c FROM repairs WHERE status IN ('open','in_repair')").get()?.c || 0
    : 0;
  const notifications = q<any>(
    `SELECT * FROM (
       SELECT n.id, n.user_id, n.role, n.kind, n.title, n.body, n.level, n.link, n.created_at, n.dedupe_key,
         CASE WHEN EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = ?) THEN 1 ELSE 0 END AS read
       FROM notifications n WHERE (n.user_id = ? OR (n.user_id IS NULL AND n.role IN (?, 'all')))${hiddenTicketNotificationsSql(canDo(ctx.user, "tickets.view"))}
         AND NOT EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = ?)
       ORDER BY n.created_at DESC LIMIT 8
     ) ORDER BY created_at DESC`
  ).all(ctx.user.id, ctx.user.id, ctx.user.role, ctx.user.id);
  const unreadNotifications = q<any>(
    `SELECT count(*) AS c FROM notifications n WHERE (n.user_id = ? OR (n.user_id IS NULL AND n.role IN (?, 'all')))${hiddenTicketNotificationsSql(canDo(ctx.user, "tickets.view"))}
     AND NOT EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = ?)`
  ).get(ctx.user.id, ctx.user.role, ctx.user.id)?.c || 0;
  const overdueRows = q<any>(
    `SELECT l.id, l.code, l.teacher_id, l.due_at, l.overdue_escalation, u.display_name AS teacher_name,
            CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name,
            (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
     FROM loans l LEFT JOIN users u ON u.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id
     WHERE l.status = 'overdue' ${isStaff ? "" : "AND l.teacher_id = ?"}
     ORDER BY l.due_at ASC`,
  ).all(...(isStaff ? [] : [ctx.user.id]));
  const overdueGroupsMap = new Map<string, any>();
  for (const loan of overdueRows) {
    const key = loan.teacher_id || "unknown";
    if (!overdueGroupsMap.has(key)) {
      overdueGroupsMap.set(key, {
        teacher_id: loan.teacher_id,
        teacher_name: loan.teacher_name || "Unbekannte Lehrkraft",
        count: 0,
        oldest_due_at: loan.due_at,
        loans: [],
      });
    }
    const group = overdueGroupsMap.get(key);
    group.count += 1;
    group.oldest_due_at = Math.min(group.oldest_due_at, loan.due_at);
    group.loans.push({ id: loan.id, code: loan.code, due_at: loan.due_at, item_names: loan.item_names, room_name: loan.room_name, overdue_escalation: loan.overdue_escalation });
  }
  const overdueWorklist = { total: overdueRows.length, groups: [...overdueGroupsMap.values()].sort((a, b) => a.oldest_due_at - b.oldest_due_at) };
  const maintenance = canManageInventory ? maintenanceDueSummary(null, ts) : null;

  const stats = {
    active_loans: activeLoanCount,
    due_today: dueToday,
    pending_requests: pendingRequests,
    my_pending: myPending,
    urgent_tickets: urgentTickets,
    open_tickets: ticketCounts.filter((c: any) => ["open", "in_progress", "waiting"].includes(c.status)).reduce((s: number, c: any) => s + c.c, 0),
    unassigned_tickets: unassigned,
    prints_active: printsActiveCount,
    poor_rooms: poorRoomCount,
    avg_network_score: measured.length ? Math.round(measured.reduce((s, n) => s + n.score, 0) / measured.length) : null,
    charging_due: charging,
    repairs_open: repairsOpen,
    overdue_loans: overdueRows.length,
    low_stock: lowConsumableCount + lowFilamentCount,
    maintenance_due: maintenance?.due_count || 0,
    unread_notifications: unreadNotifications,
  };

  return ctx.json({
    now: ts,
    schedule: scheduleState(),
    loans: { list: activeLoans, due_today: dueToday, pending: pendingRequests, my_pending: myPending },
    prints,
    tickets: { list: openTickets, counts: ticketCounts, unassigned },
    network: {
      rooms: network,
      poor: poorRooms,
      outages: activeOutages,
      last_probe: lastProbe,
      score: stats.avg_network_score,
    },
    inventory,
    low_stock: { consumables: lowConsumables, filaments: lowFilaments },
    charging_due: charging,
    notifications,
    maintenance,
    stats,
    overdue_worklist: overdueWorklist,
    system: {
      uptime_seconds: Math.round((Date.now() - startedAt) / 1000),
      ws_clients: hub.count(),
      version: config.version,
      ...(canDiagnose
        ? {
            db_bytes: dbStats().sizeBytes,
            host: config.host,
            port: config.port,
            backup_count: (() => {
              try {
                return (require("node:fs") as typeof import("node:fs")).readdirSync(config.backupDir).filter((f: string) => f.endsWith(".sqlite")).length;
              } catch {
                return 0;
              }
            })(),
          }
        : {}),
    },
    scope: canDo(ctx.user, "lending.view_all") ? "all" : "own",
    permissions: ctx.user.role,
  });
});

/* ----------------------------------------------------------------- analytics */

function dayKeyToTsList(from: number, to: number) {
  const days: string[] = [];
  let cursor = new Date(from);
  cursor.setHours(12, 0, 0, 0);
  while (cursor.getTime() <= to) {
    days.push(localDate(cursor.getTime()));
    cursor = new Date(cursor.getTime() + 86400000);
  }
  return days;
}

GET("/api/analytics", async (ctx) => {
  requireAdmin(ctx.user);
  const ts = now();
  const rawTo = Number(ctx.query.get("to"));
  const to = Number.isFinite(rawTo) && rawTo > 0 ? rawTo : ts;
  const days = Math.max(7, Math.min(365, Number(ctx.query.get("days")) || 30));
  const rawFrom = Number(ctx.query.get("from"));
  const from = Number.isFinite(rawFrom) && rawFrom > 0 ? rawFrom : to - days * 86400000;

  const loanRows = q<any>(
    `SELECT l.id, l.created_at, l.starts_at, l.due_at, l.returned_at, l.status, l.teacher_id, l.room_id,
            t.display_name AS teacher_name, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name
     FROM loans l LEFT JOIN users t ON t.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id
     WHERE l.created_at BETWEEN ? AND ? AND l.status != 'cancelled'`
  ).all(from, to);
  const loanItems = q<any>(
    `SELECT li.item_id, li.loan_id, i.name, i.inv_no, i.category FROM loan_items li
     JOIN loans l ON l.id = li.loan_id JOIN items i ON i.id = li.item_id
     WHERE l.created_at BETWEEN ? AND ? AND l.status != 'cancelled'`
  ).all(from, to);

  const days_ = dayKeyToTsList(from, to);
  const loansByDay = days_.map((date) => ({
    date,
    count: loanRows.filter((r) => localDate(r.created_at) === date).length,
    returned: loanRows.filter((r) => r.returned_at && localDate(r.returned_at) === date).length,
  }));

  const itemCounts = new Map<string, { name: string; inv_no: string; category: string; count: number }>();
  for (const li of loanItems) {
    const entry = itemCounts.get(li.item_id) || { name: li.name, inv_no: li.inv_no, category: li.category, count: 0 };
    entry.count += 1;
    itemCounts.set(li.item_id, entry);
  }
  const topItems = [...itemCounts.values()].sort((a, b) => b.count - a.count).slice(0, 12);

  const byCategory = new Map<string, number>();
  for (const li of loanItems) byCategory.set(li.category, (byCategory.get(li.category) || 0) + 1);
  const categories = [...byCategory.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);

  const byRoom = new Map<string, number>();
  for (const l of loanRows) {
    if (!l.room_name) continue;
    byRoom.set(l.room_name, (byRoom.get(l.room_name) || 0) + 1);
  }
  const rooms = [...byRoom.entries()].map(([room, count]) => ({ room, count })).sort((a, b) => b.count - a.count).slice(0, 12);

  const byTeacher = new Map<string, number>();
  for (const l of loanRows) if (l.teacher_name) byTeacher.set(l.teacher_name, (byTeacher.get(l.teacher_name) || 0) + 1);
  const teachers = [...byTeacher.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 10);

  const durations = loanRows.filter((l) => l.status === "returned" && l.returned_at > l.starts_at).map((l) => (l.returned_at - l.starts_at) / 60000);
  const late = loanRows.filter((l) => l.returned_at && l.returned_at > l.due_at + 600000).length;
  const returned = loanRows.filter((l) => l.status === "returned").length;
  const overdueRate = returned ? Math.round((late / returned) * 1000) / 10 : 0;

  const ticketRows = q<any>(
    `SELECT t.id, t.category, t.priority, t.status, t.created_at, t.resolved_at, t.room_id, t.first_response_at,
            c.name AS category_name, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, t.due_at
     FROM tickets t LEFT JOIN ticket_categories c ON c.key = t.category LEFT JOIN rooms r ON r.id = t.room_id
     WHERE t.created_at BETWEEN ? AND ?`
  ).all(from, to);
  const ticketsByDay = days_.map((date) => ({
    date,
    count: ticketRows.filter((t) => localDate(t.created_at) === date).length,
    resolved: ticketRows.filter((t) => t.resolved_at && localDate(t.resolved_at) === date).length,
  }));
  const ticketCats = new Map<string, number>();
  for (const t of ticketRows) ticketCats.set(t.category_name || t.category, (ticketCats.get(t.category_name || t.category) || 0) + 1);
  const ticketCategories = [...ticketCats.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);
  const ticketRooms = new Map<string, number>();
  for (const t of ticketRows) if (t.room_name) ticketRooms.set(t.room_name, (ticketRooms.get(t.room_name) || 0) + 1);
  const ticketRoomsArr = [...ticketRooms.entries()].map(([room, count]) => ({ room, count })).sort((a, b) => b.count - a.count).slice(0, 12);
  const resolvedTickets = ticketRows.filter((t) => t.resolved_at);
  const avgResolution = resolvedTickets.length
    ? Math.round(resolvedTickets.reduce((s, t) => s + (t.resolved_at - t.created_at), 0) / resolvedTickets.length / 3600000 * 10) / 10
    : null;
  const slaBreaches = resolvedTickets.filter((t) => t.due_at && t.resolved_at > t.due_at).length;
  const responseTimes = ticketRows.filter((t) => t.first_response_at).map((t) => (t.first_response_at - t.created_at) / 60000);
  const avgResponse = responseTimes.length ? Math.round(responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length) : null;

  const printRows = q<any>(
    `SELECT p.id, p.status, p.created_at, p.completed_at, p.started_at, p.grams, f.material, f.color
     FROM print_jobs p LEFT JOIN filaments f ON f.id = p.material_id WHERE p.created_at BETWEEN ? AND ?`
  ).all(from, to);
  const printsByDay = days_.map((date) => ({
    date,
    count: printRows.filter((p) => localDate(p.created_at) === date).length,
    grams: printRows.filter((p) => localDate(p.created_at) === date).reduce((s, p) => s + (p.grams || 0), 0),
  }));
  const printMaterials = new Map<string, number>();
  for (const p of printRows) {
    const key = p.material || "unspecified";
    printMaterials.set(key, (printMaterials.get(key) || 0) + 1);
  }
  const completedPrints = printRows.filter((p) => p.status === "completed").length;
  const failedPrints = printRows.filter((p) => p.status === "failed").length;

  const samples = q<any>(
    `SELECT n.*, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, r.building FROM network_samples n LEFT JOIN rooms r ON r.id = n.room_id
     WHERE n.ts BETWEEN ? AND ? AND n.room_id IS NOT NULL`
  ).all(from, to);
  const netByRoom = new Map<string, any>();
  for (const s of samples) {
    const key = s.room_name || "Unbekannter Raum";
    const entry = netByRoom.get(key) || { room: key, building: s.building, latency: [], down: [], loss: [], score: [], count: 0 };
    if (s.latency_ms != null) entry.latency.push(s.latency_ms);
    if (s.down_mbps != null) entry.down.push(s.down_mbps);
    if (s.loss_pct != null) entry.loss.push(s.loss_pct);
    entry.score.push(scoreSample(s).score);
    entry.count += 1;
    netByRoom.set(key, entry);
  }
  const avg = (arr: number[]) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null);
  const network = [...netByRoom.values()]
    .map((e) => ({ room: e.room, building: e.building, latency: avg(e.latency), down: avg(e.down), loss: avg(e.loss), score: avg(e.score), samples: e.count }))
    .sort((a, b) => (a.score || 0) - (b.score || 0));
  const outages = q<any>("SELECT * FROM outages WHERE started_at BETWEEN ? AND ?").all(from, to);

  const moves = q<any>(
    `SELECT m.ts, m.delta, c.name, c.category, c.unit FROM consumable_moves m JOIN consumables c ON c.id = m.consumable_id
     WHERE m.ts BETWEEN ? AND ?`
  ).all(from, to);
  const consumption = new Map<string, any>();
  for (const m of moves) {
    const entry = consumption.get(m.name) || { name: m.name, category: m.category, unit: m.unit, used: 0, restocked: 0 };
    if (m.delta < 0) entry.used += -m.delta;
    else entry.restocked += m.delta;
    consumption.set(m.name, entry);
  }

  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  for (const l of loanRows) weekdayCounts[new Date(l.created_at).getDay()] += 1;
  const hourCounts = new Array(24).fill(0);
  for (const l of loanRows) hourCounts[Number(fmtTime(l.created_at).slice(0, 2))] += 1;

  const inventoryValue = q<any>("SELECT category, count(*) AS count, sum(value_cents) AS value FROM items WHERE archived = 0 GROUP BY category ORDER BY value DESC").all();
  const totalItems = inventoryValue.reduce((s: number, c: any) => s + c.count, 0);

  const utilisation = q<any>(
    `SELECT i.id, i.name, i.inv_no, i.category, count(li.id) AS loans,
            max(l.due_at) AS last_due
     FROM items i LEFT JOIN loan_items li ON li.item_id = i.id
     LEFT JOIN loans l ON l.id = li.loan_id AND l.created_at BETWEEN ? AND ?
     WHERE i.archived = 0 GROUP BY i.id ORDER BY loans DESC LIMIT 15`
  ).all(from, to);

  return ctx.json({
    range: { from, to, days: days_.length, timezone: tz() },
    kpis: {
      loans: loanRows.length,
      loans_returned: returned,
      avg_duration_minutes: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
      overdue_rate: overdueRate,
      tickets: ticketRows.length,
      tickets_resolved: resolvedTickets.length,
      avg_resolution_hours: avgResolution,
      avg_response_minutes: avgResponse,
      sla_breaches: slaBreaches,
      prints: printRows.length,
      prints_completed: completedPrints,
      prints_failed: failedPrints,
      print_success_rate: completedPrints + failedPrints > 0 ? Math.round((completedPrints / (completedPrints + failedPrints)) * 100) : null,
      print_grams: Math.round(printRows.reduce((s, p) => s + (p.grams || 0), 0)),
      network_samples: samples.length,
      outages: outages.length,
      items: totalItems,
    },
    loans_by_day: loansByDay,
    tickets_by_day: ticketsByDay,
    prints_by_day: printsByDay,
    top_items: topItems,
    categories,
    rooms,
    teachers,
    ticket_categories: ticketCategories,
    ticket_rooms: ticketRoomsArr,
    print_materials: [...printMaterials.entries()].map(([material, count]) => ({ material, count })),
    network,
    consumption: [...consumption.values()].sort((a, b) => b.used - a.used),
    seasonal: { weekdays: weekdayCounts, hours: hourCounts },
    inventory_value: inventoryValue,
    utilisation,
    school: getSetting("school"),
  });
}, { adminOnly: true });

/* ------------------------------------------------------------------ insights */

type Insight = {
  key: string;
  severity: "critical" | "warning" | "info" | "success";
  category: string;
  title: string;
  detail: string;
  action?: { label: string; link: string };
  metric?: string;
};

function buildInsights(viewer: any = null): Insight[] {
  const out: Insight[] = [];
  const ts = now();
  const since30 = ts - 30 * 86400000;
  const since180 = ts - 180 * 86400000;

  const overdue = q<any>("SELECT count(*) AS c FROM loans WHERE status = 'overdue'").get()?.c || 0;
  if (overdue > 0) {
    out.push({
      key: "overdue-loans",
      severity: overdue >= 5 ? "critical" : "warning",
      category: "Ausleihe",
      title: `${overdue} ${overdue === 1 ? "Ausleihe" : "Ausleihen"} überfällig`,
      detail: `Geräte sind nach ihrer Rückgabezeit noch nicht zurück. Senden Sie eine Erinnerung aus der Ausleihwarteschlange – wiederholte Überfälligkeiten werden pro Lehrkraft in der Auswertung markiert.`,
      action: { label: "Ausleihwarteschlange öffnen", link: "/lending" },
      metric: String(overdue),
    });
  }

  const unassigned = canDo(viewer, "tickets.view_all")
    ? q<any>("SELECT count(*) AS c FROM tickets WHERE status IN ('open','in_progress') AND assigned_to IS NULL").get()?.c || 0
    : 0;
  if (unassigned >= 3) {
    out.push({
      key: "unassigned-tickets",
      severity: unassigned >= 8 ? "warning" : "info",
      category: "Support",
      title: `${unassigned} Tickets ohne Bearbeitung`,
      detail: `Weisen Sie Tickets zu Spitzenzeiten direkt nach der Erstellung zu. Das Team-Board gruppiert offene Tickets nach Priorität und SLA, damit nichts unbemerkt wartet.`,
      action: { label: "Tickets triagieren", link: "/tickets" },
      metric: String(unassigned),
    });
  }

  const lowConsumables = q<any>("SELECT * FROM consumables WHERE active = 1 AND qty <= min_qty").all();
  if (lowConsumables.length) {
    out.push({
      key: "low-consumables",
      severity: lowConsumables.length >= 4 ? "warning" : "info",
      category: "Inventar",
      title: `${lowConsumables.length} ${lowConsumables.length === 1 ? "Verbrauchsmaterial" : "Verbrauchsmaterialien"} unter Mindestbestand`,
      detail: lowConsumables
        .map((c) => `${c.name}: ${c.qty} ${c.unit} (min. ${c.min_qty}, Bestellmenge ${Math.max(c.reorder_qty, c.min_qty * 2)} empfohlen)`)
        .join(" · "),
      action: { label: "Bestand prüfen", link: "/inventory?tab=consumables" },
      metric: String(lowConsumables.length),
    });
  }

  const lowFilaments = q<any>("SELECT * FROM filaments WHERE active = 1 AND remaining_g <= low_g").all();
  if (lowFilaments.length) {
    out.push({
      key: "low-filament",
      severity: "info",
      category: "3D-Druck",
      title: `Filament wird knapp: ${lowFilaments.map((f) => `${f.material} ${f.color}`).join(", ")}`,
      detail: `Bestellen Sie Nachschub vor der nächsten Projektwoche. Geschätzter Rest: ${lowFilaments.map((f) => `${Math.round(f.remaining_g)} g`).join(", ")}.`,
      action: { label: "Filamentbestand", link: "/prints?tab=filament" },
    });
  }

  const unused = q<any>(
    `SELECT i.id, i.name, i.inv_no, i.category, i.value_cents FROM items i
     WHERE i.archived = 0 AND i.created_at < ? AND i.status = 'available'
       AND NOT EXISTS (SELECT 1 FROM loan_items li JOIN loans l ON l.id = li.loan_id WHERE li.item_id = i.id AND l.created_at > ?)
     ORDER BY i.value_cents DESC LIMIT 6`
  ).all(since180, since180);
  if (unused.length >= 3) {
    out.push({
      key: "unused-items",
      severity: "info",
      category: "Inventar",
      title: `${unused.length} Geräte seit 6 Monaten ungenutzt`,
      detail: `Prüfen Sie Aussonderung oder Neuverteilung: ${unused.map((u) => `${u.name} (${u.inv_no})`).join(", ")}.`,
      action: { label: "Inventar prüfen", link: "/inventory" },
    });
  }

  const recurring = q<any>(
    `SELECT i.id, i.name, i.inv_no, count(r.id) AS repairs FROM repairs r JOIN items i ON i.id = r.item_id
     WHERE r.created_at > ? GROUP BY r.item_id HAVING count(r.id) >= 2 ORDER BY repairs DESC LIMIT 5`
  ).all(since180);
  if (recurring.length) {
    out.push({
      key: "recurring-repairs",
      severity: "warning",
      category: "Reparaturen",
      title: `Wiederkehrende Defekte bei ${recurring.length} ${recurring.length === 1 ? "Gerät" : "Geräten"}`,
      detail: recurring.map((r) => `${r.name} (${r.inv_no}) – ${r.repairs} Meldungen in 6 Monaten`).join(" · ") + ". Planen Sie eher einen Ersatz als weitere Reparaturen.",
      action: { label: "Reparaturverlauf", link: "/inventory/repairs" },
    });
  }

  const adapterGap = q<any>(
    `SELECT r.id, r.name, r.requires_adapter,
            (SELECT count(*) FROM items i WHERE i.archived = 0 AND i.status = 'available'
               AND upper(coalesce(i.name,'') || ' ' || coalesce(i.category,'')) LIKE '%' || upper(r.requires_adapter) || '%') AS adapters
     FROM rooms r WHERE r.requires_adapter IS NOT NULL AND r.requires_adapter != '' AND r.archived = 0`
  ).all();
  const thin = adapterGap.filter((a: any) => a.adapters <= 1);
  if (thin.length) {
    out.push({
      key: "adapter-gap",
      severity: "warning",
      category: "Ausleihe",
      title: `Adapterabdeckung ist knapp in ${thin.length} ${thin.length === 1 ? "Raum" : "Räumen"}`,
      detail: thin.map((t: any) => `${t.name} benötigt ${t.requires_adapter} (${t.adapters} verfügbar)`).join(" · ") + ". Ergänzen Sie Adapter, damit Präsentationssets vollständig bleiben.",
      action: { label: "Geräte hinzufügen", link: "/inventory?new=1" },
    });
  }

  const poorNetwork = roomNetworkState().filter((n) => n.level === "crit");
  if (poorNetwork.length) {
    out.push({
      key: "poor-network",
      severity: "critical",
      category: "Netzwerk",
      title: `Schlechte Netzwerkqualität in ${poorNetwork.length} ${poorNetwork.length === 1 ? "Raum" : "Räumen"}`,
      detail: poorNetwork.map((p) => `${p.name} (${p.score}/100${p.reasons[0] ? `, ${p.reasons[0]}` : ""})`).join(" · ") + ". Prüfen Sie Access Point und Verkabelung dieser Räume.",
      action: { label: "Netzwerkmonitor öffnen", link: "/monitoring" },
    });
  }

  const hotspots = canDo(viewer, "tickets.view_all")
    ? q<any>(
        `SELECT r.id, r.name, count(t.id) AS tickets FROM tickets t JOIN rooms r ON r.id = t.room_id
         WHERE t.created_at > ? AND r.archived = 0 GROUP BY r.id HAVING count(t.id) >= 3 ORDER BY tickets DESC LIMIT 5`
      ).all(since30)
    : [];
  if (hotspots.length) {
    out.push({
      key: "ticket-hotspots",
      severity: "info",
      category: "Support",
      title: `Problemräume: ${hotspots.map((h: any) => h.name).join(", ")}`,
      detail: `Diese Räume erzeugten in 30 Tagen ${hotspots.reduce((s: number, h: any) => s + h.tickets, 0)} Tickets. Eine Vor-Ort-Reparatur kann mehrere wiederkehrende Probleme beheben.`,
      action: { label: "Raumübersicht ansehen", link: "/monitoring" },
    });
  }

  const demand = q<any>(
    `SELECT i.category, count(*) AS loans, sum(CASE WHEN i.status = 'available' THEN 1 ELSE 0 END) AS free
     FROM loan_items li JOIN loans l ON l.id = li.loan_id JOIN items i ON i.id = li.item_id
     WHERE l.created_at > ? GROUP BY i.category ORDER BY loans DESC LIMIT 3`
  ).all(since30);
  const hotCategory = demand.find((d: any) => d.loans >= 8);
  if (hotCategory) {
    out.push({
      key: "high-demand",
      severity: "info",
      category: "Beschaffung",
      title: `Hohe Nachfrage nach ${hotCategory.category}`,
      detail: `${hotCategory.loans} Ausleihen in 30 Tagen, aktuell nur ${hotCategory.free} verfügbar. Prüfen Sie den Kauf eines weiteren Geräts, um Wartezeiten zu verkürzen.`,
      action: { label: "Auswertungen öffnen", link: "/analytics" },
      metric: String(hotCategory.loans),
    });
  }

  const overrides = q<any>(
    `SELECT count(*) AS c, sum(CASE WHEN overrides LIKE '%break%' THEN 1 ELSE 0 END) AS breaks FROM loans WHERE created_at > ?`
  ).get(since30);
  if ((overrides?.breaks || 0) >= 5) {
    out.push({
      key: "break-overrides",
      severity: "info",
      category: "Arbeitsablauf",
      title: `${overrides.breaks} Übergaben außerhalb der Pausen`,
      detail: `Häufige Ausnahmen deuten darauf hin, dass das Abholfenster nicht zum Unterrichtsalltag passt. Erwägen Sie ein längeres Pausenfenster oder einen zweiten Übergabetermin. Den Stundenplan ändern Sie auf dem Server per CLI: bun run schedule -- --help.`,
    });
  }

  const charging = q<any>(
    "SELECT count(*) AS c FROM items WHERE archived = 0 AND requires_charge = 1 AND (last_charged_at IS NULL OR last_charged_at < ?)"
  ).get(ts - 20 * 3600000)?.c || 0;
  if (charging >= 6) {
    out.push({
      key: "charging-backlog",
      severity: "warning",
      category: "Wartung",
      title: `${charging} Akkugeräte müssen geladen werden`,
      detail: `Eine volle Ladestation verhindert leere Akkus zu Stundenbeginn. Markieren Sie Geräte direkt unter Inventar → Laden fällig als geladen.`,
      action: { label: "Ladeliste öffnen", link: "/inventory?charge=1" },
    });
  }

  const queue = q<any>("SELECT count(*) AS c FROM print_jobs WHERE status IN ('queued','approved')").get()?.c || 0;
  if (queue >= 6) {
    out.push({
      key: "print-queue",
      severity: "info",
      category: "3D-Druck",
      title: `Die Druckwarteschlange hat ${queue} wartende Aufträge`,
      detail: `Die durchschnittliche Wartezeit überschreitet einen Schultag. Aufträge nach Material bündeln und ein zweiter Drucker würden die Warteschlange verkürzen.`,
      action: { label: "Druckwarteschlange öffnen", link: "/prints" },
    });
  }

  const misfiled = q<any>(
    `SELECT i.id, i.name, i.inv_no, s.building, s.cabinet, count(li.id) AS loans
     FROM items i JOIN storages s ON s.id = i.storage_id
     LEFT JOIN loan_items li ON li.item_id = i.id
     LEFT JOIN loans l ON l.id = li.loan_id AND l.created_at > ?
     WHERE i.archived = 0 GROUP BY i.id HAVING count(li.id) >= 5 ORDER BY count(li.id) DESC LIMIT 5`
  ).all(since30);
  if (misfiled.length) {
    out.push({
      key: "storage-optimisation",
      severity: "info",
      category: "Lagerung",
      title: "Lagerung kann optimiert werden",
      detail: `Diese stark nachgefragten Geräte lagern abseits des Ausleihschalters: ${misfiled
        .map((m: any) => `${m.name} (${[m.building, m.cabinet].filter(Boolean).join(" ")})`)
        .join(", ")}. Ein Umzug in den Schalter-Schrank spart Abholzeit.`,
      action: { label: "Lagerortkarte", link: "/inventory?tab=map" },
    });
  }

  if (!out.length) {
    out.push({
      key: "all-good",
      severity: "success",
      category: "System",
      title: "Derzeit kein Handlungsbedarf",
      detail: "Inventar, Ausleihe, Netzwerk und Support sehen gesund aus. Neue Empfehlungen erscheinen automatisch, sobald Daten vorliegen.",
    });
  }
  return out.sort((a, b) => {
    const rank: Record<string, number> = { critical: 0, warning: 1, info: 2, success: 3 };
    return rank[a.severity] - rank[b.severity];
  });
}

function insightActionAllowed(user: any, link: string): boolean {
  if (link.startsWith("/inventory/repairs") || link.includes("new=1") || link.includes("charge=1")) return canDo(user, "inventory.manage");
  if (link.startsWith("/inventory")) return canDo(user, "inventory.view");
  if (link.startsWith("/prints")) return canDo(user, "prints.request");
  if (link.startsWith("/rooms")) return canDo(user, "members.view");
  if (link.startsWith("/monitoring")) return canDo(user, "monitoring.view");
  if (link.startsWith("/analytics")) return user?.role === "admin";
  if (link.startsWith("/admin/settings")) return canDo(user, "settings.manage");
  if (link.startsWith("/lending")) return canDo(user, "lending.process");
  if (link.startsWith("/events")) return canDo(user, "events.view");
  return true;
}

GET("/api/insights", async (ctx) => {
  requirePerm(ctx.user, "insights.view");
  const insights = buildInsights(ctx.user).map((insight) =>
    insight.action && !insightActionAllowed(ctx.user, insight.action.link) ? { ...insight, action: undefined } : insight
  );
  return ctx.json({
    insights,
    counts: {
      critical: insights.filter((i) => i.severity === "critical").length,
      warning: insights.filter((i) => i.severity === "warning").length,
      info: insights.filter((i) => i.severity === "info").length,
    },
    generated_at: now(),
  });
}, { permission: "insights.view" });

/* -------------------------------------------------------------- notifications */

function notificationVisible(row: any, user: any): boolean {
  if (!row || !user) return false;
  if (row.user_id) return row.user_id === user.id;
  return row.role === "all" || row.role === user.role;
}

GET("/api/notifications", async (ctx) => {
  const onlyUnread = ctx.query.get("unread") === "1";
  const params: any[] = [ctx.user.id, ctx.user.id, ctx.user.role];
  let unreadClause = "";
  if (onlyUnread) {
    unreadClause = "AND NOT EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = ?)";
    params.push(ctx.user.id);
  }
  const rows = q<any>(
    `SELECT n.id, n.user_id, n.role, n.kind, n.title, n.body, n.level, n.link, n.created_at, n.dedupe_key,
       CASE WHEN EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = ?) THEN 1 ELSE 0 END AS read
     FROM notifications n WHERE (n.user_id = ? OR (n.user_id IS NULL AND n.role IN (?, 'all')))${hiddenTicketNotificationsSql(canDo(ctx.user, "tickets.view"))} ${unreadClause}
     ORDER BY n.created_at DESC LIMIT 100`
  ).all(...params);
  return ctx.json({ notifications: rows, unread: rows.filter((n) => !n.read).length });
});

POST("/api/notifications/read", async (ctx) => {
  const b = await ctx.body();
  if (b.all) {
    q(
      `INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at)
       SELECT id, ?, ? FROM notifications WHERE user_id = ? OR (user_id IS NULL AND role IN (?, 'all'))`
    ).run(ctx.user.id, now(), ctx.user.id, ctx.user.role);
    q("UPDATE notifications SET read = 1 WHERE user_id = ?").run(ctx.user.id);
  } else if (Array.isArray(b.ids) && b.ids.length) {
    for (const id of b.ids.slice(0, 200)) {
      const row = q<any>("SELECT user_id, role FROM notifications WHERE id = ?").get(id);
      if (notificationVisible(row, ctx.user))
        q("INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)").run(id, ctx.user.id, now());
    }
  }
  return ctx.json({ ok: true });
});

DEL("/api/notifications/:id", async (ctx) => {
  const row = q<any>("SELECT user_id, role FROM notifications WHERE id = ?").get(ctx.params.id);
  if (row && !notificationVisible(row, ctx.user)) throw bad("Benachrichtigung nicht gefunden.", 404);
  if (row?.user_id === ctx.user.id) q("DELETE FROM notifications WHERE id = ?").run(ctx.params.id);
  else if (row) q("INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)").run(ctx.params.id, ctx.user.id, now());
  return ctx.json({ ok: true });
});

/* --------------------------------------------------------------- global search */

GET("/api/search", async (ctx) => {
  const term = String(ctx.query.get("q") || "").trim();
  if (term.length < 2) return ctx.json({ results: [] });
  const like = `%${term.toLowerCase()}%`;
  const isTeacher = ctx.user?.role === "teacher";
  const items = !isTeacher && canDo(ctx.user, "inventory.view")
    ? q<any>(
        "SELECT id, inv_no, name, category, status FROM items WHERE archived = 0 AND (lower(name) LIKE ? OR lower(inv_no) LIKE ? OR lower(coalesce(serial,'')) LIKE ? OR lower(coalesce(nfc_uid,'')) LIKE ?) LIMIT 6"
      ).all(like, like, like, like)
    : [];
  const canViewTickets = canDo(ctx.user, "tickets.view");
  const ticketViewAll = canViewTickets && canDo(ctx.user, "tickets.view_all");
  const tickets = canViewTickets
    ? q<any>(
        `SELECT t.id, t.code, t.title, t.status, t.priority FROM tickets t
         WHERE (lower(t.title) LIKE ? OR lower(t.code) LIKE ? OR lower(coalesce(t.description,'')) LIKE ?)
           ${ticketViewAll ? "" : "AND (t.created_by = ? OR t.assigned_to = ?)"} LIMIT 6`
      ).all(like, like, like, ...(ticketViewAll ? [] : [ctx.user.id, ctx.user.id]))
    : [];
  const loans = canDo(ctx.user, "lending.request")
    ? q<any>(
        `SELECT l.id, l.code, l.status, l.due_at, u.display_name AS teacher_name FROM loans l LEFT JOIN users u ON u.id = l.teacher_id
         WHERE (lower(l.code) LIKE ? OR lower(u.display_name) LIKE ?) ${canDo(ctx.user, "lending.view_all") ? "" : "AND l.teacher_id = ?"} LIMIT 6`
      ).all(like, like, ...(canDo(ctx.user, "lending.view_all") ? [] : [ctx.user.id]))
    : [];
  const canViewPrints = canDo(ctx.user, "prints.request") || canDo(ctx.user, "prints.manage");
  const prints = canViewPrints
    ? q<any>(
        `SELECT id, code, title, status FROM print_jobs WHERE (lower(title) LIKE ? OR lower(code) LIKE ?)
         ${canDo(ctx.user, "prints.manage") ? "" : "AND teacher_id = ?"} LIMIT 6`
      ).all(like, like, ...(canDo(ctx.user, "prints.manage") ? [] : [ctx.user.id]))
    : [];
  const kb = q<any>(
    "SELECT id, title, slug, category FROM knowledge_articles WHERE published = 1 AND (lower(title) LIKE ? OR lower(tags) LIKE ? OR lower(body) LIKE ?) LIMIT 6"
  ).all(like, like, like);
  const rooms = canDo(ctx.user, "members.view")
    ? q<any>("SELECT id, name, building FROM rooms WHERE archived = 0 AND (lower(name) LIKE ? OR lower(coalesce(building,'')) LIKE ?) LIMIT 6").all(like, like)
    : [];
  const tasks = canDo(ctx.user, "tasks.view")
    ? q<any>(
        `SELECT t.id, t.title, t.status, t.priority, p.name AS project_name
         FROM tasks t LEFT JOIN task_projects p ON p.id = t.project_id
         WHERE t.archived = 0 AND (lower(t.title) LIKE ? OR lower(coalesce(t.description,'')) LIKE ? OR lower(coalesce(t.tags,'')) LIKE ?)
           AND (t.project_id IS NULL OR (p.status != 'archived' AND (${canDo(ctx.user, "tasks.manage") ? "1=1" : "p.visibility = 'public' OR EXISTS (SELECT 1 FROM task_members m WHERE m.project_id = p.id AND m.user_id = ?)"})))
         ORDER BY t.updated_at DESC LIMIT 6`
      ).all(like, like, like, ...(canDo(ctx.user, "tasks.manage") ? [] : [ctx.user.id]))
    : [];
  return ctx.json({ results: { items, tickets, loans, prints, kb, rooms, tasks }, term });
});

/* --------------------------------------------------------------- reference data */

GET("/api/refs", async (ctx) => {
  const schedule = getSetting("schedule");
  const lending = getSetting("lending");
  const security = getSetting("security");
  return ctx.json({
    school: getSetting("school"),
    branding: getSetting("branding"),
    schedule: { ...scheduleState(), lesson_presets: schedule.lesson_presets },
    rooms: q<any>("SELECT id, name, number, building, floor, requires_adapter, status, plan_x, plan_y FROM rooms WHERE archived = 0 ORDER BY building, name")
      .all()
      .map((room: any) => (canDo(ctx.user, "members.view") ? room : { ...room, plan_x: null, plan_y: null })),
    storages: q<any>("SELECT * FROM storages ORDER BY building, room, cabinet, shelf, compartment").all().map((s: any) => ({
      ...s,
      label: [s.building, s.room, s.cabinet, s.compartment || s.shelf].filter(Boolean).join(" · "),
    })),
    users: q<any>("SELECT id, display_name, username, role, subject, class_code FROM users WHERE active = 1 ORDER BY display_name").all(),
    item_categories: q<any>("SELECT category, count(*) AS c FROM items WHERE archived = 0 GROUP BY category ORDER BY category").all(),
    ticket_categories: q<any>("SELECT * FROM ticket_categories ORDER BY sort").all(),
    filaments: q<any>("SELECT id, name, material, color, color_hex, remaining_g FROM filaments WHERE active = 1 ORDER BY material, color").all(),
    printers: q<any>("SELECT id, name, model, status FROM printers ORDER BY name").all(),
    kits: q<any>("SELECT id, name, room_type FROM kits WHERE active = 1 ORDER BY name").all(),
    lending: {
      max_items_per_request: lending.max_items_per_request,
      require_approval: lending.require_approval,
      allow_teacher_cancel: lending.allow_teacher_cancel,
      max_advance_days: lending.max_advance_days,
    },
    security: { session_idle_minutes: security.session_idle_minutes, kiosk_idle_minutes: security.kiosk_idle_minutes },
  });
});

GET("/api/badges", async (ctx) => {
  const canSeeAll = canDo(ctx.user, "lending.view_all");
  const canProcess = canDo(ctx.user, "lending.process");
  return ctx.json({
    loans_pending: canProcess ? q<any>("SELECT count(*) AS c FROM loans WHERE status = 'requested'").get()?.c || 0 : 0,
    pickups: canProcess ? q<any>("SELECT count(*) AS c FROM loans WHERE status = 'approved' AND starts_at <= ?").get(now() + 2 * 3600000)?.c || 0 : 0,
    overdue: q<any>(`SELECT count(*) AS c FROM loans WHERE status = 'overdue' ${canSeeAll ? "" : "AND teacher_id = ?"}`).get(...(canSeeAll ? [] : [ctx.user.id]))?.c || 0,
    tickets_open: canDo(ctx.user, "tickets.view")
      ? q<any>(
          `SELECT count(*) AS c FROM tickets WHERE status IN ('open','in_progress','waiting') ${canDo(ctx.user, "tickets.view_all") ? "" : "AND (created_by = ? OR assigned_to = ?)"}`
        ).get(...(canDo(ctx.user, "tickets.view_all") ? [] : [ctx.user.id, ctx.user.id]))?.c || 0
      : 0,
    tickets_assigned: canDo(ctx.user, "tickets.view")
      ? q<any>("SELECT count(*) AS c FROM tickets WHERE assigned_to = ? AND status IN ('open','in_progress','waiting')").get(ctx.user.id)?.c || 0
      : 0,
    tickets_unassigned: canDo(ctx.user, "tickets.view") && canDo(ctx.user, "tickets.manage") ? q<any>("SELECT count(*) AS c FROM tickets WHERE assigned_to IS NULL AND status IN ('open','in_progress')").get()?.c || 0 : 0,
    prints_queue: q<any>(
      `SELECT count(*) AS c FROM print_jobs WHERE status IN ('queued','approved','printing') ${canDo(ctx.user, "prints.manage") ? "" : "AND teacher_id = ?"}`
    ).get(...(canDo(ctx.user, "prints.manage") ? [] : [ctx.user.id]))?.c || 0,
    notifications: q<any>(`SELECT count(*) AS c FROM notifications n WHERE read = 0 AND (n.user_id = ? OR (n.user_id IS NULL AND n.role IN (?, 'all')))${hiddenTicketNotificationsSql(canDo(ctx.user, "tickets.view"))}`).get(ctx.user.id, ctx.user.role)?.c || 0,
    insights: canDo(ctx.user, "insights.view") ? buildInsights(ctx.user).filter((i) => i.severity === "critical" || i.severity === "warning").length : 0,
    my_tasks: canDo(ctx.user, "tasks.view")
      ? q<any>("SELECT count(*) AS c FROM tasks WHERE assignee_id = ? AND status != 'done' AND archived = 0").get(ctx.user.id)?.c || 0
      : 0,
  });
});

/* ------------------------------------------------------------------- schedule */

GET("/api/schedule", async (ctx) => {
  const schedule = getSetting("schedule");
  return ctx.json({ ...scheduleState(), schedule });
}, { auth: false });

GET("/api/health", async () => {
  let dbOk = false;
  try {
    dbOk = Boolean(q<any>("SELECT 1 AS ok").get()?.ok);
  } catch {
    dbOk = false;
  }
  return Response.json(
    {
      status: dbOk ? "ok" : "degraded",
      database: dbOk ? "ok" : "error",
      version: config.version,
      uptime_seconds: Math.round(process.uptime()),
      time: now(),
      clients: hub.count(),
    },
    { status: dbOk ? 200 : 503, headers: { "cache-control": "no-store" } }
  );
}, { auth: false });
