import { badge, esc, fmtDate, fmtTime, icon, ITEM_STATUS, PRIORITY } from "../ui.js";
import { EVENT_STATUS_LABELS, EVENT_TYPE_LABELS, SCHEDULE_KIND_LABELS } from "../../../shared/domain.js";

function euro(cents) {
  return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((Number(cents) || 0) / 100);
}

function toInput(ts) {
  if (!ts) return "";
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
function eventIcon(type) {
  return type === "concert" || type === "theater" || type === "graduation" ? "star" : type === "talk" ? "mic" : type === "sports" ? "activity" : "calendar";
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

export {
  dateInput,
  euro,
  eventBadges,
  eventIcon,
  eventStatusLabel,
  eventTypeLabel,
  itemOptions,
  loanBadge,
  priorityKind,
  progress,
  scheduleRows,
  statusKind,
  taskCard,
  taskStatus,
  toInput,
};
