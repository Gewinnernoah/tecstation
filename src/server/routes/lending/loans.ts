import { audit, can, getSetting, nextCode, notify, now, q, requirePerm, tx, uid } from "../../db";
import { alternativeItems, findScheduleConflicts } from "../../conflicts";
import { bad, GET, POST } from "../../http";
import { changed } from "../../realtime";
import { audienceAllows, checkAvailability, ensureTeacherActive, intParam, parseTs, refreshOverdueLoans, scheduleState } from "../../domain";
import { loanDetail, findLoanConflicts, alternativeWindows, loanList } from "./shared";
import { autoReturnDueInfo } from "../../time";
import { LOAN_STATUS_LABELS } from "../../../shared/domain.js";

/** All booking conflicts for a loan window: event room/equipment reservations and other loans. */
function findBookingConflicts(startsAt: number, dueAt: number, roomId: string | null, itemIds: string[], excludeLoanId: string | null) {
  return [
    ...findScheduleConflicts({
      starts_at: startsAt,
      ends_at: dueAt,
      room_id: roomId,
      item_ids: itemIds,
      check_loans: false,
    }),
    ...findLoanConflicts(startsAt, dueAt, roomId, itemIds, excludeLoanId),
  ];
}

GET(
  "/api/lending/loans",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    refreshOverdueLoans();
    const { loans, total } = loanList(ctx, { limit: intParam(ctx.query.get("limit"), 100, 1, 200) });
    return ctx.json({ loans, total, schedule: scheduleState() });
  },
  { permission: "lending.request" }
);

GET(
  "/api/lending/queue",
  async (ctx) => {
    requirePerm(ctx.user, "lending.process");
    refreshOverdueLoans();
    const pending = loanList(ctx, { sql: "l.status = 'requested'", limit: 100 });
    const pickups = q<any>(
      `SELECT l.*, t.display_name AS teacher_name, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name,
              (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
       FROM loans l LEFT JOIN users t ON t.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id
       WHERE l.status = 'approved' AND l.starts_at <= ? ORDER BY l.starts_at ASC`
    ).all(now() + 2 * 3600000);
    const returns = q<any>(
      `SELECT l.*, t.display_name AS teacher_name,
              (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
       FROM loans l LEFT JOIN users t ON t.id = l.teacher_id
       WHERE l.status IN ('issued','overdue') ORDER BY l.due_at ASC LIMIT 100`
    ).all();
    return ctx.json({
      pending: pending.loans,
      pickups,
      returns,
      overdue: returns.filter((r: any) => r.status === "overdue").length,
      breaks: scheduleState(),
    });
  },
  { permission: "lending.process" }
);

GET(
  "/api/lending/conflict-check",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const itemIds = [...new Set(ctx.query.getAll("item_ids").flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean))];
    const roomId = ctx.query.get("room_id") || null;
    const startsAt = parseTs(ctx.query.get("starts_at") || ctx.query.get("from"), now());
    const dueAt = parseTs(ctx.query.get("due_at") || ctx.query.get("to"), startsAt + 90 * 60000);
    if (dueAt <= startsAt) throw bad("Das Ende muss nach dem Beginn liegen.", 400, "INVALID_WINDOW");
    const excludeLoanId = ctx.query.get("exclude_loan_id") || null;
    const conflicts = [
      ...findScheduleConflicts({
        starts_at: startsAt,
        ends_at: dueAt,
        room_id: roomId,
        item_ids: itemIds,
        exclude_event_id: ctx.query.get("exclude_event_id") || null,
        check_loans: false,
      }),
      ...findLoanConflicts(startsAt, dueAt, roomId, itemIds, excludeLoanId),
    ];
    const selected = itemIds.length
      ? q<any>(`SELECT id, category FROM items WHERE id IN (${itemIds.map(() => "?").join(",")})`).all(...itemIds)
      : [];
    const categories = [...new Set(selected.map((item: any) => item.category).filter(Boolean))];
    const alternatives: any[] = [];
    const seenAlternatives = new Set<string>();
    for (const category of categories) {
      for (const item of alternativeItems({ category, starts_at: startsAt, ends_at: dueAt, exclude_item_ids: itemIds, limit: 4 })) {
        if (seenAlternatives.has(item.id)) continue;
        seenAlternatives.add(item.id);
        alternatives.push({ id: item.id, inv_no: item.inv_no, name: item.name, category: item.category, status: item.status, model: item.model || null });
        if (alternatives.length >= 8) break;
      }
      if (alternatives.length >= 8) break;
    }
    const roomArgs: any[] = [dueAt, startsAt, dueAt, startsAt];
    let roomSql = `SELECT r.id, r.name, r.building FROM rooms r WHERE r.archived = 0`;
    if (roomId) {
      roomSql += " AND r.id != ?";
      roomArgs.unshift(roomId);
    }
    roomSql += ` AND NOT EXISTS (SELECT 1 FROM loans l WHERE l.room_id = r.id AND l.status IN ('requested','approved','issued','overdue') AND l.starts_at < ? AND l.due_at > ?)
      AND NOT EXISTS (SELECT 1 FROM events e WHERE e.room_id = r.id AND e.status != 'cancelled' AND e.starts_at < ? AND e.ends_at > ?)
      ORDER BY r.building, r.name LIMIT 5`;
    const alternativeRooms = q<any>(roomSql).all(...roomArgs);
    const alternative_windows = alternativeWindows({ starts_at: startsAt, due_at: dueAt, itemIds, roomId });
    return ctx.json({
      ok: conflicts.length === 0,
      conflicts,
      alternative_items: alternatives,
      alternative_rooms: alternativeRooms,
      alternative_windows,
      checked: { starts_at: startsAt, due_at: dueAt, item_ids: itemIds, room_id: roomId },
    });
  },
  { permission: "lending.request" }
);

