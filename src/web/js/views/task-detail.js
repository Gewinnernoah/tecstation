import { api } from "../api.js";
import { page, router } from "../router.js";
import { avatar, badge, bytes, confirmDialog, esc, fmtDate, fmtDateTime, fmtDur, fmtTime, icon, openModal, parseMarkdown, timeAgo, toast } from "../ui.js";
import { TASK_STATUSES } from "../../../shared/domain.js";
import { dateTimeInput, openTaskModal, priorityBadge, projectHref, statusBadge, statusLabel, taskHref } from "./task-shared.js";

function projectDataFor(task, projectTasks) {
  return {
    project: task.project || null,
    boards: task.boards || [],
    sprints: task.sprints || [],
    members: task.members || [],
    labels: task.labels_all || [],
    tasks: projectTasks || [],
    events: task.events || [],
  };
}

function commentBody(text) {
  return esc(text)
    .replace(/(^|\s)@([a-zA-Z0-9._-]{2,40})/g, '$1<span class="task-mention">@$2</span>')
    .replace(/\n/g, "<br>");
}

function timerText(task) {
  if (!task.timer_running) return "";
  const minutes = Math.max(0, Math.round((Date.now() - task.timer_started_at) / 60000));
  return `${minutes} Min. laufend`;
}

function renderChecklist(task) {
  return `<div class="card task-detail-card">
    <div class="card-head">${icon("check", 17)}<h3>Checkliste</h3><span class="grow"></span><span class="faint tiny">${task.checklist_done}/${task.checklist_total} · ${task.checklist_percent}%</span></div>
    <div class="card-body">
      ${task.checklist_total ? `<div class="task-progress task-progress--check">${`<span style="width:${task.checklist_percent}%;background:var(--accent)"></span>`}</div>` : ""}
      <div class="task-checklist">${task.checklist.length ? task.checklist.map((item) => `<div class="task-check-row ${item.done ? "is-done" : ""}">
        <input type="checkbox" data-check-id="${esc(item.id)}" ${item.done ? "checked" : ""} ${task.can_edit ? "" : "disabled"} />
        <span class="grow">${esc(item.label)}</span>
        ${task.can_edit ? `<button class="icon-btn" data-check-remove="${esc(item.id)}" title="Entfernen">${icon("x", 13)}</button>` : ""}
      </div>`).join("") : `<p class="faint small">Noch keine Checklistenpunkte.</p>`}</div>
      ${task.can_edit ? `<form class="task-inline-form" id="check-add-form"><input class="input input--sm" id="check-new" placeholder="Neuer Punkt" /><button class="btn btn--sm btn--soft" type="submit">${icon("plus", 13)}</button></form>` : ""}
    </div>
  </div>`;
}

function renderDependencies(task, projectTasks) {
  const existing = new Set((task.dependencies || []).map((dependency) => dependency.id));
  const options = (projectTasks || []).filter((entry) => entry.id !== task.id && !existing.has(entry.id) && (entry.project_id || null) === (task.project_id || null));
  return `<div class="card task-detail-card">
    <div class="card-head">${icon("lock", 17)}<h3>Abhängigkeiten</h3><span class="grow"></span><span class="faint tiny">${task.dependencies.length} blockierend</span></div>
    <div class="card-body">
      <div class="task-dependency-list">${task.dependencies.length ? task.dependencies.map((dependency) => `<div class="task-dependency-row"><span class="task-dependency-icon ${dependency.status === "done" ? "is-done" : ""}">${icon(dependency.status === "done" ? "check" : "lock", 13)}</span><a class="grow" href="#${taskHref(dependency.id)}">${esc(dependency.title)}</a>${badge(statusLabel(dependency.status), dependency.status === "done" ? "ok" : "warn")}${task.can_edit ? `<button class="icon-btn" data-dep-remove="${esc(dependency.id)}">${icon("x", 12)}</button>` : ""}</div>`).join("") : `<p class="faint small">Keine Abhängigkeiten. Diese Aufgabe kann sofort bearbeitet werden.</p>`}</div>
      ${task.can_edit && options.length ? `<form class="task-inline-form" id="dep-add-form"><select class="input input--sm" id="dep-new"><option value="">Aufgabe auswählen…</option>${options.map((entry) => `<option value="${esc(entry.id)}">${esc(entry.title)}</option>`).join("")}</select><button class="btn btn--sm btn--soft" type="submit">${icon("plus", 13)}</button></form>` : ""}
      ${task.dependents.length ? `<div class="section-title">Blockiert folgende Aufgaben</div>${task.dependents.map((dependent) => `<a class="task-dependency-row" href="#${taskHref(dependent.id)}">${icon("arrow-right", 13)}<span class="grow">${esc(dependent.title)}</span>${badge(statusLabel(dependent.status), dependent.status === "done" ? "ok" : "neutral")}</a>`).join("")}` : ""}
    </div>
  </div>`;
}

