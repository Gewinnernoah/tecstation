import { audit, can, getSetting, nextCode, notify, now, q, requirePerm, uid } from "../../db";
import { bad, POST } from "../../http";
import { changed } from "../../realtime";
import { audienceAllows, checkAvailability, ensureTeacherActive, logItemEvent, parseTs, saveImageDataUrl, userName, validateSignature } from "../../domain";
import { autoReturnDueInfo, isBreakAllowed, nextBreakStart } from "../../time";
import { LOAN_STATUS_LABELS } from "../../../shared/domain.js";
import { loanDetail } from "./shared";

/** Create a repair record and notify the team when a device comes back damaged. */
function recordDamage(input: {
  loan: any;
  itemId: string;
  itemName: string;
  issue: string;
  photos: string[];
  severity?: string;
  userId: string;
  actorName: string;
}) {
  const repairId = uid();
  const repairCode = nextCode("REP", 4);
  q(
    `INSERT INTO repairs (id, code, item_id, loan_id, reported_by, created_at, severity, issue, status, serial, inv_no, photos, cost_cents)
     VALUES (?,?,?,?,?,?,?,?, 'open', (SELECT serial FROM items WHERE id = ?), (SELECT inv_no FROM items WHERE id = ?), ?, 0)`
  ).run(
    repairId,
    repairCode,
    input.itemId,
    input.loan.id,
    input.userId,
    now(),
    ["minor", "major", "critical"].includes(String(input.severity)) ? String(input.severity) : "minor",
    input.issue,
    input.itemId,
    input.itemId,
    JSON.stringify(input.photos)
  );
  for (const photo of input.photos) {
    q(
      "INSERT INTO attachments (id, entity_type, entity_id, file, name, mime, kind, size, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).run(uid(), "repair", repairId, photo, photo.split("/").pop() || "Foto", "image/*", "photo", 0, input.userId, now());
  }
  logItemEvent({
    itemId: input.itemId,
    kind: "repair",
    title: `Schaden bei Rückgabe · ${repairCode}`,
    body: input.issue,
    photos: input.photos,
    refType: "repair",
    refId: repairId,
    userId: input.userId,
  });
  notify({
    role: "staff",
    kind: "repair.new",
    title: `Schaden bei Rückgabe: ${input.itemName}`,
    body: `Ausleihe ${input.loan.code} · dokumentiert von ${input.actorName}. Reparaturauftrag wurde angelegt.`,
    level: "warn",
    link: `/inventory/repairs`,
  });
  return repairId;
}

POST(
  "/api/lending/loans/:id/issue",
  async (ctx) => {
    requirePerm(ctx.user, "lending.process");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404);
    if (!["requested", "approved"].includes(loan.status)) {
      const statusLabel = (LOAN_STATUS_LABELS as Record<string, string>)[loan.status] || loan.status;
      const hints: Record<string, string> = {
        issued: "Die Geräte sind bereits ausgegeben. Nutzen Sie die Rückgabe, sobald sie zurückkommen.",
        overdue: "Die Geräte sind bereits ausgegeben und die Rückgabe ist überfällig. Bitte die Rückgabe bearbeiten.",
        returned: "Die Ausleihe wurde bereits vollständig zurückgegeben. Für eine erneute Ausgabe legen Sie bitte eine neue Reservierung an.",
        cancelled: "Die Reservierung wurde storniert. Bitte legen Sie eine neue Reservierung an.",
        rejected: "Die Reservierung wurde abgelehnt. Bitte legen Sie eine neue Reservierung an.",
      };
      const hint = hints[loan.status] || "Nur angefragte oder genehmigte Reservierungen können ausgegeben werden.";
      throw bad(
        `Ausleihe ${loan.code} kann nicht ausgegeben werden (Status: ${statusLabel}). ${hint}`,
        409,
        "INVALID_STATE",
        { loan_id: loan.id, loan_code: loan.code, status: loan.status, status_label: statusLabel, hint }
      );
    }
    const settings = getSetting("lending");
    const schedule = getSetting("schedule");
    const body = await ctx.body();
    const overrides: any[] = [];

    const inBreak = isBreakAllowed(schedule, now());
    if (!inBreak && schedule.pickup_in_breaks_only) {
      if (!can(ctx.user, "lending.override_break")) {
        const next = nextBreakStart(schedule, now());
        throw bad(
          `Eine Übergabe ist nur in den Pausen erlaubt. Nächste Pause: ${next ? new Date(next).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "heute keine mehr"}.`,
          409,
          "OUTSIDE_BREAK"
        );
      }
      const reason = String(body.override_reason || "").trim();
      if (!reason) throw bad("Diese Übergabe liegt außerhalb der Pausenzeit. Bitte einen Ausnahmegrund angeben.", 400, "OVERRIDE_REASON_REQUIRED");
      overrides.push({ type: "break", reason, by: ctx.user.id, by_name: ctx.user.display_name, at: now() });
    }

    // Return time: an explicit request value wins. Otherwise an existing
    // future due date (from a reservation or automatic creation) stays, and a
    // stale due date is replaced by the automatic rule (next big break or
    // following day).
    const autoDue = autoReturnDueInfo(now(), schedule);
    const nextDue = body.due_at ? parseTs(body.due_at) : loan.due_at > now() ? loan.due_at : autoDue.due_at;
    if (nextDue <= now()) throw bad("Die Rückgabe muss in der Zukunft liegen.", 400, "INVALID_DUE");
    let signatureConfirmed = false;
    if (settings.require_signature_issue) {
      validateSignature(body.signature);
      signatureConfirmed = true;
    }
    const itemIds = q<any>("SELECT item_id FROM loan_items WHERE loan_id = ?").all(loan.id).map((r: any) => r.item_id);
    const borrower = ensureTeacherActive(loan.teacher_id);
    const restricted = q<any>(`SELECT name, audience FROM items WHERE id IN (${itemIds.map(() => "?").join(",")})`)
      .all(...itemIds)
      .filter((i: any) => !audienceAllows(i, borrower.role));
    if (restricted.length) {
      throw bad(
        `Diese Geräte sind für die Rolle der ausleihenden Person nicht freigegeben: ${restricted.map((i: any) => i.name).join(", ")}`,
        403,
        "AUDIENCE_RESTRICTED"
      );
    }
    const conflict = checkAvailability(itemIds, now(), nextDue, loan.id);
    if (!conflict.ok) {
      throw bad(`Überschneidung mit einer anderen Ausleihe: ${conflict.conflicts.map((c: any) => `${c.name} ${c.code}`).join(", ")}`, 409, "DOUBLE_BOOKED");
    }
    const perItemInput: any[] = Array.isArray(body.items) ? body.items : [];
    const loanItems = q<any>(
      "SELECT li.id AS loan_item_id, li.item_id, i.name, i.inv_no FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = ?"
    ).all(loan.id);
    const fallbackCondition = ["new", "good", "used", "worn"].includes(String(body.condition_out))
      ? String(body.condition_out)
      : "good";
    const itemResults: { itemId: string; condition: string; photos: string[] }[] = [];
    for (const [index, li] of loanItems.entries()) {
      const entry = perItemInput.find((p: any) => p.loan_item_id === li.loan_item_id || p.item_id === li.item_id);
      const condition = ["new", "good", "used", "worn"].includes(String(entry?.condition))
        ? String(entry.condition)
        : fallbackCondition;
      const photos: string[] = [];
      for (const [photoIndex, dataUrl] of (Array.isArray(entry?.photos) ? entry.photos : []).slice(0, 4).entries()) {
        const saved = await saveImageDataUrl(dataUrl, "loans", `out-${loan.code}-${index}-${photoIndex}`);
        photos.push(saved.file);
      }
      q("UPDATE loan_items SET condition_out = ?, condition_photos_out = ? WHERE id = ?").run(
        condition,
        JSON.stringify(photos),
        li.loan_item_id
      );
      itemResults.push({ itemId: li.item_id, condition, photos });
      logItemEvent({
        itemId: li.item_id,
        kind: "loan_out",
        title: `Ausgegeben · ${loan.code}`,
        body: `Zustand bei Übergabe: ${condition} · ${borrower.display_name}`,
        photos,
        refType: "loan",
        refId: loan.id,
        userId: ctx.user.id,
      });
    }
    const conditionOut = body.condition_out
      ? fallbackCondition
      : itemResults.some((entry) => entry.condition === "worn")
        ? "worn"
        : itemResults.some((entry) => entry.condition === "used")
          ? "used"
          : itemResults.length && itemResults.every((entry) => entry.condition === "new")
            ? "new"
            : "good";
    q(
      `UPDATE loans SET status = 'issued', issued_at = ?, issued_by = ?, signature_issue = NULL, condition_out = ?,
        overrides = ?, due_at = ?, updated_at = ? WHERE id = ?`
    ).run(
      now(),
      ctx.user.id,
      conditionOut,
      JSON.stringify(overrides),
      nextDue,
      now(),
      loan.id
    );
    for (const result of itemResults) {
      q(
        "UPDATE items SET status = 'borrowed', condition = CASE WHEN ? IN ('new','good','used','worn') THEN ? ELSE condition END, updated_at = ? WHERE id = ? AND status = 'available'"
      ).run(result.condition, result.condition, now(), result.itemId);
    }
    audit(ctx.user.id, "loan.issued", "loan", loan.id, { items: itemIds, overrides: overrides.length, signature: signatureConfirmed, photos: itemResults.reduce((sum, entry) => sum + entry.photos.length, 0) }, ctx.ip);
    notify({
      userId: loan.teacher_id,
      kind: "loan.issued",
      title: "Geräte ausgegeben",
      body: `Rückgabe bis ${new Date(nextDue).toLocaleString("de-DE")}. Alle Geräte stehen auf Ihrem Beleg.`,
      link: `/loans/${loan.id}`,
      level: "success",
      dedupeKey: `loan-issued:${loan.id}`,
    });
    notify({
      role: "staff",
      kind: "loan.issued",
      title: `${userName(loan.teacher_id)} hat ${itemIds.length} Gerät(e) abgeholt`,
      body: `Bearbeitet von ${ctx.user.display_name}${overrides.length ? " (Ausnahme außerhalb der Pause)" : ""}.`,
      link: `/loans/${loan.id}`,
      dedupeKey: `loan-issued-staff:${loan.id}`,
    });
    changed("loans");
    changed("inventory");
    return ctx.json({ ok: true, loan: loanDetail(loan.id) });
  },
  { permission: "lending.process" }
);

POST(
  "/api/lending/loans/:id/return",
  async (ctx) => {
    requirePerm(ctx.user, "lending.return");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404);
    if (!["issued", "overdue"].includes(loan.status)) throw bad("Nur ausgegebene Geräte können zurückgegeben werden.", 409, "INVALID_STATE");
    const settings = getSetting("lending");
    const schedule = getSetting("schedule");
    const body = await ctx.body();

    const overrides = JSON.parse(loan.overrides || "[]");
    if (!isBreakAllowed(schedule, now()) && schedule.pickup_in_breaks_only) {
      if (!can(ctx.user, "lending.override_break")) {
        throw bad("Rückgaben werden nur in den Pausen bearbeitet. Bitte in der nächsten Pause wiederkommen.", 409, "OUTSIDE_BREAK");
      }
      const reason = String(body.override_reason || "").trim();
      if (!reason) throw bad("Für eine Rückgabe außerhalb der Pausenzeit ist ein Grund erforderlich.", 400, "OVERRIDE_REASON_REQUIRED");
      overrides.push({ type: "break-return", reason, by: ctx.user.id, by_name: ctx.user.display_name, at: now() });
    }

    let signatureConfirmed = false;
    if (settings.require_signature_return) {
      validateSignature(body.signature);
      signatureConfirmed = true;
    }
    const conditionIn = settings.require_condition_on_return ? String(body.condition_in || "") : String(body.condition_in || "good");
    if (settings.require_condition_on_return && !conditionIn) throw bad("Bitte den Zustand dokumentieren.", 400, "MISSING_CONDITION");

    const perItem: any[] = Array.isArray(body.items) ? body.items : [];
    const loanItems = q<any>("SELECT li.*, i.name, i.inv_no FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = ?").all(loan.id);
    for (const [index, li] of loanItems.entries()) {
      if (li.returned) continue;
      const entry = perItem.find((p) => p.loan_item_id === li.id || p.item_id === li.item_id);
      const allowedConditions = ["new", "good", "used", "worn", "damaged"];
      const itemCondition = allowedConditions.includes(String(entry?.condition))
        ? String(entry.condition)
        : allowedConditions.includes(conditionIn)
          ? conditionIn
          : "good";
      const photos: string[] = [];
      for (const [photoIndex, dataUrl] of (Array.isArray(entry?.photos) ? entry.photos : []).slice(0, 4).entries()) {
        const saved = await saveImageDataUrl(dataUrl, "loans", `in-${loan.code}-${index}-${photoIndex}`);
        photos.push(saved.file);
      }
      q("UPDATE loan_items SET returned = 1, condition_in = ?, condition_photos_in = ?, note = coalesce(?, note), return_confirmed_at = ?, return_confirmed_by = ? WHERE id = ?").run(
        itemCondition,
        JSON.stringify(photos),
        entry?.note || null,
        now(),
        ctx.user.id,
        li.id
      );
      let status = "available";
      if (itemCondition === "damaged") status = "defective";
      if (entry?.status && ["available", "maintenance", "defective", "internal"].includes(entry.status)) status = entry.status;
      q("UPDATE items SET status = ?, condition = CASE WHEN ? = 'damaged' THEN 'damaged' ELSE condition END, updated_at = ? WHERE id = ?").run(
        status,
        itemCondition,
        now(),
        li.item_id
      );
      logItemEvent({
        itemId: li.item_id,
        kind: "loan_in",
        title: `Zurückgegeben · ${loan.code}`,
        body: `Zustand bei Rückgabe: ${itemCondition}${entry?.note ? ` · ${entry.note}` : ""}`,
        photos,
        refType: "loan",
        refId: loan.id,
        userId: ctx.user.id,
      });
      if (itemCondition === "damaged" && !entry?.repair_id) {
        recordDamage({
          loan,
          itemId: li.item_id,
          itemName: li.name,
          issue: entry?.note || `Beschädigt zurückgegeben nach Ausleihe ${loan.code}`,
          photos,
          severity: entry?.severity,
          userId: ctx.user.id,
          actorName: ctx.user.display_name,
        });
      }
    }

    q(
      `UPDATE loans SET status = 'returned', returned_at = ?, returned_by = ?, signature_return = NULL, condition_in = ?,
        overrides = ?, updated_at = ? WHERE id = ?`
    ).run(now(), ctx.user.id, conditionIn, JSON.stringify(overrides), now(), loan.id);
    audit(ctx.user.id, "loan.returned", "loan", loan.id, { condition: conditionIn, signature: signatureConfirmed }, ctx.ip);
    notify({
      userId: loan.teacher_id,
      kind: "loan.returned",
      title: "Rückgabe abgeschlossen",
      body: `Vielen Dank – ${loan.code} wurde von ${ctx.user.display_name} zurückgenommen.`,
      link: `/loans/${loan.id}`,
      dedupeKey: `loan-returned:${loan.id}`,
    });
    changed("loans");
    changed("inventory");
    return ctx.json({ ok: true, loan: loanDetail(loan.id) });
  },
  { permission: "lending.return" }
);

POST(
  "/api/lending/loans/:id/items/:loanItemId/return-request",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404, "NOT_FOUND");
    if (loan.teacher_id !== ctx.user.id) throw bad("Rückgaben können nur für eigene Ausleihen gemeldet werden.", 403, "FORBIDDEN");
    if (!["issued", "overdue"].includes(loan.status)) {
      throw bad("Rückgaben können nur für ausgegebene Geräte gemeldet werden.", 409, "INVALID_STATE");
    }
    const item = q<any>(
      "SELECT li.*, i.name AS item_name FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.id = ? AND li.loan_id = ?"
    ).get(ctx.params.loanItemId, loan.id);
    if (!item) throw bad("Dieses Gerät gehört nicht zu dieser Ausleihe.", 404, "NOT_FOUND");
    if (item.returned) throw bad("Dieses Gerät wurde bereits zurückgegeben.", 409, "ALREADY_RETURNED");
    if (item.return_requested_at && !item.return_confirmed_at) {
      throw bad("Für dieses Gerät liegt bereits eine Rückgabemeldung vor.", 409, "RETURN_PENDING");
    }
    const body = await ctx.body();
    const note = String(body.note || "").trim().slice(0, 500) || null;
    const ts = now();
    q(
      "UPDATE loan_items SET return_requested_at = ?, return_requested_by = ?, return_request_note = ?, return_confirmed_at = NULL, return_confirmed_by = NULL WHERE id = ?"
    ).run(ts, ctx.user.id, note, item.id);
    audit(ctx.user.id, "loan.return_requested", "loan", loan.id, { loan_item_id: item.id, item_id: item.item_id, note }, ctx.ip);
    notify({
      role: "staff",
      kind: "loan.return_requested",
      title: `Rückgabe gemeldet: ${item.item_name}`,
      body: `${ctx.user.display_name} · Ausleihe ${loan.code}${note ? ` · ${note}` : ""}`,
      link: `/loans/${loan.id}`,
      level: "info",
      dedupeKey: `loan-item-return:${item.id}`,
    });
    changed("loans");
    return ctx.json({ ok: true, loan: loanDetail(loan.id) });
  },
  { permission: "lending.request" }
);

POST(
  "/api/lending/loans/:id/items/:loanItemId/return-confirm",
  async (ctx) => {
    requirePerm(ctx.user, "lending.return");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404, "NOT_FOUND");
    if (!["issued", "overdue"].includes(loan.status)) {
      const statusLabel = (LOAN_STATUS_LABELS as Record<string, string>)[loan.status] || loan.status;
      throw bad(
        `Für Ausleihe ${loan.code} ist keine Rückgabe mehr möglich (Status: ${statusLabel}).`,
        409,
        "INVALID_STATE",
        { loan_id: loan.id, loan_code: loan.code, status: loan.status, status_label: statusLabel }
      );
    }
    const item = q<any>(
      "SELECT li.*, i.name AS item_name FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.id = ? AND li.loan_id = ?"
    ).get(ctx.params.loanItemId, loan.id);
    if (!item) throw bad("Dieses Gerät gehört nicht zu dieser Ausleihe.", 404, "NOT_FOUND");
    if (item.returned) throw bad("Dieses Gerät wurde bereits zurückgegeben.", 409, "ALREADY_RETURNED");
    if (!item.return_requested_at || item.return_confirmed_at) {
      throw bad("Für dieses Gerät liegt keine offene Rückgabemeldung vor.", 409, "NO_RETURN_REQUEST");
    }
    const body = await ctx.body();
    const settings = getSetting("lending");
    const allowedConditions = ["new", "good", "used", "worn", "damaged"];
    if (settings.require_condition_on_return && !allowedConditions.includes(String(body.condition_in))) {
      throw bad("Bitte den Zustand dokumentieren.", 400, "MISSING_CONDITION");
    }
    const condition = allowedConditions.includes(String(body.condition_in)) ? String(body.condition_in) : "good";
    const note = String(body.note || "").trim().slice(0, 500) || item.return_request_note || null;
    const ts = now();
    q(
      "UPDATE loan_items SET returned = 1, condition_in = ?, note = coalesce(?, note), return_confirmed_at = ?, return_confirmed_by = ? WHERE id = ?"
    ).run(condition, note, ts, ctx.user.id, item.id);
    let status = condition === "damaged" ? "defective" : "available";
    if (["available", "maintenance", "defective", "internal"].includes(String(body.status))) status = String(body.status);
    q(
      "UPDATE items SET status = ?, condition = CASE WHEN ? = 'damaged' THEN 'damaged' ELSE condition END, updated_at = ? WHERE id = ?"
    ).run(status, condition, ts, item.item_id);
    logItemEvent({
      itemId: item.item_id,
      kind: "loan_in",
      title: `Zurückgegeben · ${loan.code}`,
      body: `Zustand bei Rückgabe: ${condition} · bestätigt von ${ctx.user.display_name}${note ? ` · ${note}` : ""}`,
      photos: [],
      refType: "loan",
      refId: loan.id,
      userId: ctx.user.id,
    });
    if (condition === "damaged") {
      recordDamage({
        loan,
        itemId: item.item_id,
        itemName: item.item_name,
        issue: note || `Beschädigt zurückgegeben nach Ausleihe ${loan.code}`,
        photos: [],
        severity: body.severity,
        userId: ctx.user.id,
        actorName: ctx.user.display_name,
      });
    }
    const remaining = q<any>("SELECT count(*) AS c FROM loan_items WHERE loan_id = ? AND returned = 0").get(loan.id)?.c || 0;
    const completed = remaining === 0;
    if (completed) {
      const overall =
        q<any>(
          "SELECT condition_in FROM loan_items WHERE loan_id = ? AND condition_in IS NOT NULL ORDER BY CASE condition_in WHEN 'damaged' THEN 0 WHEN 'worn' THEN 1 WHEN 'used' THEN 2 WHEN 'good' THEN 3 WHEN 'new' THEN 4 ELSE 5 END LIMIT 1"
        ).get(loan.id)?.condition_in || condition;
      q(
        "UPDATE loans SET status = 'returned', returned_at = ?, returned_by = ?, signature_return = NULL, condition_in = ?, updated_at = ? WHERE id = ?"
      ).run(ts, ctx.user.id, overall, ts, loan.id);
    }
    audit(ctx.user.id, "loan.item_confirmed", "loan", loan.id, {
      loan_item_id: item.id,
      item_id: item.item_id,
      condition,
      note,
      loan_completed: completed,
    }, ctx.ip);
    notify({
      userId: loan.teacher_id,
      kind: "loan.item_returned",
      title: completed ? `Rückgabe abgeschlossen: ${loan.code}` : `Gerät zurückgenommen: ${item.item_name}`,
      body: completed
        ? `Alle Geräte der Ausleihe ${loan.code} wurden von ${ctx.user.display_name} als zurückgegeben bestätigt.`
        : `${item.item_name} wurde von ${ctx.user.display_name} als zurückgegeben bestätigt. Die Ausleihe ${loan.code} läuft für die übrigen Geräte weiter.`,
      link: `/loans/${loan.id}`,
      level: "success",
      dedupeKey: `loan-item-confirmed:${item.id}`,
    });
    changed("loans");
    changed("inventory");
    return ctx.json({ ok: true, loan: loanDetail(loan.id) });
  },
  { permission: "lending.return" }
);

POST(
  "/api/lending/loans/:id/notes",
  async (ctx) => {
    requirePerm(ctx.user, "lending.request");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404);
    if (!can(ctx.user, "lending.view_all") && loan.teacher_id !== ctx.user.id) throw bad("Dies ist nicht Ihre Ausleihe.", 403);
    const body = await ctx.body();
    const text = String(body.body || "").trim();
    if (!text) throw bad("Der Kommentar darf nicht leer sein.", 400);
    q("INSERT INTO comments (id, entity_type, entity_id, author_id, body, internal, created_at) VALUES (?,?,?,?,?,?,?)").run(
      uid(),
      "loan",
      loan.id,
      ctx.user.id,
      text,
      body.internal ? 1 : 0,
      now()
    );
    return ctx.json({ ok: true });
  },
  { permission: "lending.request" }
);

