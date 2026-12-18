import { api } from "../api.js";
import { page } from "../router.js";
import { badge, emptyState, esc, fmtDate, fmtDateTime, fmtTime, icon, itemStatusBadge, toast, withBusy } from "../ui.js";
import { pageHeader, roomOptions } from "./shared.js";

var DURATIONS = [
  [45, "Einzelstunde · 45 Min."],
  [90, "Doppelstunde · 90 Min."],
  [135, "Dreifachstunde · 135 Min."],
  [180, "Halber Tag · 3 Std."],
  [480, "Schultag · 8 Std."]
];
var selection = new Set;
function defaults() {
  const now = new Date;
  now.setMinutes(now.getMinutes() < 30 ? 30 : 60, 0, 0);
  return {
    date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
    start: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
    duration: "90"
  };
}
async function load(ctx) {
  const query = ctx.query;
  const base = defaults();
  const roomId = query.get("room_id") || "";
  const date = query.get("date") || base.date;
  const start = query.get("start") || base.start;
  const duration = Number(query.get("duration")) || 90;
  const from = new Date(`${date}T${start}`).getTime();
  const to = from + duration * 60000;
  const [data, kitData] = await Promise.all([
    api.get("/api/lending/availability", {
      from,
      to,
      room_id: roomId || undefined,
      category: query.get("category") || undefined
    }),
    api.get("/api/inventory/kits").catch(() => ({ kits: [] }))
  ]);
  const categories = [...new Set(data.items.map((entry) => entry.item.category))].sort();
  return { ...data, kits: (kitData.kits || []).filter((kit) => kit.active), roomId, date, start, duration, categories, from, to };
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
function selectionSummary(total) {
  return `<div class="reserve-bar">
    <div class="row" style="gap:10px"><span class="reserve-count" id="reserve-count">${selection.size}</span>
      <div><div style="font-weight:650">${selection.size} Gerät${selection.size === 1 ? "" : "e"} ausgewählt</div>
      <div class="faint tiny" id="reserve-names">${selection.size ? `${selection.size} ${selection.size === 1 ? "Gerät" : "Geräte"} in dieser Anfrage` : "Geräte auswählen oder eine Empfehlung nutzen"}</div></div></div>
    <div class="row" style="gap:8px">
      <input class="input" id="reserve-purpose" placeholder="Zweck (z. B. Präsentation 8b)" style="max-width:260px" />
      <button class="btn btn--primary" id="reserve-submit" ${selection.size ? "" : "disabled"}>${icon("send", 15)} Anfrage senden</button>
    </div>
  </div>`;
}
page("/reserve", {
  permissions: ["lending.request", "inventory.view"],
  title: "Gerät reservieren",
  refreshOn: ["loans", "inventory"],
  async load(ctx) {
    return load(ctx);
  },
  render(data, ctx) {
    const rooms = ctx.refs?.rooms || [];
    const rec = data.recommendations;
    const windowLabel = `${esc(fmtDate(data.from))} ${esc(fmtTime(data.from))} – ${esc(fmtTime(data.to))}`;
    const availableCount = data.items.filter((entry) => entry.available).length;
    return `<div class="page">
      ${pageHeader({
      title: "Gerät reservieren",
      sub: "Wählen Sie Raum und Zeitfenster – das System empfiehlt passende Adapter und prüft jedes Gerät auf Konflikte.",
      actions: `<a class="btn" href="#/calendar">${icon("calendar", 16)} Verfügbarkeitskalender</a><a class="btn" href="#/loans">${icon("list", 16)} Meine Ausleihen</a>`
    })}

      <div class="card">
        <div class="card-body">
          <div class="form-grid form-grid--5">
            <div class="field"><label>Raum</label><select class="select" id="res-room"><option value="">Kein Raum</option>${roomOptions(rooms, data.roomId)}</select></div>
            <div class="field"><label>Datum</label><input class="input" type="date" id="res-date" value="${esc(data.date)}" /></div>
            <div class="field"><label>Start</label><input class="input" type="time" id="res-start" value="${esc(data.start)}" /></div>
            <div class="field"><label>Dauer</label><select class="select" id="res-duration">${DURATIONS.map(([value, label]) => `<option value="${value}" ${data.duration === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
            <div class="field"><label>Kategorie</label><select class="select" id="res-category"><option value="">Alle Kategorien</option>${data.categories.map((category) => `<option value="${esc(category)}" ${ctx.query.get("category") === category ? "selected" : ""}>${esc(category)}</option>`).join("")}</select></div>
          </div>
          <div class="row between mt-1"><span class="faint tiny">Zeitraum: ${windowLabel} · ${availableCount} von ${data.items.length} Geräten frei</span>
            <span class="faint tiny">${roomLabel(rooms, data.roomId)}</span></div>
        </div>
      </div>

      <div id="reserve-conflicts"></div>

      ${rec && (rec.suggestions?.length || rec.adapter_required) ? `<div class="card card--accent"><div class="card-head">${icon("zap", 17)}<h3>Smart recommendation for ${esc(rec.room?.name || "this room")}</h3>
            <span class="grow"></span>${rec.adapter_required ? badge(`${rec.adapter_required} adapter required`, "warn") : ""}
            <button class="btn btn--sm btn--soft" id="add-suggested">Hinzufügen suggested set</button></div>
          <div class="card-body"><div class="grid grid--3">${(rec.suggestions || []).map((suggestion) => `<label class="suggestion">
                <input type="checkbox" data-suggest="${esc(suggestion.item.id)}" ${selection.has(suggestion.item.id) ? "checked" : ""} ${suggestion.item.status !== "available" ? "disabled" : ""} />
                <div class="grow"><div class="row between"><b class="small">${esc(suggestion.item.name)}</b><span class="chip">${esc(suggestion.item.category)}</span></div>
                  <div class="faint tiny">${esc(suggestion.item.storage_label || "")}</div>
                  <ul class="reason-list">${suggestion.reasons.slice(0, 3).map((reason) => `<li>${esc(reason)}</li>`).join("")}</ul>
                </div></label>`).join("")}</div>
          ${rec.adapter_required ? `<div class="hint mt-1">${esc(rec.room?.name || "Dieser Raum")} benötigt ${esc(rec.adapter_required)}. Bitte den passenden Adapter dazubuchen, damit die Präsentation sofort funktioniert.</div>` : ""}
          </div></div>` : ""}

      ${(data.kits || []).length ? `<div class="card"><div class="card-head">${icon("layers", 17)}<h3>Klassen- & Gerätesets</h3><span class="grow"></span><span class="faint tiny">Ein Klick wählt alle verfügbaren Geräte</span></div>
        <div class="card-body"><div class="grid grid--3">${data.kits.map((kit) => {
          const available = (kit.items || []).filter((entry) => data.items.some((row) => row.item.id === entry.id && row.available)).length;
          return `<button class="card card--soft card--link" data-kit-add="${esc(kit.id)}" style="text-align:left;cursor:pointer"><div class="card-body">
            <div class="row between"><b>${esc(kit.name)}</b><span class="chip">${available}/${(kit.items || []).length}</span></div>
            <div class="faint small mt-1">${esc(kit.description || kit.room_type || "")}</div>
            <div class="faint tiny mt-1">${available ? `${available} ${available === 1 ? "Gerät" : "Geräte"} in diesem Zeitfenster verfügbar` : "In diesem Zeitfenster nicht verfügbar"}</div>
          </div></button>`;
        }).join("")}</div></div></div>` : ""}

      <div class="card">
        <div class="card-head">${icon("box", 17)}<h3>Verfügbare Geräte</h3><span class="grow"></span>
          <div class="input-icon" style="max-width:280px">${icon("search", 15)}<input class="input input--sm" id="res-search" placeholder="Geräte filtern…" /></div></div>
        <div class="card-body card-body--flush">
          ${data.items.length ? `<div class="device-picker" id="device-picker">${data.items.map((entry) => `<label class="pick-row ${entry.available ? "" : "pick-row--disabled"}" data-search="${esc(`${entry.item.name} ${entry.item.category} ${entry.item.inv_no}`.toLowerCase())}">
                    <input type="checkbox" data-pick="${esc(entry.item.id)}" ${selection.has(entry.item.id) ? "checked" : ""} ${entry.available ? "" : "disabled"} />
                    <div class="grow"><div class="cell-main">${esc(entry.item.name)}</div>
                      <div class="cell-sub mono">${esc(entry.item.inv_no)} · ${esc(entry.item.storage_label || "Nicht zugewiesen")}</div>
                      ${entry.conflicts?.length ? `<div class="faint tiny warn-text">Gebucht ${esc(entry.conflicts.map((c) => `${c.code} bis ${fmtTime(c.due_at)}`).join(", "))}</div>` : ""}</div>
                    <span class="chip">${esc(entry.item.category)}</span>
                    ${entry.available ? badge("Verfügbar", "ok") : itemStatusBadge(entry.status)}
                  </label>`).join("")}</div>` : emptyState({ iconName: "box", title: "Keine passenden Geräte", text: "Versuchen Sie eine andere Kategorie oder ein anderes Zeitfenster." })}
        </div>
      </div>

      ${selectionSummary()}
    </div>`;
  },
  mount(root, data, ctx) {
    const panel = root.querySelector("#reserve-conflicts");
    let conflictTimer = null;
    let lastConflicts = [];
    const conflictKindLabel = { room: "Raum", equipment: "Geräte", crew: "Personen", event: "Veranstaltung", loan: "Ausleihe" };
    const renderConflicts = (result) => {
      if (!panel) return;
      lastConflicts = result?.conflicts || [];
      const conflicts = lastConflicts;
      const alternatives = result?.alternative_items || [];
      const windows = result?.alternative_windows || [];
      const rooms = result?.alternative_rooms || [];
      if (!conflicts.length) {
        panel.innerHTML = selection.size || data.roomId
          ? `<div class="note note--ok">${icon("check", 15)}<div>Keine Überschneidung im gewählten Zeitfenster${data.roomId ? " für Raum und " : " für "}die ausgewählten Geräte.</div></div>`
          : "";
        return;
      }
      panel.innerHTML = `<div class="note note--warn"><div class="grow"><b>${conflicts.length} Konflikt${conflicts.length === 1 ? "" : "e"} im Zeitfenster</b>
        <div class="col mt-1" style="gap:5px">${conflicts.map((conflict) => `<div class="small"><span class="chip chip--warn">${esc(conflictKindLabel[conflict.kind] || conflict.kind)}</span> <b>${esc(conflict.title)}</b> · ${esc(conflict.detail)} ${conflict.link ? `<a href="#${esc(conflict.link)}">Öffnen</a>` : ""}</div>`).join("")}</div>
        ${alternatives.length ? `<div class="section-title mt-2">Freie Alternative${alternatives.length === 1 ? "" : "n"} im gleichen Zeitfenster</div><div class="tags">${alternatives.map((item) => `<button type="button" class="chip chip--button" data-alt-item="${esc(item.id)}">${icon("plus", 11)} ${esc(item.name)} · ${esc(item.inv_no)}</button>`).join("")}</div>` : ""}
        ${windows.length ? `<div class="section-title mt-2">Nächste freie Zeitfenster</div><div class="tags">${windows.map((window, index) => `<button type="button" class="chip chip--button" data-alt-window="${index}">${esc(fmtDateTime(window.starts_at))} – ${esc(fmtTime(window.due_at))}</button>`).join("")}</div>` : ""}
        ${rooms.length && data.roomId ? `<div class="section-title mt-2">Freie Räume</div><div class="tags">${rooms.map((room) => `<button type="button" class="chip chip--button" data-alt-room="${esc(room.id)}">${esc(room.name)}${room.building ? ` · ${esc(room.building)}` : ""}</button>`).join("")}</div>` : ""}
      </div></div>`;
      panel.querySelectorAll("[data-alt-item]").forEach((button) => button.addEventListener("click", () => {
        const id = button.getAttribute("data-alt-item");
        const pick = root.querySelector(`[data-pick="${CSS.escape(id)}"]`);
        if (!pick || pick.disabled) {
          toast("Dieses Gerät ist im aktuellen Filter nicht sichtbar. Bitte Filter anpassen oder Zeitfenster wechseln.", "warn");
          return;
        }
        pick.checked = true;
        selection.add(id);
        refreshSelection();
        toast("Alternative hinzugefügt");
      }));
      panel.querySelectorAll("[data-alt-room]").forEach((button) => button.addEventListener("click", () => {
        root.querySelector("#res-room").value = button.getAttribute("data-alt-room");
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
          duration: root.querySelector("#res-duration").value,
          category: root.querySelector("#res-category").value
        });
      }));
    };
    const checkConflicts = async () => {
      if (!panel) return;
      if (!selection.size && !data.roomId) {
        panel.innerHTML = "";
        lastConflicts = [];
        return;
      }
      try {
        const result = await api.get("/api/lending/conflict-check", {
          item_ids: [...selection].join(",") || undefined,
          room_id: data.roomId || undefined,
          starts_at: data.from,
          due_at: data.to
        });
        renderConflicts(result);
      } catch {
        panel.innerHTML = "";
      }
    };
    const scheduleCheck = () => {
      clearTimeout(conflictTimer);
      conflictTimer = setTimeout(() => void checkConflicts(), 200);
    };
    const refreshSelection = () => {
      const count = root.querySelector("#reserve-count");
      const names = root.querySelector("#reserve-names");
      const submit = root.querySelector("#reserve-submit");
      if (count)
        count.textContent = selection.size;
      if (names)
        names.textContent = selection.size
          ? `${selection.size} ${selection.size === 1 ? "Gerät wird" : "Geräte werden"} angefragt${lastConflicts.length ? ` · ${lastConflicts.length} Konflikt${lastConflicts.length === 1 ? "" : "e"}` : ""}`
          : "Geräte auswählen oder eine Empfehlung nutzen";
      if (submit)
        submit.disabled = !selection.size;
      scheduleCheck();
    };
    root.querySelectorAll("[data-pick]").forEach((box) => {
      box.addEventListener("change", () => {
        const id = box.getAttribute("data-pick");
        if (box.checked)
          selection.add(id);
        else
          selection.delete(id);
        refreshSelection();
      });
    });
    root.querySelectorAll("[data-suggest]").forEach((box) => box.addEventListener("change", () => {
      const id = box.getAttribute("data-suggest");
      if (box.checked)
        selection.add(id);
      else
        selection.delete(id);
      const pick = root.querySelector(`[data-pick="${id}"]`);
      if (pick)
        pick.checked = box.checked;
      refreshSelection();
    }));
    root.querySelectorAll("[data-kit-add]").forEach((button) => button.addEventListener("click", () => {
      const kit = (data.kits || []).find((entry) => entry.id === button.getAttribute("data-kit-add"));
      if (!kit)
        return;
      let added = 0;
      for (const kitItem of kit.items || []) {
        const entry = data.items.find((row) => row.item.id === kitItem.id);
        if (!entry?.available)
          continue;
        selection.add(entry.item.id);
        const pick = root.querySelector(`[data-pick="${entry.item.id}"]`);
        if (pick)
          pick.checked = true;
        added += 1;
      }
      refreshSelection();
      toast(added ? `${added} ${added === 1 ? "Gerät" : "Geräte"} aus „${kit.name}“ ausgewählt` : `Keine Geräte aus „${kit.name}“ sind in diesem Zeitfenster verfügbar.`, added ? "success" : "warn");
    }));
    root.querySelector("#add-suggested")?.addEventListener("click", () => {
      root.querySelectorAll("[data-suggest]").forEach((box) => {
        if (box.disabled)
          return;
        box.checked = true;
        selection.add(box.getAttribute("data-suggest"));
        const pick = root.querySelector(`[data-pick="${box.getAttribute("data-suggest")}"]`);
        if (pick)
          pick.checked = true;
      });
      refreshSelection();
    });
    root.querySelector("#res-search")?.addEventListener("input", (event) => {
      const term = event.target.value.trim().toLowerCase();
      root.querySelectorAll("[data-search]").forEach((row) => {
        row.hidden = term && !row.getAttribute("data-search").includes(term);
      });
    });
    const apply = () => {
      updateQuery({
        room_id: root.querySelector("#res-room").value,
        date: root.querySelector("#res-date").value,
        start: root.querySelector("#res-start").value,
        duration: root.querySelector("#res-duration").value,
        category: root.querySelector("#res-category").value
      });
    };
    ["#res-room", "#res-date", "#res-start", "#res-duration", "#res-category"].forEach((selector) => root.querySelector(selector)?.addEventListener("change", apply));
    root.querySelector("#reserve-submit")?.addEventListener("click", async (event) => {
      if (!selection.size)
        return;
      if (lastConflicts.some((conflict) => ["loan", "equipment"].includes(conflict.kind))) {
        toast("Bitte zuerst die Geräte-Konflikte auflösen oder eine Alternative wählen.", "warn");
        return;
      }
      await withBusy(event.currentTarget, async () => {
        try {
          const result = await api.post("/api/lending/loans", {
            items: [...selection],
            room_id: data.roomId || null,
            starts_at: data.from,
            duration_minutes: data.duration,
            purpose: root.querySelector("#reserve-purpose")?.value.trim() || undefined,
            auto_approve: false
          });
          selection = new Set;
          toast(`Anfrage ${result.loan.code} zur Freigabe eingereicht`);
          location.hash = `#/loans/${result.loan.id}`;
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    refreshSelection();
    void checkConflicts();
  }
});
function roomLabel(rooms, roomId) {
  const room = rooms.find((r) => r.id === roomId);
  return room ? `${room.name}${room.requires_adapter ? ` · ${room.requires_adapter}` : ""}` : "Kein Raum ausgewählt";
}

export { DURATIONS, defaults, load, roomLabel, selection, selectionSummary, updateQuery };
