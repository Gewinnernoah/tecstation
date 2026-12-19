import { api } from "../api.js";
import { pluginEntryPath } from "../app-plugins.js";
import { page } from "../router.js";
import { badge, bytes, confirmDialog, esc, fmtDateTime, icon, toast, withBusy } from "../ui.js";
import { pageHeader } from "./shared.js";

const PERMISSION_TEXT = {
  authenticated: "Alle angemeldeten Benutzer",
  "settings.manage": "Einstellungen verwalten (standardmäßig Administration)",
  "diagnostics.view": "Diagnose & Wartung",
  "inventory.view": "Inventar ansehen",
  "inventory.manage": "Inventar und Verbrauchsmaterial verwalten",
  "users.manage": "Benutzer verwalten"
};

function permissionLabel(permission) {
  return PERMISSION_TEXT[permission] || permission || "Administration";
}

function pluginCard(plugin) {
  return `<div class="card plugin-card" data-plugin-card="${esc(plugin.id)}">
    <div class="card-body">
      <div class="row between" style="gap:12px;align-items:flex-start">
        <div class="grow">
          <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
            <b>${esc(plugin.name)}</b>
            ${badge(`v${plugin.version}`, "info")}
            ${badge("Automatisch aktiv", "ok")}
            ${plugin.server_loaded ? badge("Server-API", "neutral") : ""}
            ${plugin.has_client ? badge("Oberfläche", "neutral") : ""}
          </div>
          <div class="faint small mono" style="margin-top:4px">${esc(plugin.id)}</div>
          ${plugin.description ? `<p class="small" style="margin:8px 0 0">${esc(plugin.description)}</p>` : ""}
          <div class="faint tiny" style="margin-top:6px">Berechtigung: ${esc(permissionLabel(plugin.permission))}${plugin.author ? ` · Autor/in: ${esc(plugin.author)}` : ""} · Installiert ${esc(fmtDateTime(plugin.installed_at))}</div>
          ${(plugin.routes || []).length ? `<div class="faint tiny mono" style="margin-top:6px;overflow-wrap:anywhere">${plugin.routes.map((entry) => esc(entry)).join(" · ")}</div>` : ""}
        </div>
        <div class="btn-row">
          ${plugin.has_client ? `<a class="btn btn--sm btn--soft" href="#${esc(pluginEntryPath(plugin.id))}">Öffnen</a>` : ""}
          <button class="btn btn--sm btn--danger" data-remove-plugin="${esc(plugin.id)}" data-plugin-name="${esc(plugin.name)}">Entfernen</button>
        </div>
      </div>
    </div>
  </div>`;
}

function failedPackageRow(entry) {
  return `<div class="list-item">
    <div class="list-dot">${icon("alert", 16)}</div>
    <div class="list-main">
      <div class="list-title mono small">${esc(entry.file)}</div>
      <div class="list-sub">${esc(entry.error)} · ${esc(fmtDateTime(entry.at))}</div>
    </div>
  </div>`;
}

