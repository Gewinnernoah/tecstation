import { getSetting, notify, now, q } from "../db";

export function ticketAutomation() {
  const settings = getSetting("tickets");
  const escalationAfter = (Number(settings.escalation_after_minutes) || 240) * 60000;
  const ts = now();
  const stale = q<any>(
    `SELECT * FROM tickets WHERE status IN ('open','in_progress') AND first_response_at IS NULL AND created_at < ? AND escalation_level < 2`
  ).all(ts - escalationAfter);
  let escalated = 0;
  for (const ticket of stale) {
    // Each level waits for a full elapsed interval from creation, so two
    // consecutive scheduler ticks cannot advance a ticket twice.
    const elapsedLevels = Math.floor((ts - Number(ticket.created_at)) / escalationAfter);
    const nextLevel = Math.min(2, elapsedLevels);
    if (nextLevel <= (ticket.escalation_level || 0)) continue;
    q("UPDATE tickets SET escalation_level = ?, priority = CASE WHEN priority = 'normal' THEN 'high' WHEN priority = 'high' THEN 'urgent' ELSE priority END, updated_at = ? WHERE id = ?").run(
      nextLevel,
      ts,
      ticket.id
    );
    q("INSERT INTO comments (id, entity_type, entity_id, author_id, body, internal, created_at) VALUES (?,?,?,?,?,1,?)").run(
      crypto.randomUUID(),
      "ticket",
      ticket.id,
      "system",
      `Automatisch auf Stufe ${nextLevel} eskaliert: keine erste Antwort innerhalb von ${Math.round(escalationAfter / 60000)} Minuten.`,
      ts
    );
    notify({
      role: "staff",
      kind: "ticket.escalated",
      title: `Eskaliert: ${ticket.code}`,
      body: `${ticket.title} – wartet auf eine erste Antwort.`,
      level: "crit",
      link: `/tickets/${ticket.id}`,
      dedupeKey: `ticket-esc:${ticket.id}:${nextLevel}`,
      dedupeHours: 72,
    });
    escalated += 1;
  }
  const breached = q<any>(
    `SELECT * FROM tickets WHERE status IN ('open','in_progress') AND due_at < ? AND created_at > ?`
  ).all(ts, ts - 30 * 86400000);
  for (const ticket of breached) {
    notify({
      role: "staff",
      kind: "ticket.sla",
      title: `SLA verletzt: ${ticket.code}`,
      body: `${ticket.title} – die Lösung war fällig am ${new Date(ticket.due_at).toLocaleString("de-DE")}.`,
      level: "warn",
      link: `/tickets/${ticket.id}`,
      dedupeKey: `ticket-sla:${ticket.id}`,
      dedupeHours: 24,
    });
  }
  return { escalated, breached: breached.length };
}
