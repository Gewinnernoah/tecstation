// plugin-api.js
var hostApi = null;
function setHostApi(host) {
  hostApi = host;
}
function proxyPath(path) {
  const value = String(path || "");
  if (!/^\/api\/(events|event-templates)(?=$|\/|\?)/.test(value))
    throw new Error("Unerlaubter API-Pfad für Veranstaltungen.");
  return "/proxy" + value.slice(4);
}
var api = {
  get: (path, params, opts) => hostApi.api.get(proxyPath(path), params, opts),
  post: (path, body, opts) => hostApi.api.post(proxyPath(path), body, opts),
  patch: (path, body, opts) => hostApi.api.patch(proxyPath(path), body, opts),
  put: (path, body, opts) => hostApi.api.put(proxyPath(path), body, opts),
  del: (path, body, opts) => hostApi.api.del(proxyPath(path), body, opts),
  upload: (path, formData, opts) => hostApi.api.upload(proxyPath(path), formData, opts)
};

// event-list.js
import { badge as badge2, emptyState, esc as esc3, fmtTime as fmtTime2, icon as icon3, PRIORITY as PRIORITY3 } from "/js/ui.js";
import { pageHeader } from "/js/views/shared.js";

// event-modals.js
import { bytes, confirmDialog, esc as esc2, fmtDateTime, icon as icon2, openModal, PRIORITY as PRIORITY2, toast } from "/js/ui.js";
import { openFormModal } from "/js/form-modal.js";
import {
  APPROVAL_LABELS,
  EVENT_STATUS_LABELS as EVENT_STATUS_LABELS2,
  EVENT_TASK_STATUS_LABELS,
  EVENT_TYPE_LABELS as EVENT_TYPE_LABELS2,
  MATERIAL_AREA_LABELS,
  SCHEDULE_KIND_LABELS as SCHEDULE_KIND_LABELS2
} from "/shared/domain.js";
import { roomComboboxHtml } from "/js/views/shared.js";

// event-shared.js
import { badge, esc, fmtDate, fmtTime, icon, ITEM_STATUS, PRIORITY } from "/js/ui.js";
import { EVENT_STATUS_LABELS, EVENT_TYPE_LABELS, SCHEDULE_KIND_LABELS } from "/shared/domain.js";
function euro(cents) {
  return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((Number(cents) || 0) / 100);
}
function toInput(ts) {
  if (!ts)
    return "";
  const date = new Date(ts - new Date().getTimezoneOffset() * 60000);
  return date.toISOString().slice(0, 16);
}
function dateInput(ts) {
  return ts ? toInput(ts).slice(0, 10) : "";
}
function statusKind(status) {
  return status === "done" ? "neutral" : status === "cancelled" ? "crit" : status === "live" ? "ok" : status === "teardown" ? "info" : status === "confirmed" ? "info" : "warn";
}
function priorityKind(priority) {
  return PRIORITY[priority]?.[1] || "info";
}
function progress(tasks) {
  return tasks.length ? Math.round(tasks.filter((task) => (task.status || (task.done ? "done" : "open")) === "done").length / tasks.length * 100) : 0;
}
function taskStatus(task) {
  return task.status || (task.done ? "done" : "open");
}
function eventTypeLabel(type) {
  return EVENT_TYPE_LABELS[type] || type || "Sonstiges";
}
function eventStatusLabel(status) {
  return EVENT_STATUS_LABELS[status] || status;
}
function eventBadges(event) {
  return `${badge(eventStatusLabel(event.status), statusKind(event.status))}
    <span class="badge badge--neutral">${esc(eventTypeLabel(event.event_type))}</span>
    ${badge(PRIORITY[event.priority]?.[0] || event.priority || "Normal", priorityKind(event.priority))}`;
}
function taskCard(task, event) {
  const status = taskStatus(task);
  const overdue = task.due_at && task.due_at < Date.now() && status !== "done";
  return `<article class="event-task-card ${status === "done" ? "event-task-card--done" : ""}" draggable="true" tabindex="0" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" title="Alt+Pfeil links/rechts verschiebt den Status" data-task-id="${esc(task.id)}" data-task-open="${esc(task.id)}">
    <div class="row between" style="gap:8px"><span class="task-title">${esc(task.title)}</span>${badge(PRIORITY[task.priority]?.[0] || "Normal", priorityKind(task.priority))}</div>
    ${task.description ? `<div class="faint tiny mt-1">${esc(task.description.slice(0, 140))}</div>` : ""}
    <div class="row row--wrap mt-2" style="gap:5px">
      ${task.category ? `<span class="chip tiny">${esc(task.category)}</span>` : ""}
      ${task.assignee_name ? `<span class="chip tiny">${icon("users", 11)} ${esc(task.assignee_name)}</span>` : `<span class="chip chip--warn tiny">nicht zugewiesen</span>`}
      ${task.due_at ? `<span class="chip ${overdue ? "chip--crit" : "tiny"}">${icon("clock", 11)} ${esc(fmtDate(task.due_at))}</span>` : ""}
      ${task.comments?.length ? `<span class="chip tiny">${icon("list", 11)} ${task.comments.length}</span>` : ""}
      ${task.attachments?.length ? `<span class="chip tiny">${icon("file", 11)} ${task.attachments.length}</span>` : ""}
    </div>
    ${task.depends_on_title ? `<div class="faint tiny mt-1">${icon("layers", 10)} wartet auf: ${esc(task.depends_on_title)}</div>` : ""}
  </article>`;
}
function scheduleRows(schedule) {
  return schedule.map((entry) => `<div class="event-timeline-row">
    <div class="event-timeline-time"><b>${esc(fmtTime(entry.starts_at))}</b>${entry.ends_at ? `<span>${esc(fmtTime(entry.ends_at))}</span>` : ""}</div>
    <div class="event-timeline-dot event-timeline-dot--${esc(entry.kind)}"></div>
    <div class="grow"><div class="row between"><b class="small">${esc(entry.label)}</b><span class="chip tiny">${esc(SCHEDULE_KIND_LABELS[entry.kind] || entry.kind)}</span></div>
      ${entry.notes ? `<div class="faint tiny">${esc(entry.notes)}</div>` : ""}
      ${entry.synthetic ? `<div class="faint tiny">aus den Veranstaltungszeiten übernommen</div>` : ""}</div>
    ${!entry.synthetic ? `<button class="icon-btn" data-delete-schedule="${esc(entry.id)}" title="Programmpunkt löschen">${icon("trash", 13)}</button>` : ""}
  </div>`).join("");
}
function loanBadge(status) {
  return badge({ requested: "Angefragt", approved: "Reserviert", issued: "Ausgegeben", overdue: "Überfällig", returned: "Zurückgegeben", cancelled: "Storniert" }[status] || status, status === "issued" || status === "overdue" ? "warn" : status === "returned" ? "neutral" : "info");
}
function itemOptions(items, selected = "") {
  return `<option value="">Gerät wählen…</option>${items.map((item) => `<option value="${esc(item.id)}" ${selected === item.id ? "selected" : ""}>${esc(item.name)} · ${esc(item.inv_no)} · ${esc(ITEM_STATUS[item.status]?.[0] || item.status)}</option>`).join("")}`;
}

// event-modals.js
function eventComboHtml(id, options, config = {}) {
  const list = (Array.isArray(options) ? options : [])
    .filter((option) => option && option.id !== undefined && option.id !== null && String(option.id) !== "")
    .map((option) => ({ id: String(option.id), label: String(option.label || option.display_name || option.name || option.id), sub: String(option.sub || ""), keywords: String(option.keywords || "") }));
  const selected = list.find((option) => option.id === String(config.value || "")) || null;
  const placeholder = config.placeholder || "Name eintippen und aus Treffern wählen …";
  const hint = config.emptyHint || "Bitte Namen oder Begriff eingeben, um passende Treffer zu sehen.";
  return `<div class="combobox" data-ev-combo="${esc2(id)}" data-ev-options="${esc2(JSON.stringify(list))}" data-ev-allow-free="${config.allowFree ? "1" : "0"}" data-ev-empty-hint="${esc2(hint)}">
    <input type="hidden" id="${esc2(id)}" value="${selected ? esc2(selected.id) : ""}" />
    <input class="input combobox-input" id="${esc2(id)}-search" type="text" role="combobox" autocomplete="off" spellcheck="false" aria-autocomplete="list" aria-expanded="false" aria-controls="${esc2(id)}-list" placeholder="${esc2(placeholder)}" value="${selected ? esc2(selected.label) : ""}" />
    <div class="combobox-list" id="${esc2(id)}-list" role="listbox" hidden></div>
  </div>`;
}

function wireEventComboboxes(root) {
  if (!root?.querySelectorAll) return;
  root.querySelectorAll("[data-ev-combo]").forEach((box) => {
    if (box.dataset.evWired) return;
    box.dataset.evWired = "1";
    let options = [];
    try {
      options = JSON.parse(box.getAttribute("data-ev-options") || "[]");
    } catch {
      options = [];
    }
    const hidden = box.querySelector('input[type="hidden"]');
    const input = box.querySelector(".combobox-input");
    const list = box.querySelector(".combobox-list");
    if (!hidden || !input || !list) return;
    const allowFree = box.getAttribute("data-ev-allow-free") === "1";
    const hint = box.getAttribute("data-ev-empty-hint") || "Bitte Namen oder Begriff eingeben, um passende Treffer zu sehen.";
    let matches = [];
    let activeIndex = -1;
    const closeList = () => {
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
      activeIndex = -1;
    };
    const syncValidity = () => {
      input.setCustomValidity("");
      if (!allowFree && !hidden.value && input.value.trim()) input.setCustomValidity("Bitte einen Treffer aus der angezeigten Liste auswählen.");
    };
    const renderMatches = () => {
      const term = input.value.trim().toLowerCase();
      const current = options.find((option) => option.id === hidden.value);
      if (current && input.value === current.label) {
        closeList();
        return;
      }
      if (!term) {
        matches = [];
        activeIndex = -1;
        list.innerHTML = `<div class="combobox-hint">${esc2(hint)}</div>`;
        list.hidden = false;
        input.setAttribute("aria-expanded", "true");
        return;
      }
      matches = options.filter((option) => `${option.label} ${option.sub} ${option.keywords}`.toLowerCase().includes(term)).slice(0, 12);
      activeIndex = matches.length ? 0 : -1;
      list.innerHTML = matches.length
        ? matches.map((option, index) => `<button type="button" class="combobox-option${index === activeIndex ? " is-active" : ""}" role="option" data-ev-combo-index="${index}"><span>${esc2(option.label)}</span>${option.sub ? `<small>${esc2(option.sub)}</small>` : ""}</button>`).join("")
        : `<div class="combobox-hint">Keine Treffer für „${esc2(input.value.trim())}“.</div>`;
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
    };
    const selectOption = (option) => {
      hidden.value = option.id;
      input.value = option.label;
      input.setCustomValidity("");
      closeList();
      hidden.dispatchEvent(new Event("change", { bubbles: true }));
    };
    input.addEventListener("focus", () => renderMatches());
    input.addEventListener("input", () => {
      if (hidden.value) {
        hidden.value = "";
        hidden.dispatchEvent(new Event("change", { bubbles: true }));
      }
      syncValidity();
      renderMatches();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (list.hidden) renderMatches();
        if (!matches.length) return;
        event.preventDefault();
        activeIndex = (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
        list.querySelectorAll(".combobox-option").forEach((button, index) => button.classList.toggle("is-active", index === activeIndex));
      } else if (event.key === "Enter") {
        if (!list.hidden && matches.length && activeIndex >= 0) {
          event.preventDefault();
          selectOption(matches[activeIndex]);
        }
      } else if (event.key === "Escape") {
        closeList();
      }
    });
    input.addEventListener("blur", () => {
      setTimeout(() => {
        closeList();
        syncValidity();
      }, 140);
    });
    list.addEventListener("mousedown", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-ev-combo-index]") : null;
      if (!button) return;
      event.preventDefault();
      const option = matches[Number(button.getAttribute("data-ev-combo-index"))];
      if (option) selectOption(option);
    });
  });
}