page("/admin/plugins", {
  permission: "settings.manage",
  title: "Erweiterungen",
  refreshOn: ["plugins"],
  async load() {
    return api.get("/api/plugins");
  },
  render(data) {
    const active = data.active || [];
    const loadErrors = data.load_errors || [];
    const failed = data.failed_packages || [];
    return `<div class="page" id="plugins-page">
      ${pageHeader({
        title: "Erweiterungen",
        sub: "Neue Erweiterungen als ZIP in den Plugin-Ordner legen oder hier hochladen. Sie werden automatisch geprüft und ohne Neustart angewendet.",
        actions: `<button class="btn btn--soft" id="rescan-plugins">${icon("refresh", 15)} Ordner jetzt prüfen</button>`
      })}

      <div class="grid grid--2">
        <div class="card">
          <div class="card-head">${icon("upload", 17)}<h3>Erweiterung hinzufügen</h3></div>
          <div class="card-body">
            <div class="field">
              <label for="plugin-file">Plugin-ZIP auswählen</label>
              <input class="input" type="file" id="plugin-file" accept=".zip,application/zip" />
              <div class="hint">Die Datei wird in den Plugin-Ordner gelegt, dort geprüft und sofort aktiviert. Maximal ${bytes(data.max_bytes)}.</div>
            </div>
            <div class="note" style="margin-top:10px">${icon("layers", 15)}
              <div>Neue Dateien im Ordner werden automatisch erkannt (alle ${Number(data.scan_seconds) || 2} s). Ein Neustart ist nicht nötig.</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">${icon("file", 17)}<h3>Plugin-Ordner</h3></div>
          <div class="card-body">
            <div class="small">Lege eine fertige <b>.zip</b>-Datei direkt in diesen Ordner:</div>
            <div class="mono small" id="plugin-folder" style="margin:8px 0;padding:8px 10px;border:1px solid var(--border);border-radius:8px;overflow-wrap:anywhere">${esc(data.folder || "")}</div>
            <div class="faint small">Aufbau: <span class="mono">plugin.json</span> im Wurzelverzeichnis, optional <span class="mono">server.js</span> für API-Routen und <span class="mono">client.js</span> für Seiten und Navigation. Details stehen in <span class="mono">README.md</span> und <span class="mono">BETRIEB.md</span>.</div>
            <div class="note note--warn" style="margin-top:10px">${icon("shield", 15)}
              <div>Erweiterungen sind vertrauenswürdiger Code. Nur Pakete aus eigener Quelle oder von bekannten Herausgebern hochladen. Jede Erweiterung erhält genau die im Manifest angegebene Berechtigung.</div>
            </div>
          </div>
        </div>
      </div>

      <div class="section-title" style="margin-top:16px">Aktive Erweiterungen <span class="faint tiny">${active.length}</span></div>
      ${active.length ? `<div class="grid" style="gap:10px">${active.map(pluginCard).join("")}</div>` : `<div class="card"><div class="empty"><p class="faint">Noch keine Erweiterungen installiert. Lade oben eine ZIP-Datei hoch oder lege sie im Plugin-Ordner ab.</p></div></div>`}

      ${loadErrors.length ? `<div class="section-title" style="margin-top:16px">Probleme beim Laden <span class="faint tiny">${loadErrors.length}</span></div>
        <div class="card"><div class="card-body card-body--flush"><div class="list">${loadErrors.map((entry) => `<div class="list-item"><div class="list-dot">${icon("alert", 16)}</div><div class="list-main"><div class="list-title mono small">${esc(entry.id)}</div><div class="list-sub">${esc(entry.error)}</div></div><button class="btn btn--sm btn--danger" data-remove-plugin="${esc(entry.id)}" data-plugin-name="${esc(entry.id)}">Entfernen</button></div>`).join("")}</div></div></div>` : ""}

      ${failed.length ? `<div class="row between" style="margin-top:16px;align-items:center"><div class="section-title">Abgelehnte Pakete <span class="faint tiny">${failed.length}</span></div><button class="btn btn--sm btn--ghost" id="clear-failed-plugins">Liste leeren</button></div>
        <div class="card"><div class="card-body card-body--flush"><div class="list">${failed.map(failedPackageRow).join("")}</div></div></div>` : ""}
    </div>`;
  },
  mount(root, data, ctx) {
    const upload = async (file) => {
      if (!file) return;
      const form = new FormData();
      form.append("file", file, file.name);
      try {
        const result = await api.upload("/api/plugins/upload", form);
        toast(`${result.action === "updated" ? "Erweiterung aktualisiert" : "Erweiterung aktiviert"}: ${result.plugin?.name || file.name}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
        ctx.refresh();
      }
    };
    const fileInput = root.querySelector("#plugin-file");
    fileInput?.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      await withBusy(fileInput, async () => {
        await upload(file);
        try {
          fileInput.value = "";
        } catch {
          /* file input may be disabled while busy */
        }
      });
    });
    root.querySelector("#rescan-plugins")?.addEventListener("click", async (event) => {
      await withBusy(event.currentTarget, async () => {
        try {
          const result = await api.post("/api/plugins/rescan", {});
          toast(`Ordner geprüft: ${result.installed?.length || 0} neu, ${result.failed?.length || 0} abgelehnt`);
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#clear-failed-plugins")?.addEventListener("click", async (event) => {
      await withBusy(event.currentTarget, async () => {
        try {
          await api.del("/api/plugins/failed");
          toast("Liste abgelehnter Pakete geleert");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelectorAll("[data-remove-plugin]").forEach((button) => button.addEventListener("click", async () => {
      const id = button.getAttribute("data-remove-plugin");
      const name = button.getAttribute("data-plugin-name") || id;
      const ok = await confirmDialog({
        title: "Erweiterung entfernen?",
        text: `„${name}“ wird samt API-Routen und gespeicherten Erweiterungsdaten entfernt. Die ZIP-Datei kannst du später erneut hochladen.`,
        confirmLabel: "Entfernen",
        danger: true
      });
      if (!ok) return;
      await withBusy(button, async () => {
        try {
          await api.del(`/api/plugins/${encodeURIComponent(id)}`);
          toast(`Erweiterung „${name}“ entfernt`);
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }));
  }
});
