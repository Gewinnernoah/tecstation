import { audit, can, getSetting, nextCode, notify, now, q, requirePerm, tx, uid } from "../../db";
import { findScheduleConflicts } from "../../conflicts";
import { bad, GET, HttpError, POST } from "../../http";
import { changed } from "../../realtime";
import { audienceAllows, checkAvailability, ensureTeacherActive, parseTs, refreshOverdueLoans } from "../../domain";
import { findLoanConflicts, loanDetail } from "./shared";
import { zonedParts, zonedTimeToUtc } from "../../time";

const MAX_WEEKS = 26;
const MIN_WEEKS = 2;
const WEEK_MS = 7 * 86400000;

type SeriesInput = {
  settings: any;
  teacherId: string;
  teacher: any;
  itemIds: string[];
  items: any[];
  roomId: string | null;
  weeks: number;
  startsAt: number;
  dueAt: number;
  durationMs: number;
  occurrences: { index: number; starts_at: number; due_at: number }[];
};

type SeriesCheck = {
  ok: boolean;
  occurrences: { index: number; starts_at: number; due_at: number; ok: boolean; conflicts: any[] }[];
  conflicts: any[];
};

function rawItemIds(body: any): string[] {
  const raw = Array.isArray(body?.item_ids)
    ? body.item_ids
    : Array.isArray(body?.items)
      ? body.items
      : typeof body?.item_ids === "string"
        ? body.item_ids.split(",")
        : [];
  return [
    ...new Set<string>(
      raw
        .map((entry: any) => (typeof entry === "string" ? entry : entry?.item_id || entry?.id || ""))
        .map((entry: string) => String(entry).trim())
        .filter(Boolean),
    ),
  ];
}

function finiteTimestamp(value: any): number {
  if (value === undefined || value === null || value === "") return NaN;
  const parsed = parseTs(value, NaN);
  return Number.isFinite(parsed) ? parsed : NaN;
}

/**
 * Build weekly occurrences at the same local wall-clock time in the school
 * timezone. Calendar-day arithmetic keeps the hour stable across DST changes.
 */
function buildOccurrences(firstStart: number, durationMs: number, weeks: number, timezone: string) {
  const startParts = zonedParts(firstStart, timezone);
  const baseDay = Date.UTC(startParts.year, startParts.month - 1, startParts.day);
  const occurrences: { index: number; starts_at: number; due_at: number }[] = [];
  for (let index = 0; index < weeks; index += 1) {
    const day = new Date(baseDay + index * WEEK_MS);
    const startsAt = zonedTimeToUtc(
      day.getUTCFullYear(),
      day.getUTCMonth() + 1,
      day.getUTCDate(),
      startParts.hour,
      startParts.minute,
      timezone,
    );
    occurrences.push({ index: index + 1, starts_at: startsAt, due_at: startsAt + durationMs });
  }
  return occurrences;
}

