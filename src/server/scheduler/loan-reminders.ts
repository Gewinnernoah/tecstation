import { getSetting, notify, notifyStaff, now, q } from "../db";
import { refreshOverdueLoans } from "../domain";
import { changed } from "../realtime";

export function dueSoonAndOverdue() {
  // Mark past-due loans as overdue before notifications and escalation run, so
  // reminders work even when nobody opens a dashboard or lending page.
  refreshOverdueLoans();
  const lending = getSetting("lending");
  const notifications = getSetting("notifications");
  const grace = (Number(lending.overdue_grace_minutes) || 0) * 60000;
  const ts = now();
  let sent = 0;
  let escalated = 0;

  if (notifications.overdue) {
    const overdue = q<any>(
      `SELECT l.id, l.code, l.due_at, l.teacher_id, l.overdue_escalation, u.display_name AS teacher_name FROM loans l
       LEFT JOIN users u ON u.id = l.teacher_id WHERE l.status = 'overdue' AND l.due_at > ?`
    ).all(ts - 60 * 86400000);
    for (const loan of overdue) {
      const id = notify({
        userId: loan.teacher_id,
        kind: "loan.overdue",
        title: `Überfällig: Ausleihe ${loan.code}`,
        body: `Bitte geben Sie die Geräte so bald wie möglich zurück – fällig war ${new Date(loan.due_at).toLocaleString("de-DE")}.`,
        level: "warn",
        link: `/loans/${loan.id}`,
        dedupeKey: `overdue:${loan.id}`,
        dedupeHours: 20,
      });
      if (id) sent += 1;
    }
    const staffAfter = Math.max(1, Number(notifications.overdue_staff_after_hours) || 24) * 3600000;
    const adminAfter = Math.max(1, Number(notifications.overdue_admin_after_hours) || 72) * 3600000;
    for (const loan of overdue) {
      const lateBy = ts - loan.due_at;
      let level = Number(loan.overdue_escalation || 0);
      let changed = false;
      if (lateBy >= staffAfter && level < 1) {
        const id = notify({
          role: "staff",
          kind: "loan.overdue_escalation",
          title: `Überfällig seit über ${Math.round(staffAfter / 3600000)} Std.: ${loan.code}`,
          body: `${loan.teacher_name || "Lehrkraft"} hat die Geräte noch nicht zurückgegeben – fällig war ${new Date(loan.due_at).toLocaleString("de-DE")}. Bitte Kontakt aufnehmen.`,
          level: "warn",
          link: "/lending?tab=overdue",
          dedupeKey: `overdue-staff:${loan.id}:1`,
          dedupeHours: 48,
        });
        if (id) {
          sent += 1;
          level = 1;
          changed = true;
        }
      }
      if (lateBy >= adminAfter && level < 2) {
        const id = notify({
          role: "admin",
          kind: "loan.overdue_escalation",
          title: `Überfällig seit über ${Math.round(adminAfter / 3600000)} Std.: ${loan.code}`,
          body: `${loan.teacher_name || "Lehrkraft"} · ${loan.code} ist seit ${Math.round(lateBy / 3600000)} Stunden überfällig. Bitte Eskalation prüfen.`,
          level: "crit",
          link: "/lending?tab=overdue",
          dedupeKey: `overdue-admin:${loan.id}:2`,
          dedupeHours: 72,
        });
        if (id) {
          sent += 1;
          level = 2;
          changed = true;
        }
      }
      if (changed) {
        q("UPDATE loans SET overdue_escalation = ?, last_overdue_notice_at = ? WHERE id = ?").run(level, ts, loan.id);
        escalated += 1;
      }
    }
  }

  const soonMinutes = Number(notifications.due_soon_minutes) || 30;
  const soon = q<any>(
    `SELECT * FROM loans WHERE status = 'issued' AND due_at > ? AND due_at < ?`
  ).all(ts, ts + soonMinutes * 60000);
  for (const loan of soon) {
    const id = notify({
      userId: loan.teacher_id,
      kind: "loan.due_soon",
      title: `Rückgabe in ${Math.max(1, Math.round((loan.due_at - ts) / 60000))} Min.`,
      body: `Ausleihe ${loan.code} ist um ${new Date(loan.due_at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} fällig. Rückgaben werden am Ausleihschalter bearbeitet.`,
      level: "info",
      link: `/loans/${loan.id}`,
      dedupeKey: `due-soon:${loan.id}`,
      dedupeHours: 3,
    });
    if (id) sent += 1;
  }

  const prepMinutes = Number(notifications.reservation_prep_minutes);
  if (prepMinutes > 0) {
    const upcoming = q<any>(
      `SELECT l.id, l.code, l.starts_at, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, u.display_name AS teacher_name,
              (SELECT group_concat(i.name, ', ') FROM loan_items li JOIN items i ON i.id = li.item_id WHERE li.loan_id = l.id) AS item_names
       FROM loans l LEFT JOIN users u ON u.id = l.teacher_id LEFT JOIN rooms r ON r.id = l.room_id
       WHERE l.status = 'approved' AND l.issued_at IS NULL AND l.starts_at > ? AND l.starts_at <= ?
       ORDER BY l.starts_at`
    ).all(ts, ts + prepMinutes * 60000);
    for (const loan of upcoming) {
      notifyStaff(
        "loan.prep",
        `Reservierung vorbereiten: ${loan.code}`,
        `${loan.teacher_name || "Lehrkraft"} holt um ${new Date(loan.starts_at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}${loan.room_name ? ` für ${loan.room_name}` : ""}: ${loan.item_names || "Geräte"}.`,
        "/lending?tab=requests",
        "warn",
        `loan-prep:${loan.id}`
      );
    }
  }

  const autoCancel = q(
    `UPDATE loans SET status = 'cancelled', cancel_reason = ?, cancelled_at = ?, updated_at = ?
     WHERE status = 'approved' AND issued_at IS NULL AND starts_at + ? < ?`
  ).run("Automatisch storniert: Abholtermin nicht eingehalten", ts, ts, (Number(lending.auto_cancel_unpicked_minutes) || 90) * 60000, ts);
  if (autoCancel.changes) {
    notify({
      role: "staff",
      kind: "loan.auto_cancelled",
      title: `${autoCancel.changes} Reservierung(en) automatisch storniert`,
      body: "Sie wurden nicht rechtzeitig abgeholt, daher wurden die Geräte für andere Lehrkräfte freigegeben.",
      level: "info",
      link: "/lending?tab=requests",
      dedupeKey: `autocancel:${Math.floor(ts / 3600000)}`,
    });
  }
  return { reminders: sent, escalated, cancelled: autoCancel.changes, grace };
}
