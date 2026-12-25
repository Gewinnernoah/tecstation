import { currentPath } from "./router.js";
import { avatar, esc, icon, openModal } from "./ui.js";
import { navHtml, updateActiveNav } from "./app-nav.js";
import { applyBranding, brandMarkHtml, setBrandingContext } from "../../shared/branding.js";
import { openKioskWindow } from "./kiosk-window.js";

function shellBrandMarkHtml(state) {
  return brandMarkHtml(state.refs?.branding, state.refs?.school);
}

export function updateShellBranding(state) {
  setBrandingContext(state.refs?.branding, state.refs?.school);
  applyBranding(state.refs?.branding);
  const mark = document.querySelector(".sidebar .brand-mark");
  if (mark) mark.outerHTML = shellBrandMarkHtml(state);
  const sub = document.querySelector(".sidebar .brand-sub");
  if (sub) sub.textContent = state.refs?.school?.short_name || "Schultechnik";
  const name = document.querySelector(".sidebar-school b");
  if (name) name.textContent = state.refs?.school?.name || "Ihre Schule";
}

export function updateShellAvatar(state) {
  const user = state.me?.user;
  const button = document.getElementById("user-avatar");
  if (button && user) button.innerHTML = avatar(user.display_name, user.avatar_color, "", user.avatar_url || user.avatar_file);
}