function resolveSeriesInput(ctx: any, body: any): SeriesInput {
  requirePerm(ctx.user, "lending.request");
  const settings = getSetting("lending");
  const itemIds = rawItemIds(body);
  if (!itemIds.length) throw bad("Bitte mindestens ein Gerät auswählen.", 400, "NO_ITEMS");
  const maxItems = Number(settings.max_items_per_request) || 12;
  if (itemIds.length > maxItems) {
    throw bad(`Es können höchstens ${maxItems} Geräte pro Anfrage reserviert werden.`, 400, "TOO_MANY_ITEMS");
  }

  const weeksValue = Number(body?.weeks);
  if (!Number.isInteger(weeksValue) || weeksValue < MIN_WEEKS || weeksValue > MAX_WEEKS) {
    throw bad(`Eine Serie muss zwischen ${MIN_WEEKS} und ${MAX_WEEKS} wöchentliche Termine enthalten.`, 400, "INVALID_WEEKS");
  }
  const weeks = weeksValue;

  const startsAt = finiteTimestamp(body?.starts_at);
  if (!Number.isFinite(startsAt)) throw bad("Startzeitpunkt fehlt oder ist ungültig.", 400, "INVALID_START");
  let dueAt: number;
  if (body?.due_at !== undefined && body?.due_at !== null && body?.due_at !== "") {
    dueAt = finiteTimestamp(body.due_at);
    if (!Number.isFinite(dueAt)) throw bad("Endzeitpunkt ist ungültig.", 400, "INVALID_WINDOW");
  } else {
    const durationMinutes = Number(body?.duration_minutes ?? settings.default_duration_minutes ?? 90);
    if (!Number.isFinite(durationMinutes) || durationMinutes < 15) {
      throw bad("Die Dauer muss mindestens 15 Minuten betragen.", 400, "INVALID_WINDOW");
    }
    dueAt = startsAt + Math.round(durationMinutes) * 60000;
  }
  if (dueAt <= startsAt) throw bad("Die Rückgabe muss nach der Abholung liegen.", 400, "INVALID_WINDOW");
  const durationMs = dueAt - startsAt;
  if (durationMs > WEEK_MS) {
    throw bad("Ein Serientermin darf höchstens eine Woche dauern.", 400, "INVALID_WINDOW");
  }

  const teacherId = String(body?.teacher_id || ctx.user.id);
  const teacher = ensureTeacherActive(teacherId);
  if (teacherId !== ctx.user.id && !can(ctx.user, "lending.process")) {
    throw bad("Sie können keine Geräte für eine andere Lehrkraft reservieren.", 403, "FORBIDDEN");
  }

  const activeCount = q<any>(
    "SELECT count(*) AS c FROM loans WHERE teacher_id = ? AND status IN ('requested','approved','issued','overdue')",
  ).get(teacherId)?.c || 0;
  const maxOpenLoans = Number(settings.max_active_loans_per_teacher);
  const openLimit = Number.isFinite(maxOpenLoans) ? maxOpenLoans : 15;
  if (activeCount + weeks > openLimit) {
    throw bad(
      `Für diese Lehrkraft ist die maximale Zahl offener Ausleihen erreicht (${openLimit}; bereits ${activeCount} offen, ${weeks} Termine geplant).`,
      409,
      "TOO_MANY_OPEN_LOANS",
    );
  }

  const roomId = body?.room_id ? String(body.room_id) : null;
  if (roomId && !q<any>("SELECT id FROM rooms WHERE id = ? AND archived = 0").get(roomId)) {
    throw bad("Raum nicht gefunden.", 400, "INVALID_ROOM");
  }

  const items = q<any>(`SELECT * FROM items WHERE id IN (${itemIds.map(() => "?").join(",")}) AND archived = 0`).all(...itemIds);
  if (items.length !== itemIds.length) throw bad("Mindestens ein Gerät existiert nicht mehr.", 400, "UNKNOWN_ITEM");
  const blocked = items.filter((item: any) => ["maintenance", "defective"].includes(item.status));
  if (blocked.length) {
    throw bad(`Nicht verfügbar (Wartung/defekt): ${blocked.map((item: any) => item.name).join(", ")}`, 409, "ITEM_UNAVAILABLE");
  }
  const restricted = items.filter((item: any) => !audienceAllows(item, teacher.role));
  if (restricted.length) {
    throw bad(
      `Dieses Gerät ist für die Rolle der ausleihenden Person nicht freigegeben: ${restricted.map((item: any) => item.name).join(", ")}`,
      403,
      "AUDIENCE_RESTRICTED",
    );
  }

  const timezone = String(getSetting("schedule")?.timezone || "Europe/Berlin");
  const occurrences = buildOccurrences(startsAt, durationMs, weeks, timezone);
  const maxAdvanceDays = Number(settings.max_advance_days);
  const advanceDays = Number.isFinite(maxAdvanceDays) ? maxAdvanceDays : 30;
  const horizon = now() + advanceDays * 86400000;
  // The advance limit applies to the first lesson. Later weekly dates of a
  // series may exceed it so a whole teaching block can be booked at once.
  if (occurrences[0].starts_at > horizon) {
    throw bad(
      `Reservierungen sind höchstens ${advanceDays} Tage im Voraus möglich. Der erste Termin liegt außerhalb dieses Zeitraums.`,
      400,
      "TOO_FAR_AHEAD",
    );
  }

  return {
    settings,
    teacherId,
    teacher,
    itemIds,
    items,
    roomId,
    weeks,
    startsAt: occurrences[0].starts_at,
    dueAt: occurrences[0].due_at,
    durationMs,
    occurrences,
  };
}

