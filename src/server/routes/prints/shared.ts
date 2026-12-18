import { randomBytes } from "node:crypto";
import { notify, now, parseJson, q, uid } from "../../db";
import { bad } from "../../http";
import { changed } from "../../realtime";
import { intParam } from "../../domain";
import { parseBuildVolume } from "../../model";
import { join } from "node:path";

const OPEN_STATUSES = ["queued", "approved", "printing", "paused"];
export const QUEUE_ORDER_SQL = "coalesce(nullif(p.queue_order,0), p.created_at)";

export function pickupCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(6);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

export function queueOrderValue(job: any): number {
  return Number(job.queue_order) > 0 ? Number(job.queue_order) : Number(job.created_at) || 0;
}

function queuePosition(job: any): number | null {
  if (!OPEN_STATUSES.includes(job.status) || job.status === "printing") return null;
  if (!["queued", "approved"].includes(job.status)) return null;
  const current = queueOrderValue(job);
  const ahead = q<any>(
    `SELECT count(*) AS c FROM print_jobs p
     WHERE p.status IN ('queued','approved') AND p.id != ?
       AND (${QUEUE_ORDER_SQL} < ? OR (${QUEUE_ORDER_SQL} = ? AND p.created_at < ?))`
  ).get(job.id, current, current, job.created_at)?.c || 0;
  return ahead + 1;
}

function usageHoursSince(printer: any, since: number | null | undefined): number {
  if (!since) return Math.max(0, Number(printer.hours) || 0);
  const row = q<any>(
    `SELECT coalesce(sum(coalesce(actual_grams, grams, 40)), 0) AS grams FROM print_jobs
     WHERE printer_id = ? AND completed_at IS NOT NULL AND completed_at >= ?`
  ).get(printer.id, since);
  return Math.round(((Number(row?.grams) || 0) / 20) * 10) / 10;
}

export function serializePrinter(printer: any) {
  if (!printer) return printer;
  const { api_token: _apiToken, ...safePrinter } = printer;
  const hours = Number(printer.hours) || 0;
  const maintenanceInterval = Number(printer.maintenance_interval_hours) || 200;
  const cleaningInterval = Number(printer.cleaning_interval_hours) || 50;
  const hoursSinceMaintenance = printer.last_maintenance_at ? usageHoursSince(printer, printer.last_maintenance_at) : hours;
  const hoursSinceCleaning = printer.last_cleaned_at ? usageHoursSince(printer, printer.last_cleaned_at) : hours;
  const bed = parseBuildVolume(printer.bed);
  return {
    ...safePrinter,
    bed_volume: bed,
    maintenance_interval_hours: maintenanceInterval,
    cleaning_interval_hours: cleaningInterval,
    hours_since_maintenance: Math.round(hoursSinceMaintenance * 10) / 10,
    hours_since_cleaning: Math.round(hoursSinceCleaning * 10) / 10,
    maintenance_due: hoursSinceMaintenance >= maintenanceInterval,
    cleaning_due: hoursSinceCleaning >= cleaningInterval,
  };
}

export function jobRow(id: string) {
  return q<any>(
    `SELECT p.*, f.name AS material_name, f.material, f.color, f.color_hex, f.remaining_g,
            u.display_name AS teacher_name, u.username AS teacher_username,
            pr.name AS printer_name
     FROM print_jobs p LEFT JOIN filaments f ON f.id = p.material_id
     LEFT JOIN users u ON u.id = p.teacher_id LEFT JOIN printers pr ON pr.id = p.printer_id
     WHERE p.id = ?`
  ).get(id);
}

export function serializeJob(job: any) {
  if (!job) return null;
  return {
    ...job,
    dims: parseJson(job.dims, null),
    queue_position: queuePosition(job),
    pickup_ready: job.status === "completed" && !job.picked_up_at,
    picked_up: Boolean(job.picked_up_at),
    file_url: job.file ? `/api/prints/${job.id}/file` : null,
  };
}

