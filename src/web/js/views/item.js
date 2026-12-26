import { api } from "../api.js";
import { page } from "../router.js";
import { badge, esc, fmtDate, fmtDateTime, fmtTime, handleFormError, icon, ITEM_CONDITION, ITEM_STATUS, itemStatusBadge, loanStatusBadge, money, openModal, parseMarkdown, REPAIR_SEVERITY, REPAIR_STATUS, toast, withBusy } from "../ui.js";
import { code39Svg, conditionBadge, openDamageReport, openReturnLoan, pageHeader, printLabels, printRepairIntake, qrImg, storageHighlight } from "./shared.js";
import { ITEM_EVENT_LABELS, LABEL_TEMPLATES } from "../../../shared/domain.js";

const AUDIENCE_LABELS = { all: "Alle", teachers: "Nur Lehrkräfte", staff: "Nur Verwaltung" };

function dateInputValue(value) {
  if (!value) return "";
  if (typeof value === "number") {
    const date = new Date(value);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }
  return String(value).slice(0, 10);
}

function openMaintenanceModal(item, ctx) {
  openModal({
    title: `Wartung erfassen · ${item.name}`,
    size: "narrow",
    body: `<div class="field"><label>Durchgeführte Arbeiten</label><textarea class="textarea" id="maint-note" placeholder="z. B. Düse gereinigt, Lüfter entstaubt, Firmware aktualisiert"></textarea></div>
      <div class="form-grid mt-2">
        <div class="field"><label>Werkstatt / Person</label><input class="input" id="maint-vendor" placeholder="optional" /></div>
        <div class="field"><label>Kosten (€)</label><input class="input" id="maint-cost" type="number" min="0" step="0.01" placeholder="0,00" /></div>
        <div class="field"><label>Nächste Wartung</label><input class="input" id="maint-next" type="date" value="${esc(dateInputValue(item.next_maintenance_at))}" /></div>
        <div class="field"><label>Intervall (Tage)</label><input class="input" id="maint-interval" type="number" min="1" max="3650" value="${item.maintenance_interval_days || 180}" /></div>
      </div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="maint-save">Wartung speichern</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#maint-save").addEventListener("click", async (event) => {
        await withBusy(event.currentTarget, async () => {
          try {
            const next = modal.querySelector("#maint-next").value;
            await api.post(`/api/inventory/items/${item.id}/maintenance`, {
              note: modal.querySelector("#maint-note").value.trim(),
              vendor: modal.querySelector("#maint-vendor").value.trim(),
              cost_cents: Math.round(Number(modal.querySelector("#maint-cost").value || 0) * 100),
              next_maintenance_at: next ? new Date(`${next}T12:00:00`).getTime() : undefined,
              maintenance_interval_days: Number(modal.querySelector("#maint-interval").value) || undefined
            });
            toast("Wartung dokumentiert");
            close();
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
}

function openLabelTemplatePicker(item) {
  openModal({
    title: `Etikett drucken · ${item.name}`,
    size: "narrow",
    body: `<div class="field"><label for="single-label-template">Etikettenformat</label><select class="select" id="single-label-template">${Object.entries(LABEL_TEMPLATES).map(([key, meta]) => `<option value="${key}" ${key === "medium" ? "selected" : ""}>${esc(meta.label)}</option>`).join("")}</select><div class="hint">Das Etikett enthält QR-Code, Barcode, Inventarnummer und Lagerort.</div></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="single-label-print">${icon("printer", 15)} Drucken</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#single-label-print").addEventListener("click", async () => {
        await printLabels([item.id], modal.querySelector("#single-label-template").value);
        close();
      });
    }
  });
}

