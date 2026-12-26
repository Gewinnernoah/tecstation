import { planFloorKey } from "./room-plan.js";
import { roomDisplayLabel, roomNumberLabel } from "../../shared/domain.js";

/** A room measured longer ago than this is marked as stale on the plan. */
export const PLAN_STALE_MS = 24 * 3600000;

export function roomSearchText(room) {
  return [
    room.name,
    room.number,
    roomNumberLabel(room.number),
    room.building,
    room.floor,
    room.notes,
    ...(room.tech || []).map((tech) => typeof tech === "string" ? tech : tech?.name),
    ...(room.connections || []).map((connection) => typeof connection === "string" ? connection : connection?.name)
  ].filter(Boolean).join(" ").toLowerCase();
}

export function isStale(ts, now = Date.now()) {
  const value = Number(ts);
  return Number.isFinite(value) && value > 0 && now - value > PLAN_STALE_MS;
}

export function floorRooms(rooms, floorKey) {
  return (rooms || []).filter((room) => planFloorKey(room.floor) === floorKey);
}

/**
 * Plans are stored per floor, not per building. Prefer an explicit building on
 * the plan and otherwise use the building that actually has positioned rooms on
 * that floor, so renamed or imported buildings keep working.
 */
export function planBuilding(rooms, floorKey, explicit) {
  if (explicit)
    return String(explicit);
  const counts = new Map();
  const count = (room) => {
    const building = String(room.building || "");
    if (building)
      counts.set(building, (counts.get(building) || 0) + 1);
  };
  const roomsOnFloor = (rooms || []).filter((room) => planFloorKey(room.floor) === floorKey);
  roomsOnFloor.filter((room) => room.plan_x != null && room.plan_y != null).forEach(count);
  // Before any room is positioned, fall back to the building of the floor's rooms.
  if (!counts.size)
    roomsOnFloor.forEach(count);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"))[0]?.[0] || "";
}

export function inPlanBuilding(room, building) {
  return !building || String(room.building || "") === building;
}

/** Plan markers exist only for rooms with coordinates; search mirrors that. */
export function matchesByFloor(rooms, query, floorKey) {
  const needle = String(query || "").trim().toLowerCase();
  const local = [];
  const other = [];
  if (!needle)
    return { local, other };
  for (const room of rooms || []) {
    if (room.plan_x == null || room.plan_y == null)
      continue;
    if (!roomSearchText(room).includes(needle))
      continue;
    const key = planFloorKey(room.floor);
    if (key === floorKey)
      local.push(room);
    else
      other.push(room);
  }
  return { local, other };
}

/** Group matches by the floor tab they can be opened on, preserving tab order. */
export function groupByFloor(rooms, plans) {
  const list = plans || [];
  const groups = new Map(list.map((plan) => [plan.key, []]));
  for (const room of rooms || []) {
    const key = planFloorKey(room.floor);
    if (!key || !groups.has(key))
      continue;
    groups.get(key).push(room);
  }
  return list
    .filter((plan) => (groups.get(plan.key) || []).length)
    .map((plan) => ({ key: plan.key, label: plan.label || plan.key, rooms: groups.get(plan.key) }));
}

export function roomPlanLabel(room) {
  const parts = [roomDisplayLabel(room), [room.building, room.floor].filter(Boolean).join(" ")];
  if (room.network?.sample)
    parts.push(`Qualität ${room.network.score} von 100`);
  else
    parts.push("keine Netzwerkdaten");
  if (isStale(room.network?.sample?.ts))
    parts.push("Messwerte veraltet");
  return parts.filter(Boolean).join(", ");
}
