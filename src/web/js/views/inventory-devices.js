import { api } from "../api.js";
import { refresh } from "../router.js";
import { confirmDialog, emptyState, esc, icon, ITEM_CONDITION, itemStatusBadge, ITEM_STATUS, money, openModal, scanFeedback, toast, toastUndo, withBusy } from "../ui.js";
import { openFormModal } from "../form-modal.js";
import { conditionBadge, printLabels } from "./shared.js";
import { currentParams, navigateInventory } from "./inventory-utils.js";
import { LABEL_TEMPLATES } from "../../../shared/domain.js";
import { mountSavedViews, renderSavedViews } from "../saved-views.js";

export function filtersHtml(data, ctx, query) {
  const statusCounts = Object.fromEntries((data.summary?.status_counts || []).map((s) => [s.status, s.c]));
  const selectedStatus = query.get("status") || "";
  const categories = data.summary?.categories || [];
  const buildings = [...new Set((data.storages?.storages || []).map((s) => s.building))].filter(Boolean);
  const activeQ = (query.get("q") || "").trim();
  const activeCategory = query.get("category") || "";
  const activeBuilding = query.get("building") || "";
  const activeCharge = query.get("charge") === "1";
  const activeSort = query.get("sort") && query.get("sort") !== "name" ? query.get("sort") : "";
  const activeCount = [activeQ, activeCategory, activeBuilding, selectedStatus, activeCharge ? "1" : ""].filter(Boolean).length;
  const hasAnyFilter = activeCount > 0 || Boolean(activeSort);
  return `<div class="toolbar">
    <form class="filters" id="device-filters" style="flex:1">
      <div class="input-icon ${activeQ ? "filter-active" : ""}" style="min-width:220px;flex:1">
        ${icon("search", 16)}
        <input class="input" name="q" value="${esc(query.get("q") || "")}" placeholder="Name, Inventarnummer, Seriennummer, NFC suchen…" />
      </div>
      <select class="select ${activeCategory ? "filter-active" : ""}" name="category" style="width:auto" aria-label="Kategorie filtern">
        <option value="">Alle Kategorien</option>
        ${categories.map((c) => `<option value="${esc(c.category)}" ${query.get("category") === c.category ? "selected" : ""}>${esc(c.category)} (${c.c})</option>`).join("")}
      </select>
      <select class="select ${activeBuilding ? "filter-active" : ""}" name="building" style="width:auto" aria-label="Gebäude filtern">
        <option value="">Alle Gebäude</option>
        ${buildings.map((b) => `<option value="${esc(b)}" ${query.get("building") === b ? "selected" : ""}>${esc(b)}</option>`).join("")}
      </select>
      <select class="select ${activeSort ? "filter-active" : ""}" name="sort" style="width:auto" aria-label="Sortierung">
        ${[["name", "Name"], ["recent", "Zuletzt geändert"], ["status", "Status"], ["storage", "Lagerort"], ["inv", "Inventarnr."], ["category", "Kategorie"]].map(([value, label]) => `<option value="${value}" ${query.get("sort") === value ? "selected" : ""}>${label}</option>`).join("")}
      </select>
      <select class="select" name="limit" style="width:auto" aria-label="Einträge pro Seite">
        ${[[30, "30 pro Seite"], [60, "60 pro Seite"], [120, "120 pro Seite"]].map(([value, label]) => `<option value="${value}" ${Number(query.get("limit") || 60) === value ? "selected" : ""}>${label}</option>`).join("")}
      </select>
      <button class="btn btn--sm btn--soft" type="submit">${icon("filter", 14)} Anwenden</button>
      ${hasAnyFilter ? `<a class="chip chip--button" id="filter-reset" href="#/inventory?tab=devices" title="Alle Filter zurücksetzen">${icon("x", 13)} Filter zurücksetzen</a>` : ""}
    </form>
  </div>
  <div class="toolbar" style="padding-top:8px;padding-bottom:10px">
    <a class="chip chip--button ${!selectedStatus ? "chip--active" : ""}" href="#/inventory?tab=devices" ${!selectedStatus ? 'aria-current="true"' : ""}>Alle <b>${data.items?.total ?? 0}</b></a>
    ${["available", "borrowed", "maintenance", "defective", "internal"].filter((s) => statusCounts[s]).map((status) => `<a class="chip chip--button ${selectedStatus === status ? "chip--active" : ""}" href="#/inventory?tab=devices&status=${status}" ${selectedStatus === status ? 'aria-current="true"' : ""}>
          ${esc(ITEM_STATUS[status]?.[0] || status)} <b>${statusCounts[status]}</b></a>`).join("")}
    <span class="grow"></span>
    ${hasAnyFilter ? `<span class="chip chip--active filter-active" id="filter-active-count">${icon("filter", 13)} ${activeCount || 1} Filter aktiv</span>` : ""}
    <a class="chip chip--button ${activeCharge ? "chip--active" : ""}" href="#/inventory?tab=devices&charge=1" ${activeCharge ? 'aria-current="true"' : ""}>${icon("zap", 13)} Laden fällig${data.summary?.needs_charging?.length ? ` (${data.summary.needs_charging.length})` : ""}</a>
    ${ctx.has("export.data") ? `<a class="chip chip--button" href="/api/inventory/export">${icon("download", 13)} CSV</a>` : ""}
  </div>`;
}

