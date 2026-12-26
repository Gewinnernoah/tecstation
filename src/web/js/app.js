import { api } from "./api.js";
import { isKioskLocked } from "./kiosk-window.js";
import { currentPath, lazyPages, router } from "./router.js";
import { esc, toast } from "./ui.js";
import { mountAuth } from "./views/login.js";
import "./views/account.js";
import "./views/calendar.js";
import "./views/dashboard.js";
import "./views/events.js";
import "./views/monitoring.js";
import "./views/prints.js";
import "./views/vault.js";
import "./views/inventory.js";
import "./views/item.js";
import "./views/kiosk.js";
import "./views/lending.js";
import "./views/loans.js";
import "./views/login.js";
import "./views/reserve.js";
import "./views/shared.js";
import "./views/tickets.js";
import "./views/tasks.js";
import "./views/task-detail.js";

// Rarely used areas are loaded on first visit. This keeps the initial bundle
// small while preserving the same permissions, titles and route order.
lazyPages(["/admin/users", "/admin/users/:id", "/admin/settings", "/admin/audit"], () => import("./views/admin.js"));
lazyPages("/admin/diagnostics", () => import("./views/admin-diagnostics.js"));
lazyPages("/admin/plugins", () => import("./views/plugins.js"));
lazyPages("/analytics", () => import("./views/analytics.js"));
lazyPages("/insights", () => import("./views/insights.js"));
lazyPages(["/kb", "/kb/:slug"], () => import("./views/kb.js"));
lazyPages("/my-day", () => import("./views/my-day.js"));
lazyPages("/maintenance", () => import("./views/maintenance.js"));
lazyPages("/scan", () => import("./views/mobile-scan.js"));
lazyPages(["/rooms", "/rooms/:id"], () => import("./views/rooms.js"));
lazyPages("/wall", () => import("./views/wall.js"));
lazyPages("/system-check", () => import("./views/system-check.js"));

import { NAV, badgeClass, badgeValue as navBadgeValue, navHtml as navMarkup, updateActiveNav } from "./app-nav.js";
import { renderShell as mountShell, shellHtml as shellMarkup, updateShellBranding, wireShell as bindShell } from "./app-shell.js";
import { createConnectionController } from "./app-connection.js";
import { createRealtimeController, timeAgoShort } from "./app-realtime.js";
import { createSessionController } from "./app-session.js";
import { createOverlays } from "./app-overlays.js";
import { loadPlugins } from "./app-plugins.js";

var appRoot = document.getElementById("app");
var state = {
  me: null,
  refs: null,
  badges: {},
  ws: null,
  wsRetry: 0,
  started: false,
  idle: null,
  unauthorizedShown: false,
  connection: { state: navigator.onLine ? "online" : "offline", retrying: false, reason: navigator.onLine ? "" : "browser" },
  connectionTimer: null,
  connectionStarted: false
};

let overlays = null;
const realtime = createRealtimeController({ state, refreshRefs: () => refreshRefs(), refreshPermissions: () => refreshSession() });
const connection = createConnectionController({ state, refreshBadges: () => refreshBadges() });
const session = createSessionController({ state });

var ctx = {
  get me() {
    return state.me;
  },
  get user() {
    return state.me?.user || null;
  },
  get refs() {
    return state.refs;
  },
  get badges() {
    return state.badges;
  },
  has(permission) {
    return Boolean(state.me?.user?.permissions?.includes(permission));
  },
  hasPrefix(prefix) {
    return Boolean(state.me?.user?.permissions?.some((permission) => permission.startsWith(prefix)));
  },
  navigate: (path) => router.navigate(path),
  refresh: () => router.refresh(),
  refreshSession: () => refreshSession(),
  refreshRefs: () => refreshRefs(),
  refreshBadges,
  toast,
  openSearch,
  openNotifications,
  openAvatarEditor: () => openAvatarEditor(),
  logout,
  isStaff() {
    return this.user && (this.user.role === "staff" || this.user.role === "admin");
  },
  schoolName() {
    return state.refs?.school?.name || "TEC Station";
  },
  openHelp,
  roomName(id) {
    return state.refs?.rooms?.find((r) => r.id === id)?.name || "—";
  },
  userName(id) {
    return state.refs?.users?.find((u) => u.id === id)?.display_name || "—";
  }
};

