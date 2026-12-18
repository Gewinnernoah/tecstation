import { api } from "../api.js";
import { page } from "../router.js";
import { badge, confirmDialog, esc, icon, toast } from "../ui.js";
import { pageHeader, printLabels } from "./shared.js";

var ENTITIES = [
  {
    key: "Geräte",
    label: "Geräte",
    icon: "laptop",
    permission: "inventory.manage",
    description: "Laptops, Tablets, Projektoren und alle anderen ausleihbaren Geräte.",
    detail: "Inventarnummer, Zustand, Lagerort und QR-Etiketten."
  },
  {
    key: "rooms",
    label: "Räume",
    icon: "map",
    permission: "monitoring.manage",
    description: "Unterrichtsräume, Labore, Büros und ihre technische Ausstattung.",
    detail: "Gebäude, Etage, Sitzplätze, Gateway und installierte Technik."
  },
  {
    key: "users",
    label: "Benutzer",
    icon: "users",
    permission: "users.manage",
    description: "Lehrkräfte, Mitarbeitende und Administration.",
    detail: "Temporäre Passwörter werden erzeugt und einmalig angezeigt."
  },
  {
    key: "consumables",
    label: "Verbrauchsmaterial",
    icon: "toolbox",
    permission: "inventory.manage",
    description: "Klebeband, Batterien, Kabel und andere Bestandsartikel.",
    detail: "Anfangsbestand, Nachbestellgrenzen, Lieferant und Lagerort."
  }
];
var STEPS = [
  ["upload", "Daten wählen"],
  ["mapping", "Felder zuordnen"],
  ["review", "Prüfen"],
  ["done", "Importieren"]
];
var wizard = null;
function freshWizard() {
  return {
    step: "upload",
    entity: "Geräte",
    analysis: null,
    token: null,
    mapping: {},
    report: null,
    result: null,
    filter: "all",
    allowPartial: false,
    openLabels: true,
    busy: false,
    error: ""
  };
}
function ensureWizard() {
  if (!wizard)
    wizard = freshWizard();
}
function canUse(ctx, entity) {
  return ctx.has(entity.permission);
}
function entityDef(key) {
  return ENTITIES.find((entity) => entity.key === key) || ENTITIES[0];
}
function stepIndex(step) {
  return STEPS.findIndex(([key]) => key === step);
}
function renderSteps(step) {
  const current = stepIndex(step);
  return `<div class="import-steps">${STEPS.map(([key, label], index) => `<div class="import-step ${index === current ? "is-current" : ""} ${index < current ? "is-done" : ""}">
      <span class="import-step-number">${index < current ? icon("check", 13) : index + 1}</span>
      <span>${esc(label)}</span>
    </div>`).join("")}</div>`;
}
function templateLink(entity) {
  return `/api/imports/template/${encodeURIComponent(entity)}`;
}
function renderUpload(ctx) {
  const selected = entityDef(wizard.entity);
  return `<div class="import-intro">
      <div class="import-intro-icon">${icon("upload", 26)}</div>
      <div><h3>Bestehende Daten in TEC Station übernehmen</h3>
        <p>Wählen Sie einen Datentyp, laden Sie die Vorlage herunter und laden Sie dann eine CSV-Datei hoch. Erst nach Prüfung der Validierungsergebnisse werden Daten geschrieben.</p></div>
    </div>
    <div class="import-choices">${ENTITIES.map((entity) => {
    const allowed = canUse(ctx, entity);
    return `<button type="button" class="import-choice ${wizard.entity === entity.key ? "is-active" : ""} ${allowed ? "" : "is-disabled"}"
        data-entity="${entity.key}" ${allowed ? "" : "disabled"}>
        <span class="import-choice-icon">${icon(entity.icon, 20)}</span>
        <span class="import-choice-main"><b>${esc(entity.label)}</b><span>${esc(entity.description)}</span>
          <small>${esc(entity.detail)}</small></span>
        ${wizard.entity === entity.key ? `<span class="import-choice-check">${icon("check", 15)}</span>` : ""}
      </button>`;
  }).join("")}</div>
    <div class="import-upload-row">
      <div class="import-drop" id="import-drop" tabindex="0" role="button" aria-label="CSV-Datei auswählen">
        <input type="file" id="import-file" accept=".csv,.txt,text/csv,text/plain" hidden />
        <span class="import-drop-icon">${icon("file", 24)}</span>
        <b>${wizard.busy ? "CSV wird gelesen…" : "CSV hier ablegen oder Datei auswählen"}</b>
        <span class="hint">UTF-8, Komma- oder Semikolon-getrennt · bis 3 MB · ${selected.key === "users" ? "100" : "1.000"} Zeilen</span>
        <button class="btn btn--primary btn--sm" type="button" id="import-pick" ${wizard.busy ? "disabled" : ""}>${icon("upload", 14)} CSV auswählen</button>
      </div>
      <div class="import-template">
        <div class="section-title">Vorlage für ${esc(selected.label)}</div>
        <p class="muted small">Verwenden Sie diese Datei als Ausgangspunkt. Sie können Spalten umbenennen oder neu anordnen – im nächsten Schritt ordnen Sie sie zu.</p>
        <a class="btn btn--soft btn--sm" href="${templateLink(wizard.entity)}" download>${icon("download", 14)} CSV-Vorlage herunterladen</a>
        <div class="divider"></div>
        <div class="tiny faint">Sie benötigen ein Beispiel? Die Vorlage enthält eine Musterzeile. Löschen Sie diese, bevor Sie Ihre echten Daten importieren.</div>
      </div>
    </div>
    ${wizard.error ? `<div class="note note--danger">${icon("alert", 15)}<div>${esc(wizard.error)}</div></div>` : ""}
    <div id="import-batches" class="mt-2"></div>`;
}
function sampleFor(fieldKey) {
  const column = wizard.mapping[fieldKey];
  if (!column)
    return "";
  const index = (wizard.analysis?.columns || []).indexOf(column);
  return index >= 0 ? wizard.analysis?.sample_rows?.[0]?.[index] || "" : "";
}
function renderMapping() {
  const analysis = wizard.analysis;
  const fields = analysis.fields || [];
  return `<div class="import-filebar">
      <div class="import-file-icon">${icon("file", 18)}</div>
      <div class="grow"><b>${esc(analysis.file_name)}</b>
        <div class="faint tiny">${analysis.row_count} Zeile${analysis.row_count === 1 ? "" : "n"} · ${analysis.columns.length} Spalten · getrennt durch „${esc(analysis.delimiter)}“</div></div>
      <span class="badge badge--info">${esc(analysis.entity_label)}</span>
    </div>
    <div class="row between mb-2">
      <div><div class="section-title" style="margin-bottom:3px">Spalten zuordnen</div>
        <div class="hint">Pflichtfelder sind markiert. Nicht zugeordnete optionale Felder verwenden ihre Standardwerte.</div></div>
      <button class="btn btn--sm btn--ghost" type="button" id="import-auto-map">${icon("refresh", 14)} Automatisch zuordnen</button>
    </div>
    <div class="import-map">
      <div class="import-map-head"><span>Feld</span><span>CSV-Spalte</span><span>Erster Wert</span></div>
      ${fields.map((field) => {
    const value = wizard.mapping[field.key] || "";
    const missing = field.required && !value;
    return `<div class="import-map-row ${missing ? "is-missing" : ""}" data-required="${field.required ? "1" : "0"}">
          <div><b>${esc(field.label)}${field.required ? `<span class="required"> *</span>` : ""}</b>
            ${field.hint ? `<div class="hint">${esc(field.hint)}</div>` : ""}</div>
          <select class="select" data-map-field="${esc(field.key)}">
            <option value="">— nicht importiert —</option>
            ${analysis.columns.map((column) => `<option value="${esc(column)}" ${column === value ? "selected" : ""}>${esc(column)}</option>`).join("")}
          </select>
          <div class="import-sample ${value ? "" : "faint"}">${value ? esc(sampleFor(field.key) || "(leer)") : "—"}</div>
        </div>`;
  }).join("")}
    </div>
    ${wizard.error ? `<div class="note note--danger mt-2">${icon("alert", 15)}<div>${esc(wizard.error)}</div></div>` : ""}
    <div class="import-actions">
      <button class="btn" type="button" id="import-back-upload">${icon("arrow-left", 14)} Zurück</button>
      <span class="grow"></span>
      <a class="btn btn--ghost btn--sm" href="${templateLink(wizard.entity)}" download>${icon("download", 14)} Vorlage</a>
      <button class="btn btn--primary" type="button" id="import-preview" ${wizard.busy ? "disabled" : ""}>${wizard.busy ? "Wird geprüft…" : "Zeilen prüfen"} ${icon("arrow-right", 15)}</button>
    </div>`;
}
function rowTitle(row) {
  const values = row.values || {};
  if (wizard.entity === "users") {
    return `<div class="cell-main">${esc(values.display_name || "—")}</div><div class="cell-sub mono">@${esc(values.username || "—")}${values.email ? ` · ${esc(values.email)}` : ""}</div>`;
  }
  if (wizard.entity === "rooms") {
    return `<div class="cell-main">${esc(values.name || "—")}</div><div class="cell-sub">${esc([values.building, values.floor].filter(Boolean).join(" · ") || "Ohne Gebäude")}${values.seats != null ? ` · ${values.seats} Plätze` : ""}</div>`;
  }
  if (wizard.entity === "devices") {
    return `<div class="cell-main">${esc(values.name || "—")}</div><div class="cell-sub">${esc(values.category || "—")} · <span class="mono">${esc(values.inv_no || "automatische Nummer")}</span>${values.storage_label ? ` · ${esc(values.storage_label)}` : ""}</div>`;
  }
  return `<div class="cell-main">${esc(values.name || "—")}</div><div class="cell-sub">${esc(values.category || "—")} · ${esc(String(values.qty ?? 0))} ${esc(values.unit || "Stück")}</div>`;
}
function rowIssues(row) {
  const lines = [];
  if (row.duplicate)
    lines.push(row.duplicate.reason);
  for (const issue of row.issues || [])
    lines.push(issue.message);
  for (const warning of row.warnings || [])
    lines.push(warning);
  if (!lines.length)
    return `<span class="faint tiny">Bereit zum Importieren</span>`;
  return lines.map((line) => `<div class="import-row-note ${row.issues?.length || row.duplicate ? "is-problem" : "is-warning"}">${esc(line)}</div>`).join("");
}
function renderReview() {
  const report = wizard.report;
  const summary = report.summary;
  const filters = [
    ["all", "Alle", report.rows.length],
    ["ready", "Bereit", summary.ready],
    ["duplicate", "Duplikate", summary.duplicates],
    ["error", "Fehler", summary.errors]
  ];
  const rows = report.rows.filter((row) => wizard.filter === "all" || row.status === wizard.filter);
  const blocked = summary.errors > 0 && !wizard.allowPartial;
  return `<div class="import-summary">
      <div class="card stat"><div class="stat-label">Gefundene Zeilen</div><div class="stat-value">${summary.total}</div><div class="stat-foot">aus ${esc(wizard.analysis.file_name)}</div></div>
      <div class="card stat stat--ok"><div class="stat-label">Bereit</div><div class="stat-value">${summary.ready}</div><div class="stat-foot">werden angelegt</div></div>
      <div class="card stat stat--warn"><div class="stat-label">Duplikate</div><div class="stat-value">${summary.duplicates}</div><div class="stat-foot">werden übersprungen</div></div>
      <div class="card stat ${summary.errors ? "stat--crit" : ""}"><div class="stat-label">Fehler</div><div class="stat-value">${summary.errors}</div><div class="stat-foot">benötigen Aufmerksamkeit</div></div>
    </div>
    <div class="row between mb-2" style="align-items:flex-start">
      <div><div class="section-title" style="margin-bottom:3px">Vorschau</div>
        <div class="hint">Es wurde noch nichts gespeichert. Duplikate werden mit vorhandenen Datensätzen und früheren Zeilen dieser Datei abgeglichen.</div></div>
      <div class="segmented">${filters.map(([key, label, count]) => `<button type="button" class="${wizard.filter === key ? "active" : ""}" data-import-filter="${key}">${label} <span class="faint">${count}</span></button>`).join("")}</div>
    </div>
    <div class="card card--soft import-table-card"><div class="table-wrap"><table class="table import-table">
      <thead><tr><th style="width:56px">Zeile</th><th style="width:92px">Status</th><th>Datensatz</th><th>Prüfungen</th></tr></thead>
      <tbody>${rows.length ? rows.map((row) => `<tr>
        <td class="mono faint">${row.line}</td>
        <td>${row.status === "ready" ? badge("bereit", "ok") : row.status === "duplicate" ? badge("Duplikat", "warn") : badge("Fehler", "crit")}</td>
        <td>${rowTitle(row)}</td>
        <td>${rowIssues(row)}</td>
      </tr>`).join("") : `<tr><td colspan="4"><div class="empty" style="padding:28px"><p class="faint">Keine Zeilen passen zu diesem Filter.</p></div></td></tr>`}</tbody>
    </table></div></div>
    ${summary.errors ? `<div class="note ${wizard.allowPartial ? "note--warn" : "note--danger"} mt-2">${icon("alert", 15)}<div>
      <b>${summary.errors} Zeile${summary.errors === 1 ? "" : "n"} können nicht importiert werden.</b>
      ${blocked ? " Korrigieren Sie die markierten Felder oder bestätigen Sie unten, dass nur gültige Zeilen importiert werden." : " Diese Zeilen werden übersprungen; gültige Zeilen werden dennoch importiert."}
      <label class="check mt-2"><input type="checkbox" id="import-allow-partial" ${wizard.allowPartial ? "checked" : ""} />
        <span><b>Nur gültige Zeilen importieren</b><small>Zeilen mit Fehlern werden nicht in TEC Station übernommen.</small></span></label>
    </div></div>` : ""}
    <div class="import-actions">
      <button class="btn" type="button" id="import-back-map">${icon("arrow-left", 14)} Zurück zur Zuordnung</button>
      <span class="grow"></span>
      ${wizard.entity === "devices" ? `<label class="check import-inline-check"><input type="checkbox" id="import-open-labels" ${wizard.openLabels ? "checked" : ""} /><span>QR-Etiketten nach dem Import öffnen</span></label>` : ""}
      <button class="btn btn--primary" type="button" id="import-commit" ${blocked || summary.ready === 0 || wizard.busy ? "disabled" : ""}>
        ${wizard.busy ? "Wird importiert…" : `Importieren: ${summary.ready} Zeile${summary.ready === 1 ? "" : "n"}`} ${icon("check", 15)}
      </button>
    </div>
    ${wizard.error ? `<div class="note note--danger mt-2">${icon("alert", 15)}<div>${esc(wizard.error)}</div></div>` : ""}`;
}
function credentialsCsv(credentials) {
  const escape = (value) => {
    const text = String(value ?? "");
    return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return "\uFEFF" + ["username;display_name;temporary_password", ...credentials.map((row) => [row.username, row.display_name, row.password].map(escape).join(";"))].join(`\r
`);
}
function renderDone(ctx) {
  const result = wizard.result;
  const credentials = result.credentials || [];
  return `<div class="import-done">
      <div class="import-done-icon">${icon("check", 28)}</div>
      <div><h3>${result.created} ${esc(result.entity_label)} importiert</h3>
        <p>${result.skipped ? `${result.skipped} Zeile${result.skipped === 1 ? "" : "n"} als Duplikat oder ungültig übersprungen. ` : ""}Der Import ist im Audit-Protokoll vermerkt.</p></div>
    </div>
    ${credentials.length ? `<div class="note note--warn mt-2">${icon("key", 16)}<div>
      <b>Temporäre Passwörter – einmalig angezeigt.</b>
      Jede Person muss ihr Passwort bei der ersten Anmeldung ändern. Kopieren oder laden Sie diese Zugangsdaten jetzt herunter; TEC Station speichert die Klartextpasswörter nicht.
      <div class="table-wrap mt-2" style="border:1px solid var(--border);border-radius:10px"><table class="table table-compact">
        <thead><tr><th>Benutzername</th><th>Name</th><th>Temporäres Passwort</th></tr></thead>
        <tbody>${credentials.map((row) => `<tr><td class="mono">${esc(row.username)}</td><td>${esc(row.display_name)}</td><td class="mono">${esc(row.password)}</td></tr>`).join("")}</tbody>
      </table></div>
      <button class="btn btn--sm btn--soft mt-2" type="button" id="import-download-credentials">${icon("download", 14)} Zugangsdaten als CSV herunterladen</button>
    </div></div>` : ""}
    ${result.item_ids?.length ? `<div class="note note--info mt-2">${icon("tag", 15)}<div><b>${result.item_ids.length} QR-Etikett${result.item_ids.length === 1 ? "" : "en"} bereit.</b>
      Die Codes wurden aus den endgültigen Inventarnummern erzeugt. Drucken Sie sie jetzt oder später im Inventar.</div>
      <button class="btn btn--sm btn--soft mt-1" type="button" id="import-print-labels">${icon("printer", 14)} QR-Etiketten drucken</button></div>` : ""}
    <div class="import-actions">
      <button class="btn" type="button" id="import-again">${icon("plus", 14)} Weitere Datei importieren</button>
      ${result.batch_id ? `<button class="btn btn--soft" type="button" id="import-undo">${icon("undo", 14)} Import rückgängig machen</button>` : ""}
      <span class="grow"></span>
      ${ctx.has("audit.view") ? `<a class="btn btn--soft" href="#/admin/audit?action=import">${icon("list", 14)} Audit-Protokoll ansehen</a>` : ""}
      <a class="btn btn--primary" href="${result.entity === "users" ? "#/admin/users" : result.entity === "rooms" ? "#/rooms" : result.entity === "consumables" ? "#/inventory?tab=consumables" : "#/inventory"}">Öffnen ${esc(result.entity_label)} ${icon("arrow-right", 14)}</a>
    </div>`;
}
function renderWizard(ctx) {
  return `<div class="page import-page">
    ${pageHeader({
    title: "Datenimport",
    sub: "Bestehendes Inventar, Personen und Räume mit einer geprüften CSV-Datei in TEC Station übernehmen.",
    actions: wizard.step !== "upload" ? `<button class="btn btn--ghost btn--sm" type="button" id="import-reset">${icon("refresh", 14)} Neu beginnen</button>` : ""
  })}
    ${renderSteps(wizard.step)}
    <div class="card"><div class="card-body">
      ${wizard.step === "upload" ? renderUpload(ctx) : wizard.step === "mapping" ? renderMapping() : wizard.step === "review" ? renderReview() : renderDone(ctx)}
    </div></div>
  </div>`;
}
function paint(root, ctx) {
  const scroll = window.scrollY;
  root.innerHTML = renderWizard(ctx);
  bind(root, ctx);
  window.scrollTo({ top: scroll });
}
async function analyzeFile(root, ctx, file) {
  if (!file)
    return;
  wizard.busy = true;
  wizard.error = "";
  paint(root, ctx);
  try {
    const form = new FormData;
    form.append("entity", wizard.entity);
    form.append("file", file);
    const analysis = await api.upload("/api/imports/analyze", form);
    wizard.analysis = analysis;
    wizard.token = analysis.token;
    wizard.mapping = { ...analysis.suggested_mapping || {} };
    wizard.report = null;
    wizard.step = "mapping";
  } catch (err) {
    wizard.error = err.message;
  } finally {
    wizard.busy = false;
    paint(root, ctx);
  }
}
async function previewImport(root, ctx) {
  const fields = wizard.analysis?.fields || [];
  const missing = fields.filter((field) => field.required && !wizard.mapping[field.key]);
  if (missing.length) {
    wizard.error = `Bitte die Pflichtfelder zuordnen: ${missing.map((field) => field.label).join(", ")}.`;
    paint(root, ctx);
    return;
  }
  wizard.busy = true;
  wizard.error = "";
  paint(root, ctx);
  try {
    const report = await api.post("/api/imports/preview", { token: wizard.token, mapping: wizard.mapping });
    wizard.report = report;
    wizard.filter = "all";
    wizard.allowPartial = false;
    wizard.step = "review";
  } catch (err) {
    wizard.error = err.message;
  } finally {
    wizard.busy = false;
    paint(root, ctx);
  }
}
async function commitImport(root, ctx) {
  if (!wizard.report)
    return;
  wizard.busy = true;
  wizard.error = "";
  paint(root, ctx);
  try {
    const result = await api.post("/api/imports/commit", {
      token: wizard.token,
      mapping: wizard.mapping,
      allow_partial: wizard.allowPartial
    });
    wizard.result = result;
    wizard.step = "done";
    wizard.busy = false;
    paint(root, ctx);
    if (wizard.openLabels && result.item_ids?.length) {
      printLabels(result.item_ids);
    }
  } catch (err) {
    wizard.busy = false;
    wizard.error = err.message;
    paint(root, ctx);
  }
}
function downloadCredentials() {
  const credentials = wizard.result?.credentials || [];
  if (!credentials.length)
    return;
  const blob = new Blob([credentialsCsv(credentials)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `tecstation-${wizard.entity}-credentials.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function loadBatches(root, ctx) {
  const mount = root.querySelector("#import-batches");
  if (!mount) return;
  try {
    const data = await api.get("/api/imports/batches");
    const batches = data.batches || [];
    if (!batches.length) {
      mount.innerHTML = "";
      return;
    }
    mount.innerHTML = `<div class="card card--soft"><div class="card-head">${icon("history", 15)}<h3>Letzte Importe</h3><span class="grow"></span><span class="faint tiny">Rückgängig machen entfernt die importierten Datensätze, sofern sie noch nicht verwendet werden.</span></div>
      <div class="card-body card-body--flush"><div class="table-wrap"><table class="table table-compact">
        <thead><tr><th>Wann</th><th>Datei</th><th>Typ</th><th>Ergebnis</th><th>Status</th><th></th></tr></thead>
        <tbody>${batches.map((batch) => `<tr>
          <td class="cell-sub">${esc(new Date(batch.created_at).toLocaleString("de-DE"))}</td>
          <td><div class="cell-main">${esc(batch.filename || "—")}</div><div class="cell-sub">${esc(batch.user_name || "")}</div></td>
          <td><span class="chip">${esc(batch.entity_label)}</span></td>
          <td class="small">${batch.summary ? `${batch.summary.created ?? 0} importiert${batch.summary.skipped ? `, ${batch.summary.skipped} übersprungen` : ""}` : "—"}</td>
          <td>${batch.status === "undone" ? badge("rückgängig", "neutral") : badge("importiert", "ok")}</td>
          <td class="right">${batch.status !== "undone" ? `<button class="btn btn--sm btn--ghost" type="button" data-undo-batch="${esc(batch.id)}">${icon("undo", 13)} Rückgängig</button>` : `<span class="faint tiny">${batch.undone_at ? esc(new Date(batch.undone_at).toLocaleDateString("de-DE")) : ""}</span>`}</td>
        </tr>`).join("")}</tbody></table></div></div></div>`;
    mount.querySelectorAll("[data-undo-batch]").forEach((button) => button.addEventListener("click", async () => {
      const batch = batches.find((entry) => entry.id === button.getAttribute("data-undo-batch"));
      const ok = await confirmDialog({
        title: "Import rückgängig machen?",
        text: `Die mit „${batch?.filename || "CSV"}“ importierten Datensätze werden entfernt. Bereits verwendete Geräte oder Personen werden nicht gelöscht.`,
        confirmLabel: "Rückgängig machen",
        danger: true
      });
      if (!ok) return;
      try {
        const result = await api.post(`/api/imports/batches/${batch.id}/undo`, {});
        toast(`${result.removed} importierte Datensätze entfernt`);
        if (wizard.result?.batch_id === batch.id) wizard = freshWizard();
        paint(root, ctx);
      } catch (err) {
        toast(err.message, "error");
      }
    }));
  } catch {
    mount.innerHTML = "";
  }
}

function bind(root, ctx) {
  void loadBatches(root, ctx);
  root.querySelector("#import-reset")?.addEventListener("click", () => {
    wizard = freshWizard();
    paint(root, ctx);
  });
  root.querySelectorAll("[data-entity]").forEach((button) => {
    button.addEventListener("click", () => {
      if (wizard.busy || button.disabled)
        return;
      wizard.entity = button.getAttribute("data-entity");
      wizard.error = "";
      paint(root, ctx);
    });
  });
  const fileInput = root.querySelector("#import-file");
  const drop = root.querySelector("#import-drop");
  root.querySelector("#import-pick")?.addEventListener("click", (event) => {
    event.stopPropagation();
    fileInput?.click();
  });
  drop?.addEventListener("click", (event) => {
    if (event.target.closest("#import-pick"))
      return;
    fileInput?.click();
  });
  drop?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInput?.click();
    }
  });
  fileInput?.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (file)
      analyzeFile(root, ctx, file);
  });
  if (drop) {
    ["dragenter", "dragover"].forEach((name) => drop.addEventListener(name, (event) => {
      event.preventDefault();
      drop.classList.add("is-dragging");
    }));
    ["dragleave", "drop"].forEach((name) => drop.addEventListener(name, (event) => {
      event.preventDefault();
      drop.classList.remove("is-dragging");
    }));
    drop.addEventListener("drop", (event) => {
      const file = event.dataTransfer?.files?.[0];
      if (file)
        analyzeFile(root, ctx, file);
    });
  }
  root.querySelectorAll("[data-map-field]").forEach((select) => {
    select.addEventListener("change", () => {
      const key = select.getAttribute("data-map-field");
      if (select.value)
        wizard.mapping[key] = select.value;
      else
        delete wizard.mapping[key];
      const row = select.closest(".import-map-row");
      row?.classList.toggle("is-missing", row?.getAttribute("data-required") === "1" && !select.value);
      const sample = row?.querySelector(".import-sample");
      if (sample) {
        const analysis = wizard.analysis;
        const index = (analysis?.columns || []).indexOf(select.value);
        sample.textContent = select.value ? analysis?.sample_rows?.[0]?.[index] || "(empty)" : "—";
        sample.classList.toggle("faint", !select.value);
      }
    });
  });
  root.querySelector("#import-auto-map")?.addEventListener("click", () => {
    wizard.mapping = { ...wizard.analysis?.suggested_mapping || {} };
    wizard.error = "";
    paint(root, ctx);
  });
  root.querySelector("#import-back-upload")?.addEventListener("click", () => {
    wizard.step = "upload";
    wizard.error = "";
    paint(root, ctx);
  });
  root.querySelector("#import-preview")?.addEventListener("click", () => void previewImport(root, ctx));
  root.querySelector("#import-back-map")?.addEventListener("click", () => {
    wizard.step = "mapping";
    wizard.error = "";
    paint(root, ctx);
  });
  root.querySelectorAll("[data-import-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      wizard.filter = button.getAttribute("data-import-filter");
      paint(root, ctx);
    });
  });
  root.querySelector("#import-allow-partial")?.addEventListener("change", (event) => {
    wizard.allowPartial = event.target.checked;
    paint(root, ctx);
  });
  root.querySelector("#import-open-labels")?.addEventListener("change", (event) => {
    wizard.openLabels = event.target.checked;
  });
  root.querySelector("#import-commit")?.addEventListener("click", () => void commitImport(root, ctx));
  root.querySelector("#import-again")?.addEventListener("click", () => {
    wizard = freshWizard();
    paint(root, ctx);
  });
  root.querySelector("#import-undo")?.addEventListener("click", async (event) => {
    const batchId = wizard.result?.batch_id;
    if (!batchId) return;
    const ok = await confirmDialog({
      title: "Import rückgängig machen?",
      text: "Die gerade importierten Datensätze werden entfernt, sofern sie noch nicht verwendet werden.",
      confirmLabel: "Rückgängig machen",
      danger: true
    });
    if (!ok) return;
    try {
      const result = await api.post(`/api/imports/batches/${batchId}/undo`, {});
      toast(`${result.removed} importierte Datensätze entfernt`);
      wizard = freshWizard();
      paint(root, ctx);
    } catch (err) {
      toast(err.message, "error");
    }
  });
  root.querySelector("#import-download-credentials")?.addEventListener("click", downloadCredentials);
  root.querySelector("#import-print-labels")?.addEventListener("click", () => {
    if (wizard.result?.item_ids?.length)
      printLabels(wizard.result.item_ids);
  });
}
page("/admin/import", {
  permissionAny: ["users.manage", "inventory.manage", "monitoring.manage"],
  title: "Datenimport",
  render(data, ctx) {
    ensureWizard();
    return renderWizard(ctx);
  },
  mount(root, data, ctx) {
    bind(root, ctx);
  }
});

export { ENTITIES, STEPS, analyzeFile, bind, canUse, commitImport, credentialsCsv, downloadCredentials, ensureWizard, entityDef, freshWizard, loadBatches, paint, previewImport, renderDone, renderMapping, renderReview, renderSteps, renderUpload, renderWizard, rowIssues, rowTitle, sampleFor, stepIndex, templateLink, wizard };
