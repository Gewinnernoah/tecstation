import { api } from "../api.js";
import { page, router } from "../router.js";
import { TASK_STATUSES } from "../../../shared/domain.js";
import { avatar, badge, confirmDialog, emptyState, esc, fmtDate, fmtDur, fmtTime, icon, toast } from "../ui.js";
import { pageHeader } from "./shared.js";
import { mountSavedViews, renderSavedViews } from "../saved-views.js";
import {
  PRIORITY,
  PRIORITY_ORDER,
  openEventImportModal,
  openProjectModal,
  openProjectSettings,
  openSprintModal,
  openTaskModal,
  priorityBadge,
  projectHref,
  statusBadge,
  statusLabel,
  taskCard,
  taskHref,
} from "./task-shared.js";

const VIEWS = [
  ["board", "Board"],
  ["backlog", "Backlog"],
  ["sprints", "Sprints"],
  ["calendar", "Kalender"],
  ["stats", "Statistik"],
];

function statCard(iconName, value, label, tone = "") {
  return `<div class="task-stat ${tone ? `task-stat--${tone}` : ""}">${icon(iconName, 17)}<div><b>${esc(value)}</b><span>${esc(label)}</span></div></div>`;
}

function progressBar(percent, color = "var(--accent)") {
  return `<div class="task-progress"><span style="width:${Math.max(0, Math.min(100, Number(percent) || 0))}%;background:${esc(color)}"></span></div>`;
}

function projectCard(project) {
  return `<a class="task-project-card" href="#${projectHref(project.id)}" style="--project:${esc(project.color)}">
    <div class="task-project-card-top"><span class="task-project-key">${esc(project.key)}</span><span class="task-visibility">${project.visibility === "public" ? "Öffentlich" : "Mitglieder"}</span></div>
    <h4>${esc(project.name)}</h4>
    <p>${esc(project.description || "Keine Beschreibung")}</p>
    ${progressBar(project.progress, project.color)}
    <div class="task-project-card-foot"><span>${project.done}/${project.total} erledigt</span><span>${project.open} offen${project.overdue ? ` · <b class="danger-text">${project.overdue} überfällig</b>` : ""}</span></div>
  </a>`;
}

const FILTER_FIELDS = [
  ["fq", "#task-filter-search"],
  ["fassignee", "#task-filter-assignee"],
  ["fstatus", "#task-filter-status"],
  ["fpriority", "#task-filter-priority"],
  ["fdue", "#task-filter-due"],
  ["flabel", "#task-filter-label"],
  ["fsprint", "#task-filter-sprint"],
];

function taskListRow(task, hidden = false) {
  return `<a class="task-list-row ${task.overdue ? "task-list-row--overdue" : ""}${hidden ? " hidden" : ""}" ${hidden ? "data-overview-hidden" : ""} href="#${taskHref(task.id)}">
    <span class="task-priority-dot" style="--priority:${(PRIORITY[task.priority] || PRIORITY.normal)[2]}"></span>
    <div class="task-list-main"><b>${esc(task.title)}</b><span>${esc(task.project_key)} · ${esc(statusLabel(task.status))}${task.assignee_name ? ` · ${esc(task.assignee_name)}` : ""}</span></div>
    <div class="task-list-side">${task.due_at ? `<span class="${task.overdue ? "danger-text" : "faint"} small">${esc(task.overdue ? "überfällig" : fmtDate(task.due_at))}</span>` : ""}${priorityBadge(task.priority)}</div>
  </a>`;
}