function routeContext() {
  const context = Object.defineProperties({}, Object.getOwnPropertyDescriptors(ctx));
  context.onRoute = (view, path) => {
    updateActiveNav(path);
    document.body.classList.toggle("fullscreen-view", Boolean(view?.fullscreen));
  };
  context.onUnauthorized = handleUnauthorized;
  return context;
}

overlays = createOverlays({
  state,
  ctx,
  refreshBadges: () => refreshBadges()
});

function badgeValue(key) {
  return navBadgeValue(state, key);
}

function navHtml() {
  return navMarkup(state);
}

function shellHtml() {
  return shellMarkup(state);
}

function shellHandlers() {
  return {
    openSearch: () => openSearch(),
    openNotifications: () => openNotifications(),
    openAvatarEditor: () => openAvatarEditor(),
    openAccount: () => openAccount(),
    retryConnection: () => connection.probeConnection({ manual: true }),
    hotkeys,
    renderConnectionStatus: () => connection.renderConnectionStatus()
  };
}

function wireShell() {
  bindShell(state, ctx, shellHandlers());
}

function renderShell() {
  mountShell(appRoot, state, ctx, shellHandlers());
}

function openHelp() {
  return overlays.openHelp();
}

function openAccount() {
  if (currentPath() === "/account") {
    document.querySelector("#pw-current, #pw-new")?.focus();
    return;
  }
  router.navigate("/account");
}

function openNotifications() {
  return overlays.openNotifications();
}

function openAvatarEditor() {
  return overlays.openAvatarEditor();
}

function openSearch() {
  return overlays.openSearch();
}

function promptPasswordChange() {
  return overlays.promptPasswordChange();
}

async function logout() {
  return session.logout();
}

function refreshBadges() {
  return realtime.refreshBadges();
}

function connectRealtime() {
  return realtime.connectRealtime();
}

function startIdleTimer() {
  return session.startIdleTimer();
}

function stopIdleTimer() {
  return session.stopIdleTimer();
}

function startClock() {
  return session.startClock();
}

function hotkeys(event) {
  if (isKioskLocked())
    return;
  // Do not stack search over an open dialog or drawer; Escape closes those first.
  if (document.querySelector(".modal-backdrop"))
    return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    openSearch();
  }
  if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) && !document.activeElement?.isContentEditable) {
    event.preventDefault();
    openSearch();
  }
}

async function refreshRefs() {
  try {
    state.refs = await api.get("/api/refs");
    updateShellBranding(state);
  } catch {
    /* keep the previous reference data if the refresh fails */
  }
}

async function refreshSession() {
  try {
    state.me = await api.get("/api/auth/me");
    // Views receive a snapshot of this context, so replace it after auth changes
    // (e.g. two_factor_enabled) to update dialogs without a page reload.
    router.setContext(routeContext());
  } catch (err) {
    if (err?.status !== 401)
      console.warn("session refresh failed", err);
  }
  return state.me;
}

function applyBootLogo(branding, shortName = "") {
  const logoUrl = String(branding?.logo_url || "");
  const logo = appRoot.querySelector(".boot-logo");
  if (!logo) return;
  if (!logoUrl) {
    const monogram = String(shortName || "").trim().slice(0, 3).toUpperCase();
    if (monogram) logo.textContent = monogram;
    return;
  }
  logo.classList.add("boot-logo--image");
  logo.innerHTML = `<img src="${esc(logoUrl)}" alt="Schullogo" />`;
}

function bootFailure(message) {
  // Inline handlers are blocked by the application's CSP; bind explicitly.
  appRoot.removeAttribute("aria-busy");
  appRoot.innerHTML = `<div class="boot" role="alert"><div class="boot-logo" aria-hidden="true">!</div><div class="boot-text">${esc(message)}</div>
    <button class="btn" type="button" data-retry>Erneut versuchen</button></div>`;
  appRoot.querySelector("[data-retry]")?.addEventListener("click", () => location.reload());
  appRoot.querySelector("[data-retry]")?.focus();
}

