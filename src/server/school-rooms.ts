import { randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";

/**
 * Baseline rooms from the Schulzentrum Lintorf equipment list. These are
 * installed with every fresh data directory and are deliberately independent
 * of the demo dataset: purging demo data must not remove the school's rooms.
 */
export const LINTORF_BUILDING = "Schulzentrum Lintorf";
export const LINTORF_SEED_PREFIX = "lintorf:";

/** Stable identity for a baseline room; renaming it in the app must not change it. */
export function lintorfSeedKey(name: string): string {
  return `${LINTORF_SEED_PREFIX}${name}`;
}

export type SchoolRoomSeed = {
  name: string;
  floor: string;
  planX: number;
  planY: number;
  tech: string[];
  notes?: string;
  status?: string;
};

export const LINTORF_ROOMS: SchoolRoomSeed[] = [
  { name: "102", floor: "EG", planX: 75.5, planY: 28, tech: ["Beamer (Deckenmontage)", "Mitsubishi", "Defekt"], notes: "UPH2/Physik · Beamer defekt", status: "maintenance" },
  { name: "104", floor: "EG", planX: 69.5, planY: 21, tech: ["Beamer (Deckenmontage)", "ViewSonic"], notes: "UCH2/Chemie" },
  { name: "128", floor: "EG", planX: 40.8, planY: 22, tech: ["Beamer (Deckenmontage)", "Mitsubishi", "Klein"], notes: "UEK/Erdkunde" },
  { name: "145", floor: "EG", planX: 46, planY: 93, tech: [], notes: "Lehrerzimmer" },
  { name: "146", floor: "EG", planX: 50, planY: 94, tech: [], notes: "Kleines Lehrerzimmer" },
  { name: "147a", floor: "EG", planX: 55, planY: 92, tech: ["Mitsubishi EX240U", "Epson EMP-X5", "ViewSonic", "Acer H6518STi", "DLP-Set + Zoom", "Kopplung Beamer EX240U mit Fernbedienung CR 006E"], notes: "Lehrerbibliothek · Ausleihe/Inventar" },
  { name: "160", floor: "EG", planX: 47, planY: 52, tech: ["Beamer (Deckenmontage)"], notes: "Aula" },
  { name: "161", floor: "EG", planX: 39.5, planY: 44, tech: [], notes: "HP/Physik" },
  { name: "164", floor: "EG", planX: 34.5, planY: 22, tech: ["Beamer (Deckenmontage)", "Mitsubishi", "Klein"], notes: "UPH/Physik" },
  { name: "165", floor: "EG", planX: 29, planY: 22, tech: ["Beamer (Deckenmontage)", "ViewSonic"], notes: "UBI/Biologie" },
  { name: "168", floor: "EG", planX: 36, planY: 30, tech: ["Beamer (Deckenmontage)", "Mitsubishi", "Klein"], notes: "HBI/Biologie" },
  { name: "170", floor: "EG", planX: 25, planY: 46, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Musik I" },
  { name: "173", floor: "EG", planX: 25, planY: 31, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Musik II" },
  { name: "174", floor: "EG", planX: 21.5, planY: 20, tech: ["Beamer (Deckenmontage)", "ViewSonic"], notes: "UCH/Chemie" },
  { name: "178", floor: "EG", planX: 10, planY: 31, tech: ["Beamer (Deckenmontage)", "Epson"], notes: "Kunst II" },
  { name: "179", floor: "EG", planX: 10, planY: 39, tech: ["Beamer (Deckenmontage)", "ViewSonic"], notes: "Kunst I" },
  { name: "181", floor: "EG", planX: 10, planY: 47, tech: [], notes: "Kunst" },
  { name: "185", floor: "EG", planX: 22.5, planY: 57, tech: [], notes: "Lernraum" },
  { name: "188", floor: "EG", planX: 10, planY: 70, tech: [], notes: "Intercom" },
  { name: "189", floor: "EG", planX: 18, planY: 57, tech: [], notes: "Schülervertretung" },
  { name: "193", floor: "EG", planX: 30, planY: 75, tech: [], notes: "Übermittagsbetreuung" },
  { name: "234", floor: "1. OG", planX: 37.5, planY: 55, tech: [], notes: "Selbstlernzentrum" },
  { name: "237", floor: "1. OG", planX: 37.8, planY: 70, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Latein/Spanisch" },
  { name: "238", floor: "1. OG", planX: 37.8, planY: 77, tech: ["Beamer (Deckenmontage)", "ViewSonic"], notes: "Latein/Spanisch" },
  { name: "239", floor: "1. OG", planX: 42.8, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Latein/Spanisch" },
  { name: "240", floor: "1. OG", planX: 47.8, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Latein/Spanisch" },
  { name: "241", floor: "1. OG", planX: 52.2, planY: 77, tech: ["Beamer (mobil)", "Acer", "Acer Wireless Adapter"], notes: "Willkommensklasse" },
  { name: "242", floor: "1. OG", planX: 52.2, planY: 70, tech: ["Beamer (Deckenmontage)", "Mitsubishi", "Klein"], notes: "Jensen" },
  { name: "247", floor: "1. OG", planX: 31, planY: 49, tech: [] },
  { name: "249", floor: "1. OG", planX: 25, planY: 49, tech: [] },
  { name: "251", floor: "1. OG", planX: 18.3, planY: 55, tech: [], notes: "Lager Technikservice" },
  { name: "252", floor: "1. OG", planX: 19, planY: 49, tech: [], notes: "Technikservice" },
  { name: "253", floor: "1. OG", planX: 13, planY: 55, tech: [], notes: "Winter" },
  { name: "254", floor: "1. OG", planX: 13, planY: 49, tech: ["Beamer (mobil)", "Acer", "Acer Wireless Adapter"], notes: "Willkommensklasse" },
  { name: "255", floor: "1. OG", planX: 6.5, planY: 49, tech: ["Beamer (Deckenmontage)", "Mitsubishi"] },
  { name: "256", floor: "1. OG", planX: 6.5, planY: 55, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Schmidt" },
  { name: "259", floor: "1. OG", planX: 6.5, planY: 70, tech: ["Beamer (Deckenmontage)", "Mitsubishi", "Klein"], notes: "Bohn" },
  { name: "260", floor: "1. OG", planX: 6.5, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Gerstenberger" },
  { name: "261", floor: "1. OG", planX: 12.5, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi", "Privat"], notes: "Hellmann · Privatgerät" },
  { name: "262", floor: "1. OG", planX: 18.5, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Englisch" },
  { name: "263", floor: "1. OG", planX: 23.5, planY: 77, tech: ["Beamer (mobil)", "Epson"] },
  { name: "264", floor: "1. OG", planX: 23.5, planY: 70, tech: [], notes: "Noske" },
  { name: "314", floor: "2. OG", planX: 53.2, planY: 28, tech: [], notes: "Teamraum" },
  { name: "315", floor: "2. OG", planX: 47.9, planY: 28, tech: [], notes: "Klausurraum" },
  { name: "316", floor: "2. OG", planX: 42.7, planY: 28, tech: [], notes: "Klausurraum" },
  { name: "317", floor: "2. OG", planX: 37.5, planY: 28, tech: [], notes: "Klausurraum" },
  { name: "318", floor: "2. OG", planX: 37.5, planY: 35.5, tech: [], notes: "Klausurraum" },
  { name: "323", floor: "2. OG", planX: 37.7, planY: 70, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Deutsch" },
  { name: "324", floor: "2. OG", planX: 37.7, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Deutsch" },
  { name: "325", floor: "2. OG", planX: 42.6, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Deutsch" },
  { name: "326", floor: "2. OG", planX: 47.6, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Zimmermann" },
  { name: "327", floor: "2. OG", planX: 52.2, planY: 77, tech: [], notes: "Deutsch" },
  { name: "328", floor: "2. OG", planX: 52.2, planY: 70, tech: ["Beamer (mobil)", "Mitsubishi"], notes: "Deutsch" },
  { name: "333", floor: "2. OG", planX: 9.5, planY: 70, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Mathematik" },
  { name: "334", floor: "2. OG", planX: 9.5, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Mathematik" },
  { name: "335", floor: "2. OG", planX: 14.5, planY: 77, tech: [], notes: "Mathematik" },
  { name: "336", floor: "2. OG", planX: 19.5, planY: 77, tech: ["Beamer (Deckenmontage)", "BenQ"], notes: "Mathematik" },
  { name: "337", floor: "2. OG", planX: 23.5, planY: 77, tech: ["Beamer (mobil)", "ViewSonic"], notes: "Mathematik" },
  { name: "338", floor: "2. OG", planX: 23.5, planY: 70, tech: ["Beamer (mobil)", "Mitsubishi"], notes: "Mathematik" },
  { name: "402", floor: "3. OG", planX: 9.5, planY: 70.5, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Klasse 5a" },
  { name: "403", floor: "3. OG", planX: 9.5, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Klasse 5b" },
  { name: "404", floor: "3. OG", planX: 14.5, planY: 77, tech: ["Beamer (mobil)", "Mitsubishi"], notes: "Klasse 5c" },
  { name: "405", floor: "3. OG", planX: 19, planY: 77, tech: ["Beamer (Deckenmontage)", "Mitsubishi"], notes: "Klasse 5d" },
  { name: "406", floor: "3. OG", planX: 24, planY: 77, tech: [], notes: "Informatik" },
  { name: "407", floor: "3. OG", planX: 24, planY: 70.5, tech: [], notes: "Informatik" },
  { name: "Sporthalle", floor: "EG", planX: 5, planY: 95, tech: [], notes: "Sporthalle" },
];

const INSERT_ROOM = `INSERT INTO rooms
  (id, name, building, floor, plan_x, plan_y, seats, tech, connections, status, notes, gateway_ip, requires_adapter, is_demo, seed_key, archived, created_at, updated_at)
  VALUES (?,?,?,?,?,?,NULL,?,?,?,?,NULL,NULL,0,?,0,?,?)`;

type ExistingRoom = {
  id: string;
  floor: string | null;
  plan_x: number | null;
  plan_y: number | null;
  archived: number | null;
};

/** Add missing baseline rooms and backfill plan coordinates without overwriting edited rooms. */
export function ensureSchoolRooms(database: Database): number {
  const existing = database.query("SELECT id, floor, plan_x, plan_y, archived FROM rooms WHERE seed_key = ?");
  const legacy = database.query(
    "SELECT id, floor, plan_x, plan_y, archived FROM rooms WHERE name = ? AND building = ? AND seed_key IS NULL ORDER BY rowid LIMIT 1"
  );
  const assignSeedKey = database.prepare("UPDATE rooms SET seed_key = ? WHERE id = ?");
  const updatePlan = database.prepare(`
    UPDATE rooms
    SET floor = CASE WHEN floor IS NULL OR floor = '' THEN ? ELSE floor END,
        plan_x = COALESCE(plan_x, ?), plan_y = COALESCE(plan_y, ?), updated_at = ?
    WHERE id = ?
  `);
  const insert = database.prepare(INSERT_ROOM);
  const ts = Date.now();
  let created = 0;

  database.transaction(() => {
    for (const room of LINTORF_ROOMS) {
      const seedKey = lintorfSeedKey(room.name);
      let row = existing.get(seedKey) as ExistingRoom | null;
      if (!row) {
        const candidate = legacy.get(room.name, LINTORF_BUILDING) as ExistingRoom | null;
        if (candidate) {
          assignSeedKey.run(seedKey, candidate.id);
          row = candidate;
        }
      }
      if (row) {
        // A deliberately archived baseline room stays archived and is not
        // re-created or restored by a restart.
        if (row.archived)
          continue;
        if (row.plan_x == null || row.plan_y == null || !row.floor)
          updatePlan.run(room.floor, room.planX, room.planY, ts, row.id);
        continue;
      }
      insert.run(
        randomUUID(),
        room.name,
        LINTORF_BUILDING,
        room.floor,
        room.planX,
        room.planY,
        JSON.stringify(room.tech),
        "[]",
        room.status || "ok",
        room.notes || null,
        seedKey,
        ts,
        ts
      );
      created += 1;
    }

    // Baseline rooms stay non-demo even after a rename or building change.
    database.query("UPDATE rooms SET is_demo = 0 WHERE seed_key LIKE ? OR building = ?").run(
      `${LINTORF_SEED_PREFIX}%`,
      LINTORF_BUILDING
    );
  })();

  return created;
}

/** Remove only rooms explicitly created by the demo seeder. */
export function purgeDemoRooms(database: Database): number {
  const result = database.query("DELETE FROM rooms WHERE is_demo = 1").run();
  return Number(result.changes);
}
