import { api } from "../api.js";
import { refresh } from "../router.js";
import { badge, confirmDialog, emptyState, esc, icon, ITEM_STATUS, openModal, scanFeedback, toast, validateCombobox } from "../ui.js";
import { openFormModal } from "../form-modal.js";
import { printStorageLabels, roomComboboxHtml } from "./shared.js";
import { roomText } from "../../../shared/domain.js";

function storagePlaceLabel(storage) {
  if (storage?.compartment) return `Fach ${storage.compartment}`;
  return storage?.shelf || "—";
}

export function mapHtml(map, _kits, ctx) {
  const buildings = map?.buildings || [];
  return `<div class="page" style="gap:16px">
    ${buildings.length ? buildings.map((building) => `<div class="card"><div class="card-head">${icon("building", 17)}<h3>${esc(building.building)}</h3>
              <span class="grow"></span><span class="faint tiny">${building.rooms.length} Räume</span></div>
              <div class="card-body"><div class="grid grid--3">
                ${building.rooms.map((room) => `<div class="card card--soft"><div class="card-head"><h3>${esc(roomText(room.room))}</h3></div><div class="card-body" style="padding:12px">
                      ${room.cabinets.map((cabinet) => `<div class="mb-2"><div class="section-title" style="margin-bottom:4px">${esc(cabinet.cabinet)}</div>
                            ${cabinet.shelves.map((shelf) => `<div style="padding:7px 0;border-bottom:1px solid var(--border-soft)">
                                  <div class="row between" style="gap:6px;align-items:center"><span class="small"><b>${esc(storagePlaceLabel(shelf.storage))}</b></span>
                                    <span class="row" style="gap:5px;align-items:center"><span class="faint tiny">${shelf.items.length} Gerät${shelf.items.length === 1 ? "" : "e"}</span>
                                      <button class="btn btn--sm btn--ghost" type="button" data-print-storage="${esc(shelf.storage.id)}" title="Standort-Etikett drucken" aria-label="Standort-Etikett für ${esc(shelf.label)} drucken">${icon("qr", 13)} Etikett</button></span></div>
                                  <div class="tags mt-1">${shelf.items.slice(0, 8).map((item) => `<a class="chip chip--button" href="#/inventory/${esc(item.id)}" title="${esc(item.category)}">${esc(item.name)}</a>`).join("")}${shelf.items.length > 8 ? `<span class="chip">+${shelf.items.length - 8}</span>` : ""}</div>
                                </div>`).join("")}</div>`).join("")}
                    </div></div>`).join("")}
              </div></div></div>`).join("") : emptyState({ iconName: "map", title: "Noch keine Lagerorte", text: "Legen Sie Räume, Schränke und Fächer an, damit jedes Gerät eine exakte Position hat.", action: `<button class="btn btn--primary btn--sm" id="add-storage-empty">Lagerort hinzufügen</button>` })}
  </div>`;
}

export function kitsHtml(kits, ctx) {
  const list = Array.isArray(kits) ? kits : kits?.kits || [];
  return `<div class="card"><div class="card-head">${icon("layers", 17)}<h3>Geräte-Sets</h3><span class="grow"></span><span class="faint tiny">werden bei der Raumreservierung automatisch empfohlen</span>
      ${ctx.has("inventory.manage") ? `<button class="btn btn--sm btn--primary" id="add-kit">${icon("plus", 13)} Set hinzufügen</button>` : ""}</div>
    <div class="card-body">
      ${list.length ? `<div class="grid grid--3">${list.map((kit) => `<div class="card card--soft"><div class="card-body">
                <div class="row between"><b>${esc(kit.name)}</b><span class="row" style="gap:4px">${kit.room_type ? badge(kit.room_type, "info") : ""}<button class="btn btn--sm btn--ghost" data-check-kit="${esc(kit.id)}">${icon("scan", 13)} Prüfen</button>${ctx.has("inventory.manage") ? `<button class="btn btn--sm btn--ghost btn--icon" data-edit-kit="${esc(kit.id)}" title="Set bearbeiten">${icon("edit", 13)}</button>` : ""}</span></div>
                <div class="faint small mt-1">${esc(kit.description || "")}</div>
                <div class="tags mt-2">${kit.items.map((item) => `<a class="chip chip--button" href="#/inventory/${esc(item.id)}">${esc(item.name)}</a>`).join("")}</div>
                <div class="faint tiny mt-2">${kit.items.filter((i) => i.status === "available").length}/${kit.items.length} jetzt verfügbar</div>
              </div></div>`).join("")}</div>` : emptyState({ iconName: "layers", title: "Noch keine Gerätesets", text: "Sets bündeln Beamer, Adapter und Kabel, damit Lehrkräfte die komplette Ausstattung in einem Schritt reservieren können." })}
    </div>
  </div>`;
}

