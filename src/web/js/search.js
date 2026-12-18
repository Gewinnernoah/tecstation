import { roomPlanHref } from "./room-plan.js";

export const SEARCH_GROUPS = [
  {
    key: "items",
    label: "Geräte",
    href: (row) => `/inventory/${row.id}`,
    title: (row) => `${row.name} · ${row.inv_no}`,
    sub: (row) => row.status
  },
  {
    key: "tickets",
    label: "Tickets",
    href: (row) => `/tickets/${row.id}`,
    title: (row) => `${row.code} · ${row.title}`,
    sub: (row) => row.status
  },
  {
    key: "loans",
    label: "Ausleihen",
    href: (row) => `/loans/${row.id}`,
    title: (row) => `${row.code} · ${row.teacher_name || ""}`,
    sub: (row) => row.status
  },
  {
    key: "prints",
    label: "Druckaufträge",
    href: (row) => `/prints/${row.id}`,
    title: (row) => `${row.code} · ${row.title}`,
    sub: (row) => row.status
  },
  {
    key: "tasks",
    label: "Aufgaben",
    href: (row) => `/tasks/task/${row.id}`,
    title: (row) => `${row.project_name} · ${row.title}`,
    sub: (row) => row.status
  },
  {
    key: "kb",
    label: "Hilfe",
    href: (row) => `/kb/${row.slug}`,
    title: (row) => row.title,
    sub: (row) => row.category
  },
  {
    key: "rooms",
    label: "Räume",
    href: (row) => `/rooms/${row.id}`,
    title: (row) => row.name,
    sub: (row) => row.building,
    action: (row) => ({ href: roomPlanHref(row), label: "Plan", icon: "map" })
  }
];

/** Build the ordered result groups used by the search modal. */
export function searchResultGroups(data = {}) {
  return SEARCH_GROUPS
    .map((group) => ({
      ...group,
      rows: Array.isArray(data[group.key]) ? data[group.key] : []
    }))
    .filter((group) => group.rows.length)
    .map((group) => [group.label, group.rows, group.href, group.title, group.sub, group.action]);
}

/** Enter opens the first row of the first visible group. */
export function firstSearchHref(groups) {
  const firstGroup = groups?.[0];
  const firstRow = firstGroup?.[1]?.[0];
  return firstGroup && firstRow ? firstGroup[2](firstRow) : null;
}

export function isSearchTermReady(value) {
  return String(value ?? "").trim().length >= 2;
}
