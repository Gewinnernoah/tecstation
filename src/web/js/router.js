import { setReadSignal } from "./api.js";
import { isKioskLocked } from "./kiosk-window.js";
import { errorPage, skeletonPage } from "./ui.js";

var registry = [];
var root = null;
var context = null;
var current = null;
var renderToken = 0;
var loadController = null;
function page(path, view) {
  const existing = registry.find((route) => route.path === path);
  if (existing) {
    if (view && !existing.view) existing.view = view;
    return;
  }
  registry.push({ path, segments: path.split("/").filter(Boolean), view });
}
/** Register one or more routes whose view module is loaded on first visit. */
function lazyPages(paths, loader) {
  for (const path of Array.isArray(paths) ? paths : [paths]) {
    if (registry.some((route) => route.path === path)) continue;
    registry.push({ path, segments: path.split("/").filter(Boolean), view: null, loader });
  }
}
function navigate(path, { replace = false } = {}) {
  const target = `#${path}`;
  if (location.hash === target) {
    refresh();
    return;
  }
  if (replace)
    history.replaceState(null, "", target);
  else
    location.hash = target;
}
function currentPath() {
  return location.hash.replace(/^#/, "").split("?")[0] || "/dashboard";
}
function currentQuery() {
  const raw = location.hash.split("?")[1] || "";
  return new URLSearchParams(raw);
}
function match(path) {
  const parts = path.split("/").filter(Boolean);
  for (const route of registry) {
    if (route.segments.length !== parts.length)
      continue;
    const params = {};
    let ok = true;
    for (let i = 0;i < route.segments.length; i++) {
      const segment = route.segments[i];
      if (segment.startsWith(":"))
        params[segment.slice(1)] = decodeURIComponent(parts[i]);
      else if (segment !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (ok)
      return { route, params };
  }
  return null;
}
function setDocumentTitle(title) {
  document.title = `${title ? `${title} · ` : ""}TEC Station`;
}
function announceRoute(message) {
  const live = document.getElementById("live-region");
  if (live) live.textContent = message;
}
function focusMain() {
  if (root) root.focus({ preventScroll: true });
}
function viewTitleFrom(rootElement, fallback = "") {
  const heading = rootElement.querySelector(".page-title, h1");
  const text = heading?.textContent?.replace(/\s+/g, " ").trim();
  return text || fallback;
}
/** Promote header titles and add table header semantics for screen readers. */
function enhanceView(container) {
  if (!container.querySelector("h1")) {
    const title = container.querySelector(".page-title");
    if (title) {
      title.setAttribute("role", "heading");
      title.setAttribute("aria-level", "1");
    }
  }
  container.querySelectorAll("table thead th").forEach((cell) => {
    if (!cell.hasAttribute("scope")) cell.setAttribute("scope", "col");
  });
  container.querySelectorAll("table tbody th").forEach((cell) => {
    if (!cell.hasAttribute("scope")) cell.setAttribute("scope", "row");
  });
}
function showRouteState(html, title, message) {
  if (!root) return;
  current?.cleanup?.();
  current = null;
  root.removeAttribute("aria-busy");
  root.innerHTML = html;
  setDocumentTitle(title);
  if (message) announceRoute(message);
  focusMain();
}
var refreshTimer = null;
async function refresh({ soft = true } = {}) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => render({ soft }), 40);
}
function shouldSkipAutoRefresh(view) {
  if (document.querySelector(".modal-backdrop"))
    return true;
  if (typeof view?.shouldSkipAutoRefresh === "function" && view.shouldSkipAutoRefresh())
    return true;
  const active = document.activeElement;
  if (active && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName))
    return true;
  return false;
}
function realtime(payload) {
  if (!current)
    return;
  const view = current.view;
  if (typeof view.realtime === "function") {
    view.realtime(payload, { refresh });
    return;
  }
  if (Array.isArray(view.refreshOn) && view.refreshOn.includes(payload.resource)) {
    if (!shouldSkipAutoRefresh(view))
      refresh();
  }
}
async function render({ soft = false } = {}) {
  if (!root || !context)
    return;
  loadController?.abort();
  loadController = null;
  let path = currentPath();
  if (isKioskLocked() && path !== "/kiosk") {
    history.replaceState(null, "", "#/kiosk");
    if (current?.path === "/kiosk")
      return;
    path = "/kiosk";
  }
  const query = currentQuery();
  const found = match(path);
  const token = ++renderToken;
  if (!found) {
    showRouteState(`<div class="page"><div class="card"><div class="card-body empty">
      <h1 class="page-title">Seite nicht gefunden</h1><p class="muted">Die Seite „${path.replace(/</g, "")}“ existiert nicht.</p>
      <a class="btn" href="#/dashboard">Zurück zur Übersicht</a></div></div></div>`, "Seite nicht gefunden", "Seite nicht gefunden");
    return;
  }
  const { route, params } = found;
  const scrollY = window.scrollY;
  if (!soft) {
    root.setAttribute("aria-busy", "true");
    root.innerHTML = skeletonPage();
    window.scrollTo({ top: 0 });
  }
  let view = route.view;
  if (!view && typeof route.loader === "function") {
    try {
      route.loading = route.loading || Promise.resolve(route.loader());
      await route.loading;
    } catch (err) {
      route.loading = null;
      console.error("View loading failed", err);
      if (token !== renderToken) return;
      showRouteState(errorPage("Diese Seite konnte nicht geladen werden."), "Fehler", "Seite konnte nicht geladen werden");
      document.getElementById("retry")?.addEventListener("click", () => render({ soft: false }));
      return;
    }
    if (token !== renderToken) return;
    view = route.view || registry.find((entry) => entry.path === route.path && entry.view)?.view;
    if (view) route.view = view;
  }
  if (!view) {
    showRouteState(errorPage("Diese Seite konnte nicht geladen werden."), "Fehler", "Seite konnte nicht geladen werden");
    document.getElementById("retry")?.addEventListener("click", () => render({ soft: false }));
    return;
  }
  const redirect = typeof view.redirect === "function" ? view.redirect({ ...context, params, query, path }) : view.redirect;
  if (typeof redirect === "string" && redirect && redirect !== path) {
    history.replaceState(null, "", `#${redirect}`);
    render({ soft: false });
    return;
  }
  const required = Array.isArray(view.permissions) ? view.permissions : view.permission ? [view.permission] : [];
  const missing = required.filter((permission) => !context.has?.(permission));
  const anyAllowed = !Array.isArray(view.permissionAny) || view.permissionAny.some((permission) => context.has?.(permission));
  const prefixAllowed = !Array.isArray(view.permissionPrefix) || view.permissionPrefix.some((prefix) => context.hasPrefix?.(prefix));
  const roleAllowed = !Array.isArray(view.roles) || (typeof context.user?.role === "string" && view.roles.includes(context.user.role));
  const hiddenRole = Array.isArray(view.hideRoles) && view.hideRoles.includes(context.user?.role);
  if (missing.length || !anyAllowed || !prefixAllowed || !roleAllowed || hiddenRole) {
    showRouteState(`<div class="page"><div class="card"><div class="card-body empty">
      <h1 class="page-title">Kein Zugriff</h1><p class="muted">Für diese Seite fehlt die erforderliche Berechtigung oder Rolle.</p>
      <a class="btn" href="#/dashboard">Zurück zur Übersicht</a></div></div></div>`, "Kein Zugriff", "Kein Zugriff");
    return;
  }
  const controller = new AbortController();
  loadController = controller;
  const viewCtx = { ...context, params, query, path, signal: controller.signal };
  const clearReadSignal = setReadSignal(controller.signal);
  let data;
  try {
    data = view.load ? await view.load(viewCtx) : null;
  } catch (err) {
    if (token !== renderToken || controller.signal.aborted || err.code === "ABORTED")
      return;
    if (err.status === 401)
      return;
    showRouteState(errorPage(err.message || "Unerwarteter Fehler"), "Fehler", "Seite konnte nicht geladen werden");
    document.getElementById("retry")?.addEventListener("click", () => render({ soft: false }));
    return;
  } finally {
    clearReadSignal();
  }
  if (token !== renderToken || controller.signal.aborted)
    return;
  current?.cleanup?.();
  let html;
  try {
    html = view.render(data, viewCtx);
  } catch (err) {
    console.error("View render failed", err);
    showRouteState(errorPage("Die Ansicht konnte nicht dargestellt werden."), "Fehler", "Seite konnte nicht geladen werden");
    document.getElementById("retry")?.addEventListener("click", () => render({ soft: false }));
    return;
  }
  root.removeAttribute("aria-busy");
  root.innerHTML = html;
  const resolvedTitle = view.title || viewTitleFrom(root, path);
  setDocumentTitle(resolvedTitle);
  if (!soft)
    announceRoute(`${resolvedTitle || "Seite"} geöffnet`);
  if (soft)
    window.scrollTo({ top: scrollY });
  else
    // A new view is a new document context for keyboard and screen-reader
    // users. Move focus to the main landmark so they do not restart in the nav.
    focusMain();
  enhanceView(root);
  decorateTables(root);
  let cleanup = null;
  try {
    cleanup = view.mount?.(root, data, viewCtx);
  } catch (err) {
    console.error("View mount failed", err);
    showRouteState(errorPage("Die Ansicht konnte nicht vollständig geladen werden."), "Fehler", "Seite konnte nicht geladen werden");
    document.getElementById("retry")?.addEventListener("click", () => render({ soft: false }));
    return;
  }
  wireClickableRows(root);
  current = {
    view,
    params,
    query,
    data,
    path,
    cleanup: () => {
      if (typeof cleanup === "function")
        cleanup();
      view.unmount?.();
    }
  };
  context.onRoute?.(view, path);
}