function conflictsForOccurrence(input: SeriesInput, startsAt: number, dueAt: number): any[] {
  const conflicts: any[] = [];
  const seen = new Set<string>();
  const push = (conflict: any) => {
    const key = `${conflict.kind}:${conflict.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    conflicts.push(conflict);
  };

  for (const conflict of findScheduleConflicts({
    starts_at: startsAt,
    ends_at: dueAt,
    room_id: input.roomId,
    item_ids: input.itemIds,
    check_loans: false,
  })) {
    push(conflict);
  }
  for (const conflict of findLoanConflicts(startsAt, dueAt, input.roomId, input.itemIds, null)) {
    push(conflict);
  }
  // checkAvailability covers borrowed/approved loans; keep it as a safety net
  // for any overlap findLoanConflicts might not describe.
  for (const conflict of checkAvailability(input.itemIds, startsAt, dueAt).conflicts) {
    push({
      kind: "loan",
      id: conflict.loan_id,
      title: `Ausleihe ${conflict.code || ""}`.trim(),
      starts_at: conflict.starts_at,
      ends_at: conflict.due_at,
      detail: `Gerät bereits reserviert: ${conflict.name}.`,
      link: `/loans/${conflict.loan_id}`,
    });
  }
  return conflicts;
}

function evaluateSeries(input: SeriesInput): SeriesCheck {
  const occurrences = input.occurrences.map((occurrence) => {
    const conflicts = conflictsForOccurrence(input, occurrence.starts_at, occurrence.due_at);
    return { ...occurrence, ok: conflicts.length === 0, conflicts };
  });
  const conflicts = occurrences.flatMap((occurrence) =>
    occurrence.conflicts.map((conflict) => ({
      ...conflict,
      occurrence: occurrence.index,
      week: occurrence.index,
      week_starts_at: occurrence.starts_at,
      week_due_at: occurrence.due_at,
    })),
  );
  return { ok: conflicts.length === 0, occurrences, conflicts };
}

function conflictError(check: SeriesCheck): HttpError {
  const blockedWeeks = check.occurrences.filter((occurrence) => !occurrence.ok).map((occurrence) => occurrence.index);
  return new HttpError(
    409,
    `Die Serie hat Konflikte in ${blockedWeeks.length} von ${check.occurrences.length} Terminen (Woche ${blockedWeeks.join(", ")}). Bitte Zeitraum, Raum oder Geräte ändern.`,
    "DOUBLE_BOOKED",
    { conflicts: check.conflicts, occurrences: check.occurrences },
  );
}

function seriesDetail(seriesId: string) {
  const series = q<any>(
    `SELECT s.*, t.display_name AS teacher_name, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name
     FROM loan_series s
     LEFT JOIN users t ON t.id = s.teacher_id
     LEFT JOIN rooms r ON r.id = s.room_id
     WHERE s.id = ?`,
  ).get(seriesId);
  if (!series) return null;
  const loans = q<any>(
    `SELECT l.id, l.code, l.teacher_id, l.status, l.purpose, l.room_id, l.series_id, l.starts_at, l.due_at
     FROM loans l WHERE l.series_id = ? ORDER BY l.starts_at`,
  ).all(seriesId);
  const items = q<any>(
    `SELECT DISTINCT i.id, i.name, i.inv_no
     FROM loans l
     JOIN loan_items li ON li.loan_id = l.id
     JOIN items i ON i.id = li.item_id
     WHERE l.series_id = ?
     ORDER BY i.name`,
  ).all(seriesId);
  return {
    ...series,
    loans,
    items,
    open_count: loans.filter((loan: any) => ["requested", "approved", "issued", "overdue"].includes(loan.status)).length,
  };
}

GET(
  "/api/lending/series",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    refreshOverdueLoans();
    const viewAll = can(ctx.user, "lending.view_all");
    const rows = q<any>(
      `SELECT s.id FROM loan_series s
       WHERE 1=1 ${viewAll ? "" : "AND s.teacher_id = ?"}
       ORDER BY s.starts_at DESC LIMIT 200`,
    ).all(...(viewAll ? [] : [ctx.user.id]));
    const series = rows.map((row: any) => seriesDetail(row.id)).filter(Boolean);
    return ctx.json({ series, total: series.length });
  },
  { permission: "lending.request" },
);

POST(
  "/api/lending/series/check",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const input = resolveSeriesInput(ctx, await ctx.body());
    const check = evaluateSeries(input);
    return ctx.json({
      ok: check.ok,
      weeks: input.weeks,
      teacher_id: input.teacherId,
      item_ids: input.itemIds,
      room_id: input.roomId,
      starts_at: input.startsAt,
      due_at: input.dueAt,
      timezone: String(getSetting("schedule")?.timezone || "Europe/Berlin"),
      occurrences: check.occurrences,
      conflicts: check.conflicts,
    });
  },
  { permission: "lending.request" },
);

POST(
  "/api/lending/series",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const body = await ctx.body();
    const input = resolveSeriesInput(ctx, body);
    const initialCheck = evaluateSeries(input);
    if (!initialCheck.ok) throw conflictError(initialCheck);

    const autoApprove = can(ctx.user, "lending.approve") && body?.auto_approve !== false;
    const needsApproval = Boolean(input.settings.require_approval) && !autoApprove;
    const status = needsApproval ? "requested" : "approved";
    const seriesId = uid();
    const purpose = String(body?.purpose || "").trim() || null;
    const notes = String(body?.notes || "").trim() || null;
    const ts = now();
    const loanIds: string[] = [];

    tx(() => {
      // Re-check inside the transaction so a concurrent request cannot slip in
      // between preview and insert.
      const check = evaluateSeries(input);
      if (!check.ok) throw conflictError(check);
      q(
        `INSERT INTO loan_series (id, teacher_id, requested_by, purpose, room_id, starts_at, due_at, weeks, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        seriesId,
        input.teacherId,
        ctx.user.id,
        purpose,
        input.roomId,
        input.startsAt,
        input.dueAt,
        input.weeks,
        ts,
        ts,
      );
      for (const occurrence of input.occurrences) {
        const loanId = uid();
        loanIds.push(loanId);
        q(
          `INSERT INTO loans (id, code, teacher_id, requested_by, approved_by, status, purpose, room_id, series_id,
             starts_at, due_at, notes, overrides, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?, '[]', ?, ?)`,
        ).run(
          loanId,
          nextCode("L", 4),
          input.teacherId,
          ctx.user.id,
          needsApproval ? null : ctx.user.id,
          status,
          purpose,
          input.roomId,
          seriesId,
          occurrence.starts_at,
          occurrence.due_at,
          notes,
          ts,
          ts,
        );
        for (const itemId of input.itemIds) {
          q("INSERT INTO loan_items (id, loan_id, item_id, returned) VALUES (?,?,?,0)").run(uid(), loanId, itemId);
        }
      }
    });

    audit(
      ctx.user.id,
      "loan.series_created",
      "loan_series",
      seriesId,
      {
        loans: loanIds,
        teacher_id: input.teacherId,
        items: input.itemIds,
        weeks: input.weeks,
        starts_at: input.startsAt,
        due_at: input.dueAt,
        status,
      },
      ctx.ip,
    );
    const dateLabel = (value: number) => new Date(value).toLocaleDateString("de-DE");
    if (needsApproval) {
      notify({
        role: "staff",
        kind: "loan.series_request",
        title: `Neue Serienbuchung: ${input.weeks} Termine`,
        body: `${input.teacher.display_name} · ab ${dateLabel(input.startsAt)} · ${input.items.map((item: any) => item.name).slice(0, 2).join(", ")}${input.items.length > 2 ? ` +${input.items.length - 2}` : ""}`,
        link: "/lending?tab=requests",
        level: "info",
        dedupeKey: `loan-series-request:${seriesId}`,
      });
      notify({
        userId: input.teacherId,
        kind: "loan.series_requested",
        title: `Serienbuchung eingegangen (${input.weeks} Termine)`,
        body: `Ihre wöchentliche Buchung ab ${dateLabel(input.startsAt)} wartet auf die Freigabe durch das Ausleihteam.`,
        link: "/loans",
        dedupeKey: `loan-series-received:${seriesId}`,
      });
    } else {
      notify({
        userId: input.teacherId,
        kind: "loan.series_approved",
        title: `Serienbuchung bestätigt (${input.weeks} Termine)`,
        body: `Wöchentlich ab ${dateLabel(input.startsAt)}. Die einzelnen Termine stehen unter „Meine Ausleihen“.`,
        link: "/loans",
        level: "success",
        dedupeKey: `loan-series-approved:${seriesId}`,
      });
    }
    changed("loans");
    const series = seriesDetail(seriesId);
    const loans = loanIds.map((loanId) => loanDetail(loanId));
    return ctx.json({ ok: true, series, loans, count: loanIds.length }, 201);
  },
  { permission: "lending.request" },
);