function eventPeriodChipsHtml(targetId, mode, ctx, label = "Vorschlag Schulstunde") {
  const periods = (ctx?.refs?.schedule?.periods || []).filter((period) => period && period.start && period.end && !period.break);
  if (!periods.length) return "";
  return `<div class="tags mt-1" aria-label="${esc2(label)}">${periods.map((period) => `<button type="button" class="chip chip--button" data-period-target="${esc2(targetId)}" data-period-mode="${esc2(mode)}" data-period-start="${esc2(period.start)}" data-period-end="${esc2(period.end)}">${esc2(period.label || "Stunde")} · ${esc2(period.start)}–${esc2(period.end)}</button>`).join("")}</div>`;
}

function periodDateKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function wireEventPeriodChips(root) {
  if (!root?.querySelectorAll) return;
  root.querySelectorAll("[data-period-target]").forEach((button) => {
    if (button.dataset.periodWired) return;
    button.dataset.periodWired = "1";
    button.addEventListener("click", () => {
      const target = button.getAttribute("data-period-target") || "";
      const input = root.querySelector(`#${target}`);
      if (!input) return;
      const mode = button.getAttribute("data-period-mode") || "start";
      const time = mode === "end" ? button.getAttribute("data-period-end") : button.getAttribute("data-period-start");
      const datePart = /^\d{4}-\d{2}-\d{2}/.exec(input.value || "")?.[0] || periodDateKey();
      input.value = `${datePart}T${time}`;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });
}

function renderConflictNotice(container, conflicts) {
  if (!container)
    return;
  if (!conflicts?.length) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `<div class="note note--warn">${icon2("alert", 15)}<div><b>${conflicts.length} mögliche Terminüberschneidung${conflicts.length === 1 ? "" : "en"}:</b>
    <ul style="margin:6px 0 0 18px;padding:0">${conflicts.map((conflict) => `<li>${esc2(conflict.title)} · ${esc2(conflict.detail)} <span class="faint tiny">(${new Date(conflict.starts_at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}–${new Date(conflict.ends_at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })})</span></li>`).join("")}</ul>
    <div class="faint tiny mt-1">Sie können trotzdem speichern und die Überschneidung danach klären.</div></div></div>`;
}
function openEventModal(event, rooms, staff, templates, ctx) {
  const isNew = !event;
  let liveConflicts = [];
  let conflictTimer = null;
  const defaultStart = new Date;
  defaultStart.setDate(defaultStart.getDate() + 7);
  defaultStart.setHours(18, 0, 0, 0);
  const start = event?.starts_at || defaultStart.getTime();
  const end = event?.ends_at || start + 2 * 3600000;
  const templateOptions = templates.map((template) => `<option value="${esc2(template.id)}">${esc2(template.name)} · ${template.tasks?.length || 0} Aufgaben</option>`).join("");
  const { modal } = openFormModal({
    title: isNew ? "Veranstaltung planen" : `Bearbeiten: ${event.title}`,
    size: "wide",
    submitId: "ev-save",
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="ev-save">${icon2("check", 15)} ${isNew ? "Veranstaltung anlegen" : "Speichern"}</button>`,
    body: `<div class="form-grid" id="event-form">
      ${isNew ? `<div class="field span-2"><label>Vorlage</label><select class="select" id="ev-template"><option value="">Ohne Vorlage</option>${templateOptions}</select><div class="hint">Aufgaben, Materiallisten und der Zeitplan werden automatisch übernommen.</div></div>` : ""}
      <div class="field span-2"><label>Titel *</label><input class="input" id="ev-title" value="${esc2(event?.title || "")}" placeholder="z. B. Sommerkonzert 2027" /></div>
      <div class="field"><label>Veranstaltungsart</label><select class="select" id="ev-type">${Object.entries(EVENT_TYPE_LABELS2).map(([value, label]) => `<option value="${value}" ${(event?.event_type || "concert") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Priorität</label><select class="select" id="ev-priority">${Object.entries(PRIORITY2).map(([value, [label]]) => `<option value="${value}" ${(event?.priority || "normal") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Status</label><select class="select" id="ev-status">${Object.entries(EVENT_STATUS_LABELS2).map(([value, label]) => `<option value="${value}" ${(event?.status || "planning") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Freigabe</label><select class="select" id="ev-approval">${Object.entries(APPROVAL_LABELS).map(([value, label]) => `<option value="${value}" ${(event?.approval_status || "pending") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label for="ev-room-search">Raum / Ort</label>${roomComboboxHtml({ id: "ev-room", value: event?.room_id || "", rooms, allowEmpty: true })}</div>
      <div class="field"><label for="ev-organizer-search">Verantwortliche Person</label>${eventComboHtml("ev-organizer", staff.map((person) => ({ id: person.id, label: person.display_name, sub: [person.role, person.username ? `@${person.username}` : ""].filter(Boolean).join(" · "), keywords: `${person.username || ""} ${person.role || ""}` })), { value: event?.organizer_id || ctx.user?.id || staff[0]?.id || "", placeholder: "Name eintippen und aus Treffern wählen …", emptyHint: "Bitte Namen eingeben, um passende Personen zu sehen." })}</div>
      <div class="field"><label for="ev-start">Beginn *</label><input class="input" type="datetime-local" id="ev-start" value="${toInput(start)}" />${eventPeriodChipsHtml("ev-start", "start", ctx, "Schulstunde als Beginn vorschlagen")}</div>
      <div class="field"><label for="ev-end">Ende *</label><input class="input" type="datetime-local" id="ev-end" value="${toInput(end)}" />${eventPeriodChipsHtml("ev-end", "end", ctx, "Schulstunde als Ende vorschlagen")}</div>
      <div class="field"><label>Aufbau ab</label><input class="input" type="datetime-local" id="ev-setup" value="${toInput(event?.setup_at)}" /></div>
      <div class="field"><label>Soundcheck</label><input class="input" type="datetime-local" id="ev-soundcheck" value="${toInput(event?.soundcheck_at)}" /></div>
      <div class="field"><label>Einlass</label><input class="input" type="datetime-local" id="ev-doors" value="${toInput(event?.doors_at)}" /></div>
      <div class="field"><label>Abbau bis</label><input class="input" type="datetime-local" id="ev-teardown" value="${toInput(event?.teardown_at)}" /></div>
      <div class="field"><label>Probe</label><input class="input" type="datetime-local" id="ev-rehearsal" value="${toInput(event?.rehearsal_at)}" /></div>
      <div class="field span-all" id="ev-conflicts" aria-live="polite"></div>
      <div class="field"><label>Budget (€)</label><input class="input" type="number" min="0" step="0.01" id="ev-budget" value="${((event?.budget_cents || 0) / 100).toFixed(2)}" /></div>
      <div class="field span-2"><label>Beschreibung</label><textarea class="textarea" id="ev-description">${esc2(event?.description || "")}</textarea></div>
      <div class="field span-2"><label>Technische Anforderungen <span class="faint tiny">(Komma-getrennt)</span></label><input class="input" id="ev-tech" value="${esc2((event?.tech_requirements || []).join(", "))}" placeholder="8 Mikrofone, 2 Lautsprecher, Mischpult" /></div>
      <div class="field span-all"><label>Bühnen-/Ablaufplan</label><textarea class="textarea" id="ev-stage" placeholder="Bühnenaufbau, Kabelwege, Positionen…">${esc2(event?.stage_plan || "")}</textarea></div>
      <div class="field span-all"><label>Notizen</label><textarea class="textarea" id="ev-notes">${esc2(event?.notes || "")}</textarea></div>
      <div class="field span-all"><div class="section-title">Sicherheit & Freigabe</div></div>
      <div class="field span-2"><label>Sicherheitskonzept</label><textarea class="textarea" id="ev-safety" placeholder="Fluchtwege, Absperrungen, Aufsicht…">${esc2(event?.safety_plan || "")}</textarea></div>
      <div class="field span-2"><label>Erste Hilfe / Sanitäter</label><textarea class="textarea" id="ev-first-aid">${esc2(event?.first_aid || "")}</textarea></div>
      <div class="field"><label>Notfallkontakte</label><textarea class="textarea" id="ev-contacts">${esc2(event?.emergency_contacts || "")}</textarea></div>
      <div class="field"><label>Fluchtwege</label><textarea class="textarea" id="ev-evacuation">${esc2(event?.evacuation || "")}</textarea></div>
      <div class="field span-2"><label>Wetterrisiko / Außenveranstaltung</label><input class="input" id="ev-weather" value="${esc2(event?.weather_risk || "")}" placeholder="z. B. Regenausweichraum Aula" /></div>
    </div>`,
    validate: ({ root }) => {
      const title = root.querySelector("#ev-title").value.trim();
      const starts = root.querySelector("#ev-start").value;
      const ends = root.querySelector("#ev-end").value;
      if (title.length < 3 || !starts || !ends)
        return "Titel, Beginn und Ende sind erforderlich.";
      const roomSearch = root.querySelector("#ev-room-search");
      if (!root.querySelector("#ev-room").value && roomSearch?.value.trim())
        return "Bitte einen Raum aus der Trefferliste auswählen.";
      const organizerSearch = root.querySelector("#ev-organizer-search");
      if (!root.querySelector("#ev-organizer").value && organizerSearch?.value.trim())
        return "Bitte eine Person aus der Trefferliste auswählen.";
      return null;
    },
    onSubmit: async ({ root }) => {
      const title = root.querySelector("#ev-title").value.trim();
      const starts = root.querySelector("#ev-start").value;
      const ends = root.querySelector("#ev-end").value;
      if (liveConflicts.length) {
        const proceed = await confirmDialog({
          title: "Terminkonflikt vorhanden",
          text: `${liveConflicts.map((conflict) => `${conflict.title}: ${conflict.detail}`).join(" ")} Trotzdem speichern?`,
          confirmLabel: "Trotzdem speichern"
        });
        if (!proceed)
          return false;
      }
      const template = root.querySelector("#ev-template");
      const payload = {
        title,
        event_type: root.querySelector("#ev-type").value,
        priority: root.querySelector("#ev-priority").value,
        status: root.querySelector("#ev-status").value,
        approval_status: root.querySelector("#ev-approval").value,
        room_id: root.querySelector("#ev-room").value || null,
        organizer_id: root.querySelector("#ev-organizer").value || undefined,
        starts_at: new Date(starts).getTime(),
        ends_at: new Date(ends).getTime(),
        setup_at: root.querySelector("#ev-setup").value ? new Date(root.querySelector("#ev-setup").value).getTime() : null,
        soundcheck_at: root.querySelector("#ev-soundcheck").value ? new Date(root.querySelector("#ev-soundcheck").value).getTime() : null,
        doors_at: root.querySelector("#ev-doors").value ? new Date(root.querySelector("#ev-doors").value).getTime() : null,
        teardown_at: root.querySelector("#ev-teardown").value ? new Date(root.querySelector("#ev-teardown").value).getTime() : null,
        rehearsal_at: root.querySelector("#ev-rehearsal").value ? new Date(root.querySelector("#ev-rehearsal").value).getTime() : null,
        budget_cents: Math.round(Number(root.querySelector("#ev-budget").value || 0) * 100),
        description: root.querySelector("#ev-description").value.trim(),
        tech_requirements: root.querySelector("#ev-tech").value.split(",").map((entry) => entry.trim()).filter(Boolean),
        stage_plan: root.querySelector("#ev-stage").value.trim(),
        notes: root.querySelector("#ev-notes").value.trim(),
        safety_plan: root.querySelector("#ev-safety").value.trim(),
        first_aid: root.querySelector("#ev-first-aid").value.trim(),
        emergency_contacts: root.querySelector("#ev-contacts").value.trim(),
        evacuation: root.querySelector("#ev-evacuation").value.trim(),
        weather_risk: root.querySelector("#ev-weather").value.trim(),
        template_id: isNew ? template?.value || null : undefined,
        ...isNew ? {} : { updated_at: event.updated_at }
      };
      if (isNew)
        return api.post("/api/events", payload);
      await api.patch(`/api/events/${event.id}`, payload);
      return true;
    },
    refresh: isNew ? undefined : () => ctx.refresh(),
    onSuccess: (result) => {
      if (isNew) {
        toast("Veranstaltung angelegt");
        location.hash = `#/plugins/events/${result.id}`;
      } else {
        toast("Veranstaltung gespeichert");
      }
    },
    onMount: ({ root }) => {
      wireEventComboboxes(root);
      wireEventPeriodChips(root);

      const template = root.querySelector("#ev-template");
      template?.addEventListener("change", () => {
        const selected = templates.find((entry) => entry.id === template.value);
        if (!selected)
          return;
        root.querySelector("#ev-type").value = selected.event_type || "other";
        root.querySelector("#ev-budget").value = ((selected.budget_cents || 0) / 100).toFixed(2);
        if (!root.querySelector("#ev-description").value.trim())
          root.querySelector("#ev-description").value = selected.description || "";
      });
      const container = root.querySelector("#ev-conflicts");
      const check = async () => {
        const startValue = root.querySelector("#ev-start").value;
        const endValue = root.querySelector("#ev-end").value;
        if (!startValue || !endValue) {
          liveConflicts = [];
          renderConflictNotice(container, []);
          return;
        }
        const starts = new Date(startValue).getTime();
        const ends = new Date(endValue).getTime();
        if (!(starts > 0) || !(ends > starts))
          return;
        try {
          const result = await api.get("/api/events/conflicts", {
            starts_at: starts,
            ends_at: ends,
            room_id: root.querySelector("#ev-room").value || undefined,
            exclude_id: event?.id || undefined
          });
          liveConflicts = result.conflicts || [];
          renderConflictNotice(container, liveConflicts);
        } catch {}
      };
      const scheduleCheck = () => {
        clearTimeout(conflictTimer);
        conflictTimer = setTimeout(check, 300);
      };
      for (const id of ["#ev-start", "#ev-end", "#ev-room", "#ev-room-search"]) {
        root.querySelector(id)?.addEventListener("input", scheduleCheck);
        root.querySelector(id)?.addEventListener("change", scheduleCheck);
      }
      check();
    }
  });
  return modal;
}
function openTaskModal(event, task, staff, ctx) {
  const editing = Boolean(task);
  const status = task ? taskStatus(task) : "open";
  const dependencies = (event.tasks || []).filter((entry) => entry.id !== task?.id);
  const { modal } = openFormModal({
    title: editing ? `Aufgabe bearbeiten` : "Aufgabe hinzufügen",
    size: "wide",
    submitId: "task-save",
    footer: `${editing ? `<button class="btn btn--danger" id="task-delete">${icon2("trash", 14)} Löschen</button>` : ""}<span class="grow"></span><button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="task-save">${icon2("check", 15)} Speichern</button>`,
    body: `<div class="form-grid" id="task-form">
      <div class="field span-2"><label>Titel *</label><input class="input" id="task-title" value="${esc2(task?.title || "")}" placeholder="z. B. Mikrofone testen" /></div>
      <div class="field span-all"><label>Beschreibung</label><textarea class="textarea" id="task-description">${esc2(task?.description || "")}</textarea></div>
      <div class="field"><label for="task-assignee-search">Verantwortlich</label>${eventComboHtml("task-assignee", staff.map((person) => ({ id: person.id, label: person.display_name, sub: [person.role, person.username ? `@${person.username}` : ""].filter(Boolean).join(" · "), keywords: `${person.username || ""} ${person.role || ""}` })), { value: task?.assignee_id || "", allowFree: true, placeholder: "Name eintippen und aus Treffern wählen …", emptyHint: "Bitte Namen eingeben. Leer lassen = nicht zugewiesen." })}</div>
      <div class="field"><label>Fällig</label><input class="input" type="date" id="task-due" value="${dateInput(task?.due_at)}" /></div>
      <div class="field"><label>Priorität</label><select class="select" id="task-priority">${Object.entries(PRIORITY2).map(([value, [label]]) => `<option value="${value}" ${(task?.priority || "normal") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Status</label><select class="select" id="task-status">${Object.entries(EVENT_TASK_STATUS_LABELS).map(([value, label]) => `<option value="${value}" ${status === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Kategorie</label><input class="input" id="task-category" value="${esc2(task?.category || "")}" placeholder="Ton, Licht, Aufbau…" /></div>
      <div class="field"><label>Abhängig von</label><select class="select" id="task-depends"><option value="">Keine Abhängigkeit</option>${dependencies.map((entry) => `<option value="${esc2(entry.id)}" ${task?.depends_on_id === entry.id ? "selected" : ""}>${esc2(entry.title)}</option>`).join("")}</select></div>
      ${editing ? `<div class="field span-all"><div class="section-title">Kommentare & Anhänge</div>
        <div class="col" id="task-comments" style="gap:8px">${(task.comments || []).length ? task.comments.map((comment) => `<div class="comment"><div class="row between"><b class="small">${esc2(comment.author_name || "")}</b><span class="faint tiny">${esc2(fmtDateTime(comment.created_at))}</span></div><div class="small mt-1">${esc2(comment.body)}</div></div>`).join("") : `<span class="faint small">Noch keine Kommentare.</span>`}</div>
        <div class="row mt-2" style="gap:6px"><input class="input grow" id="task-comment-body" placeholder="Kommentar oder @username erwähnen…" /><button class="btn btn--sm btn--soft" id="task-comment-add">${icon2("send", 13)}</button></div>
        <div class="divider"></div>
        <div class="row between"><span class="faint small">Anhänge</span><label class="btn btn--sm btn--ghost">${icon2("upload", 13)} Datei<input type="file" id="task-file" hidden /></label></div>
        <div class="col mt-1" style="gap:4px">${(task.attachments || []).length ? task.attachments.map((attachment) => `<a class="attachment-file" href="/files/${esc2(attachment.file)}" target="_blank" rel="noopener">${icon2("file", 14)} ${esc2(attachment.name || "Datei")}<span class="faint tiny">${bytes(attachment.size)}</span></a>`).join("") : `<span class="faint tiny">Noch keine Dateien.</span>`}</div>
      </div>` : ""}
    </div>`,
    validate: ({ root }) => {
      if (!root.querySelector("#task-title").value.trim()) return "Bitte einen Aufgabentitel eingeben.";
      if (!root.querySelector("#task-assignee").value && root.querySelector("#task-assignee-search")?.value.trim())
        return "Bitte eine Person aus der Trefferliste auswählen oder das Feld leeren.";
      return null;
    },
    onSubmit: async ({ root }) => {
      const data = {
        title: root.querySelector("#task-title").value.trim(),
        description: root.querySelector("#task-description").value.trim(),
        assignee_id: root.querySelector("#task-assignee").value || null,
        due_at: root.querySelector("#task-due").value ? new Date(`${root.querySelector("#task-due").value}T18:00`).getTime() : null,
        priority: root.querySelector("#task-priority").value,
        status: root.querySelector("#task-status").value,
        category: root.querySelector("#task-category").value.trim(),
        depends_on_id: root.querySelector("#task-depends").value || null
      };
      if (editing)
        await api.patch(`/api/events/${event.id}/tasks/${task.id}`, data);
      else
        await api.post(`/api/events/${event.id}/tasks`, data);
      return true;
    },
    refresh: () => ctx.refresh(),
    onSuccess: () => {
      toast(editing ? "Aufgabe gespeichert" : "Aufgabe hinzugefügt");
    },
    onMount: ({ root, close }) => {
      wireEventComboboxes(root);
      root.querySelector("#task-delete")?.addEventListener("click", async () => {
        if (!await confirmDialog({ title: "Aufgabe löschen?", text: "Die Aufgabe und ihre Kommentare werden entfernt. Das lässt sich nicht rückgängig machen.", confirmLabel: "Aufgabe löschen", danger: true }))
          return;
        try {
          await api.del(`/api/events/${event.id}/tasks/${task.id}`);
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
      root.querySelector("#task-comment-add")?.addEventListener("click", async () => {
        const text = root.querySelector("#task-comment-body").value.trim();
        if (!text)
          return;
        try {
          await api.post(`/api/events/${event.id}/tasks/${task.id}/comments`, { body: text });
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
      root.querySelector("#task-file")?.addEventListener("change", async (changeEvent) => {
        const file = changeEvent.target.files?.[0];
        if (!file)
          return;
        const form = new FormData;
        form.append("file", file);
        try {
          await api.upload(`/api/events/${event.id}/tasks/${task.id}/attachments`, form);
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
  return modal;
}
function openScheduleModal(event, ctx) {
  const { modal } = openFormModal({
    title: "Programmpunkt hinzufügen",
    submitId: "schedule-save",
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="schedule-save">${icon2("plus", 14)} Hinzufügen</button>`,
    body: `<div class="form-grid" id="schedule-form">
      <div class="field span-2"><label>Bezeichnung *</label><input class="input" id="schedule-label" placeholder="z. B. Pause, Umbau, Soundcheck" /></div>
      <div class="field"><label>Art</label><select class="select" id="schedule-kind">${Object.entries(SCHEDULE_KIND_LABELS2).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></div>
      <div class="field"><label for="schedule-start">Start *</label><input class="input" type="datetime-local" id="schedule-start" value="${toInput(event.starts_at)}" />${eventPeriodChipsHtml("schedule-start", "start", ctx)}</div>
      <div class="field"><label for="schedule-end">Ende</label><input class="input" type="datetime-local" id="schedule-end" value="${toInput(event.ends_at)}" />${eventPeriodChipsHtml("schedule-end", "end", ctx)}</div>
      <div class="field span-2"><label>Notizen</label><textarea class="textarea" id="schedule-notes"></textarea></div>
    </div>`,
    validate: ({ root }) => root.querySelector("#schedule-label").value.trim() ? null : "Bitte eine Bezeichnung eingeben.",
    onSubmit: async ({ root }) => {
      const label = root.querySelector("#schedule-label").value.trim();
      await api.post(`/api/events/${event.id}/schedule`, {
        label,
        kind: root.querySelector("#schedule-kind").value,
        starts_at: new Date(root.querySelector("#schedule-start").value).getTime(),
        ends_at: root.querySelector("#schedule-end").value ? new Date(root.querySelector("#schedule-end").value).getTime() : null,
        notes: root.querySelector("#schedule-notes").value.trim()
      });
      return true;
    },
    onMount: ({ root }) => {
      wireEventPeriodChips(root);
    },
    refresh: () => ctx.refresh()
  });
  return modal;
}
function openCrewModal(event, staff, ctx) {
  let liveConflicts = [];
  let conflictTimer = null;
  const { modal } = openFormModal({
    title: "Person einplanen",
    size: "wide",
    submitId: "crew-save",
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="crew-save">${icon2("plus", 14)} Einplanen</button>`,
    body: `<div class="form-grid" id="crew-form">
      <div class="field span-2"><label for="crew-user-search">Person aus dem System <span class="faint tiny">(optional – leer für freie Eingabe)</span></label>${eventComboHtml("crew-user", staff.map((person) => ({ id: person.id, label: person.display_name, sub: [person.role, person.username ? `@${person.username}` : ""].filter(Boolean).join(" · "), keywords: `${person.username || ""} ${person.role || ""}` })), { allowFree: true, placeholder: "Name eintippen und aus Treffern wählen …", emptyHint: "Bitte Namen eingeben, um Systempersonen zu sehen. Leer = freie Eingabe." })}</div>
      <div class="field"><label>Name *</label><input class="input" id="crew-name" placeholder="Name" /></div>
      <div class="field"><label>Rolle</label><input class="input" id="crew-role" placeholder="Ton, Licht, Aufbau…" /></div>
      <div class="field"><label>Qualifikation</label><input class="input" id="crew-qualification" placeholder="z. B. Ton, Licht, Video" /></div>
      <div class="field"><label>Telefon</label><input class="input" id="crew-phone" /></div>
      <div class="field"><label>E-Mail</label><input class="input" id="crew-email" type="email" /></div>
      <div class="field"><label for="crew-start">Schicht von</label><input class="input" type="datetime-local" id="crew-start" value="${toInput(event.setup_at || event.starts_at)}" />${eventPeriodChipsHtml("crew-start", "start", ctx)}</div>
      <div class="field"><label for="crew-end">Schicht bis</label><input class="input" type="datetime-local" id="crew-end" value="${toInput(event.teardown_at || event.ends_at)}" />${eventPeriodChipsHtml("crew-end", "end", ctx)}</div>
      <div class="field span-all" id="crew-conflicts" aria-live="polite"></div>
      <div class="field span-all"><label>Notizen</label><textarea class="textarea" id="crew-notes"></textarea></div>
      <div class="field span-all"><label class="check"><input type="checkbox" id="crew-force" /><span>Doppelbelegung trotzdem speichern<small>Nur nach Rücksprache mit der Person.</small></span></label></div>
    </div>`,
    validate: ({ root }) => root.querySelector("#crew-name").value.trim() ? null : "Bitte einen Namen eingeben.",
    onSubmit: async ({ root }) => {
      const name = root.querySelector("#crew-name").value.trim();
      let force = root.querySelector("#crew-force").checked;
      if (liveConflicts.length && !force) {
        const proceed = await confirmDialog({
          title: "Person bereits eingeplant",
          text: `${liveConflicts.map((conflict) => `${conflict.title}: ${conflict.detail}`).join(" ")} Trotzdem einplanen?`,
          confirmLabel: "Trotzdem einplanen"
        });
        if (!proceed)
          return false;
        force = true;
      }
      await api.post(`/api/events/${event.id}/crew`, {
        user_id: root.querySelector("#crew-user").value || null,
        name,
        role: root.querySelector("#crew-role").value.trim(),
        qualification: root.querySelector("#crew-qualification").value.trim(),
        phone: root.querySelector("#crew-phone").value.trim(),
        email: root.querySelector("#crew-email").value.trim(),
        starts_at: new Date(root.querySelector("#crew-start").value).getTime(),
        ends_at: new Date(root.querySelector("#crew-end").value).getTime(),
        notes: root.querySelector("#crew-notes").value.trim(),
        force
      });
      return true;
    },
    refresh: () => ctx.refresh(),
    onMount: ({ root }) => {
      wireEventComboboxes(root);
      wireEventPeriodChips(root);
      const userSelect = root.querySelector("#crew-user");
      const container = root.querySelector("#crew-conflicts");
      const check = async () => {
        const userId = userSelect.value;
        const startValue = root.querySelector("#crew-start").value;
        const endValue = root.querySelector("#crew-end").value;
        if (!userId || !startValue || !endValue) {
          liveConflicts = [];
          renderConflictNotice(container, []);
          return;
        }
        try {
          const result = await api.get("/api/events/conflicts", {
            starts_at: new Date(startValue).getTime(),
            ends_at: new Date(endValue).getTime(),
            crew_user_ids: userId,
            exclude_id: event.id,
            check_loans: "0"
          });
          liveConflicts = result.conflicts || [];
          renderConflictNotice(container, liveConflicts);
        } catch {}
      };
      const scheduleCheck = () => {
        clearTimeout(conflictTimer);
        conflictTimer = setTimeout(check, 250);
      };
      userSelect.addEventListener("change", () => {
        const person = staff.find((entry) => entry.id === userSelect.value);
        if (person) {
          root.querySelector("#crew-name").value = person.display_name || "";
          root.querySelector("#crew-email").value = person.email || "";
        }
        scheduleCheck();
      });
      for (const id of ["#crew-start", "#crew-end"]) {
        root.querySelector(id)?.addEventListener("input", scheduleCheck);
        root.querySelector(id)?.addEventListener("change", scheduleCheck);
      }
    }
  });
  return modal;
}
function openMaterialModal(event, items, ctx) {
  const { modal } = openFormModal({
    title: "Material hinzufügen",
    submitId: "material-save",
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="material-save">${icon2("plus", 14)} Hinzufügen</button>`,
    body: `<div class="form-grid" id="material-form">
      <div class="field span-2"><label>Bezeichnung *</label><input class="input" id="material-name" placeholder="z. B. DMX-Controller" /></div>
      <div class="field"><label>Bereich</label><select class="select" id="material-area">${Object.entries(MATERIAL_AREA_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></div>
      <div class="field"><label>Menge</label><input class="input" type="number" min="0" step="0.5" id="material-qty" value="1" /></div>
      <div class="field"><label>Einheit</label><input class="input" id="material-unit" value="Stk." /></div>
      <div class="field"><label for="material-item-search">Inventar (optional)</label>${eventComboHtml("material-item", (items || []).map((item) => ({ id: item.id, label: item.name, sub: [item.inv_no, ITEM_STATUS[item.status]?.[0] || item.status].filter(Boolean).join(" · "), keywords: `${item.inv_no || ""} ${item.category || ""}` })), { allowFree: true, placeholder: "Gerät suchen – Name oder Inventarnr. eintippen …", emptyHint: "Bitte Gerätenamen eingeben, um passende Geräte zu sehen. Leer = kein Inventarbezug." })}</div>
      <div class="field span-2"><label>Notiz</label><input class="input" id="material-notes" /></div>
    </div>`,
    validate: ({ root }) => {
      if (!root.querySelector("#material-name").value.trim()) return "Bitte eine Bezeichnung eingeben.";
      if (!root.querySelector("#material-item").value && root.querySelector("#material-item-search")?.value.trim())
        return "Bitte ein Gerät aus der Trefferliste auswählen oder das Feld leeren.";
      return null;
    },
    onSubmit: async ({ root }) => {
      const name = root.querySelector("#material-name").value.trim();
      await api.post(`/api/events/${event.id}/materials`, {
        name,
        area: root.querySelector("#material-area").value,
        qty: Number(root.querySelector("#material-qty").value || 1),
        unit: root.querySelector("#material-unit").value.trim(),
        item_id: root.querySelector("#material-item").value || null,
        notes: root.querySelector("#material-notes").value.trim()
      });
      return true;
    },
    onMount: ({ root }) => {
      wireEventComboboxes(root);
    },
    refresh: () => ctx.refresh()
  });
  return modal;
}
function openBudgetModal(event, ctx) {
  const { modal } = openFormModal({
    title: "Budgetposten hinzufügen",
    submitId: "budget-save",
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="budget-save">${icon2("plus", 14)} Hinzufügen</button>`,
    body: `<div class="form-grid" id="budget-form">
      <div class="field span-2"><label>Bezeichnung *</label><input class="input" id="budget-label" placeholder="z. B. Mietkosten Mischpult" /></div>
      <div class="field"><label>Art</label><select class="select" id="budget-kind"><option value="expense">Ausgabe</option><option value="income">Einnahme</option></select></div>
      <div class="field"><label>Betrag (€) *</label><input class="input" type="number" min="0" step="0.01" id="budget-amount" value="0" /></div>
      <div class="field"><label>Kategorie</label><input class="input" id="budget-category" placeholder="Miete, Einkauf, Technik…" /></div>
      <div class="field"><label>Datum</label><input class="input" type="date" id="budget-date" value="${dateInput(Date.now())}" /></div>
      <div class="field span-2"><label>Notiz</label><input class="input" id="budget-notes" /></div>
    </div>`,
    validate: ({ root }) => root.querySelector("#budget-label").value.trim() ? null : "Bitte eine Bezeichnung eingeben.",
    onSubmit: async ({ root }) => {
      const label = root.querySelector("#budget-label").value.trim();
      await api.post(`/api/events/${event.id}/budget`, {
        label,
        kind: root.querySelector("#budget-kind").value,
        amount_cents: Math.round(Number(root.querySelector("#budget-amount").value || 0) * 100),
        category: root.querySelector("#budget-category").value.trim(),
        incurred_at: root.querySelector("#budget-date").value ? new Date(`${root.querySelector("#budget-date").value}T12:00`).getTime() : null,
        notes: root.querySelector("#budget-notes").value.trim()
      });
      return true;
    },
    refresh: () => ctx.refresh()
  });
  return modal;
}
function openTemplateList(templates, ctx) {
  openModal({
    title: "Veranstaltungsvorlagen",
    size: "wide",
    body: `<p class="muted small">Vorlagen legen Aufgaben, Materiallisten und den Zeitplan in einem Schritt an. Eigene Vorlagen entstehen aus einer Veranstaltung über „Als Vorlage speichern“.</p>
      <div class="col mt-2" style="gap:8px">${templates.map((template) => `<div class="row between" style="border:1px solid var(--border);border-radius:8px;padding:10px">
        <div><b>${esc2(template.name)}</b>${template.builtin ? ` <span class="badge badge--neutral">eingebaut</span>` : ""}<div class="faint tiny">${template.tasks?.length || 0} Aufgaben · ${template.materials?.length || 0} Materialien · ${template.schedule?.length || 0} Programmpunkte</div></div>
        ${template.builtin || !ctx.has("events.manage") ? "" : `<button class="btn btn--sm btn--ghost" data-delete-template="${esc2(template.id)}">${icon2("trash", 13)}</button>`}
      </div>`).join("")}</div>`,
    footer: `<a class="btn btn--primary" href="#/plugins/events" data-close>Verstanden</a>`,
    onMount: (root, close) => {
      root.querySelectorAll("[data-delete-template]").forEach((button) => button.addEventListener("click", async () => {
        if (!await confirmDialog({ title: "Vorlage löschen?", text: "Die Vorlage steht danach nicht mehr für neue Veranstaltungen zur Verfügung.", confirmLabel: "Vorlage löschen", danger: true }))
          return;
        try {
          await api.del(`/api/event-templates/${button.getAttribute("data-delete-template")}`);
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      }));
    }
  });
}

// event-list.js
import { openCalendarSubscribe } from "/js/views/calendar.js";
var eventListView = {
  permission: "events.view",
  title: "Veranstaltungen",
  refreshOn: ["events"],
  async load(ctx) {
    const past = ctx.query.get("past") === "1";
    const status = ctx.query.get("status") || "";
    const from = past ? Date.now() - 365 * 86400000 : Date.now() - 7 * 86400000;
    const to = past ? Date.now() : Date.now() + 180 * 86400000;
    const [data, templateData] = await Promise.all([
      api.get("/api/events", { from, to, status: status || undefined }),
      api.get("/api/event-templates").catch(() => ({ templates: [] }))
    ]);
    return { ...data, rooms: ctx.refs?.rooms || [], templates: templateData.templates || [], past, status };
  },
  render(data, ctx) {
    const canManage = ctx.has("events.manage");
    const events = data.events || [];
    const stats = data.stats || {};
    const statCards = [
      ["Planung", stats.planning || 0, "calendar", "warn"],
      ["Heute", stats.today || 0, "clock", "info"],
      ["Offene Aufgaben", stats.open_tasks || 0, "check", "info"],
      ["Überfällig", stats.overdue_tasks || 0, "alert", stats.overdue_tasks ? "crit" : "neutral"],
      ["Technik prüfen", stats.equipment_issues || 0, "box", stats.equipment_issues ? "warn" : "neutral"],
      ["Personaleinsatz", stats.crew_assignments || 0, "users", "neutral"]
    ];
    return `<div class="page">
      ${pageHeader({
      title: "Veranstaltungen & Technik",
      sub: "Technik, Personal, Zeitplan, Aufgaben, Budget und Sicherheit an einem Ort.",
      actions: `<button class="btn btn--soft" id="event-subscribe">${icon3("calendar", 15)} Kalender</button><a class="btn btn--soft" href="/api/calendar/export.ics" download>${icon3("download", 15)} ICS</a>
          <a class="btn ${data.past ? "" : "btn--soft"}" href="#/plugins/events${data.past ? "" : "?past=1"}">${data.past ? "Kommende" : "Vergangene"}</a>
          <button class="btn" id="event-templates">${icon3("layers", 15)} Vorlagen</button>
          ${ctx.has("export.data") ? `<a class="btn btn--soft" href="/api/events-export">${icon3("download", 15)} CSV</a>` : ""}
          ${canManage ? `<button class="btn btn--primary" id="new-event">${icon3("plus", 16)} Veranstaltung planen</button>` : ""}`
    })}
      <div class="event-stats">${statCards.map(([label, value, iconName, tone]) => `<div class="event-stat event-stat--${tone}">${icon3(iconName, 16)}<div><b>${value}</b><span>${label}</span></div></div>`).join("")}</div>
      <div class="row row--wrap mt-2" style="gap:6px">
        <a class="chip chip--button ${!data.status ? "chip--accent" : ""}" href="#/plugins/events${data.past ? "?past=1" : ""}">Alle</a>
        <a class="chip chip--button ${data.status === "planning,setup" ? "chip--accent" : ""}" href="#/plugins/events?status=planning,setup${data.past ? "&past=1" : ""}">In Planung</a>
        <a class="chip chip--button ${data.status === "live,teardown" ? "chip--accent" : ""}" href="#/plugins/events?status=live,teardown${data.past ? "&past=1" : ""}">Durchführung</a>
        <a class="chip chip--button ${data.status === "done" ? "chip--accent" : ""}" href="#/plugins/events?status=done${data.past ? "&past=1" : ""}">Abgeschlossen</a>
      </div>
      ${events.length ? `<div class="grid grid--2 mt-2">${events.map((event) => {
      const taskPercent = event.task_count ? Math.round((event.task_done || 0) / event.task_count * 100) : 0;
      return `<a class="event-card event-card--rich" href="#/plugins/events/${esc3(event.id)}">
          <div class="event-date"><b>${new Date(event.starts_at).getDate()}</b><span>${new Date(event.starts_at).toLocaleDateString("de-DE", { month: "short" })}</span></div>
          <div class="grow">
            <div class="row between" style="gap:8px"><b>${esc3(event.title)}</b>${badge2(eventStatusLabel(event.status), statusKind(event.status))}</div>
            <div class="row row--wrap mt-1" style="gap:5px">${badge2(eventTypeLabel(event.event_type), "neutral")}${badge2(PRIORITY3[event.priority]?.[0] || "Normal", priorityKind(event.priority))}</div>
            <div class="faint tiny mt-1">${icon3("clock", 11)} ${esc3(fmtTime2(event.starts_at))}–${esc3(fmtTime2(event.ends_at))} · ${esc3(event.room_name || "ohne Raum")} · ${esc3(event.organizer_name || "")}</div>
            <div class="row row--wrap mt-2" style="gap:6px">
              <span class="chip">${icon3("check", 11)} ${event.task_done || 0}/${event.task_count || 0} Aufgaben</span>
              <span class="chip">${icon3("box", 11)} ${event.equipment_count || 0} Geräte</span>
              <span class="chip">${icon3("users", 11)} ${event.crew_count || 0} Personen</span>
              ${event.equipment_issues ? `<span class="chip chip--crit">${icon3("alert", 11)} ${event.equipment_issues} Technik prüfen</span>` : ""}
              ${event.task_overdue ? `<span class="chip chip--crit">${icon3("clock", 11)} ${event.task_overdue} überfällig</span>` : ""}
            </div>
            <div class="progress progress--thin mt-2"><div class="progress-bar" style="width:${taskPercent}%"></div></div>
            <div class="row between mt-1"><span class="faint tiny">${taskPercent}% vorbereitet</span><span class="faint tiny">Budget ${euro(event.budget_cents || 0)}${event.expense_cents ? ` · ${euro(event.expense_cents)} ausgegeben` : ""}</span></div>
          </div>
        </a>`;
    }).join("")}</div>` : emptyState({ iconName: "calendar", title: "Keine Veranstaltungen geplant", text: "Planen Sie Konzerte, Theater, Schulfeste oder Vorträge mit Technik, Personal und Sicherheitscheck.", action: canManage ? `<button class="btn btn--primary btn--sm" id="new-event-empty">Erste Veranstaltung planen</button>` : "" })}
    </div>`;
  },
  mount(root, data, ctx) {
    const openNew = () => openEventModal(null, data.rooms, ctx.refs?.users || [], data.templates, ctx);
    root.querySelector("#new-event")?.addEventListener("click", openNew);
    root.querySelector("#new-event-empty")?.addEventListener("click", openNew);
    root.querySelector("#event-templates")?.addEventListener("click", () => openTemplateList(data.templates, ctx));
    root.querySelector("#event-subscribe")?.addEventListener("click", () => openCalendarSubscribe());
  }
};

// event-detail.js
import { badge as badge5, confirmDialog as confirmDialog2, esc as esc7, fmtDate as fmtDate5, fmtDateTime as fmtDateTime4, fmtTime as fmtTime5, icon as icon6, toast as toast2 } from "/js/ui.js";
import { openFormModal as openFormModal2 } from "/js/form-modal.js";
import { openReturnLoan, pageHeader as pageHeader2 } from "/js/views/shared.js";

// event-print.js
import { esc as esc4, fmtDate as fmtDate2, fmtTime as fmtTime3, ITEM_STATUS as ITEM_STATUS2, PRIORITY as PRIORITY4, printDocument } from "/js/ui.js";
import { APPROVAL_LABELS as APPROVAL_LABELS2, MATERIAL_AREA_LABELS as MATERIAL_AREA_LABELS2, SCHEDULE_KIND_LABELS as SCHEDULE_KIND_LABELS3 } from "/shared/domain.js";
function printEvent(event, school) {
  printDocument(`Veranstaltung ${event.title}`, `<h1>${esc4(event.title)}</h1>
    <div class="meta"><div><b>Art</b><span>${esc4(eventTypeLabel(event.event_type))}</span></div><div><b>Status</b><span>${esc4(eventStatusLabel(event.status))}</span></div>
    <div><b>Datum</b><span>${esc4(fmtDate2(event.starts_at))} ${esc4(fmtTime3(event.starts_at))}–${esc4(fmtTime3(event.ends_at))}</span></div>
    <div><b>Ort</b><span>${esc4(event.room_name || "—")}</span></div><div><b>Verantwortlich</b><span>${esc4(event.organizer_name || "—")}</span></div>
    <div><b>Freigabe</b><span>${esc4(APPROVAL_LABELS2[event.approval_status] || "—")}</span></div></div>
    <h2>Zeitplan</h2><table><thead><tr><th>Zeit</th><th>Programmpunkt</th><th>Art</th><th>Notiz</th></tr></thead><tbody>${(event.schedule || []).map((entry) => `<tr><td>${esc4(fmtTime3(entry.starts_at))}${entry.ends_at ? `–${esc4(fmtTime3(entry.ends_at))}` : ""}</td><td>${esc4(entry.label)}</td><td>${esc4(SCHEDULE_KIND_LABELS3[entry.kind] || entry.kind)}</td><td>${esc4(entry.notes || "")}</td></tr>`).join("")}</tbody></table>
    <h2>Aufgaben</h2><table><thead><tr><th>Erledigt</th><th>Aufgabe</th><th>Verantwortlich</th><th>Fällig</th><th>Priorität</th></tr></thead><tbody>${(event.tasks || []).map((task) => `<tr><td>${taskStatus(task) === "done" ? "✓" : ""}</td><td>${esc4(task.title)}</td><td>${esc4(task.assignee_name || "")}</td><td>${task.due_at ? esc4(fmtDate2(task.due_at)) : ""}</td><td>${esc4(PRIORITY4[task.priority]?.[0] || "")}</td></tr>`).join("")}</tbody></table>
    <h2>Technik</h2><table><thead><tr><th>Gerät</th><th>Inventarnummer</th><th>Kategorie</th><th>Status</th></tr></thead><tbody>${(event.equipment || []).map((entry) => `<tr><td>${esc4(entry.name)}</td><td>${esc4(entry.inv_no)}</td><td>${esc4(entry.category)}</td><td>${esc4(ITEM_STATUS2[entry.status]?.[0] || entry.status)}${entry.issue ? " · prüfen" : ""}</td></tr>`).join("")}</tbody></table>
    <h2>Material</h2><table><thead><tr><th>Bereich</th><th>Material</th><th>Menge</th><th>Notiz</th></tr></thead><tbody>${(event.materials || []).map((entry) => `<tr><td>${esc4(MATERIAL_AREA_LABELS2[entry.area] || entry.area)}</td><td>${esc4(entry.name)}</td><td>${entry.qty} ${esc4(entry.unit || "")}</td><td>${esc4(entry.notes || "")}</td></tr>`).join("")}</tbody></table>
    <h2>Personal</h2><table><thead><tr><th>Person</th><th>Rolle</th><th>Schicht</th><th>Kontakt</th></tr></thead><tbody>${(event.crew || []).map((entry) => `<tr><td>${esc4(entry.display_name || entry.name)}</td><td>${esc4(entry.role || "")}</td><td>${entry.starts_at ? `${esc4(fmtTime3(entry.starts_at))}–${esc4(fmtTime3(entry.ends_at))}` : ""}</td><td>${esc4(entry.phone || entry.email || "")}</td></tr>`).join("")}</tbody></table>
    <h2>Sicherheit</h2><p><b>Freigabe:</b> ${esc4(APPROVAL_LABELS2[event.approval_status] || "—")}<br><b>Notfallkontakte:</b> ${esc4(event.emergency_contacts || "—")}<br><b>Fluchtwege:</b> ${esc4(event.evacuation || "—")}<br><b>Erste Hilfe:</b> ${esc4(event.first_aid || "—")}<br><b>Wetter:</b> ${esc4(event.weather_risk || "—")}</p><p>${esc4(event.safety_plan || "")}</p>
    <div class="sig-row"><div class="sig">Technische Leitung</div><div class="sig">Veranstaltungsleitung</div></div>`, { schoolName: school?.name || "TEC Station" });
}

// event-tabs-planning.js
import { badge as badge3, esc as esc5, fmtDate as fmtDate3, fmtDateTime as fmtDateTime2, fmtTime as fmtTime4, icon as icon4, PRIORITY as PRIORITY5 } from "/js/ui.js";
import { APPROVAL_LABELS as APPROVAL_LABELS3, EVENT_TASK_STATUS_LABELS as EVENT_TASK_STATUS_LABELS2 } from "/shared/domain.js";
function renderOverview(event, data, ctx, canManage, openTasks) {
  const summary = event.summary || {};
  return `<div class="widgets mt-2">
    <div class="card w-8">
      <div class="card-head">${icon4("clock", 17)}<h3>Ablauf am Veranstaltungstag</h3><span class="grow"></span><a class="btn btn--sm btn--ghost" href="#/plugins/events/${event.id}?tab=timeline">${icon4("arrow-right", 14)} Zeitplan</a></div>
      <div class="card-body"><div class="event-timeline">${scheduleRows((event.schedule || []).slice(0, 8))}</div>${(event.schedule || []).length > 8 ? `<div class="faint tiny mt-1">Weitere Programmpunkte im Zeitplan.</div>` : ""}</div>
    </div>
    <div class="card w-4">
      <div class="card-head">${icon4("shield", 17)}<h3>Sicherheit & Freigabe</h3></div>
      <div class="card-body">
        <div class="row between"><span class="faint small">Freigabe</span>${badge3(APPROVAL_LABELS3[event.approval_status] || "offen", event.approval_status === "approved" ? "ok" : event.approval_status === "rejected" ? "crit" : "warn")}</div>
        <div class="row between mt-2"><span class="faint small">Notfallkontakte</span><span class="small right">${esc5(event.emergency_contacts || "—")}</span></div>
        <div class="row between mt-1"><span class="faint small">Fluchtwege</span><span class="small right">${esc5(event.evacuation || "—")}</span></div>
        <div class="row between mt-1"><span class="faint small">Erste Hilfe</span><span class="small right">${esc5(event.first_aid || "—")}</span></div>
        <div class="row between mt-1"><span class="faint small">Wetter</span><span class="small right">${esc5(event.weather_risk || "—")}</span></div>
        ${event.safety_plan ? `<div class="divider"></div><div class="faint tiny" style="white-space:pre-line">${esc5(event.safety_plan)}</div>` : `<div class="faint tiny mt-2">Noch kein Sicherheitskonzept hinterlegt.</div>`}
      </div>
    </div>
    <div class="card w-8">
      <div class="card-head">${icon4("check", 17)}<h3>Offene Aufgaben</h3><span class="grow"></span><span class="faint tiny">${summary.task_done || 0}/${summary.task_count || 0}</span></div>
      <div class="card-body">
        <div class="progress"><div class="progress-bar" style="width:${progress(event.tasks || [])}%"></div></div>
        ${openTasks.length ? `<div class="task-list mt-2">${openTasks.slice(0, 6).map((task) => `<div class="task"><div class="grow"><div class="task-title">${esc5(task.title)}</div><div class="faint tiny">${esc5(task.assignee_name || "nicht zugewiesen")}${task.due_at ? ` · fällig ${esc5(fmtDate3(task.due_at))}` : ""}${task.category ? ` · ${esc5(task.category)}` : ""}</div></div>${badge3(PRIORITY5[task.priority]?.[0] || "Normal", priorityKind(task.priority))}</div>`).join("")}</div>` : `<p class="faint small mt-2">Alle Aufgaben erledigt.</p>`}
        ${canManage ? `<button class="btn btn--sm btn--soft mt-2" id="add-task">${icon4("plus", 13)} Aufgabe hinzufügen</button>` : ""}
      </div>
    </div>
    <div class="card w-4">
      <div class="card-head">${icon4("chart", 17)}<h3>Team & Budget</h3></div>
      <div class="card-body">
        <div class="row between"><span class="faint small">Personal</span><b>${summary.crew_count || 0}</b></div>
        <div class="row between mt-1"><span class="faint small">Materialpositionen</span><b>${summary.material_count || 0}</b></div>
        <div class="row between mt-1"><span class="faint small">Dokumente</span><b>${summary.document_count || 0}</b></div>
        <div class="divider"></div>
        <div class="row between"><span class="faint small">Budget</span><b>${euro(event.budget_cents || 0)}</b></div>
        <div class="row between mt-1"><span class="faint small">Ausgaben</span><span>${euro(event.budget_summary?.expense_cents || 0)}</span></div>
        <div class="row between mt-1"><span class="faint small">Rest</span><b class="${event.budget_summary?.remaining_cents < 0 ? "text-danger" : ""}">${euro(event.budget_summary?.remaining_cents || 0)}</b></div>
        ${event.description ? `<div class="divider"></div><div class="faint tiny">${esc5(event.description)}</div>` : ""}
      </div>
    </div>
    <div class="card w-8">
      <div class="card-head">${icon4("list", 17)}<h3>Team-Kommunikation</h3><span class="grow"></span><span class="faint tiny">@username erwähnt Kolleginnen und Kollegen</span></div>
      <div class="card-body">
        ${(event.comments || []).length ? `<div class="col" style="gap:10px">${event.comments.slice(-8).map((comment) => `<div class="comment"><div class="row between"><b class="small">${esc5(comment.author_name || "")}</b><span class="faint tiny">${esc5(fmtDateTime2(comment.created_at))}</span></div><div class="small mt-1">${esc5(comment.body)}</div></div>`).join("")}</div>` : `<p class="faint small">Noch keine Absprachen.</p>`}
        <form id="event-comment-form" class="mt-2"><textarea class="textarea" id="event-comment-body" placeholder="Absprache, Hinweis oder @username erwähnen…" required></textarea><div class="right mt-1"><button class="btn btn--sm btn--primary" type="submit">${icon4("send", 13)} Senden</button></div></form>
      </div>
    </div>
  </div>`;
}
function renderTasks(event, data, ctx, canManage) {
  const tasks = event.tasks || [];
  const staff = data.staff || [];
  const columns = ["open", "in_progress", "done"];
  return `<div class="card mt-2"><div class="card-head">${icon4("check", 17)}<h3>Aufgabenboard</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-task">${icon4("plus", 14)} Aufgabe</button>` : ""}</div><div class="card-body">
    <div class="hint mb-2">Karten per Drag & Drop zwischen den Spalten verschieben. Abhängigkeiten verhindern das Abschließen, solange die Voraussetzung offen ist.</div>
    <div class="event-board">${columns.map((status) => `<div class="event-board-col" data-drop-status="${status}">
      <div class="event-board-head"><span>${EVENT_TASK_STATUS_LABELS2[status]}</span><b>${tasks.filter((task) => taskStatus(task) === status).length}</b></div>
      <div class="event-board-body">${tasks.filter((task) => taskStatus(task) === status).map((task) => taskCard(task, event)).join("") || `<div class="event-board-empty">Keine Aufgaben</div>`}</div>
    </div>`).join("")}</div>
  </div></div>`;
}
function renderTimeline(event, ctx, canManage) {
  return `<div class="card mt-2"><div class="card-head">${icon4("clock", 17)}<h3>Zeitplan & Timeline</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-schedule">${icon4("plus", 14)} Programmpunkt</button>` : ""}</div><div class="card-body">
    <div class="event-timeline event-timeline--full">${scheduleRows(event.schedule || [])}</div>
    ${canManage ? `<div class="hint mt-2">Aufbau, Soundcheck, Generalprobe, Einlass, Beginn, Pausen und Abbau lassen sich frei ergänzen. Die Timeline zeigt Überschneidungen direkt untereinander.</div>` : ""}
  </div></div>`;
}
function renderCrew(event, data, ctx, canManage) {
  return `<div class="card mt-2"><div class="card-head">${icon4("users", 17)}<h3>Personal & Schichten</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-crew">${icon4("plus", 14)} Person einplanen</button>` : ""}</div><div class="card-body">
    ${(event.crew || []).length ? `<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Person</th><th>Rolle / Qualifikation</th><th>Schicht</th><th>Kontakt</th><th>Notiz</th><th></th></tr></thead><tbody>${event.crew.map((person) => `<tr><td><b>${esc5(person.display_name || person.name)}</b></td><td>${esc5(person.role || "—")}${person.qualification ? `<div class="faint tiny">${esc5(person.qualification)}</div>` : ""}</td><td>${person.starts_at ? `${esc5(fmtTime4(person.starts_at))}–${esc5(fmtTime4(person.ends_at))}` : "—"}</td><td class="cell-sub">${esc5(person.phone || person.email || "—")}</td><td class="cell-sub">${esc5(person.notes || "—")}</td><td class="right">${canManage ? `<button class="btn btn--sm btn--ghost" data-delete-crew="${esc5(person.id)}">${icon4("trash", 12)}</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="faint small">Noch niemand eingeplant.</p>`}
    <div class="hint mt-2">Qualifikationen helfen bei der Einteilung: Ton, Licht, Video, Aufbau. Doppelbelegungen werden geprüft.</div>
  </div></div>`;
}

// event-tabs-resources.js
import { badge as badge4, bytes as bytes2, esc as esc6, fmtDate as fmtDate4, fmtDateTime as fmtDateTime3, icon as icon5, itemStatusBadge } from "/js/ui.js";
import { MATERIAL_AREA_LABELS as MATERIAL_AREA_LABELS3 } from "/shared/domain.js";
function renderTech(event, data, ctx, canManage) {
  const equipment = event.equipment || [];
  const canViewInventory = ctx.has("inventory.view");
  const canViewLoans = ctx.has("lending.request");
  const canReturnLoans = ctx.has("lending.return");
  const available = (data.items || []).filter((item) => !equipment.some((entry) => entry.item_id === item.id));
  return `<div class="widgets mt-2">
    <div class="card w-8"><div class="card-head">${icon5("box", 17)}<h3>Technikplan</h3><span class="grow"></span><span class="faint tiny">${equipment.length} Geräte</span></div><div class="card-body">
      ${equipment.length ? `<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Gerät</th><th>Inventar</th><th>Kategorie</th><th>Status</th><th></th></tr></thead><tbody>${equipment.map((entry) => `<tr><td>${canViewInventory ? `<a class="table-link" href="#/inventory/${esc6(entry.item_id)}">${esc6(entry.name)}</a>` : esc6(entry.name)}</td><td class="mono cell-sub">${esc6(entry.inv_no)}</td><td class="cell-sub">${esc6(entry.category)}</td><td>${entry.issue ? badge4("prüfen", "crit") : itemStatusBadge(entry.status)}</td><td class="right">${canManage ? `<button class="btn btn--sm btn--ghost" data-remove-eq="${esc6(entry.id)}">${icon5("x", 12)}</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="faint small">Noch keine Geräte im Technikplan.</p>`}
      ${canManage ? `<div class="row mt-2" style="gap:8px;align-items:flex-end"><div class="grow"><label for="eq-item-search" class="small">Gerät suchen</label>${eventComboHtml("eq-item", (available || []).map((item) => ({ id: item.id, label: item.name, sub: [item.inv_no, ITEM_STATUS[item.status]?.[0] || item.status].filter(Boolean).join(" · "), keywords: `${item.inv_no || ""} ${item.category || ""}` })), { allowFree: true, placeholder: "Gerät suchen – Name oder Inventarnr. eintippen …", emptyHint: "Bitte Gerätenamen eingeben, um passende Geräte zu sehen." })}</div><button class="btn btn--sm btn--soft" id="eq-add">${icon5("plus", 13)} Gerät hinzufügen</button></div>` : ""}
      ${equipment.some((entry) => entry.issue) ? `<div class="note note--warn mt-2">${icon5("alert", 15)}<div>Mindestens ein Gerät ist defekt, in Wartung oder im Technikzeitraum bereits reserviert. Bitte Konflikt vor der Reservierung lösen.</div></div>` : ""}
    </div></div>
    <div class="card w-4"><div class="card-head">${icon5("calendar", 17)}<h3>Reservierung</h3></div><div class="card-body">
      ${event.loan ? `<div class="row between"><b>${esc6(event.loan.code)}</b>${loanBadge(event.loan.status)}</div><div class="faint tiny mt-1">${event.loan.item_count} Geräte · ${esc6(fmtDateTime3(event.loan.starts_at))}–${esc6(fmtDateTime3(event.loan.due_at))}</div>${canViewLoans ? `<a class="btn btn--sm btn--soft mt-2" href="#/loans/${esc6(event.loan.id)}">${icon5("external", 13)} Ausleihe öffnen</a>` : ""}${canReturnLoans && ["issued", "overdue"].includes(event.loan.status) ? `<button class="btn btn--sm btn--primary mt-1" id="return-event-loan">${icon5("refresh", 13)} Rückgabe starten</button>` : ""}` : `<p class="faint small">Noch keine Technikreservierung.</p>`}
      ${!event.loan && canManage ? `<button class="btn btn--primary btn--block mt-2" id="reserve-event" ${equipment.length ? "" : "disabled"}>${icon5("calendar", 15)} Technik reservieren</button><div class="hint mt-1">Reserviert alle Geräte für Aufbau bis Abbau und prüft Konflikte automatisch.</div>` : ""}
      ${event.loan ? `<div class="hint mt-2">Die Rückgabe erfolgt über die Ausleihe. Danach kann die Veranstaltung abgeschlossen werden.</div>` : ""}
    </div></div>
  </div>`;
}
function renderMaterials(event, data, ctx, canManage) {
  const groups = Object.keys(MATERIAL_AREA_LABELS3).map((area) => [area, (event.materials || []).filter((material) => material.area === area)]).filter(([, items]) => items.length);
  return `<div class="card mt-2"><div class="card-head">${icon5("layers", 17)}<h3>Materiallisten</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-material">${icon5("plus", 14)} Material</button>` : ""}</div><div class="card-body">
    ${groups.length ? `<div class="grid grid--2">${groups.map(([area, items]) => `<div><div class="section-title">${esc6(MATERIAL_AREA_LABELS3[area])}</div><div class="col" style="gap:5px">${items.map((material) => `<div class="row between" style="border:1px solid var(--border);border-radius:7px;padding:7px 9px"><div><b class="small">${esc6(material.name)}</b><div class="faint tiny">${material.item_id ? `Inventar: ${esc6(material.inv_no || "")}` : esc6(material.notes || "")}</div></div><div class="row" style="gap:5px"><span class="chip">${material.qty} ${esc6(material.unit || "")}</span>${canManage ? `<button class="icon-btn" data-delete-material="${esc6(material.id)}">${icon5("trash", 12)}</button>` : ""}</div></div>`).join("")}</div></div>`).join("")}</div>` : `<p class="faint small">Noch keine Materialliste. Vorlagen bringen typische Positionen bereits mit.</p>`}
  </div></div>`;
}
function renderBudget(event, ctx, canManage) {
  const summary = event.budget_summary || {};
  return `<div class="widgets mt-2">
    <div class="card w-8"><div class="card-head">${icon5("chart", 17)}<h3>Budgetposten</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-budget">${icon5("plus", 14)} Posten</button>` : ""}</div><div class="card-body">
      ${(event.budget || []).length ? `<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Bezeichnung</th><th>Art</th><th>Kategorie</th><th>Datum</th><th>Betrag</th><th></th></tr></thead><tbody>${event.budget.map((line) => `<tr><td>${esc6(line.label)}</td><td>${line.kind === "income" ? badge4("Einnahme", "ok") : badge4("Ausgabe", "warn")}</td><td class="cell-sub">${esc6(line.category || "—")}</td><td>${esc6(fmtDate4(line.incurred_at))}</td><td class="right"><b>${euro(line.amount_cents)}</b></td><td>${canManage ? `<button class="btn btn--sm btn--ghost" data-delete-budget="${esc6(line.id)}">${icon5("trash", 12)}</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="faint small">Noch keine Ausgaben oder Einnahmen erfasst.</p>`}
    </div></div>
    <div class="card w-4"><div class="card-head">${icon5("info", 17)}<h3>Budgetstatus</h3></div><div class="card-body">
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
    <div class="card w-8"><div class="card-head">${icon5("file", 17)}<h3>Dokumente</h3><span class="grow"></span><span class="faint tiny">${(event.attachments || []).length}</span></div><div class="card-body">
      ${(event.attachments || []).length ? `<div class="attachment-grid">${event.attachments.map((attachment) => /^image\//.test(attachment.mime || "") ? `<a href="/files/${esc6(attachment.file)}" target="_blank" rel="noopener"><img src="/files/${esc6(attachment.file)}" alt="${esc6(attachment.name || "Anhang")}" /></a>` : `<a class="attachment-file" href="/files/${esc6(attachment.file)}" target="_blank" rel="noopener">${icon5("file", 15)} ${esc6(attachment.name || "Datei")}<span class="faint tiny">${bytes2(attachment.size)}</span></a>`).join("")}</div>` : `<p class="faint small">Noch keine Dokumente. Ablaufplan, Stageplot, Lichtplan, Kanalplan, Stromplan und Sicherheitskonzept gehören hierher.</p>`}
      ${canManage ? `<div class="divider"></div><div class="col mt-2" style="gap:4px">${(event.attachments || []).map((attachment) => `<div class="row between"><span class="small">${esc6(attachment.name || "Datei")}</span><button class="icon-btn" data-delete-doc="${esc6(attachment.id)}">${icon5("trash", 12)}</button></div>`).join("")}</div>` : ""}
    </div></div>
    ${canManage ? `<div class="card w-4"><div class="card-head">${icon5("upload", 17)}<h3>Datei anhängen</h3></div><div class="card-body"><form id="event-doc-form" class="col" style="gap:8px">
      <div class="field"><label>Art</label><select class="select" id="event-doc-kind"><option value="ablaufplan">Ablaufplan</option><option value="stageplot">Stageplot</option><option value="lichtplan">Lichtplan</option><option value="kanalplan">Kanalplan</option><option value="stromplan">Stromplan</option><option value="sicherheit">Sicherheitskonzept</option><option value="genehmigung">Genehmigung</option><option value="document">Sonstiges</option></select></div>
      <div class="field"><label>Datei</label><input class="input" type="file" id="event-doc-file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,image/*" /></div>
      <button class="btn btn--primary" type="submit">${icon5("upload", 14)} Hochladen</button>
    </form></div></div>` : ""}
  </div>`;
}
function renderProtocol(event, ctx, canManage) {
  return `<div class="widgets mt-2">
    <div class="card w-8"><div class="card-head">${icon5("list", 17)}<h3>Veranstaltungsprotokoll</h3><span class="grow"></span><span class="faint tiny">${(event.logs || []).length}</span></div><div class="card-body">
      ${(event.logs || []).length ? `<div class="col" style="gap:12px">${event.logs.map((log) => `<div class="comment"><div class="row between"><b class="small">${esc6(log.title || { problem: "Problem", change: "Ablaufänderung", photo: "Foto", retro: "Nachbereitung", note: "Notiz" }[log.kind] || "Notiz")}</b><span class="faint tiny">${esc6(fmtDateTime3(log.created_at))} · ${esc6(log.author_name || "")}</span></div><div class="small mt-1" style="white-space:pre-line">${esc6(log.body)}</div>${log.photo ? `<a href="/files/${esc6(log.photo)}" target="_blank" rel="noopener"><img src="/files/${esc6(log.photo)}" alt="Protokollfoto" style="max-width:260px;border:1px solid var(--border);border-radius:8px;margin-top:6px" /></a>` : ""}<div class="right mt-1">${canManage ? `<button class="btn btn--sm btn--ghost" data-delete-log="${esc6(log.id)}">${icon5("trash", 12)}</button>` : ""}</div></div>`).join("")}</div>` : `<p class="faint small">Noch keine Einträge. Probleme, Ablaufänderungen und Nachbereitung hier festhalten.</p>`}
    </div></div>
    ${canManage ? `<div class="card w-4"><div class="card-head">${icon5("plus", 17)}<h3>Eintrag erfassen</h3></div><div class="card-body"><form id="event-log-form" class="col" style="gap:8px">
      <div class="field"><label>Art</label><select class="select" id="event-log-kind"><option value="problem">Problem</option><option value="change">Ablaufänderung</option><option value="retro">Nachbereitung</option><option value="note">Notiz</option><option value="photo">Foto</option></select></div>
      <div class="field"><label>Titel</label><input class="input" id="event-log-title" placeholder="Kurzfassung" /></div>
      <div class="field"><label>Beschreibung *</label><textarea class="textarea" id="event-log-body" placeholder="Was ist passiert? Was wurde geändert?" required></textarea></div>
      <div class="field"><label>Foto (optional)</label><input class="input" type="file" id="event-log-photo" accept="image/*" /></div>
      <button class="btn btn--primary" type="submit">${icon5("send", 14)} Eintrag speichern</button>
    </form></div></div>` : ""}
  </div>`;
}

// event-detail.js
var TABS = [
  ["overview", "Übersicht", "grid"],
  ["tasks", "Aufgaben", "check"],
  ["tech", "Technik", "box"],
  ["timeline", "Zeitplan", "clock"],
  ["crew", "Personal", "users"],
  ["materials", "Material", "layers"],
  ["budget", "Budget", "chart"],
  ["docs", "Dokumente", "file"],
  ["protocol", "Protokoll", "list"],
  ["review", "Nachbereitung", "star"]
];
function renderReview(event, canManage) {
  const summary = event.budget_summary || {};
  const actual = event.actual_budget_cents ?? summary.expense_cents ?? 0;
  const planned = summary.base_cents || 0;
  const difference = actual - planned;
  return `<div class="widgets mt-2">
    <div class="card w-8"><div class="card-head">${icon6("star", 17)}<h3>Nachbereitung</h3><span class="grow"></span>${event.reviewed_at ? `<span class="faint tiny">Geprüft ${esc7(fmtDateTime4(event.reviewed_at))}</span>` : `<span class="chip chip--warn">noch offen</span>`}</div><div class="card-body">
      <div class="form-grid form-grid--2">
        <div class="field"><label>Tatsächliche Kosten (€)</label><input class="input" type="number" min="0" step="0.01" id="review-actual" value="${(actual / 100).toFixed(2)}" ${canManage ? "" : "disabled"} /></div>
        <div class="field"><label>Teilnehmende / Gäste</label><input class="input" type="number" min="0" id="review-attendance" value="${event.attendance ?? ""}" ${canManage ? "" : "disabled"} /></div>
        <div class="field span-2"><label>Erkenntnisse für das nächste Mal</label><textarea class="textarea" id="review-notes" rows="6" placeholder="Was lief gut? Was sollte beim nächsten Mal anders laufen?" ${canManage ? "" : "disabled"}>${esc7(event.review_notes || "")}</textarea></div>
      </div>
      ${canManage ? `<div class="right mt-1"><button class="btn btn--primary" id="review-save">${icon6("check", 14)} Nachbereitung speichern</button></div>` : ""}
    </div></div>
    <div class="card w-4"><div class="card-head">${icon6("chart", 17)}<h3>Budgetabgleich</h3></div><div class="card-body">
      <div class="row between"><span class="faint small">Geplantes Budget</span><b>${euro(planned)}</b></div>
      <div class="row between mt-1"><span class="faint small">Erfasste Ausgaben</span><span>${euro(summary.expense_cents || 0)}</span></div>
      <div class="row between mt-1"><span class="faint small">Tatsächliche Kosten</span><b>${euro(actual)}</b></div>
      <div class="divider"></div>
      <div class="row between"><span class="faint small">Abweichung</span><b class="${difference > 0 ? "danger-text" : "ok-text"}">${difference > 0 ? "+" : ""}${euro(difference)}</b></div>
      <div class="faint tiny mt-1">${difference > 0 ? "Die tatsächlichen Kosten liegen über dem geplanten Budget." : "Die Veranstaltung blieb im oder unter dem Budget."}</div>
      ${event.attendance != null ? `<div class="divider"></div><div class="row between"><span class="faint small">Teilnehmende</span><b>${event.attendance}</b></div>` : ""}
      ${event.review_notes ? `<div class="divider"></div><div class="faint tiny" style="white-space:pre-line">${esc7(event.review_notes)}</div>` : ""}
    </div></div>
  </div>`;
}
var eventDetailView = {
  permission: "events.view",
  title: "Veranstaltung",
  refreshOn: ["events"],
  async load(ctx) {
    return api.get(`/api/events/${ctx.params.id}`);
  },
  render(data, ctx) {
    const event = data.event;
    const canManage = ctx.has("events.manage");
    const tasks = event.tasks || [];
    const tab = ctx.query.get("tab") || "overview";
    const activeTab = TABS.some(([key]) => key === tab) ? tab : "overview";
    const percent = progress(tasks);
    const openTasks = tasks.filter((task) => taskStatus(task) !== "done");
    const tabHref = (key) => `#/plugins/events/${event.id}${key === "overview" ? "" : `?tab=${key}`}`;
    const tabCount = { tasks: tasks.length, tech: event.equipment?.length || 0, crew: event.crew?.length || 0, materials: event.materials?.length || 0, docs: event.attachments?.length || 0, protocol: event.logs?.length || 0 };
    const actions = `<a class="btn" href="#/plugins/events">${icon6("arrow-left", 15)} Veranstaltungen</a>
      <button class="btn btn--soft" id="print-event">${icon6("printer", 15)} Ablaufplan</button>
      ${canManage ? `<button class="btn btn--soft" id="save-template">${icon6("layers", 15)} Als Vorlage</button><button class="btn btn--soft" id="copy-event">${icon6("copy", 15)} Kopieren</button><button class="btn btn--soft" id="edit-event">${icon6("edit", 15)} Bearbeiten</button>` : ""}
      ${canManage ? `<button class="btn btn--soft" id="delete-event">${icon6("trash", 15)} Löschen</button>` : ""}`;
    return `<div class="page">
      ${pageHeader2({ title: esc7(event.title), sub: `${esc7(eventTypeLabel(event.event_type))} · ${esc7(fmtDate5(event.starts_at))} ${esc7(fmtTime5(event.starts_at))}–${esc7(fmtTime5(event.ends_at))} · ${esc7(event.room_name || "ohne Raum")} · ${esc7(event.organizer_name || "")}`, actions, back: "/plugins/events" })}
      <div class="row row--wrap" style="gap:6px">${eventBadges(event)}
        ${event.rehearsal_at ? `<span class="chip">${icon6("calendar", 12)} Probe ${esc7(fmtDateTime4(event.rehearsal_at))}</span>` : ""}
        ${event.approval_status === "approved" ? badge5("Freigegeben", "ok") : event.approval_status === "rejected" ? badge5("Abgelehnt", "crit") : badge5("Freigabe offen", "warn")}
        <span class="chip">${icon6("check", 12)} ${percent}% vorbereitet</span></div>

      ${(data.conflicts || []).length ? `<div class="note note--warn">${icon6("alert", 15)}<div><b>Raumkonflikt:</b> ${esc7(data.conflicts.map((conflict) => `${conflict.title} (${fmtTime5(conflict.starts_at)}–${fmtTime5(conflict.ends_at)})`).join(", "))}</div></div>` : ""}
      ${event.crew_conflicts?.length ? `<div class="note note--danger">${icon6("users", 15)}<div><b>Personaldoppelung:</b> ${esc7(event.crew_conflicts.map((conflict) => `${conflict.display_name} ist auch bei ${conflict.title}`).join(" · "))}</div></div>` : ""}

      <div class="event-tabs">${TABS.map(([key, label, iconName]) => `<a class="event-tab ${activeTab === key ? "active" : ""}" href="${tabHref(key)}">${icon6(iconName, 14)} ${label}${tabCount[key] ? `<span>${tabCount[key]}</span>` : ""}</a>`).join("")}</div>
      ${activeTab === "overview" ? renderOverview(event, data, ctx, canManage, openTasks) : ""}
      ${activeTab === "tasks" ? renderTasks(event, data, ctx, canManage) : ""}
      ${activeTab === "tech" ? renderTech(event, data, ctx, canManage) : ""}
      ${activeTab === "timeline" ? renderTimeline(event, ctx, canManage) : ""}
      ${activeTab === "crew" ? renderCrew(event, data, ctx, canManage) : ""}
      ${activeTab === "materials" ? renderMaterials(event, data, ctx, canManage) : ""}
      ${activeTab === "budget" ? renderBudget(event, ctx, canManage) : ""}
      ${activeTab === "docs" ? renderDocs(event, data, ctx, canManage) : ""}
      ${activeTab === "protocol" ? renderProtocol(event, ctx, canManage) : ""}
      ${activeTab === "review" ? renderReview(event, canManage) : ""}
    </div>`;
  },
  mount(root, data, ctx) {
    const event = data.event;
    const canManage = ctx.has("events.manage");
    wireEventComboboxes(root);
    root.querySelector("#edit-event")?.addEventListener("click", () => openEventModal(event, ctx.refs?.rooms || [], data.staff || [], data.templates || [], ctx));
    root.querySelector("#print-event")?.addEventListener("click", () => printEvent(event, data.school));
    root.querySelector("#save-template")?.addEventListener("click", () => {
      openFormModal2({
        title: "Als Vorlage speichern",
        size: "narrow",
        submitId: "save-template-name",
        footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="save-template-name">Vorlage speichern</button>`,
        body: `<div class="field"><label for="template-name">Name der Vorlage</label><input class="input" id="template-name" value="${esc7(`${event.title} – Vorlage`)}" maxlength="120" /></div>`,
        validate: ({ root: modalRoot }) => modalRoot.querySelector("#template-name")?.value.trim() ? null : "Bitte einen Namen eingeben.",
        onSubmit: async ({ root: modalRoot }) => {
          const name = modalRoot.querySelector("#template-name")?.value.trim();
          await api.post("/api/event-templates", { event_id: event.id, name });
          return true;
        },
        onSuccess: () => toast2("Vorlage gespeichert"),
        onMount: ({ root: modalRoot }) => modalRoot.querySelector("#template-name")?.focus()
      });
    });
    root.querySelector("#copy-event")?.addEventListener("click", async () => {
      const yes = await confirmDialog2({
        title: "Veranstaltung kopieren?",
        text: `„${event.title}“ wird mit Team, Material, Aufgaben, Zeitplan und Technik als neue Veranstaltung eine Woche später angelegt.`,
        confirmLabel: "Kopie anlegen"
      });
      if (!yes)
        return;
      try {
        const result = await api.post(`/api/events/${event.id}/copy`, {});
        toast2(result.conflicts?.length ? `Kopie angelegt – ${result.conflicts.length} Konflikt(e) prüfen` : "Veranstaltung kopiert", result.conflicts?.length ? "warn" : "ok");
        location.hash = `#/plugins/events/${result.id}`;
      } catch (err) {
        toast2(err.message, "error");
      }
    });
    root.querySelector("#review-save")?.addEventListener("click", async (buttonEvent) => {
      const button = buttonEvent.currentTarget;
      try {
        const actual = root.querySelector("#review-actual").value;
        const attendance = root.querySelector("#review-attendance").value;
        await api.patch(`/api/events/${event.id}`, {
          actual_budget_cents: actual === "" ? null : Math.round(Number(actual) * 100),
          attendance: attendance === "" ? null : Number(attendance),
          review_notes: root.querySelector("#review-notes").value.trim(),
          updated_at: event.updated_at
        });
        toast2("Nachbereitung gespeichert");
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    });
    root.querySelector("#delete-event")?.addEventListener("click", async () => {
      if (!await confirmDialog2({ title: "Veranstaltung löschen?", text: `„${event.title}“ und alle zugehörigen Aufgaben, Materialien und Protokolle werden entfernt.`, confirmLabel: "Veranstaltung löschen", danger: true }))
        return;
      try {
        await api.del(`/api/events/${event.id}`);
        location.hash = "#/plugins/events";
      } catch (err) {
        toast2(err.message, "error");
      }
    });
    root.querySelector("#event-comment-form")?.addEventListener("submit", async (submitEvent) => {
      submitEvent.preventDefault();
      const body = root.querySelector("#event-comment-body").value.trim();
      if (!body)
        return;
      try {
        await api.post(`/api/events/${event.id}/comments`, { body });
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    });
    root.querySelectorAll("[data-task-open]").forEach((card) => card.addEventListener("click", () => {
      const task = (event.tasks || []).find((entry) => entry.id === card.getAttribute("data-task-open"));
      if (task)
        openTaskModal(event, task, data.staff || [], ctx);
    }));
    root.querySelector("#add-task")?.addEventListener("click", () => openTaskModal(event, null, data.staff || [], ctx));
    root.querySelector("#add-schedule")?.addEventListener("click", () => openScheduleModal(event, ctx));
    root.querySelector("#add-crew")?.addEventListener("click", () => openCrewModal(event, data.staff || [], ctx));
    root.querySelector("#add-material")?.addEventListener("click", () => openMaterialModal(event, data.items || [], ctx));
    root.querySelector("#add-budget")?.addEventListener("click", () => openBudgetModal(event, ctx));
    const taskStatuses = ["open", "in_progress", "done"];
    root.querySelectorAll("[data-task-id]").forEach((card) => {
      card.addEventListener("dragstart", (dragEvent) => {
        dragEvent.dataTransfer.setData("text/plain", card.getAttribute("data-task-id"));
        card.classList.add("is-dragging");
      });
      card.addEventListener("dragend", () => card.classList.remove("is-dragging"));
      card.addEventListener("keydown", async (keyEvent) => {
        if (!keyEvent.altKey || !["ArrowLeft", "ArrowRight"].includes(keyEvent.key))
          return;
        keyEvent.preventDefault();
        const taskId = card.getAttribute("data-task-id");
        const task = (event.tasks || []).find((entry) => entry.id === taskId);
        if (!task)
          return;
        const current = taskStatuses.includes(taskStatus(task)) ? taskStatus(task) : "open";
        const index = taskStatuses.indexOf(current) + (keyEvent.key === "ArrowRight" ? 1 : -1);
        const next = taskStatuses[index];
        if (!next)
          return;
        try {
          await api.patch(`/api/events/${event.id}/tasks/${taskId}`, { status: next });
          toast2(`Status: ${next === "open" ? "Offen" : next === "in_progress" ? "In Arbeit" : "Erledigt"}`);
          ctx.refresh();
        } catch (err) {
          toast2(err.message, "error");
        }
      });
    });
    root.querySelectorAll("[data-drop-status]").forEach((column) => {
      column.addEventListener("dragover", (dragEvent) => {
        dragEvent.preventDefault();
        column.classList.add("is-drop-target");
      });
      column.addEventListener("dragleave", () => column.classList.remove("is-drop-target"));
      column.addEventListener("drop", async (dropEvent) => {
        dropEvent.preventDefault();
        column.classList.remove("is-drop-target");
        const taskId = dropEvent.dataTransfer.getData("text/plain");
        if (!taskId)
          return;
        try {
          await api.patch(`/api/events/${event.id}/tasks/${taskId}`, { status: column.getAttribute("data-drop-status") });
          ctx.refresh();
        } catch (err) {
          toast2(err.message, "error");
        }
      });
    });
    root.querySelectorAll("[data-remove-eq]").forEach((button) => button.addEventListener("click", async () => {
      try {
        await api.del(`/api/events/${event.id}/equipment/${button.getAttribute("data-remove-eq")}`);
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    }));
    root.querySelector("#eq-add")?.addEventListener("click", async () => {
      const itemId = root.querySelector("#eq-item").value;
      if (!itemId)
        return toast2(root.querySelector("#eq-item-search")?.value.trim() ? "Bitte ein Gerät aus der Trefferliste auswählen." : "Bitte ein Gerät wählen.", "warn");
      let force = false;
      try {
        const windowStart = event.setup_at || event.starts_at - 2 * 3600000;
        const windowEnd = event.teardown_at || event.ends_at + 3600000;
        const check = await api.get("/api/events/conflicts", {
          starts_at: windowStart,
          ends_at: windowEnd,
          item_ids: itemId,
          exclude_id: event.id
        });
        if (check.conflicts?.length) {
          const proceed = await confirmDialog2({
            title: "Gerät bereits belegt",
            text: `${check.conflicts.map((conflict) => `${conflict.title}: ${conflict.detail}`).join(" ")} Trotzdem hinzufügen?`,
            confirmLabel: "Trotzdem hinzufügen"
          });
          if (!proceed)
            return;
          force = true;
        }
        const result = await api.post(`/api/events/${event.id}/equipment`, { item_id: itemId, force });
        toast2(result.conflicts?.length ? "Gerät mit Konflikt hinzugefügt" : "Gerät zum Technikplan hinzugefügt", result.conflicts?.length ? "warn" : "ok");
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    });
    root.querySelector("#reserve-event")?.addEventListener("click", async () => {
      try {
        const result = await api.post(`/api/events/${event.id}/reserve-equipment`, {});
        toast2(`Technik reserviert: ${result.loan.code}`);
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    });
    root.querySelector("#return-event-loan")?.addEventListener("click", () => {
      if (event.loan)
        openReturnLoan(event.loan.id, ctx, () => ctx.refresh());
    });
    root.querySelectorAll("[data-delete-schedule]").forEach((button) => button.addEventListener("click", async () => {
      if (!await confirmDialog2({ title: "Programmpunkt löschen?", text: "Der Eintrag wird aus dem Zeitplan entfernt.", confirmLabel: "Löschen", danger: true }))
        return;
      try {
        await api.del(`/api/events/${event.id}/schedule/${button.getAttribute("data-delete-schedule")}`);
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-crew]").forEach((button) => button.addEventListener("click", async () => {
      if (!await confirmDialog2({ title: "Person entfernen?", text: "Die Person wird aus dem Zeitplan dieser Veranstaltung entfernt.", confirmLabel: "Entfernen", danger: true }))
        return;
      try {
        await api.del(`/api/events/${event.id}/crew/${button.getAttribute("data-delete-crew")}`);
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-material]").forEach((button) => button.addEventListener("click", async () => {
      try {
        await api.del(`/api/events/${event.id}/materials/${button.getAttribute("data-delete-material")}`);
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-budget]").forEach((button) => button.addEventListener("click", async () => {
      try {
        await api.del(`/api/events/${event.id}/budget/${button.getAttribute("data-delete-budget")}`);
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-doc]").forEach((button) => button.addEventListener("click", async () => {
      if (!await confirmDialog2({ title: "Dokument entfernen?", text: "Der Anhang wird aus der Veranstaltung entfernt.", confirmLabel: "Entfernen", danger: true }))
        return;
      try {
        await api.del(`/api/events/${event.id}/attachments/${button.getAttribute("data-delete-doc")}`);
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-log]").forEach((button) => button.addEventListener("click", async () => {
      if (!await confirmDialog2({ title: "Protokolleintrag löschen?", text: "Der Eintrag wird dauerhaft aus dem Veranstaltungsprotokoll entfernt.", confirmLabel: "Löschen", danger: true }))
        return;
      try {
        await api.del(`/api/events/${event.id}/logs/${button.getAttribute("data-delete-log")}`);
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    }));
    root.querySelector("#event-doc-form")?.addEventListener("submit", async (submitEvent) => {
      submitEvent.preventDefault();
      const input = root.querySelector("#event-doc-file");
      if (!input.files?.length)
        return toast2("Bitte eine Datei wählen.", "warn");
      const form = new FormData;
      for (const file of input.files)
        form.append("file", file);
      form.append("kind", root.querySelector("#event-doc-kind").value);
      try {
        await api.upload(`/api/events/${event.id}/attachments`, form);
        toast2("Dokument hinzugefügt");
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    });
    root.querySelector("#event-log-form")?.addEventListener("submit", async (submitEvent) => {
      submitEvent.preventDefault();
      const body = root.querySelector("#event-log-body").value.trim();
      if (!body)
        return toast2("Bitte einen Protokolltext eingeben.", "warn");
      const form = new FormData;
      form.append("kind", root.querySelector("#event-log-kind").value);
      form.append("title", root.querySelector("#event-log-title").value.trim());
      form.append("body", body);
      const file = root.querySelector("#event-log-photo").files?.[0];
      if (file)
        form.append("photo", file);
      try {
        await api.upload(`/api/events/${event.id}/logs`, form);
        toast2("Protokolleintrag gespeichert");
        ctx.refresh();
      } catch (err) {
        toast2(err.message, "error");
      }
    });
  }
};

// entry.js
function register(host) {
  setHostApi(host);
  host.registerNav({ label: "Veranstaltungen", icon: "star", path: "/plugins/events" });
  host.registerPage({ ...eventListView, path: "/plugins/events" });
  host.registerPage({ ...eventDetailView, path: "/plugins/events/:id" });
}
export {
  register as default
};