export function deductFilament(
  materialId: string | null,
  grams: number,
  meta: { jobId?: string | null; kind?: string; userId?: string | null; note?: string | null } = {}
) {
  if (!materialId || !(grams > 0)) return;
  const used = Math.round(grams * 10) / 10;
  q("UPDATE filaments SET remaining_g = max(0, remaining_g - ?) WHERE id = ?").run(used, materialId);
  try {
    q(
      "INSERT INTO filament_transactions (id, filament_id, job_id, grams, kind, user_id, note, created_at) VALUES (?,?,?,?,?,?,?,?)"
    ).run(uid(), materialId, meta.jobId || null, used, meta.kind || "print", meta.userId || null, meta.note || null, now());
  } catch {
    /* ledger is best effort */
  }
  const filament = q<any>("SELECT * FROM filaments WHERE id = ?").get(materialId);
  if (filament && filament.remaining_g <= filament.low_g) {
    notify({
      role: "staff",
      kind: "filament.low",
      title: `Filament fast leer: ${filament.name}`,
      body: `Nur noch ${Math.round(filament.remaining_g)} g von ${filament.spool_g} g übrig. Bitte ${filament.material} ${filament.color} nachbestellen.`,
      level: "warn",
      link: `/prints?tab=filament`,
      dedupeKey: `filament:${filament.id}`,
      dedupeHours: 48,
    });
  }
}

export function addEvent(jobId: string, status: string, message: string, progress?: number | null, layer?: number | null) {
  q("INSERT INTO print_events (id, job_id, ts, progress, layer, status, message) VALUES (?,?,?,?,?,?,?)").run(
    uid(),
    jobId,
    now(),
    progress ?? null,
    layer ?? null,
    status,
    message
  );
}

export function recomputeEta(job: any) {
  if (!job.started_at || !job.total_layers || !job.current_layer) return job.eta_at;
  const elapsed = now() - job.started_at;
  const perLayer = elapsed / job.current_layer;
  return Math.round(job.started_at + perLayer * job.total_layers);
}

export function applyProgress(job: any, input: { progress?: number; layer?: number; total_layers?: number; message?: string; status?: string; source?: string }) {
  if (!["printing", "paused", "approved"].includes(job.status)) {
    throw bad("Der Fortschritt kann nur für laufende Aufträge gemeldet werden.", 409, "INVALID_STATE");
  }
  const totalLayers = input.total_layers ? intParam(input.total_layers, job.total_layers || 0, 0, 1_000_000) : job.total_layers;
  const layer = input.layer != null ? intParam(input.layer, job.current_layer || 0, 0, 1_000_000) : job.current_layer;
  const hasProgress = input.progress != null && Number.isFinite(Number(input.progress));
  let progress = hasProgress ? Math.max(0, Math.min(100, Number(input.progress))) : Number(job.progress) || 0;
  if (!hasProgress && totalLayers && layer != null) progress = Math.round((layer / totalLayers) * 1000) / 10;
  const status = input.status && ["printing", "paused"].includes(input.status) ? input.status : job.status;
  const startedAt = job.started_at || now();
  q("UPDATE print_jobs SET progress=?, current_layer=?, total_layers=?, status=?, started_at=coalesce(started_at, ?), updated_at=? WHERE id=?").run(
    progress,
    layer,
    totalLayers,
    status,
    startedAt,
    now(),
    job.id
  );
  const updated = jobRow(job.id);
  const eta = recomputeEta(updated);
  if (eta) q("UPDATE print_jobs SET eta_at = ? WHERE id = ?").run(eta, job.id);
  addEvent(job.id, status, input.message || `${progress.toFixed(0)}% · Schicht ${layer}/${totalLayers || "?"}`, progress, layer);
  changed("prints", { id: job.id });
  return jobRow(job.id);
}

