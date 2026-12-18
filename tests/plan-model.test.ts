import { describe, expect, test } from "bun:test";
import {
  PLAN_STALE_MS,
  groupByFloor,
  inPlanBuilding,
  isStale,
  matchesByFloor,
  planBuilding,
  roomPlanLabel,
  roomSearchText,
} from "../src/web/js/plan-model.js";

const rooms = [
  {
    id: "eg-1",
    name: "102",
    building: "Schulzentrum Lintorf",
    floor: "EG",
    plan_x: 10,
    plan_y: 20,
    tech: ["Beamer"],
    connections: ["HDMI"],
    network: { score: 82, sample: { ts: 1000 } },
    notes: "Biologie",
  },
  {
    id: "eg-2",
    name: "Physik",
    building: "Schulzentrum Lintorf",
    floor: "EG",
    plan_x: 30,
    plan_y: 40,
    tech: [],
    connections: [],
  },
  {
    id: "og-1",
    name: "Physik Übung",
    building: "Schulzentrum Lintorf",
    floor: "1. OG",
    plan_x: 50,
    plan_y: 60,
  },
  {
    id: "otherBuilding",
    name: "Physik Außenstelle",
    building: "Außenstelle",
    floor: "EG",
    plan_x: 70,
    plan_y: 80,
  },
  { id: "no-position", name: "Physik ohne Plan", building: "Schulzentrum Lintorf", floor: "EG" },
];

const plans = [
  { key: "eg", label: "Erdgeschoss" },
  { key: "1og", label: "1. Obergeschoss" },
];

describe("plan model", () => {
  test("searches names, rooms, technology and notes", () => {
    expect(roomSearchText(rooms[0])).toContain("biologie");
    expect(roomSearchText(rooms[0])).toContain("hdmi");
    expect(roomSearchText(rooms[0])).toContain("102");
  });

  test("keeps markers of the active floor and finds other floors", () => {
    const inBuilding = rooms.filter((room) => inPlanBuilding(room, "Schulzentrum Lintorf"));
    const result = matchesByFloor(inBuilding, "physik", "eg");
    expect(result.local.map((room) => room.id)).toEqual(["eg-2"]);
    expect(result.other.map((room) => room.id)).toEqual(["og-1"]);
    // Rooms without coordinates never appear as plan markers.
    expect([...result.local, ...result.other].some((room) => room.id === "no-position")).toBe(false);
    expect(matchesByFloor(rooms, "", "eg")).toEqual({ local: [], other: [] });
  });

  test("groups other-floor matches by tab order and drops floors without a tab", () => {
    const result = matchesByFloor(rooms, "physik", "eg");
    expect(groupByFloor(result.other, plans)).toMatchObject([
      { key: "1og", label: "1. Obergeschoss", rooms: [{ id: "og-1" }] },
    ]);
  });

  test("prefers an explicit plan building and otherwise the dominant positioned one", () => {
    expect(planBuilding(rooms, "eg", "Außenstelle")).toBe("Außenstelle");
    expect(planBuilding(rooms, "eg")).toBe("Schulzentrum Lintorf");
    expect(planBuilding([], "eg")).toBe("");
  });

  test("marks only measurements older than a day as stale", () => {
    const now = 100 * PLAN_STALE_MS;
    expect(isStale(now - PLAN_STALE_MS + 1, now)).toBe(false);
    expect(isStale(now - PLAN_STALE_MS - 1, now)).toBe(true);
    expect(isStale(null, now)).toBe(false);
    expect(roomPlanLabel(rooms[0])).toContain("Qualität 82 von 100");
  });
});