function renderOverview(dash, ctx) {
  const stats = dash.stats || {};
  const projects = dash.projects || [];
  const sprints = dash.active_sprints || [];
  const workload = dash.workload || [];
  const myTasks = dash.my_tasks || [];
  const recentDone = dash.recent_done || [];
  const canManage = Boolean(ctx?.has?.("tasks.manage"));
  const header = pageHeader({
    title: "Aufgaben & Projekte",
    sub: "Projekte planen, Aufgaben verteilen und Sprints steuern – verbunden mit Technik und Veranstaltungen.",
    actions: canManage ? `<button class="btn btn--soft" id="task-new-project">${icon("plus", 16)} Neues Projekt</button>` : "",
  });
  if (!projects.length) {
    return `<div class="page task-overview">
      ${header}
      <div class="card task-empty-hero"><div class="card-body">${emptyState({
        iconName: "layers",
        title: "Noch kein Projekt",
        text: canManage ? "Legen Sie das erste Projekt an – Boards, Spalten und Labels werden automatisch eingerichtet." : "Für Sie sind noch keine Projekte freigegeben.",
        action: canManage ? `<button class="btn btn--primary" id="task-empty-project">${icon("plus", 15)} Projekt anlegen</button>` : "",
      })}</div></div>
    </div>`;
  }
  const urgentMap = new Map();
  for (const task of [...(dash.overdue || []), ...(dash.due_today || [])]) {
    if (task?.id && !urgentMap.has(task.id)) urgentMap.set(task.id, task);
  }
  const urgent = [...urgentMap.values()].slice(0, 8);
  const hiddenTasks = myTasks.slice(8);
  const heroStats = [
    { label: "Meine offenen Aufgaben", value: stats.my_open || 0, iconName: "list", tone: "" },
    { label: "Überfällig", value: stats.my_overdue || 0, iconName: "alert", tone: stats.my_overdue ? "crit" : "" },
    { label: "Heute fällig", value: stats.my_due_today || 0, iconName: "calendar", tone: stats.my_due_today ? "warn" : "" },
    { label: "Erledigt in 7 Tagen", value: stats.my_done_week || 0, iconName: "check", tone: "ok" },
  ];
  const urgentCard = urgent.length
    ? `<div class="card">
        <div class="card-head">${icon("alert", 17)}<h3>Dringend zuerst</h3><span class="grow"></span><span class="faint tiny">${stats.my_overdue || 0} überfällig · ${stats.my_due_today || 0} heute fällig</span></div>
        <div class="card-body task-list">${urgent.map((task) => taskListRow(task)).join("")}</div>
      </div>`
    : `<div class="task-allclear">${icon("check", 15)}<span>Keine überfälligen oder heute fälligen Aufgaben.</span></div>`;
  const myTasksCard = `<div class="card">
      <div class="card-head">${icon("check", 17)}<h3>Meine Aufgaben</h3><span class="grow"></span><span class="faint tiny">${myTasks.length} offen</span></div>
      <div class="card-body task-list">${myTasks.length ? `${myTasks.map((task, index) => taskListRow(task, index >= 8)).join("")}${hiddenTasks.length ? `<button class="btn btn--sm btn--ghost task-list-more" id="overview-more-tasks" type="button">Weitere ${hiddenTasks.length} Aufgaben anzeigen</button>` : ""}` : `<div class="empty empty--compact"><p>Keine offenen Aufgaben für Sie. In den Projekten unten finden Sie alle Aufgaben.</p></div>`}</div>
    </div>`;
  const projectsSection = `<section><div class="section-title">Projekte <span class="faint tiny">${projects.length}</span></div><div class="task-project-grid">${projects.map(projectCard).join("")}</div></section>`;
  const sideCards = [
    sprints.length
      ? `<div class="card">
          <div class="card-head">${icon("layers", 17)}<h3>Aktive Sprints</h3><span class="grow"></span><span class="faint tiny">${sprints.length}</span></div>
          <div class="card-body task-side-list">${sprints.map((sprint) => {
            const progress = sprint.task_count ? Math.round((sprint.done_count / sprint.task_count) * 100) : 0;
            return `<a class="task-side-sprint" href="#${projectHref(sprint.project_id, "sprints")}"><div class="row between"><span class="task-project-key" style="--project:${esc(sprint.project_color)}">${esc(sprint.project_name)}</span><b>${esc(sprint.name)}</b></div>${progressBar(progress, sprint.project_color)}<span class="faint tiny">${sprint.done_count}/${sprint.task_count} erledigt · ${progress}%</span></a>`;
          }).join("")}</div>
        </div>`
      : "",
    `<div class="card">
      <div class="card-head">${icon("users", 17)}<h3>Teamauslastung</h3><span class="grow"></span><span class="faint tiny">offene Aufgaben</span></div>
      <div class="card-body">${workload.length ? workload.map((person) => `<div class="task-workload-row">${avatar(person.name, person.color, "avatar--xs", person.avatar_file)}<span class="grow">${esc(person.name)}</span><b>${person.open}</b>${person.overdue ? `<span class="danger-text tiny">${person.overdue} überfällig</span>` : ""}</div>`).join("") : `<p class="faint small">Noch keine Zuweisungen.</p>`}</div>
    </div>`,
    recentDone.length
      ? `<div class="card">
          <div class="card-head">${icon("check", 17)}<h3>Zuletzt erledigt</h3><span class="grow"></span><span class="faint tiny">7 Tage</span></div>
          <div class="card-body task-side-list">${recentDone.slice(0, 5).map((task) => `<a class="task-side-done" href="#${taskHref(task.id)}">${icon("check", 13)}<span class="grow"><b>${esc(task.title)}</b><small>${esc(task.project_key)}${task.completed_at ? ` · ${esc(fmtDate(task.completed_at))}` : ""}</small></span></a>`).join("")}</div>
        </div>`
      : "",
  ].filter(Boolean).join("");
  return `<div class="page task-overview">
    ${header}
    <div class="task-hero">
      <div class="task-hero-stats">${heroStats.map((entry) => `<div class="task-hero-stat ${entry.tone ? `task-hero-stat--${entry.tone}` : ""}">${icon(entry.iconName, 16)}<div><span>${esc(entry.label)}</span><b>${esc(String(entry.value))}</b></div></div>`).join("")}</div>
      <div class="task-hero-meta">
        <span class="task-hero-chip">${icon("layers", 13)} ${projects.length} Projekte</span>
        <span class="task-hero-chip ${stats.open_bugs ? "task-hero-chip--warn" : ""}">${icon("flag", 13)} ${stats.open_bugs || 0} offene Bugs</span>
        ${sprints.length ? `<span class="task-hero-chip">${icon("zap", 13)} ${sprints.length} aktive ${sprints.length === 1 ? "Sprint" : "Sprints"}</span>` : ""}
      </div>
    </div>
    <div class="task-overview-columns">
      <div class="task-overview-main">${urgentCard}${myTasksCard}${projectsSection}</div>
      <aside class="task-overview-side" aria-label="Weitere Informationen">${sideCards}</aside>
    </div>
  </div>`;
}

function projectTabs(project, view, boardId) {
  return `<div class="task-project-tabs">${VIEWS.map(([key, label]) => `<a class="task-project-tab ${view === key ? "active" : ""}" href="#${projectHref(project.id, key, boardId ? { board: boardId } : {})}">${label}</a>`).join("")}</div>`;
}

function filterBar(data, ctx) {
  const members = data.members || [];
  const param = (key) => ctx?.query?.get?.(key) || "";
  const selected = (key, value) => (param(key) === value ? "selected" : "");
  const activeCount = FILTER_FIELDS.filter(([key]) => (param(key) || "").trim()).length;
  return `<details class="task-filters"${activeCount ? " open" : ""}>
    <summary><span class="task-filters-title">${icon("filter", 14)} Suche &amp; Filter</span><span class="task-filters-count${activeCount ? "" : " hidden"}" id="task-filter-count">${activeCount ? `${activeCount} aktiv` : ""}</span><span class="grow"></span><span class="faint tiny task-filters-hint">Person, Status, Priorität, Fälligkeit, Labels, Sprint</span><span class="task-filters-caret">${icon("chevron-right", 13)}</span></summary>
    <div class="task-filterbar">
    <div class="input-icon task-search"><span>${icon("search", 15)}</span><input class="input" id="task-filter-search" value="${esc(param("fq"))}" placeholder="Aufgaben durchsuchen…" /></div>
    <select class="input" id="task-filter-assignee"><option value="">Alle Personen</option>${members.map((member) => `<option value="${esc(member.user_id)}" ${selected("fassignee", member.user_id)}>${esc(member.display_name)}</option>`).join("")}<option value="none" ${selected("fassignee", "none")}>Nicht zugewiesen</option></select>
    <select class="input" id="task-filter-status"><option value="">Alle Status</option>${TASK_STATUSES.map((status) => `<option value="${status}" ${selected("fstatus", status)}>${esc(statusLabel(status))}</option>`).join("")}</select>
    <select class="input" id="task-filter-priority"><option value="">Alle Prioritäten</option>${Object.entries(PRIORITY).map(([key, value]) => `<option value="${key}" ${selected("fpriority", key)}>${value[0]}</option>`).join("")}</select>
    <select class="input" id="task-filter-due"><option value="">Jede Fälligkeit</option><option value="overdue" ${selected("fdue", "overdue")}>Überfällig</option><option value="today" ${selected("fdue", "today")}>Heute</option><option value="week" ${selected("fdue", "week")}>Nächste 7 Tage</option><option value="none" ${selected("fdue", "none")}>Ohne Fälligkeit</option></select>
    <select class="input" id="task-filter-label"><option value="">Alle Labels</option>${(data.labels || []).map((label) => `<option value="${esc(label.id)}" ${selected("flabel", label.id)}>${esc(label.name)}</option>`).join("")}</select>
    <select class="input" id="task-filter-sprint"><option value="">Alle Sprints</option><option value="none" ${selected("fsprint", "none")}>Backlog</option>${(data.sprints || []).map((sprint) => `<option value="${esc(sprint.id)}" ${selected("fsprint", sprint.id)}>${esc(sprint.name)}</option>`).join("")}</select>
    <button class="btn btn--sm btn--ghost" id="task-filter-mine">${icon("users", 14)} Meine</button>
    <button class="btn btn--sm btn--ghost" id="task-filter-clear">Zurücksetzen</button>
    </div>
  </details>`;
}

