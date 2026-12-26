import { can, getSetting, now, q, requirePerm } from "../../db";
import { bad, GET } from "../../http";
import { audienceAllows, availability, decorateItems, parseTs, recommendForRoom, refreshOverdueLoans, scheduleState } from "../../domain";
import { autoReturnDueInfo } from "../../time";

GET(
  "/api/lending/availability",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const from = parseTs(ctx.query.get("from"), now());
    const to = parseTs(ctx.query.get("to"), from + 8 * 3600000);
    const category = ctx.query.get("category");
    const roomId = ctx.query.get("room_id");
    const where = ["archived = 0"];
    const args: any[] = [];
    if (category) {
      where.push("category = ?");
      args.push(category);
    }
    const items = q<any>(`SELECT * FROM items WHERE ${where.join(" AND ")} ORDER BY category, name`)
      .all(...args)
      .filter((i: any) => audienceAllows(i, ctx.user.role));
    const availabilityRows = availability(items, from, to);
    const decorated = decorateItems(items);
    const byId = new Map(decorated.map((i: any) => [i.id, i]));
    const rec = roomId ? recommendForRoom(roomId, from, to, 6, ctx.user.role) : null;
    return ctx.json({
      from,
      to,
      items: availabilityRows.map((a) => ({ ...a, item: byId.get(a.item_id) })),
      recommendations: rec,
      categories: q<any>("SELECT category, count(*) AS c FROM items WHERE archived = 0 GROUP BY category ORDER BY category").all(),
    });
  },
  { permission: "inventory.view" }
);

GET(
  "/api/lending/calendar",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const from = parseTs(ctx.query.get("from"), now() - 7 * 86400000);
    const to = parseTs(ctx.query.get("to"), now() + 14 * 86400000);
    const scope = can(ctx.user, "lending.view_all") ? "" : "AND l.teacher_id = ?";
    const loans = q<any>(
      `SELECT l.id, l.code, l.status, l.starts_at, l.due_at, l.room_id, l.teacher_id, t.display_name AS teacher_name, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name,
              (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names,
              (SELECT count(*) FROM loan_items li WHERE li.loan_id = l.id) AS item_count
       FROM loans l LEFT JOIN users t ON t.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id
       WHERE l.status IN ('requested','approved','issued','overdue') AND l.starts_at <= ? AND l.due_at >= ? ${scope}
       ORDER BY l.starts_at`
    ).all(to, from, ...(scope ? [ctx.user.id] : []));
    const events = can(ctx.user, "events.view")
      ? q<any>(
          "SELECT id, title, starts_at, ends_at, room_id, status, organizer_id FROM events WHERE starts_at <= ? AND ends_at >= ? ORDER BY starts_at"
        ).all(to, from)
      : [];
    return ctx.json({ from, to, loans, events, schedule: scheduleState() });
  },
  { permission: "inventory.view" }
);

GET(
  "/api/lending/recommendations",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const roomId = ctx.query.get("room_id");
    if (!roomId) throw bad("Bitte einen Raum angeben.", 400);
    const from = parseTs(ctx.query.get("starts_at"), now());
    const to = parseTs(ctx.query.get("due_at"), from + 90 * 60000);
    return ctx.json(recommendForRoom(roomId, from, to, 10, ctx.user.role));
  },
  { permission: "inventory.view" }
);

GET(
  "/api/lending/auto-due",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    return ctx.json(autoReturnDueInfo(now(), getSetting("schedule")));
  },
  { permission: "lending.request" }
);

GET(
  "/api/lending/scan",
  async (ctx) => {
    requirePerm(ctx.user, "lending.process");
    const raw = String(ctx.query.get("code") || "").replace(/^TEC:/i, "").trim();
    if (!raw) throw bad("Bitte zuerst einen Code scannen.", 400, "NO_CODE");
    const row =
      q<any>("SELECT * FROM items WHERE inv_no = ? COLLATE NOCASE").get(raw) ||
      q<any>("SELECT * FROM items WHERE barcode = ? COLLATE NOCASE").get(raw) ||
      q<any>("SELECT * FROM items WHERE nfc_uid = ? COLLATE NOCASE").get(raw.toUpperCase());
    if (!row) {
      // No exact code: offer matching devices by name, inventory number,
      // category, manufacturer or model so staff do not need the inv_no.
      const tokens = raw.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
      const haystack =
        "lower(coalesce(i.name,'') || ' ' || coalesce(i.inv_no,'') || ' ' || coalesce(i.category,'') || ' ' || coalesce(i.manufacturer,'') || ' ' || coalesce(i.model,''))";
      const where = tokens.map(() => `${haystack} LIKE ?`).join(" AND ");
      const candidates = tokens.length
        ? q<any>(
            `SELECT * FROM items i WHERE i.archived = 0 AND ${where}
             ORDER BY CASE WHEN lower(i.inv_no) = lower(?) THEN 0 WHEN lower(i.name) = lower(?) THEN 1 WHEN lower(i.name) LIKE ? THEN 2 ELSE 3 END, i.name COLLATE NOCASE
             LIMIT 8`
          ).all(...tokens.map((token) => `%${token}%`), raw, raw, `${raw.toLowerCase()}%`)
        : [];
      return ctx.json({
        matches: decorateItems(candidates).map((item: any) => ({
          id: item.id,
          inv_no: item.inv_no,
          name: item.name,
          category: item.category,
          status: item.status,
          storage_label: item.storage_label,
        })),
      });
    }
    const item = decorateItems([row])[0];
    const active = q<any>(
      `SELECT l.id, l.code, l.status, l.teacher_id, l.due_at, l.issued_at, t.display_name AS teacher_name
       FROM loan_items li JOIN loans l ON l.id = li.loan_id LEFT JOIN users t ON t.id = l.teacher_id
       WHERE li.item_id = ? AND li.returned = 0 AND l.status IN ('issued','overdue') LIMIT 1`
    ).get(row.id);
    const approved = q<any>(
      `SELECT l.id, l.code, l.teacher_id, l.starts_at, l.due_at, t.display_name AS teacher_name
       FROM loan_items li JOIN loans l ON l.id = li.loan_id LEFT JOIN users t ON t.id = l.teacher_id
       WHERE li.item_id = ? AND li.returned = 0 AND l.status = 'approved' ORDER BY l.starts_at LIMIT 1`
    ).get(row.id);
    return ctx.json({ item, active_loan: active || null, reserved_for: approved || null, repairs: q("SELECT id, code, severity, issue FROM repairs WHERE item_id = ? AND status IN ('open','in_repair')").all(row.id) });
  },
  { permission: "lending.process" }
);

