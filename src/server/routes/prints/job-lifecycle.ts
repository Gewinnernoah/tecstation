import { audit, can, getSetting, notify, notifyStaff, now, parseJson, q, requirePerm } from "../../db";
import { bad, POST } from "../../http";
import { changed } from "../../realtime";
import { intParam } from "../../domain";
import { parseBuildVolume, printerFitsDims } from "../../model";
import { PRINT_FAILURE_CATEGORIES, PRINT_FAILURE_LABELS } from "../../../shared/domain.js";
import { pickupCode, jobRow, serializeJob, deductFilament, addEvent, applyProgress } from "./shared";

POST(
  "/api/prints/:id/approve",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    if (!["queued", "rejected"].includes(job.status)) throw bad("Dieser Auftrag kann nicht genehmigt werden.", 409);
    const b = await ctx.body();
    const grams = Math.max(1, Math.min(100000, Number(b.grams) || job.grams || 40));
    const material = job.material_id ? q<any>("SELECT * FROM filaments WHERE id = ?").get(job.material_id) : null;
    if (material && material.remaining_g < grams) throw bad(`Nicht genug Filament (${Math.round(material.remaining_g)} g übrig).`, 409, "NOT_ENOUGH_FILAMENT");
    q("UPDATE print_jobs SET status='approved', grams=?, reviewed_by=?, notes=coalesce(?, notes), updated_at=? WHERE id=?").run(
      grams,
      ctx.user.id,
      b.notes || null,
      now(),
      job.id
    );
    addEvent(job.id, "approved", `Freigegeben von ${ctx.user.display_name} · geschätzt ${grams} g`);
    notify({
      userId: job.teacher_id,
      kind: "print.approved",
      title: `Druck ${job.code} freigegeben`,
      body: "Ihr Modell ist in der Druckwarteschlange. Sie werden benachrichtigt, sobald der Druck startet.",
      link: `/prints/${job.id}`,
      level: "success",
    });
    audit(ctx.user.id, "print.approved", "print", job.id, { grams }, ctx.ip);
    changed("prints");
    return ctx.json({ ok: true, job: serializeJob(jobRow(job.id)) });
  },
  { permission: "prints.manage" }
);

POST(
  "/api/prints/:id/reject",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    if (!["queued", "approved"].includes(job.status)) throw bad("Nur wartende Aufträge können abgelehnt werden.", 409, "INVALID_STATE");
    const b = await ctx.body();
    const reason = String(b.reason || "").trim();
    if (!reason) throw bad("Bitte einen Grund angeben.", 400);
    q("UPDATE print_jobs SET status='rejected', fail_reason=?, reviewed_by=?, updated_at=? WHERE id=?").run(reason, ctx.user.id, now(), job.id);
    addEvent(job.id, "rejected", reason);
    notify({ userId: job.teacher_id, kind: "print.rejected", title: `Druck ${job.code} abgelehnt`, body: reason, link: `/prints/${job.id}`, level: "warn" });
    audit(ctx.user.id, "print.rejected", "print", job.id, { reason }, ctx.ip);
    changed("prints");
    return ctx.json({ ok: true });
  },
  { permission: "prints.manage" }
);

