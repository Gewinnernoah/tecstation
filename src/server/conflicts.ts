import { q } from "./db";

export type ScheduleConflict = {
  kind: "room" | "equipment" | "crew" | "event" | "loan";
  id: string;
  title: string;
  starts_at: number;
  ends_at: number;
  detail: string;
  link: string | null;
};

export type ConflictInput = {
  starts_at: number;
  ends_at: number;
  room_id?: string | null;
  item_ids?: string[];
  crew_user_ids?: string[];
  exclude_event_id?: string | null;
  exclude_loan_id?: string | null;
  check_loans?: boolean;
  check_events?: boolean;
};

function placeholders(values: any[]) {
  return values.map(() => "?").join(", ");
}

/**
 * Find overlapping events and loans for a planned time window.
 * Room, equipment, and crew conflicts are reported separately so the UI can
 * explain exactly what collides and offer alternatives.
 */
export function findScheduleConflicts(input: ConflictInput): ScheduleConflict[] {
  const { starts_at, ends_at, room_id, exclude_event_id, exclude_loan_id } = input;
  if (!Number.isFinite(starts_at) || !Number.isFinite(ends_at) || ends_at <= starts_at) return [];
  const itemIds = [...new Set((input.item_ids || []).filter(Boolean))];
  const crewIds = [...new Set((input.crew_user_ids || []).filter(Boolean))];
  const conflicts: ScheduleConflict[] = [];
  const seen = new Set<string>();
  const add = (conflict: ScheduleConflict) => {
    const key = `${conflict.kind}:${conflict.id}:${conflict.detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    conflicts.push(conflict);
  };

  if (input.check_events !== false) {
    const events = q<any>(
      `SELECT e.id, e.title, e.starts_at, e.ends_at, e.room_id, e.organizer_id, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name
       FROM events e LEFT JOIN rooms r ON r.id = e.room_id
       WHERE e.id != ? AND e.status != 'cancelled' AND e.starts_at < ? AND e.ends_at > ?
       ORDER BY e.starts_at`,
    ).all(exclude_event_id || "", ends_at, starts_at);
    for (const event of events) {
      if (room_id && event.room_id === room_id) {
        add({
          kind: "room",
          id: event.id,
          title: event.title,
          starts_at: event.starts_at,
          ends_at: event.ends_at,
          detail: `Raum ${event.room_name || "belegt"} ist bereits durch diese Veranstaltung belegt.`,
          link: `/events/${event.id}`,
        });
      }
      if (itemIds.length) {
        const equipment = q<any>(
          `SELECT i.id, i.name FROM event_equipment ee JOIN items i ON i.id = ee.item_id
           WHERE ee.event_id = ? AND ee.item_id IN (${placeholders(itemIds)})`,
        ).all(event.id, ...itemIds);
        if (equipment.length) {
          add({
            kind: "equipment",
            id: event.id,
            title: event.title,
            starts_at: event.starts_at,
            ends_at: event.ends_at,
            detail: `Geräte bereits eingeplant: ${equipment.map((entry: any) => entry.name).join(", ")}.`,
            link: `/events/${event.id}`,
          });
        }
      }
      if (crewIds.length) {
        const crew = q<any>(
          `SELECT DISTINCT u.id, u.display_name FROM (
             SELECT user_id AS id FROM event_crew WHERE event_id = ? AND user_id IS NOT NULL
             UNION SELECT organizer_id AS id FROM events WHERE id = ? AND organizer_id IS NOT NULL
           ) c JOIN users u ON u.id = c.id WHERE c.id IN (${placeholders(crewIds)})`,
        ).all(event.id, event.id, ...crewIds);
        if (crew.length) {
          add({
            kind: "crew",
            id: event.id,
            title: event.title,
            starts_at: event.starts_at,
            ends_at: event.ends_at,
            detail: `Personen bereits eingeplant: ${crew.map((entry: any) => entry.display_name).join(", ")}.`,
            link: `/events/${event.id}`,
          });
        }
      }
    }
  }

  if (input.check_loans !== false) {
    const loans = q<any>(
      `SELECT l.id, l.code, l.purpose, l.starts_at, l.due_at, l.room_id, l.teacher_id,
              CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, u.display_name AS teacher_name
       FROM loans l LEFT JOIN rooms r ON r.id = l.room_id LEFT JOIN users u ON u.id = l.teacher_id
       WHERE l.id != ? AND l.status IN ('requested','approved','issued','overdue')
         AND l.starts_at < ? AND l.due_at > ?
       ORDER BY l.starts_at`,
    ).all(exclude_loan_id || "", ends_at, starts_at);
    for (const loan of loans) {
      if (room_id && loan.room_id === room_id) {
        add({
          kind: "room",
          id: loan.id,
          title: `Ausleihe ${loan.code}`,
          starts_at: loan.starts_at,
          ends_at: loan.due_at,
          detail: `Raum ${loan.room_name || ""} ist für Ausleihe ${loan.code} reserviert.`,
          link: `/loans/${loan.id}`,
        });
      }
      if (itemIds.length) {
        const reserved = q<any>(
          `SELECT DISTINCT i.id, i.name FROM loan_items li JOIN items i ON i.id = li.item_id
           WHERE li.loan_id = ? AND li.returned = 0 AND li.item_id IN (${placeholders(itemIds)})`,
        ).all(loan.id, ...itemIds);
        if (reserved.length) {
          add({
            kind: "loan",
            id: loan.id,
            title: `Ausleihe ${loan.code}`,
            starts_at: loan.starts_at,
            ends_at: loan.due_at,
            detail: `Geräte bereits reserviert: ${reserved.map((entry: any) => entry.name).join(", ")}.`,
            link: `/loans/${loan.id}`,
          });
        }
      }
      if (crewIds.length && loan.teacher_id && crewIds.includes(loan.teacher_id)) {
        add({
          kind: "crew",
          id: loan.id,
          title: `Ausleihe ${loan.code}`,
          starts_at: loan.starts_at,
          ends_at: loan.due_at,
          detail: `${loan.teacher_name || "Lehrkraft"} hat in diesem Zeitraum eine Ausleihe (${loan.code}).`,
          link: `/loans/${loan.id}`,
        });
      }
    }
  }
  return conflicts;
}

/**
 * Free item alternatives in the same category for a time window. Used by the
 * reservation assistant when selected devices are already blocked.
 */
export function alternativeItems(input: {
  category?: string | null;
  starts_at: number;
  ends_at: number;
  exclude_item_ids?: string[];
  limit?: number;
}) {
  const excluded = new Set(input.exclude_item_ids || []);
  const rows = q<any>(
    `SELECT i.id, i.inv_no, i.name, i.category, i.status, i.model, i.requires_charge,
            (SELECT count(*) FROM loan_items li JOIN loans l ON l.id = li.loan_id
             WHERE li.item_id = i.id AND li.returned = 0
               AND l.status IN ('requested','approved','issued','overdue')
               AND l.starts_at < ? AND l.due_at > ?) AS conflicts
     FROM items i
     WHERE i.archived = 0 AND i.status IN ('available','internal')
       ${input.category ? "AND i.category = ?" : ""}
     ORDER BY i.name LIMIT 80`,
  ).all(input.ends_at, input.starts_at, ...(input.category ? [input.category] : []));
  return rows.filter((row) => !excluded.has(row.id) && !row.conflicts).slice(0, input.limit ?? 5);
}
