import { api } from "../api.js";
import { loginWithPasskey, loginWithPassword, webauthnSupported } from "../auth.js";
import { esc, icon, passwordPolicyHint, toast, withBusy } from "../ui.js";

function mountAuth(root, { setup, status, onDone }) {
  root.innerHTML = setup ? setupHtml(status) : loginHtml(status);
  if (setup)
    wireSetup(root, onDone);
  else
    wireLogin(root, onDone, status);
}
function shell(panel, side) {
  return `<div class="auth">
    <div class="auth-panel">
      <div class="row" style="gap:12px">
        <div class="brand-mark" style="width:44px;height:44px;font-size:15px">TEC</div>
        <div>
          <div style="font-weight:700;font-size:17px;letter-spacing:-.01em">TEC Station</div>
          <div class="faint small" id="school-line">Schulmedien & Technik</div>
        </div>
      </div>
      <div class="auth-card">${panel}</div>
      <div class="auth-foot">
        <span>Inventar · Ausleihe · 3D-Druck · Support</span>
        <span>v1.0</span>
      </div>
    </div>
    <div class="auth-side">${side}</div>
  </div>`;
}
function sideContent() {
  return `<h1>Alles, was den TEC-Raum am Laufen hält, an einem Ort.</h1>
    <p>Inventar mit Barcode- und NFC-Scan, pausengerechte Ausleihe mit Unterschriften, eine Live-Druckwarteschlange, Support-Tickets und schulweite Netzwerküberwachung – entwickelt für den Schulalltag.</p>
    <div class="auth-features">
      <div class="auth-feature"><div class="icon-dot">${icon("scan", 16)}</div><div><b>Scan-first-Ausleihtheke</b><small>Barcode, NFC und QR · Übergabe in Sekunden</small></div></div>
      <div class="auth-feature"><div class="icon-dot">${icon("printer", 16)}</div><div><b>Druckfarm-Überwachung</b><small>Warteschlange, Schichtfortschritt und Filamentbestand</small></div></div>
      <div class="auth-feature"><div class="icon-dot">${icon("wifi", 16)}</div><div><b>Netzwerk-Heatmaps</b><small>WLAN-Qualität pro Raum, auf Ihrem Gebäudeplan</small></div></div>
      <div class="auth-feature"><div class="icon-dot">${icon("shield", 16)}</div><div><b>Standardmäßig abgesichert</b><small>Sitzungen laufen ab, jede Aktion wird protokolliert</small></div></div>
    </div>`;
}
function loginHtml(status) {
  const demo = status.demo_available ? `<div class="note note--warn">${icon("alert", 15)}<div><b>Demodaten sind aktiv.</b> Die Testkonten sind in der Installationsanleitung dokumentiert. Vor dem produktiven Einsatz bitte unter Administration → Diagnose entfernen.</div></div>` : "";
  const passwordDisabled = status.allow_password_login === false;
  return shell(`<div>
      <div id="login-primary">
        <h2 style="font-size:22px;margin-bottom:4px">Willkommen zurück</h2>
        <p class="muted" style="font-size:13px;margin-bottom:16px">Melden Sie sich an, um Geräte, Drucke und Support zu verwalten.</p>
        <form id="login-form" class="col" style="gap:13px">
          <div class="field"><label for="username">Benutzername</label>
            <input class="input input--lg" id="username" name="username" autocomplete="username" autocapitalize="none" required ${passwordDisabled ? "disabled" : ""} />
          </div>
          <div class="field"><label for="password">Passwort</label>
            <input class="input input--lg" id="password" name="password" type="password" autocomplete="current-password" required ${passwordDisabled ? "disabled" : ""} />
          </div>
          <div id="login-error" class="auth-error hidden" role="alert"></div>
          <button class="btn btn--primary btn--lg btn--block" type="submit" ${passwordDisabled ? "disabled" : ""}>${icon("lock", 17)} Anmelden</button>
        </form>
        <div id="passkey-login" hidden>
          <div class="auth-divider" style="margin:16px 0">oder schneller</div>
          <button class="fingerprint-btn" id="fingerprint-login">${icon("fingerprint", 24)} Mit Fingerabdruck anmelden</button>
          <div class="hint center" style="margin-top:10px">Verwendet Windows Hello / Touch ID auf diesem Gerät. Registrieren Sie nach der ersten Anmeldung einen Fingerabdruck.</div>
        </div>
        ${passwordDisabled ? `<div class="note note--info" style="margin-top:12px">${icon("info", 15)}<div>Die Passwortanmeldung ist deaktiviert. Bitte verwenden Sie einen registrierten Fingerabdruck.</div></div>` : `<div class="faint tiny center" style="margin-top:12px">Passwort vergessen? Bitte wenden Sie sich an die Administration.</div>`}
      </div>
      <div id="twofactor-step" class="hidden">
        <div class="twofactor-login-icon">${icon("shield", 30)}</div>
        <h2 style="font-size:22px;margin-bottom:4px">Bestätigung erforderlich</h2>
        <p class="muted" style="font-size:13px;margin-bottom:16px">Geben Sie den 6-stelligen Code aus Ihrer Authenticator-App ein. Alternativ können Sie einen Recovery-Code verwenden.</p>
        <form id="twofactor-form" class="col" style="gap:13px">
          <input type="hidden" id="twofactor-token" />
          <div class="field"><label for="twofactor-code">Sicherheitscode</label>
            <input class="input input--lg mono twofactor-code-input" id="twofactor-code" inputmode="numeric" autocomplete="one-time-code" placeholder="000000" maxlength="20" required />
          </div>
          <div id="twofactor-error" class="auth-error hidden" role="alert"></div>
          <button class="btn btn--primary btn--lg btn--block" type="submit">${icon("shield", 17)} Bestätigen</button>
        </form>
        <button class="btn btn--ghost btn--block mt-2" id="twofactor-back">Zurück zur Anmeldung</button>
        <div class="faint tiny center" style="margin-top:14px">Der Vorgang läuft nach fünf Minuten ab.</div>
      </div>
      <div class="mt-2">${demo}</div>
      <div class="faint tiny center" style="margin-top:18px">Automatische Abmeldung bei Inaktivität. Alle Aktionen werden protokolliert.</div>
    </div>`, sideContent());
}
function setupHtml(status) {
  const tz = status.timezone_hint || "Europe/Berlin";
  const minLength = Number(status.password_min_length) || 10;
  const zones = ["Europe/Berlin", "Europe/Vienna", "Europe/Zurich", "Europe/London", "Europe/Amsterdam", "Europe/Paris", "UTC"];
  if (!zones.includes(tz))
    zones.unshift(tz);
  return shell(`<div>
      <div class="row between mb-2">
        <div>
          <h2 style="font-size:22px">TEC Station einrichten</h2>
          <p class="muted small" style="margin:2px 0 0">Einmalige Installation. Alle Daten bleiben auf diesem Computer.</p>
        </div>
        <span class="badge badge--ok">Erster Start</span>
      </div>
      <form id="setup-form" class="col" style="gap:12px">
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
            <input class="input" id="password" name="password" type="password" autocomplete="new-password" minlength="${minLength}" required />
          </div>
          <div class="field"><label for="password2">Passwort wiederholen</label>
            <input class="input" id="password2" name="password2" type="password" autocomplete="new-password" required />
          </div>
        </div>
        <div class="hint">${esc(passwordPolicyHint(minLength))} Dieses Konto hat vollständige Administratorrechte.</div>
        <label class="check" style="margin-top:4px">
          <input type="checkbox" id="load_demo" />
          <span><b>Demo-Schule für Tests installieren</b><small>Fügt Geräte, Räume, Ausleihen, Tickets und Druckaufträge mit bekannten Testkonten hinzu. Nur für Testinstallationen – vor dem produktiven Einsatz unter Administration → Diagnose löschen.</small></span>
        </label>
        <div id="setup-error" class="auth-error hidden" role="alert"></div>
        <button class="btn btn--primary btn--lg btn--block" type="submit">${icon("arrow-right", 18)} Installation erstellen</button>
      </form>
    </div>`, sideContent());
}
function showError(id, message) {
  const box = document.getElementById(id);
  if (!box)
    return;
  box.textContent = message;
  box.classList.toggle("hidden", !message);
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
  const form = root.querySelector("#setup-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    showError("setup-error", "");
    if (form.password.value !== form.password2.value) {
      showError("setup-error", "Die Passwörter stimmen nicht überein.");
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
