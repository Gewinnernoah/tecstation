import { esc, icon } from "./ui.js";

export const NAV = [
  {
    group: "Arbeitsbereich",
    items: [
      { path: "/dashboard", label: "Übersicht", icon: "grid" },
      { path: "/my-day", label: "Mein Tag", icon: "sun" },
      { path: "/loans", label: "Meine Ausleihen", icon: "clock", perm: "lending.request", badge: "overdue" },
      { path: "/calendar", label: "Kalender", icon: "calendar", perm: "inventory.view" },
      { path: "/tasks", label: "Aufgaben", icon: "list", perm: "tasks.view", badge: "my_tasks" }
    ]
  },
  {
    group: "Ausstattung",
    items: [
      { path: "/inventory", label: "Inventar", icon: "box", perm: "inventory.view", badge: "overdue" },
      { path: "/scan", label: "Mobiler Scan", icon: "scan", permAny: ["inventory.audit", "lending.process", "inventory.view"] },
      { path: "/reserve", label: "Reservieren", icon: "calendar", perms: ["lending.request", "inventory.view"] },
      { path: "/lending", label: "Ausleihtheke", icon: "scan", perm: "lending.process", badge: "loans_pending" },
      { path: "/inventory/repairs", label: "Reparaturen", icon: "wrench", perm: "inventory.manage" }
    ]
  },
  {
    group: "Support",
    items: [
      { path: "/tickets", label: "Tickets", icon: "ticket", badge: "tickets_open" },
      { path: "/prints", label: "3D-Druck", icon: "printer", perm: "prints.request", badge: "prints_queue" },
      { path: "/events", label: "Veranstaltungen", icon: "star", perm: "events.view" },
      { path: "/kb", label: "Hilfe-Center", icon: "book" }
    ]
  },
  {
    group: "Gebäude",
    items: [
      { path: "/rooms", label: "Räume & Plan", icon: "map", perm: "monitoring.view" },
      { path: "/monitoring", label: "Netzwerk", icon: "activity", perm: "monitoring.view" },
      { path: "/analytics", label: "Auswertungen", icon: "chart", perm: "analytics.view" },
      { path: "/insights", label: "Hinweise", icon: "zap", perm: "insights.view", badge: "insights" }
    ]
  },
  {
    group: "Sicherheit",
    items: [
      { path: "/vault", label: "Passwörter", icon: "key", prefix: "passwords." }
    ]
  },
  {
    group: "Administration",
    items: [
      { path: "/admin/users", label: "Benutzer", icon: "users", perm: "users.manage" },
      { path: "/admin/import", label: "Datenimport", icon: "upload", permAny: ["users.manage", "inventory.manage", "monitoring.manage"] },
      { path: "/admin/settings", label: "Einstellungen", icon: "settings", perm: "settings.manage" },
      { path: "/admin/plugins", label: "Erweiterungen", icon: "layers", perm: "settings.manage" },
      { path: "/admin/audit", label: "Audit-Protokoll", icon: "list", perm: "audit.view" },
      { path: "/admin/diagnostics", label: "Diagnose", icon: "cpu", perm: "diagnostics.view" },
      { path: "/system-check", label: "Systemcheck", icon: "shield", perm: "diagnostics.view" }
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
    const items = group.items.filter((item) => (!item.perm || perms.has(item.perm)) && (!item.permAny || item.permAny.some((perm) => perms.has(perm))) && (!item.perms || item.perms.every((perm) => perms.has(perm))) && (!item.prefix || [...perms].some((perm) => perm.startsWith(item.prefix))));
    if (!items.length)
      return "";
    return `<div class="nav-group"><div class="nav-group-title">${esc(group.group)}</div>${items.map((item) => {
      const count = item.badge ? badgeValue(state, item.badge) : 0;
      return `<a class="nav-link" href="#${item.path}" data-nav-path="${esc(item.path)}" title="${esc(item.label)}">
          ${icon(item.icon, 18)}<span class="nav-label">${esc(item.label)}</span>
          ${count ? `<span class="nav-badge ${badgeClass(item.badge)}" data-badge="${esc(item.badge)}">${count > 99 ? "99+" : count}</span>` : ""}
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
