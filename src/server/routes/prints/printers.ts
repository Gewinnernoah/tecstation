import { createHash, randomBytes } from "node:crypto";
import { audit, now, q, requirePerm, uid } from "../../db";
import { bad, GET, PATCH, POST, DEL } from "../../http";
import { changed } from "../../realtime";
import { intParam } from "../../domain";
import { parseBuildVolume } from "../../model";
import { serializePrinter, applyProgress } from "./shared";

GET(
  "/api/printers",
  async (ctx) => {
    requirePerm(ctx.user, "prints.manage");
    const printers = q<any>(
      `SELECT pr.*, p.code AS job_code, p.title AS job_title, p.progress AS job_progress
       FROM printers pr LEFT JOIN print_jobs p ON p.id = pr.current_job_id ORDER BY pr.name`
    ).all().map(serializePrinter);
    return ctx.json({ printers });
  },
  { permission: "prints.manage" }
);

POST(
  "/api/printers",
  async (ctx) => {
    requirePerm(ctx.user, "prints.configure");
    const b = await ctx.body();
    if (!String(b.name || "").trim()) throw bad("Bitte einen Druckernamen eingeben.", 400);
    const id = uid();
    const token = randomBytes(24).toString("hex");
    const bed = parseBuildVolume(b.bed);
    q(
      `INSERT INTO printers (id, name, model, status, nozzle, bed, hours, api_token, notes, maintenance_interval_hours, cleaning_interval_hours, last_maintenance_hours, created_at)
       VALUES (?,?,?,?,?,?,0,?,?,?,?,0,?)`
    ).run(
      id,
      String(b.name).trim(),
      String(b.model || "").trim() || null,
      "idle",
      Number(b.nozzle) || 0.4,
      `${bed.x}x${bed.y}x${bed.z}`,
      createHash("sha256").update(token).digest("hex"),
      String(b.notes || ""),
      intParam(b.maintenance_interval_hours, 200, 1, 100000),
      intParam(b.cleaning_interval_hours, 50, 1, 100000),
      now()
    );
    audit(ctx.user.id, "printer.created", "printer", id, { name: b.name }, ctx.ip);
    return ctx.json({ ok: true, id, token, note: "Token jetzt speichern — er wird nur einmal angezeigt." }, 201);
  },
  { permission: "prints.configure" }
);

PATCH(
  "/api/printers/:id",
  async (ctx) => {
    requirePerm(ctx.user, "prints.configure");
    const printer = q<any>("SELECT * FROM printers WHERE id = ?").get(ctx.params.id);
    if (!printer) throw bad("Drucker nicht gefunden.", 404);
    const b = await ctx.body();
    const name = b.name === undefined ? printer.name : String(b.name || "").trim();
    if (!name) throw bad("Bitte einen Druckernamen eingeben.", 400, "INVALID_NAME");
    const bed = b.bed === undefined ? printer.bed : (() => {
      const parsed = parseBuildVolume(b.bed);
      return `${parsed.x}x${parsed.y}x${parsed.z}`;
    })();
    const nozzle = b.nozzle === undefined ? printer.nozzle : Number(b.nozzle);
    q(
      `UPDATE printers SET name=?, model=?, status=?, nozzle=?, bed=?, notes=?, maintenance_interval_hours=?, cleaning_interval_hours=? WHERE id=?`
    ).run(
      name,
      b.model ?? printer.model,
      ["idle", "printing", "maintenance", "offline"].includes(b.status) ? b.status : printer.status,
      Number.isFinite(nozzle) ? Math.max(0.1, Math.min(2, nozzle)) : printer.nozzle,
      bed,
      b.notes ?? printer.notes,
      b.maintenance_interval_hours === undefined
        ? printer.maintenance_interval_hours
        : intParam(b.maintenance_interval_hours, printer.maintenance_interval_hours || 200, 1, 100000),
      b.cleaning_interval_hours === undefined
        ? printer.cleaning_interval_hours
        : intParam(b.cleaning_interval_hours, printer.cleaning_interval_hours || 50, 1, 100000),
      printer.id
    );
    const updated = q<any>("SELECT * FROM printers WHERE id = ?").get(printer.id);
    return ctx.json({ ok: true, printer: serializePrinter(updated) });
  },
  { permission: "prints.configure" }
);

