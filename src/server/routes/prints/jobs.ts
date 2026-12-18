import { audit, can, getSetting, nextCode, notifyStaff, now, q, requirePerm, uid } from "../../db";
import { bad, GET, POST, parseForm, rateLimit, safeFileName, saveUpload } from "../../http";
import { changed } from "../../realtime";
import { intParam } from "../../domain";
import { estimatePrint, inspectModel, parseBuildVolume, printerFitsDims } from "../../model";
import { PRINT_FAILURE_CATEGORIES, PRINT_FAILURE_LABELS } from "../../../shared/domain.js";
import { config } from "../../config";
import { join } from "node:path";
import { QUEUE_ORDER_SQL, queueOrderValue, serializePrinter, jobRow, serializeJob, addEvent } from "./shared";

GET(
  "/api/prints",
  async (ctx) => {
    requirePerm(ctx.user, "prints.request");
    const manage = can(ctx.user, "prints.manage");
    const where: string[] = ["1=1"];
    const args: any[] = [];
    if (!manage) {
      where.push("p.teacher_id = ?");
      args.push(ctx.user.id);
    }
    if (ctx.query.get("status")) {
      const list = String(ctx.query.get("status")).split(",").filter(Boolean);
      where.push(`p.status IN (${list.map(() => "?").join(",")})`);
      args.push(...list);
    }
    if (ctx.query.get("q")) {
      where.push("(lower(p.title) LIKE ? OR lower(p.code) LIKE ?)");
      const like = `%${String(ctx.query.get("q")).toLowerCase()}%`;
      args.push(like, like);
    }
    const rows = q<any>(
      `SELECT p.*, f.name AS material_name, f.material, f.color, f.color_hex, u.display_name AS teacher_name,
              pr.name AS printer_name
       FROM print_jobs p LEFT JOIN filaments f ON f.id = p.material_id
       LEFT JOIN users u ON u.id = p.teacher_id LEFT JOIN printers pr ON pr.id = p.printer_id
       WHERE ${where.join(" AND ")} ORDER BY
         CASE p.status WHEN 'printing' THEN 0 WHEN 'queued' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END,
         CASE WHEN p.status IN ('queued','approved') THEN ${QUEUE_ORDER_SQL} ELSE p.created_at END ASC,
         p.created_at DESC
       LIMIT 200`
    ).all(...args);
    const counts = q<any>(`SELECT p.status, count(*) AS c FROM print_jobs p WHERE ${where.join(" AND ")} GROUP BY p.status`).all(...args);
    const printers = q<any>(
      `SELECT pr.*, p.code AS job_code, p.title AS job_title, p.progress AS job_progress, p.id AS job_id
       FROM printers pr LEFT JOIN print_jobs p ON p.id = pr.current_job_id ${manage ? "" : "AND p.teacher_id = ?"} ORDER BY pr.name`
    ).all(...(manage ? [] : [ctx.user.id])).map(serializePrinter);
    const filamentTransactions = q<any>(
      `SELECT ft.*, f.name AS filament_name, f.material, f.color, f.color_hex, p.code AS job_code
       FROM filament_transactions ft LEFT JOIN filaments f ON f.id = ft.filament_id
       LEFT JOIN print_jobs p ON p.id = ft.job_id
       ${manage ? "" : "WHERE p.teacher_id = ?"}
       ORDER BY ft.created_at DESC LIMIT 60`
    ).all(...(manage ? [] : [ctx.user.id]));
    const pickupReady = rows.filter((job: any) => job.status === "completed" && !job.picked_up_at).length;
    return ctx.json({
      jobs: rows.map(serializeJob),
      counts,
      printers,
      filaments: q<any>("SELECT * FROM filaments WHERE active = 1 ORDER BY material, color").all(),
      filament_transactions: filamentTransactions,
      pickup_ready: pickupReady,
      can_manage: manage,
    });
  },
  { permission: "prints.request" }
);

