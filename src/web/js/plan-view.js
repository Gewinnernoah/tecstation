import { api } from "./api.js";
import { confirmDialog, esc, fmtTime, timeAgo, toast } from "./ui.js";
import { planFloorKey } from "./room-plan.js";
import { roomDisplayLabel } from "../../shared/domain.js";
import { DEFAULT_METRIC_THRESHOLDS, PLAN_METRICS, formatMetric, metricLegend, metricLevel, normalizeMetric } from "./plan-metrics.js";
import { groupByFloor, inPlanBuilding, isStale, matchesByFloor, planBuilding, roomPlanLabel } from "./plan-model.js";

export const PLAN_HOURS = [1, 24, 168];
export const PLAN_ZOOMS = [1, 1.5, 2, 2.5];

function queryValue(query, key) {
  return typeof query?.get === "function" ? query.get(key) : query?.[key] ?? null;
}

export function planStateFromQuery(query) {
  const zoom = Number(queryValue(query, "zoom"));
  const hours = Number(queryValue(query, "hours"));
  return {
    metric: normalizeMetric(queryValue(query, "metric")),
    hours: PLAN_HOURS.includes(hours) ? hours : 24,
    zoom: PLAN_ZOOMS.includes(zoom) ? zoom : 1,
    labels: queryValue(query, "labels") !== "0",
    query: String(queryValue(query, "q") || "").trim()
  };
}

export function planHoursLabel(hours) {
  if (hours === 1)
    return "letzte Stunde";
  if (hours === 24)
    return "letzte 24 Stunden";
  if (hours === 168)
    return "letzte 7 Tage";
  return `letzte ${hours} Stunden`;
}

function markerValue(room, metric, cells) {
  const cell = cells.get(room.id);
  if (cell && (cell.raw || cell.level !== "unknown"))
    return cell.value;
  const sample = room.network?.sample;
  if (!sample)
    return null;
  if (metric === "score")
    return room.network.score;
  return metric === "latency" ? sample.latency_ms ?? null : metric === "down" ? sample.down_mbps ?? null : sample.loss_pct ?? null;
}

function markerLevel(room, metric, cells, thresholds) {
  if (room.network?.outage)
    return "crit";
  const cell = cells.get(room.id);
  if (metric === "score" && room.network?.level)
    return room.network.level;
  if (cell && (cell.raw || cell.level !== "unknown"))
    return cell.level;
  return metricLevel(metric, markerValue(room, metric, cells), thresholds);
}

function markerLastTs(room, cells) {
  return cells.get(room.id)?.last_ts ?? room.network?.sample?.ts ?? null;
}

