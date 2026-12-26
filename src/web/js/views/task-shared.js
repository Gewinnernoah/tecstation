import { api } from "../api.js";
import { openFormModal } from "../form-modal.js";
import { router } from "../router.js";
import { PROJECT_ROLE_LABELS, RECURRENCE_LABELS, TASK_STATUSES, TASK_STATUS_LABELS } from "../../../shared/domain.js";
import { avatar, badge, comboboxHtml, confirmDialog, esc, fmtDate, fmtDateTime, fmtDur, fmtTime, handleFormError, icon, openModal, PRIORITY, toast } from "../ui.js";

const STATUS_TONES = { backlog: "neutral", planned: "info", in_progress: "warn", review: "purple", test: "info", done: "ok" };
const STATUS = Object.fromEntries(TASK_STATUSES.map((status) => [status, [TASK_STATUS_LABELS[status], STATUS_TONES[status] || "neutral"]]));
const RECURRENCE = RECURRENCE_LABELS;
const ROLE_LABELS = PROJECT_ROLE_LABELS;
const PRIORITY_ORDER = { urgent: 0, high: 1, normal: 2, low: 3 };

function statusBadge(status) {
  const [label, tone] = STATUS[status] || [status || "—", "neutral"];
  return badge(label, tone);
}

function priorityBadge(priority) {
  const [label, tone] = PRIORITY[priority] || PRIORITY.normal;
  return badge(label, tone);
}

function statusLabel(status) {
  return (STATUS[status] || [status])[0];
}

function priorityLabel(priority) {
  return (PRIORITY[priority] || PRIORITY.normal)[0];
}

function taskHref(id) {
  return `/tasks/task/${id}`;
}

function projectHref(projectId, view = "board", extra = {}) {
  const params = new URLSearchParams({ project: projectId, view, ...extra });
  return `/tasks?${params.toString()}`;
}

