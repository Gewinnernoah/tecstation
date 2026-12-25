import { api } from "../api.js";
import { pluginEntryPath } from "../app-plugins.js";
import { badge, bytes, confirmDialog, esc, fmtDateTime, icon, openModal, toast, withBusy } from "../ui.js";
import { pluginPermissionFor, pluginPermissionLabel } from "../../../shared/plugin-permissions.js";

const PERMISSION_TEXT = {
  authenticated: "Alle angemeldeten Benutzer",
  "settings.manage": "Einstellungen verwalten (standardmäßig Administration)",
  "inventory.view": "Inventar ansehen",
  "inventory.manage": "Inventar und Verbrauchsmaterial verwalten",
  "users.manage": "Benutzer verwalten"
};

function permissionLabel(permission) {
  return PERMISSION_TEXT[permission] || permission || "Administration";
}

function pluginAccessPermission(plugin) {
  return plugin.access_permission || pluginPermissionFor(plugin.id);
}

function permissionLine(plugin) {
  const accessKey = pluginAccessPermission(plugin);
  const accessLabel = plugin.access_permission_label || pluginPermissionLabel(plugin.name);
  const core = plugin.permission && plugin.permission !== "authenticated" ? plugin.permission : null;
  return `Berechtigung: ${esc(accessLabel)} <span class="mono">(${esc(accessKey)})</span>${
    core ? ` · zusätzlich Kernberechtigung ${esc(permissionLabel(core))} <span class="mono">(${esc(core)})</span>` : ""
  }${plugin.author ? ` · Autor/in: ${esc(plugin.author)}` : ""}`;
}

function docsButton(plugin) {
  const url = String(plugin.docs_url || "").trim();
  if (!url) {
    return `<button class="btn btn--sm btn--ghost" type="button" data-plugin-docs-info="${esc(plugin.id)}">${icon("book", 15)} Doku</button>`;
  }
  const external = /^https?:\/\//i.test(url);
  const github = /^https?:\/\/(?:www\.)?github\.com\//i.test(url);
  return `<a class="btn btn--sm btn--ghost" href="${esc(url)}" target="_blank" rel="${external ? "noopener noreferrer" : "noopener"}" data-plugin-docs="${esc(plugin.id)}">${icon("book", 15)} ${github ? "Doku (GitHub)" : "Doku"}</a>`;
}

function githubLink(url, label) {
  return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
}

function checksumHtml(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  return `SHA-256 <code class="tiny" style="overflow-wrap:anywhere">${esc(text)}</code>`;
}

function sourceHtml(plugin) {
  const source = plugin.source;
  const repository = String(source?.repository_url || plugin.repository_url || "").trim();
  if (!source && !repository) return "";
  const repoLabel = source?.repo || repository.replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, "");
  const installedParts = [];
  if (repository) installedParts.push(`GitHub: ${githubLink(repository, repoLabel || repository)}`);
  else installedParts.push(`GitHub: <span class="mono">${esc(source?.repo || "")}</span>`);
  if (source?.release_tag) {
    const label = source.release_url ? githubLink(source.release_url, source.release_tag) : esc(source.release_tag);
    installedParts.push(`Release ${label}${source.installed_version ? ` · v${esc(source.installed_version)}` : ""}`);
  }
  if (source?.asset) installedParts.push(`Datei <span class="mono">${esc(source.asset)}</span>`);
  if (source?.installed_sha256) installedParts.push(checksumHtml(source.installed_sha256));
  if (source?.approved_at) installedParts.push(`Freigegeben ${esc(fmtDateTime(source.approved_at))}`);
  if (source?.updated_at) installedParts.push(`Aktualisiert ${esc(fmtDateTime(source.updated_at))}`);
  if (source?.last_checked_at) installedParts.push(`Geprüft ${esc(fmtDateTime(source.last_checked_at))}`);
  let pending = "";
  if (source?.update_available) {
    const pendingParts = [];
    const target = source.latest_version ? `v${esc(source.latest_version)}` : esc(source.latest_tag || "neueres Release");
    if (source.latest_tag) {
      const tag = source.latest_release_url ? githubLink(source.latest_release_url, source.latest_tag) : esc(source.latest_tag);
      pendingParts.push(`Release ${tag}`);
    }
    if (source.latest_asset) pendingParts.push(`Datei <span class="mono">${esc(source.latest_asset)}</span>`);
    if (source.latest_digest) pendingParts.push(checksumHtml(source.latest_digest));
    pending = `<div class="note note--warn tiny" style="margin-top:6px;overflow-wrap:anywhere">${icon("shield", 14)}<div><b>Update verfügbar: ${target}.</b> Noch nicht installiert. Die Freigabe durch die Administration ist erforderlich.${pendingParts.length ? ` ${pendingParts.join(" · ")}` : ""}</div></div>`;
  }
  const error = source?.last_error
    ? `<div class="danger-text tiny" style="margin-top:4px;overflow-wrap:anywhere">Letzte Update-Prüfung: ${esc(source.last_error)}</div>`
    : "";
  return `<div class="faint tiny" style="margin-top:6px;overflow-wrap:anywhere">${installedParts.join(" · ")}</div>${pending}${error}`;
}

