import { api } from "../api.js";
import { page, shouldSkipAutoRefresh } from "../router.js";
import { badge, confirmDialog, emptyState, esc, fmtDateTime, fmtTime, handleFormError, icon, lineChart, networkSourceLabel, openModal, printDocument, ticketStatusBadge, timeAgo, toast, traffic, withBusy } from "../ui.js";
import { pageHeader } from "./shared.js";
import { runSpeedtest } from "./tickets.js";
import { roomPlanHref } from "../room-plan.js";
import { floorRooms as roomsOnFloor, inPlanBuilding, isStale, planBuilding, roomPlanLabel, roomSearchText } from "../plan-model.js";
import { PLAN_HOURS, mountPlan, planHoursLabel, planStateFromQuery } from "../plan-view.js";
import { PLAN_METRICS } from "../plan-metrics.js";
import { EVENT_STATUS_LABELS, LOAN_STATUS_LABELS, REPAIR_STATUS_LABELS } from "../../../shared/domain.js";

const ROOM_STATUS_LABELS = { ok: "In Ordnung", maintenance: "Wartung", closed: "Geschlossen" };
const OUTAGE_SEVERITY_LABELS = { minor: "Gering", major: "Erheblich", critical: "Kritisch" };

function networkPill(network) {
  if (!network?.sample)
    return `<span class="chip">${icon("wifi", 12)} keine Daten</span>`;
  const level = network.level;
  return `<span class="chip chip--${level === "good" ? "ok" : level === "warn" ? "warn" : "crit"}">${icon("wifi", 12)} ${network.score}/100</span>`;
}
function roomCard(room, { showItemCount = true } = {}) {
  return `<a class="room-card" href="#/rooms/${esc(room.id)}" data-floor="${esc(room.floor || "")}" data-search="${esc(roomSearchText(room))}">
    <div class="room-photo">${room.photo ? `<img src="/files/${esc(room.photo)}" alt="${esc(room.name)}" loading="lazy" />` : icon("building", 28)}</div>
    <div class="room-body">
      <div class="row between"><b>${esc(room.name)}</b>${networkPill(room.network)}</div>
      <div class="faint tiny">${esc([room.building, room.floor].filter(Boolean).join(" · ") || "—")} ${room.seats ? `· ${room.seats} Plätze` : ""}</div>
      <div class="tags mt-2">${(room.tech || []).slice(0, 4).map((t) => `<span class="chip">${esc(typeof t === "string" ? t : t.name || "")}</span>`).join("") || `<span class="faint tiny">Keine Technik hinterlegt</span>`}</div>
      <div class="row between mt-2"><span class="faint tiny">${showItemCount ? `${room.item_count || 0} Gerät${room.item_count === 1 ? "" : "e"}` : esc(room.notes || "")}</span>
        ${badge(ROOM_STATUS_LABELS[room.status] || room.status || "In Ordnung", room.status === "closed" ? "crit" : room.status === "maintenance" ? "warn" : "ok")}</div>
    </div></a>`;
}
function archivedRoomCard(room) {
  return `<div class="card archive-room-card">
    <div class="card-body">
      <div class="row between"><a href="#/rooms/${esc(room.id)}"><b>${esc(room.name)}</b></a>${badge("archiviert", "neutral")}</div>
      <div class="faint tiny mt-1">${esc([room.building, room.floor].filter(Boolean).join(" · ") || "—")}</div>
      <div class="row between mt-2"><span class="faint tiny">${room.seed_key ? "Basisraum" : "Raum"}${room.updated_at ? ` · ${esc(timeAgo(room.updated_at))}` : ""}</span>
        <button class="btn btn--sm btn--soft" data-restore-room="${esc(room.id)}">${icon("refresh", 13)} Wiederherstellen</button></div>
    </div>
  </div>`;
}
function floorRank(value) {
  const text = String(value || "").toLowerCase();
  if (/untergeschoss|\bug\b|keller/.test(text)) return 0;
  if (/^eg$|erdgeschoss/.test(text)) return 1;
  const number = text.match(/(\d+)/);
  return number ? 1 + Number(number[1]) : 99;
}
function roomListHtml(rooms, archivedRooms = []) {
  if (!rooms.length && !archivedRooms.length)
    return emptyState({ iconName: "building", title: "Noch keine Räume", text: "Fügen Sie Räume hinzu, um Technik zu dokumentieren und das Netzwerk zu überwachen." });
  const floors = [...new Set(rooms.map((room) => room.floor).filter(Boolean))]
    .sort((a, b) => floorRank(a) - floorRank(b) || String(a).localeCompare(String(b), "de", { numeric: true }));
  return `<div class="toolbar" id="room-filters">
      <div class="grow"><input class="input" id="room-search" type="search" placeholder="Raum, Gebäude, Etage oder Technik suchen …" aria-label="Räume durchsuchen" autocomplete="off" /></div>
      <select class="select" id="room-floor" aria-label="Nach Etage filtern" style="max-width:210px">
        <option value="">Alle Etagen</option>
        ${floors.map((floor) => `<option value="${esc(floor)}">${esc(floor)}</option>`).join("")}
      </select>
      <span class="faint tiny" id="room-count" aria-live="polite">${rooms.length} ${rooms.length === 1 ? "Raum" : "Räume"}</span>
    </div>
    <div class="grid grid--3" id="room-grid">${rooms.map((room) => roomCard(room)).join("")}</div>
    <div id="room-filter-empty" hidden>${emptyState({ iconName: "search", title: "Keine passenden Räume", text: "Versuchen Sie einen anderen Suchbegriff oder wählen Sie eine andere Etage." })}</div>
    ${archivedRooms.length ? `<details class="archive-rooms mt-2" open>
      <summary class="section-title">Archivierte Räume <span class="faint tiny">${archivedRooms.length}</span></summary>
      <div class="grid grid--3 mt-2" id="room-archive">${archivedRooms.map(archivedRoomCard).join("")}</div>
    </details>` : ""}`;
}
function planHtml(data, ctx) {
  const rooms = data.rooms || [];
  const plans = data.plans || [];
  const active = plans.find((plan) => plan.key === data.active_floor) || plans[0] || null;
  const building = active ? planBuilding(rooms, active.key, active.building) : "";
  const floorList = active
    ? roomsOnFloor(rooms, active.key)
        .filter((room) => inPlanBuilding(room, building))
        .sort((a, b) => String(a.name).localeCompare(String(b.name), "de", { numeric: true }))
    : [];
  const positioned = floorList.filter((room) => room.plan_x != null && room.plan_y != null);
  const unplaced = floorList.filter((room) => room.plan_x == null || room.plan_y == null);
  const canManage = ctx.has("monitoring.manage");
  const state = planStateFromQuery(ctx.query);
  const metricOptions = Object.entries(PLAN_METRICS).map(([key, info]) => `<option value="${key}" ${state.metric === key ? "selected" : ""}>${esc(info.label)} (${esc(info.unit)})</option>`).join("");
  const hourOptions = PLAN_HOURS.map((hours) => `<option value="${hours}" ${state.hours === hours ? "selected" : ""}>${hours === 1 ? "letzte Stunde" : hours === 24 ? "letzte 24 Stunden" : "letzte 7 Tage"}</option>`).join("");
  return `<div class="card plan-card" id="plan-card">
    <div class="card-head">${icon("map", 17)}<h3>Gebäudeplan & Wi-Fi heatmap</h3><span class="grow"></span>
      ${canManage && active ? `<button class="btn btn--sm btn--soft" id="plan-reset">Plan zurücksetzen</button>
      <label class="btn btn--sm btn--soft">${icon("upload", 13)} Plan ersetzen<input type="file" id="plan-upload" accept="image/*" hidden /></label>` : ""}
    </div>
    ${plans.length ? `<div class="tabs plan-floor-tabs">${plans.map((plan) => {
    return `<a class="tab ${active?.key === plan.key ? "active" : ""}" href="#/rooms?tab=plan&floor=${encodeURIComponent(plan.key)}">${icon("map", 13)} ${esc(plan.label)}</a>`;
  }).join("")}</div>` : ""}
    <div class="card-body">
      ${active ? `<div class="plan-toolbar">
            <div class="grow"><input class="input" id="plan-search" type="search" placeholder="Raum suchen – auch auf anderen Etagen …" aria-label="Räume auf dem Gebäudeplan suchen" autocomplete="off" value="${esc(state.query)}" /></div>
            <label class="check tiny"><input type="checkbox" id="plan-labels" ${state.labels ? "checked" : ""} /><span>Namen anzeigen</span></label>
            <div class="plan-zoom" role="group" aria-label="Planzoom">
              <button class="btn btn--sm btn--soft" type="button" data-plan-zoom="out" aria-label="Verkleinern">−</button>
              <span class="faint tiny" id="plan-zoom-label">${Math.round(state.zoom * 100)} %</span>
              <button class="btn btn--sm btn--soft" type="button" data-plan-zoom="in" aria-label="Vergrößern">+</button>
              <button class="btn btn--sm btn--soft" type="button" data-plan-zoom="reset" aria-label="Zoom zurücksetzen">1:1</button>
            </div>
            <button class="btn btn--sm btn--soft" type="button" id="plan-fullscreen">Vollbild</button>
            <button class="btn btn--sm btn--soft" type="button" id="plan-print">Drucken</button>
            ${canManage ? `<button class="btn btn--sm btn--soft" type="button" id="plan-edit-toggle">Positionen bearbeiten</button>` : ""}
          </div>
          <div class="plan-toolbar plan-toolbar--meta">
            <label class="plan-select-label">Messwert <select class="select" id="plan-metric">${metricOptions}</select></label>
            <label class="plan-select-label">Zeitraum <select class="select" id="plan-hours">${hourOptions}</select></label>
            <span class="faint tiny" id="plan-search-count" aria-live="polite"></span>
          </div>
          <div class="plan-viewport" id="plan-viewport">
            <div class="plan-canvas ${state.labels ? "plan-canvas--labels" : ""}" id="plan-canvas" style="--plan-zoom:${state.zoom}">
              <img src="${esc(active.url)}" alt="${esc(active.label)}" />
              ${positioned.map((room) => {
    const hasData = Boolean(room.network?.sample);
    const stale = isStale(room.network?.sample?.ts);
    const level = stale ? "unknown" : room.network?.level || "unknown";
    return `<a class="plan-marker plan-marker--${level}${hasData ? "" : " plan-marker--compact"}${stale ? " plan-marker--stale" : ""}" href="#/rooms/${esc(room.id)}" data-room-id="${esc(room.id)}" data-has-data="${hasData ? "1" : "0"}" data-search="${esc(roomSearchText(room))}" style="left:${room.plan_x}%;top:${room.plan_y}%" aria-label="${esc(roomPlanLabel(room))}" draggable="false">
                    <span class="plan-marker-dot"></span><span class="plan-marker-label">${esc(room.name)}</span></a>`;
  }).join("")}
              <div class="plan-tooltip" id="plan-tooltip" role="tooltip" hidden></div>
            </div>
          </div>
          <div class="plan-legend" id="plan-legend" aria-live="polite"><span class="faint tiny">Messwerte werden geladen …</span></div>
          <div class="plan-other" id="plan-other-floors" hidden></div>
          <div id="plan-search-empty" class="hint mt-1" hidden>Kein Raum in diesem Gebäude passt zur Suche.</div>
          ${canManage ? `<div class="plan-editbar" id="plan-editbar" hidden>
            <div class="row between plan-editbar-head">
              <div><b>Positionen bearbeiten</b><div class="faint tiny">Marker ziehen oder unten einen Raum wählen und auf den Plan klicken.</div></div>
              <div class="row"><button class="btn btn--sm" type="button" id="plan-undo" disabled>Rückgängig</button><button class="btn btn--sm btn--primary" type="button" id="plan-edit-done">Fertig</button></div>
            </div>
            <div id="plan-unplaced"></div>
          </div>` : ""}
          <div class="row between plan-meta-row mt-1"><span class="faint tiny" id="plan-meta">${esc(building || "Gebäude")} · ${positioned.length} von ${floorList.length} Räumen positioniert${active.uploaded_at ? ` · Plan ${esc(timeAgo(active.uploaded_at))}` : ""}</span>
            <span class="faint tiny" id="plan-freshness">Farbe: ${esc(PLAN_METRICS[state.metric].label)} · Zeitraum: ${esc(planHoursLabel(state.hours))}</span></div>
          ${unplaced.length ? `<div class="hint mt-1" id="plan-unplaced-hint">${unplaced.length} ${unplaced.length === 1 ? "Raum hat" : "Räume haben"} noch keine Position. ${canManage ? "Mit „Positionen bearbeiten“ direkt im Plan setzen." : "Ein Administrator kann die Position festlegen."}</div>` : ""}` : `<div class="empty">${icon("map", 26)}<h4>Kein Gebäudeplan für diese Etage</h4><p>Laden Sie einen Grundriss als PNG, JPG, SVG oder WebP hoch. Die Raumpositionen werden dann als Live-Heatmap angezeigt.</p>
            ${canManage ? `<label class="btn btn--primary">${icon("upload", 15)} Plan hochladen<input type="file" id="plan-upload-empty" accept="image/*" hidden /></label>` : ""}</div>`}
    </div>
  </div>
  ${active && floorList.length ? `<section class="plan-rooms"><div class="section-title mt-2">Räume im ${esc(active.label)} <span class="faint tiny">${floorList.length}</span></div>
    <div class="grid grid--3">${floorList.map((room) => roomCard(room, { showItemCount: false })).join("")}</div></section>` : ""}`;
}
async function loadRooms(ctx) {
  const tab = ctx.query.get("tab") || "rooms";
  if (tab === "plan") {
    const floor = ctx.query.get("floor");
    const plan = await api.get(floor ? `/api/facilities/plan?floor=${encodeURIComponent(floor)}` : "/api/facilities/plan");
    return { tab, ...plan };
  }
  const data = await api.get("/api/rooms");
  return { tab, ...data };
}
page("/rooms", {
  permission: "monitoring.view",
  title: "Räume & Plan",
  refreshOn: ["rooms", "network"],
  async load(ctx) {
    return loadRooms(ctx);
  },
  render(data, ctx) {
    const canManage = ctx.has("monitoring.manage");
    return `<div class="page">
      ${pageHeader({
      title: "Räume & Gebäude",
      sub: "Raumtechnik, verfügbare Anschlüsse und aktuelle WLAN-Qualität.",
      actions: `<a class="btn" href="#/monitoring">${icon("activity", 16)} Netzwerk</a>${canManage ? `<button class="btn btn--primary" id="add-room">${icon("plus", 16)} Raum hinzufügen</button>` : ""}`
    })}
      <div class="tabs">
        <a class="tab ${data.tab === "rooms" ? "active" : ""}" href="#/rooms">${icon("building", 15)} Räume</a>
        <a class="tab ${data.tab === "plan" ? "active" : ""}" href="#/rooms?tab=plan">${icon("map", 15)} Gebäudeplan & Heatmap</a>
      </div>
      ${data.tab === "plan" ? planHtml(data, ctx) : roomListHtml(data.rooms || [], data.archived_rooms || [])}
    </div>`;
  },
  realtime(payload, { refresh }) {
    // Dragging a marker saves through the room API, whose broadcast must not
    // rebuild the plan and drop the edit mode under the user's pointer.
    if (document.querySelector(".plan-canvas--editing"))
      return;
    if (!["rooms", "network"].includes(payload.resource) || shouldSkipAutoRefresh())
      return;
    refresh();
  },
  mount(root, data, ctx) {
    const cleanupPlan = data.tab === "plan" ? mountPlan(root, data, ctx) : null;
    root.querySelector("#add-room")?.addEventListener("click", () => openRoomModal(null, ctx));
    const roomSearch = root.querySelector("#room-search");
    const roomFloor = root.querySelector("#room-floor");
    const roomGrid = root.querySelector("#room-grid");
    const roomCount = root.querySelector("#room-count");
    const roomFilterEmpty = root.querySelector("#room-filter-empty");
    if (roomSearch && roomFloor && roomGrid) {
      const cards = [...roomGrid.querySelectorAll(".room-card")];
      const applyRoomFilter = () => {
        const query = roomSearch.value.trim().toLowerCase();
        const floor = roomFloor.value;
        let visible = 0;
        cards.forEach((card) => {
          const matches = (!query || card.dataset.search.includes(query)) && (!floor || card.dataset.floor === floor);
          card.style.display = matches ? "" : "none";
          if (matches)
            visible++;
        });
        if (roomCount)
          roomCount.textContent = query || floor ? `${visible} von ${cards.length} Räumen` : `${cards.length} ${cards.length === 1 ? "Raum" : "Räume"}`;
        if (roomGrid)
          roomGrid.style.display = visible ? "" : "none";
        if (roomFilterEmpty)
          roomFilterEmpty.hidden = visible > 0 || cards.length === 0;
      };
      roomSearch.addEventListener("input", applyRoomFilter);
      roomFloor.addEventListener("change", applyRoomFilter);
      applyRoomFilter();
    }
    root.querySelectorAll("[data-restore-room]").forEach((button) => button.addEventListener("click", async () => {
      try {
        await api.patch(`/api/rooms/${button.getAttribute("data-restore-room")}`, { archived: 0 });
        toast("Raum wiederhergestellt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    return cleanupPlan;
  }
});
function openRoomModal(room, ctx) {
  const tech = Array.isArray(room?.tech) ? room.tech.join(", ") : "";
  const connections = Array.isArray(room?.connections) ? room.connections.join(", ") : "";
  openModal({
    title: room ? `${room.name} bearbeiten` : "Raum hinzufügen",
    size: "wide",
    body: `<form id="room-form" class="form-grid">
      <div class="field span-2"><label>Name *</label><input class="input" name="name" required value="${esc(room?.name || "")}" /></div>
      <div class="field"><label>Gebäude</label><input class="input" name="building" value="${esc(room?.building || "")}" /></div>
      <div class="field"><label>Etage</label><input class="input" name="floor" value="${esc(room?.floor || "")}" /></div>
      <div class="field"><label>Sitzplätze</label><input class="input" type="number" name="seats" value="${room?.seats ?? ""}" /></div>
      <div class="field"><label>Status</label><select class="select" name="status">${["ok", "maintenance", "closed"].map((s) => `<option value="${s}" ${room?.status === s ? "selected" : ""}>${ROOM_STATUS_LABELS[s]}</option>`).join("")}</select></div>
      <div class="field"><label>Erforderlicher Adapter</label><select class="select" name="requires_adapter"><option value="">Keiner</option>${["HDMI", "VGA", "USB-C", "DisplayPort"].map((a) => `<option value="${a}" ${room?.requires_adapter === a ? "selected" : ""}>${a}</option>`).join("")}</select></div>
      <div class="field"><label>Gateway IP</label><input class="input" name="gateway_ip" value="${esc(room?.gateway_ip || "")}" /></div>
      <div class="field"><label>Plan X (%)</label><input class="input" type="number" name="plan_x" min="0" max="100" step="0.1" value="${room?.plan_x ?? ""}" /></div>
      <div class="field"><label>Plan Y (%)</label><input class="input" type="number" name="plan_y" min="0" max="100" step="0.1" value="${room?.plan_y ?? ""}" /></div>
      <div class="field span-all"><label>Installierte Technik <span class="faint tiny">(durch Kommas getrennt)</span></label><input class="input" name="tech" value="${esc(tech)}" placeholder="Beamer, HDMI, Lautsprecher, Dokumentenkamera" /></div>
      <div class="field span-all"><label>Verfügbare Anschlüsse</label><input class="input" name="connections" value="${esc(connections)}" placeholder="HDMI-Wandanschluss, LAN-Dose, USB-C, Strom" /></div>
      <div class="field span-all"><label>Notizen</label><textarea class="textarea" name="notes">${esc(room?.notes || "")}</textarea></div>
    </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="room-save">${room ? "Speichern" : "Raum hinzufügen"}</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#room-save").addEventListener("click", async () => {
        const form = modal.querySelector("#room-form");
        if (!form.reportValidity())
          return;
        const body = {
          name: form.name.value.trim(),
          building: form.building.value.trim(),
          floor: form.floor.value.trim(),
          seats: form.seats.value ? Number(form.seats.value) : null,
          status: form.status.value,
          requires_adapter: form.requires_adapter.value,
          gateway_ip: form.gateway_ip.value.trim(),
          plan_x: form.plan_x.value === "" ? null : Number(form.plan_x.value),
          plan_y: form.plan_y.value === "" ? null : Number(form.plan_y.value),
          tech: form.tech.value.split(",").map((s) => s.trim()).filter(Boolean),
          connections: form.connections.value.split(",").map((s) => s.trim()).filter(Boolean),
          notes: form.notes.value.trim(),
          ...(room ? { updated_at: room.updated_at } : {})
        };
        try {
          if (room)
            await api.patch(`/api/rooms/${room.id}`, body);
          else
            await api.post("/api/rooms", body);
          toast(room ? "Raum aktualisiert" : "Raum angelegt");
          close();
          ctx.refresh();
        } catch (err) {
          await handleFormError(err, { close, refresh: () => ctx.refresh() });
        }
      });
    }
  });
}
page("/rooms/:id", {
  permission: "monitoring.view",
  title: "Raum",
  refreshOn: ["rooms", "network", "tickets"],
  async load(ctx) {
    return api.get(`/api/rooms/${ctx.params.id}`);
  },
  render(data, ctx) {
    const room = data.room;
    const network = data.network;
    const canManage = ctx.has("monitoring.manage");
    const canViewInventory = ctx.has("inventory.view");
    const canViewLoans = ctx.has("lending.request");
    const canViewEvents = ctx.has("events.view");
    const history = data.history || { tickets: data.tickets || [], loans: data.loans_today || [], repairs: [], events: data.events || [] };
    const actions = `${!room.archived ? `<a class="btn" href="#${roomPlanHref(room)}">${icon("map", 15)} Plan</a>` : ""}
      ${!room.archived ? `<a class="btn btn--soft" href="#/tickets?new=1&room_id=${esc(room.id)}">${icon("ticket", 15)} Ticket melden</a>` : ""}
      ${!room.archived ? `<button class="btn btn--soft" id="room-qr">${icon("qr", 15)} Raum-QR</button>` : ""}
      ${canManage && room.archived ? `<button class="btn btn--primary" id="restore-room">${icon("refresh", 15)} Wiederherstellen</button>` : ""}
      ${canManage && !room.archived ? `<button class="btn btn--soft" id="edit-room">${icon("edit", 15)} Bearbeiten</button>` : ""}
      ${canManage && !room.archived ? `<button class="btn btn--soft" id="report-outage">${icon("alert", 15)} Ausfall melden</button>` : ""}
      ${!room.archived && canManage ? `<button class="btn btn--primary" id="measure-room">${icon("activity", 15)} Jetzt messen</button>` : ""}
      ${canManage && !room.archived && room.seed_key ? `<button class="btn btn--soft btn--danger" id="remove-room">${icon("trash", 15)} Archivieren</button>` : ""}`;
    return `<div class="page">
      ${pageHeader({ title: esc(room.name), sub: `${esc([room.building, room.floor].filter(Boolean).join(" · ") || "—")}${room.seats ? ` · ${room.seats} Plätze` : ""}`, actions, back: "/rooms" })}

      <div class="widgets">
        <div class="card w-8">
          <div class="room-hero">${room.photo ? `<img src="/files/${esc(room.photo)}" alt="${esc(room.name)}" />` : `<div class="room-hero-empty">${icon("building", 40)}</div>`}
            ${canManage && !room.archived ? `<label class="room-photo-edit">${icon("camera", 14)} Foto ändern<input type="file" id="room-photo" accept="image/*" hidden /></label>` : ""}</div>
          <div class="card-body">
            <div class="row row--wrap" style="gap:6px">${badge(ROOM_STATUS_LABELS[room.status] || room.status || "In Ordnung", room.status === "closed" ? "crit" : room.status === "maintenance" ? "warn" : "ok")}
              ${room.archived ? badge("archiviert", "neutral") : ""}
              ${room.requires_adapter ? badge(`${room.requires_adapter}-Adapter`, "warn") : ""}
              ${room.gateway_ip ? `<span class="chip mono">${esc(room.gateway_ip)}</span>` : ""}</div>
            ${room.archived ? `<div class="hint mt-1">Dieser Raum ist archiviert und wird in Listen, Plänen und Suchen ausgeblendet. ${canManage ? 'Mit „Wiederherstellen“ machen Sie ihn wieder aktiv.' : 'Ein Administrator kann ihn wiederherstellen.'}</div>` : ""}
            <div class="grid grid--2 mt-2">
              <div><div class="section-title">Installierte Technik</div><div class="tags">${(room.tech || []).map((t) => `<span class="chip">${esc(typeof t === "string" ? t : t.name || "")}</span>`).join("") || `<span class="faint small">—</span>`}</div></div>
              <div><div class="section-title">Anschlüsse</div><div class="tags">${(room.connections || []).map((c) => `<span class="chip chip--accent">${esc(typeof c === "string" ? c : c.name || "")}</span>`).join("") || `<span class="faint small">—</span>`}</div></div>
            </div>
            ${room.notes ? `<div class="divider"></div><div class="small muted">${esc(room.notes)}</div>` : ""}
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("wifi", 17)}<h3>WLAN-Qualität</h3><span class="grow"></span>${network?.sample ? traffic(network.level, `${network.score}/100`) : badge("keine Daten", "neutral")}</div>
          <div class="card-body">
            ${network?.sample ? `<div class="row between"><span class="faint small">Latenz</span><b>${network.sample.latency_ms ?? "—"} ms</b></div>
                <div class="row between mt-1"><span class="faint small">Jitter</span><b>${network.sample.jitter_ms ?? "—"} ms</b></div>
                <div class="row between mt-1"><span class="faint small">Herunterladen</span><b>${network.sample.down_mbps ?? "—"} Mbit/s</b></div>
                <div class="row between mt-1"><span class="faint small">Hochladen</span><b>${network.sample.up_mbps ?? "—"} Mbit/s</b></div>
                <div class="row between mt-1"><span class="faint small">Verlust</span><b>${network.sample.loss_pct ?? "—"} %</b></div>
                <div class="faint tiny mt-2">Gemessen ${esc(timeAgo(network.sample.ts))} · ${esc(networkSourceLabel(network.sample.source))}</div>
                ${(network.reasons || []).length ? `<div class="divider"></div><div class="faint tiny">${network.reasons.map((r) => `<div>• ${esc(r)}</div>`).join("")}</div>` : ""}` : `<p class="faint small">Noch keine Messwerte. Nutzen Sie „Jetzt messen“ in diesem Raum oder einen WLAN-Test aus einem Ticket.</p>`}
            ${network?.sample ? `<div class="mt-2">${lineChart({ series: [{ values: (data.samples || []).slice(-40).map((s) => s.latency_ms || 0), color: "#7cc4ff" }], labels: (data.samples || []).slice(-40).map((s) => fmtTime(s.ts)), height: 110 })}</div>` : ""}
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("box", 17)}<h3>Hier gelagerte Geräte</h3></div>
          <div class="card-body"><div class="tags">${(data.items || []).map((item) => canViewInventory ? `<a class="chip chip--button" href="#/inventory/${esc(item.id)}">${esc(item.name)}</a>` : `<span class="chip">${esc(item.name)}</span>`).join("") || `<span class="faint small">Diesem Raum sind keine Geräte zugeordnet.</span>`}</div></div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("calendar", 17)}<h3>Heute</h3></div>
          <div class="card-body">
            ${(data.loans_today || []).length ? `<div class="list">${data.loans_today.map((loan) => { const tag = canViewLoans ? "a" : "div"; const href = canViewLoans ? ` href="#/loans/${esc(loan.id)}"` : ""; return `<${tag} class="list-item${canViewLoans ? " list-item--link" : ""}"${href} style="text-decoration:none">
                  <div class="list-main"><div class="list-title">${esc(loan.teacher_name || "")}</div><div class="list-sub">${esc(fmtTime(loan.starts_at))}–${esc(fmtTime(loan.due_at))} · ${esc(loan.code)}</div></div></${tag}>`; }).join("")}</div>` : `<p class="faint small">Heute keine Ausleihen in diesem Raum.</p>`}
            ${(data.events || []).length ? `<div class="divider"></div>${data.events.map((event) => canViewEvents ? `<a class="card-link" style="display:block" href="#/events/${esc(event.id)}">${icon("star", 12)} ${esc(event.title)} · ${esc(fmtTime(event.starts_at))}</a>` : `<div class="card-link" style="display:block">${icon("star", 12)} ${esc(event.title)} · ${esc(fmtTime(event.starts_at))}</div>`).join("")}` : ""}
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("ticket", 17)}<h3>Tickets</h3><span class="grow"></span><span class="faint tiny">${(data.tickets || []).length}</span></div>
          <div class="card-body card-body--flush">
            ${(data.tickets || []).length ? `<div class="list">${data.tickets.slice(0, 8).map((ticket) => `<a class="list-item list-item--link" href="#/tickets/${esc(ticket.id)}" style="text-decoration:none">
                  <div class="list-main"><div class="list-title">${esc(ticket.title)}</div><div class="list-sub">${esc(ticket.code)} · ${esc(timeAgo(ticket.created_at))}</div></div>
                  ${ticketStatusBadge(ticket.status)}</a>`).join("")}</div>` : `<div class="empty" style="padding:24px"><p class="faint">Keine Tickets für diesen Raum.</p><a class="btn btn--soft btn--sm mt-1" href="#/tickets?new=1&room_id=${esc(room.id)}">${icon("plus", 13)} Ticket melden</a></div>`}
          </div>
        </div>

        <div class="card w-12">
          <div class="card-head">${icon("history", 17)}<h3>Verlauf</h3><span class="grow"></span><span class="faint tiny">Tickets, Reparaturen, Ausleihen und Veranstaltungen</span></div>
          <div class="card-body">
            <div class="grid grid--2">
              <div><div class="section-title">${icon("wrench", 13)} Reparaturen</div>
                ${(history.repairs || []).length ? `<div class="list">${history.repairs.map((repair) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(repair.code)} · ${esc(repair.item_name)}</div><div class="list-sub">${esc(repair.issue || "")} · ${esc(timeAgo(repair.created_at))}</div></div><div class="list-side">${badge(REPAIR_STATUS_LABELS[repair.status] || repair.status, repair.status === "done" ? "ok" : repair.status === "unrepairable" ? "crit" : "warn")}</div></div>`).join("")}</div>` : `<p class="faint small">Keine Reparaturen für Geräte in diesem Raum.</p>`}</div>
              <div><div class="section-title">${icon("clock", 13)} Ausleihen</div>
                ${(history.loans || []).length ? `<div class="list">${history.loans.slice(0, 8).map((loan) => { const href = canViewLoans ? `href="#/loans/${esc(loan.id)}"` : ""; return `<${canViewLoans ? "a" : "div"} class="list-item${canViewLoans ? " list-item--link" : ""}" ${href} style="text-decoration:none"><div class="list-main"><div class="list-title">${esc(loan.code)} · ${esc(loan.teacher_name || "")}</div><div class="list-sub">${esc(loan.item_names || "")} · ${esc(fmtDateTime(loan.starts_at))}</div></div>${badge(LOAN_STATUS_LABELS[loan.status] || loan.status, loan.status === "returned" ? "ok" : loan.status === "overdue" ? "crit" : "info")}</${canViewLoans ? "a" : "div"}>`; }).join("")}</div>` : `<p class="faint small">Keine Ausleihen für diesen Raum.</p>`}</div>
              <div><div class="section-title">${icon("star", 13)} Veranstaltungen</div>
                ${(history.events || []).length ? `<div class="list">${history.events.slice(0, 8).map((event) => { const href = canViewEvents ? `href="#/events/${esc(event.id)}"` : ""; return `<${canViewEvents ? "a" : "div"} class="list-item${canViewEvents ? " list-item--link" : ""}" ${href} style="text-decoration:none"><div class="list-main"><div class="list-title">${esc(event.title)}</div><div class="list-sub">${esc(fmtDateTime(event.starts_at))} · ${esc(EVENT_STATUS_LABELS[event.status] || event.status || "")}</div></div></${canViewEvents ? "a" : "div"}>`; }).join("")}</div>` : `<p class="faint small">Keine Veranstaltungen in diesem Raum.</p>`}</div>
            </div>
          </div>
        </div>

        <div class="card w-6">
          <div class="card-head">${icon("activity", 17)}<h3>Netzwerkverlauf</h3></div>
          <div class="card-body">${lineChart({
      series: [
        { values: (data.samples || []).map((s) => s.latency_ms || 0), color: "#7cc4ff" },
        { values: (data.samples || []).map((s) => (s.down_mbps || 0) * 2), color: "#5be3a6" }
      ],
      labels: (data.samples || []).map((s) => fmtTime(s.ts)),
      height: 150
    })}
          <div class="row" style="gap:14px;margin-top:4px"><span class="row" style="gap:5px"><i class="legend-dot" style="background:#7cc4ff"></i><span class="faint tiny">Latenz (ms)</span></span>
            <span class="row" style="gap:5px"><i class="legend-dot" style="background:#5be3a6"></i><span class="faint tiny">Download (Mbit/s ×2)</span></span></div></div>
        </div>

        <div class="card w-6">
          <div class="card-head">${icon("alert", 17)}<h3>Ausfälle</h3></div>
          <div class="card-body">
            ${(data.outages || []).length ? `<div class="list">${data.outages.map((outage) => `<div class="list-item">
                  <div class="list-main"><div class="list-title">${esc(outage.cause || "Netzwerkstörung")} ${outage.ended_at ? badge("behoben", "ok") : badge("aktiv", "crit")}</div>
                  <div class="list-sub">${esc(fmtDateTime(outage.started_at))}${outage.ended_at ? ` → ${esc(fmtDateTime(outage.ended_at))}` : ""} · ${esc(OUTAGE_SEVERITY_LABELS[outage.severity] || outage.severity)}</div></div>
                  ${canManage && !outage.ended_at ? `<button class="btn btn--sm btn--soft" data-close-outage="${esc(outage.id)}">Schließen</button>` : ""}</div>`).join("")}</div>` : `<p class="faint small">Keine Ausfälle erfasst.</p>`}
          </div>
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    const room = data.room;
    root.querySelector("#room-qr")?.addEventListener("click", async () => {
      try {
        const response = await fetch(`/api/rooms/${room.id}/qr.svg`, { cache: "no-store" });
        if (!response.ok) throw new Error("QR-Code konnte nicht geladen werden.");
        const svg = await response.text();
        printDocument(`Raum-QR · ${room.name}`, `<div class="head"><div><h1>Ticket melden · ${esc(room.name)}</h1><div class="school">${esc([room.building, room.floor].filter(Boolean).join(" · "))}</div></div></div>
          <div style="text-align:center;padding:10mm 0"><div style="display:inline-block;padding:5mm;border:1px solid #333">${svg}</div>
          <p style="margin-top:5mm;font-size:12pt">QR-Code scannen, um ein Ticket mit vorausgewähltem Raum zu öffnen.</p></div>`, { schoolName: data.school?.name || "TEC Station" });
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#restore-room")?.addEventListener("click", async () => {
      try {
        await api.patch(`/api/rooms/${room.id}`, { archived: 0 });
        toast("Raum wiederhergestellt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#remove-room")?.addEventListener("click", async () => {
      const ok = await confirmDialog({
        title: "Raum archivieren?",
        text: `${room.name} wird aus Listen, Plänen und Suchen ausgeblendet. Verknüpfungen zu Geräten, Ausleihen, Tickets und Veranstaltungen bleiben erhalten; der Raum kann im Archiv wiederhergestellt werden.`,
        confirmLabel: "Archivieren",
        danger: true
      });
      if (!ok)
        return;
      try {
        await api.del(`/api/rooms/${room.id}`);
        toast("Raum archiviert");
        location.hash = "#/rooms";
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#edit-room")?.addEventListener("click", () => openRoomModal(room, ctx));
    root.querySelector("#report-outage")?.addEventListener("click", () => {
      openModal({
        title: `Ausfall melden · ${room.name}`,
        size: "narrow",
        body: `<div class="field"><label>Schweregrad</label><select class="select" id="outage-severity"><option value="minor">Gering</option><option value="major" selected>Erheblich</option><option value="critical">Kritisch</option></select></div>
          <div class="field mt-1"><label>Ursache / Beschreibung</label><textarea class="textarea" id="outage-cause" placeholder="z. B. Der Switch im Steigeschacht hat keine Verbindung."></textarea></div>`,
        footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="outage-save">Ausfall melden</button>`,
        onMount: (modal, close) => {
          modal.querySelector("#outage-save").addEventListener("click", async () => {
            try {
              await api.post("/api/facilities/outages", {
                room_id: room.id,
                severity: modal.querySelector("#outage-severity").value,
                cause: modal.querySelector("#outage-cause").value.trim()
              });
              toast("Ausfall gemeldet");
              close();
              ctx.refresh();
            } catch (err) {
              toast(err.message, "error");
            }
          });
        }
      });
    });
    root.querySelectorAll("[data-close-outage]").forEach((button) => button.addEventListener("click", async () => {
      try {
        await api.patch(`/api/facilities/outages/${button.getAttribute("data-close-outage")}`, { ended_at: Date.now() });
        toast("Ausfall geschlossen");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    root.querySelector("#measure-room")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      await withBusy(button, async () => {
        button.textContent = "Messung läuft…";
        try {
          const sample = await runSpeedtest();
          const result = await api.post("/api/facilities/samples", { room_id: room.id, ...sample, source: "web" });
          toast(`Gemessen: Qualität ${result.quality.score}/100 (${result.quality.level})`);
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        } finally {
          button.innerHTML = `${icon("activity", 15)} Jetzt messen`;
        }
      });
    });
    root.querySelector("#room-photo")?.addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      if (!file)
        return;
      const form = new FormData;
      form.append("photo", file);
      try {
        await api.upload(`/api/rooms/${room.id}/photo`, form);
        toast("Raumfoto aktualisiert");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  }
});
page("/monitoring", {
  permission: "monitoring.view",
  title: "Netzwerk",
  refreshOn: ["network", "rooms", "tickets"],
  async load() {
    return api.get("/api/facilities/monitor");
  },
  render(data) {
    const summary = data.summary || {};
    const probes = data.probes || [];
    return `<div class="page">
      ${pageHeader({ title: "Netzwerk- & Gebäudeüberwachung", sub: `Live-Messung alle ${summary.interval_seconds || "—"} s · aktualisiert ${esc(fmtTime(data.updated_at))}`, actions: `<a class="btn" href="#/rooms?tab=plan">${icon("map", 16)} Plan</a>${summary.targets ? `<span class="chip">Ziele ${esc(summary.targets.map((t) => t.label || t.name || t.host || t.url || t.target || String(t)).join(", "))}</span>` : ""}` })}

      <div class="widgets">
        <div class="card stat ${summary.active_outages ? "stat--crit" : ""} w-3"><div class="stat-label">Aktive Ausfälle</div><div class="stat-value">${summary.active_outages || 0}</div><div class="stat-foot">${data.outages?.length || 0} erfasst</div></div>
        <div class="card stat w-3"><div class="stat-label">Räume online</div><div class="stat-value">${summary.online || 0}<small>/${summary.rooms || 0}</small></div><div class="stat-foot">in den letzten 6 Std. gemessen</div></div>
        <div class="card stat ${summary.avg_score != null && summary.avg_score < 60 ? "stat--warn" : "stat--ok"} w-3"><div class="stat-label">Durchschnittsqualität</div><div class="stat-value">${summary.avg_score ?? "—"}</div><div class="stat-foot">${summary.measured || 0} Räume mit Daten</div></div>
        <div class="card stat w-3"><div class="stat-label">Messverfügbarkeit</div><div class="stat-value">${data.probe_uptime ?? "—"}<small>%</small></div><div class="stat-foot">letzte 24 Std.</div></div>

        <div class="card w-8">
          <div class="card-head">${icon("map", 17)}<h3>Raumqualität</h3><span class="grow"></span><a class="card-link" href="#/rooms?tab=plan">Heatmap</a></div>
          <div class="card-body card-body--flush">
            ${(data.rooms || []).length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Raum</th><th>Qualität</th><th>Latenz</th><th>Download</th><th>Verlust</th><th>Letzte Messung</th><th>Offene Tickets</th></tr></thead>
                <tbody>${data.rooms.map((room) => `<tr class="is-clickable" data-room="${esc(room.room_id)}">
                  <td><b>${esc(room.name)}</b><div class="cell-sub">${esc(room.building || "")}</div></td>
                  <td>${traffic(room.level, `${room.score}/100`)}</td>
                  <td>${room.sample?.latency_ms ?? "—"} ms</td><td>${room.sample?.down_mbps ?? "—"} Mbit/s</td><td>${room.sample?.loss_pct ?? "—"} %</td>
                  <td class="cell-sub">${room.sample ? esc(timeAgo(room.sample.ts)) : "nie"}</td>
                  <td>${(data.tickets_by_room || []).find((t) => t.room_id === room.room_id)?.c || 0}</td></tr>`).join("")}</tbody></table></div>` : emptyState({ iconName: "wifi", title: "Keine Raumdaten", text: "Messen Sie Räume oder lassen Sie den Scheduler das Netzwerk prüfen." })}
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("alert", 17)}<h3>Handlungsbedarf</h3></div>
          <div class="card-body">
            ${(data.poor_rooms || []).length ? data.poor_rooms.map((room) => `<a class="list-item list-item--link" href="#/rooms/${esc(room.room_id)}" style="text-decoration:none">
                  <span class="traffic traffic--${room.level}"></span>
                  <div class="list-main"><div class="list-title">${esc(room.name)}</div><div class="list-sub">${esc((room.reasons || []).slice(0, 2).join(" · "))}</div></div>
                  <b class="${room.level === "crit" ? "danger-text" : "warn-text"}">${room.score}</b></a>`).join("") : `<div class="note note--ok">${icon("check", 14)}<div>Alle Räume im Zielbereich.</div></div>`}
            <div class="divider"></div>
            <div class="section-title">Letzte Messung</div>
            ${data.latest_probe ? `<div class="small">${esc(fmtDateTime(data.latest_probe.ts))}</div>
              <div class="row between mt-1"><span class="faint small">Latenz</span><b>${data.latest_probe.latency_ms ?? "—"} ms</b></div>
              <div class="row between"><span class="faint small">Herunterladen</span><b>${data.latest_probe.down_mbps ?? "—"} Mbit/s</b></div>
              <div class="row between"><span class="faint small">Verlust</span><b>${data.latest_probe.loss_pct ?? "—"} %</b></div>` : `<p class="faint small">Noch keine Messdaten.</p>`}
          </div>
        </div>

        <div class="card w-8">
          <div class="card-head">${icon("activity", 17)}<h3>Messverlauf</h3><span class="grow"></span><span class="faint tiny">Latenz & Durchsatz</span></div>
          <div class="card-body">${lineChart({
      series: [
        { values: probes.slice().reverse().map((p) => p.latency_ms || 0), color: "#7cc4ff" },
        { values: probes.slice().reverse().map((p) => p.down_mbps || 0), color: "#5be3a6" }
      ],
      labels: probes.slice().reverse().map((p) => fmtTime(p.ts)),
      height: 160
    })}</div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("alert", 17)}<h3>Ausfälle</h3></div>
          <div class="card-body card-body--flush">
            ${(data.outages || []).length ? `<div class="list">${data.outages.slice(0, 8).map((outage) => `<div class="list-item"><div class="list-main">
                  <div class="list-title">${esc(outage.room_name || outage.building || "Netzwerk")} ${outage.open ? badge("aktiv", "crit") : badge("behoben", "ok")}</div>
                  <div class="list-sub">${esc(fmtDateTime(outage.started_at))} · ${esc(OUTAGE_SEVERITY_LABELS[outage.severity] || outage.severity)}</div>
                  ${outage.cause ? `<div class="faint tiny">${esc(outage.cause)}</div>` : ""}</div></div>`).join("")}</div>` : `<div class="empty" style="padding:24px"><p class="faint">Keine Ausfälle erfasst.</p></div>`}
          </div>
        </div>
      </div>
    </div>`;
  },
  mount(root) {
    root.querySelectorAll("[data-room]").forEach((row) => row.addEventListener("click", () => location.hash = `#/rooms/${row.getAttribute("data-room")}`));
  }
});

export { loadRooms, networkPill, openRoomModal, planHtml };
