import { badge, esc, fmtDate, fmtDateTime, fmtTime, icon, PRIORITY } from "/js/ui.js";
import { APPROVAL_LABELS, EVENT_TASK_STATUS_LABELS } from "/shared/domain.js";
import { euro, priorityKind, progress, scheduleRows, taskCard, taskStatus } from "./event-shared.js";

function renderOverview(event, data, ctx, canManage, openTasks) {
  const summary = event.summary || {};
  return `<div class="widgets mt-2">
    <div class="card w-8">
      <div class="card-head">${icon("clock", 17)}<h3>Ablauf am Veranstaltungstag</h3><span class="grow"></span><a class="btn btn--sm btn--ghost" href="#/plugins/events/${event.id}?tab=timeline">${icon("arrow-right", 14)} Zeitplan</a></div>
      <div class="card-body"><div class="event-timeline">${scheduleRows((event.schedule || []).slice(0, 8))}</div>${(event.schedule || []).length > 8 ? `<div class="faint tiny mt-1">Weitere Programmpunkte im Zeitplan.</div>` : ""}</div>
    </div>
    <div class="card w-4">
      <div class="card-head">${icon("shield", 17)}<h3>Sicherheit & Freigabe</h3></div>
      <div class="card-body">
        <div class="row between"><span class="faint small">Freigabe</span>${badge(APPROVAL_LABELS[event.approval_status] || "offen", event.approval_status === "approved" ? "ok" : event.approval_status === "rejected" ? "crit" : "warn")}</div>
        <div class="row between mt-2"><span class="faint small">Notfallkontakte</span><span class="small right">${esc(event.emergency_contacts || "—")}</span></div>
        <div class="row between mt-1"><span class="faint small">Fluchtwege</span><span class="small right">${esc(event.evacuation || "—")}</span></div>
        <div class="row between mt-1"><span class="faint small">Erste Hilfe</span><span class="small right">${esc(event.first_aid || "—")}</span></div>
        <div class="row between mt-1"><span class="faint small">Wetter</span><span class="small right">${esc(event.weather_risk || "—")}</span></div>
        ${event.safety_plan ? `<div class="divider"></div><div class="faint tiny" style="white-space:pre-line">${esc(event.safety_plan)}</div>` : `<div class="faint tiny mt-2">Noch kein Sicherheitskonzept hinterlegt.</div>`}
      </div>
    </div>
    <div class="card w-8">
      <div class="card-head">${icon("check", 17)}<h3>Offene Aufgaben</h3><span class="grow"></span><span class="faint tiny">${summary.task_done || 0}/${summary.task_count || 0}</span></div>
      <div class="card-body">
        <div class="progress"><div class="progress-bar" style="width:${progress(event.tasks || [])}%"></div></div>
        ${openTasks.length ? `<div class="task-list mt-2">${openTasks.slice(0, 6).map((task) => `<div class="task"><div class="grow"><div class="task-title">${esc(task.title)}</div><div class="faint tiny">${esc(task.assignee_name || "nicht zugewiesen")}${task.due_at ? ` · fällig ${esc(fmtDate(task.due_at))}` : ""}${task.category ? ` · ${esc(task.category)}` : ""}</div></div>${badge(PRIORITY[task.priority]?.[0] || "Normal", priorityKind(task.priority))}</div>`).join("")}</div>` : `<p class="faint small mt-2">Alle Aufgaben erledigt.</p>`}
        ${canManage ? `<button class="btn btn--sm btn--soft mt-2" id="add-task">${icon("plus", 13)} Aufgabe hinzufügen</button>` : ""}
      </div>
    </div>
    <div class="card w-4">
      <div class="card-head">${icon("chart", 17)}<h3>Team & Budget</h3></div>
      <div class="card-body">
        <div class="row between"><span class="faint small">Personal</span><b>${summary.crew_count || 0}</b></div>
        <div class="row between mt-1"><span class="faint small">Materialpositionen</span><b>${summary.material_count || 0}</b></div>
        <div class="row between mt-1"><span class="faint small">Dokumente</span><b>${summary.document_count || 0}</b></div>
        <div class="divider"></div>
        <div class="row between"><span class="faint small">Budget</span><b>${euro(event.budget_cents || 0)}</b></div>
        <div class="row between mt-1"><span class="faint small">Ausgaben</span><span>${euro(event.budget_summary?.expense_cents || 0)}</span></div>
        <div class="row between mt-1"><span class="faint small">Rest</span><b class="${event.budget_summary?.remaining_cents < 0 ? "text-danger" : ""}">${euro(event.budget_summary?.remaining_cents || 0)}</b></div>
        ${event.description ? `<div class="divider"></div><div class="faint tiny">${esc(event.description)}</div>` : ""}
      </div>
    </div>
    <div class="card w-8">
      <div class="card-head">${icon("list", 17)}<h3>Team-Kommunikation</h3><span class="grow"></span><span class="faint tiny">@username erwähnt Kolleginnen und Kollegen</span></div>
      <div class="card-body">
        ${(event.comments || []).length ? `<div class="col" style="gap:10px">${event.comments.slice(-8).map((comment) => `<div class="comment"><div class="row between"><b class="small">${esc(comment.author_name || "")}</b><span class="faint tiny">${esc(fmtDateTime(comment.created_at))}</span></div><div class="small mt-1">${esc(comment.body)}</div></div>`).join("")}</div>` : `<p class="faint small">Noch keine Absprachen.</p>`}
        <form id="event-comment-form" class="mt-2"><textarea class="textarea" id="event-comment-body" placeholder="Absprache, Hinweis oder @username erwähnen…" required></textarea><div class="right mt-1"><button class="btn btn--sm btn--primary" type="submit">${icon("send", 13)} Senden</button></div></form>
      </div>
    </div>
  </div>`;
}

