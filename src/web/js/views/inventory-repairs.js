import { api } from "../api.js";
import { refresh } from "../router.js";
import { badge, emptyState, esc, fmtDate, icon, REPAIR_SEVERITY, REPAIR_STATUS, toast } from "../ui.js";
import { openFormModal } from "../form-modal.js";
import { printRepairIntake } from "./shared.js";

export function repairsHtml(data, ctx) {
  return `<div class="card">
    <div class="card-head">${icon("wrench", 17)}<h3>Reparatur- und Schadensmeldungen</h3><span class="grow"></span>
      <span class="faint tiny">Aufnahmeformulare, Fotodokumentation und Reparaturverlauf</span></div>
    <div class="card-body card-body--flush">
      ${(data.repairs?.repairs || []).length ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>Meldung</th><th>Gerät</th><th>Schweregrad</th><th>Status</th><th>Gemeldet</th><th>Fotos</th><th></th></tr></thead>
          <tbody>${data.repairs.repairs.map((repair) => `<tr>
                <td><div class="cell-main mono">${esc(repair.code)}</div><div class="cell-sub">${esc(repair.reporter_name || "")}</div></td>
                <td><a class="table-link" href="#/inventory/${esc(repair.item_id)}">${esc(repair.item_name)}</a><div class="cell-sub mono">${esc(repair.inv_no)}</div></td>
                <td>${badge(...(REPAIR_SEVERITY[repair.severity] || [repair.severity, "neutral"]))}</td>
                <td>${badge(...(REPAIR_STATUS[repair.status] || [repair.status, "neutral"]))}</td>
                <td class="cell-sub">${esc(fmtDate(repair.created_at))}</td>
                <td>${repair.photo_count ? `<span class="chip">${icon("image", 12)} ${repair.photo_count}</span>` : `<span class="faint tiny">—</span>`}</td>
                <td class="right"><div class="btn-row" style="justify-content:flex-end">
                  <button class="btn btn--sm btn--ghost" data-print-repair="${esc(repair.id)}">${icon("printer", 13)} Aufnahme</button>
                  ${ctx.has("inventory.manage") ? `<button class="btn btn--sm btn--soft" data-edit-repair="${esc(repair.id)}">Bearbeiten</button>` : ""}
                </div></td></tr>`).join("")}</tbody></table></div>` : emptyState({ iconName: "wrench", title: "Keine Reparaturen erfasst", text: "Schadensmeldungen aus Rückgaben oder von Geräteseiten erscheinen hier.", action: `<a class="btn btn--soft btn--sm" href="#/inventory">${icon("box", 13)} Gerät öffnen</a>` })}
    </div>
  </div>`;
}

export async function openEditRepair(repairId, ctx) {
  let data;
  try {
    data = await api.get("/api/inventory/repairs");
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const repair = (data.repairs || []).find((entry) => entry.id === repairId);
  if (!repair) {
    toast("Meldung nicht gefunden.", "error");
    return;
  }
  openFormModal({
    title: `Reparatur aktualisieren · ${repair.code}`,
    body: `<div class="row mb-2"><div><b>${esc(repair.item_name)}</b><div class="faint tiny mono">${esc(repair.inv_no)}</div></div></div>
      <div class="note mb-2">${icon("info", 14)}<div>${esc(repair.issue)}</div></div>
      <form id="repair-form" class="form-grid form-grid--2">
        <div class="field"><label for="repair-status">Status</label><select class="select" id="repair-status">
          ${Object.entries(REPAIR_STATUS).map(([value, [label]]) => `<option value="${value}" ${repair.status === value ? "selected" : ""}>${label}</option>`).join("")}
        </select></div>
        <div class="field"><label for="repair-cost">Kosten (€)</label><input class="input" id="repair-cost" type="number" step="0.01" min="0" value="${((repair.cost_cents || 0) / 100).toFixed(2)}" /></div>
        <div class="field span-2"><label for="repair-vendor">Werkstatt / Dienstleister</label><input class="input" id="repair-vendor" value="${esc(repair.vendor || "")}" /></div>
        <div class="field span-2"><label for="repair-resolution">Lösung</label><textarea class="textarea" id="repair-resolution" placeholder="Was wurde gemacht? Ersetzte Teile, durchgeführte Tests …">${esc(repair.resolution || "")}</textarea></div>
      </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="repair-save">Speichern</button>`,
    submitId: "repair-save",
    onSubmit: ({ root }) => api.patch(`/api/inventory/repairs/${repair.id}`, {
      status: root.querySelector("#repair-status").value,
      cost_cents: Math.round(Number(root.querySelector("#repair-cost").value || 0) * 100),
      vendor: root.querySelector("#repair-vendor").value.trim(),
      resolution: root.querySelector("#repair-resolution").value.trim()
    }),
    onSuccess: () => toast("Reparatur aktualisiert"),
    refresh,
  });
}

export const repairsTab = {
  key: "repairs",
  label: "Reparaturen",
  icon: "wrench",
  permission: "inventory.manage",
  count(data) {
    return data.repairs?.repairs?.filter((repair) => repair.status !== "done" && repair.status !== "unrepairable").length;
  },
  async load(ctx, common) {
    const repairs = await api.get("/api/inventory/repairs");
    return { ...common, repairs };
  },
  render(data, ctx) {
    return repairsHtml(data, ctx);
  },
  mount(root, data, ctx) {
    root.querySelectorAll("[data-print-repair]").forEach((button) => button.addEventListener("click", () => printRepairIntake(button.getAttribute("data-print-repair"))));
    root.querySelectorAll("[data-edit-repair]").forEach((button) => button.addEventListener("click", () => openEditRepair(button.getAttribute("data-edit-repair"), ctx)));
  }
};