export function shellHtml(state) {
  const user = state.me.user;
  const school = state.refs?.school || {};
  const perms = new Set(user.permissions || []);
  return `<a class="skip-link" id="skip-main" href="#view-root">Zum Inhalt springen</a>
    <div id="live-region" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
    <div class="app" id="shell">
    <aside class="sidebar" id="sidebar" aria-label="Seitennavigation">
      <a class="brand" href="#/dashboard" style="text-decoration:none">
        ${shellBrandMarkHtml(state)}
        <div class="brand-text"><div class="brand-title">TEC Station</div><div class="brand-sub">${esc(school.short_name || "Schultechnik")}</div></div>
      </a>
      <nav class="nav" id="main-nav" aria-label="Hauptnavigation">${navHtml(state)}</nav>
      <div class="sidebar-foot">
        <div class="sidebar-school"><b>${esc(school.name || "Ihre Schule")}</b><span id="sidebar-period">${esc(state.me.schedule?.current_period?.label || state.me.schedule?.current_break?.label || "Außerhalb des Unterrichts")}</span></div>
        <div class="sidebar-actions">
          ${perms.has("kiosk.use") && perms.has("lending.process") ? `<button class="btn btn--soft btn--sm" id="open-kiosk" type="button" title="Ausleihkiosk" aria-label="Ausleihkiosk öffnen">${icon("scan", 15)}<span class="nav-label" aria-hidden="true">Kiosk</span></button>` : ""}
          <button class="btn btn--ghost btn--sm btn--icon" id="toggle-sidebar" type="button" title="Navigation einklappen" aria-label="Navigation einklappen" aria-controls="main-nav" aria-expanded="true">${icon("menu", 16)}</button>
        </div>
      </div>
    </aside>
    <div class="main">
      <header class="topbar">
        <div class="topbar-left">
          <button class="icon-btn mobile-menu-btn" id="mobile-menu" type="button" aria-label="Navigation öffnen" aria-haspopup="dialog" aria-controls="mobile-nav-dialog" aria-expanded="false">${icon("menu", 20)}</button>
          <button class="search-trigger" id="search-open" type="button" aria-label="Alles durchsuchen">
            ${icon("search", 16)}<span>Geräte, Tickets, Personen suchen…</span><kbd>Ctrl K</kbd>
          </button>
        </div>
        <div class="clock" id="clock" role="timer" aria-label="Aktuelle Uhrzeit"><b>--:--</b><span>Uhrzeit</span></div>
        <div class="topbar-right">
          <div class="connection-pill" id="connection-status" data-state="online" role="status" aria-live="polite" title="Serververbindung">
            <span class="traffic traffic--ok" id="connection-dot"></span><span class="connection-label" id="connection-label">Verbunden</span>
          </div>
          <button class="icon-btn" id="notif-open" type="button" title="Benachrichtigungen" aria-label="Benachrichtigungen" aria-haspopup="dialog">${icon("bell", 19)}<span class="dot hidden" id="notif-dot" aria-hidden="true"></span></button>
          <button class="icon-btn avatar-trigger" id="user-avatar" type="button" title="Konto" aria-label="Konto-Menü" aria-haspopup="dialog">${avatar(user.display_name, user.avatar_color, "", user.avatar_url || user.avatar_file)}</button>
        </div>
      </header>
      <div class="connection-banner hidden" id="connection-banner" data-state="offline" role="alert" aria-live="assertive">
        <span class="connection-banner-icon" id="connection-banner-icon">${icon("alert", 17)}</span>
        <div class="grow"><b id="connection-banner-title"></b><span id="connection-banner-detail"></span></div>
        <button class="btn btn--sm btn--soft" id="connection-retry" type="button">Erneut versuchen</button>
      </div>
      <main class="content" id="view-root" tabindex="-1" aria-label="Hauptinhalt"></main>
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
  document.getElementById("notif-open")?.addEventListener("click", () => handlers.openNotifications());
  document.getElementById("user-avatar")?.addEventListener("click", () => handlers.openAccountMenu());
  document.getElementById("connection-retry")?.addEventListener("click", () => handlers.retryConnection());
  document.getElementById("open-kiosk")?.addEventListener("click", () => {
    openKioskWindow();
  });
  const syncSidebarToggle = () => {
    const shell = document.getElementById("shell");
    const button = document.getElementById("toggle-sidebar");
    if (!shell || !button) return;
    const collapsed = shell.dataset.nav === "collapsed";
    const label = collapsed ? "Navigation ausklappen" : "Navigation einklappen";
    button.setAttribute("aria-expanded", collapsed ? "false" : "true");
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  };
  document.getElementById("toggle-sidebar")?.addEventListener("click", () => {
    const shell = document.getElementById("shell");
    if (!shell) return;
    shell.dataset.nav = shell.dataset.nav === "collapsed" ? "" : "collapsed";
    localStorage.setItem("tec-nav", shell.dataset.nav);
    syncSidebarToggle();
  });
  const saved = localStorage.getItem("tec-nav");
  if (saved) {
    const shell = document.getElementById("shell");
    if (shell) shell.dataset.nav = saved;
  }
  syncSidebarToggle();
  document.addEventListener("keydown", handlers.hotkeys);
}

export function renderShell(appRoot, state, ctx, handlers) {
  setBrandingContext(state.refs?.branding, state.refs?.school);
  applyBranding(state.refs?.branding);
  document.body.classList.remove("fullscreen-view");
  appRoot.removeAttribute("aria-busy");
  appRoot.innerHTML = shellHtml(state);
  wireShell(state, ctx, handlers);
  handlers.renderConnectionStatus();
}

export function openMobileNav(state, ctx) {
  const trigger = document.getElementById("mobile-menu");
  const kiosk =
    ctx.has("kiosk.use") && ctx.has("lending.process")
      ? `<a class="nav-link" href="#/kiosk" data-nav-path="/kiosk" aria-label="Kiosk">${icon("scan", 18)}<span class="nav-label">Kiosk</span></a>`
      : "";
  const { modal, close } = openModal({
    title: "Navigation",
    size: "wide",
    body: `<nav class="nav mobile-nav" aria-label="Hauptnavigation">${navHtml(state)}${kiosk}</nav>`,
    footer: `<button class="btn" type="button" data-close>Schließen</button>`,
    onClose: () => trigger?.setAttribute("aria-expanded", "false")
  });
  modal.id = "mobile-nav-dialog";
  trigger?.setAttribute("aria-expanded", "true");
  updateActiveNav(currentPath());
  modal.querySelectorAll("[data-nav-path]").forEach((link) => link.addEventListener("click", () => close()));
}