export function devicesTable(data, ctx) {
  const items = data.items?.items || [];
  if (!items.length) {
    return emptyState({ iconName: "box", title: "Keine Geräte gefunden", text: "Passen Sie die Filter an oder fügen Sie ein neues Gerät hinzu.", action: ctx.has("inventory.manage") ? `<button class="btn btn--primary btn--sm" id="add-device-empty">Gerät hinzufügen</button>` : "" });
  }
  const offset = Number(currentParams().get("offset")) || 0;
  const limit = Number(currentParams().get("limit")) || Number(data.pageSize) || 60;
  return `<div class="table-wrap"><table class="table">
    <thead><tr>
      <th style="width:34px"><input type="checkbox" id="select-all" aria-label="Alle auswählen" /></th>
      <th>Gerät</th><th>Kategorie</th><th>Lagerort</th><th>Status</th><th>Zustand</th><th class="num">Wert</th><th></th>
    </tr></thead>
    <tbody>${items.map((item) => `<tr class="is-clickable" data-href="#/inventory/${esc(item.id)}">
          <td><input type="checkbox" data-item-select="${esc(item.id)}" aria-label="${esc(item.name)} auswählen" /></td>
          <td><div class="cell-main">${esc(item.name)}</div><div class="cell-sub mono">${esc(item.inv_no)}${item.serial ? ` · ${esc(item.serial)}` : ""}</div></td>
          <td><span class="chip">${esc(item.category)}</span></td>
          <td class="cell-sub">${esc(item.storage_label || "—")}</td>
          <td>${itemStatusBadge(item.status)}${item.active_loan ? `<div class="cell-sub">${esc(item.active_loan.teacher_name || "")}</div>` : ""}</td>
          <td>${conditionBadge(item.condition)}</td>
          <td class="num">${money(item.value_cents)}</td>
          <td class="right">${icon("chevron-right", 15)}</td>
        </tr>`).join("")}</tbody></table></div>
    <div class="row between" style="padding:10px 16px">
      <span class="faint tiny">Anzeige ${items.length} von ${data.items.total}</span>
      <div class="btn-row">
        ${offset > 0 ? `<button class="btn btn--sm" id="page-prev">${icon("arrow-left", 13)} Zurück</button>` : ""}
        ${data.items.total > items.length + offset ? `<button class="btn btn--sm btn--soft" id="page-next">Weitere laden (${Math.min(limit, data.items.total - items.length - offset)}) ${icon("arrow-right", 13)}</button>` : ""}
      </div>
    </div>`;
}