function renderChildren(task) {
  return `<div class="card task-detail-card">
    <div class="card-head">${icon("layers", 17)}<h3>Unteraufgaben</h3><span class="grow"></span>${task.can_edit ? `<button class="btn btn--sm btn--ghost" id="add-child-task">${icon("plus", 13)} Unteraufgabe</button>` : ""}</div>
    <div class="card-body">${task.children.length ? task.children.map((child) => `<a class="task-dependency-row" href="#${taskHref(child.id)}"><span class="task-priority-dot" style="--priority:var(--priority-normal)"></span><span class="grow">${esc(child.title)}</span>${badge(statusLabel(child.status), child.status === "done" ? "ok" : "neutral")}</a>`).join("") : `<p class="faint small">Noch keine Unteraufgaben.</p>`}</div>
  </div>`;
}

function renderComments(task) {
  return `<div class="card task-detail-card">
    <div class="card-head">${icon("mail", 17)}<h3>Diskussion</h3><span class="grow"></span><span class="faint tiny">${task.comments.length} Kommentare</span></div>
    <div class="card-body">
      <div class="task-comments">${task.comments.length ? task.comments.map((comment) => `<div class="task-comment"><div class="task-comment-head">${avatar(comment.author_name || "System", comment.avatar_color, "avatar--xs", comment.author_avatar_file)}<b>${esc(comment.author_name || "System")}</b><span class="faint tiny">${esc(timeAgo(comment.created_at))}</span><span class="grow"></span>${comment.author_id === task.created_by || task.can_manage ? `<button class="icon-btn" data-comment-remove="${esc(comment.id)}">${icon("x", 12)}</button>` : ""}</div><div class="task-comment-body">${commentBody(comment.body)}</div></div>`).join("") : `<p class="faint small">Noch keine Kommentare. Starten Sie die Diskussion.</p>`}</div>
      ${task.can_edit ? `<form id="comment-form" class="task-comment-form"><textarea class="input textarea" id="comment-text" rows="3" placeholder="Kommentar schreiben … @username erwähnt Kolleginnen und Kollegen"></textarea><div class="row between"><span class="faint tiny">Enter sendet nicht – klicken Sie auf Senden.</span><button class="btn btn--sm btn--primary" type="submit">${icon("send", 13)} Senden</button></div></form>` : ""}
    </div>
  </div>`;
}