GET(
  "/api/lending/overdue",
  async (ctx) => {
    requirePerm(ctx.user, "lending.process");
    refreshOverdueLoans();
    const viewAll = can(ctx.user, "lending.view_all");
    const rows = q<any>(
      `SELECT l.id, l.code, l.teacher_id, l.starts_at, l.due_at, l.overdue_escalation, l.room_id,
              CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, u.display_name AS teacher_name,
              (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names,
              (SELECT count(*) FROM loan_items li WHERE li.loan_id = l.id) AS item_count
       FROM loans l LEFT JOIN users u ON u.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id
       WHERE l.status = 'overdue' ${viewAll ? "" : "AND l.teacher_id = ?"}
       ORDER BY l.due_at ASC`
    ).all(...(viewAll ? [] : [ctx.user.id]));
    const groupsMap = new Map<string, any>();
    const ts = now();
    for (const loan of rows) {
      const key = loan.teacher_id || "unknown";
      if (!groupsMap.has(key)) {
        groupsMap.set(key, {
          teacher_id: loan.teacher_id,
          teacher_name: loan.teacher_name || "Unbekannte Lehrkraft",
          count: 0,
          item_count: 0,
          oldest_due_at: loan.due_at,
          escalation: 0,
          loans: [],
        });
      }
      const group = groupsMap.get(key);
      group.count += 1;
      group.item_count += Number(loan.item_count || 0);
      group.oldest_due_at = Math.min(group.oldest_due_at, loan.due_at);
      group.escalation = Math.max(group.escalation, Number(loan.overdue_escalation || 0));
      group.loans.push({ ...loan, days_overdue: Math.max(0, Math.floor((ts - loan.due_at) / 86400000)) });
    }
    const groups = [...groupsMap.values()].sort((a, b) => a.oldest_due_at - b.oldest_due_at);
    return ctx.json({
      total: rows.length,
      groups,
      oldest_due_at: rows.length ? Math.min(...rows.map((row: any) => row.due_at)) : null,
      generated_at: ts,
    });
  },
  { permission: "lending.process" }
);

GET(
  "/api/lending/loans/:id",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const loan = loanDetail(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404, "NOT_FOUND");
    if (!can(ctx.user, "lending.view_all") && loan.teacher_id !== ctx.user.id) {
      throw bad("Sie können nur Ihre eigenen Ausleihen ansehen.", 403, "FORBIDDEN");
    }
    const lending = getSetting("lending");
    const autoDue = autoReturnDueInfo(now(), getSetting("schedule"));
    return ctx.json({
      loan,
      school: getSetting("school"),
      schedule: scheduleState(),
      auto_due_at: autoDue.due_at,
      auto_due_kind: autoDue.kind,
      auto_due_label: autoDue.label,
      signature_required: {
        issue: Boolean(lending.require_signature_issue),
        return: Boolean(lending.require_signature_return),
      },
    });
  },
  { permission: "lending.request" }
);