export function openNewDevice(ctx, storages) {
  openFormModal({
    title: "Gerät hinzufügen",
    size: "wide",
    body: `<form id="device-form" class="form-grid device-form">
      <div class="span-all hint">Nur <b>Name</b> und <b>Kategorie</b> sind Pflicht. Alles andere können Sie später ergänzen.</div>
      <div class="span-all section-title">1 · Gerät benennen</div>
      <div class="field span-2"><label>Name *</label><input class="input" name="name" required placeholder="z. B. Epson EB-FH52 Projektor" autofocus /></div>
      <div class="field"><label>Kategorie *</label><input class="input" name="category" required list="category-list" placeholder="Beamer" />
        <datalist id="category-list">${["Laptop", "Tablet", "Beamer", "Lautsprecher", "Adapter", "Kabel", "Presenter", "Kamera", "Mikrofon", "Dokumentenkamera", "Ladetasche"].map((c) => `<option value="${c}">`).join("")}</datalist></div>
      <div class="field"><label>Inventarnummer <span class="faint tiny">(optional)</span></label><input class="input" name="inv_no" placeholder="wird automatisch erzeugt" /></div>

      <div class="span-all section-title">2 · Ausleihe & Nachweise</div>
      <div class="field"><label>Ausleihe durch</label><select class="select" name="audience"><option value="all">Alle</option><option value="teachers">Nur Lehrkräfte</option><option value="staff">Nur Verwaltung</option></select></div>
      <div class="field"><label>Status</label><select class="select" name="status"><option value="available">Verfügbar</option><option value="maintenance">Wartung</option><option value="defective">Defekt</option><option value="internal">Interner Gebrauch</option></select></div>
      <div class="field span-all"><div class="col" style="gap:8px">
        <label class="check"><input type="checkbox" name="requires_license" /><span><b>Geräteführerschein erforderlich</b><small>Beim Ausgeben wird gewarnt, wenn die Person keinen gültigen Schein für dieses Gerät hat.</small></span></label>
        <label class="check"><input type="checkbox" name="requires_instruction" /><span><b>Einweisung erforderlich</b><small>Beim Ausgeben wird gewarnt, wenn keine gültige Einweisung dokumentiert ist.</small></span></label>
        <label class="check"><input type="checkbox" name="requires_charge" /><span><b>Nach jeder Rückgabe laden</b><small>Erstellt bei der Rückgabe eine Ladeerinnerung.</small></span></label>
      </div></div>

      <div class="span-all section-title">3 · Lagerort & Bestand</div>
      <div class="field"><label>Lagerort</label><select class="select" name="storage_id"><option value="">Nicht zugewiesen</option>${storages.map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join("")}</select></div>
      <div class="field"><label>Wert (€)</label><input class="input" name="value" type="number" min="0" step="0.01" value="0" /></div>

      <details class="span-all device-form-more"><summary>4 · Technische Details <span class="faint tiny">(optional)</span></summary>
        <div class="form-grid mt-2">
          <div class="field"><label>Hersteller</label><input class="input" name="manufacturer" /></div>
          <div class="field"><label>Modell</label><input class="input" name="model" /></div>
          <div class="field"><label>Seriennummer</label><input class="input" name="serial" /></div>
          <div class="field"><label>Barcode</label><input class="input" name="barcode" placeholder="wird aus der Inventarnummer erzeugt" /></div>
          <div class="field span-2"><label>NFC-Tag-UID</label><input class="input mono" name="nfc_uid" placeholder="z. B. 04A2B3C4D5E6" /></div>
        </div>
      </details>

      <details class="span-all device-form-more"><summary>5 · Kauf, Wartung, Zustand & Notizen <span class="faint tiny">(optional)</span></summary>
        <div class="form-grid mt-2">
          <div class="field"><label>Kaufdatum</label><input class="input" name="purchase_date" type="date" /></div>
          <div class="field"><label>Garantieende</label><input class="input" name="warranty_end" type="date" /></div>
          <div class="field"><label>Nächste Wartung</label><input class="input" name="next_maintenance_at" type="date" /></div>
          <div class="field"><label>Wartungsintervall (Tage)</label><input class="input" name="maintenance_interval_days" type="number" min="1" max="3650" placeholder="z. B. 180" /></div>
          <div class="field"><label>Zustand</label><select class="select" name="condition">${Object.entries(ITEM_CONDITION).map(([value, [label]]) => `<option value="${value}" ${value === "new" ? "selected" : ""}>${label}</option>`).join("")}</select></div>
          <div class="field span-all"><label>Notizen</label><textarea class="textarea" name="notes" placeholder="Interne Notizen, mitgeliefertes Zubehör, bekannte Besonderheiten …"></textarea></div>
        </div>
      </details>
    </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="device-save">${icon("check", 16)} Gerät hinzufügen</button>`,
    submitId: "device-save",
    validate: ({ form }) => (form?.reportValidity() ? null : "Bitte die Pflichtfelder ausfüllen."),
    onSubmit: ({ form }) => {
      const body = {
        name: form.name.value.trim(),
        category: form.category.value.trim(),
        inv_no: form.inv_no.value.trim() || undefined,
        manufacturer: form.manufacturer.value.trim(),
        model: form.model.value.trim(),
        serial: form.serial.value.trim(),
        barcode: form.barcode.value.trim() || undefined,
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
        notes: form.notes.value.trim()
      };
      return api.post("/api/inventory/items", body);
    },
    onSuccess: (result) => {
      toast(`${result.item.name} hinzugefügt · Inventarnummer ${result.item.inv_no}`);
    },
    refresh,
  });
}