export function columnCountLabel(visible, limit) {
  return `${visible}${limit ? `/${limit}` : ""}`;
}

function renderBoard(data, view, ctx, boardId, canContribute = true) {
  const board = data.boards.find((entry) => entry.id === boardId) || data.boards.find((entry) => entry.is_default) || data.boards[0];
  if (!board) return `<div class="card"><div class="card-body"><p class="faint">Dieses Projekt hat noch kein Board.</p></div></div>`;
  const boardTasks = data.tasks.filter((task) => task.board_id === board.id);
  return `<div class="task-board-wrap" data-board-id="${esc(board.id)}">
    <div class="task-board">${board.columns.map((column) => {
      const tasks = boardTasks.filter((task) => task.column_id === column.id);
      const over = column.wip_limit && tasks.length >= column.wip_limit;
      return `<section class="task-board-col ${over ? "is-wip-full" : ""}" data-drop-column="${esc(column.id)}">
        <header class="task-board-head" style="--column:${esc(column.color)}">
          <span class="task-column-dot" style="--color:${esc(column.color)}"></span>
          <b>${esc(column.name)}</b>
          <span class="task-col-count" data-column-count data-wip-limit="${esc(String(column.wip_limit || ""))}">${esc(columnCountLabel(tasks.length, column.wip_limit))}</span>
          <span class="grow"></span>
          ${canContribute ? `<button class="icon-btn" data-add-task-column="${esc(column.id)}" title="Aufgabe hinzufügen">${icon("plus", 14)}</button>` : ""}
        </header>
        <div class="task-board-body">${tasks.map((task) => taskCard(task, { draggable: canContribute })).join("") || `<div class="task-board-empty" data-column-empty>Keine Aufgaben</div>`}</div>
        ${canContribute ? `<form class="task-quick-add" data-quick-add-column="${esc(column.id)}">
          <input class="input input--sm" name="title" placeholder="Aufgabe hinzufügen…" aria-label="Neue Aufgabe in ${esc(column.name)}" autocomplete="off" />
          <button class="btn btn--sm btn--soft" type="submit" title="Aufgabe hinzufügen" aria-label="Aufgabe in ${esc(column.name)} hinzufügen">${icon("plus", 13)}</button>
        </form>` : ""}
      </section>`;
    }).join("")}</div>
  </div>`;
}

function backlogRow(data, task, canContribute = true) {
  const sprintOptions = `<option value="">Backlog</option>${(data.sprints || []).filter((sprint) => sprint.status !== "completed").map((sprint) => `<option value="${esc(sprint.id)}" ${task.sprint_id === sprint.id ? "selected" : ""}>${esc(sprint.name)}</option>`).join("")}`;
  const sprintControl = canContribute
    ? `<select class="input input--sm" data-assign-sprint="${esc(task.id)}" data-current-sprint="${esc(task.sprint_id || "")}">${sprintOptions}</select>`
    : `<span class="faint small">${esc((data.sprints || []).find((sprint) => sprint.id === task.sprint_id)?.name || "Backlog")}</span>`;
  return `<div class="task-backlog-row" data-backlog-row data-task-card data-task-id="${esc(task.id)}" data-assignee="${esc(task.assignee_id || "")}" data-priority="${esc(task.priority)}" data-status="${esc(task.status)}" data-labels="${esc((task.labels || []).map((label) => label.id).join(","))}" data-sprint="${esc(task.sprint_id || "")}" data-due="${task.due_at || ""}" data-estimate="${task.estimate_minutes || 0}" data-title="${esc(`${task.title} ${task.description || ""}`.toLowerCase())}">
    <span class="task-priority-dot" style="--priority:${(PRIORITY[task.priority] || PRIORITY.normal)[2]}"></span>
    <a class="task-backlog-main" href="#${taskHref(task.id)}"><b>${esc(task.title)}</b><span>${esc(task.project_key)} · ${esc(statusLabel(task.status))}${task.due_at ? ` · ${esc(fmtDate(task.due_at))}` : ""}${task.assignee_name ? ` · ${esc(task.assignee_name)}` : ""}</span></a>
    <div class="task-backlog-labels">${(task.labels || []).map((label) => `<span class="task-label" style="--label:${esc(label.color)}">${esc(label.name)}</span>`).join("")}</div>
    <span class="task-backlog-estimate">${task.estimate_minutes ? fmtDur(task.estimate_minutes) : "—"}</span>
    ${sprintControl}
    <a class="icon-btn" href="#${taskHref(task.id)}" title="Öffnen">${icon("chevron-right", 14)}</a>
  </div>`;
}

function renderBacklog(data, ctx, canContribute = true, canManage = false) {
  const tasks = data.tasks.filter((task) => !task.sprint_id && task.status !== "done");
  const initialLimit = 50;
  const rowsHtml = tasks.map((task, index) => {
    const row = backlogRow(data, task, canContribute);
    return index >= initialLimit ? row.replace('class="task-backlog-row"', 'class="task-backlog-row hidden" data-load-hidden="1"') : row;
  }).join("");
  return `<div class="task-backlog-toolbar">
    <div><b>${tasks.length}</b> Aufgaben im Backlog</div>
    <span class="grow"></span>
    <label class="row small" style="gap:6px">Sortieren
      <select class="input input--sm" id="backlog-sort"><option value="priority">Priorität</option><option value="due">Fälligkeit</option><option value="title">Titel</option><option value="estimate">Aufwand</option></select>
    </label>
    ${canContribute ? `<button class="btn btn--sm btn--soft" id="backlog-new-task">${icon("plus", 14)} Aufgabe</button>` : ""}
    ${canManage ? `<button class="btn btn--sm" id="backlog-new-sprint">${icon("layers", 14)} Sprint</button>` : ""}
  </div>
  ${filterBar(data, ctx)}
  <div class="task-backlog-list" id="backlog-list">${tasks.length ? `${rowsHtml}${tasks.length > initialLimit ? `<div class="right mt-2"><button class="btn btn--sm btn--soft" id="backlog-more">Weitere Aufgaben laden (${tasks.length - initialLimit})</button></div>` : ""}` : `<div class="card"><div class="card-body">${emptyState({ iconName: "list", title: "Backlog ist leer", text: "Sammeln Sie hier Ideen und Aufgaben, bevor sie in einen Sprint wandern.", action: canContribute ? `<button class="btn btn--primary" id="backlog-empty-task">${icon("plus", 15)} Aufgabe anlegen</button>` : "" })}</div></div>`}</div>`;
}