POST(
  "/api/lending/loans/:id/extend",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404, "NOT_FOUND");
    if (loan.teacher_id !== ctx.user.id) throw bad("Sie können nur eigene Ausleihen verlängern.", 403, "FORBIDDEN");
    if (!["issued", "overdue"].includes(loan.status)) {
      throw bad("Nur ausgegebene oder überfällige Ausleihen können verlängert werden.", 409, "INVALID_STATE");
    }
    const pendingReturn = q<any>(
      "SELECT id FROM loan_items WHERE loan_id = ? AND returned = 0 AND return_requested_at IS NOT NULL LIMIT 1"
    ).get(loan.id);
    if (pendingReturn) {
      throw bad("Solange eine Rückgabe gemeldet ist, kann die Ausleihe nicht verlängert werden.", 409, "RETURN_PENDING");
    }
    const body = await ctx.body();
    let due: number;
    if (body.due_at !== undefined && body.due_at !== null && body.due_at !== "") {
      due = parseTs(body.due_at, NaN);
      if (!Number.isFinite(due)) throw bad("Bitte eine gültige neue Rückgabe angeben.", 400, "INVALID_DUE");
    } else if (body.minutes !== undefined && body.minutes !== null && body.minutes !== "") {
      const minutes = Number(body.minutes);
      if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 31 * 24 * 60) {
        throw bad("Die Verlängerung muss zwischen einer Minute und 31 Tagen liegen.", 400, "INVALID_DUE");
      }
      due = Math.max(now(), loan.due_at) + Math.round(minutes) * 60000;
    } else {
      throw bad("Bitte eine neue Rückgabe angeben.", 400, "INVALID_DUE");
    }
    const ts = now();
    if (due <= loan.due_at) {
      throw bad("Die neue Rückgabe muss nach der bisherigen Fälligkeit liegen.", 400, "INVALID_DUE");
    }
    if (due <= ts) throw bad("Die Rückgabe muss in der Zukunft liegen.", 400, "INVALID_DUE");
    const itemIds = q<any>("SELECT item_id FROM loan_items WHERE loan_id = ? AND returned = 0")
      .all(loan.id)
      .map((row: any) => row.item_id);
    if (!itemIds.length) throw bad("Für diese Ausleihe sind keine Geräte mehr offen.", 409, "INVALID_STATE");
    const checkFrom = Math.max(ts, loan.due_at);
    const availability = checkAvailability(itemIds, checkFrom, due, loan.id);
    const conflicts = findBookingConflicts(checkFrom, due, loan.room_id || null, itemIds, loan.id);
    const details = [
      ...availability.conflicts.map((entry: any) => `${entry.name} (${entry.code})`),
      ...conflicts.map((entry: any) => entry.detail || entry.title),
    ].filter(Boolean);
    if (details.length) {
      throw bad(`Verlängerung nicht möglich: ${[...new Set(details)].join("; ")}`, 409, "DOUBLE_BOOKED");
    }
    q(
      "UPDATE loans SET due_at = ?, status = 'issued', overdue_escalation = 0, last_overdue_notice_at = NULL, updated_at = ? WHERE id = ?"
    ).run(due, ts, loan.id);
    audit(ctx.user.id, "loan.extended", "loan", loan.id, { previous_due_at: loan.due_at, due_at: due }, ctx.ip);
    changed("loans");
    return ctx.json({ ok: true, loan: loanDetail(loan.id) });
  },
  { permission: "lending.request" }
);