POST(
  "/api/lending/series/:id/cancel",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const series = q<any>("SELECT * FROM loan_series WHERE id = ?").get(ctx.params.id);
    if (!series) throw bad("Serienbuchung nicht gefunden.", 404, "NOT_FOUND");
    const own = series.teacher_id === ctx.user.id;
    const canProcess = can(ctx.user, "lending.process");
    const settings = getSetting("lending");
    if (!canProcess) {
      if (!own) throw bad("Sie können diese Serienbuchung nicht stornieren.", 403, "FORBIDDEN");
      if (!settings.allow_teacher_cancel) {
        throw bad("Lehrkräfte dürfen eigene Serienbuchungen nicht selbst stornieren.", 403, "FORBIDDEN");
      }
    }
    const body = await ctx.body();
    const reason = String(body?.reason || "").trim();
    if (reason.length < 3) {
      throw bad("Bitte einen Grund für die Stornierung angeben (mindestens 3 Zeichen).", 400, "REASON_REQUIRED");
    }
    if (reason.length > 500) throw bad("Der Stornierungsgrund darf höchstens 500 Zeichen lang sein.", 400, "REASON_TOO_LONG");
    const loans = q<any>("SELECT id, status FROM loans WHERE series_id = ?").all(series.id);
    if (loans.some((loan: any) => ["issued", "overdue"].includes(loan.status))) {
      throw bad("Die Serie enthält bereits ausgegebene Geräte. Bitte die Rückgabe an der Theke bearbeiten.", 409, "SERIES_IN_PROGRESS");
    }
    const open = loans.filter((loan: any) => ["requested", "approved"].includes(loan.status));
    if (!open.length) throw bad("Die Serienbuchung enthält keine offenen Termine mehr.", 409, "NO_OPEN_OCCURRENCES");
    const ts = now();
    tx(() => {
      for (const loan of open) {
        q(
          "UPDATE loans SET status = 'cancelled', cancel_reason = ?, cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ? AND status IN ('requested','approved')",
        ).run(reason, ctx.user.id, ts, ts, loan.id);
      }
      q("UPDATE loan_series SET updated_at = ? WHERE id = ?").run(ts, series.id);
    });
    audit(ctx.user.id, "loan.series_cancelled", "loan_series", series.id, { loans: open.map((loan: any) => loan.id), reason }, ctx.ip);
    if (series.teacher_id !== ctx.user.id) {
      notify({
        userId: series.teacher_id,
        kind: "loan.series_cancelled",
        title: "Serienbuchung storniert",
        body: `Ihre Serienbuchung wurde storniert. Grund: ${reason}`,
        link: "/loans",
        level: "warn",
      });
    }
    changed("loans");
    return ctx.json({ ok: true, cancelled: open.length, series: seriesDetail(series.id) });
  },
  { permission: "lending.request" },
);
