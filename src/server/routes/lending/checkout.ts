import { audit, can, getSetting, nextCode, notify, now, q, requirePerm, uid } from "../../db";
import { bad, POST } from "../../http";
import { changed } from "../../realtime";
import { audienceAllows, checkAvailability, ensureTeacherActive, logItemEvent, parseTs, saveImageDataUrl, saveSignature, userName } from "../../domain";
import { isBreakAllowed, nextBreakStart } from "../../time";
import { loanDetail } from "./shared";

POST(
  "/api/lending/loans/:id/issue",
  async (ctx) => {
    requirePerm(ctx.user, "lending.process");
    const loan = q<any>("SELECT * FROM loans WHERE id = ?").get(ctx.params.id);
    if (!loan) throw bad("Ausleihe nicht gefunden.", 404);
    if (!["requested", "approved"].includes(loan.status)) throw bad("Diese Ausleihe kann nicht ausgegeben werden.", 409, "INVALID_STATE");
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

    const nextDue = body.due_at ? parseTs(body.due_at) : loan.due_at;
    if (nextDue <= now()) throw bad("Die Rückgabe muss in der Zukunft liegen.", 400, "INVALID_DUE");
    let signature: string | null = null;
    if (settings.require_signature_issue) {
      signature = await saveSignature(body.signature, `issue-${loan.code}`);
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
      `UPDATE loans SET status = 'issued', issued_at = ?, issued_by = ?, signature_issue = ?, condition_out = ?,
        overrides = ?, due_at = ?, updated_at = ? WHERE id = ?`
    ).run(
      now(),
      ctx.user.id,
      signature,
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
    audit(ctx.user.id, "loan.issued", "loan", loan.id, { items: itemIds, overrides: overrides.length, signature: Boolean(signature), photos: itemResults.reduce((sum, entry) => sum + entry.photos.length, 0) }, ctx.ip);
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

    let signature: string | null = null;
    if (settings.require_signature_return) signature = await saveSignature(body.signature, `return-${loan.code}`);
    const conditionIn = settings.require_condition_on_return ? String(body.condition_in || "") : String(body.condition_in || "good");
    if (settings.require_condition_on_return && !conditionIn) throw bad("Bitte den Zustand dokumentieren.", 400, "MISSING_CONDITION");

    const perItem: any[] = Array.isArray(body.items) ? body.items : [];
    const loanItems = q<any>("SELECT li.*, i.name, i.inv_no FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = ?").all(loan.id);
    for (const [index, li] of loanItems.entries()) {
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
      q("UPDATE loan_items SET returned = 1, condition_in = ?, condition_photos_in = ?, note = coalesce(?, note) WHERE id = ?").run(
        itemCondition,
        JSON.stringify(photos),
        entry?.note || null,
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
        const repairId = uid();
        const repairCode = nextCode("REP", 4);
        q(
          `INSERT INTO repairs (id, code, item_id, loan_id, reported_by, created_at, severity, issue, status, serial, inv_no, photos, cost_cents)
           VALUES (?,?,?,?,?,?,?,?, 'open', (SELECT serial FROM items WHERE id = ?), (SELECT inv_no FROM items WHERE id = ?), ?, 0)`
        ).run(
          repairId,
          repairCode,
          li.item_id,
          loan.id,
          ctx.user.id,
          now(),
          entry?.severity || "minor",
          entry?.note || `Beschädigt zurückgegeben nach Ausleihe ${loan.code}`,
          li.item_id,
          li.item_id,
          JSON.stringify(photos)
        );
        for (const photo of photos) {
          q(
            "INSERT INTO attachments (id, entity_type, entity_id, file, name, mime, kind, size, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
          ).run(uid(), "repair", repairId, photo, photo.split("/").pop() || "Foto", "image/*", "photo", 0, ctx.user.id, now());
        }
        logItemEvent({
          itemId: li.item_id,
          kind: "repair",
          title: `Schaden bei Rückgabe · ${repairCode}`,
          body: entry?.note || `Beschädigt zurückgegeben nach Ausleihe ${loan.code}`,
          photos,
          refType: "repair",
          refId: repairId,
          userId: ctx.user.id,
        });
        notify({
          role: "staff",
          kind: "repair.new",
          title: `Schaden bei Rückgabe: ${li.name}`,
          body: `Ausleihe ${loan.code} · dokumentiert von ${ctx.user.display_name}. Reparaturauftrag wurde angelegt.`,
          level: "warn",
          link: `/inventory/repairs`,
        });
      }
    }

    q(
      `UPDATE loans SET status = 'returned', returned_at = ?, returned_by = ?, signature_return = ?, condition_in = ?,
        overrides = ?, updated_at = ? WHERE id = ?`
    ).run(now(), ctx.user.id, signature, conditionIn, JSON.stringify(overrides), now(), loan.id);
    audit(ctx.user.id, "loan.returned", "loan", loan.id, { condition: conditionIn, signature: Boolean(signature) }, ctx.ip);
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