POST(
  "/api/lending/loans",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const settings = getSetting("lending");
    const body = await ctx.body();
    const itemIds: string[] = [...new Set<string>((body.items || []).map((i: any) => (typeof i === "string" ? i : i?.item_id) || "").map(String).filter(Boolean))];
    if (!itemIds.length) throw bad("Bitte mindestens ein Gerät auswählen.", 400, "NO_ITEMS");
    const maxItems = Number(settings.max_items_per_request) || 12;
    if (itemIds.length > maxItems) throw bad(`Es können höchstens ${maxItems} Geräte pro Anfrage reserviert werden.`, 400, "TOO_MANY_ITEMS");

    const teacherId = String(body.teacher_id || ctx.user.id);
    const teacher = ensureTeacherActive(teacherId);
    if (teacherId !== ctx.user.id && !can(ctx.user, "lending.process")) {
      throw bad("Sie können keine Geräte für eine andere Lehrkraft reservieren.", 403, "FORBIDDEN");
    }

    const activeCount = q<any>(
      "SELECT count(*) AS c FROM loans WHERE teacher_id = ? AND status IN ('requested','approved','issued','overdue')"
    ).get(teacherId)?.c || 0;
    const maxOpenLoans = Number(settings.max_active_loans_per_teacher);
    if (activeCount >= (Number.isFinite(maxOpenLoans) ? maxOpenLoans : 15)) {
      throw bad("Für diese Lehrkraft ist die maximale Zahl offener Ausleihen erreicht.", 409, "TOO_MANY_OPEN_LOANS");
    }

    const roomId = body.room_id ? String(body.room_id) : null;
    if (roomId && !q<any>("SELECT id FROM rooms WHERE id = ? AND archived = 0").get(roomId)) {
      throw bad("Raum nicht gefunden.", 400, "INVALID_ROOM");
    }

    const start = parseTs(body.starts_at, now());
    const hasExplicitDuration = body.duration_minutes !== undefined && body.duration_minutes !== null && body.duration_minutes !== "";
    const durationMinutes = intParam(body.duration_minutes, Number(settings.default_duration_minutes) || 90, 15, 60 * 24 * 30);
    // Without an explicit return time or duration the return time is set
    // automatically: end of the next big break, otherwise the following day.
    const autoDue = autoReturnDueInfo(start, getSetting("schedule"));
    const due = body.due_at
      ? parseTs(body.due_at)
      : hasExplicitDuration
        ? start + durationMinutes * 60000
        : autoDue.due_at;
    if (due <= start) throw bad("Die Rückgabe muss nach der Abholung liegen.", 400, "INVALID_WINDOW");
    const maxAdvanceDays = Number(settings.max_advance_days);
    if (start > now() + (Number.isFinite(maxAdvanceDays) ? maxAdvanceDays : 30) * 86400000) {
      throw bad(`Reservierungen sind höchstens ${settings.max_advance_days} Tage im Voraus möglich.`, 400, "TOO_FAR_AHEAD");
    }

    const items = q<any>(`SELECT * FROM items WHERE id IN (${itemIds.map(() => "?").join(",")}) AND archived = 0`).all(...itemIds);
    if (items.length !== itemIds.length) throw bad("Mindestens ein Gerät existiert nicht mehr.", 400, "UNKNOWN_ITEM");
    const blocked = items.filter((i) => ["maintenance", "defective"].includes(i.status));
    if (blocked.length) {
      throw bad(`Nicht verfügbar (Wartung/defekt): ${blocked.map((i) => i.name).join(", ")}`, 409, "ITEM_UNAVAILABLE");
    }
    const restricted = items.filter((i) => !audienceAllows(i, teacher.role));
    if (restricted.length) {
      throw bad(
        `Dieses Gerät ist für die Rolle der ausleihenden Person nicht freigegeben: ${restricted.map((i) => i.name).join(", ")}`,
        403,
        "AUDIENCE_RESTRICTED"
      );
    }
    const conflict = checkAvailability(itemIds, start, due);
    const bookingConflicts = findBookingConflicts(start, due, roomId, itemIds, null);
    if (!conflict.ok || bookingConflicts.length) {
      const details = [
        ...conflict.conflicts.map((c: any) => `${c.name} (${c.code})`),
        ...bookingConflicts.map((c: any) => c.detail || c.title),
      ];
      throw bad(`In diesem Zeitraum bereits reserviert: ${[...new Set(details)].join("; ")}`, 409, "DOUBLE_BOOKED");
    }

    const autoApprove = can(ctx.user, "lending.approve") && body.auto_approve !== false;
    const needsApproval = Boolean(settings.require_approval) && !autoApprove;
    const id = uid();
    const ts = now();
    const status = needsApproval ? "requested" : "approved";
    tx(() => {
      q(
        `INSERT INTO loans (id, code, teacher_id, requested_by, approved_by, status, purpose, room_id, starts_at, due_at,
          notes, overrides, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,'[]',?,?)`
      ).run(
        id,
        nextCode("L", 4),
        teacherId,
        ctx.user.id,
        needsApproval ? null : ctx.user.id,
        status,
        String(body.purpose || "").trim() || null,
        roomId,
        start,
        due,
        String(body.notes || "").trim() || null,
        ts,
        ts
      );
      for (const itemId of itemIds) {
        q("INSERT INTO loan_items (id, loan_id, item_id, returned) VALUES (?,?,?,0)").run(uid(), id, itemId);
      }
    });

    audit(ctx.user.id, "loan.requested", "loan", id, { items: itemIds, start, due, status }, ctx.ip);
    if (needsApproval) {
      notify({
        role: "staff",
        kind: "loan.request",
        title: `Neue Reservierung: ${items.map((i) => i.name).slice(0, 2).join(", ")}${items.length > 2 ? ` +${items.length - 2}` : ""}`,
        body: `${teacher.display_name} · ${new Date(start).toLocaleString()} – ${new Date(due).toLocaleTimeString()}`,
        link: `/lending?tab=requests`,
        level: "info",
        dedupeKey: `loan-request:${id}`,
      });
      notify({
        userId: teacherId,
        kind: "loan.requested",
        title: "Reservierung eingegangen",
        body: "Ihre Anfrage wartet auf die Freigabe durch das Ausleihteam.",
        link: `/my-loans`,
        dedupeKey: `loan-received:${id}`,
      });
    } else {
      notify({
        userId: teacherId,
        kind: "loan.approved",
        title: "Reservierung bestätigt",
        body: `Abholung an der Ausleihtheke. Rückgabe bis ${new Date(due).toLocaleString("de-DE")}.`,
        link: `/loans/${id}`,
        level: "success",
        dedupeKey: `loan-approved:${id}`,
      });
    }
    changed("loans");
    return ctx.json({ ok: true, loan: loanDetail(id) }, 201);
  },
  { permission: "lending.request" }
);