export async function openNewStorage() {
  let rooms = [];
  let roomLoadFailed = false;
  try {
    const data = await api.get("/api/rooms");
    rooms = data.rooms || [];
  } catch {
    roomLoadFailed = true;
  }
  const useRoomPicker = rooms.length > 0;
  const roomField = useRoomPicker
    ? `<div class="field"><label for="storage-room-search">Raum *</label>${roomComboboxHtml({ id: "storage-room", rooms, allowEmpty: false, placeholder: "Raum suchen – z. B. R103 oder Medienlabor …", emptyHint: "Bitte Raumname oder Nummer eingeben, z. B. R103." })}<div class="hint">Gebäude und Raum werden aus der Auswahl übernommen.</div></div>`
    : roomLoadFailed
      ? `<div class="note note--warn">${icon("info", 15)}<div>Die Raumliste ist nicht verfügbar. Gebäude und Raum können weiterhin frei eingegeben werden.</div></div>
        <div class="field"><label>Gebäude *</label><input class="input" name="building" required placeholder="Gebäude A" /></div>
        <div class="field"><label>Raum</label><input class="input" name="room" placeholder="TEC-Raum" /></div>`
      : `<div class="note note--info">${icon("info", 15)}<div>Es sind noch keine Räume angelegt. <a href="#/rooms">Zuerst einen Raum anlegen</a> oder Gebäude und Raum frei eingeben.</div></div>
        <div class="field"><label>Gebäude *</label><input class="input" name="building" required placeholder="Gebäude A" /></div>
        <div class="field"><label>Raum</label><input class="input" name="room" placeholder="TEC-Raum" /></div>`;
  openFormModal({
    title: "Lagerort hinzufügen",
    size: "narrow",
    body: `<form id="storage-form" class="col" style="gap:12px">
      ${roomField}
      <div class="field"><label>Schrank</label><input class="input" name="cabinet" placeholder="z. B. Schrank B3" maxlength="80" /></div>
      <div class="field"><label>Fach-ID <span class="faint tiny">(optional)</span></label><input class="input" name="compartment" placeholder="z. B. a2" maxlength="40" /><div class="hint">Freie Bezeichnung für das Fach, z. B. a2.</div></div>
      <div class="field"><label>Notizen</label><input class="input" name="notes" maxlength="500" /></div>
    </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="storage-save">Lagerort hinzufügen</button>`,
    submitId: "storage-save",
    validate: ({ root, form }) => {
      if (!form?.reportValidity()) return "Bitte die Pflichtfelder ausfüllen.";
      if (useRoomPicker && !validateCombobox(root, "storage-room")) return "Bitte einen Raum aus der Liste auswählen.";
      return null;
    },
    onSubmit: ({ form }) => {
      const payload = {
        cabinet: form.cabinet.value.trim(),
        compartment: form.compartment.value.trim(),
        notes: form.notes.value.trim()
      };
      if (useRoomPicker) {
        payload.room_id = form.querySelector("#storage-room")?.value || "";
      } else {
        payload.building = form.building.value.trim();
        payload.room = form.room.value.trim();
      }
      return api.post("/api/inventory/storages", payload);
    },
    onSuccess: () => toast("Lagerort angelegt"),
    refresh,
  });
}

