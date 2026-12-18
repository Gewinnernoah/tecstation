import { api } from "../api.js";
import { refresh } from "../router.js";
import { badge, emptyState, esc, fmtDateTime, icon, toast } from "../ui.js";
import { openFormModal } from "../form-modal.js";
import { CONSUMABLE_CATEGORY_LABELS, CONSUMABLE_REASON_LABELS } from "../../../shared/domain.js";

export function consumablesHtml(data, ctx) {
  const rows = data.consumables?.consumables || [];
  return `<div class="card">
    <div class="card-head">${icon("tag", 17)}<h3>Verbrauchsmaterial & Bestand</h3><span class="grow"></span>
      <span class="faint tiny">${data.consumables?.low_count || 0} unter Mindestbestand</span>
      ${ctx.has("inventory.manage") ? `<button class="btn btn--sm btn--primary" id="add-consumable">${icon("plus", 14)} Artikel hinzufügen</button>` : ""}</div>
    <div class="card-body card-body--flush">
      ${rows.length ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>Artikel</th><th>Kategorie</th><th class="num">Bestand</th><th class="num">Minimum</th><th class="num">Verwendet / 90 Tage</th><th>Reichweite</th><th>Standort</th><th></th></tr></thead>
          <tbody>${rows.map((c) => `<tr>
                <td><div class="cell-main">${esc(c.name)}</div>${c.supplier ? `<div class="cell-sub">${esc(c.supplier)}</div>` : ""}</td>
                <td><span class="chip">${esc(CONSUMABLE_CATEGORY_LABELS[c.category] || c.category)}</span></td>
                <td class="num ${c.low ? "danger-text" : ""}"><b>${c.qty}</b> ${esc(c.unit)}</td>
                <td class="num">${c.min_qty}</td>
                <td class="num">${Math.round(c.used_90d || 0)}</td>
                <td>${c.low ? badge(`Nachbestellen: ${c.suggested_order}`, "crit") : c.days_left != null ? `<span class="small">${c.days_left} Tage</span>` : `<span class="faint small">—</span>`}</td>
                <td class="cell-sub">${esc(c.storage_label || "—")}</td>
                <td class="right">${ctx.has("inventory.manage") ? `<button class="btn btn--sm btn--ghost" data-adjust="${esc(c.id)}" data-name="${esc(c.name)}" data-qty="${c.qty}" data-unit="${esc(c.unit)}">Anpassen</button>` : ""}</td>
              </tr>`).join("")}</tbody></table></div>` : emptyState({ iconName: "tag", title: "Kein Verbrauchsmaterial erfasst", text: "Erfassen Sie Klebeband, Batterien, Adapter und Kabel, um Warnungen bei niedrigem Bestand zu erhalten.", action: ctx.has("inventory.manage") ? `<button class="btn btn--soft btn--sm" id="add-consumable-empty">Artikel hinzufügen</button>` : "" })}
    </div>
  </div>
  <div class="card">
    <div class="card-head">${icon("list", 17)}<h3>Letzte Bestandsbewegungen</h3></div>
    <div class="card-body card-body--flush"><div class="table-wrap"><table class="table table-compact">
      <thead><tr><th>Wann</th><th>Artikel</th><th class="num">Änderung</th><th class="num">Bestand</th><th>Grund</th><th>Von</th></tr></thead>
      <tbody>${(data.consumables?.moves || []).map((m) => `<tr><td class="cell-sub">${esc(fmtDateTime(m.ts))}</td><td>${esc(m.consumable_name)}</td>
            <td class="num ${m.delta < 0 ? "danger-text" : "ok-text"}">${m.delta > 0 ? "+" : ""}${m.delta}</td>
            <td class="num">${m.balance}</td><td class="cell-sub">${esc(CONSUMABLE_REASON_LABELS[m.reason] || m.reason || "—")}</td><td class="cell-sub">${esc(m.user_name || "System")}</td></tr>`).join("")}</tbody></table></div></div>
  </div>`;
}

export function openConsumableModal(ctx, storages) {
  openFormModal({
    title: "Verbrauchsmaterial hinzufügen",
    size: "wide",
    body: `<form id="consumable-form" class="form-grid">
      <div class="field span-2"><label>Name *</label><input class="input" name="name" required placeholder="Gewebeband 50 mm" /></div>
      <div class="field"><label>Kategorie</label><select class="select" name="category">
        ${Object.entries(CONSUMABLE_CATEGORY_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></div>
      <div class="field"><label>Einheit</label><input class="input" name="unit" value="Stück" /></div>
      <div class="field"><label>Aktueller Bestand</label><input class="input" type="number" name="qty" min="0" step="1" value="0" /></div>
      <div class="field"><label>Mindestbestand</label><input class="input" type="number" name="min_qty" min="0" step="1" value="0" /></div>
      <div class="field"><label>Nachbestellmenge</label><input class="input" type="number" name="reorder_qty" min="0" step="1" value="0" /></div>
      <div class="field"><label>Lieferant</label><input class="input" name="supplier" /></div>
      <div class="field"><label>Lagerort</label><select class="select" name="storage_id"><option value="">—</option>${storages.map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join("")}</select></div>
      <div class="field"><label>Preis pro Einheit (€)</label><input class="input" type="number" name="price" min="0" step="0.01" /></div>
      <div class="field span-all"><label>Notizen</label><input class="input" name="notes" /></div>
    </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="consumable-save">Artikel hinzufügen</button>`,
    submitId: "consumable-save",
    validate: ({ form }) => (form?.reportValidity() ? null : "Bitte die Pflichtfelder ausfüllen."),
    onSubmit: ({ form }) => api.post("/api/inventory/consumables", {
      name: form.name.value.trim(),
      category: form.category.value,
      unit: form.unit.value.trim() || "Stück",
      qty: Number(form.qty.value) || 0,
      min_qty: Number(form.min_qty.value) || 0,
      reorder_qty: Number(form.reorder_qty.value) || 0,
      supplier: form.supplier.value.trim(),
      storage_id: form.storage_id.value || null,
      price_cents: Math.round(Number(form.price.value || 0) * 100),
      notes: form.notes.value.trim()
    }),
    onSuccess: () => toast("Verbrauchsmaterial hinzugefügt"),
    refresh,
  });
}

export function openAdjustModal(id, name, qty, unit) {
  openFormModal({
    title: `Bestand anpassen · ${name}`,
    size: "narrow",
    body: `<p class="muted small">Aktueller Bestand: <b>${qty} ${esc(unit)}</b>. Eine positive Zahl bucht eine Nachbestellung, eine negative Zahl einen Verbrauch.</p>
      <form id="adjust-form" class="form-grid mt-2">
        <div class="field"><label for="adj-delta">Änderung</label><input class="input" id="adj-delta" type="number" step="1" value="-1" /></div>
        <div class="field"><label for="adj-reason">Grund</label><input class="input" id="adj-reason" value="${esc(CONSUMABLE_REASON_LABELS.consume)}" /></div>
      </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="adj-save">Übernehmen</button>`,
    submitId: "adj-save",
    validate: ({ root }) => (Number(root.querySelector("#adj-delta").value) ? null : "Bitte einen Betrag ungleich null eingeben."),
    onSubmit: ({ root }) => api.post(`/api/inventory/consumables/${id}/adjust`, {
      delta: Number(root.querySelector("#adj-delta").value),
      reason: root.querySelector("#adj-reason").value.trim() || undefined
    }),
    onSuccess: (result) => toast(`Bestand aktualisiert: ${result.qty} ${unit}`),
    refresh,
  });
}

export const consumablesTab = {
  key: "consumables",
  label: "Verbrauchsmaterial",
  icon: "tag",
  permission: "inventory.view",
  count(data) {
    return data.consumables?.low_count;
  },
  async load(ctx, common) {
    const consumables = await api.get("/api/inventory/consumables");
    return { ...common, consumables };
  },
  render(data, ctx) {
    return consumablesHtml(data, ctx);
  },
  mount(root, data, ctx) {
    root.querySelector("#add-consumable")?.addEventListener("click", () => openConsumableModal(ctx, data.storages?.storages || []));
    root.querySelector("#add-consumable-empty")?.addEventListener("click", () => openConsumableModal(ctx, data.storages?.storages || []));
    root.querySelectorAll("[data-adjust]").forEach((button) => {
      button.addEventListener("click", () => openAdjustModal(button.getAttribute("data-adjust"), button.getAttribute("data-name"), Number(button.getAttribute("data-qty")), button.getAttribute("data-unit")));
    });
  }
};
