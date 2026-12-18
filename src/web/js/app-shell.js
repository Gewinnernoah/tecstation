import { currentPath } from "./router.js";
import { avatar, esc, icon, openModal } from "./ui.js";
import { navHtml, updateActiveNav } from "./app-nav.js";

export function shellHtml(state) {
  const user = state.me.user;
  const school = state.refs?.school || {};
  const perms = new Set(user.permissions || []);
  return `<a class="skip-link" id="skip-main" href="#view-root">Zum Inhalt springen</a>
    <div id="live-region" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
    <div class="app" id="shell">
    <aside class="sidebar" aria-label="Seitennavigation">
      <a class="brand" href="#/dashboard" style="text-decoration:none">
        <div class="brand-mark">TEC</div>
        <div class="brand-text"><div class="brand-title">TEC Station</div><div class="brand-sub">${esc(school.short_name || "Schultechnik")}</div></div>
      </a>
      <nav class="nav" id="main-nav" aria-label="Hauptnavigation">${navHtml(state)}</nav>
      <div class="sidebar-foot">
        <div class="sidebar-school"><b>${esc(school.name || "Ihre Schule")}</b><span id="sidebar-period">${esc(state.me.schedule?.current_period?.label || "Außerhalb des Unterrichts")}</span></div>
        <div class="sidebar-actions">
          ${perms.has("kiosk.use") && perms.has("lending.process") ? `<button class="btn btn--soft btn--sm" id="open-kiosk" title="Ausleihkiosk">${icon("scan", 15)}<span class="nav-label">Kiosk</span></button>` : ""}
          <button class="btn btn--ghost btn--sm btn--icon" id="toggle-sidebar" title="Menü einklappen">${icon("menu", 16)}</button>
        </div>
      </div>
    </aside>
    <div class="main">
      <header class="topbar">
        <div class="topbar-left">
          <button class="icon-btn mobile-menu-btn" id="mobile-menu" aria-label="Navigation öffnen" aria-haspopup="dialog">${icon("menu", 20)}</button>
          <button class="search-trigger" id="search-open" aria-label="Alles durchsuchen">
            ${icon("search", 16)}<span>Geräte, Tickets, Personen suchen…</span><kbd>Ctrl K</kbd>
          </button>
        </div>
        <div class="clock" id="clock"><b>--:--</b><span>Uhrzeit</span></div>
        <div class="topbar-right">
          <div class="connection-pill" id="connection-status" data-state="online" role="status" aria-live="polite" title="Serververbindung">
            <span class="traffic traffic--ok" id="connection-dot"></span><span class="connection-label" id="connection-label">Verbunden</span>
          </div>
          <button class="icon-btn" id="help-open" title="Hilfe & Einführung" aria-label="Hilfe & Einführung">${icon("info", 19)}</button>
          <button class="icon-btn" id="notif-open" title="Benachrichtigungen" aria-label="Benachrichtigungen">${icon("bell", 19)}<span class="dot hidden" id="notif-dot"></span></button>
          <button class="icon-btn" id="user-open" title="Konto" aria-label="Konto">${avatar(user.display_name, user.avatar_color)}</button>
        </div>
      </header>
      <div class="connection-banner hidden" id="connection-banner" data-state="offline" role="alert" aria-live="assertive">
        <span class="connection-banner-icon" id="connection-banner-icon">${icon("alert", 17)}</span>
        <div class="grow"><b id="connection-banner-title"></b><span id="connection-banner-detail"></span></div>
        <button class="btn btn--sm btn--soft" id="connection-retry">Erneut versuchen</button>
      </div>
      <main class="content" id="view-root" tabindex="-1"></main>
    </div>
  </div>`;
}

export function wireShell(state, ctx, handlers) {
  document.getElementById("skip-main")?.addEventListener("click", (event) => {
    event.preventDefault();
    document.getElementById("view-root")?.focus();
  });
  document.getElementById("mobile-menu")?.addEventListener("click", () => openMobileNav(state, ctx));
  document.getElementById("search-open")?.addEventListener("click", () => handlers.openSearch());
  document.getElementById("help-open")?.addEventListener("click", () => handlers.openHelp());
  document.getElementById("notif-open")?.addEventListener("click", () => handlers.openNotifications());
  document.getElementById("user-open")?.addEventListener("click", () => handlers.openAccountMenu());
  document.getElementById("connection-retry")?.addEventListener("click", () => handlers.retryConnection());
  document.getElementById("open-kiosk")?.addEventListener("click", () => {
    window.open(`${location.pathname}#/kiosk`, "tec-kiosk", "width=1280,height=900");
  });
  document.getElementById("toggle-sidebar")?.addEventListener("click", () => {
    const shell = document.getElementById("shell");
    shell.dataset.nav = shell.dataset.nav === "collapsed" ? "" : "collapsed";
    localStorage.setItem("tec-nav", shell.dataset.nav);
  });
  const saved = localStorage.getItem("tec-nav");
  if (saved)
    document.getElementById("shell").dataset.nav = saved;
  document.addEventListener("keydown", handlers.hotkeys);
}

export function renderShell(appRoot, state, ctx, handlers) {
  document.body.classList.remove("fullscreen-view");
  appRoot.innerHTML = shellHtml(state);
  wireShell(state, ctx, handlers);
  handlers.renderConnectionStatus();
}

export function openMobileNav(state, ctx) {
  const kiosk =
    ctx.has("kiosk.use") && ctx.has("lending.process")
      ? `<a class="nav-link" href="#/kiosk" data-nav-path="/kiosk">${icon("scan", 18)}<span class="nav-label">Kiosk</span></a>`
      : "";
  const { modal, close } = openModal({
    title: "Navigation",
    size: "wide",
    body: `<nav class="nav mobile-nav" aria-label="Hauptnavigation">${navHtml(state)}${kiosk}</nav>`,
    footer: `<button class="btn" data-close>Schließen</button>`
  });
  updateActiveNav(currentPath());
  modal.querySelectorAll("[data-nav-path]").forEach((link) => link.addEventListener("click", () => close()));
}
