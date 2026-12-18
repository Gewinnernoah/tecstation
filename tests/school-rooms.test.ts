import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  LINTORF_BUILDING,
  LINTORF_ROOMS,
  ensureSchoolRooms,
  lintorfSeedKey,
  purgeDemoRooms,
} from "../src/server/school-rooms";

function memoryDatabase() {
  const database = new Database(":memory:");
  database.exec(`
    CREATE TABLE rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      building TEXT,
      floor TEXT,
      plan_x REAL,
      plan_y REAL,
      seats INTEGER,
      tech TEXT DEFAULT '[]',
      connections TEXT DEFAULT '[]',
      status TEXT DEFAULT 'ok',
      notes TEXT,
      gateway_ip TEXT,
      requires_adapter TEXT,
      is_demo INTEGER DEFAULT 0,
      seed_key TEXT,
      archived INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX idx_rooms_seed_key ON rooms(seed_key) WHERE seed_key IS NOT NULL;
  `);
  return database;
}

describe("Lintorf baseline rooms", () => {
  test("contains the complete, unique equipment-list catalog", () => {
    expect(LINTORF_ROOMS).toHaveLength(66);
    expect(new Set(LINTORF_ROOMS.map((room) => room.name)).size).toBe(66);
    expect(LINTORF_ROOMS.filter((room) => room.tech.length > 0)).toHaveLength(41);
    expect(LINTORF_ROOMS.filter((room) => room.floor === "EG")).toHaveLength(22);
    expect(LINTORF_ROOMS.filter((room) => room.floor === "1. OG")).toHaveLength(21);
    expect(LINTORF_ROOMS.filter((room) => room.floor === "2. OG")).toHaveLength(17);
    expect(LINTORF_ROOMS.filter((room) => room.floor === "3. OG")).toHaveLength(6);
    expect(LINTORF_ROOMS.every((room) => room.planX >= 0 && room.planX <= 100 && room.planY >= 0 && room.planY <= 100)).toBe(true);
    expect(new Set(LINTORF_ROOMS.map((room) => lintorfSeedKey(room.name))).size).toBe(66);
    expect(LINTORF_ROOMS.find((room) => room.name === "102")).toMatchObject({
      status: "maintenance",
      tech: ["Beamer (Deckenmontage)", "Mitsubishi", "Defekt"],
    });
  });

  test("seeds idempotently and preserves edited room data", () => {
    const database = memoryDatabase();
    expect(ensureSchoolRooms(database)).toBe(66);
    expect(ensureSchoolRooms(database)).toBe(0);

    const row = database.query("SELECT id, tech, status, is_demo, seed_key, archived FROM rooms WHERE name = '102' AND building = ?").get(LINTORF_BUILDING) as any;
    expect(row.is_demo).toBe(0);
    expect(row.seed_key).toBe("lintorf:102");
    expect(row.archived).toBe(0);
    expect(row.status).toBe("maintenance");
    expect(JSON.parse(row.tech)).toContain("Defekt");
    database.query("UPDATE rooms SET tech = ? WHERE id = ?").run(JSON.stringify(["Eigene Technik"]), row.id);
    expect(ensureSchoolRooms(database)).toBe(0);
    expect(JSON.parse((database.query("SELECT tech FROM rooms WHERE id = ?").get(row.id) as any).tech)).toEqual(["Eigene Technik"]);

    database.query("UPDATE rooms SET floor = '1. OG', plan_x = 44.4, plan_y = 55.5 WHERE id = ?").run(row.id);
    expect(ensureSchoolRooms(database)).toBe(0);
    expect(database.query("SELECT floor, plan_x, plan_y FROM rooms WHERE id = ?").get(row.id)).toMatchObject({
      floor: "1. OG",
      plan_x: 44.4,
      plan_y: 55.5,
    });

    database.query("UPDATE rooms SET plan_x = 12.5, plan_y = NULL WHERE id = ?").run(row.id);
    expect(ensureSchoolRooms(database)).toBe(0);
    expect(database.query("SELECT floor, plan_x, plan_y FROM rooms WHERE id = ?").get(row.id)).toMatchObject({
      floor: "1. OG",
      plan_x: 12.5,
      plan_y: 28,
    });

    database.query("UPDATE rooms SET floor = NULL, plan_x = NULL, plan_y = NULL WHERE id = ?").run(row.id);
    expect(ensureSchoolRooms(database)).toBe(0);
    expect(database.query("SELECT floor, plan_x, plan_y FROM rooms WHERE id = ?").get(row.id)).toMatchObject({
      floor: "EG",
      plan_x: 75.5,
      plan_y: 28,
    });

    database.close();
  });

  test("removes only rooms marked as demo data", () => {
    const database = memoryDatabase();
    ensureSchoolRooms(database);
    database.query(
      "INSERT INTO rooms (id, name, building, floor, tech, connections, status, is_demo, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,?,?)"
    ).run("demo-room", "Demo room", "Gebäude A", "Erdgeschoss", "[]", "[]", "ok", 1, 1);

    expect(purgeDemoRooms(database)).toBe(1);
    expect((database.query("SELECT count(*) AS c FROM rooms").get() as any).c).toBe(66);
    expect(database.query("SELECT id FROM rooms WHERE id = 'demo-room'").get()).toBeNull();
    database.close();
  });

  test("keeps renamed or moved baseline rooms without creating duplicates", () => {
    const database = memoryDatabase();
    ensureSchoolRooms(database);
    const row = database.query("SELECT id FROM rooms WHERE seed_key = 'lintorf:102'").get() as any;

    database.query("UPDATE rooms SET name = '102 Physik', building = 'Gebäude X' WHERE id = ?").run(row.id);
    expect(ensureSchoolRooms(database)).toBe(0);

    const count = database.query("SELECT count(*) AS c FROM rooms").get() as any;
    const renamed = database.query("SELECT name, building, seed_key, archived FROM rooms WHERE id = ?").get(row.id) as any;
    const oldIdentity = database.query("SELECT count(*) AS c FROM rooms WHERE name = '102' AND building = ?").get(LINTORF_BUILDING) as any;
    database.close();

    expect(count.c).toBe(66);
    expect(renamed).toMatchObject({
      name: "102 Physik",
      building: "Gebäude X",
      seed_key: "lintorf:102",
      archived: 0,
    });
    expect(oldIdentity.c).toBe(0);
  });

  test("does not recreate an archived baseline room on restart", () => {
    const database = memoryDatabase();
    ensureSchoolRooms(database);
    const row = database.query("SELECT id FROM rooms WHERE seed_key = 'lintorf:102'")
      .get() as any;

    // The DELETE route archives baseline rooms; a restart must leave the row
    // archived instead of inserting a second copy.
    database.query("UPDATE rooms SET archived = 1 WHERE id = ?").run(row.id);
    expect(ensureSchoolRooms(database)).toBe(0);

    const count = database.query("SELECT count(*) AS c FROM rooms").get() as any;
    const archived = database.query("SELECT archived, seed_key FROM rooms WHERE id = ?").get(row.id) as any;
    database.close();

    expect(count.c).toBe(66);
    expect(archived).toMatchObject({ archived: 1, seed_key: "lintorf:102" });
  });

  test("backfills a stable key on an existing baseline room", () => {
    const database = memoryDatabase();
    database.query(
      `INSERT INTO rooms (id, name, building, floor, plan_x, plan_y, tech, connections, status, created_at, updated_at)
       VALUES ('legacy-102', '102', ?, 'EG', 10, 20, '[]', '[]', 'ok', 1, 1)`
    ).run(LINTORF_BUILDING);

    expect(ensureSchoolRooms(database)).toBe(65);
    const row = database.query("SELECT seed_key, archived FROM rooms WHERE id = 'legacy-102'")
      .get() as any;
    const count = database.query("SELECT count(*) AS c FROM rooms").get() as any;
    database.close();

    expect(row).toMatchObject({ seed_key: "lintorf:102", archived: 0 });
    expect(count.c).toBe(66);
  });
});
