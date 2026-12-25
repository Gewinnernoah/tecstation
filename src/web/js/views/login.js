import { api } from "../api.js";
import { loginWithPasskey, loginWithPassword, webauthnSupported } from "../auth.js";
import { clampPasswordMinLength, esc, icon, passwordPolicyHint, toast, wirePasswordToggles, withBusy } from "../ui.js";
import { applyBranding } from "../../../shared/branding.js";
import { resolveLoginSettings } from "../../../shared/login-page.js";
import { SETUP_EXCLUDED_NOTE, SETUP_SECTIONS } from "./setup-schema.js";

function mountAuth(root, { setup, status, onDone }) {
  applyBranding(status?.branding);
  root.removeAttribute("aria-busy");
  document.title = `${setup ? "Einrichtung" : "Anmeldung"} · TEC Station`;
  root.innerHTML = setup ? setupHtml(status) : loginHtml(status);
  root.querySelector(".skip-link")?.addEventListener("click", (event) => {
    event.preventDefault();
    root.querySelector("#auth-main")?.focus();
  });
  if (setup)
    wireSetup(root, onDone);
  else
    wireLogin(root, onDone, status);
}
function shell(panel, side, schoolName = "", variant = "", loginRaw = null, context = {}, branding = null, version = "") {
  const login = resolveLoginSettings(loginRaw, { school: schoolName, ...context });
  const showSide = Boolean(side) && login.layout === "split" && login.show_side && !String(variant || "").includes("auth--setup");
  const logoUrl = String(branding?.logo_url || "");
  const brandMark = logoUrl
    ? `<div class="brand-mark brand-mark--logo" style="width:44px;height:44px"><img src="${esc(logoUrl)}" alt="Schullogo" /></div>`
    : `<div class="brand-mark" style="width:44px;height:44px;font-size:15px">${esc(login.badge)}</div>`;
  return `<a class="skip-link" href="#auth-main">Zum Inhalt springen</a>
    <div class="auth${variant ? ` ${variant}` : ""}${showSide ? "" : " auth--single"}">
    <main class="auth-panel" id="auth-main" tabindex="-1" aria-label="${String(variant || "").includes("auth--setup") ? "Einrichtung" : "Anmeldung"}">
      <div class="row" style="gap:12px">
        ${brandMark}
        <div>
          <div style="font-weight:700;font-size:17px;letter-spacing:-.01em">${esc(login.portal_title)}</div>
          <div class="faint small" id="school-line">${esc(schoolName || "Schulmedien & Technik")}</div>
        </div>
      </div>
      <div class="auth-card">${panel}</div>
      <div class="auth-foot">
        <span>${esc(login.footer_left)}</span>
        <span>${version ? `v${esc(version)}` : ""}</span>
      </div>
    </main>
    ${showSide ? `<aside class="auth-side" aria-label="Informationen zu TEC Station">${side}</aside>` : ""}
  </div>`;
}
function sideContent(login = null, context = {}) {
  const config = login && typeof login === "object" ? login : resolveLoginSettings(null, context);
  const features = Array.isArray(config.features) ? config.features : [];
  return `<h2>${esc(config.side_title || "")}</h2>
    ${config.side_text ? `<p>${esc(config.side_text)}</p>` : ""}
    ${features.length ? `<div class="auth-features">${features.map((feature) => `<div class="auth-feature"><div class="icon-dot">${icon(feature.icon || "star", 16)}</div><div><b>${esc(feature.title)}</b>${feature.text ? `<small>${esc(feature.text)}</small>` : ""}</div></div>`).join("")}</div>` : ""}`;
}
function loginHtml(status) {
  const safeStatus = status || {};
  const context = { school: safeStatus.school_name || "", shortName: safeStatus.school_short_name || "" };
  const login = resolveLoginSettings(safeStatus.login, context);
  const showSide = login.layout === "split" && login.show_side;
  const demo = safeStatus.demo_available ? `<div class="note note--warn">${icon("alert", 15)}<div><b>Demodaten sind aktiv.</b> Die Testkonten sind in der Installationsanleitung dokumentiert. Vor dem produktiven Einsatz bitte unter Administration → Diagnose entfernen.</div></div>` : "";
  const passwordDisabled = safeStatus.allow_password_login === false;
  const loginNote = passwordDisabled
    ? `<div class="note note--info" style="margin-top:12px">${icon("info", 15)}<div>Die Passwortanmeldung ist deaktiviert. Bitte verwenden Sie einen registrierten Fingerabdruck.</div></div>`
    : login.login_note ? `<div class="faint tiny center" style="margin-top:12px">${esc(login.login_note)}</div>` : "";
  return shell(`<div>
      <div id="login-primary">
        <h1 id="login-title" style="font-size:22px;margin-bottom:4px">${esc(login.welcome_title)}</h1>
        <p class="muted" style="font-size:13px;margin-bottom:16px">${esc(login.welcome_text)}</p>
        <form id="login-form" class="col" style="gap:13px" aria-labelledby="login-title">
          <div class="field"><label for="username">Benutzername</label>
            <input class="input input--lg" id="username" name="username" autocomplete="username" autocapitalize="none" aria-describedby="login-error" aria-invalid="false" required ${passwordDisabled ? "disabled" : ""} />
          </div>
          <div class="field"><label for="password">Passwort</label>
            <div class="password-field"><input class="input input--lg" id="password" name="password" type="password" autocomplete="current-password" aria-describedby="login-error" aria-invalid="false" required ${passwordDisabled ? "disabled" : ""} /><button class="password-toggle" type="button" data-password-toggle="password" aria-label="Passwort anzeigen" title="Passwort anzeigen" aria-pressed="false">${icon("eye", 16)}</button></div>
          </div>
          <div id="login-error" class="auth-error hidden" role="alert"></div>
          <button class="btn btn--primary btn--lg btn--block" type="submit" ${passwordDisabled ? "disabled" : ""}>${icon("lock", 17)} Anmelden</button>
        </form>
        <div id="passkey-login" hidden>
          <div class="auth-divider" style="margin:16px 0">oder schneller</div>
          <button class="fingerprint-btn" id="fingerprint-login" type="button">${icon("fingerprint", 24)} Mit Fingerabdruck anmelden</button>
          <div class="hint center" style="margin-top:10px">Nur für Ausleihteam und Administration. Verwendet Windows Hello / Touch ID auf diesem Gerät.</div>
        </div>
        ${loginNote}
      </div>
      <div id="twofactor-step" class="hidden" role="region" aria-labelledby="twofactor-title">
        <div class="twofactor-login-icon" aria-hidden="true">${icon("shield", 30)}</div>
        <h2 id="twofactor-title" style="font-size:22px;margin-bottom:4px">Bestätigung erforderlich</h2>
        <p class="muted" style="font-size:13px;margin-bottom:16px">Geben Sie den 6-stelligen Code aus Ihrer Authenticator-App ein. Alternativ können Sie einen Recovery-Code verwenden.</p>
        <form id="twofactor-form" class="col" style="gap:13px" aria-labelledby="twofactor-title">
          <input type="hidden" id="twofactor-token" />
          <div class="field"><label for="twofactor-code">Sicherheitscode</label>
            <input class="input input--lg mono twofactor-code-input" id="twofactor-code" inputmode="numeric" autocomplete="one-time-code" placeholder="000000" maxlength="20" aria-describedby="twofactor-error" aria-invalid="false" required />
          </div>
          <div id="twofactor-error" class="auth-error hidden" role="alert"></div>
          <button class="btn btn--primary btn--lg btn--block" type="submit">${icon("shield", 17)} Bestätigen</button>
        </form>
        <button class="btn btn--ghost btn--block mt-2" id="twofactor-back" type="button">Zurück zur Anmeldung</button>
        <div class="faint tiny center" style="margin-top:14px">Der Vorgang läuft nach fünf Minuten ab.</div>
      </div>
      <div class="mt-2">${demo}</div>
      ${login.footer_note ? `<div class="faint tiny center login-footer-note" style="margin-top:18px">${esc(login.footer_note)}</div>` : ""}
    </div>`, showSide ? sideContent(login) : "", safeStatus.school_name || "", "", login, context, safeStatus.branding || null, safeStatus.version || "");
}
function setupPathValue(source, path) {
  return path.split(".").reduce((value, key) => (value == null ? undefined : value[key]), source);
}