function markerAria(room, metric, cells) {
  const value = markerValue(room, metric, cells);
  const stale = isStale(markerLastTs(room, cells));
  const parts = [roomDisplayLabel(room), [room.building, room.floor].filter(Boolean).join(" ")];
  parts.push(value == null ? "keine Messwerte" : `${PLAN_METRICS[metric].label} ${formatMetric(metric, value)}`);
  if (stale)
    parts.push("Messwerte veraltet");
  else if (metric !== "score" && room.network?.sample)
    parts.push(`Qualität ${room.network.score} von 100`);
  return parts.filter(Boolean).join(", ");
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function intersects(a, b, pad = 0) {
  return !(a.right + pad < b.left || a.left - pad > b.right || a.bottom + pad < b.top || a.top - pad > b.bottom);
}

export function mountPlan(root, data, ctx) {
  const card = root.querySelector("#plan-card");
  const viewport = root.querySelector("#plan-viewport");
  const canvas = root.querySelector("#plan-canvas");
  if (!card || !viewport || !canvas)
    return;
  const plans = data.plans || [];
  const active = plans.find((plan) => plan.key === (data.active_floor || "")) || plans[0] || null;
  if (!active)
    return;
  const canEditPlan = ctx.user?.role === "admin";

  const allRooms = data.rooms || [];
  const floorKey = active.key;
  const building = planBuilding(allRooms, floorKey, active.building);
  const floor = allRooms.filter((room) => planFloorKey(room.floor) === floorKey && inPlanBuilding(room, building));
  const roomById = new Map(floor.map((room) => [room.id, room]));
  const markers = [...canvas.querySelectorAll(".plan-marker")];
  const markerById = new Map(markers.map((marker) => [marker.dataset.roomId, marker]));
  const search = root.querySelector("#plan-search");
  const labels = root.querySelector("#plan-labels");
  const metricSelect = root.querySelector("#plan-metric");
  const hoursSelect = root.querySelector("#plan-hours");
  const zoomLabel = root.querySelector("#plan-zoom-label");
  const count = root.querySelector("#plan-search-count");
  const empty = root.querySelector("#plan-search-empty");
  const otherFloors = root.querySelector("#plan-other-floors");
  const legend = root.querySelector("#plan-legend");
  const freshness = root.querySelector("#plan-freshness");
  const tooltip = root.querySelector("#plan-tooltip");
  const image = canvas.querySelector("img");
  const editbar = root.querySelector("#plan-editbar");
  const unplacedEl = root.querySelector("#plan-unplaced");
  const undoButton = root.querySelector("#plan-undo");
  const editToggle = root.querySelector("#plan-edit-toggle");
  const fullscreenButton = root.querySelector("#plan-fullscreen");

  const state = {
    ...planStateFromQuery(ctx.query),
    cells: new Map(),
    thresholds: DEFAULT_METRIC_THRESHOLDS,
    edit: false,
    placing: null,
    undo: null
  };
  let heatRequest = 0;
  let pan = null;

  if (search)
    search.value = state.query;
  if (labels)
    labels.checked = state.labels;
  if (metricSelect)
    metricSelect.value = state.metric;
  if (hoursSelect)
    hoursSelect.value = String(state.hours);
  canvas.style.setProperty("--plan-zoom", String(state.zoom));
  if (zoomLabel)
    zoomLabel.textContent = `${Math.round(state.zoom * 100)} %`;
  canvas.classList.toggle("plan-canvas--labels", state.labels);

  function stateParams(floor = floorKey, room = null) {
    const params = new URLSearchParams({ tab: "plan", floor });
    if (state.query)
      params.set("q", state.query);
    if (!state.labels)
      params.set("labels", "0");
    if (state.zoom !== 1)
      params.set("zoom", String(state.zoom));
    if (state.metric !== "score")
      params.set("metric", state.metric);
    if (state.hours !== 24)
      params.set("hours", String(state.hours));
    if (room)
      params.set("room", room);
    return params;
  }

  function updateFloorLinks() {
    root.querySelectorAll(".plan-floor-tabs .tab").forEach((tab) => {
      const key = new URLSearchParams((tab.getAttribute("href") || "").split("?")[1] || "").get("floor");
      if (key)
        tab.setAttribute("href", `#/rooms?${stateParams(key).toString()}`);
    });
  }

  function syncUrl() {
    updateFloorLinks();
    try {
      history.replaceState(null, "", `#/rooms?${stateParams().toString()}`);
    } catch {
      /* keep the view usable when history is unavailable */
    }
  }

  function renderLegend() {
    if (!legend)
      return;
    const info = PLAN_METRICS[state.metric];
    legend.innerHTML = `<span class="plan-legend-title">${esc(info.label)} <span class="faint tiny">${esc(info.unit)}</span></span>
      ${metricLegend(state.metric, state.thresholds).map((item) => `<span class="plan-legend-item"><i class="traffic traffic--${item.level === "good" ? "ok" : item.level}"></i>${esc(item.text)}</span>`).join("")}
      <span class="faint tiny plan-legend-note">${esc(info.description)}</span>`;
    if (freshness)
      freshness.textContent = `Farbe: ${info.label} · Zeitraum: ${planHoursLabel(state.hours)} · aktualisiert ${fmtTime(Date.now())}`;
  }

  function applyMarkerState() {
    markers.forEach((marker) => {
      const room = roomById.get(marker.dataset.roomId);
      if (!room)
        return;
      const cell = state.cells.get(room.id);
      const hasData = Boolean(room.network?.sample || cell?.last_ts);
      const stale = isStale(markerLastTs(room, state.cells));
      const level = stale ? "unknown" : markerLevel(room, state.metric, state.cells, state.thresholds);
      marker.classList.remove("plan-marker--good", "plan-marker--warn", "plan-marker--crit", "plan-marker--unknown");
      marker.classList.add(`plan-marker--${level}`);
      marker.classList.toggle("plan-marker--compact", !hasData);
      marker.classList.toggle("plan-marker--stale", stale);
      marker.dataset.hasData = hasData ? "1" : "0";
      marker.setAttribute("aria-label", markerAria(room, state.metric, state.cells));
    });
    declutterLabels();
  }

  async function refreshHeat({ silent = false } = {}) {
    const token = ++heatRequest;
    try {
      const heat = await api.get("/api/facilities/heatmap", { metric: state.metric, hours: state.hours });
      if (token !== heatRequest)
        return;
      state.thresholds = heat.thresholds || DEFAULT_METRIC_THRESHOLDS;
      state.cells = new Map((heat.cells || []).map((cell) => [cell.room_id, cell]));
      applyMarkerState();
      renderLegend();
    } catch (err) {
      if (token === heatRequest && !silent)
        toast(err.message || "Heatmap konnte nicht geladen werden.", "error");
    }
  }

  function declutterLabels() {
    if (!labels?.checked || search?.value.trim() || canvas.classList.contains("plan-canvas--editing")) {
      markers.forEach((marker) => marker.querySelector(".plan-marker-label")?.classList.remove("plan-marker-label--hidden"));
      return;
    }
    const dotRects = markers.map((marker) => marker.querySelector(".plan-marker-dot")?.getBoundingClientRect() || null);
    const placed = [];
    const ordered = [...markers].sort((a, b) => {
      const data = Number(b.dataset.hasData || 0) - Number(a.dataset.hasData || 0);
      if (data)
        return data;
      const top = parseFloat(a.style.top) - parseFloat(b.style.top);
      return top || parseFloat(a.style.left) - parseFloat(b.style.left);
    });
    ordered.forEach((marker) => {
      const label = marker.querySelector(".plan-marker-label");
      if (!label)
        return;
      label.classList.remove("plan-marker-label--hidden");
      const rect = label.getBoundingClientRect();
      if (!rect.width)
        return;
      const ownIndex = markers.indexOf(marker);
      const hitsLabel = placed.some((other) => intersects(rect, other, 2));
      const hitsDot = dotRects.some((dot, index) => dot && index !== ownIndex && intersects(rect, dot, 1));
      if (hitsLabel || hitsDot)
        label.classList.add("plan-marker-label--hidden");
      else
        placed.push(rect);
    });
  }

  function hideTooltip() {
    if (tooltip)
      tooltip.hidden = true;
  }

  function showTooltip(marker) {
    if (!tooltip || !marker)
      return;
    const room = roomById.get(marker.dataset.roomId);
    if (!room)
      return;
    const cell = state.cells.get(room.id);
    const value = markerValue(room, state.metric, state.cells);
    const lastTs = markerLastTs(room, state.cells);
    const stale = isStale(lastTs);
    const quality = room.network?.sample ? `${room.network.score}/100` : "—";
    tooltip.innerHTML = `<div class="plan-tooltip-title">${esc(roomDisplayLabel(room))}</div>
      <div class="faint tiny">${esc([room.building, room.floor].filter(Boolean).join(" · ") || "—")}</div>
      <div class="plan-tooltip-row"><span>${esc(PLAN_METRICS[state.metric].label)}</span><b>${esc(formatMetric(state.metric, value))}</b></div>
      <div class="plan-tooltip-row"><span>Qualität</span><b>${esc(quality)}</b></div>
      <div class="plan-tooltip-row"><span>Letzte Messung</span><b>${lastTs ? esc(timeAgo(lastTs)) : "nie"}</b></div>
      ${room.network?.outage ? `<div class="plan-tooltip-warn">Aktiver Ausfall gemeldet</div>` : ""}
      ${cell?.raw?.samples ? `<div class="plan-tooltip-row"><span>Messungen</span><b>${Number(cell.raw.samples)}</b></div>` : ""}
      ${stale ? `<div class="plan-tooltip-warn">Messwerte älter als 24 Stunden</div>` : ""}`;
    tooltip.hidden = false;
    const rect = marker.getBoundingClientRect();
    const width = tooltip.offsetWidth || 220;
    const left = clamp(rect.left + rect.width / 2, width / 2 + 8, window.innerWidth - width / 2 - 8);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${rect.top}px`;
    tooltip.classList.toggle("plan-tooltip--below", rect.top < 130);
  }

  function setZoom(zoom) {
    const next = PLAN_ZOOMS.reduce((best, value) => Math.abs(value - zoom) < Math.abs(best - zoom) ? value : best, PLAN_ZOOMS[0]);
    if (next === state.zoom)
      return;
    const ratioX = (viewport.scrollLeft + viewport.clientWidth / 2) / Math.max(1, canvas.scrollWidth);
    const ratioY = (viewport.scrollTop + viewport.clientHeight / 2) / Math.max(1, canvas.scrollHeight);
    state.zoom = next;
    canvas.style.setProperty("--plan-zoom", String(next));
    if (zoomLabel)
      zoomLabel.textContent = `${Math.round(next * 100)} %`;
    hideTooltip();
    syncUrl();
    requestAnimationFrame(() => {
      viewport.scrollLeft = ratioX * canvas.scrollWidth - viewport.clientWidth / 2;
      viewport.scrollTop = ratioY * canvas.scrollHeight - viewport.clientHeight / 2;
      declutterLabels();
    });
  }

  function setLabels(on) {
    state.labels = on;
    canvas.classList.toggle("plan-canvas--labels", on);
    declutterLabels();
    syncUrl();
  }

  function applySearch({ sync = true } = {}) {
    hideTooltip();
    const query = search ? search.value.trim() : "";
    state.query = query;
    const needle = query.toLowerCase();
    let local = 0;
    canvas.classList.toggle("plan-canvas--searching", Boolean(needle));
    markers.forEach((marker) => {
      const hit = Boolean(needle) && (marker.dataset.search || "").includes(needle);
      marker.classList.toggle("plan-marker--match", hit);
      if (hit)
        local += 1;
    });
    if (count)
      count.textContent = query ? `${local} Treffer auf ${active.label}` : "";
    const planRooms = allRooms.filter((room) => inPlanBuilding(room, building));
    const matches = matchesByFloor(planRooms, query, floorKey);
    const groups = groupByFloor(matches.other, plans);
    if (otherFloors) {
      otherFloors.hidden = !groups.length;
      otherFloors.innerHTML = groups.length
        ? `<span class="faint tiny">Weitere Treffer:</span>${groups.map((group) => `<a class="chip chip--button" href="#/rooms?${stateParams(group.key, group.rooms[0].id).toString()}">${esc(group.label)} · ${group.rooms.length}</a>`).join("")}`
        : "";
    }
    if (empty) {
      empty.hidden = !query || local > 0 || groups.length > 0;
      empty.textContent = local === 0 && groups.length
        ? "Auf dieser Etage kein Treffer – die anderen Etagen sind oben verlinkt."
        : "Kein Raum in diesem Gebäude passt zur Suche.";
    }
    updateFloorLinks();
    if (!needle)
      declutterLabels();
    if (sync)
      syncUrl();
  }

  function renderUnplaced() {
    if (!unplacedEl)
      return;
    const unplaced = floor.filter((room) => room.plan_x == null || room.plan_y == null);
    unplacedEl.innerHTML = unplaced.length
      ? `<span class="faint tiny">Ohne Position (${unplaced.length}):</span><div class="tags">${unplaced.map((room) => `<button class="chip chip--button" data-place-room="${esc(room.id)}">${esc(roomDisplayLabel(room))}</button>`).join("")}</div>`
      : `<div class="note note--ok">Alle Räume dieser Etage haben eine Position.</div>`;
    unplacedEl.querySelectorAll("[data-place-room]").forEach((button) => {
      button.classList.toggle("chip--accent", button.dataset.placeRoom === state.placing);
    });
  }

  function selectPlacing(roomId) {
    if (!canEditPlan)
      return;
    state.placing = roomId;
    canvas.classList.add("plan-canvas--placing");
    renderUnplaced();
    const room = roomById.get(roomId);
    if (room)
      toast(`${roomDisplayLabel(room)}: auf die Position im Plan klicken`);
  }

  function setEdit(on) {
    if (on && !canEditPlan)
      return;
    state.edit = on;
    canvas.classList.toggle("plan-canvas--editing", on);
    if (editbar)
      editbar.hidden = !on;
    if (editToggle) {
      editToggle.textContent = on ? "Bearbeitung beenden" : "Positionen bearbeiten";
      editToggle.classList.toggle("btn--primary", on);
    }
    if (!on) {
      state.placing = null;
      canvas.classList.remove("plan-canvas--placing");
      renderUnplaced();
    } else {
      renderUnplaced();
    }
    hideTooltip();
    declutterLabels();
  }

  async function savePosition(roomId, x, y) {
    const room = roomById.get(roomId);
    if (!room)
      return false;
    if (!canEditPlan) {
      toast("Nur Administratorinnen und Administratoren dürfen Raumpositionen bearbeiten.", "error");
      return false;
    }
    try {
      await api.patch(`/api/rooms/${roomId}`, { plan_x: x, plan_y: y });
      room.plan_x = x;
      room.plan_y = y;
      return true;
    } catch (err) {
      toast(err.message, "error");
      return false;
    }
  }

  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: clamp(Math.round((event.clientX - rect.left) / Math.max(1, rect.width) * 1000) / 10, 0, 100),
      y: clamp(Math.round((event.clientY - rect.top) / Math.max(1, rect.height) * 1000) / 10, 0, 100)
    };
  }

  let declutterFrame = 0;
  let declutterTimer = 0;
  const scheduleDeclutter = () => {
    cancelAnimationFrame(declutterFrame);
    clearTimeout(declutterTimer);
    declutterFrame = requestAnimationFrame(declutterLabels);
    // Embedded browsers may throttle animation frames; the labels must still
    // settle after a resize or a late image/font load.
    declutterTimer = window.setTimeout(declutterLabels, 80);
  };

  const resizeObserver = new ResizeObserver(scheduleDeclutter);
  resizeObserver.observe(viewport);
  resizeObserver.observe(canvas);
  const showPlanSize = () => {
    const meta = root.querySelector("#plan-meta");
    if (!meta || meta.dataset.size || !image?.naturalWidth)
      return;
    meta.dataset.size = "1";
    meta.textContent += ` · ${image.naturalWidth} × ${image.naturalHeight} px`;
  };
  if (image) {
    if (image.complete)
      showPlanSize();
    else
      image.addEventListener("load", showPlanSize, { once: true });
    if (!image.complete)
      image.addEventListener("load", scheduleDeclutter, { once: true });
  }
  document.fonts?.ready.then(scheduleDeclutter).catch(() => {});

  const onFullscreen = () => {
    if (fullscreenButton)
      fullscreenButton.textContent = document.fullscreenElement === card ? "Vollbild verlassen" : "Vollbild";
    scheduleDeclutter();
  };
  const onEscape = (event) => {
    if (event.key === "Escape") {
      hideTooltip();
      if (state.placing) {
        state.placing = null;
        canvas.classList.remove("plan-canvas--placing");
        renderUnplaced();
      }
    }
  };
  document.addEventListener("fullscreenchange", onFullscreen);
  document.addEventListener("keydown", onEscape);
  window.addEventListener("resize", hideTooltip);
  window.addEventListener("resize", scheduleDeclutter);

  markers.forEach((marker) => {
    marker.addEventListener("mouseenter", () => showTooltip(marker));
    marker.addEventListener("mouseleave", hideTooltip);
    marker.addEventListener("focus", () => showTooltip(marker));
    marker.addEventListener("blur", hideTooltip);
  });

  viewport.addEventListener("scroll", hideTooltip, { passive: true });

  viewport.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.pointerType !== "mouse" || state.edit || state.placing)
      return;
    if (event.target.closest(".plan-marker, .plan-tooltip, button, input, select, a, label"))
      return;
    pan = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, id: event.pointerId };
    try {
      viewport.setPointerCapture?.(event.pointerId);
    } catch {
      /* synthetic or inactive pointers cannot be captured */
    }
  });
  viewport.addEventListener("pointermove", (event) => {
    if (!pan || event.pointerId !== pan.id)
      return;
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    if (Math.abs(dx) + Math.abs(dy) < 3)
      return;
    viewport.classList.add("plan-viewport--panning");
    viewport.scrollLeft = pan.left - dx;
    viewport.scrollTop = pan.top - dy;
    hideTooltip();
  });
  const releaseCapture = (element, pointerId) => {
    try {
      element?.releasePointerCapture?.(pointerId);
    } catch {
      /* the pointer may already be released */
    }
  };
  const endPan = (event) => {
    if (!pan || (event?.pointerId != null && event.pointerId !== pan.id))
      return;
    releaseCapture(viewport, pan.id);
    pan = null;
    viewport.classList.remove("plan-viewport--panning");
  };
  viewport.addEventListener("pointerup", endPan);
  viewport.addEventListener("pointercancel", endPan);

  canvas.addEventListener("click", (event) => {
    if (state.placing) {
      event.preventDefault();
      event.stopPropagation();
      const point = canvasPoint(event);
      const roomId = state.placing;
      const room = roomById.get(roomId);
      savePosition(roomId, point.x, point.y).then((ok) => {
        if (!ok)
          return;
        toast(`${room?.name || "Raum"} platziert`);
        state.placing = null;
        canvas.classList.remove("plan-canvas--placing");
        ctx.refresh();
      });
      return;
    }
    if (state.edit && event.target.closest(".plan-marker")) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  markers.forEach((marker) => {
    marker.addEventListener("pointerdown", (event) => {
      if (!state.edit || state.placing || event.button !== 0)
        return;
      event.preventDefault();
      const roomId = marker.dataset.roomId;
      if (!roomId)
        return;
      const start = { x: event.clientX, y: event.clientY };
      const origin = { x: parseFloat(marker.style.left) || 0, y: parseFloat(marker.style.top) || 0 };
      let moved = false;
      marker.classList.add("plan-marker--dragging");
      try {
        marker.setPointerCapture?.(event.pointerId);
      } catch {
        /* synthetic or inactive pointers cannot be captured */
      }
      hideTooltip();
      const move = (moveEvent) => {
        if (moveEvent.pointerId !== event.pointerId)
          return;
        const point = canvasPoint(moveEvent);
        if (Math.abs(moveEvent.clientX - start.x) + Math.abs(moveEvent.clientY - start.y) > 2)
          moved = true;
        marker.style.left = `${point.x}%`;
        marker.style.top = `${point.y}%`;
      };
      const finish = async (upEvent) => {
        marker.removeEventListener("pointermove", move);
        marker.removeEventListener("pointerup", finish);
        marker.removeEventListener("pointercancel", finish);
        releaseCapture(marker, event.pointerId);
        marker.classList.remove("plan-marker--dragging");
        if (upEvent.type === "pointercancel") {
          marker.style.left = `${origin.x}%`;
          marker.style.top = `${origin.y}%`;
          return;
        }
        if (!moved)
          return;
        const point = canvasPoint(upEvent);
        const ok = await savePosition(roomId, point.x, point.y);
        if (!ok) {
          marker.style.left = `${origin.x}%`;
          marker.style.top = `${origin.y}%`;
          return;
        }
        state.undo = { roomId, x: origin.x, y: origin.y };
        if (undoButton)
          undoButton.disabled = false;
        toast("Position gespeichert");
        declutterLabels();
      };
      marker.addEventListener("pointermove", move);
      marker.addEventListener("pointerup", finish);
      marker.addEventListener("pointercancel", finish);
    });
  });

  unplacedEl?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-place-room]");
    if (button)
      selectPlacing(button.getAttribute("data-place-room"));
  });

  undoButton?.addEventListener("click", async () => {
    const undo = state.undo;
    if (!undo)
      return;
    try {
      await api.patch(`/api/rooms/${undo.roomId}`, { plan_x: undo.x, plan_y: undo.y });
      state.undo = null;
      undoButton.disabled = true;
      toast("Position zurückgesetzt");
      ctx.refresh();
    } catch (err) {
      toast(err.message, "error");
    }
  });

  root.querySelectorAll("[data-plan-zoom]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.getAttribute("data-plan-zoom");
      if (action === "reset") {
        setZoom(1);
        return;
      }
      const index = PLAN_ZOOMS.indexOf(state.zoom);
      setZoom(PLAN_ZOOMS[clamp(index + (action === "in" ? 1 : -1), 0, PLAN_ZOOMS.length - 1)]);
    });
  });

  labels?.addEventListener("change", () => setLabels(labels.checked));
  search?.addEventListener("input", () => applySearch());
  search?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter")
      return;
    const first = markers.find((marker) => marker.classList.contains("plan-marker--match"));
    if (!first)
      return;
    event.preventDefault();
    first.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    first.classList.add("plan-marker--focus");
    window.setTimeout(() => first.classList.remove("plan-marker--focus"), 3200);
    first.focus({ preventScroll: true });
  });

  metricSelect?.addEventListener("change", () => {
    state.metric = normalizeMetric(metricSelect.value);
    refreshHeat();
    syncUrl();
  });
  hoursSelect?.addEventListener("change", () => {
    state.hours = PLAN_HOURS.includes(Number(hoursSelect.value)) ? Number(hoursSelect.value) : 24;
    refreshHeat();
    syncUrl();
  });

  editToggle?.addEventListener("click", () => setEdit(!state.edit));
  root.querySelector("#plan-edit-done")?.addEventListener("click", () => setEdit(false));

  fullscreenButton?.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement === card)
        await document.exitFullscreen();
      else
        await card.requestFullscreen();
    } catch {
      toast("Vollbild ist in diesem Browser nicht verfügbar.", "error");
    }
  });

  root.querySelector("#plan-print")?.addEventListener("click", () => {
    document.body.classList.add("printing-plan");
    const cleanup = () => {
      document.body.classList.remove("printing-plan");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.setTimeout(cleanup, 60000);
    window.print();
  });

  root.querySelector("#plan-reset")?.addEventListener("click", async () => {
    const confirmed = await confirmDialog({
      title: "Plan zurücksetzen?",
      text: `Der Plan für ${active.label} wird entfernt. Bei Standard-Etagen wird der mitgelieferte Plan wiederhergestellt; Raumpositionen bleiben unverändert.`,
      confirmLabel: "Zurücksetzen",
      danger: true
    });
    if (!confirmed)
      return;
    try {
      await api.del(`/api/facilities/plan?floor=${encodeURIComponent(floorKey)}`);
      toast("Plan zurückgesetzt");
      ctx.refresh();
    } catch (err) {
      toast(err.message, "error");
    }
  });

  root.querySelectorAll("#plan-upload, #plan-upload-empty").forEach((input) => {
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file)
        return;
      const confirmed = await confirmDialog({
        title: "Plan ersetzen?",
        text: `Der aktuelle Plan für ${active.label} wird durch „${file.name}“ ersetzt. Raumpositionen bleiben unverändert.`,
        confirmLabel: "Ersetzen"
      });
      if (!confirmed) {
        input.value = "";
        return;
      }
      const form = new FormData;
      form.append("plan", file);
      form.append("floor", floorKey);
      try {
        await api.upload("/api/facilities/plan", form);
        toast("Plan hochgeladen");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
        input.value = "";
      }
    });
  });

  const focusRoomId = ctx.query.get("room");
  if (focusRoomId) {
    const focusMarker = markerById.get(focusRoomId);
    if (focusMarker) {
      const focus = () => {
        focusMarker.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
        focusMarker.classList.add("plan-marker--focus");
        window.setTimeout(() => focusMarker.classList.remove("plan-marker--focus"), 3200);
      };
      if (image && !image.complete)
        image.addEventListener("load", focus, { once: true });
      else
        requestAnimationFrame(focus);
    }
  }

  applyMarkerState();
  renderLegend();
  applySearch({ sync: false });
  refreshHeat({ silent: !state.query });

  return () => {
    heatRequest += 1;
    resizeObserver.disconnect();
    cancelAnimationFrame(declutterFrame);
    clearTimeout(declutterTimer);
    document.removeEventListener("fullscreenchange", onFullscreen);
    document.removeEventListener("keydown", onEscape);
    window.removeEventListener("resize", hideTooltip);
    window.removeEventListener("resize", scheduleDeclutter);
    document.body.classList.remove("printing-plan");
  };
}