/** Add column labels so tables can turn into compact cards on narrow screens. */
function decorateTables(container) {
  container.querySelectorAll("table thead th").forEach((cell) => {
    if (!cell.hasAttribute("scope")) cell.setAttribute("scope", "col");
  });
  container.querySelectorAll("table tbody th").forEach((cell) => {
    if (!cell.hasAttribute("scope")) cell.setAttribute("scope", "row");
  });
  container.querySelectorAll("table.table").forEach((table) => {
    const headers = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    const rows = [...table.querySelectorAll("tbody tr")];
    if (!headers.length || !rows.length) return;
    let compatible = true;
    for (const row of rows) {
      const cells = [...row.children].filter((cell) => cell.tagName === "TD");
      if (cells.length !== headers.length) {
        compatible = false;
        break;
      }
      cells.forEach((cell, index) => {
        if (headers[index]) cell.setAttribute("data-label", headers[index]);
      });
    }
    table.classList.toggle("table--cards", compatible);
    if (!compatible) table.classList.add("table--scroll");
  });
}

/** Clickable table rows need a keyboard equivalent because a click handler on
 * a <tr> is invisible to keyboard and screen-reader users. */
function wireClickableRows(container) {
  const groups = new Map();
  container.querySelectorAll("[data-href]").forEach((row) => {
    if (row.matches("a[href]")) return;
    row.tabIndex = -1;
    row.setAttribute("role", "link");
    if (row.parentElement) {
      if (!groups.has(row.parentElement)) groups.set(row.parentElement, []);
      groups.get(row.parentElement).push(row);
    }
    const activate = (event) => {
      const target = row.getAttribute("data-href");
      if (!target) return;
      // Controls inside a clickable row keep their own behaviour.
      if (event.target instanceof Element && event.target.closest("a, button, input, select, textarea, label, [role='button'], [contenteditable='true']")) return;
      location.hash = target;
    };
    row.addEventListener("click", activate);
    row.addEventListener("keydown", (event) => {
      if (event.target !== row) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate(event);
        return;
      }
      const siblings = groups.get(row.parentElement) || [];
      const index = siblings.indexOf(row);
      let next = -1;
      if (event.key === "ArrowDown") next = Math.min(index + 1, siblings.length - 1);
      else if (event.key === "ArrowUp") next = Math.max(index - 1, 0);
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = siblings.length - 1;
      if (next < 0) return;
      event.preventDefault();
      row.tabIndex = -1;
      siblings[next].tabIndex = 0;
      siblings[next].focus();
    });
  });
  for (const rows of groups.values()) {
    if (rows.length) rows[0].tabIndex = 0;
  }
}
var router = {
  start(element, ctx) {
    root = element;
    context = ctx;
    window.addEventListener("hashchange", () => render({ soft: false }));
    if (!location.hash)
      history.replaceState(null, "", "#/dashboard");
    render({ soft: false });
  },
  setContext(ctx) {
    context = ctx;
    if (current)
      render({ soft: true });
  },
  refresh,
  navigate,
  realtime,
  get current() {
    return current;
  },
  render,
  routes: registry
};

export { context, current, currentPath, currentQuery, decorateTables, enhanceView, lazyPages, match, navigate, page, realtime, refresh, refreshTimer, registry, render, renderToken, root, router, shouldSkipAutoRefresh };
