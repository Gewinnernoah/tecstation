import { now, q, requirePerm } from "../../db";
import { GET } from "../../http";
import { PRINT_FAILURE_LABELS } from "../../../shared/domain.js";

function printAnalytics(since: number) {
  const completed = q<any>(
    "SELECT count(*) AS c, coalesce(sum(coalesce(actual_grams, grams, 0)), 0) AS g FROM print_jobs WHERE status='completed' AND completed_at > ?"
  ).get(since);
  const failed = q<any>(
    "SELECT count(*) AS c, coalesce(sum(coalesce(actual_grams, 0)), 0) AS g FROM print_jobs WHERE status='failed' AND updated_at > ?"
  ).get(since);
  const materials = q<any>(
    `SELECT f.id, f.name, f.material, f.color, f.color_hex,
            count(p.id) AS jobs,
            sum(CASE WHEN p.status = 'completed' THEN 1 ELSE 0 END) AS completed,
            sum(CASE WHEN p.status = 'failed' THEN 1 ELSE 0 END) AS failed,
            coalesce(sum(coalesce(p.actual_grams, p.grams, 0)), 0) AS grams
     FROM print_jobs p JOIN filaments f ON f.id = p.material_id WHERE p.created_at > ? GROUP BY f.id ORDER BY jobs DESC`
  ).all(since);
  const byStatus = q<any>("SELECT status, count(*) AS c FROM print_jobs GROUP BY status").all();
  const failureRows = q<any>(
    `SELECT coalesce(failure_category, 'other') AS category, count(*) AS c
     FROM print_jobs WHERE status='failed' AND updated_at > ?
     GROUP BY coalesce(failure_category, 'other') ORDER BY c DESC`
  ).all(since);
  const failure_reasons = failureRows.map((row: any) => ({
    category: row.category,
    label: (PRINT_FAILURE_LABELS as Record<string, string>)[row.category] || row.category,
    count: row.c,
  }));
  const byPrinterRows = q<any>(
    `SELECT pr.id, pr.name,
            count(p.id) AS total,
            sum(CASE WHEN p.status = 'completed' THEN 1 ELSE 0 END) AS completed,
            sum(CASE WHEN p.status = 'failed' THEN 1 ELSE 0 END) AS failed
     FROM printers pr LEFT JOIN print_jobs p ON p.printer_id = pr.id AND p.created_at > ?
     GROUP BY pr.id ORDER BY pr.name`
  ).all(since);
  const by_printer = byPrinterRows.map((row: any) => {
    const total = Number(row.completed || 0) + Number(row.failed || 0);
    return {
      ...row,
      completed: Number(row.completed || 0),
      failed: Number(row.failed || 0),
      total: Number(row.total || 0),
      success_rate: total > 0 ? Math.round((Number(row.completed || 0) / total) * 100) : null,
    };
  });
  const avgMinutes = q<any>(
    "SELECT avg((completed_at - started_at) / 60000.0) AS m FROM print_jobs WHERE status='completed' AND started_at IS NOT NULL AND completed_at > ?"
  ).get(since)?.m;
  const completedCount = completed?.c || 0;
  const failedCount = failed?.c || 0;
  return {
    completed: completedCount,
    failed: failedCount,
    grams: completed?.g || 0,
    failed_grams: failed?.g || 0,
    avg_minutes: avgMinutes ? Math.round(avgMinutes) : null,
    materials,
    by_status: byStatus,
    failure_reasons,
    by_printer,
    success_rate: completedCount + failedCount > 0 ? Math.round((completedCount / (completedCount + failedCount)) * 100) : null,
  };
}

GET("/api/prints/stats/summary", async (ctx) => {
  requirePerm(ctx.user, "prints.request");
  const days = Math.max(1, Math.min(365, Number(ctx.query.get("days")) || 30));
  const since = now() - days * 86400000;
  return ctx.json({ ...printAnalytics(since), days, since });
}, { permission: "prints.request" });
