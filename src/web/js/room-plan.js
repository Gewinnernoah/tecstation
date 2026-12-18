export function planFloorKey(value) {
  const text = String(value || "").toLowerCase();
  if (/3\.\s*(og|ober)|drittes|third/.test(text)) return "3og";
  if (/2\.\s*(og|ober)|zweites|second/.test(text)) return "2og";
  if (/1\.\s*(og|ober)|erstes|first/.test(text)) return "1og";
  if (/\beg\b|erdgeschoss|ground floor/.test(text)) return "eg";
  return "";
}

export function roomPlanHref(room) {
  const params = new URLSearchParams({ tab: "plan" });
  const floor = planFloorKey(room?.floor);
  if (floor)
    params.set("floor", floor);
  if (room?.id && room.plan_x != null && room.plan_y != null)
    params.set("room", room.id);
  return `/rooms?${params.toString()}`;
}