function setupFieldHtml(field, defaults) {
  const value = field.emptyDefault ? "" : setupPathValue(defaults, field.path);
  const id = `setup-${field.path.replace(/[^a-z0-9]/gi, "-")}`;
  const label = esc(field.label);
  const help = field.help ? `<div class="hint">${esc(field.help)}</div>` : "";
  const setting = `data-setting="${esc(field.path)}"`;
  if (field.type === "checkbox") {
    return `<label class="check setup-check"><input type="checkbox" ${setting} data-type="bool" ${value ? "checked" : ""} ${field.disabled ? "disabled" : ""} />
      <span><b>${label}</b>${field.help ? `<small>${esc(field.help)}</small>` : ""}</span></label>`;
  }
  if (field.type === "roles" || field.type === "weekdays") {
    const selected = new Set((Array.isArray(value) ? value : []).map(String));
    return `<div class="field span-all setup-choice-group" data-setting-group="${esc(field.path)}" data-type="${field.type}"><label>${label}</label>
      <div class="row" style="gap:14px;flex-wrap:wrap">${(field.options || []).map(([optionValue, optionLabel]) => `<label class="check"><input type="checkbox" value="${esc(optionValue)}" ${selected.has(String(optionValue)) ? "checked" : ""} /><span>${esc(optionLabel)}</span></label>`).join("")}</div>${help}</div>`;
  }
  if (field.type === "select") {
    return `<div class="field"><label for="${id}">${label}</label><select class="select" id="${id}" ${setting} data-type="string">${(field.options || []).map(([optionValue, optionLabel]) => `<option value="${esc(optionValue)}" ${String(value) === String(optionValue) ? "selected" : ""}>${esc(optionLabel)}</option>`).join("")}</select>${help}</div>`;
  }
  if (field.type === "number") {
    return `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" type="number" step="${esc(String(field.step || "any"))}"${field.min !== undefined ? ` min="${esc(String(field.min))}"` : ""}${field.max !== undefined ? ` max="${esc(String(field.max))}"` : ""} ${setting} data-type="number" value="${esc(String(value ?? ""))}" required />${help}</div>`;
  }
  if (field.type === "color") {
    return `<div class="field"><label for="${id}">${label}</label><input class="input setup-color" id="${id}" type="color" ${setting} data-type="string" value="${esc(String(value || "#000000"))}" />${help}</div>`;
  }
  if (field.type === "time") {
    return `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" type="time" ${setting} data-type="string" value="${esc(String(value || ""))}" required />${help}</div>`;
  }
  const csv = field.type === "csv";
  const display = csv && Array.isArray(value) ? value.join(", ") : value;
  const attrs = [
    field.maxlength ? `maxlength="${field.maxlength}"` : "",
    field.placeholder ? `placeholder="${esc(field.placeholder)}"` : "",
  ].filter(Boolean).join(" ");
  return `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" type="text" ${attrs} ${setting} data-type="${csv ? "csv" : "string"}" value="${esc(String(display ?? ""))}" />${help}</div>`;
}