function locationText(storage) {
  if (!storage)
    return "Nicht zugewiesen";
  return [storage.building, storage.room, storage.cabinet, storage.compartment || storage.shelf].filter(Boolean).join(" · ");
}
function editModal(item, storages, ctx) {
  openModal({
    title: `Bearbeiten ${item.name}`,
    size: "wide",
    body: `<form id="edit-item" class="form-grid">
      <div class="field span-2"><label>Name *</label><input class="input" name="name" required value="${esc(item.name)}" /></div>
      <div class="field"><label>Kategorie *</label><input class="input" name="category" required value="${esc(item.category)}" /></div>
      <div class="field"><label>Inventarnummer</label><input class="input" value="${esc(item.inv_no)}" disabled /></div>
      <div class="field"><label>Hersteller</label><input class="input" name="manufacturer" value="${esc(item.manufacturer || "")}" /></div>
      <div class="field"><label>Modell</label><input class="input" name="model" value="${esc(item.model || "")}" /></div>
      <div class="field"><label>Seriennummer</label><input class="input" name="serial" value="${esc(item.serial || "")}" /></div>
      <div class="field"><label>Barcode</label><input class="input" name="barcode" value="${esc(item.barcode || "")}" /></div>
      <div class="field span-2"><label>NFC tag UID</label><input class="input mono" name="nfc_uid" value="${esc(item.nfc_uid || "")}" /></div>
      <div class="field"><label>Lagerort</label><select class="select" name="storage_id">
        <option value="">Nicht zugewiesen</option>
        ${storages.map((s) => `<option value="${esc(s.id)}" ${item.storage_id === s.id ? "selected" : ""}>${esc(s.label)}</option>`).join("")}
      </select></div>
      <div class="field"><label>Wert (€)</label><input class="input" name="value" type="number" min="0" step="0.01" value="${((item.value_cents || 0) / 100).toFixed(2)}" /></div>
      <div class="field"><label>Kaufdatum</label><input class="input" name="purchase_date" type="date" value="${esc(item.purchase_date || "")}" /></div>
      <div class="field"><label>Garantieende</label><input class="input" name="warranty_end" type="date" value="${esc(item.warranty_end || "")}" /></div>
      <div class="field"><label>Nächste Wartung</label><input class="input" name="next_maintenance_at" type="date" value="${esc(dateInputValue(item.next_maintenance_at))}" /></div>
      <div class="field"><label>Wartungsintervall (Tage)</label><input class="input" name="maintenance_interval_days" type="number" min="1" max="3650" value="${item.maintenance_interval_days || ""}" /></div>
      <div class="field"><label>Zustand</label><select class="select" name="condition">${Object.entries(ITEM_CONDITION).map(([value, [label]]) => `<option value="${value}" ${item.condition === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Ausleihe durch</label><select class="select" name="audience">${Object.entries(AUDIENCE_LABELS).map(([value, label]) => `<option value="${value}" ${(item.audience || "all") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Status</label><select class="select" name="status">${Object.entries(ITEM_STATUS).filter(([value]) => value !== "borrowed").map(([value, [label]]) => `<option value="${value}" ${item.status === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field span-all"><div class="col" style="gap:8px">
        <label class="check"><input type="checkbox" name="requires_license" ${item.requires_license ? "checked" : ""} /><span><b>Geräteführerschein erforderlich</b><small>Beim Ausgeben warnen, wenn kein gültiger Nachweis vorhanden ist.</small></span></label>
        <label class="check"><input type="checkbox" name="requires_instruction" ${item.requires_instruction ? "checked" : ""} /><span><b>Einweisung erforderlich</b><small>Beim Ausgeben warnen, wenn keine gültige Einweisung vorhanden ist.</small></span></label>
        <label class="check"><input type="checkbox" name="requires_charge" ${item.requires_charge ? "checked" : ""} /><span><b>Laden erforderlich</b><small>Nach der Rückgabe ans Laden erinnern.</small></span></label>
      </div></div>
      <div class="field span-all"><label>Notizen</label><textarea class="textarea" name="notes">${esc(item.notes || "")}</textarea></div>
    </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="edit-save">Änderungen speichern</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#edit-save").addEventListener("click", async () => {
        const form = modal.querySelector("#edit-item");
        if (!form.reportValidity())
          return;
        try {
          await api.patch(`/api/inventory/items/${item.id}`, {
            name: form.name.value.trim(),
            category: form.category.value.trim(),
            manufacturer: form.manufacturer.value.trim(),
            model: form.model.value.trim(),
            serial: form.serial.value.trim(),
            barcode: form.barcode.value.trim(),
            nfc_uid: form.nfc_uid.value.trim(),
            storage_id: form.storage_id.value || null,
            value_cents: Math.round(Number(form.value.value || 0) * 100),
            purchase_date: form.purchase_date.value || null,
            warranty_end: form.warranty_end.value || null,
            next_maintenance_at: form.next_maintenance_at.value ? new Date(`${form.next_maintenance_at.value}T12:00:00`).getTime() : null,
            maintenance_interval_days: form.maintenance_interval_days.value ? Number(form.maintenance_interval_days.value) : null,
            condition: form.condition.value,
            audience: form.audience.value,
            status: form.status.value,
            requires_charge: form.requires_charge.checked,
            requires_license: form.requires_license.checked,
            requires_instruction: form.requires_instruction.checked,
            notes: form.notes.value.trim(),
            updated_at: item.updated_at
          });
          toast("Gerät aktualisiert");
          close();
          ctx.refresh();
        } catch (err) {
          await handleFormError(err, { close, refresh: () => ctx.refresh() });
        }
      });
    }
  });
}
function statusModal(item, ctx) {
  openModal({
    title: "Gerätestatus ändern",
    size: "narrow",
    body: `<div class="row mb-2">${itemStatusBadge(item.status)}<span class="muted small">${esc(item.name)}</span></div>
      <div class="form-grid">
      <div class="field span-all"><label>Neuer Status</label><select class="select" id="status-select">
          ${Object.entries(ITEM_STATUS).filter(([value]) => value !== "borrowed").map(([value, [label]]) => `<option value="${value}" ${item.status === value ? "selected" : ""}>${label}</option>`).join("")}
        </select></div>
        <div class="field span-all"><label>Notiz <span class="faint tiny">(wird als interner Kommentar gespeichert)</span></label>
          <textarea class="textarea" id="status-note" placeholder="Warum ändert sich der Status?"></textarea></div>
      </div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="status-save">Status speichern</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#status-save").addEventListener("click", async () => {
        try {
          await api.post(`/api/inventory/items/${item.id}/status`, {
            status: modal.querySelector("#status-select").value,
            note: modal.querySelector("#status-note").value.trim() || undefined
          });
          toast("Status aktualisiert");
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}
page("/inventory/:id", {
  permission: "inventory.view",
  hideRoles: ["teacher"],
  title: "Gerät",
  refreshOn: ["inventory"],
  async load(ctx) {
    const [detail, storages] = await Promise.all([api.get(`/api/inventory/items/${ctx.params.id}`), api.get("/api/inventory/storages")]);
    return { ...detail, storages: storages.storages || [] };
  },
  render(data, ctx) {
    const item = data.item;
    const active = item.active_loan;
    const canManage = ctx.has("inventory.manage");
    const canViewLoans = ctx.has("lending.request");
    const canViewTickets = ctx.has("tickets.view");
    const actions = `
      <a class="btn" href="#/inventory">${icon("arrow-left", 15)} Inventar</a>
      <button class="btn btn--soft" id="print-label">${icon("printer", 15)} Etikett drucken</button>
      ${canViewTickets ? `<a class="btn btn--soft" href="#/tickets?new=1&item_id=${esc(item.id)}${item.storage?.room_id ? `&room_id=${esc(item.storage.room_id)}` : ""}">${icon("ticket", 15)} Ticket melden</a>` : ""}
      ${canManage ? `<button class="btn btn--soft" id="change-status">${icon("edit", 15)} Status</button>` : ""}
      ${item.requires_charge && canManage ? `<button class="btn btn--soft" id="mark-charged">${icon("zap", 15)} Als geladen markieren</button>` : ""}
      ${canManage ? `<button class="btn btn--soft" id="report-damage">${icon("wrench", 15)} Schaden melden</button>` : ""}
      ${canManage ? `<button class="btn btn--soft" id="log-maintenance">${icon("wrench", 15)} Wartung erfassen</button>` : ""}
      ${canManage ? `<button class="btn btn--primary" id="edit-item">${icon("edit", 15)} Bearbeiten</button>` : ""}`;
    const loans = data.loans || [];
    const repairs = data.repairs || [];
    const openRepairs = repairs.filter((r) => r.status === "open" || r.status === "in_repair");
    const events = data.events || [];
    const tickets = data.tickets || [];
    const comments = (data.comments || []).filter((c) => ctx.isStaff() || !c.internal);
    const maintenanceDue = item.next_maintenance_at && item.next_maintenance_at <= Date.now() + 14 * 86400000;
    return `<div class="page">
      ${pageHeader({ title: esc(item.name), sub: `<span class="mono">${esc(item.inv_no)}</span> · ${esc(item.category)}${item.manufacturer || item.model ? ` · ${esc([item.manufacturer, item.model].filter(Boolean).join(" "))}` : ""}`, actions, back: "/inventory" })}

      ${active ? `<div class="note note--warn">${icon("clock", 16)}<div><b>Aktuell ausgeliehen</b> an ${esc(active.teacher_name || "Lehrkraft")} · fällig ${esc(fmtDateTime(active.due_at))}.
        ${ctx.has("lending.process") ? `<button class="btn btn--sm btn--soft" id="return-now" style="margin-left:8px">Rückgabe bearbeiten</button>` : ""}</div></div>` : ""}
      ${openRepairs.length ? `<div class="note note--danger">${icon("wrench", 16)}<div><b>Offene Reparatur:</b> ${esc(openRepairs[0].issue).slice(0, 160)}
        <button class="btn btn--sm btn--ghost" data-print-repair="${esc(openRepairs[0].id)}" style="margin-left:8px">Reparaturannahme drucken</button></div></div>` : ""}
      ${maintenanceDue ? `<div class="note note--warn">${icon("wrench", 16)}<div><b>Wartung ${item.next_maintenance_at < Date.now() ? "überfällig" : "bald fällig"}:</b> geplant für ${esc(fmtDate(item.next_maintenance_at))}.${canManage ? ` Bitte nach Durchführung Wartung erfassen.` : ""}</div></div>` : ""}

      <div class="widgets">
        <div class="card w-8">
          <div class="card-body">
            <div class="row row--top" style="gap:20px">
              <div class="item-photo">${item.photo ? `<img src="/files/${esc(item.photo)}" alt="${esc(item.name)}" />` : icon("box", 42)}</div>
              <div class="grow">
                <div class="row row--wrap" style="gap:6px">${itemStatusBadge(item.status)}${conditionBadge(item.condition)}
                  ${item.requires_charge ? `<span class="chip">${icon("zap", 12)} Laden erforderlich</span>` : ""}
                  ${item.requires_license ? `<span class="chip chip--warn">${icon("shield", 12)} Geräteführerschein erforderlich</span>` : ""}
                  ${item.requires_instruction ? `<span class="chip chip--warn">${icon("book", 12)} Einweisung erforderlich</span>` : ""}
                  ${item.audience && item.audience !== "all" ? `<span class="chip">${esc(AUDIENCE_LABELS[item.audience] || item.audience)}</span>` : ""}
                  ${item.archived ? badge("Archiviert", "neutral") : ""}</div>
                <div class="section-title mt-2">Lagerposition</div>
                <div class="big-location">${esc(locationText(item.storage))}</div>
                <div class="faint small">${item.storage?.compartment ? `Fach ${esc(item.storage.compartment)} – auf der Lagerortkarte markiert` : item.storage?.shelf ? `Regal ${esc(item.storage.shelf)} – auf der Lagerortkarte markiert` : "Noch kein Schrank oder Fach zugewiesen"}</div>
                <div class="grid grid--4 mt-2">
                  <div><div class="faint tiny">Wert</div><b>${money(item.value_cents)}</b></div>
                  <div><div class="faint tiny">Gekauft</div><b>${esc(fmtDate(item.purchase_date))}</b></div>
                  <div><div class="faint tiny">Garantie bis</div><b>${esc(fmtDate(item.warranty_end))}</b></div>
                  <div><div class="faint tiny">Seriennummer</div><b class="mono small">${esc(item.serial || "—")}</b></div>
                  <div><div class="faint tiny">Zuletzt geladen</div><b>${item.last_charged_at ? esc(fmtDate(item.last_charged_at)) : "—"}</b></div>
                  <div><div class="faint tiny">Nächste Wartung</div><b class="${item.next_maintenance_at && item.next_maintenance_at <= Date.now() ? "danger-text" : item.next_maintenance_at && item.next_maintenance_at <= Date.now() + 14 * 86400000 ? "warn-text" : ""}">${item.next_maintenance_at ? esc(fmtDate(item.next_maintenance_at)) : "—"}</b></div>
                  <div><div class="faint tiny">Letzte Wartung</div><b>${item.last_maintenance_at ? esc(fmtDate(item.last_maintenance_at)) : "—"}</b></div>
                  <div><div class="faint tiny">Reparaturkosten</div><b>${money(data.costs?.repair_cents || 0)}</b></div>
                </div>
              </div>
              <div class="id-panel">
                ${qrImg(item.id, 130)}
                <div class="mt-1" style="width:150px">${code39Svg(item.barcode || item.inv_no, { height: 34, narrow: 1.5, quiet: 6 })}</div>
                <div class="mono tiny mt-1">${esc(item.barcode || item.inv_no)}</div>
                ${item.nfc_uid ? `<div class="chip chip--accent mt-1">${icon("wifi", 12)} NFC ${esc(item.nfc_uid)}</div>` : ""}
              </div>
            </div>
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("map", 17)}<h3>Lagerortkarte</h3><span class="grow"></span><a class="card-link" href="#/inventory?tab=map">Karte öffnen</a></div>
          <div class="card-body">
            ${storageHighlight(item.storage)}
            <div class="hint mt-2">Die Lagerposition steht auf dem Etikett und wird beim Scannen an der Ausleihtheke hervorgehoben.</div>
          </div>
        </div>

        <div class="card w-8">
          <div class="card-head">${icon("clock", 17)}<h3>Ausleihverlauf</h3></div>
          <div class="card-body card-body--flush">
            ${loans.length ? `<div class="table-wrap"><table class="table table-compact">
                <thead><tr><th>Ausleihe</th><th>Lehrkraft</th><th>Ausgegeben</th><th>Zurück</th><th>Zustand</th><th>Status</th></tr></thead>
                <tbody>${loans.map((loan) => `<tr><td>${canViewLoans ? `<a class="table-link mono" href="#/loans/${esc(loan.id)}">${esc(loan.code)}</a>` : `<span class="mono">${esc(loan.code)}</span>`}</td>
                      <td>${esc(loan.teacher_name || "—")}</td>
                      <td class="cell-sub">${esc(fmtDate(loan.issued_at || loan.starts_at))}</td>
                      <td class="cell-sub">${esc(loan.returned_at ? fmtDate(loan.returned_at) : "—")}</td>
                      <td>${loan.condition_in ? conditionBadge(loan.condition_in) : loan.condition_out ? `<span class="faint tiny">Ausgabe: ${esc(ITEM_CONDITION[loan.condition_out]?.[0] || loan.condition_out)}</span>` : "—"}</td>
                      <td>${loanStatusBadge(loan.status)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty" style="padding:26px"><p class="faint">Dieses Gerät wurde noch nicht ausgeliehen.</p></div>`}
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("wrench", 17)}<h3>Reparaturverlauf</h3></div>
          <div class="card-body card-body--flush">
            ${repairs.length ? `<div class="list">${repairs.map((repair) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(repair.code)} ${badge(...(REPAIR_SEVERITY[repair.severity] || [repair.severity, "neutral"]))}</div>
                      <div class="list-sub">${esc(fmtDate(repair.created_at))} · ${esc(REPAIR_STATUS[repair.status]?.[0] || repair.status)}</div>
                      <div class="faint tiny mt-1">${esc(repair.issue).slice(0, 130)}</div></div>
                      <button class="btn btn--sm btn--ghost" data-print-repair="${esc(repair.id)}">${icon("printer", 13)}</button></div>`).join("")}</div>` : `<div class="empty" style="padding:26px"><p class="faint">Keine Reparaturen erfasst.</p></div>`}
          </div>
        </div>

        <div class="card w-8">
          <div class="card-head">${icon("history", 17)}<h3>Gerätehistorie</h3><span class="grow"></span><span class="faint tiny">${events.length} Ereignis${events.length === 1 ? "" : "se"}</span></div>
          <div class="card-body">
            ${events.length ? `<div class="timeline">${events.slice(0, 40).map((event) => `<div class="timeline-item"><span class="timeline-dot"></span><div>
                  <div class="row" style="gap:6px;flex-wrap:wrap"><b class="small">${esc(event.title)}</b><span class="chip">${esc(ITEM_EVENT_LABELS[event.kind] || event.kind)}</span></div>
                  ${event.body ? `<div class="small mt-1">${esc(event.body)}</div>` : ""}
                  ${(event.photos || []).length ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:5px">${event.photos.map((photo) => `<a href="/files/${esc(photo)}" target="_blank" rel="noopener"><img src="/files/${esc(photo)}" alt="Dokumentationsfoto" loading="lazy" style="width:68px;height:68px;object-fit:cover;border-radius:7px;border:1px solid var(--border)" /></a>`).join("")}</div>` : ""}
                  <div class="faint tiny mt-1">${esc(fmtDateTime(event.created_at))}${event.user_name ? ` · ${esc(event.user_name)}` : ""}</div>
                </div></div>`).join("")}</div>` : `<p class="faint small">Noch keine historischen Ereignisse. Ausgaben, Rückgaben, Wartungen und Statuswechsel erscheinen hier.</p>`}
            ${canViewTickets && tickets.length ? `<div class="divider"></div><div class="section-title">Support-Tickets zu diesem Gerät</div><div class="list" style="border:1px solid var(--border);border-radius:9px">${tickets.map((ticket) => `<a class="list-item list-item--link" href="#/tickets/${esc(ticket.id)}" style="text-decoration:none"><div class="list-main"><div class="list-title">${esc(ticket.code)} · ${esc(ticket.title)}</div><div class="list-sub">${esc(fmtDate(ticket.created_at))} · ${esc(ticket.status)} · ${esc(ticket.priority)}</div></div>${icon("chevron-right", 14)}</a>`).join("")}</div>` : ""}
          </div>
        </div>

        <div class="card w-6">
          <div class="card-head">${icon("list", 17)}<h3>Notizen</h3></div>
          <div class="card-body">
            ${comments.length ? `<div class="col" style="gap:10px">${comments.map((comment) => `<div class="comment"><div class="row between"><b class="small">${esc(comment.author_name || "—")}</b><span class="faint tiny">${esc(fmtDateTime(comment.created_at))}</span></div>
                      <div class="small mt-1">${esc(comment.body)}</div>${comment.internal ? `<span class="badge badge--neutral tiny mt-1">intern</span>` : ""}</div>`).join("")}</div>` : `<p class="faint small">Noch keine Notizen.</p>`}
            <form id="comment-form" class="mt-2">
              <textarea class="textarea" id="comment-body" placeholder="Notiz zu diesem Gerät hinzufügen…" required></textarea>
              <div class="row between mt-1"><label class="check small">${ctx.isStaff() ? `<input type="checkbox" id="comment-internal" checked /><span>Nur intern sichtbar</span>` : `<span class="faint tiny">Für das Team sichtbar</span>`}</label>
                <button class="btn btn--sm btn--primary" type="submit">${icon("send", 14)} Notiz hinzufügen</button></div>
            </form>
          </div>
        </div>

        <div class="card w-6">
          <div class="card-head">${icon("book", 17)}<h3>Hilfe & Dokumentation</h3></div>
          <div class="card-body">
            ${(data.kb || []).length ? `<div class="list">${data.kb.map((article) => `<a class="list-item list-item--link" href="#/kb/${esc(article.slug)}" style="text-decoration:none">
                      <div class="list-main"><div class="list-title">${esc(article.title)}</div><div class="list-sub">${esc(article.category || "Anleitung")}</div></div>${icon("chevron-right", 15)}</a>`).join("")}</div>` : `<p class="faint small">Noch keine gerätespezifischen Artikel.</p>`}
            ${item.notes ? `<div class="divider"></div><div class="section-title">Gerätenotizen</div><div class="small muted">${parseMarkdown(item.notes)}</div>` : ""}
            ${canManage ? `<div class="divider"></div><div class="section-title">Foto</div>
              <div class="row" style="gap:8px"><input class="input" type="file" id="photo-input" accept="image/*" /><button class="btn btn--sm btn--soft" id="photo-upload">Hochladen</button></div>` : ""}
          </div>
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    const item = data.item;
    root.querySelector("#print-label")?.addEventListener("click", () => openLabelTemplatePicker(item));
    root.querySelector("#log-maintenance")?.addEventListener("click", () => openMaintenanceModal(item, ctx));
    root.querySelector("#edit-item")?.addEventListener("click", () => editModal(item, data.storages, ctx));
    root.querySelector("#change-status")?.addEventListener("click", () => statusModal(item, ctx));
    root.querySelector("#report-damage")?.addEventListener("click", () => openDamageReport(item, ctx));
    root.querySelectorAll("[data-print-repair]").forEach((button) => button.addEventListener("click", () => printRepairIntake(button.getAttribute("data-print-repair"))));
    root.querySelector("#mark-charged")?.addEventListener("click", async () => {
      try {
        await api.post(`/api/inventory/items/${item.id}/charge`, {});
        toast("Ladevorgang erfasst");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#return-now")?.addEventListener("click", () => openReturnLoan(item.active_loan.id, ctx));
    root.querySelector("#comment-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const body = root.querySelector("#comment-body").value.trim();
      if (!body)
        return;
      try {
        await api.post(`/api/inventory/items/${item.id}/comments`, {
          body,
          internal: root.querySelector("#comment-internal")?.checked || false
        });
        toast("Notiz hinzugefügt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#photo-upload")?.addEventListener("click", async () => {
      const input = root.querySelector("#photo-input");
      if (!input.files?.length) {
        toast("Bitte zuerst ein Foto auswählen.", "warn");
        return;
      }
      const form = new FormData;
      form.append("photo", input.files[0]);
      try {
        await api.upload(`/api/inventory/items/${item.id}/photo`, form);
        toast("Foto gespeichert");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  }
});

export { editModal, locationText, openLabelTemplatePicker, openMaintenanceModal, statusModal };