export async function openKitEditor(kit, kits, ctx) {
  let allItems;
  try {
    const data = await api.get("/api/inventory/items", { limit: 500, sort: "category" });
    allItems = data.items || [];
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const selected = new Map((kit?.items || []).map((item) => [item.id, item]));
  const rows = allItems.map((item) => {
    const chosen = selected.get(item.id);
    return `<div class="switch-row kit-pick" data-kit-search="${esc(`${item.name} ${item.inv_no} ${item.category}`.toLowerCase())}">
      <label class="check grow"><input type="checkbox" data-kit-item="${esc(item.id)}" ${chosen ? "checked" : ""} />
        <span><b class="small">${esc(item.name)}</b><small class="mono">${esc(item.inv_no)} · ${esc(item.category)} · ${esc(ITEM_STATUS[item.status]?.[0] || item.status)}</small></span></label>
      <input class="input" type="number" min="1" max="50" value="${chosen?.qty || 1}" data-kit-qty="${esc(item.id)}" ${chosen ? "" : "disabled"} style="width:72px" aria-label="Menge für ${esc(item.name)}" />
    </div>`;
  }).join("");
  openFormModal({
    title: kit ? `Set bearbeiten: ${kit.name}` : "Neues Geräteset",
    size: "wide",
    body: `<form id="kit-form" class="form-grid">
      <div class="field span-2"><label>Name *</label><input class="input" name="name" required value="${esc(kit?.name || "")}" placeholder="Präsentationsset" /></div>
      <div class="field"><label>Raumtyp / Einsatz</label><input class="input" name="room_type" value="${esc(kit?.room_type || "")}" placeholder="Präsentation" /></div>
      <div class="field span-all"><label>Beschreibung</label><input class="input" name="description" value="${esc(kit?.description || "")}" placeholder="Beamer, Adapter und Verlängerung für Präsentationen" /></div>
      <div class="field span-all"><div class="row between"><label>Enthaltene Geräte</label><span class="faint tiny">Menge pro Ausleihe</span></div>
        <div class="input-icon mt-1">${icon("search", 15)}<input class="input" id="kit-filter" placeholder="Geräte filtern…" autocomplete="off" /></div>
        <div class="col mt-1" style="max-height:360px;overflow:auto;border:1px solid var(--border);border-radius:10px;padding:0 12px">
          ${rows || `<div class="empty" style="padding:24px"><p class="faint">Keine Geräte im Inventar.</p></div>`}
        </div>
      </div>
    </form>`,
    footer: `${kit ? `<button class="btn btn--danger" id="kit-delete">${icon("trash", 15)} Set löschen</button>` : ""}<span class="grow"></span><button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="kit-save">${icon("check", 16)} Speichern</button>`,
    submitId: "kit-save",
    validate: ({ root, form }) => {
      if (!form?.reportValidity())
        return "Bitte die Pflichtfelder ausfüllen.";
      if (!root.querySelector("[data-kit-item]:checked"))
        return "Wählen Sie mindestens ein Gerät für das Set.";
      return null;
    },
    onSubmit: ({ root, form }) => {
      const items = [...root.querySelectorAll("[data-kit-item]:checked")].map((checkbox) => {
        const id = checkbox.getAttribute("data-kit-item");
        const qty = Number(root.querySelector(`[data-kit-qty="${id}"]`)?.value) || 1;
        return { item_id: id, qty: Math.max(1, Math.min(50, qty)) };
      });
      const payload = {
        name: form.name.value.trim(),
        room_type: form.room_type.value.trim(),
        description: form.description.value.trim(),
        items
      };
      return kit ? api.patch(`/api/inventory/kits/${kit.id}`, payload) : api.post("/api/inventory/kits", payload);
    },
    onSuccess: () => toast(kit ? "Set aktualisiert" : "Set angelegt"),
    refresh: () => ctx.refresh(),
    onMount: ({ root, close }) => {
      root.querySelector("#kit-filter")?.addEventListener("input", (event) => {
        const term = event.target.value.trim().toLowerCase();
        root.querySelectorAll(".kit-pick").forEach((row) => {
          row.classList.toggle("hidden", Boolean(term) && !row.getAttribute("data-kit-search").includes(term));
        });
      });
      root.querySelectorAll("[data-kit-item]").forEach((checkbox) => {
        const syncQuantity = () => {
          const input = root.querySelector(`[data-kit-qty="${checkbox.getAttribute("data-kit-item")}"]`);
          if (input)
            input.disabled = !checkbox.checked;
        };
        checkbox.addEventListener("change", syncQuantity);
        syncQuantity();
      });
      root.querySelector("#kit-delete")?.addEventListener("click", async () => {
        const ok = await confirmDialog({ title: `Set „${kit.name}“ löschen?`, text: "Das Set wird entfernt. Die enthaltenen Geräte bleiben im Inventar.", confirmLabel: "Set löschen", danger: true });
        if (!ok)
          return;
        try {
          await api.del(`/api/inventory/kits/${kit.id}`);
          toast("Set gelöscht");
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}

function openKitCheck(kit) {
  let codes = [];
  openModal({
    title: `Set prüfen · ${kit.name}`,
    size: "wide",
    body: `<div class="scanner mb-2"><input class="input scan-input" id="kit-check-scan" placeholder="Gerät scannen oder Inventarnummer eingeben…" autocomplete="off" />
        <div class="scanner-hint"><span>Nach jedem Scan Enter drücken</span><span id="kit-check-feedback" class="ok-text"></span></div></div>
      <div id="kit-check-body">${emptyState({ iconName: "scan", title: "Bereit zum Prüfen", text: "Scannen Sie die Geräte des Sets. Fehlende Teile werden sofort angezeigt." })}</div>`,
    footer: `<button class="btn" id="kit-check-reset">Scans zurücksetzen</button><span class="grow"></span><button class="btn" data-close>Schließen</button>`,
    onMount: (modal, close) => {
      const input = modal.querySelector("#kit-check-scan");
      const body = modal.querySelector("#kit-check-body");
      const feedback = modal.querySelector("#kit-check-feedback");
      let previousExtras = 0;
      const refresh = async () => {
        try {
          const result = await api.post(`/api/inventory/kits/${kit.id}/scan`, { codes });
          const complete = result.complete;
          const scannedRequired = result.expected.filter((entry) => !entry.optional).reduce((sum, entry) => sum + Math.min(entry.qty, entry.scanned_qty), 0);
          const requiredTotal = result.expected.filter((entry) => !entry.optional).reduce((sum, entry) => sum + entry.qty, 0);
          feedback.textContent = complete ? "Vollständig" : `${scannedRequired}/${requiredTotal} Pflichtteile gescannt`;
          feedback.className = complete ? "ok-text" : "warn-text";
          body.innerHTML = `<div class="metric-strip mb-2">
              <div><b class="${complete ? "ok-text" : "warn-text"}">${result.completeness_pct}%</b><span>vollständig</span></div>
              <div><b class="${result.missing.length ? "danger-text" : "ok-text"}">${result.missing.length}</b><span>fehlt</span></div>
              <div><b>${result.scanned_count}</b><span>Scans</span></div>
              <div><b class="${result.available_now ? "ok-text" : "warn-text"}">${result.available_now ? "Ja" : "Nein"}</b><span>jetzt verfügbar</span></div>
            </div>
            <div class="section-title">Set-Teile</div>
            <div class="col" style="gap:6px">${result.expected.map((entry) => `<div class="row between" style="border:1px solid var(--border);border-radius:8px;padding:7px 10px">
                <div><b class="small">${esc(entry.name)}</b> <span class="faint tiny mono">${esc(entry.inv_no)}</span><div class="faint tiny">${esc(entry.category)}${entry.optional ? " · optional" : ""}${entry.active_loan ? ` · ausgeliehen (${esc(entry.active_loan)})` : entry.available ? "" : ` · ${esc(ITEM_STATUS[entry.status]?.[0] || entry.status)}`}</div></div>
                <div class="row" style="gap:6px">${entry.scanned_qty >= entry.qty ? badge(`${entry.scanned_qty}/${entry.qty}`, "ok") : entry.scanned_qty ? badge(`${entry.scanned_qty}/${entry.qty}`, "warn") : badge(`0/${entry.qty}`, entry.optional ? "neutral" : "crit")}</div></div>`).join("")}</div>
            ${result.extras.length ? `<div class="section-title mt-2">Zusätzliche oder unbekannte Scans</div><div class="tags">${result.extras.map((extra) => `<span class="chip chip--warn">${esc(extra.name || extra.code)}${extra.reason ? ` · ${esc(extra.reason)}` : ""}</span>`).join("")}</div>` : ""}`;
          const hasNewExtra = result.extras.length > previousExtras;
          previousExtras = result.extras.length;
          scanFeedback(complete || !hasNewExtra, complete ? `${result.kit.name}: vollständig` : hasNewExtra ? "Unbekannter oder zusätzlicher Code" : "Scan erfasst");
        } catch (err) {
          scanFeedback(false, "Prüfung fehlgeschlagen");
          toast(err.message, "error");
        }
      };
      const attach = () => {
        const field = modal.querySelector("#kit-check-scan");
        if (!field) return;
        field.focus();
        field.addEventListener("keydown", async (event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          const code = field.value.trim();
          if (!code) return;
          field.value = "";
          codes.push(code);
          await refresh();
          field.focus();
        });
      };
      attach();
      modal.querySelector("#kit-check-reset")?.addEventListener("click", async () => {
        codes = [];
        previousExtras = 0;
        await refresh();
        input?.focus();
      });
    }
  });
}

function mountStorageActions(root) {
  if (!root.querySelector("#add-storage")) {
    const head = root.querySelector(".page-head .page-actions");
    if (head) {
      const button = document.createElement("button");
      button.className = "btn btn--soft";
      button.id = "add-storage";
      button.innerHTML = `${icon("plus", 15)} Lagerort hinzufügen`;
      head.prepend(button);
    }
  }
  root.querySelector("#add-storage")?.addEventListener("click", () => void openNewStorage());
  root.querySelector("#add-storage-empty")?.addEventListener("click", () => void openNewStorage());
  root.querySelectorAll("[data-print-storage]").forEach((button) =>
    button.addEventListener("click", () => void printStorageLabels([button.getAttribute("data-print-storage") || ""])));
}

export const mapTab = {
  key: "map",
  label: "Lagerortkarte",
  icon: "map",
  permission: "inventory.view",
  async load(ctx, common) {
    const map = await api.get("/api/inventory/map");
    return { ...common, map };
  },
  render(data, ctx) {
    return mapHtml(data.map, null, ctx);
  },
  mount(root, data, ctx) {
    mountStorageActions(root);
  }
};

export const kitsTab = {
  key: "kits",
  label: "Geräte-Sets",
  icon: "layers",
  permission: "inventory.view",
  count(data) {
    return data.kits?.kits?.length;
  },
  async load(ctx, common) {
    const kits = await api.get("/api/inventory/kits");
    return { ...common, kits };
  },
  render(data, ctx) {
    return kitsHtml(data.kits, ctx);
  },
  mount(root, data, ctx) {
    const kits = data.kits?.kits || [];
    root.querySelector("#add-kit")?.addEventListener("click", () => void openKitEditor(null, kits, ctx));
    root.querySelectorAll("[data-edit-kit]").forEach((button) => button.addEventListener("click", () => {
      const kit = kits.find((entry) => entry.id === button.getAttribute("data-edit-kit"));
      void openKitEditor(kit || null, kits, ctx);
    }));
    root.querySelectorAll("[data-check-kit]").forEach((button) => button.addEventListener("click", () => {
      const kit = kits.find((entry) => entry.id === button.getAttribute("data-check-kit"));
      if (kit) openKitCheck(kit);
    }));
  }
};