function setupSectionsHtml(defaults) {
  return SETUP_SECTIONS.map((section) => `<details class="setup-section" data-setup-section="${section.id}" ${section.open ? "open" : ""}>
    <summary><b>${esc(section.title)}</b><span>${esc(section.intro || "")}</span></summary>
    <div class="setup-fields form-grid">${section.fields.map((field) => setupFieldHtml(field, defaults)).join("")}</div>
  </details>`).join("");
}

function setupSettingsFromForm(form) {
  const settings = {};
  const setPath = (path, value) => {
    const parts = path.split(".");
    let cursor = settings;
    for (let index = 0; index < parts.length - 1; index += 1) {
      cursor[parts[index]] = cursor[parts[index]] || {};
      cursor = cursor[parts[index]];
    }
    cursor[parts[parts.length - 1]] = value;
  };
  form.querySelectorAll("[data-setting]").forEach((input) => {
    const type = input.getAttribute("data-type");
    let value;
    if (type === "bool") value = input.checked;
    else if (type === "number") value = input.value === "" ? null : Number(input.value);
    else if (type === "csv") value = input.value.split(",").map((entry) => entry.trim()).filter(Boolean);
    else value = input.value;
    setPath(input.getAttribute("data-setting"), value);
  });
  form.querySelectorAll("[data-setting-group]").forEach((group) => {
    const type = group.getAttribute("data-type");
    const values = [...group.querySelectorAll("input:checked")].map((box) => type === "weekdays" ? Number(box.value) : box.value);
    setPath(group.getAttribute("data-setting-group"), values);
  });
  return settings;
}