function renderSprints(data, canManage = false) {
  const sprints = data.stats.sprints || [];
  return `<div class="task-sprint-toolbar"><div><b>${sprints.length}</b> Sprints</div><span class="grow"></span>${canManage ? `<button class="btn btn--sm btn--soft" id="sprints-new">${icon("plus", 14)} Neuer Sprint</button>` : ""}</div>
    <div class="task-sprints-grid">${sprints.length ? sprints.map((sprint) => {
      const sprintTasks = data.tasks.filter((task) => task.sprint_id === sprint.id);
      const open = sprintTasks.filter((task) => task.status !== "done");
      return `<div class="card task-sprint-card">
        <div class="card-head">${icon("layers", 17)}<h3>${esc(sprint.name)}</h3><span class="grow"></span>${badge(sprint.status === "active" ? "Aktiv" : sprint.status === "completed" ? "Abgeschlossen" : "Geplant", sprint.status === "active" ? "info" : sprint.status === "completed" ? "ok" : "neutral")}</div>
        <div class="card-body">
          <div class="faint small">${sprint.starts_at ? fmtDate(sprint.starts_at) : "Kein Start"} – ${sprint.ends_at ? fmtDate(sprint.ends_at) : "offen"}</div>
          ${sprint.goal ? `<p class="task-sprint-goal">${esc(sprint.goal)}</p>` : ""}
          ${progressBar(sprint.progress)}
          <div class="row between small mt-1"><span>${sprint.done_count}/${sprint.task_count} erledigt</span><span>${sprint.remaining_minutes ? `${fmtDur(sprint.remaining_minutes)} Restaufwand` : "Kein Restaufwand"}</span></div>
          <div class="task-sprint-tasks">${open.slice(0, 6).map((task) => `<a href="#${taskHref(task.id)}" class="task-sprint-task"><span class="task-priority-dot" style="--priority:${(PRIORITY[task.priority] || PRIORITY.normal)[2]}"></span>${esc(task.title)}</a>`).join("") || `<span class="faint tiny">Alle Aufgaben erledigt.</span>`}${open.length > 6 ? `<span class="faint tiny">+${open.length - 6} weitere</span>` : ""}</div>
          ${canManage ? `<div class="task-sprint-actions">
            ${sprint.status === "planned" ? `<button class="btn btn--sm btn--primary" data-sprint-start="${esc(sprint.id)}">${icon("play", 13)} Starten</button>` : ""}
            ${sprint.status === "active" ? `<button class="btn btn--sm btn--soft" data-sprint-complete="${esc(sprint.id)}">${icon("check", 13)} Abschließen</button>` : ""}
            <button class="btn btn--sm btn--ghost" data-sprint-delete="${esc(sprint.id)}">${icon("trash", 13)}</button>
          </div>` : ""}
        </div>
      </div>`;
    }).join("") : `<div class="card"><div class="card-body">${emptyState({ iconName: "layers", title: "Noch kein Sprint", text: "Ein Sprint bündelt Aufgaben für einen festen Zeitraum und zeigt Restaufwand und Fortschritt.", action: canManage ? `<button class="btn btn--primary" id="sprints-empty-new">${icon("plus", 15)} Sprint anlegen</button>` : "" })}</div></div>`}</div>`;
}

function monthStart(value) {
  const date = value ? new Date(`${value}-01T00:00:00`) : new Date();
  if (Number.isNaN(date.getTime())) return monthStart();
  date.setDate(1);
  date.setHours(0, 0, 0, 0);
  return date;
}

function calendarStart(date) {
  const result = new Date(date);
  const offset = (result.getDay() + 6) % 7;
  result.setDate(result.getDate() - offset);
  result.setHours(0, 0, 0, 0);
  return result;
}

