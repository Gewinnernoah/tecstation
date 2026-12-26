import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { navHtml } from "../src/web/js/app-nav.js";
import { shellHtml } from "../src/web/js/app-shell.js";
import { comboboxHtml, errorPage, icon, skeletonPage } from "../src/web/js/ui.js";
import { loginHtml, setupHtml } from "../src/web/js/views/login.js";
import { DEFAULT_LOGIN_SETTINGS } from "../src/shared/login-page.js";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

function shellState(role = "admin", permissions: string[] = []) {
  return {
    me: {
      user: {
        id: "u1",
        display_name: "Prüfperson",
        role,
        permissions,
        avatar_color: "#5be3a6",
        avatar_url: "",
      },
      schedule: {},
    },
    refs: { school: { name: "Testschule", short_name: "TEC" }, branding: {} },
  };
}

describe("keyboard and screen-reader accessibility of core surfaces", () => {
  test("index document provides language, loading status and live regions", () => {
    const html = read("src/web/index.html");
    expect(html).toContain('<html lang="de">');
    expect(html).toContain('id="app" aria-busy="true"');
    expect(html).toContain('role="status" aria-live="polite"');
    expect(html).toContain('id="toast-root" class="toasts" role="region" aria-label="Meldungen" aria-live="polite"');
    expect(html).toContain("<noscript>");
  });

  test("shell has a main landmark, skip link, labelled navigation and named icon buttons", () => {
    const html = shellHtml(shellState("admin", ["kiosk.use", "lending.process"]) as any);
    expect(html).toContain('class="skip-link" id="skip-main" href="#view-root"');
    expect(html).toContain('id="live-region" class="sr-only" role="status" aria-live="polite" aria-atomic="true"');
    expect(html).toContain('aside class="sidebar" id="sidebar" aria-label="Seitennavigation"');
    expect(html).toContain('<nav class="nav" id="main-nav" aria-label="Hauptnavigation">');
    expect(html).toContain('<main class="content" id="view-root" tabindex="-1" aria-label="Hauptinhalt"></main>');
    expect(html).toContain('id="toggle-sidebar" type="button" title="Navigation einklappen" aria-label="Navigation einklappen" aria-controls="main-nav" aria-expanded="true"');
    expect(html).toContain('id="mobile-menu" type="button" aria-label="Navigation öffnen" aria-haspopup="dialog" aria-controls="mobile-nav-dialog" aria-expanded="false"');
    expect(html).toContain('id="notif-open" type="button"');
    expect(html).toContain('id="user-avatar" type="button"');
    expect(html).toContain('title="Konto & Sicherheit" aria-label="Konto & Sicherheit"');
    expect(html).toContain('aria-label="Ausleihkiosk öffnen"');
    expect(html).toContain('role="timer" aria-label="Aktuelle Uhrzeit"');
    // Every button in the static shell must not accidentally submit a surrounding form.
    expect([...html.matchAll(/<button\b[^>]*>/g)].every(([tag]) => tag.includes('type="button"'))).toBe(true);
  });

  test("uses self-hosted V2 fonts without external font downloads", () => {
    const css = read("src/web/css/app.css");
    const html = read("src/web/index.html");
    const baukasten = read("tools/plugin-src/baukasten/client.js");
    const help = read("tools/plugin-src/erklaerung/erklaerung.html");
    expect(css).toContain('--font: "DM Sans", "Segoe UI", "Helvetica Neue", Helvetica, Arial, Verdana, sans-serif;');
    expect(css).toContain('--font-display: "Plus Jakarta Sans", "DM Sans", "Segoe UI", "Helvetica Neue", Helvetica, Arial, Verdana, sans-serif;');
    expect(css).toContain('--mono: Consolas, "Liberation Mono", "Courier New", monospace;');
    expect(css).toContain("button, input, select, textarea { font-family: inherit; }");
    expect(css).toContain('src: url("/assets/fonts/dm-sans-latin.woff2") format("woff2");');
    expect(css).toContain('src: url("/assets/fonts/plus-jakarta-sans-latin.woff2") format("woff2");');
    expect(html).toContain('href="/assets/fonts/dm-sans-latin.woff2"');
    expect(html).toContain('href="/assets/fonts/plus-jakarta-sans-latin.woff2"');
    for (const source of [css, html, baukasten, help]) {
      expect(source).not.toMatch(/fonts\.(googleapis|gstatic)/);
      expect(source).not.toMatch(/https?:\/\/[^"')\s]+\.(woff2?|ttf|otf)/);
      expect(source).not.toContain("system-ui");
      expect(source).not.toMatch(/["']Inter["']/);
    }
    for (const source of [html, baukasten, help]) expect(source).not.toContain("@font-face");
    expect(css).not.toContain("JetBrains Mono");
    expect(baukasten).not.toContain("JetBrains Mono");
    expect(baukasten).not.toContain("Nunito");
    expect(help).not.toContain("ui-monospace");
  });

  test("navigation exposes groups, full accessible names and an active-page marker", () => {
    const html = navHtml(shellState("admin", ["inventory.view"]) as any);
    expect(html).toContain('class="nav-group" role="group" aria-label="Arbeitsbereich"');
    expect(html).toContain('class="nav-group-title" aria-hidden="true"');
    expect(html).toContain('aria-label="Inventar"');
    const source = read("src/web/js/app-nav.js");
    expect(source).toContain('el.setAttribute("aria-current", "page")');
    expect(source).toContain('el.removeAttribute("aria-current")');
    const badges = navHtml({ me: { user: { role: "admin", permissions: [] }, schedule: {} }, refs: {}, badges: { overdue: 2 } } as any);
    expect(badges).toContain('aria-label="Meine Ausleihen, 2 Hinweise"');
    expect(badges).toContain('data-badge="overdue" aria-hidden="true">2</span>');
  });

  test("login and setup pages have main landmarks, labelled fields, toggles and error alerts", () => {
    const status = {
      school_name: "Testschule",
      school_short_name: "TEC",
      allow_password_login: true,
      branding: {},
      login: { ...DEFAULT_LOGIN_SETTINGS },
    };
    const login = loginHtml(status);
    expect(login).toContain('<a class="skip-link" href="#auth-main">Zum Inhalt springen</a>');
    expect(login).toContain('<main class="auth-panel" id="auth-main" tabindex="-1" aria-label="Anmeldung">');
    expect(login).toContain("<h1 id=\"login-title\"");
    expect(login).toContain('<aside class="auth-side" aria-label="Informationen zu TEC Station">');
    expect(login).not.toContain("<h1>");
    expect(login).toContain('<label for="username">Benutzername</label>');
    expect(login).toContain('<label for="password">Passwort</label>');
    expect(login).toContain('data-password-toggle="password" aria-label="Passwort anzeigen" title="Passwort anzeigen" aria-pressed="false"');
    expect(login).toContain('id="login-error" class="auth-error hidden" role="alert"');
    expect(login).toContain('aria-describedby="login-error"');
    expect(login).toContain('<button class="fingerprint-btn" id="fingerprint-login" type="button">');
    expect(login).toContain('id="twofactor-back" type="button"');

    const setup = setupHtml({
      school_name: "",
      school_short_name: "TEC",
      branding: {},
      defaults: { login: { ...DEFAULT_LOGIN_SETTINGS, badge: "TEC" } },
    });
    expect(setup).toContain('<main class="auth-panel" id="auth-main" tabindex="-1" aria-label="Einrichtung">');
    expect(setup).toContain("TEC Station einrichten</h1>");
    expect(setup).toContain('data-password-toggle="password2"');
    expect(setup).toContain('aria-describedby="setup-password-policy"');
    expect(setup).toContain('id="setup-error" class="auth-error hidden" role="alert"');
    const loginSource = read("src/web/js/views/login.js");
    expect(loginSource).toContain("wirePasswordToggles(root)");
    expect(loginSource).toContain('input.setAttribute("aria-invalid", message ? "true" : "false")');
    expect(loginSource).toContain("root.querySelector(\".skip-link\")?.addEventListener");
  });

  test("account and dashboard use explicit labels, button types and named icon actions", () => {
    const account = read("src/web/js/views/account.js");
    expect(account).toContain('<label for="pw-current">Aktuelles Passwort</label>');
    expect(account).toContain('<label for="pw-new">Neues Passwort</label>');
    expect(account).toContain('<label for="pw-repeat">Neues Passwort wiederholen</label>');
    expect(account).toContain('id="pw-policy"');
    expect(account).toContain('aria-label="Fingerabdruck ${esc(passkey.label || "Fingerabdruck")} entfernen"');
    expect(account).toContain('wirePasswordToggles(root)');
    expect([...account.matchAll(/<button\b[^>]*>/g)].every(([tag]) => tag.includes('type="button"') || tag.includes('type="submit"'))).toBe(true);

    const dashboard = read("src/web/js/views/dashboard.js");
    expect(dashboard).toContain('class="dash-shortcuts" role="group" aria-label="Schnellstart"');
    expect(dashboard).toContain('role="region" aria-label="Willkommen"');
    expect([...dashboard.matchAll(/<button\b[^>]*>/g)].every(([tag]) => tag.includes('type="button"'))).toBe(true);
  });

  test("focus styles are visible and never removed without a replacement", () => {
    const css = read("src/web/css/app.css");
    expect(css).toContain("--focus-ring:");
    expect(css).toContain(":focus-visible { outline: 3px solid var(--focus-ring); outline-offset: 2px;");
    expect(css).toContain(".skip-link:focus, .skip-link:focus-visible");
    expect(css).toContain(".content:focus:not(:focus-visible) { outline: none; }");
    expect(css).toContain(".content:focus-visible");
    expect(css).toContain(".input:focus-visible, .select:focus-visible, .textarea:focus-visible");
    expect(css).toContain(".switch input:focus-visible + span");
    expect(css).toContain(".password-toggle:focus-visible");
    expect(css).toContain(".kiosk-input:focus-visible");
    expect(css).toContain(".analytics-section-title h2:focus-visible");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("forced-colors: active");
    // No raw :focus rule may suppress the browser outline.
    expect(/:\s*focus\s*\{\s*outline:\s*(?:none|0)/.test(css)).toBe(false);
    expect(css.includes(".kiosk-input:focus { outline: none")).toBe(false);
    expect(css.includes(".input:focus, .select:focus, .textarea:focus {\n  outline: none")).toBe(false);
  });

  test("router manages titles, focus, live announcements and table header scopes", () => {
    const source = read("src/web/js/router.js");
    expect(source).toContain("root.focus({ preventScroll: true })");
    expect(source).toContain('root.setAttribute("aria-busy", "true")');
    expect(source).toContain('root.removeAttribute("aria-busy")');
    expect(source).toContain('live.textContent = message');
    expect(source).toContain('document.title = `${title ? `${title} · ` : ""}TEC Station`');
    expect(source).toContain("if (!soft)\n    announceRoute");
    expect(source).toContain('title.setAttribute("role", "heading")');
    expect(source).toContain('title.setAttribute("aria-level", "1")');
    expect(source).toContain('cell.setAttribute("scope", "col")');
    expect(source).toContain('cell.setAttribute("scope", "row")');
    expect(source).toContain("Seite nicht gefunden");
    expect(source).toContain("Kein Zugriff");
  });

  test("shared UI helpers produce accessible states and widgets", () => {
    expect(icon("check", 16)).toContain('aria-hidden="true" focusable="false"');
    const combo = comboboxHtml({ id: "person", options: [{ id: "1", label: "Ada" }] } as any);
    expect(combo).toContain('role="combobox"');
    expect(combo).toContain('aria-required="true"');
    expect(combo).toContain('aria-invalid="false"');
    expect(combo).toContain('aria-haspopup="listbox"');
    expect(combo).toContain('role="listbox" aria-label="Auswahlliste"');
    expect(combo).toContain('id="person-list"');
    const loading = skeletonPage("Übersicht");
    expect(loading).toContain('role="status" aria-live="polite" aria-busy="true"');
    expect(loading).toContain('<span class="sr-only">Übersicht …</span>');
    const failure = errorPage("Kaputt");
    expect(failure).toContain('role="alert"');
    expect(failure).toContain('<button class="btn btn--primary" id="retry" type="button">');
    const uiSource = read("src/web/js/ui.js");
    expect(uiSource).toContain("aria-activedescendant");
    expect(uiSource).toContain("aria-selected");
    expect(uiSource).toContain("wirePasswordToggles");
    expect(uiSource).toContain('el.setAttribute("aria-atomic", "true")');
    expect(uiSource).toContain("modalStack");
    expect(uiSource).toContain('role="dialog" aria-modal="true"');
    expect(uiSource).toContain('type="button" data-close aria-label="Schließen"');
    expect(uiSource).toContain('root.querySelectorAll("[data-password-toggle]")');
  });

  test("shell and app scripts wire focus, sidebar state and modal-safe hotkeys", () => {
    const shell = read("src/web/js/app-shell.js");
    expect(shell).toContain('button.setAttribute("aria-expanded", collapsed ? "false" : "true")');
    expect(shell).toContain('button.setAttribute("aria-label", label)');
    expect(shell).toContain('modal.id = "mobile-nav-dialog"');
    expect(shell).toContain('trigger?.setAttribute("aria-expanded", "true")');
    expect(shell).toContain('trigger?.setAttribute("aria-expanded", "false")');
    expect(shell).toContain('appRoot.removeAttribute("aria-busy")');
    const app = read("src/web/js/app.js");
    expect(app).toContain('if (document.querySelector(".modal-backdrop"))\n    return;');
    expect(app).toContain('appRoot.setAttribute("aria-busy", "true")');
    expect(app).toContain('role="alert"');
    expect(app).toContain('appRoot.querySelector("[data-retry]")?.focus()');
  });
});