function setupHtml(status) {
  const safeStatus = status || {};
  const tz = safeStatus.timezone_hint || "Europe/Berlin";
  const minLength = clampPasswordMinLength(safeStatus.password_min_length);
  const defaults = safeStatus.defaults || {};
  const setupLogin = resolveLoginSettings(safeStatus.login || defaults.login, { school: safeStatus.school_name || "" });
  const zones = ["Europe/Berlin", "Europe/Vienna", "Europe/Zurich", "Europe/London", "Europe/Amsterdam", "Europe/Paris", "UTC"];
  if (!zones.includes(tz))
    zones.unshift(tz);
  return shell(`<div>
      <div class="row between mb-2">
        <div>
          <h1 style="font-size:22px">TEC Station einrichten</h1>
          <p class="muted small" style="margin:2px 0 0">Einmalige Installation mit allen wichtigen Grundeinstellungen. Alle Daten bleiben auf diesem Computer.</p>
        </div>
        <span class="badge badge--ok">Erster Start</span>
      </div>
      <form id="setup-form" class="col" style="gap:14px">
        <div class="setup-lead"><b>1. Schuldaten & Administratorkonto</b><span class="faint tiny">Pflichtangaben für den ersten Start.</span></div>
        <div class="field"><label for="school_name">Schulname</label>
          <input class="input" id="school_name" name="school_name" placeholder="z. B. Kant-Gymnasium" required />
        </div>
        <div class="form-grid form-grid--2">
          <div class="field"><label for="display_name">Ihr Name</label>
            <input class="input" id="display_name" name="display_name" placeholder="Alex Meyer" required />
          </div>
          <div class="field"><label for="tz">Zeitzone</label>
            <select class="select" id="tz" name="timezone">${zones.map((z) => `<option value="${esc(z)}" ${z === tz ? "selected" : ""}>${esc(z)}</option>`).join("")}</select>
          </div>
          <div class="field"><label for="username">Administrator-Benutzername</label>
            <input class="input" id="username" name="username" placeholder="a.meyer" autocomplete="username" required />
          </div>
          <div class="field"><label for="password">Passwort</label>
            <div class="password-field"><input class="input" id="password" name="password" type="password" autocomplete="new-password" minlength="${minLength}" aria-describedby="setup-password-policy" required /><button class="password-toggle" type="button" data-password-toggle="password" aria-label="Passwort anzeigen" title="Passwort anzeigen" aria-pressed="false">${icon("eye", 16)}</button></div>
          </div>
          <div class="field"><label for="password2">Passwort wiederholen</label>
            <div class="password-field"><input class="input" id="password2" name="password2" type="password" autocomplete="new-password" aria-describedby="setup-password-policy" required /><button class="password-toggle" type="button" data-password-toggle="password2" aria-label="Passwort anzeigen" title="Passwort anzeigen" aria-pressed="false">${icon("eye", 16)}</button></div>
          </div>
        </div>
        <div class="hint"><span id="setup-password-policy">${esc(passwordPolicyHint(minLength))}</span> Dieses Konto hat vollständige Administratorrechte. Die unten gewählte Passwort-Mindestlänge gilt auch hier.</div>
        <div class="setup-lead row between">
          <div><b>2. Weitere Einstellungen</b><span class="faint tiny">Alle Bereiche sind mit Standardwerten vorbelegt. Klappen Sie einen Bereich auf, um Werte anzupassen.</span></div>
          <button type="button" class="btn btn--ghost btn--sm" id="setup-toggle-sections">Alle aufklappen</button>
        </div>
        <div class="setup-sections">${setupSectionsHtml(defaults)}</div>
        <div class="note note--info">${icon("info", 15)}<div>${esc(SETUP_EXCLUDED_NOTE)}</div></div>
        <label class="check" style="margin-top:4px">
          <input type="checkbox" id="load_demo" />
          <span><b>Demo-Schule für Tests installieren</b><small>Fügt Geräte, Räume, Ausleihen, Tickets und Druckaufträge mit bekannten Testkonten hinzu. Nur für Testinstallationen – vor dem produktiven Einsatz unter Administration → Diagnose löschen.</small></span>
        </label>
        <div id="setup-error" class="auth-error hidden" role="alert"></div>
        <button class="btn btn--primary btn--lg btn--block" type="submit">${icon("arrow-right", 18)} Installation erstellen</button>
      </form>
    </div>`, sideContent(setupLogin), safeStatus.school_name || "", "auth--setup", setupLogin, { school: safeStatus.school_name || "", shortName: safeStatus.school_short_name || "" }, safeStatus.branding || null, safeStatus.version || "");
}
function showError(id, message) {
  const box = document.getElementById(id);
  if (!box)
    return;
  box.textContent = message;
  box.classList.toggle("hidden", !message);
  box.closest("form")?.querySelectorAll("input:not([type=hidden])").forEach((input) => {
    input.setAttribute("aria-invalid", message ? "true" : "false");
  });
}
function showTwoFactorStep(root, challenge) {
  root.querySelector("#login-primary")?.classList.add("hidden");
  const step = root.querySelector("#twofactor-step");
  step?.classList.remove("hidden");
  const token = root.querySelector("#twofactor-token");
  if (token) token.value = challenge.challenge_token || "";
  const code = root.querySelector("#twofactor-code");
  if (code) {
    code.value = "";
    setTimeout(() => code.focus(), 30);
  }
}