function isoDay(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function shiftMonth(date, delta) {
  const result = new Date(date);
  result.setMonth(result.getMonth() + delta, 1);
  return `${result.getFullYear()}-${String(result.getMonth() + 1).padStart(2, "0")}`;
}

function parseCalendarDate(value) {
  const fallback = new Date();
  fallback.setHours(0, 0, 0, 0);
  if (!value) return fallback;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return fallback;
  date.setHours(0, 0, 0, 0);
  return date;
}

function shiftDay(date, delta) {
  const result = new Date(date);
  result.setDate(result.getDate() + delta);
  result.setHours(0, 0, 0, 0);
  return result;
}

function calendarHref(projectId, view, date) {
  return projectHref(projectId, "calendar", { cal: view, date: isoDay(date) });
}

function calendarTasksByDay(tasks) {
  const byDay = new Map();
  for (const task of tasks) {
    if (!task.due_at) continue;
    const date = new Date(task.due_at);
    date.setHours(0, 0, 0, 0);
    const key = isoDay(date);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(task);
  }
  for (const list of byDay.values()) list.sort((a, b) => (a.due_at || 0) - (b.due_at || 0));
  return byDay;
}

function calendarMilestonesByDay(sprints) {
  const byDay = new Map();
  for (const sprint of sprints || []) {
    if (!sprint.ends_at) continue;
    const date = new Date(sprint.ends_at);
    if (Number.isNaN(date.getTime())) continue;
    date.setHours(0, 0, 0, 0);
    const key = isoDay(date);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(sprint);
  }
  return byDay;
}

function calendarTaskItem(task) {
  return `<a class="task-month-item ${task.overdue ? "is-overdue" : ""}" href="#${taskHref(task.id)}" title="${esc(task.title)}"><span class="task-priority-dot" style="--priority:${(PRIORITY[task.priority] || PRIORITY.normal)[2]}"></span>${esc(task.title)}</a>`;
}

function calendarMilestoneItem(sprint, projectId) {
  return `<a class="task-milestone" href="#${projectHref(projectId, "sprints")}" title="Sprint endet: ${esc(sprint.name)}">◆ ${esc(sprint.name)} endet</a>`;
}

function renderCalendar(data, ctx) {
  const monthParam = ctx.query.get("month");
  const requestedView = ctx.query.get("cal");
  const view = ["day", "week", "month"].includes(requestedView) ? requestedView : "month";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const requestedDate = ctx.query.get("date") || (monthParam ? `${monthParam}-01` : "");
  const baseDate = parseCalendarDate(requestedDate);
  const anchor = view === "month" ? monthStart(isoDay(baseDate).slice(0, 7)) : view === "week" ? calendarStart(baseDate) : baseDate;
  const tasksByDay = calendarTasksByDay(data.tasks);
  const milestonesByDay = calendarMilestonesByDay(data.sprints);
  const weekdayNames = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
  const previous = view === "month"
    ? projectHref(data.project.id, "calendar", { cal: "month", date: `${shiftMonth(baseDate, -1)}-01` })
    : calendarHref(data.project.id, view, shiftDay(anchor, view === "week" ? -7 : -1));
  const next = view === "month"
    ? projectHref(data.project.id, "calendar", { cal: "month", date: `${shiftMonth(baseDate, 1)}-01` })
    : calendarHref(data.project.id, view, shiftDay(anchor, view === "week" ? 7 : 1));
  const label = view === "month"
    ? anchor.toLocaleDateString("de-DE", { month: "long", year: "numeric" })
    : view === "week"
      ? `${anchor.toLocaleDateString("de-DE", { day: "2-digit", month: "short" })} – ${shiftDay(anchor, 6).toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric" })}`
      : anchor.toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
  const dueCount = data.tasks.filter((task) => task.due_at).length;
  const modeSwitch = `<div class="task-calendar-modes">${[["day", "Tag"], ["week", "Woche"], ["month", "Monat"]].map(([key, text]) => `<a class="${view === key ? "is-active" : ""}" href="#${calendarHref(data.project.id, key, baseDate)}">${text}</a>`).join("")}</div>`;

  const monthBody = `<div class="month-grid task-month-grid">${weekdayNames.map((day) => `<div class="month-head">${day}</div>`).join("")}
    ${Array.from({ length: 42 }, (_, index) => new Date(calendarStart(anchor).getTime() + index * 86400000)).map((day) => {
      const key = isoDay(day);
      const tasks = tasksByDay.get(key) || [];
      const milestones = milestonesByDay.get(key) || [];
      const outside = day.getMonth() !== anchor.getMonth();
      const isToday = day.getTime() === today.getTime();
      return `<div class="month-cell task-month-cell ${outside ? "month-cell--outside" : ""} ${isToday ? "month-cell--today" : ""}">
        <div class="month-cell-head"><b>${day.getDate()}</b>${tasks.length ? `<span class="faint tiny">${tasks.length}</span>` : ""}</div>
        <div class="task-month-items">${milestones.map((sprint) => calendarMilestoneItem(sprint, data.project.id)).join("")}${tasks.slice(0, 4).map(calendarTaskItem).join("")}${tasks.length > 4 ? `<span class="faint tiny">+${tasks.length - 4}</span>` : ""}</div>
      </div>`;
    }).join("")}
  </div>`;

  const weekBody = `<div class="task-week-grid">${weekdayNames.map((name, index) => {
    const day = shiftDay(anchor, index);
    const key = isoDay(day);
    const tasks = tasksByDay.get(key) || [];
    const milestones = milestonesByDay.get(key) || [];
    return `<section class="task-week-col ${day.getTime() === today.getTime() ? "is-today" : ""}">
      <header class="task-week-head"><b>${name}</b><span>${day.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })}</span>${tasks.length ? `<em>${tasks.length}</em>` : ""}</header>
      <div class="task-week-items">${milestones.map((sprint) => calendarMilestoneItem(sprint, data.project.id)).join("")}${tasks.map((task) => `<a class="task-week-item ${task.overdue ? "is-overdue" : ""}" href="#${taskHref(task.id)}"><span class="task-priority-dot" style="--priority:${(PRIORITY[task.priority] || PRIORITY.normal)[2]}"></span><span>${esc(task.title)}</span><small>${task.due_at ? esc(fmtTime(task.due_at)) : ""}</small></a>`).join("") || `<span class="faint tiny">Keine Aufgaben</span>`}</div>
    </section>`;
  }).join("")}</div>`;

  const dayTasks = tasksByDay.get(isoDay(anchor)) || [];
  const dayMilestones = milestonesByDay.get(isoDay(anchor)) || [];
  const dayBody = `<div class="task-day-view">
    <div class="task-day-head"><div><b>${anchor.toLocaleDateString("de-DE", { weekday: "long" })}</b><span>${anchor.toLocaleDateString("de-DE", { day: "2-digit", month: "long", year: "numeric" })}</span></div><span class="faint small">${dayTasks.length} Aufgaben</span></div>
    ${dayMilestones.length ? `<div class="task-day-milestones">${dayMilestones.map((sprint) => calendarMilestoneItem(sprint, data.project.id)).join("")}</div>` : ""}
    <div class="task-day-list">${dayTasks.length ? dayTasks.map((task) => `<a class="task-day-row" href="#${taskHref(task.id)}">
      <span class="task-priority-dot" style="--priority:${(PRIORITY[task.priority] || PRIORITY.normal)[2]}"></span>
      <div class="grow"><b>${esc(task.title)}</b><span>${esc(task.assignee_name || "Nicht zugewiesen")} · ${task.due_at ? esc(fmtTime(task.due_at)) : "ohne Uhrzeit"}</span></div>
      ${statusBadge(task.status)}${priorityBadge(task.priority)}
    </a>`).join("") : `<div class="card"><div class="card-body">${emptyState({ iconName: "calendar", title: "Keine Aufgaben an diesem Tag", text: "Für diesen Tag sind keine Fälligkeiten eingetragen." })}</div></div>`}</div>
  </div>`;

  return `<div class="task-calendar-toolbar">
    <div class="btn-row"><a class="btn btn--sm" href="#${previous}">${icon("chevron-left", 15)}</a><a class="btn btn--sm" href="#${calendarHref(data.project.id, view, today)}">Heute</a><a class="btn btn--sm" href="#${next}">${icon("chevron-right", 15)}</a></div>
    <b>${esc(label)}</b><span class="grow"></span>${modeSwitch}<span class="faint tiny">${dueCount} Aufgaben mit Fälligkeit</span>
  </div>
  ${view === "month" ? monthBody : view === "week" ? weekBody : dayBody}`;
}

function burndownSvg(points) {
  if (!points?.length) return `<p class="faint small">Starte einen Sprint, um den Burndown zu sehen.</p>`;
  const width = 720;
  const height = 210;
  const padding = { left: 38, right: 12, top: 14, bottom: 24 };
  const max = Math.max(1, ...points.map((point) => Math.max(point.remaining_minutes, point.ideal_minutes)));
  const stepX = (width - padding.left - padding.right) / Math.max(1, points.length - 1);
  const project = (value, index) => `${padding.left + index * stepX},${padding.top + (height - padding.top - padding.bottom) * (1 - value / max)}`;
  const remaining = points.map((point, index) => project(point.remaining_minutes, index)).join(" ");
  const ideal = points.map((point, index) => project(point.ideal_minutes, index)).join(" ");
  return `<svg class="task-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Burndown-Diagramm">
    <line x1="${padding.left}" y1="${height - padding.bottom}" x2="${width - padding.right}" y2="${height - padding.bottom}" class="task-chart-axis" />
    <polyline points="${ideal}" fill="none" stroke="#557266" stroke-width="2" stroke-dasharray="5 5" />
    <polyline points="${remaining}" fill="none" stroke="var(--accent)" stroke-width="2.5" />
    <text x="${padding.left}" y="${height - 6}" class="task-chart-label">${esc(fmtDate(points[0].date))}</text>
    <text x="${width - padding.right}" y="${height - 6}" text-anchor="end" class="task-chart-label">${esc(fmtDate(points[points.length - 1].date))}</text>
    <text x="4" y="${padding.top + 5}" class="task-chart-label">${Math.round(max / 60)} h</text>
  </svg>`;
}