function dateTimeInput(ts) {
  if (!ts) return "";
  const date = new Date(ts);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dateInput(ts) {
  return dateTimeInput(ts).slice(0, 10);
}

function dueLabel(task) {
  if (!task.due_at) return "";
  if (task.overdue) return `überfällig · ${fmtDate(task.due_at)}`;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = today.getTime() + 86400000;
  if (task.due_at >= today.getTime() && task.due_at < tomorrow) return `heute · ${fmtTime(task.due_at)}`;
  return fmtDate(task.due_at);
}

function tagsOf(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function checker(task) {
  if (!task.checklist_total) return "";
  return `<span class="task-meta-item ${task.checklist_percent === 100 ? "is-ok" : ""}" title="Checkliste">${icon("check", 12)} ${task.checklist_done}/${task.checklist_total}</span>`;
}

function taskCard(task, options = {}) {
  const dragAttrs = options.draggable === false ? "" : ` draggable="true" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" title="Alt+Pfeil links/rechts verschiebt die Aufgabe zwischen Spalten"`;
  const labels = (task.labels || []).slice(0, 4).map((label) => `<span class="task-label" style="--label:${esc(label.color)}">${esc(label.name)}</span>`).join("");
  const meta = [
    task.due_at ? `<span class="task-meta-item ${task.overdue ? "is-overdue" : ""}">${icon("calendar", 12)} ${esc(dueLabel(task))}</span>` : "",
    checker(task),
    task.comment_count ? `<span class="task-meta-item">${icon("mail", 12)} ${task.comment_count}</span>` : "",
    task.dependency_open ? `<span class="task-meta-item is-blocked" title="Blockiert">${icon("lock", 12)} ${task.dependency_open}</span>` : "",
    task.estimate_minutes ? `<span class="task-meta-item">${icon("clock", 12)} ${esc(fmtDur(task.estimate_minutes))}</span>` : "",
  ].join("");
  return `<a class="task-card ${task.status === "done" ? "task-card--done" : ""} ${task.timer_running ? "task-card--running" : ""}"
      href="#${taskHref(task.id)}"${dragAttrs} data-task-card data-task-id="${esc(task.id)}"
      data-assignee="${esc(task.assignee_id || "")}" data-priority="${esc(task.priority)}" data-status="${esc(task.status)}"
      data-labels="${esc((task.labels || []).map((label) => label.id).join(","))}" data-sprint="${esc(task.sprint_id || "")}"
      data-due="${task.due_at || ""}" data-title="${esc(`${task.title} ${task.description || ""} ${tagsOf(task.tags).join(" ")}`.toLowerCase())}">
      <div class="task-card-top">
        <span class="task-priority-dot" style="--priority:${(PRIORITY[task.priority] || PRIORITY.normal)[2]}"></span>
        <span class="task-card-title">${esc(task.title)}</span>
        ${task.parent_id ? icon("layers", 12, "task-subtask-icon") : ""}
      </div>
      ${labels ? `<div class="task-labels">${labels}</div>` : ""}
      <div class="task-card-meta">
        <span class="task-assignee">${task.assignee_name ? avatar(task.assignee_name, task.assignee_color, "avatar--xs", task.assignee_avatar_file) : `<span class="task-unassigned">${icon("users", 12)}</span>`}</span>
        <span class="grow"></span>
        ${meta}
      </div>
    </a>`;
}

function memberOptions(members, selected, includeEmpty = true) {
  return `${includeEmpty ? `<option value="">Nicht zugewiesen</option>` : ""}${members
    .map((member) => `<option value="${esc(member.user_id)}" ${member.user_id === selected ? "selected" : ""}>${esc(member.display_name)}</option>`)
    .join("")}`;
}

function selectOptions(rows, valueKey, labelKey, selected, emptyLabel = "") {
  return `${emptyLabel ? `<option value="">${esc(emptyLabel)}</option>` : ""}${rows
    .map((row) => `<option value="${esc(row[valueKey])}" ${row[valueKey] === selected ? "selected" : ""}>${esc(row[labelKey])}</option>`)
    .join("")}`;
}

function listColumns(projectData) {
  return (projectData.boards || []).flatMap((board) =>
    (board.columns || []).map((column) => ({ ...column, board_id: board.id, board_name: board.name }))
  );
}

function taskModalBody(projectData, task, opts) {
  const project = projectData.project || null;
  const simple = Boolean(opts.simple) || !project;
  const boards = project ? projectData.boards || [] : [];
  const columns = listColumns(projectData);
  const boardId = task?.board_id || opts.boardId || boards.find((board) => board.is_default)?.id || boards[0]?.id || "";
  const columnId = task?.column_id || opts.columnId || columns.find((column) => column.board_id === boardId)?.id || "";
  const labelIds = new Set((task?.labels || []).map((label) => label.id));
  const selectedLabels = new Set(labelIds);
  const events = projectData.events || [];
  const parentOptions = (projectData.tasks || []).filter((entry) => entry.id !== task?.id).slice(0, 500);
  const projects = projectData.projects || [];
  const selectedProject = task?.project_id || opts.projectId || project?.id || "";
  const projectField = opts.projectSelect
    ? `<div class="field"><label for="task-project">Projekt</label><select class="input" id="task-project"><option value="">Ohne Projekt</option>${projects.map((entry) => `<option value="${esc(entry.id)}" ${entry.id === selectedProject ? "selected" : ""}>${esc(entry.name)}</option>`).join("")}</select></div>`
    : "";
  const projectFields = simple
    ? ""
    : `<div class="field"><label>Board</label><select class="input" id="task-board">${selectOptions(boards, "id", "name", boardId)}</select></div>
      <div class="field"><label>Spalte</label><select class="input" id="task-column">${columns.filter((column) => column.board_id === boardId).map((column) => `<option value="${esc(column.id)}" ${column.id === columnId ? "selected" : ""}>${esc(column.name)}</option>`).join("")}</select></div>
      <div class="field"><label>Sprint</label><select class="input" id="task-sprint">${selectOptions(projectData.sprints || [], "id", "name", task?.sprint_id || "", "Backlog")}</select></div>
      <div class="field"><label>Übergeordnete Aufgabe</label><select class="input" id="task-parent">${selectOptions(parentOptions, "id", "title", task?.parent_id || opts.parentId || "", "Keine – Hauptaufgabe")}</select></div>
      <div class="field"><label>Veranstaltung</label><select class="input" id="task-event">${selectOptions(events, "id", "title", task?.event_id || "", "Keine Verknüpfung")}</select></div>`;
  const labelField = simple
    ? ""
    : `<div class="field"><label>Labels</label><div class="task-label-picker">${(projectData.labels || []).map((label) => `<label class="task-label-option" style="--label:${esc(label.color)}"><input type="checkbox" value="${esc(label.id)}" ${selectedLabels.has(label.id) ? "checked" : ""} /> <span>${esc(label.name)}</span></label>`).join("") || `<span class="faint small">Noch keine Labels im Projekt.</span>`}</div></div>`;
  return `<form id="task-form" class="task-form">
    <div class="field"><label>Aufgabe</label><input class="input" id="task-title" value="${esc(task?.title || "")}" placeholder="Was muss erledigt werden?" required /></div>
    ${projectField}
    <div class="field"><label>Beschreibung <span class="faint tiny">Markdown wird unterstützt</span></label>
      <textarea class="input textarea" id="task-description" rows="4" placeholder="Kontext, Akzeptanzkriterien, Links …">${esc(task?.description || "")}</textarea></div>
    <div class="form-grid task-form-grid">
      ${projectFields}
      <div class="field"><label for="task-assignee-search">Verantwortlich</label>${comboboxHtml({ id: "task-assignee", value: task?.assignee_id || "", allowEmpty: true, options: (projectData.members || []).map((member) => ({ id: member.user_id || member.id, label: member.display_name, sub: member.username ? `@${member.username}` : "" })), placeholder: "Person suchen – Name eintippen …", emptyHint: "Bitte Namen eingeben. Leer lassen = nicht zugewiesen." })}</div>
      <div class="field"><label>Priorität</label><select class="input" id="task-priority">${Object.entries(PRIORITY).map(([key, value]) => `<option value="${key}" ${(task?.priority || "normal") === key ? "selected" : ""}>${value[0]}</option>`).join("")}</select></div>
      <div class="field"><label>Fällig</label><input class="input" type="datetime-local" id="task-due" value="${esc(dateTimeInput(task?.due_at))}" /></div>
      ${simple ? "" : `<div class="field"><label>Start</label><input class="input" type="datetime-local" id="task-start" value="${esc(dateTimeInput(task?.start_at))}" /></div>
      <div class="field"><label>Geschätzter Aufwand (Min.)</label><input class="input" type="number" min="0" step="5" id="task-estimate" value="${task?.estimate_minutes || 0}" /></div>
      <div class="field"><label>Kategorie</label><input class="input" id="task-category" value="${esc(task?.category || "")}" placeholder="z. B. Backend, Orga" /></div>`}
      <div class="field"><label>Wiederholung</label><select class="input" id="task-recurrence">${Object.entries(RECURRENCE).map(([key, label]) => `<option value="${key}" ${(task?.recurrence || "none") === key ? "selected" : ""}>${label}</option>`).join("")}</select></div>
    </div>
    <div class="field"><label>Tags <span class="faint tiny">kommagetrennt</span></label><input class="input" id="task-tags" value="${esc(tagsOf(task?.tags).join(", "))}" placeholder="backend, dringend" /></div>
    ${labelField}
    ${task ? "" : `<div class="field"><label>Checkliste <span class="faint tiny">eine Zeile pro Punkt</span></label><textarea class="input textarea" id="task-checklist" rows="3" placeholder="Datenbank anlegen\nAPI schreiben\nTests"></textarea></div>`}
    <div id="task-form-error" class="auth-error hidden"></div>
  </form>`;
}

function openTaskModal(projectData, task = null, opts = {}) {
  const save = async (payload) => {
    if (task) await api.patch(`/api/tasks/${task.id}`, payload);
    else await api.post("/api/tasks", payload);
  };
  return openFormModal({
    title: task ? "Aufgabe bearbeiten" : "Neue Aufgabe",
    size: "wide",
    body: taskModalBody(projectData, task, opts),
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="task-save">${task ? "Speichern" : "Aufgabe anlegen"}</button>`,
    submitId: "task-save",
    errorBox: "#task-form-error",
    validate: ({ root }) => (root.querySelector("#task-title").value.trim() ? null : "Bitte einen Titel eingeben."),
    onSubmit: async ({ root }) => {
      const project = projectData.project || null;
      const simple = Boolean(opts.simple) || !project;
      const projectId = opts.projectSelect ? root.querySelector("#task-project")?.value || null : project?.id || null;
      const payload = {
        project_id: projectId,
        title: root.querySelector("#task-title").value.trim(),
        description: root.querySelector("#task-description").value.trim(),
        assignee_id: root.querySelector("#task-assignee").value || null,
        priority: root.querySelector("#task-priority").value,
        due_at: root.querySelector("#task-due").value || null,
        recurrence: root.querySelector("#task-recurrence").value,
        tags: root.querySelector("#task-tags").value.split(",").map((tag) => tag.trim()).filter(Boolean),
        ...(simple ? {} : {
          start_at: root.querySelector("#task-start").value || null,
          estimate_minutes: Number(root.querySelector("#task-estimate").value) || 0,
          category: root.querySelector("#task-category").value.trim(),
          board_id: root.querySelector("#task-board").value,
          column_id: root.querySelector("#task-column").value,
          sprint_id: root.querySelector("#task-sprint").value || null,
          parent_id: root.querySelector("#task-parent").value || null,
          event_id: root.querySelector("#task-event").value || null,
          label_ids: [...root.querySelectorAll(".task-label-picker input:checked")].map((input) => input.value),
        }),
        ...(task ? { updated_at: task.updated_at } : {}),
      };
      if (!task) {
        payload.checklist = (root.querySelector("#task-checklist")?.value || "").split("\n").map((line) => line.trim()).filter(Boolean);
      }
      try {
        await save(payload);
        return payload;
      } catch (err) {
        if (err.code !== "WIP_LIMIT") throw err;
        const force = await confirmDialog({
          title: "WIP-Limit überschreiten?",
          text: `${err.message} Möchten Sie die Aufgabe trotzdem verschieben?`,
          confirmLabel: "Trotzdem verschieben",
        });
        if (!force) return false;
        payload.force = true;
        await save(payload);
        return payload;
      }
    },
    onSuccess: () => {
      toast(task ? "Aufgabe gespeichert" : "Aufgabe angelegt");
    },
    refresh: opts.onSaved || (() => router.refresh()),
    onMount: ({ root }) => {
      const board = root.querySelector("#task-board");
      const column = root.querySelector("#task-column");
      if (board && column) {
        const columns = listColumns(projectData);
        const refreshColumns = () => {
          const selectedBoard = board.value;
          const rows = columns.filter((entry) => entry.board_id === selectedBoard);
          column.innerHTML = rows.map((entry) => `<option value="${esc(entry.id)}">${esc(entry.name)}</option>`).join("");
        };
        board.addEventListener("change", refreshColumns);
        if (!task?.column_id && opts.columnId) column.value = opts.columnId;
      }
    },
  });
}

function openProjectModal(onSaved) {
  return openFormModal({
    title: "Neues Projekt",
    body: `<form id="project-form" class="col" style="gap:12px">
      <div class="field"><label>Name</label><input class="input" id="project-name" placeholder="z. B. Schulhomepage" required /></div>
      <div class="form-grid">
        <div class="field"><label>Schlüssel</label><input class="input" id="project-key" placeholder="WEB" maxlength="8" /></div>
        <div class="field"><label>Farbe</label><input class="input input--color" type="color" id="project-color" value="#1f5c43" /></div>
      </div>
      <div class="field"><label>Beschreibung</label><textarea class="input textarea" id="project-description" rows="3" placeholder="Worum geht es in diesem Projekt?"></textarea></div>
      <div class="field"><label>Sichtbarkeit</label><select class="input" id="project-visibility"><option value="members">Nur Mitglieder</option><option value="public">Für alle sichtbar</option></select></div>
      <div id="project-form-error" class="auth-error hidden"></div>
    </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="project-save">Projekt anlegen</button>`,
    submitId: "project-save",
    errorBox: "#project-form-error",
    validate: ({ root }) => (root.querySelector("#project-name").value.trim() ? null : "Bitte einen Projektnamen eingeben."),
    onSubmit: ({ root }) => api.post("/api/tasks/projects", {
      name: root.querySelector("#project-name").value.trim(),
      key: root.querySelector("#project-key").value.trim(),
      color: root.querySelector("#project-color").value,
      description: root.querySelector("#project-description").value.trim(),
      visibility: root.querySelector("#project-visibility").value,
    }),
    onSuccess: (result) => {
      toast("Projekt angelegt");
      if (onSaved) onSaved(result.id);
      else location.hash = `#${projectHref(result.id)}`;
    },
  });
}

function openSprintModal(projectData, onSaved) {
  const today = new Date();
  const end = new Date(today.getTime() + 14 * 86400000);
  return openFormModal({
    title: "Neuer Sprint",
    body: `<form class="col" style="gap:12px">
      <div class="field"><label>Name</label><input class="input" id="sprint-name" placeholder="Sprint 1" required /></div>
      <div class="field"><label>Sprintziel</label><textarea class="input textarea" id="sprint-goal" rows="3" placeholder="Was soll am Ende des Sprints erreicht sein?"></textarea></div>
      <div class="form-grid">
        <div class="field"><label>Start</label><input class="input" type="date" id="sprint-start" value="${dateInput(today)}" /></div>
        <div class="field"><label>Ende</label><input class="input" type="date" id="sprint-end" value="${dateInput(end)}" /></div>
      </div>
      <div id="sprint-form-error" class="auth-error hidden"></div>
    </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="sprint-save">Sprint anlegen</button>`,
    submitId: "sprint-save",
    errorBox: "#sprint-form-error",
    validate: ({ root }) => (root.querySelector("#sprint-name").value.trim() ? null : "Bitte einen Sprintnamen eingeben."),
    onSubmit: ({ root }) => api.post(`/api/tasks/projects/${projectData.project.id}/sprints`, {
      name: root.querySelector("#sprint-name").value.trim(),
      goal: root.querySelector("#sprint-goal").value.trim(),
      starts_at: root.querySelector("#sprint-start").value || null,
      ends_at: root.querySelector("#sprint-end").value || null,
    }),
    onSuccess: () => {
      toast("Sprint angelegt");
    },
    refresh: onSaved || (() => router.refresh()),
  });
}

function settingsTabs() {
  return `<div class="task-settings-tabs">
    <button class="task-settings-tab is-active" data-ps-tab="general">Allgemein</button>
    <button class="task-settings-tab" data-ps-tab="members">Mitglieder</button>
    <button class="task-settings-tab" data-ps-tab="labels">Labels</button>
    <button class="task-settings-tab" data-ps-tab="boards">Boards & Spalten</button>
    <button class="task-settings-tab" data-ps-tab="templates">Vorlagen</button>
  </div>`;
}

function openProjectSettings(data, people = [], onChanged) {
  const { project, members, labels, boards, templates } = data;
  const body = `<div class="task-settings">
    ${settingsTabs()}
    <div class="task-settings-panel" data-ps-panel="general">
      <div class="form-grid">
        <div class="field"><label>Name</label><input class="input" id="ps-name" value="${esc(project.name)}" /></div>
        <div class="field"><label>Farbe</label><input class="input input--color" type="color" id="ps-color" value="${esc(project.color || "#1f5c43")}" /></div>
      </div>
      <div class="field"><label>Beschreibung</label><textarea class="input textarea" id="ps-description" rows="3">${esc(project.description || "")}</textarea></div>
      <div class="field"><label>Sichtbarkeit</label><select class="input" id="ps-visibility"><option value="members" ${project.visibility !== "public" ? "selected" : ""}>Nur Mitglieder</option><option value="public" ${project.visibility === "public" ? "selected" : ""}>Für alle sichtbar</option></select></div>
      <button class="btn btn--primary" id="ps-save">Projekt speichern</button>
    </div>
    <div class="task-settings-panel hidden" data-ps-panel="members">
      <div class="task-settings-list">${members.map((member) => `<div class="task-settings-row">
        <div class="row" style="gap:8px">${avatar(member.display_name, member.avatar_color, "avatar--xs", member.avatar_file)}<div><b>${esc(member.display_name)}</b><div class="faint tiny">@${esc(member.username)}</div></div></div>
        <div class="row" style="gap:6px"><select class="input input--sm" data-member-role="${esc(member.user_id)}">${Object.entries(ROLE_LABELS).map(([key, label]) => `<option value="${key}" ${member.role === key ? "selected" : ""}>${label}</option>`).join("")}</select><button class="icon-btn" data-member-remove="${esc(member.user_id)}" title="Entfernen">${icon("x", 14)}</button></div>
      </div>`).join("")}</div>
      <div class="task-settings-add">
        ${comboboxHtml({ id: "ps-member-user", options: people.map((person) => ({ id: person.id, label: person.display_name, sub: `@${person.username}` })), placeholder: "Person suchen – Name eintippen …", emptyHint: "Bitte Namen eingeben, um passende Personen zu sehen." })}
        <select class="input" id="ps-member-role">${Object.entries(ROLE_LABELS).map(([key, label]) => `<option value="${key}">${label}</option>`).join("")}</select>
        <button class="btn btn--soft" id="ps-member-add">Hinzufügen</button>
      </div>
    </div>
    <div class="task-settings-panel hidden" data-ps-panel="labels">
      <div class="task-settings-list">${labels.map((label) => `<div class="task-settings-row"><span class="task-label" style="--label:${esc(label.color)}">${esc(label.name)}</span><button class="icon-btn" data-label-remove="${esc(label.id)}">${icon("trash", 14)}</button></div>`).join("") || `<p class="faint small">Noch keine Labels.</p>`}</div>
      <div class="task-settings-add">
        <input class="input" id="ps-label-name" placeholder="Neues Label" />
        <input class="input input--color" type="color" id="ps-label-color" value="#35678a" />
        <button class="btn btn--soft" id="ps-label-add">Hinzufügen</button>
      </div>
    </div>
    <div class="task-settings-panel hidden" data-ps-panel="boards">
      ${boards.map((board) => `<div class="task-settings-board">
        <div class="row between"><b>${esc(board.name)}</b><span class="faint tiny">${board.columns.length} Spalten</span></div>
        <div class="task-settings-columns">${board.columns.map((column) => `<div class="task-settings-column">
          <span class="task-column-dot" style="--color:${esc(column.color)}"></span>
          <span class="grow">${esc(column.name)}</span>
          <span class="faint tiny">${esc(STATUS[column.category]?.[0] || column.category)}${column.wip_limit ? ` · WIP ${column.wip_limit}` : ""}</span>
          <button class="icon-btn" data-column-remove="${esc(column.id)}" title="Spalte löschen">${icon("x", 13)}</button>
        </div>`).join("")}</div>
        <div class="task-settings-add">
          <input class="input" placeholder="Neue Spalte" data-new-column-name="${esc(board.id)}" />
          <select class="input" data-new-column-category="${esc(board.id)}">${Object.entries(STATUS).map(([key, value]) => `<option value="${key}">${value[0]}</option>`).join("")}</select>
          <input class="input input--wip" type="number" min="1" max="99" placeholder="WIP" data-new-column-wip="${esc(board.id)}" />
          <button class="btn btn--sm btn--soft" data-add-column="${esc(board.id)}">${icon("plus", 13)}</button>
        </div>
      </div>`).join("")}
      <div class="task-settings-add"><input class="input" id="ps-board-name" placeholder="Neues Board" /><button class="btn btn--soft" id="ps-board-add">Board hinzufügen</button></div>
    </div>
    <div class="task-settings-panel hidden" data-ps-panel="templates">
      <p class="faint small">Vorlagen übernehmen Titel, Beschreibung, Priorität, Aufwand, Labels und Checklisten. Sie sind ideal für wiederkehrende Projektabläufe.</p>
      <div class="task-settings-list">${templates.map((template) => `<div class="task-settings-row"><div><b>${esc(template.name)}</b><div class="faint tiny">${template.task_count} Aufgaben</div></div><div class="row" style="gap:5px"><button class="btn btn--sm btn--soft" data-template-apply="${esc(template.id)}">Anwenden</button><button class="icon-btn" data-template-remove="${esc(template.id)}">${icon("trash", 14)}</button></div></div>`).join("") || `<p class="faint small">Noch keine Vorlagen gespeichert.</p>`}</div>
      <div class="task-settings-add"><input class="input" id="ps-template-name" placeholder="Name der Vorlage" /><button class="btn btn--soft" id="ps-template-create">Aktuelle Aufgaben speichern</button></div>
      <div class="divider"></div>
      <div class="row between"><div><b class="danger-text">Projekt löschen</b><div class="faint tiny">Alle Aufgaben, Boards, Sprints und Dateiverknüpfungen werden entfernt.</div></div><button class="btn btn--danger btn--sm" id="ps-project-delete">Projekt löschen</button></div>
    </div>
  </div>`;
  const { modal, close } = openModal({
    title: `Projekteinstellungen · ${project.name}`,
    size: "wide",
    body,
    footer: `<button class="btn" data-close>Schließen</button>`,
    onMount: (element) => {
      element.querySelectorAll("[data-ps-tab]").forEach((button) => {
        button.addEventListener("click", () => {
          element.querySelectorAll("[data-ps-tab]").forEach((entry) => entry.classList.toggle("is-active", entry === button));
          element.querySelectorAll("[data-ps-panel]").forEach((panel) => panel.classList.toggle("hidden", panel.dataset.psPanel !== button.dataset.psTab));
        });
      });
      const refresh = () => {
        close();
        onChanged?.();
        router.refresh();
      };
      element.querySelector("#ps-save")?.addEventListener("click", async () => {
        try {
          await api.patch(`/api/tasks/projects/${project.id}`, {
            name: element.querySelector("#ps-name").value.trim(),
            description: element.querySelector("#ps-description").value.trim(),
            color: element.querySelector("#ps-color").value,
            visibility: element.querySelector("#ps-visibility").value,
            updated_at: project.updated_at,
          });
          toast("Projekt gespeichert");
          refresh();
        } catch (err) {
          await handleFormError(err, { close, refresh: () => { onChanged?.(); router.refresh(); } });
        }
      });
      element.querySelector("#ps-member-add")?.addEventListener("click", async () => {
        try {
          await api.post(`/api/tasks/projects/${project.id}/members`, {
            user_id: element.querySelector("#ps-member-user").value,
            role: element.querySelector("#ps-member-role").value,
          });
          toast("Mitglied hinzugefügt");
          refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
      element.querySelectorAll("[data-member-role]").forEach((select) => {
        select.addEventListener("change", async () => {
          try {
            await api.patch(`/api/tasks/projects/${project.id}/members/${select.dataset.memberRole}`, { role: select.value });
            toast("Rolle aktualisiert");
            refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
      element.querySelectorAll("[data-member-remove]").forEach((button) => {
        button.addEventListener("click", async () => {
          try {
            await api.del(`/api/tasks/projects/${project.id}/members/${button.dataset.memberRemove}`);
            toast("Mitglied entfernt");
            refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
      element.querySelector("#ps-label-add")?.addEventListener("click", async () => {
        try {
          await api.post(`/api/tasks/projects/${project.id}/labels`, {
            name: element.querySelector("#ps-label-name").value.trim(),
            color: element.querySelector("#ps-label-color").value,
          });
          toast("Label angelegt");
          refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
      element.querySelectorAll("[data-label-remove]").forEach((button) => {
        button.addEventListener("click", async () => {
          try {
            await api.del(`/api/tasks/labels/${button.dataset.labelRemove}`);
            toast("Label entfernt");
            refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
      element.querySelector("#ps-board-add")?.addEventListener("click", async () => {
        try {
          await api.post(`/api/tasks/projects/${project.id}/boards`, { name: element.querySelector("#ps-board-name").value.trim() });
          toast("Board angelegt");
          refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
      element.querySelectorAll("[data-add-column]").forEach((button) => {
        button.addEventListener("click", async () => {
          const boardId = button.dataset.addColumn;
          try {
            await api.post(`/api/tasks/boards/${boardId}/columns`, {
              name: element.querySelector(`[data-new-column-name="${boardId}"]`).value.trim(),
              category: element.querySelector(`[data-new-column-category="${boardId}"]`).value,
              wip_limit: element.querySelector(`[data-new-column-wip="${boardId}"]`).value || null,
            });
            toast("Spalte angelegt");
            refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
      element.querySelectorAll("[data-column-remove]").forEach((button) => {
        button.addEventListener("click", async () => {
          try {
            await api.del(`/api/tasks/columns/${button.dataset.columnRemove}`);
            toast("Spalte entfernt");
            refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
      element.querySelector("#ps-template-create")?.addEventListener("click", async () => {
        try {
          await api.post(`/api/tasks/projects/${project.id}/templates`, { name: element.querySelector("#ps-template-name").value.trim() });
          toast("Vorlage gespeichert");
          refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
      element.querySelectorAll("[data-template-apply]").forEach((button) => {
        button.addEventListener("click", async () => {
          try {
            const result = await api.post(`/api/tasks/templates/${button.dataset.templateApply}/apply`, { project_id: project.id });
            toast(`${result.count} Aufgaben aus Vorlage angelegt`);
            refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
      element.querySelectorAll("[data-template-remove]").forEach((button) => {
        button.addEventListener("click", async () => {
          try {
            await api.del(`/api/tasks/templates/${button.dataset.templateRemove}`);
            toast("Vorlage entfernt");
            refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
      element.querySelector("#ps-project-delete")?.addEventListener("click", async () => {
        const yes = await confirmDialog({
          title: "Projekt wirklich löschen?",
          text: `„${project.name}“ und alle enthaltenen Aufgaben werden dauerhaft entfernt.`,
          confirmLabel: "Projekt löschen",
          danger: true,
        });
        if (!yes) return;
        try {
          await api.del(`/api/tasks/projects/${project.id}`);
          toast("Projekt gelöscht");
          close();
          location.hash = "#/tasks";
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
  return { modal, close };
}

function openEventImportModal(data, onChanged) {
  const events = data.events || [];
  if (!events.length) {
    toast("Keine Veranstaltungen verfügbar.", "warn");
    return;
  }
  return openFormModal({
    title: "Aufgaben aus Veranstaltung übernehmen",
    body: `<p class="muted small">Die Aufgaben der Veranstaltung werden als verknüpfte Projektaufgaben angelegt. Bereits übernommene Aufgaben werden übersprungen.</p>
      <div class="field"><label>Veranstaltung</label><select class="input" id="import-event">${events.map((event) => `<option value="${esc(event.id)}">${esc(event.title)} · ${esc(fmtDate(event.starts_at))}</option>`).join("")}</select></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="import-event-save">Aufgaben übernehmen</button>`,
    submitId: "import-event-save",
    errorBox: false,
    onSubmit: ({ root }) => api.post(`/api/tasks/projects/${data.project.id}/import-event`, {
      event_id: root.querySelector("#import-event").value,
    }),
    onSuccess: (result) => {
      toast(`${result.count} Aufgaben übernommen`);
    },
    refresh: onChanged || (() => router.refresh()),
  });
}

export {
  PRIORITY,
  PRIORITY_ORDER,
  RECURRENCE,
  ROLE_LABELS,
  STATUS,
  dateInput,
  dateTimeInput,
  dueLabel,
  listColumns,
  memberOptions,
  openEventImportModal,
  openProjectModal,
  openProjectSettings,
  openSprintModal,
  openTaskModal,
  priorityBadge,
  priorityLabel,
  projectHref,
  selectOptions,
  statusBadge,
  statusLabel,
  tagsOf,
  taskCard,
  taskHref,
};
