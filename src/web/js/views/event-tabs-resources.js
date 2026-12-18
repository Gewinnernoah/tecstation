import { badge, bytes, esc, fmtDate, fmtDateTime, icon, itemStatusBadge } from "../ui.js";
import { MATERIAL_AREA_LABELS } from "../../../shared/domain.js";
import { euro, itemOptions, loanBadge } from "./event-shared.js";

function renderTech(event, data, ctx, canManage) {
  const equipment = event.equipment || [];
  const canViewInventory = ctx.has("inventory.view");
  const canViewLoans = ctx.has("lending.request");
  const canReturnLoans = ctx.has("lending.return");
  const available = (data.items || []).filter((item) => !equipment.some((entry) => entry.item_id === item.id));
  return `<div class="widgets mt-2">
    <div class="card w-8"><div class="card-head">${icon("box", 17)}<h3>Technikplan</h3><span class="grow"></span><span class="faint tiny">${equipment.length} Geräte</span></div><div class="card-body">
      ${equipment.length ? `<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Gerät</th><th>Inventar</th><th>Kategorie</th><th>Status</th><th></th></tr></thead><tbody>${equipment.map((entry) => `<tr><td>${canViewInventory ? `<a class="table-link" href="#/inventory/${esc(entry.item_id)}">${esc(entry.name)}</a>` : esc(entry.name)}</td><td class="mono cell-sub">${esc(entry.inv_no)}</td><td class="cell-sub">${esc(entry.category)}</td><td>${entry.issue ? badge("prüfen", "crit") : itemStatusBadge(entry.status)}</td><td class="right">${canManage ? `<button class="btn btn--sm btn--ghost" data-remove-eq="${esc(entry.id)}">${icon("x", 12)}</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="faint small">Noch keine Geräte im Technikplan.</p>`}
      ${canManage ? `<div class="row mt-2" style="gap:8px"><select class="select grow" id="eq-item">${itemOptions(available)}</select><button class="btn btn--sm btn--soft" id="eq-add">${icon("plus", 13)} Gerät hinzufügen</button></div>` : ""}
      ${equipment.some((entry) => entry.issue) ? `<div class="note note--warn mt-2">${icon("alert", 15)}<div>Mindestens ein Gerät ist defekt, in Wartung oder im Technikzeitraum bereits reserviert. Bitte Konflikt vor der Reservierung lösen.</div></div>` : ""}
    </div></div>
    <div class="card w-4"><div class="card-head">${icon("calendar", 17)}<h3>Reservierung</h3></div><div class="card-body">
      ${event.loan ? `<div class="row between"><b>${esc(event.loan.code)}</b>${loanBadge(event.loan.status)}</div><div class="faint tiny mt-1">${event.loan.item_count} Geräte · ${esc(fmtDateTime(event.loan.starts_at))}–${esc(fmtDateTime(event.loan.due_at))}</div>${canViewLoans ? `<a class="btn btn--sm btn--soft mt-2" href="#/loans/${esc(event.loan.id)}">${icon("external", 13)} Ausleihe öffnen</a>` : ""}${canReturnLoans && ["issued", "overdue"].includes(event.loan.status) ? `<button class="btn btn--sm btn--primary mt-1" id="return-event-loan">${icon("refresh", 13)} Rückgabe starten</button>` : ""}` : `<p class="faint small">Noch keine Technikreservierung.</p>`}
      ${!event.loan && canManage ? `<button class="btn btn--primary btn--block mt-2" id="reserve-event" ${equipment.length ? "" : "disabled"}>${icon("calendar", 15)} Technik reservieren</button><div class="hint mt-1">Reserviert alle Geräte für Aufbau bis Abbau und prüft Konflikte automatisch.</div>` : ""}
      ${event.loan ? `<div class="hint mt-2">Die Rückgabe erfolgt über die Ausleihe. Danach kann die Veranstaltung abgeschlossen werden.</div>` : ""}
    </div></div>
  </div>`;
}

function renderMaterials(event, data, ctx, canManage) {
  const groups = Object.keys(MATERIAL_AREA_LABELS).map((area) => [area, (event.materials || []).filter((material) => material.area === area)]).filter(([, items]) => items.length);
  return `<div class="card mt-2"><div class="card-head">${icon("layers", 17)}<h3>Materiallisten</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-material">${icon("plus", 14)} Material</button>` : ""}</div><div class="card-body">
    ${groups.length ? `<div class="grid grid--2">${groups.map(([area, items]) => `<div><div class="section-title">${esc(MATERIAL_AREA_LABELS[area])}</div><div class="col" style="gap:5px">${items.map((material) => `<div class="row between" style="border:1px solid var(--border);border-radius:7px;padding:7px 9px"><div><b class="small">${esc(material.name)}</b><div class="faint tiny">${material.item_id ? `Inventar: ${esc(material.inv_no || "")}` : esc(material.notes || "")}</div></div><div class="row" style="gap:5px"><span class="chip">${material.qty} ${esc(material.unit || "")}</span>${canManage ? `<button class="icon-btn" data-delete-material="${esc(material.id)}">${icon("trash", 12)}</button>` : ""}</div></div>`).join("")}</div></div>`).join("")}</div>` : `<p class="faint small">Noch keine Materialliste. Vorlagen bringen typische Positionen bereits mit.</p>`}
  </div></div>`;
}

function renderBudget(event, ctx, canManage) {
  const summary = event.budget_summary || {};
  return `<div class="widgets mt-2">
    <div class="card w-8"><div class="card-head">${icon("chart", 17)}<h3>Budgetposten</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-budget">${icon("plus", 14)} Posten</button>` : ""}</div><div class="card-body">
      ${(event.budget || []).length ? `<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Bezeichnung</th><th>Art</th><th>Kategorie</th><th>Datum</th><th>Betrag</th><th></th></tr></thead><tbody>${event.budget.map((line) => `<tr><td>${esc(line.label)}</td><td>${line.kind === "income" ? badge("Einnahme", "ok") : badge("Ausgabe", "warn")}</td><td class="cell-sub">${esc(line.category || "—")}</td><td>${esc(fmtDate(line.incurred_at))}</td><td class="right"><b>${euro(line.amount_cents)}</b></td><td>${canManage ? `<button class="btn btn--sm btn--ghost" data-delete-budget="${esc(line.id)}">${icon("trash", 12)}</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="faint small">Noch keine Ausgaben oder Einnahmen erfasst.</p>`}
    </div></div>
    <div class="card w-4"><div class="card-head">${icon("info", 17)}<h3>Budgetstatus</h3></div><div class="card-body">
      <div class="row between"><span class="faint small">Festgelegt</span><b>${euro(summary.base_cents || 0)}</b></div>
      <div class="row between mt-1"><span class="faint small">Einnahmen</span><span>${euro(summary.income_cents || 0)}</span></div>
      <div class="row between mt-1"><span class="faint small">Ausgaben</span><span>${euro(summary.expense_cents || 0)}</span></div>
      <div class="divider"></div>
      <div class="row between"><span class="faint small">Restbudget</span><b class="${(summary.remaining_cents || 0) < 0 ? "text-danger" : ""}">${euro(summary.remaining_cents || 0)}</b></div>
      <div class="progress mt-2"><div class="progress-bar" style="width:${summary.base_cents ? Math.min(100, Math.round((summary.expense_cents || 0) / summary.base_cents * 100)) : 0}%"></div></div>
      <div class="faint tiny mt-1">Ausgaben im Verhältnis zum festgelegten Budget.</div>
    </div></div>
  </div>`;
}

function renderDocs(event, data, ctx, canManage) {
  return `<div class="widgets mt-2">
    <div class="card w-8"><div class="card-head">${icon("file", 17)}<h3>Dokumente</h3><span class="grow"></span><span class="faint tiny">${(event.attachments || []).length}</span></div><div class="card-body">
      ${(event.attachments || []).length ? `<div class="attachment-grid">${event.attachments.map((attachment) => /^image\//.test(attachment.mime || "") ? `<a href="/files/${esc(attachment.file)}" target="_blank" rel="noopener"><img src="/files/${esc(attachment.file)}" alt="${esc(attachment.name || "Anhang")}" /></a>` : `<a class="attachment-file" href="/files/${esc(attachment.file)}" target="_blank" rel="noopener">${icon("file", 15)} ${esc(attachment.name || "Datei")}<span class="faint tiny">${bytes(attachment.size)}</span></a>`).join("")}</div>` : `<p class="faint small">Noch keine Dokumente. Ablaufplan, Stageplot, Lichtplan, Kanalplan, Stromplan und Sicherheitskonzept gehören hierher.</p>`}
      ${canManage ? `<div class="divider"></div><div class="col mt-2" style="gap:4px">${(event.attachments || []).map((attachment) => `<div class="row between"><span class="small">${esc(attachment.name || "Datei")}</span><button class="icon-btn" data-delete-doc="${esc(attachment.id)}">${icon("trash", 12)}</button></div>`).join("")}</div>` : ""}
    </div></div>
    ${canManage ? `<div class="card w-4"><div class="card-head">${icon("upload", 17)}<h3>Datei anhängen</h3></div><div class="card-body"><form id="event-doc-form" class="col" style="gap:8px">
      <div class="field"><label>Art</label><select class="select" id="event-doc-kind"><option value="ablaufplan">Ablaufplan</option><option value="stageplot">Stageplot</option><option value="lichtplan">Lichtplan</option><option value="kanalplan">Kanalplan</option><option value="stromplan">Stromplan</option><option value="sicherheit">Sicherheitskonzept</option><option value="genehmigung">Genehmigung</option><option value="document">Sonstiges</option></select></div>
      <div class="field"><label>Datei</label><input class="input" type="file" id="event-doc-file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,image/*" /></div>
      <button class="btn btn--primary" type="submit">${icon("upload", 14)} Hochladen</button>
    </form></div></div>` : ""}
  </div>`;
}

function renderProtocol(event, ctx, canManage) {
  return `<div class="widgets mt-2">
    <div class="card w-8"><div class="card-head">${icon("list", 17)}<h3>Veranstaltungsprotokoll</h3><span class="grow"></span><span class="faint tiny">${(event.logs || []).length}</span></div><div class="card-body">
      ${(event.logs || []).length ? `<div class="col" style="gap:12px">${event.logs.map((log) => `<div class="comment"><div class="row between"><b class="small">${esc(log.title || { problem: "Problem", change: "Ablaufänderung", photo: "Foto", retro: "Nachbereitung", note: "Notiz" }[log.kind] || "Notiz")}</b><span class="faint tiny">${esc(fmtDateTime(log.created_at))} · ${esc(log.author_name || "")}</span></div><div class="small mt-1" style="white-space:pre-line">${esc(log.body)}</div>${log.photo ? `<a href="/files/${esc(log.photo)}" target="_blank" rel="noopener"><img src="/files/${esc(log.photo)}" alt="Protokollfoto" style="max-width:260px;border:1px solid var(--border);border-radius:8px;margin-top:6px" /></a>` : ""}<div class="right mt-1">${canManage ? `<button class="btn btn--sm btn--ghost" data-delete-log="${esc(log.id)}">${icon("trash", 12)}</button>` : ""}</div></div>`).join("")}</div>` : `<p class="faint small">Noch keine Einträge. Probleme, Ablaufänderungen und Nachbereitung hier festhalten.</p>`}
    </div></div>
    ${canManage ? `<div class="card w-4"><div class="card-head">${icon("plus", 17)}<h3>Eintrag erfassen</h3></div><div class="card-body"><form id="event-log-form" class="col" style="gap:8px">
      <div class="field"><label>Art</label><select class="select" id="event-log-kind"><option value="problem">Problem</option><option value="change">Ablaufänderung</option><option value="retro">Nachbereitung</option><option value="note">Notiz</option><option value="photo">Foto</option></select></div>
      <div class="field"><label>Titel</label><input class="input" id="event-log-title" placeholder="Kurzfassung" /></div>
      <div class="field"><label>Beschreibung *</label><textarea class="textarea" id="event-log-body" placeholder="Was ist passiert? Was wurde geändert?" required></textarea></div>
      <div class="field"><label>Foto (optional)</label><input class="input" type="file" id="event-log-photo" accept="image/*" /></div>
      <button class="btn btn--primary" type="submit">${icon("send", 14)} Eintrag speichern</button>
    </form></div></div>` : ""}
  </div>`;
}

export { renderBudget, renderDocs, renderMaterials, renderProtocol, renderTech };