function renderAttachments(task) {
  return `<div class="card task-detail-card">
    <div class="card-head">${icon("file", 17)}<h3>Anhänge</h3><span class="grow"></span>${task.can_edit ? `<label class="btn btn--sm btn--ghost task-upload-label">${icon("upload", 13)} Datei<input type="file" id="task-file-input" multiple hidden /></label>` : ""}</div>
    <div class="card-body"><div class="task-attachments">${task.attachments.length ? task.attachments.map((attachment) => `<div class="task-attachment"><span class="task-attachment-icon">${icon(attachment.mime?.startsWith("image/") ? "image" : "file", 16)}</span><a class="grow" href="/files/${esc(attachment.file)}" target="_blank" rel="noopener">${esc(attachment.name || "Datei")}</a><span class="faint tiny">${bytes(attachment.size)}</span>${task.can_edit ? `<button class="icon-btn" data-attachment-remove="${esc(attachment.id)}">${icon("x", 12)}</button>` : ""}</div>`).join("") : `<p class="faint small">Noch keine Dateien. PDFs, Office-Dokumente, ZIPs und Bilder sind erlaubt.</p>`}</div></div>
  </div>`;
}

function renderDetail(task, projectTasks, ctx) {
  const project = task.project || null;
  const standalone = !project;
  const columns = (task.columns || []).filter((column) => column.board_id === task.board_id);
  const sprints = (task.sprints || []).filter((sprint) => sprint.status !== "completed");
  const statusControl = standalone
    ? (task.can_edit
        ? `<select class="input input--sm" id="detail-status">${TASK_STATUSES.map((status) => `<option value="${status}" ${status === task.status ? "selected" : ""}>${esc(statusLabel(status))}</option>`).join("")}</select>`
        : statusBadge(task.status))
    : (task.can_edit
        ? `<select class="input input--sm" id="detail-column">${columns.map((column) => `<option value="${esc(column.id)}" ${column.id === task.column_id ? "selected" : ""}>${esc(column.name)}</option>`).join("")}</select>`
        : statusBadge(task.status));
  return `<div class="page task-detail-page">
    <div class="task-detail-top">
      <a class="page-back" href="#${project ? projectHref(project.id, "board", { board: task.board_id }) : "/tasks"}">${icon("arrow-left", 14)} ${esc(project ? project.name : "Aufgaben")}</a>
      ${project ? `<span class="task-project-key" style="--project:${esc(project.color)}">${esc(project.key)}</span>` : `<span class="chip">Ohne Projekt</span>`}
    </div>
    <div class="task-detail-head">
      <div class="task-detail-title">
        <div class="row" style="gap:7px;flex-wrap:wrap">${statusBadge(task.status)}${priorityBadge(task.priority)}${task.overdue ? badge("Überfällig", "crit") : ""}${task.timer_running ? badge("Timer läuft", "info") : ""}</div>
        <h1>${esc(task.title)}</h1>
        <div class="task-detail-meta">Erstellt von <b>${esc(task.creator_name || "—")}</b> · ${esc(fmtDateTime(task.created_at))}${task.parent_title ? ` · Unteraufgabe von <a href="#${taskHref(task.parent_id)}">${esc(task.parent_title)}</a>` : ""}</div>
      </div>
      <div class="page-actions">
        ${task.can_edit ? `<button class="btn btn--soft" id="task-edit">${icon("edit", 15)} Bearbeiten</button>` : ""}
        ${task.can_edit ? `<button class="btn" id="task-duplicate">${icon("layers", 15)} Duplizieren</button>` : ""}
        ${task.can_edit ? `<button class="btn btn--danger" id="task-delete">${icon("trash", 15)} Löschen</button>` : ""}
      </div>
    </div>

    <div class="task-detail-grid">
      <div class="task-detail-main">
        <div class="card task-detail-card">
          <div class="card-head">${icon("file", 17)}<h3>Beschreibung</h3></div>
          <div class="card-body task-markdown">${task.description ? parseMarkdown(task.description) : `<p class="faint">Keine Beschreibung hinterlegt.</p>`}</div>
        </div>
        ${renderChecklist(task)}
        ${renderDependencies(task, projectTasks)}
        ${renderChildren(task)}
        ${renderComments(task)}
        ${renderAttachments(task)}
      </div>
      <aside class="task-detail-side">
        <div class="card task-detail-card">
          <div class="card-head">${icon("settings", 17)}<h3>Details</h3></div>
          <div class="card-body task-side-fields">
            <div class="field"><label>Status</label>${statusControl}</div>
            ${standalone ? "" : `<div class="field"><label>Sprint</label>${task.can_edit ? `<select class="input input--sm" id="detail-sprint"><option value="">Backlog</option>${sprints.map((sprint) => `<option value="${esc(sprint.id)}" ${sprint.id === task.sprint_id ? "selected" : ""}>${esc(sprint.name)}</option>`).join("")}</select>` : `<span>${esc(task.sprint_name || "Backlog")}</span>`}</div>`}
            <div class="task-side-row"><span>Verantwortlich</span><b>${task.assignee_name ? `${avatar(task.assignee_name, task.assignee_color, "avatar--xs", task.assignee_avatar_file)} ${esc(task.assignee_name)}` : "Nicht zugewiesen"}</b></div>
            <div class="task-side-row"><span>Fällig</span><b class="${task.overdue ? "danger-text" : ""}">${task.due_at ? esc(fmtDateTime(task.due_at)) : "—"}</b></div>
            <div class="task-side-row"><span>Start</span><b>${task.start_at ? esc(fmtDateTime(task.start_at)) : "—"}</b></div>
            <div class="task-side-row"><span>Geschätzt</span><b>${task.estimate_minutes ? esc(fmtDur(task.estimate_minutes)) : "—"}</b></div>
            <div class="task-side-row"><span>Erfasst</span><b>${task.spent_minutes ? esc(fmtDur(task.spent_minutes)) : "—"}</b></div>
            <div class="task-side-row"><span>Kategorie</span><b>${esc(task.category || "—")}</b></div>
            <div class="task-side-row"><span>Wiederholung</span><b>${esc(({ none: "Keine", daily: "Täglich", weekly: "Wöchentlich", biweekly: "Alle 2 Wochen", monthly: "Monatlich" })[task.recurrence] || task.recurrence || "Keine")}</b></div>
            ${task.event_title ? `<div class="task-side-row"><span>Veranstaltung</span>${ctx.has("events.view") && ctx.has("plugin.events.use") ? `<a href="#/events/${esc(task.event_id)}">${esc(task.event_title)}</a>` : `<span>${esc(task.event_title)}</span>`}</div>` : ""}
            ${task.parent_title ? `<div class="task-side-row"><span>Hauptaufgabe</span><a href="#${taskHref(task.parent_id)}">${esc(task.parent_title)}</a></div>` : ""}
          </div>
        </div>

        <div class="card task-detail-card">
          <div class="card-head">${icon("clock", 17)}<h3>Zeiterfassung</h3></div>
          <div class="card-body">
            <div class="task-timer"><div><b>${task.spent_minutes ? fmtDur(task.spent_minutes) : "0 Min."}</b><span class="faint tiny"> erfasst${task.estimate_minutes ? ` von ${fmtDur(task.estimate_minutes)}` : ""}</span></div>${task.can_edit ? (task.timer_running ? `<button class="btn btn--sm btn--danger" id="timer-stop">${icon("pause", 13)} Stopp ${timerText(task)}</button>` : `<button class="btn btn--sm btn--primary" id="timer-start">${icon("play", 13)} Timer starten</button>`) : ""}</div>
            ${task.can_edit ? `<button class="btn btn--sm btn--ghost mt-1" id="time-manual">${icon("plus", 13)} Zeit manuell erfassen</button>` : ""}
            <div class="task-time-list">${task.time_entries.slice(0, 6).map((entry) => `<div class="task-time-row"><span>${esc(entry.display_name || "—")}</span><span class="faint tiny">${esc(fmtDate(entry.started_at))}</span><b>${entry.minutes ? esc(fmtDur(entry.minutes)) : "läuft"}</b></div>`).join("") || `<p class="faint tiny">Noch keine Zeit erfasst.</p>`}</div>
          </div>
        </div>

        ${standalone ? "" : `<div class="card task-detail-card">
          <div class="card-head">${icon("tag", 17)}<h3>Labels</h3></div>
          <div class="card-body"><div class="task-labels">${task.labels.length ? task.labels.map((label) => `<span class="task-label" style="--label:${esc(label.color)}">${esc(label.name)}</span>`).join("") : `<p class="faint small">Keine Labels.</p>`}</div></div>
        </div>`}

        <div class="card task-detail-card">
          <div class="card-head">${icon("activity", 17)}<h3>Aktivität</h3></div>
          <div class="card-body task-activity-list">${task.activity.slice(0, 12).map((entry) => `<div class="task-activity-row"><span class="task-activity-dot"></span><div><b>${esc(entry.display_name || "System")}</b> ${esc(String(entry.action || "").replace(/\./g, " · "))}<div class="faint tiny">${esc(timeAgo(entry.created_at))}</div></div></div>`).join("") || `<p class="faint small">Keine Aktivität.</p>`}</div>
        </div>
      </aside>
    </div>
  </div>`;
}