function renderTasks(event, data, ctx, canManage) {
  const tasks = event.tasks || [];
  const staff = data.staff || [];
  const columns = ["open", "in_progress", "done"];
  return `<div class="card mt-2"><div class="card-head">${icon("check", 17)}<h3>Aufgabenboard</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-task">${icon("plus", 14)} Aufgabe</button>` : ""}</div><div class="card-body">
    <div class="hint mb-2">Karten per Drag & Drop zwischen den Spalten verschieben. Abhängigkeiten verhindern das Abschließen, solange die Voraussetzung offen ist.</div>
    <div class="event-board">${columns.map((status) => `<div class="event-board-col" data-drop-status="${status}">
      <div class="event-board-head"><span>${EVENT_TASK_STATUS_LABELS[status]}</span><b>${tasks.filter((task) => taskStatus(task) === status).length}</b></div>
      <div class="event-board-body">${tasks.filter((task) => taskStatus(task) === status).map((task) => taskCard(task, event)).join("") || `<div class="event-board-empty">Keine Aufgaben</div>`}</div>
    </div>`).join("")}</div>
  </div></div>`;
}

function renderTimeline(event, ctx, canManage) {
  return `<div class="card mt-2"><div class="card-head">${icon("clock", 17)}<h3>Zeitplan & Timeline</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-schedule">${icon("plus", 14)} Programmpunkt</button>` : ""}</div><div class="card-body">
    <div class="event-timeline event-timeline--full">${scheduleRows(event.schedule || [])}</div>
    ${canManage ? `<div class="hint mt-2">Aufbau, Soundcheck, Generalprobe, Einlass, Beginn, Pausen und Abbau lassen sich frei ergänzen. Die Timeline zeigt Überschneidungen direkt untereinander.</div>` : ""}
  </div></div>`;
}

function renderCrew(event, data, ctx, canManage) {
  return `<div class="card mt-2"><div class="card-head">${icon("users", 17)}<h3>Personal & Schichten</h3><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--primary" id="add-crew">${icon("plus", 14)} Person einplanen</button>` : ""}</div><div class="card-body">
    ${(event.crew || []).length ? `<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Person</th><th>Rolle / Qualifikation</th><th>Schicht</th><th>Kontakt</th><th>Notiz</th><th></th></tr></thead><tbody>${event.crew.map((person) => `<tr><td><b>${esc(person.display_name || person.name)}</b></td><td>${esc(person.role || "—")}${person.qualification ? `<div class="faint tiny">${esc(person.qualification)}</div>` : ""}</td><td>${person.starts_at ? `${esc(fmtTime(person.starts_at))}–${esc(fmtTime(person.ends_at))}` : "—"}</td><td class="cell-sub">${esc(person.phone || person.email || "—")}</td><td class="cell-sub">${esc(person.notes || "—")}</td><td class="right">${canManage ? `<button class="btn btn--sm btn--ghost" data-delete-crew="${esc(person.id)}">${icon("trash", 12)}</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="faint small">Noch niemand eingeplant.</p>`}
    <div class="hint mt-2">Qualifikationen helfen bei der Einteilung: Ton, Licht, Video, Aufbau. Doppelbelegungen werden geprüft.</div>
  </div></div>`;
}

export { renderCrew, renderOverview, renderTasks, renderTimeline };