POST(
  "/api/lending/loans/:id/approve",
  async (ctx) => {
    requirePerm(ctx.user, "lending.approve");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404);
    if (loan.status !== "requested") throw bad("Nur angefragte Ausleihen können genehmigt werden.", 409, "INVALID_STATE");
    const body = await ctx.body();
    const due = body.due_at ? parseTs(body.due_at) : loan.due_at;
    if (due <= loan.starts_at) throw bad("Die Rückgabe muss nach der Abholung liegen.", 400, "INVALID_WINDOW");
    const roomId = body.room_id ? String(body.room_id) : loan.room_id;
    if (roomId && !q<any>("SELECT id FROM rooms WHERE id = ? AND archived = 0").get(roomId)) {
      throw bad("Raum nicht gefunden.", 400, "INVALID_ROOM");
    }
    const itemIds = q<any>("SELECT item_id FROM loan_items WHERE loan_id = ?").all(loan.id).map((r: any) => r.item_id);
    const items = itemIds.length
      ? q<any>(`SELECT id, name, status, audience FROM items WHERE id IN (${itemIds.map(() => "?").join(",")})`).all(...itemIds)
      : [];
    const blocked = items.filter((item: any) => ["maintenance", "defective"].includes(item.status));
    if (blocked.length) {
      throw bad(`Nicht verfügbar (Wartung/defekt): ${blocked.map((item: any) => item.name).join(", ")}`, 409, "ITEM_UNAVAILABLE");
    }
    const borrower = ensureTeacherActive(loan.teacher_id);
    const restricted = items.filter((item: any) => !audienceAllows(item, borrower.role));
    if (restricted.length) {
      throw bad(
        `Dieses Gerät ist für die Rolle der ausleihenden Person nicht freigegeben: ${restricted.map((item: any) => item.name).join(", ")}`,
        403,
        "AUDIENCE_RESTRICTED"
      );
    }
    const conflict = checkAvailability(itemIds, loan.starts_at, due, loan.id);
    const bookingConflicts = findBookingConflicts(loan.starts_at, due, roomId, itemIds, loan.id);
    if (!conflict.ok || bookingConflicts.length) {
      const details = [
        ...conflict.conflicts.map((c: any) => `${c.name} (${c.code})`),
        ...bookingConflicts.map((c: any) => c.detail || c.title),
      ];
      throw bad(
        `Die Geräte sind in diesem Zeitraum nicht mehr verfügbar: ${[...new Set(details)].join("; ")}`,
        409,
        "DOUBLE_BOOKED"
      );
    }
    q("UPDATE loans SET status = 'approved', approved_by = ?, due_at = ?, room_id = ?, updated_at = ? WHERE id = ?").run(
      ctx.user.id,
      due,
      roomId,
      now(),
      loan.id
    );
    audit(ctx.user.id, "loan.approved", "loan", loan.id, {}, ctx.ip);
    notify({
      userId: loan.teacher_id,
      kind: "loan.approved",
      title: "Reservierung bestätigt",
      body: `Freigegeben von ${ctx.user.display_name}. Abholung an der Ausleihtheke, Rückgabe bis ${new Date(due).toLocaleString("de-DE")}.`,
      link: `/loans/${loan.id}`,
      level: "success",
      dedupeKey: `loan-approved:${loan.id}`,
    });
    changed("loans");
    return ctx.json({ ok: true, loan: loanDetail(loan.id) });
  },
  { permission: "lending.approve" }
);