async function refreshDetail() {
  router.refresh();
}

page("/tasks/task/:id", {
  permission: "tasks.view",
  title: "Aufgabe",
  refreshOn: ["tasks"],
  async load(ctx) {
    const { task } = await api.get(`/api/tasks/${ctx.params.id}`);
    let projectTasks = [];
    try {
      const result = await api.get("/api/tasks", { project: task.project_id || "none", limit: 1000 });
      projectTasks = result.tasks || [];
    } catch {
      projectTasks = [];
    }
    return { task, projectTasks };
  },
  render(data, ctx) {
    return renderDetail(data.task, data.projectTasks, ctx);
  },
  mount(root, data, ctx) {
    const { task, projectTasks } = data;
    const projectData = projectDataFor(task, projectTasks);
    root.querySelector("#task-edit")?.addEventListener("click", () => openTaskModal(projectData, task, { onSaved: () => refreshDetail() }));
    root.querySelector("#task-duplicate")?.addEventListener("click", async () => {
      try {
        const result = await api.post(`/api/tasks/${task.id}/duplicate`, {});
        toast("Aufgabe dupliziert");
        location.hash = `#${taskHref(result.id)}`;
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#task-delete")?.addEventListener("click", async () => {
      const yes = await confirmDialog({ title: "Aufgabe löschen?", text: `„${task.title}“ wird dauerhaft entfernt.`, confirmLabel: "Löschen", danger: true });
      if (!yes) return;
      try {
        await api.del(`/api/tasks/${task.id}`);
        toast("Aufgabe gelöscht");
        location.hash = task.project_id ? `#${projectHref(task.project_id, "board", { board: task.board_id })}` : "#/tasks";
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#detail-column")?.addEventListener("change", async (event) => {
      try {
        await api.patch(`/api/tasks/${task.id}`, { column_id: event.target.value });
        toast("Status geändert");
        refreshDetail();
      } catch (err) {
        if (err.code === "WIP_LIMIT") {
          const force = await confirmDialog({ title: "WIP-Limit überschreiten?", text: `${err.message} Trotzdem verschieben?`, confirmLabel: "Trotzdem verschieben" });
          if (force) {
            try {
              await api.patch(`/api/tasks/${task.id}`, { column_id: event.target.value, force: true });
              refreshDetail();
            } catch (forced) {
              toast(forced.message, "error");
            }
          }
        } else {
          toast(err.message, "error");
        }
      }
    });
    root.querySelector("#detail-status")?.addEventListener("change", async (event) => {
      try {
        await api.patch(`/api/tasks/${task.id}`, { status: event.target.value });
        toast("Status geändert");
        refreshDetail();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#detail-sprint")?.addEventListener("change", async (event) => {
      try {
        await api.patch(`/api/tasks/${task.id}`, { sprint_id: event.target.value || null });
        toast("Sprint aktualisiert");
        refreshDetail();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#add-child-task")?.addEventListener("click", () => openTaskModal(projectData, null, task.project_id
      ? { parentId: task.id, boardId: task.board_id, columnId: task.column_id, onSaved: () => refreshDetail() }
      : { parentId: task.id, simple: true, onSaved: () => refreshDetail() }));

    root.querySelector("#check-add-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = root.querySelector("#check-new");
      if (!input?.value.trim()) return;
      try {
        await api.post(`/api/tasks/${task.id}/checklist`, { label: input.value.trim() });
        refreshDetail();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelectorAll("[data-check-id]").forEach((checkbox) => {
      checkbox.addEventListener("change", async () => {
        try {
          await api.patch(`/api/tasks/checklist/${checkbox.dataset.checkId}`, { done: checkbox.checked });
          refreshDetail();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelectorAll("[data-check-remove]").forEach((button) => {
      button.addEventListener("click", async () => {
        try {
          await api.del(`/api/tasks/checklist/${button.dataset.checkRemove}`);
          refreshDetail();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#dep-add-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const select = root.querySelector("#dep-new");
      if (!select?.value) return;
      try {
        await api.post(`/api/tasks/${task.id}/dependencies`, { depends_on_id: select.value });
        toast("Abhängigkeit hinzugefügt");
        refreshDetail();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelectorAll("[data-dep-remove]").forEach((button) => {
      button.addEventListener("click", async () => {
        try {
          await api.del(`/api/tasks/${task.id}/dependencies/${button.dataset.depRemove}`);
          refreshDetail();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#comment-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const textarea = root.querySelector("#comment-text");
      if (!textarea?.value.trim()) return;
      try {
        await api.post(`/api/tasks/${task.id}/comments`, { body: textarea.value.trim() });
        toast("Kommentar gespeichert");
        refreshDetail();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelectorAll("[data-comment-remove]").forEach((button) => {
      button.addEventListener("click", async () => {
        try {
          await api.del(`/api/tasks/comments/${button.dataset.commentRemove}`);
          refreshDetail();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#task-file-input")?.addEventListener("change", async (event) => {
      const files = event.target.files;
      if (!files?.length) return;
      const form = new FormData();
      for (const file of files) form.append("file", file);
      try {
        await api.upload(`/api/tasks/${task.id}/attachments`, form);
        toast("Datei hochgeladen");
        refreshDetail();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelectorAll("[data-attachment-remove]").forEach((button) => {
      button.addEventListener("click", async () => {
        try {
          await api.del(`/api/tasks/${task.id}/attachments/${button.dataset.attachmentRemove}`);
          refreshDetail();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#timer-start")?.addEventListener("click", async () => {
      try {
        await api.post(`/api/tasks/${task.id}/time/start`, {});
        toast("Timer gestartet");
        refreshDetail();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#timer-stop")?.addEventListener("click", async () => {
      try {
        await api.post(`/api/tasks/${task.id}/time/stop`, {});
        toast("Timer gestoppt");
        refreshDetail();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#time-manual")?.addEventListener("click", () => {
      const { close } = openModal({
        title: "Zeit erfassen",
        size: "narrow",
        body: `<div class="field"><label>Minuten</label><input class="input" type="number" id="manual-minutes" min="1" value="30" /></div><div class="field"><label>Notiz</label><input class="input" id="manual-note" placeholder="Was wurde gemacht?" /></div>`,
        footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="manual-save">Speichern</button>`,
        onMount: (element) => {
          element.querySelector("#manual-save").addEventListener("click", async () => {
            try {
              await api.post(`/api/tasks/${task.id}/time`, {
                minutes: Number(element.querySelector("#manual-minutes").value) || 1,
                note: element.querySelector("#manual-note").value.trim(),
              });
              toast("Zeit erfasst");
              close();
              refreshDetail();
            } catch (err) {
              toast(err.message, "error");
            }
          });
        },
      });
    });
  },
});