function wireLogin(root, onDone, status) {
  wirePasswordToggles(root);
  const form = root.querySelector("#login-form");
  const fingerprint = root.querySelector("#fingerprint-login");
  const passkeySection = root.querySelector("#passkey-login");
  if (passkeySection) {
    webauthnSupported().then((supported) => {
      passkeySection.hidden = !supported;
    }).catch(() => {
      passkeySection.hidden = true;
    });
  }
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await withBusy(form, async () => {
      showError("login-error", "");
      try {
        const result = await loginWithPassword(form.username.value.trim(), form.password.value);
        if (result?.requires_2fa) {
          showTwoFactorStep(root, result);
          return;
        }
        await onDone();
      } catch (err) {
        showError("login-error", err.message || "Anmeldung fehlgeschlagen.");
        const firstInvalid = root.querySelector("#username:not(:disabled)") || root.querySelector("#password:not(:disabled)");
        firstInvalid?.focus();
      }
    });
  });
  const twoFactorForm = root.querySelector("#twofactor-form");
  twoFactorForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await withBusy(twoFactorForm, async () => {
      showError("twofactor-error", "");
      try {
        await api.post("/api/auth/2fa/login", {
          challenge_token: root.querySelector("#twofactor-token")?.value || "",
          code: root.querySelector("#twofactor-code")?.value.trim() || ""
        }, { suppressAuthEvent: true });
        await onDone();
      } catch (err) {
        showError("twofactor-error", err.message || "Sicherheitscode ungültig.");
      }
    });
  });
  root.querySelector("#twofactor-back")?.addEventListener("click", () => {
    twoFactorForm?.reset();
    const token = root.querySelector("#twofactor-token");
    if (token) token.value = "";
    root.querySelector("#twofactor-step")?.classList.add("hidden");
    root.querySelector("#login-primary")?.classList.remove("hidden");
    root.querySelector("#password")?.focus();
  });
  if (fingerprint) {
    fingerprint.addEventListener("click", async () => {
      showError("login-error", "");
      await withBusy(fingerprint, async () => {
        try {
          const supported = await webauthnSupported();
          if (!supported)
            throw new Error("Auf diesem Gerät ist kein Fingerabdrucksensor oder Windows Hello verfügbar.");
          fingerprint.innerHTML = `${icon("fingerprint", 24)} Warte auf Fingerabdruck…`;
          await loginWithPasskey(document.getElementById("username")?.value.trim() || undefined);
          await onDone();
        } catch (err) {
          showError("login-error", err.message || "Fingerabdruck-Anmeldung fehlgeschlagen.");
        } finally {
          fingerprint.innerHTML = `${icon("fingerprint", 24)} Mit Fingerabdruck anmelden`;
        }
      });
    });
  }
}
function wireSetup(root, onDone) {
  wirePasswordToggles(root);
  const form = root.querySelector("#setup-form");
  const sections = [...root.querySelectorAll("details.setup-section")];
  const toggle = root.querySelector("#setup-toggle-sections");
  const syncToggle = () => {
    if (toggle) toggle.textContent = sections.length && sections.every((section) => section.open) ? "Alle zuklappen" : "Alle aufklappen";
  };
  toggle?.addEventListener("click", () => {
    const open = !sections.every((section) => section.open);
    sections.forEach((section) => { section.open = open; });
    syncToggle();
  });
  sections.forEach((section) => section.addEventListener("toggle", syncToggle));
  syncToggle();
  const minLengthField = form?.querySelector('[data-setting="security.password_min_length"]');
  const syncPasswordMinLength = () => {
    const length = Number(minLengthField?.value);
    if (!form?.password || !Number.isFinite(length) || length < 1) return;
    form.password.minLength = clampPasswordMinLength(length);
    const policy = root.querySelector("#setup-password-policy");
    if (policy) policy.textContent = passwordPolicyHint(length);
  };
  minLengthField?.addEventListener("input", syncPasswordMinLength);
  minLengthField?.addEventListener("change", syncPasswordMinLength);
  syncPasswordMinLength();
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    showError("setup-error", "");
    if (form.password.value !== form.password2.value) {
      showError("setup-error", "Die Passwörter stimmen nicht überein.");
      form.password2.focus();
      return;
    }
    await withBusy(form, async () => {
      button.textContent = "Installation wird erstellt…";
      try {
        await api.post("/api/setup", {
          school_name: form.school_name.value.trim(),
          display_name: form.display_name.value.trim(),
          username: form.username.value.trim(),
          password: form.password.value,
          timezone: form.timezone.value,
          settings: setupSettingsFromForm(form),
          load_demo: form.load_demo.checked
        });
        toast("Installation erstellt. Willkommen!", "ok");
        await onDone();
      } catch (err) {
        showError("setup-error", err.message || "Einrichtung fehlgeschlagen.");
      } finally {
        button.innerHTML = `${icon("arrow-right", 18)} Installation erstellen`;
      }
    });
  });
}

export { loginHtml, mountAuth, setupHtml, shell, showError, sideContent, wireLogin, wireSetup };