function renderStats(data) {
  const stats = data.stats;
  const total = Math.max(1, stats.total);
  return `<div class="task-stats">
    ${statCard("list", stats.total, "Aufgaben")}
    ${statCard("check", `${stats.progress}%`, "Fortschritt", "ok")}
    ${statCard("alert", stats.overdue, "Überfällig", stats.overdue ? "crit" : "")}
    ${statCard("clock", `${stats.avg_completion_hours} h`, "Ø Bearbeitungszeit")}
    ${statCard("flag", stats.open_bugs, "Offene Bugs", stats.open_bugs ? "warn" : "")}
    ${statCard("zap", stats.active_sprint ? `${stats.active_sprint.progress}%` : "—", "Aktiver Sprint")}
  </div>
  <div class="split mt-2">
    <div class="card"><div class="card-head">${icon("chart", 17)}<h3>Statusverteilung</h3></div><div class="card-body">${Object.entries(stats.by_status).map(([status, count]) => `<div class="task-bar-row"><span>${esc(statusLabel(status))}</span><div class="task-bar">${progressBar(count / total * 100)}</div><b>${count}</b></div>`).join("")}</div></div>
    <div class="card"><div class="card-head">${icon("users", 17)}<h3>Teamauslastung</h3></div><div class="card-body task-table-wrap"><table class="table table-compact"><thead><tr><th>Person</th><th>Offen</th><th>Erledigt</th><th>Aufwand</th><th>Ist</th></tr></thead><tbody>${stats.workload.map((person) => `<tr><td>${avatar(person.name, person.color, "avatar--xs", person.avatar_file)} ${esc(person.name)}</td><td>${person.open}</td><td>${person.done}</td><td>${fmtDur(person.estimate_minutes)}</td><td>${fmtDur(person.spent_minutes)}</td></tr>`).join("")}</tbody></table></div></div>
  </div>
  <div class="card mt-2"><div class="card-head">${icon("activity", 17)}<h3>Burndown · ${esc(stats.active_sprint?.name || "kein aktiver Sprint")}</h3></div><div class="card-body">${burndownSvg(stats.burndown)}</div></div>
  <div class="split mt-2">
    <div class="card"><div class="card-head">${icon("zap", 17)}<h3>Velocity</h3></div><div class="card-body">${stats.velocity.length ? stats.velocity.map((sprint) => `<div class="task-bar-row"><span title="${esc(sprint.name)}">${esc(sprint.name)}</span><div class="task-bar">${progressBar(sprint.total ? sprint.done / sprint.total * 100 : 0, "var(--accent-2)")}</div><b>${sprint.done}</b></div>`).join("") : `<p class="faint small">Noch keine abgeschlossenen Sprints.</p>`}</div></div>
    <div class="card"><div class="card-head">${icon("activity", 17)}<h3>Aktivität</h3><span class="grow"></span><span class="faint tiny">letzte 40 Einträge</span></div><div class="card-body task-activity-list">${data.activity.length ? data.activity.map((entry) => `<div class="task-activity-row"><span class="task-activity-dot"></span><div><b>${esc(entry.display_name || "System")}</b> ${esc(String(entry.action || "").replace(/\./g, " · "))}${entry.task_title ? ` · <a href="#${taskHref(entry.task_id)}">${esc(entry.task_title)}</a>` : ""}<div class="faint tiny">${esc(fmtDate(entry.created_at))}</div></div></div>`).join("") : `<p class="faint small">Noch keine Aktivität.</p>`}</div></div>
  </div>`;
}

function renderProject(data, view, ctx) {
  const project = data.project;
  const canContribute = Boolean(project.can_contribute);
  const canManage = Boolean(project.can_manage);
  const boardId = ctx.query.get("board") || data.boards.find((board) => board.is_default)?.id || data.boards[0]?.id || "";
  const board = data.boards.find((entry) => entry.id === boardId);
  const tabLink = (key) => `#${projectHref(project.id, key, boardId ? { board: boardId } : {})}`;
  return `<div class="page task-project-page">
    <div class="task-project-head">
      <div class="task-project-crumb"><a href="#/tasks">Aufgaben</a> ${icon("chevron-right", 12)} <span>${esc(project.key)}</span></div>
      <div class="task-project-title-row"><div class="task-project-swatch" style="--project:${esc(project.color)}">${esc(project.key.slice(0, 3))}</div><div><h1>${esc(project.name)}</h1><p>${esc(project.description || "Keine Beschreibung")}</p></div><span class="grow"></span>
        <div class="page-actions">
          ${canContribute ? `<button class="btn btn--soft" id="task-new">${icon("plus", 15)} Aufgabe</button>` : ""}
          ${canManage ? `${ctx.has("events.view") ? `<button class="btn" id="task-event-import">${icon("star", 15)} Aus Veranstaltung</button>` : ""}<button class="btn" id="task-settings">${icon("settings", 15)} Einstellungen</button>` : ""}
        </div>
      </div>
      <div class="task-project-meta"><span>${badge(project.visibility === "public" ? "Öffentlich" : "Nur Mitglieder", "neutral")}</span><span>${data.members.length} Mitglieder</span><span>${data.stats.total} Aufgaben</span><span>${data.stats.progress}% erledigt</span><span>${data.stats.overdue ? `<b class="danger-text">${data.stats.overdue} überfällig</b>` : "keine überfälligen Aufgaben"}</span></div>
      ${projectTabs(project, view, boardId)}
    </div>

    <div class="task-project-toolbar">
      ${data.boards.length > 1 ? `<select class="input input--sm" id="task-board-select">${data.boards.map((entry) => `<option value="${esc(entry.id)}" ${entry.id === boardId ? "selected" : ""}>${esc(entry.name)}</option>`).join("")}</select>` : `<span class="task-board-name">${icon("layers", 14)} ${esc(board?.name || "Board")}</span>`}
      <span class="grow"></span>
      <span class="faint tiny">${data.stats.open} offen · ${data.stats.done} erledigt</span>
    </div>
    ${renderSavedViews("tasks", ctx.query, ctx)}

    ${view === "board" ? `<div class="task-filterbar-wrap">${filterBar(data, ctx, boardId)}</div>${renderBoard(data, view, ctx, boardId, canContribute)}` : ""}
    ${view === "backlog" ? renderBacklog(data, ctx, canContribute, canManage) : ""}
    ${view === "sprints" ? renderSprints(data, canManage) : ""}
    ${view === "calendar" ? renderCalendar(data, ctx) : ""}
    ${view === "stats" ? renderStats(data) : ""}
  </div>`;
}