POST(
  "/api/prints/:id/start",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    if (!["approved", "queued", "paused"].includes(job.status)) throw bad("Dieser Auftrag kann nicht gestartet werden.", 409);
    const b = await ctx.body();
    const printer = q<any>("SELECT * FROM printers WHERE id = ?").get(b.printer_id);
    if (!printer) throw bad("Bitte einen Drucker wählen.", 400, "PRINTER_REQUIRED");
    if (printer.current_job_id && printer.current_job_id !== job.id) throw bad(`${printer.name} ist bereits beschäftigt.`, 409, "PRINTER_BUSY");
    const dims: any = parseJson(job.dims, null);
    const bed = parseBuildVolume(printer.bed);
    if (dims && !printerFitsDims(dims, bed)) {
      throw bad(
        `Das Modell (${dims.x}×${dims.y}×${dims.z} mm) passt nicht auf ${printer.name}. Bauraum: ${bed.x}×${bed.y}×${bed.z} mm.`,
        422,
        "MODEL_DOES_NOT_FIT",
      );
    }
    const etaMinutes = intParam(b.eta_minutes, Math.max(15, Math.round((job.grams || 40) * 2.2)), 1, 60 * 48);
    const totalLayers = intParam(b.total_layers, job.total_layers || 0, 0, 1000000);
    q(
      "UPDATE print_jobs SET status='printing', printer_id=?, started_at=?, eta_at=?, total_layers=?, progress=0, current_layer=0, pause_reason=NULL, updated_at=? WHERE id=?"
    ).run(printer.id, now(), now() + etaMinutes * 60000, totalLayers, now(), job.id);
    q("UPDATE printers SET current_job_id = ?, status = 'printing', last_seen_at = ? WHERE id = ?").run(job.id, now(), printer.id);
    addEvent(job.id, "printing", `Gestartet auf ${printer.name} · voraussichtlich fertig ${new Date(now() + etaMinutes * 60000).toLocaleTimeString()}`);
    notify({
      userId: job.teacher_id,
      kind: "print.started",
      title: `Druck ${job.code} gestartet`,
      body: `Auf ${printer.name}, voraussichtlich fertig um ${new Date(now() + etaMinutes * 60000).toLocaleTimeString()}.`,
      link: `/prints/${job.id}`,
      level: "info",
    });
    audit(ctx.user.id, "print.started", "print", job.id, { printer: printer.name, etaMinutes }, ctx.ip);
    changed("prints");
    return ctx.json({ ok: true, job: serializeJob(jobRow(job.id)) });
  },
  { permission: "prints.manage" }
);

POST(
  "/api/prints/:id/progress",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    const b = await ctx.body();
    const updated = applyProgress(job, b);
    return ctx.json({ ok: true, job: serializeJob(updated) });
  },
  { permission: "prints.manage" }
);

POST(
  "/api/prints/:id/pause",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    if (job.status !== "printing") throw bad("Nur ein laufender Druck kann pausiert werden.", 409, "INVALID_STATE");
    const b = await ctx.body();
    const reason = String(b.reason || "Pausiert durch das Druckteam").trim();
    q("UPDATE print_jobs SET status='paused', pause_reason=?, updated_at=? WHERE id=?").run(reason, now(), job.id);
    if (job.printer_id) {
      q("UPDATE printers SET current_job_id = NULL, status = 'idle' WHERE id = ? AND current_job_id = ?").run(job.printer_id, job.id);
    }
    addEvent(job.id, "paused", `Pausiert: ${reason}`, job.progress, job.current_layer);
    notify({
      userId: job.teacher_id,
      kind: "print.paused",
      title: `Druck ${job.code} pausiert`,
      body: `${reason}. Das Druckteam startet den Auftrag erneut, sobald es weitergeht.`,
      link: `/prints/${job.id}`,
      level: "info",
      dedupeKey: `print-paused:${job.id}:${Math.floor(now() / 60000)}`,
    });
    audit(ctx.user.id, "print.paused", "print", job.id, { reason }, ctx.ip);
    changed("prints");
    return ctx.json({ ok: true, job: serializeJob(jobRow(job.id)) });
  },
  { permission: "prints.manage" }
);