POST(
  "/api/lending/loans/:id/reject",
  async (ctx) => {
    requirePerm(ctx.user, "lending.approve");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404);
    if (!["requested", "approved"].includes(loan.status)) throw bad("Diese Ausleihe kann nicht mehr abgelehnt werden.", 409);
    const body = await ctx.body();
    const reason = String(body.reason || "").trim();
    if (!reason) throw bad("Bitte einen Grund angeben.", 400, "MISSING_REASON");
    q("UPDATE loans SET status = 'rejected', approved_by = ?, notes = coalesce(notes || char(10), '') || ?, updated_at = ? WHERE id = ?").run(
      ctx.user.id,
      `Abgelehnt: ${reason}`,
      now(),
      loan.id
    );
    audit(ctx.user.id, "loan.rejected", "loan", loan.id, { reason }, ctx.ip);
    notify({
      userId: loan.teacher_id,
      kind: "loan.rejected",
      title: "Reservierung abgelehnt",
      body: reason,
      link: `/loans/${loan.id}`,
      level: "warn",
    });
    changed("loans");
    return ctx.json({ ok: true });
  },
  { permission: "lending.approve" }
);

POST(
  "/api/lending/loans/:id/cancel",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404);
    const own = loan.teacher_id === ctx.user.id;
    const settings = getSetting("lending");
    const statusLabel = (LOAN_STATUS_LABELS as Record<string, string>)[loan.status] || loan.status;
    if (!can(ctx.user, "lending.process")) {
      if (!own || !settings.allow_teacher_cancel) throw bad("Sie können diese Reservierung nicht stornieren.", 403);
    }
    if (loan.status === "issued" || loan.status === "overdue") throw bad("Ausgegebene Geräte müssen an der Theke zurückgegeben werden.", 409);
    if (loan.status === "returned") throw bad("Diese Ausleihe ist bereits abgeschlossen.", 409);
    if (loan.status === "cancelled") throw bad("Diese Ausleihe ist bereits storniert.", 409, "ALREADY_CANCELLED");
    if (!["requested", "approved"].includes(loan.status)) {
      throw bad(`Diese Ausleihe kann nicht storniert werden (Status: ${statusLabel}).`, 409, "INVALID_STATE");
    }
    const body = await ctx.body();
    const reason = String(body?.reason || "").trim();
    if (reason.length < 3) {
      throw bad("Bitte einen Grund für die Stornierung angeben (mindestens 3 Zeichen).", 400, "REASON_REQUIRED");
    }
    if (reason.length > 500) throw bad("Der Stornierungsgrund darf höchstens 500 Zeichen lang sein.", 400, "REASON_TOO_LONG");
    const ts = now();
    q("UPDATE loans SET status = 'cancelled', cancel_reason = ?, cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ?").run(
      reason,
      ctx.user.id,
      ts,
      ts,
      loan.id
    );
    audit(ctx.user.id, "loan.cancelled", "loan", loan.id, { reason }, ctx.ip);
    if (loan.teacher_id !== ctx.user.id) {
      notify({
        userId: loan.teacher_id,
        kind: "loan.cancelled",
        title: "Reservierung storniert",
        body: `${loan.code} wurde storniert. Grund: ${reason}`,
        link: `/loans/${loan.id}`,
        level: "warn",
      });
    }
    changed("loans");
    return ctx.json({ ok: true });
  },
  { permission: "lending.request" }
);

