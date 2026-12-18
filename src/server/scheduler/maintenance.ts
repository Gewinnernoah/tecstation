import { join } from "node:path";
import { getSetting, notify, notifyStaff, now, q } from "../db";

export function stockAndMaintenance() {
  const ts = now();
  const lowConsumables = q<any>("SELECT * FROM consumables WHERE active = 1 AND qty <= min_qty").all();
  if (lowConsumables.length) {
    notify({
      role: "staff",
      kind: "stock.low",
      title: `${lowConsumables.length} Verbrauchsmaterial(ien) unter Mindestbestand`,
      body: lowConsumables.map((c) => `${c.name}: ${c.qty}/${c.min_qty} ${c.unit}`).join(" · "),
      level: "warn",
      link: "/inventory?tab=consumables",
      dedupeKey: "stock-digest",
      dedupeHours: 20,
    });
  }
  const lowFilaments = q<any>("SELECT * FROM filaments WHERE active = 1 AND remaining_g <= low_g").all();
  if (lowFilaments.length) {
    notify({
      role: "staff",
      kind: "filament.low",
      title: `Filament knapp: ${lowFilaments.map((f) => `${f.material} ${f.color}`).join(", ")}`,
      body: "Bestellen Sie Ersatzrollen, damit die Druckwarteschlange weiterläuft.",
      level: "warn",
      link: "/prints?tab=filament",
      dedupeKey: "filament-digest",
      dedupeHours: 20,
    });
  }
  const chargeDue = q<any>(
    "SELECT count(*) AS c FROM items WHERE archived = 0 AND requires_charge = 1 AND (last_charged_at IS NULL OR last_charged_at < ?)"
  ).get(ts - 20 * 3600000)?.c || 0;
  if (chargeDue > 0) {
    notify({
      role: "staff",
      kind: "charge.reminder",
      title: `${chargeDue} Gerät(e) müssen geladen werden`,
      body: "Laden Sie Tablets, Lautsprecher und Mikrofone über Nacht. Markieren Sie sie unter Inventar → Laden fällig als geladen.",
      level: "info",
      link: "/inventory?charge=1",
      dedupeKey: "charge-reminder",
      dedupeHours: 20,
    });
  }
  const dueItems = q<any>(
    `SELECT i.id, i.name, i.inv_no, i.next_maintenance_at FROM items i
     WHERE i.archived = 0 AND i.next_maintenance_at IS NOT NULL AND i.next_maintenance_at <= ?
     ORDER BY i.next_maintenance_at LIMIT 30`
  ).all(ts + 7 * 86400000);
  if (dueItems.length) {
    notify({
      role: "staff",
      kind: "maintenance.due",
      title: `${dueItems.length} Gerät(e) zur Wartung fällig`,
      body: dueItems.map((item) => `${item.name} (${item.inv_no})`).join(" · ").slice(0, 400),
      level: "warn",
      link: "/inventory?maintenance=due",
      dedupeKey: "maintenance-due-items",
      dedupeHours: 20,
    });
  }
  const printersDue = q<any>(
    `SELECT name, hours, last_maintenance_hours, maintenance_interval_hours,
            last_cleaned_at, cleaning_interval_hours
     FROM printers WHERE status != 'offline'`
  ).all().filter((printer: any) => {
    const sinceMaintenance = Number(printer.hours || 0) - Number(printer.last_maintenance_hours || 0);
    const maintenanceDue = sinceMaintenance >= (Number(printer.maintenance_interval_hours) || 200);
    const cleaningDue =
      Number(printer.hours || 0) > 0 &&
      (!printer.last_cleaned_at || printer.last_cleaned_at < ts - 14 * 86400000);
    return maintenanceDue || cleaningDue;
  });
  if (printersDue.length) {
    notify({
      role: "staff",
      kind: "printer.maintenance",
      title: `Druckerwartung fällig: ${printersDue.map((p: any) => p.name).join(", ")}`,
      body: "Druckstunden seit der letzten Wartung oder Reinigung prüfen und unter 3D-Druck → Drucker dokumentieren.",
      level: "warn",
      link: "/prints?tab=printers",
      dedupeKey: "printer-maintenance-due",
      dedupeHours: 20,
    });
  }
  const settings = getSetting("notifications");
  const repairDays = Number(settings.repair_reminder_days);
  if (repairDays > 0) {
    const days = repairDays;
    const pendingRepairs = q<any>(
      `SELECT r.code, r.issue, i.name AS item_name FROM repairs r LEFT JOIN items i ON i.id = r.item_id
       WHERE r.status IN ('open','in_repair') AND r.created_at < ? ORDER BY r.created_at LIMIT 20`
    ).all(ts - days * 86400000);
    if (pendingRepairs.length) {
      notifyStaff(
        "repair.pending",
        `${pendingRepairs.length} Reparatur(en) warten seit über ${days} Tagen`,
        pendingRepairs.map((r) => `${r.code}: ${r.item_name || "Gerät"}`).join(" · "),
        "/inventory/repairs",
        "warn",
        "repair-pending-digest"
      );
    }
  }
  const queue = q<any[]>(
    "SELECT * FROM print_jobs WHERE status IN ('queued','approved') AND created_at < ?"
  ).all(ts - (Number(getSetting("prints").queue_alert_minutes) || 30) * 60000);
  if (queue.length >= 3) {
    notify({
      role: "staff",
      kind: "print.queue",
      title: `${queue.length} Druckaufträge warten seit mehr als ${getSetting("prints").queue_alert_minutes} Min.`,
      body: "Starten Sie den nächsten Auftrag oder fügen Sie einen Drucker hinzu, um die Wartezeiten kurz zu halten.",
      level: "info",
      link: "/prints",
      dedupeKey: "print-queue",
      dedupeHours: 8,
    });
  }
  return {
    lowConsumables: lowConsumables.length,
    lowFilaments: lowFilaments.length,
    chargeDue,
    dueItems: dueItems.length,
    printersDue: printersDue.length,
  };
}