POST(
  "/api/printers/:id/maintenance",
  async (ctx) => {
    requirePerm(ctx.user, "prints.configure");
    const printer = q<any>("SELECT * FROM printers WHERE id = ?").get(ctx.params.id);
    if (!printer) throw bad("Drucker nicht gefunden.", 404);
    const b = await ctx.body();
    const type = ["maintenance", "cleaning", "nozzle", "all"].includes(b.type) ? b.type : "maintenance";
    const ts = now();
    if (type === "cleaning" || type === "all") {
      q("UPDATE printers SET last_cleaned_at=? WHERE id=?").run(ts, printer.id);
    }
    if (type === "maintenance" || type === "nozzle" || type === "all") {
      q("UPDATE printers SET last_maintenance_at=?, last_maintenance_hours=? WHERE id=?").run(ts, Number(printer.hours) || 0, printer.id);
    }
    if (type === "nozzle" || type === "all") {
      q("UPDATE printers SET nozzle_changed_at=? WHERE id=?").run(ts, printer.id);
    }
    const notes = String(b.notes || "").trim();
    audit(ctx.user.id, "printer.maintenance", "printer", printer.id, { type, notes }, ctx.ip);
    changed("prints");
    const updated = q<any>("SELECT * FROM printers WHERE id = ?").get(printer.id);
    return ctx.json({ ok: true, type, printer: serializePrinter(updated) });
  },
  { permission: "prints.configure" }
);

POST(
  "/api/printers/:id/token",
  async (ctx) => {
    requirePerm(ctx.user, "prints.configure");
    const printer = q<any>("SELECT * FROM printers WHERE id = ?").get(ctx.params.id);
    if (!printer) throw bad("Drucker nicht gefunden.", 404);
    const token = randomBytes(24).toString("hex");
    q("UPDATE printers SET api_token = ? WHERE id = ?").run(createHash("sha256").update(token).digest("hex"), printer.id);
    audit(ctx.user.id, "printer.token_rotated", "printer", printer.id, {}, ctx.ip);
    return ctx.json({ ok: true, token });
  },
  { permission: "prints.configure" }
);

DEL(
  "/api/printers/:id",
  async (ctx) => {
    requirePerm(ctx.user, "prints.configure");
    const printer = q<any>("SELECT * FROM printers WHERE id = ?").get(ctx.params.id);
    if (!printer) throw bad("Drucker nicht gefunden.", 404);
    if (printer.current_job_id) throw bad("Bitte zuerst den laufenden Auftrag beenden.", 409);
    q("DELETE FROM printers WHERE id = ?").run(printer.id);
    return ctx.json({ ok: true });
  },
  { permission: "prints.configure" }
);

POST(
  "/api/printer/heartbeat",
  async (ctx) => {
    const token = ctx.req.headers.get("x-printer-token") || "";
    if (!token) throw bad("Der Header x-printer-token fehlt.", 401, "UNAUTHENTICATED");
    const hash = createHash("sha256").update(token).digest("hex");
    const printer = q<any>("SELECT * FROM printers WHERE api_token = ?").get(hash);
    if (!printer) throw bad("Unbekanntes Drucker-Token.", 401, "UNAUTHENTICATED");
    const b = await ctx.body();
    const printerStatus = ["idle", "printing", "maintenance", "offline"].includes(String(b.status || ""))
      ? String(b.status)
      : null;
    q("UPDATE printers SET last_seen_at = ?, status = coalesce(?, status) WHERE id = ?").run(now(), printerStatus, printer.id);
    let job: any = null;
    // A printer may only report progress for the job that is assigned to it.
    const jobId = printer.current_job_id;
    if (jobId) {
      const row = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(jobId);
      if (row && row.printer_id === printer.id && ["printing", "paused"].includes(row.status)) {
        job = applyProgress(row, { ...b, source: "printer" });
      }
    }
    return ctx.json({ ok: true, printer: printer.name, job: job ? { id: job.id, status: job.status, progress: job.progress, eta_at: job.eta_at } : null });
  },
  { auth: false }
);

GET(
  "/api/printers/public",
  async (ctx) => {
    const printers = q<any>(
      "SELECT id, name, model, status, current_job_id, last_seen_at FROM printers ORDER BY name"
    ).all();
    return ctx.json({ printers });
  },
  { permission: "prints.request" }
);
