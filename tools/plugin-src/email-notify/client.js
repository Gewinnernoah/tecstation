/*
 * E-mail notification settings page. No core imports so the module can be
 * loaded and tested standalone.
 */

export const DEFAULT_CONFIG = {
  enabled: false,
  min_level: "warn",
  smtp_host: "",
  smtp_port: 587,
  smtp_secure: false,
  smtp_user: "",
  smtp_from: "",
  email_to: "",
};

const LEVEL_OPTIONS = [
  ["info", "Alle Hinweise (Info)"],
  ["success", "Erfolg und höher"],
  ["warn", "Warnungen und kritische Hinweise (empfohlen)"],
  ["crit", "Nur kritische Hinweise"],
];

export default function register(host) {
  const api = host.api;
  const esc = (value) =>
    typeof host.esc === "function"
      ? host.esc(value)
      : String(value ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");

  host.registerNav({ label: "E-Mail", icon: "mail", section: "Benachrichtigungen" });

  const pageHead = (title, sub, actions = "") =>
    `<div class="page-head"><div><h1>${esc(title)}</h1><p class="muted" style="margin:4px 0 0">${esc(sub)}</p></div><div class="page-actions">${actions}</div></div>`;

  const section = (title, text, body) =>
    `<div class="card" style="margin-bottom:12px"><div class="card-body"><b>${esc(title)}</b><div class="faint tiny" style="margin:2px 0 10px">${esc(text)}</div>${body}</div></div>`;

  function normalizeConfig(input) {
    const raw = input && typeof input === "object" ? input : {};
    const port = Number(raw.smtp_port);
    return {
      enabled: raw.enabled === true,
      min_level: LEVEL_OPTIONS.some(([value]) => value === raw.min_level) ? raw.min_level : DEFAULT_CONFIG.min_level,
      smtp_host: typeof raw.smtp_host === "string" ? raw.smtp_host : "",
      smtp_port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : DEFAULT_CONFIG.smtp_port,
      smtp_secure: raw.smtp_secure === true,
      smtp_user: typeof raw.smtp_user === "string" ? raw.smtp_user : "",
      smtp_from: typeof raw.smtp_from === "string" ? raw.smtp_from : "",
      email_to: typeof raw.email_to === "string" ? raw.email_to : "",
    };
  }

  function render(data) {
    const cfg = normalizeConfig(data?.config);
    const env = data?.env || {};
    if (data?.can_manage === false) {
      return `<div class="page"><div class="card"><div class="card-body"><h2>Kein Zugriff</h2><p class="muted">Die E-Mail-Konfiguration steht nur Konten mit dem Recht „Einstellungen verwalten“ zur Verfügung.</p></div></div></div>`;
    }
    const actions = `<button type="button" class="btn btn--soft" data-test>Testnachricht senden</button>
      <button type="button" class="btn btn--primary" data-save>Speichern</button>`;
    const passwordBadge = env.password_set
      ? '<span class="badge badge--ok">TEC_SMTP_PASSWORD: gesetzt</span>'
      : cfg.smtp_user
        ? '<span class="badge badge--warn">TEC_SMTP_PASSWORD: fehlt</span>'
        : '<span class="badge badge--neutral">TEC_SMTP_PASSWORD: nicht erforderlich</span>';
    const options = LEVEL_OPTIONS.map(
      ([value, label]) => `<option value="${value}" ${cfg.min_level === value ? "selected" : ""}>${esc(label)}</option>`
    ).join("");
    return `<div class="page" id="email-notify-page">
      ${pageHead("E-Mail-Benachrichtigungen", "Benachrichtigungen aus TEC Station per SMTP als E-Mail versenden.", actions)}
      <div class="note note--info" style="margin-bottom:12px"><div><b>Hinweis:</b> Der Versand erfolgt über den angegebenen SMTP-Server. Zugangsdaten werden nicht in der Datenbank gespeichert; das Passwort kommt aus der Umgebungsvariable <code>TEC_SMTP_PASSWORD</code> (oder <code>TEC_SMTP_PASS</code>).</div></div>
      <form data-email-form>
        ${section("Versand", "E-Mail-Versand aktivieren und die Mindeststufe festlegen.", `
          <label class="check" style="margin:0 0 8px"><input type="checkbox" name="enabled" ${cfg.enabled ? "checked" : ""} /><span><b class="small">Versand aktiviert</b><small>Nur Benachrichtigungen ab der gewählten Stufe werden als E-Mail versendet.</small></span></label>
          <div class="field"><label>Mindeststufe</label><select class="select" name="min_level">${options}</select></div>
        `)}
        ${section("Empfänger", "Eine oder mehrere Empfängeradressen festlegen.", `
          <div class="field"><label>E-Mail-Empfänger</label>
            <textarea class="textarea" name="email_to" maxlength="2540" style="min-height:76px" placeholder="sekretariat@schule.de, technik@schule.de">${esc(cfg.email_to)}</textarea>
            <div class="hint">Mehrere Adressen mit Komma oder Semikolon trennen, maximal 10 Empfänger.</div>
          </div>
        `)}
        ${section("SMTP-Server", "Server, Absender und Anmeldung festlegen.", `
          <div class="form-grid form-grid--2">
            <div class="field"><label>SMTP-Server</label>
              <input class="input" name="smtp_host" maxlength="254" autocomplete="off" placeholder="smtp.schule.de" value="${esc(cfg.smtp_host)}" />
              <div class="hint">Nur Hostname oder IP-Adresse, ohne Protokoll und Pfad.</div>
            </div>
            <div class="field"><label>SMTP-Port</label>
              <input class="input" name="smtp_port" type="number" min="1" max="65535" value="${esc(cfg.smtp_port)}" />
              <div class="hint">Üblich: 587 (STARTTLS) oder 465 (TLS).</div>
            </div>
            <div class="field"><label>SMTP-Benutzer</label>
              <input class="input" name="smtp_user" maxlength="254" autocomplete="off" value="${esc(cfg.smtp_user)}" />
              <div class="hint">Leer lassen, wenn der SMTP-Server ohne Anmeldung arbeitet.</div>
            </div>
            <div class="field"><label>Absenderadresse</label>
              <input class="input" name="smtp_from" type="email" maxlength="254" autocomplete="off" placeholder="tecstation@schule.de" value="${esc(cfg.smtp_from)}" />
              <div class="hint">Leer = SMTP-Benutzer, sonst tecstation@localhost.</div>
            </div>
          </div>
          <label class="check" style="margin:8px 0 0"><input type="checkbox" name="smtp_secure" ${cfg.smtp_secure ? "checked" : ""} /><span><b class="small">TLS direkt beim Verbinden (implizit)</b><small>Für Port 465 aktivieren. STARTTLS wird ohne diese Option automatisch verwendet, wenn der Server es anbietet.</small></span></label>
        `)}
        ${section("Zugangsdaten", "SMTP-Passwort kommt nur aus der Serverumgebung.", `
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">${passwordBadge}</div>
          <p class="muted" style="margin:0">Das SMTP-Passwort wird ausschließlich aus den Umgebungsvariablen des Servers gelesen. Es wird nicht gespeichert, nicht angezeigt und nicht an den Browser gesendet. Die Erweiterung liest es bei jedem Versand neu ein.</p>
        `)}
        <div class="row between" style="gap:8px;flex-wrap:wrap">
          <div>
            <div class="muted" data-email-status role="status"></div>
            <div class="faint tiny">Die Testnachricht verwendet die gespeicherte Konfiguration – bitte zuerst speichern.</div>
          </div>
          <div class="row" style="gap:8px">
            <button type="button" class="btn btn--soft" data-test>Testnachricht senden</button>
            <button type="button" class="btn btn--primary" data-save>Speichern</button>
          </div>
        </div>
      </form>
    </div>`;
  }

  host.registerPage({
    path: "/plugins/email-notify",
    title: "E-Mail-Benachrichtigungen",
    refreshOn: ["plugin:email-notify"],
    async load() {
      const data = await api.get("/config");
      return {
        config: data?.config ?? DEFAULT_CONFIG,
        env: data?.env ?? {},
        can_manage: data?.can_manage !== false,
      };
    },
    render(data) {
      return render(data);
    },
    mount(root, data, ctx = {}) {
      if (data?.can_manage === false) return undefined;
      const q = (selector) => (typeof root.querySelector === "function" ? root.querySelector(selector) : null);
      const form = q("[data-email-form]");
      if (!form) return undefined;
      const statusEl = q("[data-email-status]");
      const setStatus = (text) => {
        if (statusEl) statusEl.textContent = text || "";
      };
      const collect = () => {
        const portValue = String(q('[name="smtp_port"]')?.value ?? "").trim();
        return {
          enabled: Boolean(q('[name="enabled"]')?.checked),
          min_level: q('[name="min_level"]')?.value ?? DEFAULT_CONFIG.min_level,
          smtp_host: String(q('[name="smtp_host"]')?.value ?? "").trim(),
          smtp_port: portValue === "" ? DEFAULT_CONFIG.smtp_port : Number(portValue),
          smtp_secure: Boolean(q('[name="smtp_secure"]')?.checked),
          smtp_user: String(q('[name="smtp_user"]')?.value ?? "").trim(),
          smtp_from: String(q('[name="smtp_from"]')?.value ?? "").trim(),
          email_to: String(q('[name="email_to"]')?.value ?? "").trim(),
        };
      };

      form.addEventListener("submit", (event) => event.preventDefault());

      const saveButtons = typeof root.querySelectorAll === "function" ? [...root.querySelectorAll("[data-save]")] : [q("[data-save]")].filter(Boolean);
      for (const button of saveButtons) {
        button.addEventListener("click", async () => {
          button.disabled = true;
          setStatus("Speichere …");
          try {
            await api.post("/config", { config: collect() });
            host.toast("E-Mail-Konfiguration gespeichert");
            setStatus("Gespeichert.");
            await ctx.refresh?.();
          } catch (error) {
            const message = error?.message || "Speichern fehlgeschlagen.";
            setStatus(message);
            host.toast(message, "error");
          } finally {
            button.disabled = false;
          }
        });
      }

      const testButtons = typeof root.querySelectorAll === "function" ? [...root.querySelectorAll("[data-test]")] : [q("[data-test]")].filter(Boolean);
      for (const button of testButtons) {
        button.addEventListener("click", async () => {
          button.disabled = true;
          setStatus("Sende Testnachricht …");
          try {
            const result = await api.post("/test", {});
            const message = result?.message || "Testnachricht wurde per E-Mail versendet.";
            setStatus(message);
            host.toast(message);
          } catch (error) {
            const message = error?.message || "Testnachricht fehlgeschlagen.";
            setStatus(message);
            host.toast(message, "error");
          } finally {
            button.disabled = false;
          }
        });
      }
      return undefined;
    },
  });
}