GET(
  "/api/prints/:id",
  async (ctx) => {
    requirePerm(ctx.user, "prints.request");
    const job = jobRow(ctx.params.id);
    if (!job) throw bad("Druckauftrag nicht gefunden.", 404);
    if (job.teacher_id !== ctx.user.id && !can(ctx.user, "prints.manage")) throw bad("Dies ist nicht Ihr Druckauftrag.", 403);
    const events = q<any>("SELECT * FROM print_events WHERE job_id = ? ORDER BY ts ASC").all(job.id);
    const currentOrder = queueOrderValue(job);
    const queueAhead = q<any>(
      `SELECT count(*) AS c FROM print_jobs p WHERE p.status IN ('queued','approved') AND p.id != ?
       AND ${QUEUE_ORDER_SQL} < ?`
    ).get(job.id, currentOrder)?.c || 0;
    const settings = getSetting("prints");
    return ctx.json({
      job: serializeJob(job),
      events,
      queue_ahead: queueAhead,
      printers: q<any>("SELECT * FROM printers ORDER BY name").all().map(serializePrinter),
      filaments: q<any>("SELECT * FROM filaments WHERE active = 1 ORDER BY material, color").all(),
      filament_transactions: q<any>(
        `SELECT ft.*, f.name AS filament_name, f.material, f.color, f.color_hex
         FROM filament_transactions ft LEFT JOIN filaments f ON f.id = ft.filament_id
         WHERE ft.job_id = ? ORDER BY ft.created_at DESC`
      ).all(job.id),
      pickup_location_default: settings.pickup_location || "TEC-Raum, Regal A",
      failure_categories: PRINT_FAILURE_CATEGORIES.map((key) => ({ key, label: (PRINT_FAILURE_LABELS as Record<string, string>)[key] || key })),
      can_manage: can(ctx.user, "prints.manage"),
      faq: q<any>("SELECT id, title, slug FROM knowledge_articles WHERE published = 1 AND category IN ('3D-Druck', '3D printing') ORDER BY title").all(),
    });
  },
  { permission: "prints.request" }
);