POST(
  "/api/prints/reorder",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const b = await ctx.body();
    const requested = Array.isArray(b.ids) ? b.ids.map((id: any) => String(id)).filter(Boolean) : [];
    if (!requested.length) throw bad("Keine Aufträge für die Sortierung angegeben.", 400, "NO_IDS");
    const pending = q<any>("SELECT id FROM print_jobs WHERE status IN ('queued','approved')").all().map((row: any) => row.id);
    const present = new Set(pending);
    const ordered = [...new Set(requested.filter((id: string) => present.has(id)))];
    for (const id of pending) if (!ordered.includes(id)) ordered.push(id);
    if (!ordered.length) return ctx.json({ ok: true, ids: [] });
    const ts = now();
    ordered.forEach((id, index) => {
      q("UPDATE print_jobs SET queue_order=?, updated_at=? WHERE id=? AND status IN ('queued','approved')").run(index + 1, ts, id);
    });
    audit(ctx.user.id, "print.reordered", "print", null, { ids: ordered }, ctx.ip);
    changed("prints");
    return ctx.json({ ok: true, ids: ordered });
  },
  { permission: "prints.manage" }
);

POST(
  "/api/prints/:id/complete",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    if (!["printing", "paused"].includes(job.status)) throw bad("Dieser Auftrag wird gerade nicht gedruckt.", 409);
    const b = await ctx.body();
    const reported = Number(b.actual_grams ?? b.grams);
    const usedGrams = Math.max(0, Math.min(100000, Number.isFinite(reported) && reported > 0 ? reported : Number(job.grams) || 0));
    const settings = getSetting("prints");
    const location = String(b.pickup_location || job.pickup_location || settings.pickup_location || "TEC-Raum, Regal A").trim();
    const code = job.pickup_code || pickupCode();
    const ts = now();
    q(
      `UPDATE print_jobs SET status='completed', progress=100, current_layer=total_layers, completed_at=?,
        actual_grams=?, pickup_code=?, pickup_location=?, pause_reason=NULL, updated_at=? WHERE id=?`
    ).run(ts, usedGrams, code, location, ts, job.id);
    deductFilament(job.material_id, usedGrams, { jobId: job.id, kind: "print", userId: ctx.user.id, note: job.code });
    if (job.printer_id) q("UPDATE printers SET current_job_id = NULL, status = 'idle', hours = hours + ? WHERE id = ?").run(usedGrams / 20, job.printer_id);
    addEvent(job.id, "completed", `Druck fertig · ${Math.round(usedGrams)} g verbraucht · Abholcode ${code} (${location})`, 100, job.total_layers || null);
    notify({
      userId: job.teacher_id,
      kind: "print.completed",
      title: `Druck ${job.code} ist fertig`,
      body: `${job.title} ist fertig. Abholcode: ${code} · Abholort: ${location}.`,
      link: `/prints/${job.id}`,
      level: "success",
      dedupeKey: `print-completed:${job.id}`,
    });
    audit(ctx.user.id, "print.completed", "print", job.id, { grams: usedGrams, pickup_code: code, pickup_location: location }, ctx.ip);
    changed("prints");
    return ctx.json({ ok: true, job: serializeJob(jobRow(job.id)), pickup_code: code, pickup_location: location });
  },
  { permission: "prints.manage" }
);

POST(
  "/api/prints/:id/pickup",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    if (job.status !== "completed") throw bad("Dieser Auftrag ist noch nicht abholbereit.", 409, "INVALID_STATE");
    if (job.picked_up_at) return ctx.json({ ok: true, already: true, job: serializeJob(jobRow(job.id)) });
    const b = await ctx.body();
    const entered = String(b.code || "").trim().toUpperCase();
    if (entered && job.pickup_code && entered !== String(job.pickup_code).toUpperCase()) {
      throw bad("Der Abholcode stimmt nicht.", 400, "INVALID_PICKUP_CODE");
    }
    const ts = now();
    q("UPDATE print_jobs SET picked_up_at=?, picked_up_by=?, updated_at=? WHERE id=?").run(ts, ctx.user.id, ts, job.id);
    addEvent(job.id, "picked_up", `Abgeholt von ${ctx.user.display_name}${entered ? ` · Code ${entered}` : ""}`);
    audit(ctx.user.id, "print.picked_up", "print", job.id, { code: job.pickup_code || null }, ctx.ip);
    changed("prints");
    return ctx.json({ ok: true, job: serializeJob(jobRow(job.id)) });
  },
  { permission: "prints.manage" }
);