async function boot() {
  appRoot.setAttribute("aria-busy", "true");
  appRoot.innerHTML = `<div class="boot" role="status" aria-live="polite"><div class="boot-logo" aria-hidden="true">…</div><div class="boot-text">Wird geladen…</div></div>`;
  let status;
  try {
    status = await api.get("/api/setup/status");
  } catch (err) {
    bootFailure(err.message);
    return;
  }
  applyBootLogo(status?.branding, status?.school_short_name || status?.school_name);
  if (status.needs_setup) {
    mountAuth(appRoot, { setup: true, status, onDone: startApp });
    return;
  }
  let me;
  try {
    me = await api.request("GET", "/api/auth/me", undefined, { suppressAuthEvent: true });
  } catch (err) {
    if (err.status === 401) {
      mountAuth(appRoot, { setup: false, status, onDone: startApp });
      return;
    }
    bootFailure(err.message);
    return;
  }
  if (!me?.user) {
    mountAuth(appRoot, { setup: false, status, onDone: startApp });
    return;
  }
  await startApp(me);
}

async function startApp(payload) {
  try {
    state.me = await api.get("/api/auth/me");
  } catch (err) {
    if (err.status === 401) {
      const status = await api.get("/api/setup/status");
      appRoot.setAttribute("aria-busy", "true");
      appRoot.innerHTML = `<div class="boot" role="status" aria-live="polite"><div class="boot-logo" aria-hidden="true">…</div><div class="boot-text">Wird geladen…</div></div>`;
      applyBootLogo(status?.branding, status?.school_short_name || status?.school_name);
      mountAuth(appRoot, { setup: false, status, onDone: startApp });
      return;
    }
    toast(err.message, "error");
    return;
  }
  try {
    state.refs = await api.get("/api/refs");
  } catch (err) {
    toast(`Stammdaten konnten nicht geladen werden: ${err.message}`, "error");
    state.refs = { rooms: [], users: [], storages: [], ticket_categories: [], filaments: [], printers: [], school: {} };
  }
  document.body.classList.remove("fullscreen-view");
  await loadPlugins();
  renderShell();
  if (!state.started) {
    router.start(document.getElementById("view-root"), routeContext());
    state.started = true;
  } else {
    router.setContext(routeContext());
    if (!currentPath())
      router.navigate("/dashboard");
    else
      router.render({ soft: false });
  }
  if (state.connection.state !== "online")
    connection.scheduleConnectionProbe(0);
  startClock();
  stopIdleTimer();
  startIdleTimer();
  connectRealtime();
  refreshBadges();
  if (state.me.user.must_change_password)
    promptPasswordChange();
}

function handleUnauthorized(event) {
  if (!state.started || state.unauthorizedShown)
    return;
  state.unauthorizedShown = true;
  toast(event?.detail?.code === "SESSION_EXPIRED" ? "Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an." : "Bitte melden Sie sich erneut an.", "warn");
  setTimeout(() => location.replace("/"), 800);
}

let lastClientErrorAt = 0;
function reportClientError(error) {
  const message = String(error?.message || error || "Unbekannter Fehler");
  if (/AbortError|ABORTED|ResizeObserver|Script error/i.test(message)) return;
  console.error("TEC Station client error", error);
  if (Date.now() - lastClientErrorAt < 5000) return;
  lastClientErrorAt = Date.now();
  toast(`Unerwarteter Fehler: ${message}`, "error");
}
window.addEventListener("error", (event) => reportClientError(event.error || event.message));
window.addEventListener("unhandledrejection", (event) => reportClientError(event.reason));
window.addEventListener("tec:unauthorized", handleUnauthorized);
window.addEventListener("hashchange", () => {
  if (state.started)
    updateActiveNav(currentPath());
});
connection.initConnectionStatus();
boot();

export { NAV, appRoot, badgeClass, badgeValue, boot, connectRealtime, ctx, handleUnauthorized, hotkeys, logout, navHtml, openAvatarEditor, openHelp, openNotifications, openSearch, promptPasswordChange, refreshBadges, renderShell, shellHtml, startApp, startClock, startIdleTimer, state, stopIdleTimer, timeAgoShort, updateActiveNav, wireShell };