POST(
  "/api/prints",
  async (ctx) => {
    requirePerm(ctx.user, "prints.request");
    if (!rateLimit(`print-upload:${ctx.user.id}`, 10, 10 * 60_000))
      throw bad("Zu viele Druckaufträge. Bitte in einigen Minuten erneut versuchen.", 429, "RATE_LIMITED");
    const settings = getSetting("prints");
    const { fields, files } = await parseForm(ctx.req);
    const fileEntry = files.find((f) => f.field === "file");
    if (!fileEntry) throw bad("Bitte eine Modelldatei anhängen.", 400, "NO_FILE");
    const ext = (fileEntry.file.name.split(".").pop() || "").toLowerCase();
    const allowed: string[] = settings.allowed_extensions || ["stl", "obj", "3mf", "gcode"];
    if (!allowed.includes(ext)) throw bad(`.${ext} wird nicht unterstützt. Erlaubt: ${allowed.join(", ")}.`, 415, "UNSUPPORTED_TYPE");
    const maxBytes = (Number(settings.max_file_mb) || 200) * 1024 * 1024;
    if (fileEntry.file.size > maxBytes) throw bad(`Die Datei ist zu groß (maximal ${settings.max_file_mb} MB).`, 413, "FILE_TOO_LARGE");
    const title = String(fields.title || fileEntry.file.name.replace(/\.[^.]+$/, "")).trim();
    if (title.length < 3) throw bad("Bitte einen Titel für den Druckauftrag eingeben.", 400, "INVALID_TITLE");
    const buffer = Buffer.from(await fileEntry.file.arrayBuffer());
    let info;
    try {
      info = inspectModel(buffer, ext);
    } catch (err: any) {
      throw bad(`Die Modelldatei konnte nicht geprüft werden: ${err.message}`, 422, "INVALID_MODEL");
    }
    if (info.dims && (info.dims.x > 500 || info.dims.y > 500 || info.dims.z > 500)) {
      throw bad(`Das Modell ist ${info.dims.x}×${info.dims.y}×${info.dims.z} mm groß – größer als 500 mm. Bitte verkleinern.`, 422, "MODEL_TOO_BIG");
    }
    const saved = await saveUpload(fileEntry.file, "prints", { allowed, maxBytes });
    const materialId = String(fields.material_id || "");
    const material = materialId ? q<any>("SELECT * FROM filaments WHERE id = ? AND active = 1").get(materialId) : null;
    if (materialId && !material) throw bad("Das gewählte Filament ist nicht verfügbar.", 400, "INVALID_MATERIAL");
    const copies = intParam(fields.copies, 1, 1, Number(settings.max_copies) || 10);
    const rawLayerHeight = Number(fields.layer_height);
    const layerHeight = Number.isFinite(rawLayerHeight) && rawLayerHeight > 0
      ? Math.max(0.05, Math.min(1.2, rawLayerHeight))
      : Number(settings.default_layer_height) || 0.2;
    const infill = intParam(fields.infill, Number(settings.default_infill) || 20, 0, 100);
    const estimate = estimatePrint(info.dims, { infill, layerHeight, copies });
    const printerOptions = q<any>("SELECT id, name, bed FROM printers ORDER BY name").all();
    const fits_printers = printerOptions.map((printer: any) => ({
      id: printer.id,
      name: printer.name,
      bed: printer.bed,
      fits: printerFitsDims(info.dims, parseBuildVolume(printer.bed)),
    }));
    const any_printer_fits = !info.dims || fits_printers.length === 0 || fits_printers.some((printer: any) => printer.fits);
    const requestedGrams = Number(fields.grams);
    const grams = Math.max(
      1,
      Math.min(
        100000,
        Number.isFinite(requestedGrams) && requestedGrams > 0
          ? requestedGrams * copies
          : estimate?.grams || (Number(settings.default_grams) || 40) * copies,
      ),
    );
    if (material && material.remaining_g < grams) {
      throw bad(`Nicht genug Filament: ${Math.round(material.remaining_g)} g übrig, ${grams} g benötigt.`, 409, "NOT_ENOUGH_FILAMENT");
    }
    const id = uid();
    const code = nextCode("PRN", 4);
    const ts = now();
    const status = settings.require_approval ? "queued" : "approved";
    q(
      `INSERT INTO print_jobs (id, code, teacher_id, title, file, file_name, file_size, file_format, triangles,
        material_id, layer_height, infill, copies, status, progress, current_layer, total_layers, grams, notes,
        dims, validated, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,0,?,?,?,1,?,?)`
    ).run(
      id,
      code,
      ctx.user.id,
      title,
      saved.file,
      saved.name,
      saved.size,
      ext,
      info.triangles,
      materialId || null,
      layerHeight,
      infill,
      copies,
      status,
      grams,
      String(fields.notes || "").trim() || null,
      JSON.stringify(info.dims),
      ts,
      ts
    );
    addEvent(
      id,
      status,
      `Upload geprüft: ${info.triangles?.toLocaleString() || "?"} Dreiecke${info.dims ? `, ${info.dims.x}×${info.dims.y}×${info.dims.z} mm` : ""}${
        estimate ? ` · Schätzung ${Math.round(estimate.grams)} g / ${estimate.minutes} Min.` : ""
      }${any_printer_fits ? "" : " · passt auf keinen konfigurierten Drucker"}`,
    );
    audit(ctx.user.id, "print.created", "print", id, { code, ext, triangles: info.triangles, grams, estimate }, ctx.ip);
    notifyStaff(
      "print.new",
      `Neue 3D-Druckanfrage ${code}`,
      `${ctx.user.display_name} · ${title}${material ? ` · ${material.material} ${material.color}` : ""} · ${grams} g`,
      `/prints/${id}`,
      "info",
      `print-new:${id}`
    );
    changed("prints");
    return ctx.json(
      {
        ok: true,
        id,
        code,
        job: serializeJob(jobRow(id)),
        validation: { ...info, estimate, fits_printers, any_printer_fits },
      },
      201,
    );
  },
  { permission: "prints.request" }
);

GET(
  "/api/prints/:id/file",
  async (ctx) => {
    requirePerm(ctx.user, "prints.request");
    const job = q<any>("SELECT * FROM print_jobs WHERE id = ?").get(ctx.params.id);
    if (!job) return new Response("Nicht gefunden", { status: 404 });
    if (job.teacher_id !== ctx.user.id && !can(ctx.user, "prints.manage")) return new Response("Nicht erlaubt", { status: 403 });
    if (!job.file || typeof job.file !== "string") return new Response("Datei fehlt", { status: 404 });
    const file = Bun.file(join(config.dataDir, job.file));
    if (!(await file.exists())) return new Response("Datei fehlt", { status: 404 });
    return new Response(file, {
      headers: {
        "content-type": "application/octet-stream",
          "content-disposition": `inline; filename="${safeFileName(job.file_name)}"`,
        "cache-control": "private, max-age=600",
      },
    });
  },
  { permission: "prints.request" }
);