POST(
  "/api/prints/:id/fail",
  async (ctx) => {
    requirePerm(ctx.user, "prints.request");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    if (job.teacher_id !== ctx.user.id && !can(ctx.user, "prints.manage")) throw bad("Nicht erlaubt.", 403);
    if (!["printing", "paused", "queued", "approved"].includes(job.status)) throw bad("Für diesen Auftrag kann kein Fehler gemeldet werden.", 409);
    const b = await ctx.body();
    const reason = String(b.reason || "Druck fehlgeschlagen, kein Grund angegeben").trim();
    const rawCategory = String(b.category || b.failure_category || "other");
    const category = PRINT_FAILURE_CATEGORIES.includes(rawCategory) ? rawCategory : "other";
    const reported = Number(b.actual_grams ?? b.used_grams);
    const fallbackGrams = Math.round(((Number(job.grams) || 0) * (Number(job.progress) || 0)) / 100);
    const usedGrams = Math.max(0, Math.min(100000, Number.isFinite(reported) && reported >= 0 && b.actual_grams !== undefined ? reported : fallbackGrams));
    const ts = now();
    q(
      "UPDATE print_jobs SET status='failed', fail_reason=?, failure_category=?, actual_grams=?, pause_reason=NULL, completed_at=?, updated_at=? WHERE id=?"
    ).run(reason, category, usedGrams, ts, ts, job.id);
    if (usedGrams > 0) deductFilament(job.material_id, usedGrams, { jobId: job.id, kind: "failed_print", userId: ctx.user.id, note: job.code });
    if (job.printer_id) q("UPDATE printers SET current_job_id = NULL, status = 'idle', hours = hours + ? WHERE id = ?").run(usedGrams / 20, job.printer_id);
    const categoryLabel = (PRINT_FAILURE_LABELS as Record<string, string>)[category] || category;
    addEvent(job.id, "failed", `${categoryLabel}: ${reason}${usedGrams ? ` · ${Math.round(usedGrams)} g verworfen` : ""}`, job.progress, job.current_layer);
    notifyStaff("print.failed", `Druck ${job.code} fehlgeschlagen`, `${job.title} — ${categoryLabel}: ${reason}`, `/prints/${job.id}`, "warn", `print-failed:${job.id}`);
    audit(ctx.user.id, "print.failed", "print", job.id, { reason, category, grams: usedGrams }, ctx.ip);
    changed("prints");
    return ctx.json({ ok: true, category, used_grams: usedGrams, job: serializeJob(jobRow(job.id)) });
  },
  { permission: "prints.request" }
);

POST(
  "/api/prints/:id/retry",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    if (!["failed", "rejected", "completed"].includes(job.status)) throw bad("Dieser Auftrag kann nicht erneut eingereiht werden.", 409);
    q(
      `UPDATE print_jobs SET status='queued', progress=0, current_layer=0, fail_reason=NULL, failure_category=NULL,
        actual_grams=NULL, pickup_code=NULL, pickup_location=NULL, picked_up_at=NULL, picked_up_by=NULL,
        pause_reason=NULL, queue_order=0, printer_id=NULL, started_at=NULL, eta_at=NULL, completed_at=NULL, updated_at=? WHERE id=?`
    ).run(now(), job.id);
    addEvent(job.id, "queued", `Erneut eingereiht von ${ctx.user.display_name}`);
    notify({ role: "staff", kind: "print.requeued", title: `Druck ${job.code} erneut eingereiht`, body: job.title, link: `/prints/${job.id}` });
    changed("prints");
    return ctx.json({ ok: true });
  },
  { permission: "prints.manage" }
);
