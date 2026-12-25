/*
 * schul.cloud (Stashcat) settings page. No core imports so the module can be
 * loaded and tested standalone.
 */

export const DEFAULT_CONFIG = {
  enabled: false,
  min_level: "warn",
  base_url: "https://api.stashcat.com",
  email: "",
  channel_id: "",
  device_id: "tecstation",
  encrypted: true,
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

  host.registerNav({ label: "schul.cloud (Stashcat)", icon: "bell", section: "Benachrichtigungen" });

  const pageHead = (title, sub, actions = "") =>
    `<div class="page-head"><div><h1>${esc(title)}</h1><p class="muted" style="margin:4px 0 0">${esc(sub)}</p></div><div class="page-actions">${actions}</div></div>`;

  const section = (title, text, body) =>
    `<div class="card" style="margin-bottom:12px"><div class="card-body"><b>${esc(title)}</b><div class="faint tiny" style="margin:2px 0 10px">${esc(text)}</div>${body}</div></div>`;

  const envBadge = (ok, label) =>
    `<span class="badge ${ok ? "badge--ok" : "badge--warn"}">${esc(label)}: ${ok ? "gesetzt" : "fehlt"}</span>`;

  function normalizeConfig(input) {
    const raw = input && typeof input === "object" ? input : {};
    return {
      enabled: raw.enabled === true,
      min_level: LEVEL_OPTIONS.some(([value]) => value === raw.min_level) ? raw.min_level : DEFAULT_CONFIG.min_level,
      base_url: typeof raw.base_url === "string" ? raw.base_url : DEFAULT_CONFIG.base_url,
      email: typeof raw.email === "string" ? raw.email : "",
      channel_id: typeof raw.channel_id === "string" ? raw.channel_id : "",
      device_id: typeof raw.device_id === "string" ? raw.device_id : DEFAULT_CONFIG.device_id,
      encrypted: raw.encrypted !== false,
    };
  }

  function render(data) {
    const cfg = normalizeConfig(data?.config);
    const env = data?.env || {};
    if (data?.can_manage === false) {
      return `<div class="page"><div class="card"><div class="card-body"><h2>Kein Zugriff</h2><p class="muted">Die schul.cloud-Konfiguration steht nur Konten mit dem Recht „Einstellungen verwalten“ zur Verfügung.</p></div></div></div>`;
    }
    const actions = `<button type="button" class="btn btn--soft" data-test>Testnachricht senden</button>
      <button type="button" class="btn btn--primary" data-save>Speichern</button>`;
    const channelFields = `
      <div class="form-grid form-grid--2">
        <div class="field"><label>E-Mail-Adresse des schul.cloud-Kontos</label>
          <input class="input" name="email" type="email" maxlength="254" autocomplete="off" value="${esc(cfg.email)}" />
          <div class="hint">Anmeldename des Kontos, das die Nachrichten sendet. Wird im Plugin-Speicher abgelegt.</div>
        </div>
        <div class="field"><label>Kanal-ID</label>
          <input class="input" name="channel_id" maxlength="160" autocomplete="off" value="${esc(cfg.channel_id)}" />
          <div class="hint">ID des Zielkanals in schul.cloud, in dem das Konto schreiben darf.</div>
        </div>
        <div class="field"><label>Stashcat-Adresse</label>
          <input class="input" name="base_url" maxlength="300" autocomplete="off" value="${esc(cfg.base_url)}" />
          <div class="hint">Standard: https://api.stashcat.com (http:// nur für lokale Tests).</div>
        </div>
        <div class="field"><label>Geräte-ID</label>
          <input class="input" name="device_id" maxlength="80" autocomplete="off" value="${esc(cfg.device_id)}" />
          <div class="hint">Kennung dieses Absenders, z. B. tecstation.</div>
        </div>
      </div>`;
    const encryptionBadge =
      cfg.encrypted || env.encryption_password_set
        ? envBadge(Boolean(env.encryption_password_set), "TEC_STASHCAT_ENCRYPTION_PASSWORD")
        : '<span class="badge badge--neutral">TEC_STASHCAT_ENCRYPTION_PASSWORD: nicht erforderlich</span>';
    const secrets = `
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
        ${envBadge(Boolean(env.password_set), "TEC_STASHCAT_PASSWORD")}
        ${encryptionBadge}
      </div>
      <p class="muted" style="margin:0">Passwort und Verschlüsselungspasswort werden ausschließlich aus den Umgebungsvariablen des Servers gelesen. Sie werden nicht gespeichert, nicht angezeigt und nicht an den Browser gesendet. Fehlende Variablen werden in der Serverumgebung gesetzt; die Erweiterung liest sie bei jedem Versand neu ein. Das Verschlüsselungspasswort ist nur bei aktivierter Verschlüsselung nötig.</p>`;
    const options = LEVEL_OPTIONS.map(
      ([value, label]) => `<option value="${value}" ${cfg.min_level === value ? "selected" : ""}>${esc(label)}</option>`
    ).join("");
    return `<div class="page" id="stashcat-page">
      ${pageHead("schul.cloud (Stashcat)", "Benachrichtigungen aus TEC Station als Nachrichten in einen schul.cloud-Kanal senden.", actions)}
      <div class="note note--info" style="margin-bottom:12px"><div><b>Hinweis:</b> Die Anbindung nutzt die Stashcat-API. Änderungen an schul.cloud können die Zustellung beeinflussen. Nachrichten werden im konfigurierten Kanal von dem angegebenen Konto veröffentlicht.</div></div>
      <form data-stashcat-form>
        ${section("Versand", "Kanal aktivieren und die Mindeststufe festlegen.", `
          <label class="check" style="margin:0 0 8px"><input type="checkbox" name="enabled" ${cfg.enabled ? "checked" : ""} /><span><b class="small">Versand aktiviert</b><small>Nur Benachrichtigungen ab der gewählten Stufe werden als schul.cloud-Nachricht zugestellt.</small></span></label>
          <label class="check" style="margin:0 0 8px"><input type="checkbox" name="encrypted" ${cfg.encrypted ? "checked" : ""} /><span><b class="small">Verschlüsselt senden (empfohlen)</b><small>Verschlüsselt die Nachricht mit dem Kanalschlüssel. Erfordert TEC_STASHCAT_ENCRYPTION_PASSWORD.</small></span></label>
          <div class="field"><label>Mindeststufe</label><select class="select" name="min_level">${options}</select></div>
        `)}
        ${section("Konto und Kanal", "Zielkanal und Absenderkonto festlegen.", channelFields)}
        ${section("Zugangsdaten", "Passwörter kommen nur aus der Serverumgebung.", secrets)}
        <div class="row between" style="gap:8px;flex-wrap:wrap">
          <div>
            <div class="muted" data-stashcat-status role="status"></div>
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
    path: "/plugins/stashcat",
    title: "schul.cloud (Stashcat)",
    refreshOn: ["plugin:stashcat"],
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
      const form = q("[data-stashcat-form]");
      if (!form) return undefined;
      const statusEl = q("[data-stashcat-status]");
      const setStatus = (text) => {
        if (statusEl) statusEl.textContent = text || "";
      };
      const collect = () => ({
        enabled: Boolean(q('[name="enabled"]')?.checked),
        encrypted: Boolean(q('[name="encrypted"]')?.checked),
        min_level: q('[name="min_level"]')?.value ?? DEFAULT_CONFIG.min_level,
        base_url: String(q('[name="base_url"]')?.value ?? "").trim(),
        email: String(q('[name="email"]')?.value ?? "").trim(),
        channel_id: String(q('[name="channel_id"]')?.value ?? "").trim(),
        device_id: String(q('[name="device_id"]')?.value ?? "").trim(),
      });

      form.addEventListener("submit", (event) => event.preventDefault());

      const saveButtons = typeof root.querySelectorAll === "function" ? [...root.querySelectorAll("[data-save]")] : [q("[data-save]")].filter(Boolean);
      for (const button of saveButtons) {
        button.addEventListener("click", async () => {
          button.disabled = true;
          setStatus("Speichere …");
          try {
            await api.post("/config", { config: collect() });
            host.toast("schul.cloud-Konfiguration gespeichert");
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
            const message = result?.message || "Testnachricht wurde an schul.cloud gesendet.";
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
