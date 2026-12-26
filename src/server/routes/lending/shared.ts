import { can, now, q } from "../../db";
import { type Ctx } from "../../http";
import { itemRequirementWarnings, loanDetail as baseLoanDetail, parseTs } from "../../domain";

function parsePhotoList(value: any): string[] {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(String(value));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Wrap the shared loan detail and attach condition photo lists. */
export function loanDetail(loanId: string) {
  const loan = baseLoanDetail(loanId) as any;
  if (!loan) return null;
  const rows = q<any>("SELECT item_id, condition_photos_out, condition_photos_in FROM loan_items WHERE loan_id = ?").all(loanId);
  const byItem = new Map(rows.map((row: any) => [row.item_id, row]));
  loan.items = (loan.items || []).map((item: any) => {
    const extra = byItem.get(item.id);
    return {
      ...item,
      condition_photos_out: parsePhotoList(extra?.condition_photos_out),
      condition_photos_in: parsePhotoList(extra?.condition_photos_in),
    };
  });
  const itemIds = loan.items.map((item: any) => item.id).filter(Boolean);
  const requirementRows = itemIds.length
    ? q<any>(
        `SELECT id, name, requires_license, requires_instruction FROM items WHERE id IN (${itemIds.map(() => "?").join(",")})`,
      ).all(...itemIds)
    : [];
  loan.license_warnings = itemRequirementWarnings(loan.teacher_id, requirementRows);
  loan.cancelled_by_name = loan.cancelled_by
    ? q<any>("SELECT display_name FROM users WHERE id = ?").get(loan.cancelled_by)?.display_name || null
    : null;
  return loan;
}

export function findLoanConflicts(startsAt: number, dueAt: number, roomId: string | null, itemIds: string[], excludeLoanId: string | null) {
  const conflicts: any[] = [];
  const rows = q<any>(
    `SELECT l.id, l.code, l.starts_at, l.due_at, l.room_id, l.teacher_id, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, u.display_name AS teacher_name
     FROM loans l LEFT JOIN rooms r ON r.id = l.room_id LEFT JOIN users u ON u.id = l.teacher_id
     WHERE l.id != ? AND l.status IN ('requested','approved','issued','overdue') AND l.starts_at < ? AND l.due_at > ?`
  ).all(excludeLoanId || "", dueAt, startsAt);
  for (const loan of rows) {
    if (roomId && loan.room_id === roomId) {
      conflicts.push({
        kind: "room",
        id: loan.id,
        title: `Ausleihe ${loan.code}`,
        starts_at: loan.starts_at,
        ends_at: loan.due_at,
        detail: `Raum ${loan.room_name || ""} ist für Ausleihe ${loan.code} reserviert.`,
        link: `/loans/${loan.id}`,
      });
    }
    if (itemIds.length) {
      const reserved = q<any>(
        `SELECT DISTINCT i.id, i.name FROM loan_items li JOIN items i ON i.id = li.item_id
         WHERE li.loan_id = ? AND li.returned = 0 AND li.item_id IN (${itemIds.map(() => "?").join(",")})`
      ).all(loan.id, ...itemIds);
      if (reserved.length) {
        conflicts.push({
          kind: "loan",
          id: loan.id,
          title: `Ausleihe ${loan.code}`,
          starts_at: loan.starts_at,
          ends_at: loan.due_at,
          detail: `Geräte bereits reserviert: ${reserved.map((entry: any) => entry.name).join(", ")}.`,
          link: `/loans/${loan.id}`,
        });
      }
    }
  }
  return conflicts;
}

function busyIntervals(start: number, end: number, itemIds: string[], roomId: string | null) {
  const intervals: { starts_at: number; due_at: number }[] = [];
  const args: any[] = [start, end];
  let sql = `SELECT starts_at, due_at FROM loans WHERE status IN ('requested','approved','issued','overdue') AND starts_at < ? AND due_at > ?`;
  // Query parameters are ordered: end, start.
  args[0] = end;
  args[1] = start;
  const clauses: string[] = [];
  if (roomId) {
    clauses.push("room_id = ?");
    args.push(roomId);
  }
  if (itemIds.length) {
    clauses.push(`id IN (SELECT loan_id FROM loan_items WHERE returned = 0 AND item_id IN (${itemIds.map(() => "?").join(",")}))`);
    args.push(...itemIds);
  }
  if (clauses.length) {
    sql += ` AND (${clauses.join(" OR ")})`;
    for (const row of q<any>(sql).all(...args)) intervals.push({ starts_at: row.starts_at, due_at: row.due_at });
  }
  const eventArgs: any[] = [end, start];
  const eventClauses: string[] = [];
  if (roomId) {
    eventClauses.push("room_id = ?");
    eventArgs.push(roomId);
  }
  if (itemIds.length) {
    eventClauses.push(`id IN (SELECT event_id FROM event_equipment WHERE item_id IN (${itemIds.map(() => "?").join(",")}))`);
    eventArgs.push(...itemIds);
  }
  if (eventClauses.length) {
    const rows = q<any>(
      `SELECT starts_at, ends_at AS due_at FROM events WHERE status != 'cancelled' AND starts_at < ? AND ends_at > ? AND (${eventClauses.join(" OR ")})`
    ).all(...eventArgs);
    for (const row of rows) intervals.push({ starts_at: row.starts_at, due_at: row.due_at });
  }
  return intervals;
}

export function alternativeWindows(input: { starts_at: number; due_at: number; itemIds: string[]; roomId: string | null }) {
  const duration = Math.max(15 * 60000, input.due_at - input.starts_at);
  const rangeStart = Math.max(input.starts_at, now() + 15 * 60000);
  const intervals = busyIntervals(rangeStart, rangeStart + 10 * 86400000, input.itemIds, input.roomId);
  const conflictsAt = (start: number) =>
    intervals.some((interval) => interval.starts_at < start + duration && interval.due_at > start);
  const results: { starts_at: number; due_at: number }[] = [];
  const cursor = new Date(rangeStart);
  const roundUpToHalfHour = () => {
    const minutes = cursor.getMinutes();
    if (minutes === 0 || minutes === 30) {
      cursor.setSeconds(0, 0);
      return;
    }
    if (minutes < 30) cursor.setMinutes(30, 0, 0);
    else {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
    }
  };
  roundUpToHalfHour();
  for (let step = 0; step < 10 * 24 * 2 && results.length < 4; step += 1) {
    const start = cursor.getTime();
    const endLimit = new Date(start);
    endLimit.setHours(18, 0, 0, 0);
    const hour = cursor.getHours();
    if (hour >= 8 && hour < 18 && start + duration <= endLimit.getTime() && !conflictsAt(start)) {
      results.push({ starts_at: start, due_at: start + duration });
      cursor.setTime(start + duration);
      roundUpToHalfHour();
      continue;
    }
    cursor.setTime(start + 30 * 60000);
  }
  return results;
}

function scopeClause(ctx: Ctx) {
  if (can(ctx.user, "lending.view_all")) return { sql: "", args: [] as any[] };
  return { sql: " AND l.teacher_id = ?", args: [ctx.user.id] };
}

export function loanList(ctx: Ctx, extra: { sql?: string; args?: any[]; limit?: number; offset?: number } = {}) {
  const scope = scopeClause(ctx);
  const where: string[] = ["1=1"];
  const args: any[] = [];
  const status = ctx.query.get("status");
  if (status) {
    const list = status.split(",").filter(Boolean);
    where.push(`l.status IN (${list.map(() => "?").join(",")})`);
    args.push(...list);
  }
  if (ctx.query.get("mine") === "1") {
    where.push("l.teacher_id = ?");
    args.push(ctx.user.id);
  }
  if (ctx.query.get("room_id")) {
    where.push("l.room_id = ?");
    args.push(ctx.query.get("room_id"));
  }
  if (ctx.query.get("item_id")) {
    where.push("l.id IN (SELECT loan_id FROM loan_items WHERE item_id = ?)");
    args.push(ctx.query.get("item_id"));
  }
  if (ctx.query.get("overdue") === "1") where.push("l.status = 'overdue'");
  if (ctx.query.get("from")) {
    where.push("l.due_at >= ?");
    args.push(parseTs(ctx.query.get("from")));
  }
  if (ctx.query.get("to")) {
    where.push("l.starts_at <= ?");
    args.push(parseTs(ctx.query.get("to")));
  }
  if (extra.sql) where.push(extra.sql);
  if (extra.args) args.push(...extra.args);
  const base = `FROM loans l LEFT JOIN users t ON t.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id
    WHERE ${where.join(" AND ")}${scope.sql}`;
  const total = q<any>(`SELECT count(*) AS c ${base}`).get(...args, ...scope.args)?.c || 0;
  const rows = q<any>(
    `SELECT l.*, t.display_name AS teacher_name, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name,
            (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names,
            (SELECT count(*) FROM loan_items li WHERE li.loan_id = l.id) AS item_count
     ${base} ORDER BY CASE l.status WHEN 'overdue' THEN 0 WHEN 'issued' THEN 1 WHEN 'requested' THEN 2 ELSE 3 END, l.due_at ASC
     LIMIT ? OFFSET ?`
  ).all(...args, ...scope.args, Math.min(200, extra.limit || 100), extra.offset || 0);
  return { loans: rows, total };
}