function updateBadge(plugin) {
  const source = plugin.source;
  if (!source) return "";
  if (source.update_available) {
    const target = source.latest_version || source.latest_tag || "neueres Release";
    return badge(`Update verfügbar: ${target}`, "warn");
  }
  if (source.last_error) return badge("Update-Prüfung fehlgeschlagen", "danger");
  return badge("GitHub-Quelle", "neutral");
}

function pluginCard(plugin) {
  const source = plugin.source;
  const target = source?.latest_version || source?.latest_tag || "neues Release";
  const updateButton = source?.update_available
    ? `<button class="btn btn--sm btn--primary" type="button" data-update-plugin="${esc(plugin.id)}" data-plugin-name="${esc(plugin.name)}" data-plugin-version="${esc(source.latest_version || "")}" data-plugin-tag="${esc(source.latest_tag || "")}" data-plugin-asset="${esc(source.latest_asset || "")}" data-plugin-digest="${esc(source.latest_digest || "")}">${icon("shield", 15)} Update auf ${esc(target)} freigeben</button>`
    : "";
  return `<div class="card plugin-card" data-plugin-card="${esc(plugin.id)}">
    <div class="card-body">
      <div class="row between" style="gap:12px;align-items:flex-start">
        <div class="grow">
          <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
            <b>${esc(plugin.name)}</b>
            ${badge(`v${plugin.version}`, "info")}
            ${badge("Automatisch aktiv", "ok")}
            ${updateBadge(plugin)}
            ${plugin.server_loaded ? badge("Server-API", "neutral") : ""}
            ${plugin.has_client ? badge("Oberfläche", "neutral") : ""}
          </div>
          <div class="faint small mono" style="margin-top:4px">${esc(plugin.id)}</div>
          ${plugin.description ? `<p class="small" style="margin:8px 0 0">${esc(plugin.description)}</p>` : ""}
          <div class="faint tiny" style="margin-top:6px">${permissionLine(plugin)} · Installiert ${esc(fmtDateTime(plugin.installed_at))}</div>
          ${sourceHtml(plugin)}
          ${(plugin.routes || []).length ? `<div class="faint tiny mono" style="margin-top:6px;overflow-wrap:anywhere">${plugin.routes.map((entry) => esc(entry)).join(" · ")}</div>` : ""}
        </div>
        <div class="btn-row">
          ${plugin.has_client ? `<a class="btn btn--sm btn--soft" href="#${esc(pluginEntryPath(plugin.id))}">Öffnen</a>` : ""}
          ${updateButton}
          ${docsButton(plugin)}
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

export async function loadPluginsTab() {
  return api.get("/api/plugins");
}

export function renderPluginsPanel(data) {
  const active = data.active || [];
  const loadErrors = data.load_errors || [];
  const failed = data.failed_packages || [];
  const updateMinutes = Number(data.update_check_minutes || 0);
  const updateHint = updateMinutes > 0
    ? `Erweiterungen mit GitHub-Quelle werden automatisch alle ${updateMinutes} Minuten auf neue Releases geprüft. Neue Versionen werden nie automatisch installiert: Jedes Update muss in der Liste unten ausdrücklich freigegeben werden. Ein Neustart ist nicht nötig.`
    : "Die automatische Update-Prüfung ist derzeit ausgeschaltet (TEC_PLUGIN_UPDATE_CHECK_MINUTES=0). Updates lassen sich hier oder per CLI prüfen und müssen danach ausdrücklich freigegeben werden.";
  return `<div id="plugins-page">
    <div class="card">
      <div class="card-head">${icon("download", 17)}<h3>Erweiterung per GitHub-Link installieren</h3></div>
      <div class="card-body">
        <div class="field">
          <label for="plugin-github-url">GitHub-Link zum Repository oder Release</label>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <input class="input grow" id="plugin-github-url" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://github.com/Gewinnernoah/tecstation-plugin-events" style="min-width:260px" />
            <button class="btn btn--primary" id="plugin-github-install" type="button">${icon("download", 16)} Installieren</button>
          </div>
          <div class="hint">Der Server liest das neueste Release (oder einen Link auf einen bestimmten Tag bzw. eine Release-ZIP), prüft die ZIP-Datei und aktiviert die Erweiterung. Eine erneute Installation derselben Erweiterung aktualisiert den Code und behält die gespeicherten Daten. Maximal ${bytes(data.max_bytes)}.</div>
        </div>
        <div class="note note--info" style="margin-top:10px">${icon("refresh", 15)}
          <div>${esc(updateHint)} Ohne Browser-Upload: Alternativ auf dem Server <span class="mono">bun run plugins -- install &lt;GitHub-Link&gt;</span> verwenden (Server vorher stoppen).</div>
        </div>
        <div class="note note--warn" style="margin-top:10px">${icon("shield", 15)}
          <div>Erweiterungen sind vertrauenswürdiger Code. Nur Releases aus eigener Quelle oder von bekannten Herausgebern installieren. Jede Erweiterung erhält eine eigene Berechtigung <span class="mono">plugin.&lt;id&gt;.use</span> und ist standardmäßig nur für die Administration sichtbar. Zugriff für weitere Konten wird unter <b>Benutzer &amp; Berechtigungen</b> in der Gruppe <b>Erweiterungen</b> vergeben.</div>
        </div>
      </div>
    </div>

    <div class="row between" style="margin-top:16px;align-items:center;gap:10px;flex-wrap:wrap">
      <div class="section-title" style="margin:0">Aktive Erweiterungen <span class="faint tiny">${active.length}</span></div>
      <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
        ${data.last_update_check_at ? `<span class="faint tiny">Letzte Prüfung ${esc(fmtDateTime(data.last_update_check_at))}</span>` : ""}
        <button class="btn btn--sm btn--soft" id="plugin-check-updates" type="button">${icon("refresh", 15)} Jetzt auf Updates prüfen</button>
      </div>
    </div>
    ${active.length ? `<div class="grid" style="gap:10px;margin-top:10px">${active.map(pluginCard).join("")}</div>` : `<div class="card" style="margin-top:10px"><div class="empty"><p class="faint">Noch keine Erweiterungen installiert. Installiere oben eine Erweiterung per GitHub-Link.</p></div></div>`}

    ${loadErrors.length ? `<div class="section-title" style="margin-top:16px">Probleme beim Laden <span class="faint tiny">${loadErrors.length}</span></div>
      <div class="card"><div class="card-body card-body--flush"><div class="list">${loadErrors.map((entry) => `<div class="list-item"><div class="list-dot">${icon("alert", 16)}</div><div class="list-main"><div class="list-title mono small">${esc(entry.id)}</div><div class="list-sub">${esc(entry.error)}</div></div><button class="btn btn--sm btn--danger" data-remove-plugin="${esc(entry.id)}" data-plugin-name="${esc(entry.id)}">Entfernen</button></div>`).join("")}</div></div></div>` : ""}

    ${failed.length ? `<div class="row between" style="margin-top:16px;align-items:center"><div class="section-title">Abgelehnte Pakete <span class="faint tiny">${failed.length}</span></div><button class="btn btn--sm btn--ghost" id="clear-failed-plugins">Liste leeren</button></div>
      <div class="card"><div class="card-body card-body--flush"><div class="list">${failed.map(failedPackageRow).join("")}</div></div></div>` : ""}
  </div>`;
}

function summarizeUpdateResults(results) {
  const list = Array.isArray(results) ? results : [];
  const available = list.filter((entry) => entry.status === "available");
  const updated = list.filter((entry) => entry.status === "updated");
  const errors = list.filter((entry) => entry.status === "error");
  if (available.length) {
    toast(`${available.length} Update${available.length === 1 ? "" : "s"} verfügbar: ${available.map((entry) => `${entry.id} ${entry.latest_version || entry.tag || ""}`.trim()).join(", ")}. Bitte in der Liste ausdrücklich freigeben.`);
  }
  if (updated.length) {
    toast(`${updated.length} Erweiterung${updated.length === 1 ? "" : "en"} aktualisiert: ${updated.map((entry) => `${entry.id} ${entry.to_version}`).join(", ")}`);
  }
  if (errors.length) {
    toast(`Update-Prüfung fehlgeschlagen: ${errors.map((entry) => `${entry.id} (${entry.error || "Fehler"})`).join("; ")}`, "error");
  }
  if (!available.length && !updated.length && !errors.length) toast("Alle Erweiterungen sind aktuell");
}

export function mountPluginsPanel(root, data, ctx) {
  const input = root.querySelector("#plugin-github-url");
  const installButton = root.querySelector("#plugin-github-install");
  const install = async () => {
    const url = String(input?.value || "").trim();
    if (!url) {
      toast("Bitte einen GitHub-Link angeben.", "warn");
      input?.focus();
      return;
    }
    await withBusy(installButton, async () => {
      try {
        const result = await api.post("/api/plugins/github", { url });
        toast(`${result.action === "updated" ? "Erweiterung aktualisiert" : "Erweiterung installiert"}: ${result.plugin?.name || result.release?.repo || url}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  };
  installButton?.addEventListener("click", install);
  input?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void install();
    }
  });

  root.querySelector("#plugin-check-updates")?.addEventListener("click", async (event) => {
    await withBusy(event.currentTarget, async () => {
      try {
        const result = await api.post("/api/plugins/check-updates", {});
        summarizeUpdateResults(result.results);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });

  root.querySelectorAll("[data-update-plugin]").forEach((button) => button.addEventListener("click", async () => {
    const id = button.getAttribute("data-update-plugin");
    const name = button.getAttribute("data-plugin-name") || id;
    const plugin = (data.active || []).find((entry) => entry.id === id);
    const source = plugin?.source || {};
    const tag = button.getAttribute("data-plugin-tag") || source.latest_tag || "";
    const asset = button.getAttribute("data-plugin-asset") || source.latest_asset || "";
    const digest = button.getAttribute("data-plugin-digest") || source.latest_digest || "";
    const targetVersion = button.getAttribute("data-plugin-version") || source.latest_version || tag || "neues Release";
    const sourceUrl = source.repository_url || plugin?.repository_url || source.repo || "GitHub";
    const ok = await confirmDialog({
      title: `Update für „${name}“ freigeben?`,
      text: `Quelle: ${sourceUrl}\nInstalliert: v${plugin?.version || "?"} → verfügbar: ${targetVersion}${tag ? ` (Release ${tag})` : ""}${asset ? ` · Datei ${asset}` : ""}${digest ? ` · ${digest}` : ""}\n\nMit der Freigabe wird das Paket heruntergeladen, die Prüfsumme kontrolliert und die Erweiterung sofort ersetzt.`,
      confirmLabel: "Update freigeben und installieren",
    });
    if (!ok) return;
    await withBusy(button, async () => {
      try {
        const result = await api.post(`/api/plugins/${encodeURIComponent(id)}/update`, {
          approve: true,
          tag,
          asset,
          digest,
        });
        const entry = result.result || {};
        if (entry.status === "updated") toast(`Erweiterung „${name}“ auf v${entry.to_version} aktualisiert`);
        else if (entry.status === "error") toast(`Update von „${name}“ fehlgeschlagen: ${entry.error || "Fehler"}`, "error");
        else toast(`Erweiterung „${name}“ ist aktuell`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
        ctx.refresh();
      }
    });
  }));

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
  root.querySelectorAll("[data-plugin-docs-info]").forEach((button) => button.addEventListener("click", () => {
    const id = button.getAttribute("data-plugin-docs-info");
    const plugin = (data.active || []).find((entry) => entry.id === id);
    if (!plugin) return;
    openModal({
      title: `Doku: ${plugin.name}`,
      size: "narrow",
      body: `<p class="faint small mono" style="margin:0 0 8px">${esc(plugin.id)} · v${esc(plugin.version)}</p>
        <p style="margin:0 0 8px">${esc(plugin.description || "Keine Beschreibung hinterlegt.")}</p>
        <p class="faint small" style="margin:0 0 10px">${permissionLine(plugin)}</p>
        <div class="note note--info">${icon("info", 15)}<div>Für diese Erweiterung ist keine Doku verlinkt. Lege eine <span class="mono">README.md</span> ins Paket oder trage in <span class="mono">plugin.json</span> ein Feld <span class="mono">docs</span> mit einer GitHub-URL ein.</div></div>`,
      footer: `<button class="btn btn--primary" data-close>Schließen</button>`
    });
  }));
  root.querySelectorAll("[data-remove-plugin]").forEach((button) => button.addEventListener("click", async () => {
    const id = button.getAttribute("data-remove-plugin");
    const name = button.getAttribute("data-plugin-name") || id;
    const ok = await confirmDialog({
      title: "Erweiterung entfernen?",
      text: `„${name}“ wird samt API-Routen und gespeicherten Erweiterungsdaten entfernt. Die Erweiterung kannst du später erneut per GitHub-Link installieren.`,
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
