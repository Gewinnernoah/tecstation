import { esc, icon } from "./ui.js";

export const NAV = [
  {
    group: "Arbeitsbereich",
    items: [
      { path: "/dashboard", label: "Übersicht", icon: "grid" },
      { path: "/my-day", label: "Mein Tag", icon: "sun", hideRoles: ["teacher"] },
      { path: "/loans", label: "Meine Ausleihen", icon: "clock", perm: "lending.request", badge: "overdue" },
      { path: "/calendar", label: "Kalender", icon: "calendar", perm: "inventory.view" },
      { path: "/tasks", label: "Aufgaben", icon: "list", perm: "tasks.view", badge: "my_tasks" }
    ]
  },
  {
    group: "Ausstattung",
    items: [
      { path: "/inventory", label: "Inventar", icon: "box", perm: "inventory.view", badge: "overdue", hideRoles: ["teacher"] },
      { path: "/scan", label: "Mobiler Scan", icon: "scan", permAny: ["inventory.audit", "lending.process", "inventory.view"], hideRoles: ["teacher"] },
      { path: "/reserve", label: "Reservieren", icon: "calendar", perms: ["lending.request", "inventory.view"], hideRoles: ["teacher"] },
      { path: "/lending", label: "Ausleihtheke", icon: "scan", perm: "lending.process", badge: "loans_pending", hideRoles: ["teacher"] },
      { path: "/inventory/repairs", label: "Reparaturen", icon: "wrench", perm: "inventory.manage", hideRoles: ["teacher"] },
      { path: "/maintenance", label: "Prüfung & Wartung", icon: "wrench", perm: "inventory.manage", hideRoles: ["teacher"] }
    ]
  },
  {
    group: "Support",
    items: [
      { path: "/tickets", label: "Tickets", icon: "ticket", perm: "tickets.view", badge: "tickets_open" },
      { path: "/kb", label: "Hilfe-Center", icon: "book" }
    ]
  },
  {
    group: "Gebäude",
    items: [
      { path: "/rooms", label: "Räume & Plan", icon: "map", perm: "members.view" },
      { path: "/analytics", label: "Auswertungen", icon: "chart", roles: ["admin"] },
      { path: "/insights", label: "Hinweise", icon: "zap", perm: "insights.view", badge: "insights" }
    ]
  },
  {
    group: "Administration",
    items: [
      { path: "/admin/users", label: "Benutzer", icon: "users", perm: "users.manage" },
      { path: "/admin/settings", label: "Einstellungen", icon: "settings", perm: "settings.manage" },
      { path: "/admin/audit", label: "Audit-Protokoll", icon: "list", perm: "audit.view" },
      { path: "/admin/diagnostics", label: "Diagnose", icon: "cpu", roles: ["admin"] },
      { path: "/system-check", label: "Systemcheck", icon: "shield", roles: ["admin"] }
    ]
  }
];

export function badgeValue(state, key) {
  const value = state.badges?.[key] || 0;
  return value > 0 ? value : 0;
}

export function badgeClass(key) {
  if (key === "overdue" || key === "insights")
    return "nav-badge--hot";
  if (key === "loans_pending" || key === "prints_queue" || key === "my_tasks")
    return "nav-badge--warn";
  return "";
}

export function navHtml(state) {
  const perms = new Set(state.me?.user?.permissions || []);
  return NAV.map((group) => {
    const items = group.items.filter((item) => (state.me?.user?.role === "admin" || !item.perm || perms.has(item.perm)) && (!item.permAny || item.permAny.some((perm) => perms.has(perm))) && (!item.perms || item.perms.every((perm) => perms.has(perm))) && (!item.prefix || [...perms].some((perm) => perm.startsWith(item.prefix))) && (!item.hideRoles || !item.hideRoles.includes(state.me?.user?.role)) && (!item.roles || item.roles.includes(state.me?.user?.role)));
    if (!items.length)
      return "";
    return `<div class="nav-group" role="group" aria-label="${esc(group.group)}"><div class="nav-group-title" aria-hidden="true">${esc(group.group)}</div>${items.map((item) => {
      const count = item.badge ? badgeValue(state, item.badge) : 0;
      const accessibleLabel = count ? `${item.label}, ${count} ${count === 1 ? "Hinweis" : "Hinweise"}` : item.label;
      return `<a class="nav-link" href="#${item.path}" data-nav-path="${esc(item.path)}" title="${esc(item.label)}" aria-label="${esc(accessibleLabel)}">
          ${icon(item.icon, 18)}<span class="nav-label">${esc(item.label)}</span>
          ${count ? `<span class="nav-badge ${badgeClass(item.badge)}" data-badge="${esc(item.badge)}" aria-hidden="true">${count > 99 ? "99+" : count}</span>` : ""}
        </a>`;
    }).join("")}</div>`;
  }).join("");
}

export function updateActiveNav(path) {
  const links = [...document.querySelectorAll("[data-nav-path]")];
  let activeTarget = null;
  for (const el of links) {
    const target = el.getAttribute("data-nav-path");
    const matches = path === target || target !== "/dashboard" && path.startsWith(target + "/");
    if (matches && (!activeTarget || target.length > activeTarget.length)) activeTarget = target;
  }
  links.forEach((el) => {
    const active = el.getAttribute("data-nav-path") === activeTarget;
    el.classList.toggle("active", active);
    if (active) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
}