function syncTaskFiltersToUrl(root) {
  if (typeof location === "undefined") return;
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  for (const [key, selector] of FILTER_FIELDS) {
    const value = (root.querySelector(selector)?.value || "").trim();
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const path = location.hash.split("?")[0] || "#/tasks";
  const query = params.toString();
  history.replaceState(null, "", `${path}${query ? `?${query}` : ""}`);
}

function activeFilterCount(root) {
  return FILTER_FIELDS.filter(([, selector]) => (root.querySelector(selector)?.value || "").trim()).length;
}

function updateFilterSummary(root) {
  const badge = root.querySelector("#task-filter-count");
  if (!badge) return;
  const count = activeFilterCount(root);
  badge.textContent = count ? `${count} aktiv` : "";
  badge.classList.toggle("hidden", !count);
}

function applyFilters(root) {
  const search = (root.querySelector("#task-filter-search")?.value || "").trim().toLowerCase();
  const assignee = root.querySelector("#task-filter-assignee")?.value || "";
  const status = root.querySelector("#task-filter-status")?.value || "";
  const priority = root.querySelector("#task-filter-priority")?.value || "";
  const label = root.querySelector("#task-filter-label")?.value || "";
  const sprint = root.querySelector("#task-filter-sprint")?.value || "";
  const due = root.querySelector("#task-filter-due")?.value || "";
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const endToday = startToday.getTime() + 86400000;
  const endWeek = startToday.getTime() + 7 * 86400000;
  const cards = root.querySelectorAll("[data-task-card]");
  cards.forEach((card) => {
    const labels = (card.dataset.labels || "").split(",").filter(Boolean);
    const dueAt = Number(card.dataset.due || 0);
    const dueMatches =
      !due ||
      (due === "none" && !dueAt) ||
      (due === "overdue" && dueAt > 0 && dueAt < Date.now() && card.dataset.status !== "done") ||
      (due === "today" && dueAt >= startToday.getTime() && dueAt < endToday) ||
      (due === "week" && dueAt >= startToday.getTime() && dueAt < endWeek);
    const matches =
      (!search || (card.dataset.title || "").includes(search)) &&
      (!assignee || card.dataset.assignee === assignee) &&
      (!status || card.dataset.status === status) &&
      (!priority || card.dataset.priority === priority) &&
      (!label || labels.includes(label)) &&
      (!sprint || (sprint === "none" ? !card.dataset.sprint : card.dataset.sprint === sprint)) &&
      dueMatches;
    card.classList.toggle("hidden", !matches || card.hasAttribute("data-load-hidden"));
  });
  root.querySelectorAll("[data-drop-column]").forEach((column) => {
    const visible = [...column.querySelectorAll("[data-task-card]")].filter((card) => !card.classList.contains("hidden")).length;
    const count = column.querySelector("[data-column-count]");
    if (count) count.textContent = columnCountLabel(visible, count.dataset.wipLimit);
    const empty = column.querySelector("[data-column-empty]");
    if (empty) empty.classList.toggle("hidden", visible > 0);
  });
  const backlogRows = root.querySelectorAll("[data-backlog-row]");
  if (backlogRows.length) {
    const empty = root.querySelector("#backlog-list .empty");
    if (empty) empty.classList.toggle("hidden", [...backlogRows].some((row) => !row.classList.contains("hidden")));
  }
}

function sortBacklog(root, mode) {
  const list = root.querySelector("#backlog-list");
  if (!list) return;
  const rows = [...list.querySelectorAll("[data-backlog-row]")];
  rows.sort((a, b) => {
    if (mode === "title") return (a.dataset.title || "").localeCompare(b.dataset.title || "");
    if (mode === "due") return Number(a.dataset.due || 9999999999999) - Number(b.dataset.due || 9999999999999);
    if (mode === "estimate") return Number(a.dataset.estimate || 0) - Number(b.dataset.estimate || 0);
    return (PRIORITY_ORDER[a.dataset.priority] ?? 9) - (PRIORITY_ORDER[b.dataset.priority] ?? 9);
  });
  for (const row of rows) list.appendChild(row);
}

async function moveTask(taskId, columnId) {
  try {
    await api.patch(`/api/tasks/${taskId}`, { column_id: columnId });
    router.refresh();
  } catch (err) {
    if (err.code === "WIP_LIMIT") {
      const force = await confirmDialog({
        title: "WIP-Limit überschreiten?",
        text: `${err.message} Möchten Sie die Aufgabe trotzdem verschieben?`,
        confirmLabel: "Trotzdem verschieben",
      });
      if (force) {
        try {
          await api.patch(`/api/tasks/${taskId}`, { column_id: columnId, force: true });
          router.refresh();
        } catch (forced) {
          toast(forced.message, "error");
        }
      }
      return;
    }
    toast(err.message, "error");
  }
}

function mountProject(root, data, ctx) {
  mountSavedViews(root, "tasks", ctx.query, ctx);
  applyFilters(root);
  updateFilterSummary(root);
  root.querySelector("#task-new")?.addEventListener("click", () => openTaskModal(data, null, { onSaved: () => router.refresh() }));
  root.querySelectorAll("[data-add-task-column]").forEach((button) => {
    button.addEventListener("click", () => openTaskModal(data, null, { columnId: button.dataset.addTaskColumn, onSaved: () => router.refresh() }));
  });
  root.querySelectorAll("[data-quick-add-column]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const columnId = form.getAttribute("data-quick-add-column");
      const input = form.querySelector('input[name="title"]');
      const title = input?.value.trim();
      if (!title) {
        input?.focus();
        return;
      }
      const board = (data.boards || []).find((entry) => (entry.columns || []).some((column) => column.id === columnId));
      if (!board) return;
      const button = form.querySelector('button[type="submit"]');
      if (button) button.disabled = true;
      try {
        await api.post("/api/tasks", { project_id: data.project.id, board_id: board.id, column_id: columnId, title });
        toast("Aufgabe angelegt");
        router.refresh();
      } catch (err) {
        toast(err.message, "error");
      } finally {
        if (button) button.disabled = false;
      }
    });
  });
  root.querySelector("#backlog-more")?.addEventListener("click", (event) => {
    const button = event.currentTarget;
    const rows = [...root.querySelectorAll("[data-backlog-row][data-load-hidden]")].slice(0, 50);
    rows.forEach((row) => row.removeAttribute("data-load-hidden"));
    applyFilters(root);
    const remaining = root.querySelectorAll("[data-backlog-row][data-load-hidden]").length;
    if (!remaining) button.remove();
    else button.textContent = `Weitere Aufgaben laden (${remaining})`;
  });
  root.querySelector("#task-settings")?.addEventListener("click", () => openProjectSettings(data, ctx.refs?.users || [], () => router.refresh()));
  root.querySelector("#task-event-import")?.addEventListener("click", () => openEventImportModal(data, () => router.refresh()));
  root.querySelector("#sprints-new")?.addEventListener("click", () => openSprintModal(data, () => router.refresh()));
  root.querySelector("#sprints-empty-new")?.addEventListener("click", () => openSprintModal(data, () => router.refresh()));
  root.querySelector("#backlog-new-sprint")?.addEventListener("click", () => openSprintModal(data, () => router.refresh()));
  root.querySelector("#backlog-new-task")?.addEventListener("click", () => openTaskModal(data, null, { onSaved: () => router.refresh() }));
  root.querySelector("#backlog-empty-task")?.addEventListener("click", () => openTaskModal(data, null, { onSaved: () => router.refresh() }));
  root.querySelector("#task-board-select")?.addEventListener("change", (event) => {
    location.hash = `#${projectHref(data.project.id, "board", { board: event.target.value })}`;
  });

  const triggerFilter = () => {
    syncTaskFiltersToUrl(root);
    applyFilters(root);
    updateFilterSummary(root);
  };
  root.querySelector("#task-filter-search")?.addEventListener("input", triggerFilter);
  for (const id of ["task-filter-assignee", "task-filter-status", "task-filter-priority", "task-filter-label", "task-filter-sprint", "task-filter-due"]) {
    root.querySelector(`#${id}`)?.addEventListener("change", triggerFilter);
  }
  root.querySelector("#task-filter-mine")?.addEventListener("click", () => {
    const select = root.querySelector("#task-filter-assignee");
    if (!select) return;
    select.value = select.value === (ctx.user?.id || "") ? "" : ctx.user?.id || "";
    triggerFilter();
  });
  root.querySelector("#task-filter-clear")?.addEventListener("click", () => {
    for (const [, selector] of FILTER_FIELDS) {
      const element = root.querySelector(selector);
      if (element) element.value = "";
    }
    triggerFilter();
  });
  root.querySelector("#backlog-sort")?.addEventListener("change", (event) => sortBacklog(root, event.target.value));
  root.querySelectorAll("[data-assign-sprint]").forEach((select) => {
    select.addEventListener("change", async () => {
      try {
        await api.patch(`/api/tasks/${select.dataset.assignSprint}`, { sprint_id: select.value || null });
        toast(select.value ? "Sprint zugewiesen" : "In den Backlog verschoben");
        router.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });
  root.querySelectorAll("[data-sprint-start]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await api.patch(`/api/tasks/sprints/${button.dataset.sprintStart}`, { status: "active" });
        toast("Sprint gestartet");
        router.refresh();
      } catch (err) {
        if (err.code === "SPRINT_ACTIVE") {
          const force = await confirmDialog({ title: "Sprint wechseln?", text: `${err.message} Soll der laufende Sprint abgeschlossen und dieser gestartet werden?`, confirmLabel: "Sprint wechseln" });
          if (force) {
            try {
              await api.patch(`/api/tasks/sprints/${button.dataset.sprintStart}`, { status: "active", force: true });
              router.refresh();
            } catch (forced) {
              toast(forced.message, "error");
            }
          }
        } else {
          toast(err.message, "error");
        }
      }
    });
  });
  root.querySelectorAll("[data-sprint-complete]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await api.patch(`/api/tasks/sprints/${button.dataset.sprintComplete}`, { status: "completed" });
        toast("Sprint abgeschlossen");
        router.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });
  root.querySelectorAll("[data-sprint-delete]").forEach((button) => {
    button.addEventListener("click", async () => {
      const yes = await confirmDialog({ title: "Sprint löschen?", text: "Die Aufgaben bleiben erhalten und wandern zurück in den Backlog.", confirmLabel: "Löschen", danger: true });
      if (!yes) return;
      try {
        await api.del(`/api/tasks/sprints/${button.dataset.sprintDelete}`);
        toast("Sprint gelöscht");
        router.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });

  const allColumns = (data.boards || []).flatMap((board) => (board.columns || []).map((column) => ({ ...column, board_id: board.id })));
  root.querySelectorAll("[data-board-id] [data-task-card][data-task-id]").forEach((card) => {
    card.addEventListener("keydown", async (event) => {
      if (!data.project.can_contribute) return;
      if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      if (event.target !== card) return;
      const taskId = card.dataset.taskId;
      const task = (data.tasks || []).find((entry) => entry.id === taskId);
      if (!task) return;
      const columns = allColumns.filter((column) => column.board_id === task.board_id);
      const index = columns.findIndex((column) => column.id === task.column_id);
      const target = columns[index + (event.key === "ArrowRight" ? 1 : -1)];
      if (!target) return;
      event.preventDefault();
      await moveTask(taskId, target.id);
      const moved = root.querySelector(`[data-board-id] [data-task-id="${CSS.escape(taskId)}"]`);
      moved?.focus();
    });
  });
  let dragged = null;
  root.querySelectorAll("[data-task-card][draggable=true]").forEach((card) => {
    card.addEventListener("dragstart", (event) => {
      dragged = card.dataset.taskId;
      card.classList.add("is-dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", dragged);
    });
    card.addEventListener("dragend", () => {
      dragged = null;
      card.classList.remove("is-dragging");
      root.querySelectorAll("[data-drop-column]").forEach((column) => column.classList.remove("is-drop-target"));
    });
  });
  root.querySelectorAll("[data-drop-column]").forEach((column) => {
    if (!data.project.can_contribute) return;
    column.addEventListener("dragover", (event) => {
      event.preventDefault();
      column.classList.add("is-drop-target");
    });
    column.addEventListener("dragleave", (event) => {
      if (!column.contains(event.relatedTarget)) column.classList.remove("is-drop-target");
    });
    column.addEventListener("drop", (event) => {
      event.preventDefault();
      column.classList.remove("is-drop-target");
      const taskId = dragged || event.dataTransfer.getData("text/plain");
      if (taskId) void moveTask(taskId, column.dataset.dropColumn);
    });
  });
}

page("/tasks", {
  permission: "tasks.view",
  title: "Aufgaben & Projekte",
  refreshOn: ["tasks"],
  async load(ctx) {
    const projectId = ctx.query.get("project");
    if (!projectId) {
      const dash = await api.get("/api/tasks/dashboard");
      return { mode: "overview", dash };
    }
    const data = await api.get(`/api/tasks/projects/${projectId}`);
    return { mode: "project", data, view: ctx.query.get("view") || "board" };
  },
  render(data, ctx) {
    if (data.mode === "overview") return renderOverview(data.dash, ctx);
    return renderProject(data.data, data.view, ctx);
  },
  mount(root, data, ctx) {
    if (data.mode === "overview") {
      root.querySelector("#task-new-project")?.addEventListener("click", () => openProjectModal());
      root.querySelector("#task-empty-project")?.addEventListener("click", () => openProjectModal());
      root.querySelector("#overview-more-tasks")?.addEventListener("click", (event) => {
        root.querySelectorAll("[data-overview-hidden]").forEach((row) => row.classList.remove("hidden"));
        event.currentTarget.remove();
      });
      return;
    }
    mountProject(root, data.data, ctx);
  },
});
