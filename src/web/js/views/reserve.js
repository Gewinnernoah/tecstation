import { api } from "../api.js";
import { roomDisplayLabel } from "../../../shared/domain.js";
import { page } from "../router.js";
import { emptyState, esc, fmtDate, fmtDateTime, fmtTime, icon, setComboboxValue, toast, validateCombobox, wireComboboxes, withBusy } from "../ui.js";
import { pageHeader, roomComboboxHtml } from "./shared.js";

var DURATIONS = [
  [45, "Einzelstunde · 45 Min."],
  [90, "Doppelstunde · 90 Min."],
  [135, "Dreifachstunde · 135 Min."],
  [180, "Halber Tag · 3 Std."],
  [480, "Schultag · 8 Std."]
];
var selection = new Set();
var catalogFilters = {
  type: "all",
  category: "",
  availableOnly: false,
  search: "",
  sort: "recommended"
};

const CATALOG_TONES = ["mint", "blue", "amber", "violet", "rose", "cyan"];
const CATEGORY_ICONS = [
  ["beamer", "projector"],
  ["projektor", "projector"],
  ["dokumentenkamera", "camera"],
  ["kamera", "camera"],
  ["laptop", "laptop"],
  ["notebook", "laptop"],
  ["tablet", "tablet"],
  ["ipad", "tablet"],
  ["ladetasche", "tablet"],
  ["lautsprecher", "speaker"],
  ["audio", "speaker"],
  ["mikrofon", "mic"],
  ["presenter", "monitor"],
  ["adapter", "cable"],
  ["kabel", "cable"],
  ["zubehör", "toolbox"],
  ["zubehoer", "toolbox"]
];

function toMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || ""));
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

function schedulePeriods(schedule) {
  return (schedule?.periods || []).filter((period) => period && period.start && period.end);
}

function defaults(ctx) {
  const now = new Date();
  const periods = schedulePeriods(ctx?.refs?.schedule).filter((period) => !period.break);
  const current = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const suggestion = periods.find((period) => period.end > current) || null;
  let start = suggestion?.start || "";
  let duration = suggestion ? String(Math.max(15, toMinutes(suggestion.end) - toMinutes(suggestion.start) || 45)) : "90";
  if (!start) {
    now.setMinutes(now.getMinutes() < 30 ? 30 : 60, 0, 0);
    start = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }
  return {
    date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
    start,
    duration
  };
}

function baseName(name) {
  const raw = String(name ?? "").trim();
  return raw.replace(/\s*#\d+\s*$/, "").trim() || raw || "Medium";
}

function catalogTone(text) {
  const value = String(text ?? "");
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) hash = (hash * 31 + value.charCodeAt(index)) | 0;
  return CATALOG_TONES[Math.abs(hash) % CATALOG_TONES.length];
}

function catalogIcon(category) {
  const key = String(category ?? "").toLowerCase();
  const match = CATEGORY_ICONS.find(([needle]) => key.includes(needle));
  return match ? match[1] : "box";
}

async function load(ctx) {
  const query = ctx.query;
  const base = defaults(ctx);
  const roomId = query.get("room_id") || "";
  const date = query.get("date") || base.date;
  const start = query.get("start") || base.start;
  const duration = Number(query.get("duration")) || 90;
  const from = new Date(`${date}T${start}`).getTime();
  const to = from + duration * 60000;
  const series = query.get("series") === "1";
  const weeks = Math.max(2, Math.min(26, Math.round(Number(query.get("weeks")) || 4)));
  // The period is only shown and asked for after devices are selected. It
  // counts as chosen once one of its fields (or a room/series option) is set.
  const windowChosen = ["date", "start", "duration", "room_id", "series", "weeks"].some((key) => query.has(key));
  const [data, kitData] = await Promise.all([
    api.get("/api/lending/availability", {
      from,
      to,
      room_id: roomId || undefined
    }),
    api.get("/api/inventory/kits").catch(() => ({ kits: [] }))
  ]);
  const items = data.items || [];
  // Keep the selection when the time window changes; only devices that no
  // longer exist in the catalog are dropped. Devices that are not available in
  // the new window stay selected but get a remove action and are flagged
  // before submitting.
  const catalogIds = new Set(items.filter((entry) => entry?.item).map((entry) => entry.item.id));
  for (const id of [...selection]) if (!catalogIds.has(id)) selection.delete(id);
  return {
    ...data,
    items,
    kits: (kitData.kits || []).filter((kit) => kit.active),
    roomId,
    date,
    start,
    duration,
    from,
    to,
    series,
    weeks,
    windowChosen
  };
}

function updateQuery(patch) {
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  for (const [key, value] of Object.entries(patch)) {
    if (value === "" || value === undefined || value === null)
      params.delete(key);
    else
      params.set(key, String(value));
  }
  location.hash = `#/reserve?${params.toString()}`;
}