function openScanModal() {
  openModal({
    title: "Gerät scannen oder suchen",
    size: "narrow",
    body: `<div class="scanner"><input class="input scan-input" id="inv-scan" placeholder="Name, Inventarnummer, Barcode oder NFC eingeben…" autocomplete="off" />
      <div class="scanner-hint"><span>Name eintippen oder Code scannen – passende Geräte erscheinen zur Auswahl</span><span id="inv-scan-feedback" class="ok-text"></span></div>
      <div id="inv-scan-suggestions" class="mt-2"></div></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button>`,
    onMount: (modal, close) => {
      const input = modal.querySelector("#inv-scan");
      const box = modal.querySelector("#inv-scan-suggestions");
      const inline = modal.querySelector("#inv-scan-feedback");
      let matches = [];
      let requestSeq = 0;
      let timer = null;
      const setInline = (text, tone = "ok-text") => {
        if (!inline) return;
        inline.textContent = text;
        inline.className = tone;
      };
      const openItem = (id) => {
        close();
        location.hash = `#/inventory/${id}`;
      };
      const renderMatches = () => {
        if (!box) return;
        if (!matches.length) {
          box.innerHTML = "";
          return;
        }
        box.innerHTML = `<div class="faint tiny mb-1">Passende Geräte – bitte auswählen</div>
          <div class="list" style="border:1px solid var(--border);border-radius:10px;overflow:hidden">${matches.map((item) => `<button type="button" class="list-item list-item--link" data-pick-item="${esc(item.id)}" style="width:100%;text-align:left;background:transparent;border:0;cursor:pointer">
            <div class="list-main"><div class="list-title">${esc(item.name)}</div><div class="list-sub mono">${esc(item.inv_no)} · ${esc(item.category)}${item.storage_label ? ` · ${esc(item.storage_label)}` : ""}</div></div>${icon("chevron-right", 14)}
          </button>`).join("")}</div>`;
        box.querySelectorAll("[data-pick-item]").forEach((button) => button.addEventListener("click", () => openItem(button.getAttribute("data-pick-item"))));
      };
      const search = async (raw) => {
        const term = String(raw || "").trim();
        const seq = ++requestSeq;
        if (term.length < 2) {
          matches = [];
          renderMatches();
          return [];
        }
        try {
          const data = await api.get("/api/inventory/items", { q: term, limit: 8, sort: "name" });
          if (seq !== requestSeq) return matches;
          matches = data.items || [];
          renderMatches();
          return matches;
        } catch {
          if (seq === requestSeq) {
            matches = [];
            renderMatches();
          }
          return [];
        }
      };
      input.focus();
      input.addEventListener("input", () => {
        clearTimeout(timer);
        setInline("");
        timer = setTimeout(() => {
          void search(input.value).then((found) => {
            if (input.value.trim().length >= 2 && !found.length) setInline("Keine Treffer", "warn-text");
            else if (found.length) setInline(`${found.length} Treffer`, "ok-text");
          });
        }, 220);
      });
      input.addEventListener("keydown", async (event) => {
        if (event.key !== "Enter")
          return;
        event.preventDefault();
        clearTimeout(timer);
        const term = input.value.trim();
        if (!term) return;
        try {
          const result = await api.get("/api/inventory/lookup", { code: term });
          scanFeedback(true, `${result.item.name} · ${result.item.inv_no}`);
          openItem(result.item.id);
          return;
        } catch {
          /* no exact code match: search by name */
        }
        const found = await search(term);
        if (!found.length) {
          scanFeedback(false, "Kein Gerät gefunden");
          setInline("Kein Gerät gefunden", "danger-text");
          toast(`Kein Gerät zu „${term}“ gefunden.`, "error");
          input.select();
          return;
        }
        if (found.length === 1) {
          scanFeedback(true, `${found[0].name} · ${found[0].inv_no}`);
          openItem(found[0].id);
          return;
        }
        setInline(`${found.length} Treffer – bitte Gerät auswählen`, "warn-text");
        box?.querySelector("[data-pick-item]")?.focus();
      });
    }
  });
}