GET(
  "/api/lending/scan-user",
  async (ctx) => {
    requirePerm(ctx.user, "lending.process");
    const raw = String(ctx.query.get("code") || "").trim();
    if (!raw) throw bad("Bitte zuerst eine Karte scannen.", 400, "NO_CODE");
    const user = q<any>(
      `SELECT id, username, display_name, email, role, subject, class_code, card_code
       FROM users WHERE active = 1 AND (lower(username) = lower(?) OR upper(card_code) = upper(?) OR lower(email) = lower(?)) LIMIT 1`
    ).get(raw, raw, raw);
    if (!user) throw bad(`Keine aktive Person gefunden für „${raw}“.`, 404, "NOT_FOUND");
    const activeLoans = q<any>(
      `SELECT l.id, l.code, l.status, l.starts_at, l.due_at,
              (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names,
              (SELECT count(*) FROM loan_items li WHERE li.loan_id = l.id) AS item_count
       FROM loans l WHERE l.teacher_id = ? AND l.status IN ('issued','overdue') ORDER BY l.due_at LIMIT 20`
    ).all(user.id);
    const approved = q<any>(
      `SELECT l.id, l.code, l.starts_at, l.due_at,
              (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
       FROM loans l WHERE l.teacher_id = ? AND l.status = 'approved' AND l.starts_at <= ? ORDER BY l.starts_at LIMIT 10`
    ).all(user.id, now() + 2 * 3600000);
    return ctx.json({ user, active_loans: activeLoans, approved_loans: approved });
  },
  { permission: "lending.process" }
);

GET(
  "/api/lending/today",
  async (ctx) => {
    requirePerm(ctx.user, "lending.process");
    refreshOverdueLoans();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = start.getTime() + 86400000;
    const pending = q<any>("SELECT count(*) AS c FROM loans WHERE status = 'requested'").get()?.c || 0;
    const pickups = q<any>("SELECT count(*) AS c FROM loans WHERE status = 'approved' AND starts_at BETWEEN ? AND ?").get(start.getTime(), end)?.c || 0;
    const dueToday = q<any>("SELECT count(*) AS c FROM loans WHERE status IN ('issued','overdue') AND due_at BETWEEN ? AND ?").get(start.getTime(), end)?.c || 0;
    const overdue = q<any>("SELECT count(*) AS c FROM loans WHERE status = 'overdue'").get()?.c || 0;
    return ctx.json({ pending, pickups, due_today: dueToday, overdue, schedule: scheduleState() });
  },
  { permission: "lending.process" }
);

GET(
  "/api/lending/history",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const itemId = ctx.query.get("item_id");
    const requestedTeacherId = ctx.query.get("teacher_id");
    const viewAll = can(ctx.user, "lending.view_all");
    if (requestedTeacherId && requestedTeacherId !== ctx.user.id && !viewAll) {
      throw bad("Sie können nur Ihre eigene Ausleihhistorie ansehen.", 403, "FORBIDDEN");
    }
    const teacherId = viewAll ? requestedTeacherId : ctx.user.id;
    const rows = q<any>(
      `SELECT l.id, l.code, l.status, l.starts_at, l.due_at, l.returned_at, l.condition_in, t.display_name AS teacher_name,
              CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name
       FROM loans l LEFT JOIN users t ON t.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id
       WHERE 1=1 ${itemId ? "AND l.id IN (SELECT loan_id FROM loan_items WHERE item_id = ?)" : ""}
       ${teacherId ? "AND l.teacher_id = ?" : ""}
       ORDER BY l.created_at DESC LIMIT 100`
    ).all(...[itemId, teacherId].filter(Boolean));
    return ctx.json({ history: rows });
  },
  { permission: "lending.request" }
);