/** Group identical devices (for example "... #1" and "... #2") into one catalog product. */
function buildCatalog(items = []) {
  const grouped = new Map();
  for (const entry of items) {
    if (!entry?.item) continue;
    const item = entry.item;
    const title = baseName(item.name);
    const category = String(item.category || "Sonstiges").trim() || "Sonstiges";
    const key = `${category.toLowerCase()}|${title.toLowerCase()}|${item.manufacturer || ""}|${item.model || ""}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        key,
        title,
        category,
        entries: [],
        icon: catalogIcon(category),
        tone: catalogTone(category)
      });
    }
    grouped.get(key).entries.push(entry);
  }
  const groups = [...grouped.values()].map((group) => {
    const entries = group.entries.slice().sort((a, b) => String(a.item.name || "").localeCompare(String(b.item.name || ""), "de"));
    const available = entries.filter((entry) => entry.available);
    const photoEntry = available.find((entry) => entry.item.photo) || entries.find((entry) => entry.item.photo);
    const dueTimes = entries
      .flatMap((entry) => (entry.conflicts || []).map((conflict) => Number(conflict.due_at)))
      .filter((value) => Number.isFinite(value) && value > 0);
    return {
      ...group,
      entries,
      availableUnits: available.length,
      totalUnits: entries.length,
      photo: photoEntry?.item.photo || "",
      storage: available[0]?.item.storage_label || entries[0]?.item.storage_label || "",
      nextFreeAt: dueTimes.length ? Math.min(...dueTimes) : null
    };
  });
  groups.sort((a, b) => {
    const rankA = a.availableUnits > 0 ? 0 : 1;
    const rankB = b.availableUnits > 0 ? 0 : 1;
    return rankA - rankB || a.category.localeCompare(b.category, "de") || a.title.localeCompare(b.title, "de");
  });
  return groups;
}

function buildKitCards(kits = [], items = []) {
  const byId = new Map(items.filter((entry) => entry?.item).map((entry) => [entry.item.id, entry]));
  return (kits || [])
    .map((kit) => {
      const entries = (kit.items || []).map((row) => byId.get(row.id)).filter(Boolean);
      const availableEntries = entries.filter((entry) => entry.available);
      return {
        ...kit,
        entries,
        availableEntries,
        availableUnits: availableEntries.length,
        totalUnits: entries.length,
        tone: catalogTone(kit.name)
      };
    })
    .filter((kit) => kit.totalUnits > 0);
}

function groupHint(group, windowChosen = true) {
  if (group.availableUnits > 0) {
    if (!windowChosen) {
      return group.totalUnits > 1
        ? `${group.availableUnits} von ${group.totalUnits} Geräten verfügbar`
        : "Verfügbar";
    }
    return group.totalUnits > 1
      ? `${group.availableUnits} von ${group.totalUnits} Geräten im Zeitraum frei`
      : "Frei im gewählten Zeitraum";
  }
  const statusLabels = { maintenance: "Wartung", defective: "Defekt", internal: "Interner Gebrauch" };
  const blocked = group.entries.filter((entry) => statusLabels[entry.status || entry.item?.status]);
  if (blocked.length === group.entries.length) {
    const labels = [...new Set(blocked.map((entry) => statusLabels[entry.status || entry.item?.status]))];
    return `Derzeit nicht verfügbar (${labels.join(", ")})`;
  }
  if (group.nextFreeAt) {
    return windowChosen
      ? `Im Zeitraum belegt · frühestens frei am ${fmtDateTime(group.nextFreeAt)}`
      : `Derzeit belegt · frühestens frei am ${fmtDateTime(group.nextFreeAt)}`;
  }
  return windowChosen ? "Im gewählten Zeitraum nicht verfügbar" : "Derzeit nicht verfügbar";
}

function selectedNameSummary(items = []) {
  const selected = items.filter((entry) => entry?.item && selection.has(entry.item.id));
  if (!selected.length) {
    return selection.size
      ? `${selection.size} ${selection.size === 1 ? "Medium" : "Medien"} in dieser Anfrage`
      : "Noch nichts ausgewählt – Medien aus dem Katalog buchen";
  }
  const counts = new Map();
  for (const entry of selected) {
    const name = baseName(entry.item.name);
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()].map(([name, count]) => `${count}× ${name}`).join(" · ");
}

function selectionSummary(items = []) {
  const count = selection.size;
  const names = selectedNameSummary(items);
  return `<div class="reserve-bar" aria-live="polite">
    <div class="row" style="gap:10px;min-width:0;flex:1">
      <span class="reserve-count" id="reserve-count">${count}</span>
      <div style="min-width:0">
        <div style="font-weight:650" id="reserve-heading">${count} ${count === 1 ? "Medium" : "Medien"} ausgewählt</div>
        <div class="faint tiny reserve-selection-names" id="reserve-names">${esc(names)}</div>
      </div>
    </div>
    <div class="row reserve-bar-actions" style="gap:8px;flex-wrap:wrap">
      <button class="btn btn--soft btn--sm" type="button" id="reserve-period-jump" ${count ? "" : "hidden"}>${icon("calendar", 14)} Zeitraum & Raum</button>
      <button class="btn btn--ghost btn--sm" type="button" id="reserve-clear" ${count ? "" : "hidden"}>Auswahl leeren</button>
      <input class="input" id="reserve-purpose" placeholder="Zweck (z. B. Präsentation 8b)" aria-label="Zweck" style="max-width:240px" />
      <button class="btn btn--primary" type="button" id="reserve-submit" ${count ? "" : "disabled"}>${icon("send", 15)} Anfrage senden</button>
    </div>
  </div>`;
}

function renderGroupActions(group, index, maxItems = 50) {
  const selected = group.entries.filter((entry) => selection.has(entry.item.id)).length;
  const limitReached = selection.size >= maxItems;
  if (!group.availableUnits) {
    if (!selected) {
      return `<button class="btn catalog-book btn--block" type="button" disabled>${icon("lock", 15)} Nicht verfügbar</button>`;
    }
    return `<div class="catalog-stepper">
      <button class="btn btn--soft catalog-step" type="button" data-unbook-group="${index}" aria-label="Ein Gerät entfernen">−</button>
      <span class="catalog-stepper-label"><b>${selected}</b> gewählt · nicht verfügbar</span>
      <button class="btn btn--primary catalog-step" type="button" aria-label="Weiteres Gerät buchen" disabled>+</button>
    </div>`;
  }
  if (!selected) {
    if (limitReached) {
      return `<button class="btn catalog-book btn--block" type="button" disabled>${icon("lock", 15)} Limit erreicht</button>`;
    }
    return `<button class="btn btn--primary catalog-book btn--block" type="button" data-book-group="${index}">${icon("plus", 16)} Buchen</button>`;
  }
  return `<div class="catalog-stepper">
    <button class="btn btn--soft catalog-step" type="button" data-unbook-group="${index}" aria-label="Ein Gerät entfernen">−</button>
    <span class="catalog-stepper-label"><b>${selected}</b> von ${group.availableUnits} gewählt</span>
    <button class="btn btn--primary catalog-step" type="button" data-book-group="${index}" aria-label="Weiteres Gerät buchen" ${selected >= group.availableUnits || limitReached ? "disabled" : ""}>+</button>
  </div>`;
}

function kitSelectedCount(kit) {
  return kit.entries.filter((entry) => selection.has(entry.item.id)).length;
}

function renderKitActions(kit, maxItems = 50) {
  const selected = kitSelectedCount(kit);
  if (!kit.availableUnits && !selected) {
    return `<button class="btn catalog-book btn--block" type="button" disabled>${icon("lock", 15)} Nicht verfügbar</button>`;
  }
  const allSelected = kit.availableUnits > 0 && kit.availableEntries.every((entry) => selection.has(entry.item.id));
  const limitReached = selection.size >= maxItems && !allSelected;
  const label = selected === 0 ? "Paket buchen" : allSelected ? "Alle Geräte gewählt" : "Weitere Geräte buchen";
  const addButton = !kit.availableUnits
    ? `<button class="btn catalog-book btn--block" type="button" disabled>${icon("lock", 15)} Im Zeitraum nicht verfügbar</button>`
    : limitReached
      ? `<button class="btn catalog-book btn--block" type="button" disabled>${icon("lock", 15)} Limit erreicht</button>`
      : `<button class="btn btn--primary catalog-book btn--block" type="button" data-kit-add="${esc(kit.id)}" ${allSelected ? "disabled" : ""}>${icon(selected ? "check" : "plus", 16)} ${label}</button>`;
  const removeButton = selected > 0
    ? `<button class="btn btn--soft catalog-book btn--block" type="button" data-kit-remove="${esc(kit.id)}">${icon("trash", 15)} Paket abwählen (${selected})</button>`
    : "";
  return `<div class="col" style="gap:6px">${addButton}${removeButton}</div>`;
}

function productCardHtml(group, index, maxItems = 50, windowChosen = true) {
  const available = group.availableUnits > 0;
  const searchText = [
    group.title,
    group.category,
    group.storage,
    ...group.entries.map((entry) => `${entry.item.name} ${entry.item.inv_no} ${entry.item.manufacturer || ""} ${entry.item.model || ""}`)
  ].join(" ").toLowerCase();
  const media = group.photo
    ? `<img class="catalog-photo" src="/files/${esc(group.photo)}" alt="${esc(group.title)}" loading="lazy" />`
    : `<div class="catalog-art">${icon(group.icon, 66)}</div>`;
  return `<article class="catalog-card${available ? "" : " catalog-card--out"}" data-card data-kind="device" data-group-index="${index}" data-category="${esc(group.category)}" data-name="${esc(group.title)}" data-search="${esc(searchText)}" data-available="${group.availableUnits}">
    <div class="catalog-media catalog-tone--${group.tone}">
      ${media}
      <span class="catalog-tag">${esc(group.category)}</span>
      <span class="catalog-stock ${available ? "catalog-stock--ok" : "catalog-stock--out"}">${group.availableUnits} frei</span>
    </div>
    <div class="catalog-body">
      <h3 class="catalog-title">${esc(group.title)}</h3>
      <div class="catalog-storage">${icon("box", 13)}<span>${esc(group.storage || "Lagerort nicht zugewiesen")}</span></div>
      <div class="catalog-availability">
        <div class="catalog-amount">Anzahl: <b>${group.availableUnits}</b></div>
        <div class="catalog-hint">${esc(groupHint(group, windowChosen))}</div>
      </div>
      <div class="catalog-actions" data-group-actions="${index}">${renderGroupActions(group, index, maxItems)}</div>
    </div>
  </article>`;
}

function kitCardHtml(kit, maxItems = 50, windowChosen = true) {
  const available = kit.availableUnits > 0;
  const description = kit.description || kit.room_type || `${kit.totalUnits} ${kit.totalUnits === 1 ? "Gerät" : "Geräte"} im Paket`;
  const hint = available
    ? windowChosen
      ? `${kit.availableUnits} von ${kit.totalUnits} ${kit.totalUnits === 1 ? "Gerät" : "Geräten"} im Zeitraum frei`
      : `${kit.availableUnits} von ${kit.totalUnits} ${kit.totalUnits === 1 ? "Gerät" : "Geräten"} verfügbar`
    : windowChosen
      ? "Geräte im Zeitraum nicht verfügbar"
      : "Geräte derzeit nicht verfügbar";
  const searchText = [
    kit.name,
    kit.description || "",
    kit.room_type || "",
    ...kit.entries.map((entry) => `${entry.item.name} ${entry.item.inv_no} ${entry.item.category || ""} ${entry.item.manufacturer || ""} ${entry.item.model || ""}`)
  ].join(" ").toLowerCase();
  return `<article class="catalog-card catalog-card--kit${available ? "" : " catalog-card--out"}" data-card data-kind="set" data-kit-id="${esc(kit.id)}" data-category="" data-name="${esc(kit.name)}" data-search="${esc(searchText)}" data-available="${kit.availableUnits}">
    <div class="catalog-media catalog-tone--${kit.tone}">
      <div class="catalog-art">${icon("layers", 66)}</div>
      <span class="catalog-tag">Medienpaket</span>
      <span class="catalog-stock ${available ? "catalog-stock--ok" : "catalog-stock--out"}">${kit.availableUnits} frei</span>
    </div>
    <div class="catalog-body">
      <h3 class="catalog-title">${esc(kit.name)}</h3>
      <div class="catalog-storage">${icon("layers", 13)}<span>${esc(description)}</span></div>
      <div class="catalog-availability">
        <div class="catalog-amount">Anzahl: <b>${kit.availableUnits}</b></div>
        <div class="catalog-hint">${esc(hint)}</div>
      </div>
      <div class="catalog-actions" data-kit-actions="${esc(kit.id)}">${renderKitActions(kit, maxItems)}</div>
    </div>
  </article>`;
}

function categoryCounts(groups) {
  const counts = new Map();
  for (const group of groups) counts.set(group.category, (counts.get(group.category) || 0) + 1);
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], "de"));
}

function filterSidebarHtml(groups, kits) {
  const categories = categoryCounts(groups);
  const typeOptions = [
    ["all", "Alle", groups.length + kits.length],
    ["devices", "Geräte", groups.length],
    ["sets", "Medienpakete", kits.length]
  ];
  return `<aside class="catalog-sidebar card" aria-label="Katalogfilter">
    <div class="catalog-filter-head">${icon("filter", 16)}<h2>Filter</h2></div>
    <div class="catalog-filter-section">
      <div class="catalog-filter-title" id="catalog-type-label">Typ</div>
      <div class="catalog-filter-options" role="radiogroup" aria-labelledby="catalog-type-label">
        ${typeOptions.map(([value, label, count]) => `<label class="catalog-filter-option">
          <input type="radio" name="catalog-type" value="${value}" ${catalogFilters.type === value ? "checked" : ""} />
          <span class="catalog-filter-label">${label}</span><span class="catalog-filter-count" aria-hidden="true">${count}</span>
        </label>`).join("")}
      </div>
    </div>
    <div class="catalog-filter-section">
      <div class="catalog-filter-title" id="catalog-category-label">Kategorie</div>
      <div class="catalog-filter-options catalog-filter-options--scroll" role="radiogroup" aria-labelledby="catalog-category-label">
        <label class="catalog-filter-option">
          <input type="radio" name="catalog-category" value="" ${!catalogFilters.category ? "checked" : ""} />
          <span class="catalog-filter-label">Alle Kategorien</span><span class="catalog-filter-count" aria-hidden="true">${groups.length}</span>
        </label>
        ${categories.map(([category, count]) => `<label class="catalog-filter-option">
          <input type="radio" name="catalog-category" value="${esc(category)}" ${catalogFilters.category === category ? "checked" : ""} />
          <span class="catalog-filter-label">${esc(category)}</span><span class="catalog-filter-count" aria-hidden="true">${count}</span>
        </label>`).join("")}
      </div>
    </div>
    <div class="catalog-filter-section">
      <div class="catalog-filter-title">Verfügbarkeit</div>
      <label class="catalog-filter-option catalog-filter-option--check">
        <input type="checkbox" id="catalog-available-only" ${catalogFilters.availableOnly ? "checked" : ""} />
        <span class="catalog-filter-label">Nur jetzt verfügbare</span>
      </label>
    </div>
    <div class="catalog-filter-section">
      <div class="catalog-filter-title">Suchbegriff</div>
      <div class="input-icon">
        ${icon("search", 15)}
        <input class="input input--sm" id="catalog-search" type="search" placeholder="Suchen..." aria-label="Medien durchsuchen" value="${esc(catalogFilters.search)}" autocomplete="off" />
      </div>
    </div>
    <button class="btn btn--soft btn--block btn--sm" type="button" id="catalog-reset">${icon("refresh", 14)} Zurücksetzen</button>
  </aside>`;
}

function recommendationsHtml(rec, data) {
  if (!rec || (!(rec.suggestions || []).length && !rec.adapter_required)) return "";
  const suggestions = rec.suggestions || [];
  return `<div class="card card--accent reserve-recommendations">
    <div class="card-head">
      ${icon("zap", 17)}<h3>Empfohlen für ${esc(rec.room?.name || "diesen Raum")}</h3>
      <span class="grow"></span>
      ${rec.adapter_required ? `<span class="chip chip--warn">${esc(rec.adapter_required)}-Adapter nötig</span>` : ""}
      ${suggestions.length ? `<button class="btn btn--sm btn--soft" type="button" id="add-suggested">${icon("plus", 14)} Empfehlung übernehmen</button>` : ""}
    </div>
    <div class="card-body">
      ${rec.adapter_required ? `<div class="hint reserve-adapter-hint">${esc(rec.room?.name || "Dieser Raum")} benötigt ${esc(rec.adapter_required)}. Bitte den passenden Adapter dazubuchen, damit die Präsentation sofort funktioniert.</div>` : ""}
      ${suggestions.length ? `<div class="grid grid--3 reserve-suggestions">${suggestions.map((suggestion) => {
        const entry = (data.items || []).find((row) => row.item.id === suggestion.item.id);
        const canPick = Boolean(entry?.available);
        const checked = selection.has(suggestion.item.id);
        return `<label class="suggestion${canPick ? "" : " suggestion--disabled"}">
          <input type="checkbox" data-suggest="${esc(suggestion.item.id)}" ${checked ? "checked" : ""} ${canPick ? "" : "disabled"} />
          <div class="grow">
            <div class="row between"><b class="small">${esc(suggestion.item.name)}</b><span class="chip">${esc(suggestion.item.category)}</span></div>
            <div class="faint tiny">${esc(suggestion.item.storage_label || "")}</div>
            <ul class="reason-list">${(suggestion.reasons || []).slice(0, 3).map((reason) => `<li>${esc(reason)}</li>`).join("")}</ul>
          </div>
        </label>`;
      }).join("")}</div>` : ""}
    </div>
  </div>`;
}

function roomLabel(rooms, roomId) {
  const room = rooms.find((r) => r.id === roomId);
  return room ? `${roomDisplayLabel(room)}${room.requires_adapter ? ` · ${room.requires_adapter}` : ""}` : "Kein Raum ausgewählt";
}

page("/reserve", {
  permissions: ["lending.request", "inventory.view"],
  hideRoles: ["teacher"],
  title: "Medien buchen",
  refreshOn: ["loans", "inventory"],
  async load(ctx) {
    return load(ctx);
  },
  render(data, ctx) {
    const rooms = ctx.refs?.rooms || [];
    const maxItems = Number(ctx.refs?.lending?.max_items_per_request) || 50;
    const groups = buildCatalog(data.items || []);
    const kits = buildKitCards(data.kits || [], data.items || []);
    const windowLabel = `${esc(fmtDate(data.from))} ${esc(fmtTime(data.from))} – ${esc(fmtTime(data.to))}`;
    const availableCount = (data.items || []).filter((entry) => entry.available).length;
    const totalCount = (data.items || []).length;
    const initialMediaCount = groups.length + kits.length;
    const schedule = ctx.refs?.schedule || {};
    const allPeriods = schedulePeriods(schedule);
    const lessonPeriods = allPeriods.filter((period) => !period.break);
    const selectedPeriod = lessonPeriods.find((period) => period.start === data.start && Math.max(15, toMinutes(period.end) - toMinutes(period.start)) === Number(data.duration));
    const periodOptions = lessonPeriods.map((period) => {
      const minutes = Math.max(15, toMinutes(period.end) - toMinutes(period.start));
      return `<option value="${esc(period.key || period.start)}" data-start="${esc(period.start)}" data-duration="${minutes}" ${selectedPeriod && selectedPeriod.key === period.key ? "selected" : ""}>${esc(period.label || "Stunde")} · ${esc(period.start)}–${esc(period.end)} (${minutes} Min.)</option>`;
    }).join("");
    const durationValues = DURATIONS.map(([value]) => Number(value));
    const extraDuration = Number(data.duration);
    const durationOptions = DURATIONS.map(([value, label]) => `<option value="${value}" ${Number(data.duration) === value ? "selected" : ""}>${label}</option>`).join("") +
      (extraDuration && !durationValues.includes(extraDuration) ? `<option value="${extraDuration}" selected>${extraDuration} Min.</option>` : "");
    const seriesEnabled = Boolean(data.series);
    const seriesWeeks = Math.max(2, Math.min(26, Math.round(Number(data.weeks)) || 4));
    const windowChosen = Boolean(data.windowChosen);
    const freeLabel = windowChosen
      ? `${availableCount} von ${totalCount} Geräten im Zeitraum frei`
      : `${availableCount} von ${totalCount} Geräten verfügbar`;
    const scheduleCardHtml = `<section class="card reserve-schedule" id="reserve-schedule" aria-labelledby="reserve-schedule-title"${selection.size ? "" : " hidden"}>
        <div class="card-body">
          <div class="reserve-schedule-head">
            <div class="row" style="gap:10px;align-items:flex-start">
              <span class="reserve-count" aria-hidden="true">2</span>
              <div>
                <div class="reserve-schedule-title" id="reserve-schedule-title">${icon("calendar", 17)} Zeitraum & Raum festlegen</div>
                <div class="faint small">Schritt 2: Wählen Sie, wann und wo Sie die ausgewählten Medien nutzen möchten.</div>
              </div>
            </div>
            <span class="reserve-window-chip">${icon("clock", 14)} <span id="reserve-window-label">${windowLabel}</span></span>
          </div>
          <div class="form-grid">
            <div class="field"><label for="res-date">Datum</label><input class="input" type="date" id="res-date" value="${esc(data.date)}" /></div>
            <div class="field"><label for="res-period">Schulstunde <span class="faint tiny">(direkt wählen)</span></label><select class="select" id="res-period"><option value="">Freie Zeitwahl</option>${periodOptions}</select></div>
            <div class="field"><label for="res-start">Start <span class="faint tiny">(frei eingebbar)</span></label><input class="input" type="time" id="res-start" list="res-start-list" value="${esc(data.start)}" />
              <datalist id="res-start-list">${lessonPeriods.map((period) => `<option value="${esc(period.start)}">${esc(period.label || "Stunde")} · bis ${esc(period.end)}</option>`).join("")}</datalist>
              ${lessonPeriods.length ? `<div class="tags mt-1" data-start-suggestions>${lessonPeriods.map((period) => `<button type="button" class="chip chip--button" data-period-start="${esc(period.start)}" data-period-minutes="${Math.max(15, toMinutes(period.end) - toMinutes(period.start))}">${esc(period.label || period.start)}</button>`).join("")}</div>` : ""}</div>
            <div class="field"><label for="res-duration">Dauer</label><select class="select" id="res-duration">${durationOptions}</select></div>
            <div class="field"><label for="res-room-search">Raum <span class="faint tiny">(optional)</span></label>${roomComboboxHtml({ id: "res-room", value: data.roomId, allowEmpty: true, rooms })}</div>
          </div>
          <div class="mt-2" style="padding-top:12px;border-top:1px solid var(--border-soft)">
            <div class="row between" style="gap:12px;flex-wrap:wrap;align-items:center">
              <label class="check"><input type="checkbox" id="res-series-enabled" ${seriesEnabled ? "checked" : ""} /><span><b>Serientermin (wöchentlich)</b><small>Gleiche Uhrzeit über mehrere Wochen, z. B. für eine Unterrichtsreihe</small></span></label>
              <label class="row" style="gap:8px;align-items:center"><span class="small">Wochen</span><input class="input" type="number" id="res-series-weeks" min="2" max="26" step="1" value="${esc(String(seriesWeeks))}" style="width:84px" ${seriesEnabled ? "" : "disabled"} /><span class="faint tiny">Termine</span></label>
            </div>
          </div>
          <div class="row between mt-2 reserve-schedule-foot">
            <span class="faint tiny" id="reserve-free-count">${esc(freeLabel)}</span>
            <span class="faint tiny">${esc(roomLabel(rooms, data.roomId))}</span>
          </div>
        </div>
      </section>`;
    return `<div class="page reserve-page">
      ${pageHeader({
        title: "Medien buchen",
        sub: "Geräte wie im Katalog auswählen – danach Zeitraum und Raum festlegen und direkt anfragen.",
        actions: `<a class="btn" href="#/calendar">${icon("calendar", 16)} Verfügbarkeitskalender</a><a class="btn" href="#/loans">${icon("list", 16)} Meine Ausleihen</a>`
      })}

      <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
        <span class="chip ${selection.size ? "" : "chip--accent"}" id="reserve-step-1">${icon("box", 13)} 1. Geräte wählen</span>
        <span class="faint" aria-hidden="true">→</span>
        <span class="chip ${selection.size ? "chip--accent" : ""}" id="reserve-step-2">${icon("calendar", 13)} 2. Zeitraum & Raum</span>
        <span class="faint tiny" id="reserve-step-hint">${selection.size ? "Zeitraum und Raum festlegen und Anfrage senden." : "Zuerst Geräte auswählen – danach erscheint die Zeitraumauswahl."}</span>
      </div>

      <div id="reserve-conflicts"></div>

      ${recommendationsHtml(data.recommendations, data)}

      <div class="catalog-layout">
        ${filterSidebarHtml(groups, kits)}
        <section class="catalog-main" aria-label="Medienkatalog">
          <div class="catalog-toolbar">
            <div>
              <h2 class="catalog-heading">Medienangebot</h2>
              <div class="faint small" id="catalog-result-count" aria-live="polite">${initialMediaCount} ${initialMediaCount === 1 ? "Medium" : "Medien"} · ${availableCount} Geräte frei · max. ${maxItems} pro Anfrage</div>
            </div>
            <label class="catalog-sort">
              <span>Sortierung</span>
              <select class="select" id="catalog-sort" aria-label="Sortierung">
                <option value="recommended" ${catalogFilters.sort === "recommended" ? "selected" : ""}>Empfohlen</option>
                <option value="name" ${catalogFilters.sort === "name" ? "selected" : ""}>Name A–Z</option>
                <option value="category" ${catalogFilters.sort === "category" ? "selected" : ""}>Kategorie</option>
                <option value="available" ${catalogFilters.sort === "available" ? "selected" : ""}>Verfügbarkeit</option>
              </select>
            </label>
          </div>
          <div class="catalog-grid" id="catalog-grid">
            ${kits.map((kit) => kitCardHtml(kit, maxItems, windowChosen)).join("")}
            ${groups.map((group, index) => productCardHtml(group, index, maxItems, windowChosen)).join("")}
          </div>
          <div class="card" id="catalog-empty" hidden>
            <div class="card-body">
              ${emptyState({ iconName: "search", title: "Keine passenden Medien", text: "Ändern Sie die Filter, den Suchbegriff oder das Zeitfenster.", action: `<button class="btn btn--soft btn--sm" type="button" id="catalog-empty-reset">Filter zurücksetzen</button>` })}
            </div>
          </div>
        </section>
      </div>

      ${scheduleCardHtml}

      ${selectionSummary(data.items || [])}
    </div>`;
  },
  mount(root, data, ctx) {
    wireComboboxes(root);
    const panel = root.querySelector("#reserve-conflicts");
    const grid = root.querySelector("#catalog-grid");
    const groups = buildCatalog(data.items || []);
    const kits = buildKitCards(data.kits || [], data.items || []);
    const entryById = new Map((data.items || []).filter((entry) => entry?.item).map((entry) => [entry.item.id, entry]));
    const maxItems = Number(ctx?.refs?.lending?.max_items_per_request) || 50;
    let conflictTimer = null;
    let conflictRequestToken = 0;
    let lastConflicts = [];
    const conflictKindLabel = { room: "Raum", equipment: "Geräte", crew: "Personen", event: "Veranstaltung", loan: "Ausleihe" };
    const seriesCheckEnabled = () => Boolean(root.querySelector("#res-series-enabled")?.checked);
    const currentSeriesWeeks = () => {
      const value = Math.round(Number(root.querySelector("#res-series-weeks")?.value));
      return Number.isFinite(value) ? Math.max(2, Math.min(26, value)) : 4;
    };

    const syncSelectionSummary = () => {
      const count = root.querySelector("#reserve-count");
      const heading = root.querySelector("#reserve-heading");
      const names = root.querySelector("#reserve-names");
      const submit = root.querySelector("#reserve-submit");
      const clear = root.querySelector("#reserve-clear");
      if (count) count.textContent = selection.size;
      if (heading) heading.textContent = `${selection.size} ${selection.size === 1 ? "Medium" : "Medien"} ausgewählt`;
      if (names) {
        const conflictText = lastConflicts.length ? ` · ${lastConflicts.length} Konflikt${lastConflicts.length === 1 ? "" : "e"}` : "";
        names.textContent = `${selectedNameSummary(data.items || [])}${selection.size ? conflictText : ""}`;
      }
      if (submit) submit.disabled = !selection.size;
      if (clear) clear.hidden = !selection.size;
      const jump = root.querySelector("#reserve-period-jump");
      if (jump) jump.hidden = !selection.size;
      // The period section only appears after at least one device was chosen.
      const scheduleCard = root.querySelector("#reserve-schedule");
      if (scheduleCard) scheduleCard.hidden = !selection.size;
      const step1 = root.querySelector("#reserve-step-1");
      const step2 = root.querySelector("#reserve-step-2");
      if (step1) step1.classList.toggle("chip--accent", !selection.size);
      if (step2) step2.classList.toggle("chip--accent", selection.size > 0);
      const hint = root.querySelector("#reserve-step-hint");
      if (hint) {
        hint.textContent = selection.size
          ? "Zeitraum und Raum festlegen und Anfrage senden."
          : "Zuerst Geräte auswählen – danach erscheint die Zeitraumauswahl.";
      }
    };

    const renderConflicts = (result) => {
      if (!panel) {
        syncSelectionSummary();
        return;
      }
      lastConflicts = result?.conflicts || [];
      const conflicts = lastConflicts;
      const alternatives = result?.alternative_items || [];
      const windows = result?.alternative_windows || [];
      const rooms = result?.alternative_rooms || [];
      const occurrences = result?.occurrences || [];
      const occurrenceSummary = occurrences.length
        ? `<div class="tags mt-1">${occurrences.map((occurrence) => `<span class="chip ${occurrence.ok ? "chip--ok" : "chip--warn"}">${icon(occurrence.ok ? "check" : "alert", 11)} Woche ${esc(String(occurrence.index))} · ${esc(fmtDate(occurrence.starts_at))} ${esc(fmtTime(occurrence.starts_at))}${occurrence.ok ? "" : " · Konflikt"}</span>`).join("")}</div>`
        : "";
      if (!conflicts.length) {
        const windowLabel = result?.weeks
          ? ` in allen ${result.weeks} wöchentlichen Terminen`
          : " im gewählten Zeitfenster";
        panel.innerHTML = selection.size || data.roomId
          ? `<div class="note note--ok">${icon("check", 15)}<div>Keine Überschneidung${windowLabel}${data.roomId ? " für Raum und " : " für "}die ausgewählten Geräte.${occurrenceSummary}</div></div>`
          : "";
        syncSelectionSummary();
        return;
      }
      panel.innerHTML = `<div class="note note--warn"><div class="grow"><b>${conflicts.length} Konflikt${conflicts.length === 1 ? "" : "e"} im Zeitfenster</b>
        <div class="col mt-1" style="gap:5px">${conflicts.map((conflict) => `<div class="small">${conflict.week ? `<span class="chip">Woche ${esc(String(conflict.week))} · ${esc(fmtDateTime(conflict.week_starts_at))}</span> ` : ""}<span class="chip chip--warn">${esc(conflictKindLabel[conflict.kind] || conflict.kind)}</span> <b>${esc(conflict.title)}</b> · ${esc(conflict.detail)} ${conflict.link ? `<a href="#${esc(conflict.link)}">Öffnen</a>` : ""}</div>`).join("")}</div>${occurrenceSummary}
        ${alternatives.length ? `<div class="section-title mt-2">Freie Alternative${alternatives.length === 1 ? "" : "n"} im gleichen Zeitfenster</div><div class="tags">${alternatives.map((item) => `<button type="button" class="chip chip--button" data-alt-item="${esc(item.id)}">${icon("plus", 11)} ${esc(item.name)} · ${esc(item.inv_no)}</button>`).join("")}</div>` : ""}
        ${windows.length ? `<div class="section-title mt-2">Nächste freie Zeitfenster</div><div class="tags">${windows.map((window, index) => `<button type="button" class="chip chip--button" data-alt-window="${index}">${esc(fmtDateTime(window.starts_at))} – ${esc(fmtTime(window.due_at))}</button>`).join("")}</div>` : ""}
        ${rooms.length && data.roomId ? `<div class="section-title mt-2">Freie Räume</div><div class="tags">${rooms.map((room) => `<button type="button" class="chip chip--button" data-alt-room="${esc(room.id)}">${esc(roomDisplayLabel(room))}${room.building ? ` · ${esc(room.building)}` : ""}</button>`).join("")}</div>` : ""}
      </div></div>`;
      syncSelectionSummary();
      panel.querySelectorAll("[data-alt-item]").forEach((button) => button.addEventListener("click", () => {
        const id = button.getAttribute("data-alt-item");
        const entry = entryById.get(id);
        if (!entry?.available) {
          toast("Dieses Gerät ist im aktuellen Filter nicht sichtbar. Bitte Filter anpassen oder Zeitfenster wechseln.", "warn");
          return;
        }
        if (selection.has(id)) return;
        if (selection.size >= maxItems) {
          toast(`Es können höchstens ${maxItems} Geräte pro Anfrage reserviert werden.`, "warn");
          return;
        }
        selection.add(id);
        refreshSelection();
        toast("Alternative hinzugefügt");
      }));
      panel.querySelectorAll("[data-alt-room]").forEach((button) => button.addEventListener("click", () => {
        setComboboxValue(root, "res-room", button.getAttribute("data-alt-room"));
        apply();
      }));
      panel.querySelectorAll("[data-alt-window]").forEach((button) => button.addEventListener("click", () => {
        const window = windows[Number(button.getAttribute("data-alt-window"))];
        if (!window) return;
        const start = new Date(window.starts_at);
        root.querySelector("#res-date").value = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
        root.querySelector("#res-start").value = `${String(start.getHours()).padStart(2, "0")}:${String(start.getMinutes()).padStart(2, "0")}`;
        updateQuery({
          room_id: root.querySelector("#res-room").value,
          date: root.querySelector("#res-date").value,
          start: root.querySelector("#res-start").value,
          duration: root.querySelector("#res-duration").value
        });
      }));
    };

    const checkConflicts = async () => {
      if (!panel) return;
      if (!selection.size && !data.roomId) {
        conflictRequestToken += 1;
        panel.innerHTML = "";
        lastConflicts = [];
        syncSelectionSummary();
        return;
      }
      const token = ++conflictRequestToken;
      try {
        const result = seriesCheckEnabled()
          ? await api.post("/api/lending/series/check", {
              item_ids: [...selection],
              room_id: data.roomId || null,
              starts_at: data.from,
              due_at: data.to,
              weeks: currentSeriesWeeks()
            })
          : await api.get("/api/lending/conflict-check", {
              item_ids: [...selection].join(",") || undefined,
              room_id: data.roomId || undefined,
              starts_at: data.from,
              due_at: data.to
            });
        if (token !== conflictRequestToken) return;
        renderConflicts(result);
      } catch (err) {
        if (token !== conflictRequestToken) return;
        panel.innerHTML = err?.message ? `<div class="note note--warn"><div>${esc(err.message)}</div></div>` : "";
        lastConflicts = [];
        syncSelectionSummary();
      }
    };
    const scheduleCheck = () => {
      clearTimeout(conflictTimer);
      conflictTimer = setTimeout(() => void checkConflicts(), 200);
    };

    const syncFilterControls = () => {
      root.querySelectorAll('input[name="catalog-type"]').forEach((input) => {
        input.checked = input.value === catalogFilters.type;
      });
      root.querySelectorAll('input[name="catalog-category"]').forEach((input) => {
        input.checked = input.value === catalogFilters.category;
      });
      const availableOnly = root.querySelector("#catalog-available-only");
      if (availableOnly) availableOnly.checked = catalogFilters.availableOnly;
      const search = root.querySelector("#catalog-search");
      if (search && search.value !== catalogFilters.search) search.value = catalogFilters.search;
      const sort = root.querySelector("#catalog-sort");
      if (sort) sort.value = catalogFilters.sort;
    };

    const resetFilters = () => {
      catalogFilters.type = "all";
      catalogFilters.category = "";
      catalogFilters.availableOnly = false;
      catalogFilters.search = "";
      catalogFilters.sort = "recommended";
      syncFilterControls();
      syncCatalogUI();
    };

    const syncCatalogUI = () => {
      if (!grid) return;
      const cards = [...grid.querySelectorAll("[data-card]")];
      for (const card of cards) {
        if (card.dataset.kind === "set") {
          const kit = kits.find((entry) => entry.id === card.dataset.kitId);
          const actions = card.querySelector("[data-kit-actions]");
          if (kit && actions) actions.innerHTML = renderKitActions(kit, maxItems);
          card.classList.toggle("catalog-card--selected", Boolean(kit && kitSelectedCount(kit) > 0));
          continue;
        }
        const index = Number(card.dataset.groupIndex);
        const group = groups[index];
        if (!group) continue;
        const actions = card.querySelector("[data-group-actions]");
        if (actions) actions.innerHTML = renderGroupActions(group, index, maxItems);
        const selected = group.entries.some((entry) => selection.has(entry.item.id));
        card.classList.toggle("catalog-card--selected", selected);
      }
      root.querySelectorAll("[data-suggest]").forEach((box) => {
        const id = box.getAttribute("data-suggest");
        const checked = selection.has(id);
        box.checked = checked;
        box.disabled = (!checked && !entryById.get(id)?.available) || (!checked && selection.size >= maxItems);
      });

      const activeCategory = catalogFilters.category.trim();
      const search = catalogFilters.search.trim().toLowerCase();
      let visibleCount = 0;
      for (const card of cards) {
        const kind = card.dataset.kind || "device";
        let visible = catalogFilters.type === "all"
          || (catalogFilters.type === "devices" && kind === "device")
          || (catalogFilters.type === "sets" && kind === "set");
        if (visible && activeCategory && kind === "device") visible = card.dataset.category === activeCategory;
        if (visible && activeCategory && kind === "set" && catalogFilters.type !== "sets") visible = false;
        if (visible && catalogFilters.availableOnly) visible = Number(card.dataset.available || 0) > 0;
        if (visible && search) visible = String(card.dataset.search || "").includes(search);
        card.hidden = !visible;
        if (visible) visibleCount += 1;
      }

      const byName = (a, b) => String(a.dataset.name || "").localeCompare(String(b.dataset.name || ""), "de");
      cards.sort((a, b) => {
        if (catalogFilters.sort === "name") return byName(a, b);
        if (catalogFilters.sort === "available") {
          return Number(b.dataset.available || 0) - Number(a.dataset.available || 0) || byName(a, b);
        }
        if (catalogFilters.sort === "category") {
          return String(a.dataset.category || "").localeCompare(String(b.dataset.category || ""), "de") || byName(a, b);
        }
        return Number(a.dataset.order || 0) - Number(b.dataset.order || 0);
      });
      for (const card of cards) grid.appendChild(card);
      grid.hidden = visibleCount === 0;
      const count = root.querySelector("#catalog-result-count");
      if (count) {
        const availableDevices = (data.items || []).filter((entry) => entry.available).length;
        count.textContent = `${visibleCount} ${visibleCount === 1 ? "Medium" : "Medien"} gefunden · ${availableDevices} Geräte frei · max. ${maxItems} pro Anfrage`;
      }
      const empty = root.querySelector("#catalog-empty");
      if (empty) empty.hidden = visibleCount > 0;
    };

    const refreshSelection = () => {
      syncSelectionSummary();
      syncCatalogUI();
      scheduleCheck();
    };

    [...grid?.querySelectorAll("[data-card]") || []].forEach((card, index) => {
      card.dataset.order = String(index);
    });
    syncFilterControls();

    const focusGridControl = (selector) => {
      const target = grid?.querySelector(selector);
      if (target && !target.disabled) target.focus();
    };

    grid?.addEventListener("click", (event) => {
      const button = event.target.closest?.("[data-book-group], [data-unbook-group], [data-kit-add], [data-kit-remove]");
      if (!button || button.disabled) return;
      if (button.hasAttribute("data-kit-remove")) {
        const kitId = button.getAttribute("data-kit-remove");
        const kit = kits.find((entry) => entry.id === kitId);
        if (!kit) return;
        let removed = 0;
        for (const entry of [...kit.entries, ...kit.availableEntries]) {
          if (!entry?.item || !selection.has(entry.item.id)) continue;
          selection.delete(entry.item.id);
          removed += 1;
        }
        refreshSelection();
        focusGridControl(`[data-kit-add="${CSS.escape(kitId || "")}"]:not([disabled])`);
        if (removed) toast(`${removed} ${removed === 1 ? "Gerät" : "Geräte"} aus „${kit.name}“ abgewählt`);
        return;
      }
      if (button.hasAttribute("data-book-group")) {
        const index = Number(button.getAttribute("data-book-group"));
        const group = groups[index];
        const entry = group?.entries.find((row) => row.available && !selection.has(row.item.id));
        if (!entry) return;
        if (selection.size >= maxItems) {
          toast(`Es können höchstens ${maxItems} Geräte pro Anfrage reserviert werden.`, "warn");
          return;
        }
        selection.add(entry.item.id);
        refreshSelection();
        focusGridControl(`[data-book-group="${index}"]:not([disabled]), [data-unbook-group="${index}"]`);
        return;
      }
      if (button.hasAttribute("data-unbook-group")) {
        const index = Number(button.getAttribute("data-unbook-group"));
        const group = groups[index];
        const selected = group?.entries.filter((row) => selection.has(row.item.id)) || [];
        const last = selected[selected.length - 1];
        if (!last) return;
        selection.delete(last.item.id);
        refreshSelection();
        focusGridControl(`[data-unbook-group="${index}"]:not([disabled]), [data-book-group="${index}"]:not([disabled])`);
        return;
      }
      const kitId = button.getAttribute("data-kit-add");
      const kit = kits.find((entry) => entry.id === kitId);
      if (!kit) return;
      let added = 0;
      let skippedByLimit = 0;
      for (const entry of kit.availableEntries) {
        if (selection.has(entry.item.id)) continue;
        if (selection.size >= maxItems) {
          skippedByLimit += 1;
          continue;
        }
        selection.add(entry.item.id);
        added += 1;
      }
      refreshSelection();
      focusGridControl(`[data-kit-add="${CSS.escape(kitId || "")}"]:not([disabled]), [data-kit-actions="${CSS.escape(kitId || "")}"] button:not([disabled])`);
      if (skippedByLimit) {
        toast(`${added ? `${added} ${added === 1 ? "Gerät" : "Geräte"} aus „${kit.name}“ hinzugefügt · ` : ""}maximal ${maxItems} Geräte pro Anfrage.`, "warn");
      } else if (added) {
        toast(`${added} ${added === 1 ? "Gerät" : "Geräte"} aus „${kit.name}“ hinzugefügt`);
      } else {
        toast(`Alle verfügbaren Geräte aus „${kit.name}“ sind bereits ausgewählt.`, "warn");
      }
    });

    root.querySelectorAll('input[name="catalog-type"]').forEach((input) => input.addEventListener("change", () => {
      if (!input.checked) return;
      catalogFilters.type = input.value;
      if (catalogFilters.type === "sets") catalogFilters.category = "";
      syncFilterControls();
      syncCatalogUI();
    }));
    root.querySelectorAll('input[name="catalog-category"]').forEach((input) => input.addEventListener("change", () => {
      if (!input.checked) return;
      catalogFilters.category = input.value;
      if (catalogFilters.category && catalogFilters.type === "sets") catalogFilters.type = "all";
      syncFilterControls();
      syncCatalogUI();
    }));
    root.querySelector("#catalog-available-only")?.addEventListener("change", (event) => {
      catalogFilters.availableOnly = Boolean(event.target.checked);
      syncCatalogUI();
    });
    root.querySelector("#catalog-search")?.addEventListener("input", (event) => {
      catalogFilters.search = event.target.value || "";
      syncCatalogUI();
    });
    root.querySelector("#catalog-sort")?.addEventListener("change", (event) => {
      catalogFilters.sort = event.target.value || "recommended";
      syncCatalogUI();
    });
    root.querySelector("#catalog-reset")?.addEventListener("click", resetFilters);
    root.querySelector("#catalog-empty-reset")?.addEventListener("click", resetFilters);

    root.querySelectorAll("[data-suggest]").forEach((box) => box.addEventListener("change", () => {
      const id = box.getAttribute("data-suggest");
      const entry = entryById.get(id);
      if (box.checked) {
        if (!entry?.available) {
          box.checked = false;
          toast("Dieses Gerät ist im gewählten Zeitraum nicht verfügbar.", "warn");
          return;
        }
        if (selection.size >= maxItems) {
          box.checked = false;
          toast(`Es können höchstens ${maxItems} Geräte pro Anfrage reserviert werden.`, "warn");
          return;
        }
        selection.add(id);
      } else {
        selection.delete(id);
      }
      refreshSelection();
    }));
    root.querySelector("#add-suggested")?.addEventListener("click", () => {
      let added = 0;
      let skippedByLimit = 0;
      for (const suggestion of data.recommendations?.suggestions || []) {
        const entry = entryById.get(suggestion.item.id);
        if (!entry?.available || selection.has(entry.item.id)) continue;
        if (selection.size >= maxItems) {
          skippedByLimit += 1;
          continue;
        }
        selection.add(entry.item.id);
        added += 1;
      }
      if (!added) {
        const message = selection.size >= maxItems
          ? `Es können höchstens ${maxItems} Geräte pro Anfrage reserviert werden.`
          : "Alle Empfehlungen sind bereits ausgewählt oder nicht verfügbar.";
        toast(message, "warn");
        return;
      }
      refreshSelection();
      if (skippedByLimit) {
        toast(`${added} ${added === 1 ? "Empfehlung" : "Empfehlungen"} übernommen · maximal ${maxItems} Geräte pro Anfrage.`, "warn");
      } else {
        toast(`${added} ${added === 1 ? "Empfehlung" : "Empfehlungen"} übernommen`);
      }
    });

    root.querySelector("#reserve-clear")?.addEventListener("click", () => {
      selection.clear();
      refreshSelection();
    });
    root.querySelector("#reserve-period-jump")?.addEventListener("click", () => {
      const scheduleCard = root.querySelector("#reserve-schedule");
      if (!scheduleCard || scheduleCard.hidden) return;
      scheduleCard.scrollIntoView?.({ behavior: "smooth", block: "start" });
      root.querySelector("#res-date")?.focus({ preventScroll: true });
    });

    const ensureDurationOption = (minutes) => {
      const select = root.querySelector("#res-duration");
      if (!select || !minutes) return;
      if (![...select.options].some((option) => Number(option.value) === Number(minutes))) {
        const option = document.createElement("option");
        option.value = String(minutes);
        option.textContent = `${minutes} Min.`;
        select.appendChild(option);
      }
      select.value = String(minutes);
    };
    const syncPeriodSelect = () => {
      const select = root.querySelector("#res-period");
      if (!select) return;
      const start = root.querySelector("#res-start")?.value || "";
      const duration = Number(root.querySelector("#res-duration")?.value || 0);
      const match = [...select.options].find((option) => option.dataset.start === start && Number(option.dataset.duration) === duration);
      select.value = match?.value || "";
    };
    const apply = () => {
      syncPeriodSelect();
      const seriesInput = root.querySelector("#res-series-enabled");
      const weeksInput = root.querySelector("#res-series-weeks");
      const seriesOn = Boolean(seriesInput?.checked);
      if (weeksInput) weeksInput.disabled = !seriesOn;
      updateQuery({
        room_id: root.querySelector("#res-room").value,
        date: root.querySelector("#res-date").value,
        start: root.querySelector("#res-start").value,
        duration: root.querySelector("#res-duration").value,
        series: seriesOn ? "1" : "",
        weeks: seriesOn ? currentSeriesWeeks() : ""
      });
    };
    root.querySelector("#res-period")?.addEventListener("change", (event) => {
      const option = event.target.selectedOptions?.[0];
      if (!option || !option.dataset.start) {
        apply();
        return;
      }
      const start = root.querySelector("#res-start");
      if (start) start.value = option.dataset.start;
      ensureDurationOption(Number(option.dataset.duration));
      apply();
    });
    root.querySelectorAll("[data-period-start]").forEach((button) => button.addEventListener("click", () => {
      const start = root.querySelector("#res-start");
      if (start) start.value = button.getAttribute("data-period-start") || "";
      ensureDurationOption(Number(button.getAttribute("data-period-minutes") || 45));
      apply();
    }));
    const applyRoom = () => {
      const hidden = root.querySelector("#res-room");
      const search = root.querySelector("#res-room-search");
      if (!hidden) return;
      if (!hidden.value && search?.value.trim()) return;
      apply();
    };
    root.querySelector("#res-room")?.addEventListener("change", applyRoom);
    root.querySelector("#res-room-search")?.addEventListener("input", (event) => {
      if (!event.target.value.trim()) applyRoom();
    });
    ["#res-date", "#res-start", "#res-duration"].forEach((selector) => root.querySelector(selector)?.addEventListener("change", apply));
    root.querySelector("#res-series-enabled")?.addEventListener("change", apply);
    root.querySelector("#res-series-weeks")?.addEventListener("change", () => {
      const input = root.querySelector("#res-series-weeks");
      if (input) input.value = String(currentSeriesWeeks());
      apply();
    });

    const submitRequest = async (button) => {
      if (!selection.size) return;
      if (!validateCombobox(root, "res-room", { allowEmpty: true })) return;
      const unavailable = [...selection].filter((id) => !entryById.get(id)?.available);
      if (unavailable.length) {
        toast(
          unavailable.length === 1
            ? "1 ausgewähltes Gerät ist im gewählten Zeitraum nicht verfügbar. Bitte entfernen."
            : `${unavailable.length} ausgewählte Geräte sind im gewählten Zeitraum nicht verfügbar. Bitte entfernen.`,
          "warn"
        );
        return;
      }
      const useSeries = seriesCheckEnabled();
      const hasBlockingConflict = lastConflicts.some((conflict) => ["loan", "equipment"].includes(conflict.kind));
      if (hasBlockingConflict || (useSeries && lastConflicts.length > 0)) {
        toast(useSeries ? "Bitte zuerst alle Konflikte der Serie auflösen." : "Bitte zuerst die Geräte-Konflikte auflösen oder eine Alternative wählen.", "warn");
        return;
      }
      await withBusy(button, async () => {
        try {
          if (useSeries) {
            const weeks = currentSeriesWeeks();
            const result = await api.post("/api/lending/series", {
              item_ids: [...selection],
              room_id: root.querySelector("#res-room")?.value || null,
              starts_at: data.from,
              due_at: data.to,
              weeks,
              purpose: root.querySelector("#reserve-purpose")?.value.trim() || undefined,
              auto_approve: false
            });
            selection.clear();
            toast(`Serienbuchung mit ${result.count || result.loans?.length || weeks} wöchentlichen Terminen angefragt`);
            location.hash = "#/loans";
            return;
          }
          const result = await api.post("/api/lending/loans", {
            items: [...selection],
            room_id: root.querySelector("#res-room")?.value || null,
            starts_at: data.from,
            duration_minutes: data.duration,
            purpose: root.querySelector("#reserve-purpose")?.value.trim() || undefined,
            auto_approve: false
          });
          selection.clear();
          toast(`Anfrage ${result.loan.code} zur Freigabe eingereicht`);
          location.hash = `#/loans/${result.loan.id}`;
        } catch (err) {
          toast(err.message, "error");
        }
      });
    };
    root.querySelector("#reserve-submit")?.addEventListener("click", (event) => void submitRequest(event.currentTarget));
    root.querySelector("#reserve-purpose")?.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const button = root.querySelector("#reserve-submit");
      if (button && !button.disabled) void submitRequest(button);
    });

    refreshSelection();
    return () => {
      clearTimeout(conflictTimer);
      conflictRequestToken += 1;
    };
  }
});

export {
  DURATIONS,
  baseName,
  buildCatalog,
  buildKitCards,
  catalogFilters,
  defaults,
  load,
  roomLabel,
  selection,
  selectionSummary,
  updateQuery
};