export function mountGlobalDeviceActions(root, data, ctx) {
  const storages = data.storages?.storages || [];
  root.querySelector("#add-device")?.addEventListener("click", () => openNewDevice(ctx, storages));
  root.querySelector("#add-device-empty")?.addEventListener("click", () => openNewDevice(ctx, storages));
  root.querySelector("#scan-device")?.addEventListener("click", openScanModal);
}

function openBulkActionModal(ids, ctx, kits = []) {
  const storages = ctx.refs?.storages || [];
  openModal({
    title: `Sammelaktion · ${ids.length} Gerät${ids.length === 1 ? "" : "e"}`,
    size: "narrow",
    body: `<p class="muted small">Nur gesetzte Felder werden geändert. Die letzte Aktion lässt sich über den Hinweis rückgängig machen.</p>
      <div class="form-grid mt-2">
        <div class="field span-all"><label for="bulk-status">Status</label><select class="select" id="bulk-status"><option value="">Unverändert</option>${["available", "internal", "maintenance", "defective"].map((value) => `<option value="${value}">${esc(ITEM_STATUS[value]?.[0] || value)}</option>`).join("")}</select></div>
        <div class="field span-all"><label for="bulk-storage">Lagerort</label><select class="select" id="bulk-storage"><option value="">Unverändert</option><option value="__none__">Nicht zugewiesen</option>${storages.map((storage) => `<option value="${esc(storage.id)}">${esc(storage.label || [storage.building, storage.room, storage.cabinet, storage.compartment || storage.shelf].filter(Boolean).join(" · "))}</option>`).join("")}</select></div>
        <div class="field span-all"><label for="bulk-category">Kategorie <span class="faint tiny">(optional)</span></label><input class="input" id="bulk-category" placeholder="Unverändert lassen oder neue Kategorie" /></div>
        <div class="field span-all"><label for="bulk-kit">Set / Kit</label><select class="select" id="bulk-kit"><option value="">Unverändert</option><option value="__none__">Aus allen Sets entfernen</option>${kits.map((kit) => `<option value="${esc(kit.id)}">${esc(kit.name)}</option>`).join("")}</select></div>
        <div class="field span-all"><label for="bulk-archived">Archiv</label><select class="select" id="bulk-archived"><option value="">Unverändert</option><option value="1">Archivieren</option><option value="0">Wiederherstellen</option></select></div>
      </div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="bulk-apply">Änderungen anwenden</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#bulk-apply").addEventListener("click", async (event) => {
        const body = { ids };
        const status = modal.querySelector("#bulk-status").value;
        const storageId = modal.querySelector("#bulk-storage").value;
        const category = modal.querySelector("#bulk-category").value.trim();
        const kitId = modal.querySelector("#bulk-kit").value;
        const archived = modal.querySelector("#bulk-archived").value;
        if (status) body.status = status;
        if (storageId === "__none__") body.storage_id = null;
        else if (storageId) body.storage_id = storageId;
        if (category) body.category = category;
        if (kitId === "__none__") body.kit_id = null;
        else if (kitId) body.kit_id = kitId;
        if (archived) body.archived = archived === "1";
        if (Object.keys(body).length === 1) {
          toast("Bitte mindestens eine Änderung auswählen.", "warn");
          return;
        }
        await withBusy(event.currentTarget, async () => {
          try {
            const result = await api.patch("/api/inventory/items/bulk", body);
            close();
            toastUndo(`${result.updated} Gerät${result.updated === 1 ? "" : "e"} aktualisiert`, async () => {
              await api.patch("/api/inventory/items/bulk", { snapshots: result.previous });
              toast("Änderung rückgängig gemacht");
              refresh();
            });
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
}

async function openDuplicatesModal(ctx) {
  let data;
  try {
    data = await api.get("/api/inventory/duplicates");
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const groups = data.groups || [];
  if (!groups.length) {
    toast("Keine Dubletten gefunden.");
    return;
  }
  openModal({
    title: `Dubletten prüfen · ${data.count || 0} mögliche Dublette${data.count === 1 ? "" : "n"}`,
    size: "wide",
    body: `<p class="muted small mb-2">Wählen Sie je Gruppe das Gerät, das erhalten bleiben soll. Die anderen Geräte werden archiviert; Ausleihen, Reparaturen, Sets und Tickets werden übertragen.</p>
      ${groups.map((group, index) => `<div class="card card--soft mb-2"><div class="card-body">
        <div class="row between"><b>Gruppe ${index + 1}</b><div class="tags">${(group.reasons || []).map((reason) => `<span class="chip">${esc(reason)}</span>`).join("")}</div></div>
        <div class="col mt-2" style="gap:6px">${group.items.map((item, itemIndex) => `<label class="check" style="align-items:flex-start"><input type="radio" name="dup-primary-${index}" value="${esc(item.id)}" ${itemIndex === 0 ? "checked" : ""} />
          <span><b>${esc(item.name)}</b> <span class="mono faint tiny">${esc(item.inv_no)}</span><small>${esc(item.category)} · ${esc(item.storage_label || "Kein Lagerort")} · ${esc(ITEM_STATUS[item.status]?.[0] || item.status)}${item.serial ? ` · SN ${esc(item.serial)}` : ""}</small></span></label>`).join("")}</div>
        <div class="right mt-2"><button class="btn btn--sm btn--soft" data-merge-group="${index}" ${ctx.has("inventory.manage") ? "" : "disabled"}>${icon("copy", 13)} Zusammenführen</button></div>
      </div></div>`).join("")}`,
    footer: `<button class="btn" data-close>Schließen</button>`,
    onMount: (modal, close) => {
      modal.querySelectorAll("[data-merge-group]").forEach((button) => button.addEventListener("click", async () => {
        const index = Number(button.getAttribute("data-merge-group"));
        const group = groups[index];
        const primaryId = modal.querySelector(`input[name="dup-primary-${index}"]:checked`)?.value || group.items[0]?.id;
        const duplicateIds = group.items.filter((item) => item.id !== primaryId).map((item) => item.id);
        const ok = await confirmDialog({
          title: "Dubletten zusammenführen?",
          text: "Das gewählte Hauptgerät bleibt bestehen. Alle anderen Geräte der Gruppe werden archiviert und ihre Verknüpfungen übertragen.",
          confirmLabel: "Zusammenführen"
        });
        if (!ok) return;
        await withBusy(button, async () => {
          try {
            const result = await api.post("/api/inventory/duplicates/merge", { primary_id: primaryId, duplicate_ids: duplicateIds });
            toast(`${result.merged} Dublette${result.merged === 1 ? "" : "n"} zusammengeführt`);
            close();
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      }));
    }
  });
}

export const devicesTab = {
  key: "devices",
  label: "Geräte",
  icon: "box",
  permission: "inventory.view",
  count(data) {
    return data.items?.total;
  },
  async load(ctx, common) {
    const query = ctx.query;
    const [items, summary, kits] = await Promise.all([
      api.get("/api/inventory/items", {
        q: query.get("q") || undefined,
        status: query.get("status") || undefined,
        category: query.get("category") || undefined,
        building: query.get("building") || undefined,
        charge: query.get("charge") || undefined,
        sort: query.get("sort") || "name",
        limit: Number(query.get("limit")) || 60,
        offset: Number(query.get("offset")) || 0
      }),
      api.get("/api/inventory/summary"),
      api.get("/api/inventory/kits").catch(() => ({ kits: [] }))
    ]);
    return { ...common, items, summary, kits: kits.kits || [], pageSize: Number(query.get("limit")) || 60 };
  },
  render(data, ctx) {
    const maintenance = data.summary?.maintenance_due || [];
    const warranty = data.summary?.warranty_due || [];
    const dueNote = maintenance.length || warranty.length
      ? `<div class="note note--warn">${icon("wrench", 15)}<div>${maintenance.length ? `<b>${maintenance.length} Wartung${maintenance.length === 1 ? "" : "en"} fällig oder bald fällig:</b> ${maintenance.slice(0, 4).map((item) => `<a href="#/inventory/${esc(item.id)}">${esc(item.name)}</a>`).join(", ")}${maintenance.length > 4 ? ` +${maintenance.length - 4}` : ""}. ` : ""}${warranty.length ? `<b>${warranty.length} Garantie${warranty.length === 1 ? "" : "en"} laufen in den nächsten 60 Tagen aus.</b>` : ""}</div></div>`
      : "";
    return `${dueNote}<div class="card">${filtersHtml(data, ctx, ctx.query)}${renderSavedViews("inventory", ctx.query, ctx)}${devicesTable(data, ctx)}</div>`;
  },
  mount(root, data, ctx) {
    root.querySelector("#device-filters")?.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      navigateInventory({ q: form.q.value.trim(), category: form.category.value, building: form.building.value, sort: form.sort.value, limit: form.limit?.value || "", offset: "" }, "devices");
    });
    root.querySelectorAll("#device-filters select").forEach((select) => {
      select.addEventListener("change", () => root.querySelector("#device-filters").requestSubmit());
    });
    const pageSize = Number(currentParams().get("limit")) || Number(data.pageSize) || 60;
    const updateLabelButton = () => {
      const count = root.querySelectorAll("[data-item-select]:checked").length;
      const printButton = root.querySelector("#print-labels");
      if (printButton)
        printButton.innerHTML = `${icon("printer", 14)} ${count ? `Etiketten drucken (${count})` : "Etiketten drucken"}`;
      const bulkButton = root.querySelector("#bulk-action");
      if (bulkButton) {
        bulkButton.disabled = !count;
        bulkButton.textContent = count ? `Sammelaktion (${count})` : "Sammelaktion";
      }
    };
    root.querySelector("#select-all")?.addEventListener("change", (event) => {
      root.querySelectorAll("[data-item-select]").forEach((box) => box.checked = event.target.checked);
      updateLabelButton();
    });
    root.querySelectorAll("[data-item-select]").forEach((box) => box.addEventListener("change", updateLabelButton));
    if (!root.querySelector("#print-labels")) {
      const toolbar = root.querySelector(".toolbar");
      if (toolbar) {
        const wrapper = document.createElement("div");
        wrapper.className = "toolbar";
        wrapper.style.paddingTop = "0";
        wrapper.innerHTML = `<select class="select" id="label-template" style="width:auto" aria-label="Etikettenformat">${Object.entries(LABEL_TEMPLATES).map(([key, meta]) => `<option value="${key}" ${key === "medium" ? "selected" : ""}>${esc(meta.label)}</option>`).join("")}</select>
          <button class="btn btn--sm btn--soft" id="print-labels">${icon("printer", 14)} Etiketten drucken</button>
          <button class="btn btn--sm btn--soft" id="bulk-action" disabled>Sammelaktion</button>
          <button class="btn btn--sm btn--soft" id="check-duplicates">${icon("copy", 14)} Dubletten prüfen</button>
          <span class="faint tiny">Auswählen, dann Etiketten drucken oder mehrere Geräte gemeinsam bearbeiten.</span>`;
        toolbar.after(wrapper);
      }
    }
    root.querySelector("#print-labels")?.addEventListener("click", () => {
      const ids = [...root.querySelectorAll("[data-item-select]:checked")].map((box) => box.getAttribute("data-item-select"));
      printLabels(ids, root.querySelector("#label-template")?.value || "");
    });
    root.querySelector("#bulk-action")?.addEventListener("click", () => {
      const ids = [...root.querySelectorAll("[data-item-select]:checked")].map((box) => box.getAttribute("data-item-select"));
      if (ids.length) openBulkActionModal(ids, ctx, data.kits || []);
    });
    root.querySelector("#check-duplicates")?.addEventListener("click", () => openDuplicatesModal(ctx));
    const offset = Number(currentParams().get("offset")) || 0;
    root.querySelector("#page-next")?.addEventListener("click", () => navigateInventory({ offset: offset + pageSize }, "devices"));
    root.querySelector("#page-prev")?.addEventListener("click", () => navigateInventory({ offset: Math.max(0, offset - pageSize) }, "devices"));
    mountSavedViews(root, "inventory", ctx.query, ctx);
    updateLabelButton();
  }
};
