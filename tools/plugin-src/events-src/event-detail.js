import { api } from "./plugin-api.js";
import { badge, confirmDialog, esc, fmtDate, fmtDateTime, fmtTime, icon, toast } from "/js/ui.js";
import { openFormModal } from "/js/form-modal.js";
import { openReturnLoan, pageHeader } from "/js/views/shared.js";
import {
  openBudgetModal,
  openCrewModal,
  openEventModal,
  openMaterialModal,
  openScheduleModal,
  openTaskModal,
} from "./event-modals.js";
import { printEvent } from "./event-print.js";
import { euro, eventBadges, eventTypeLabel, progress, taskStatus } from "./event-shared.js";
import { renderCrew, renderOverview, renderTasks, renderTimeline } from "./event-tabs-planning.js";
import {
  renderBudget,
  renderDocs,
  renderMaterials,
  renderProtocol,
  renderTech,
} from "./event-tabs-resources.js";

const TABS = [
  ["overview", "Übersicht", "grid"],
  ["tasks", "Aufgaben", "check"],
  ["tech", "Technik", "box"],
  ["timeline", "Zeitplan", "clock"],
  ["crew", "Personal", "users"],
  ["materials", "Material", "layers"],
  ["budget", "Budget", "chart"],
  ["docs", "Dokumente", "file"],
  ["protocol", "Protokoll", "list"],
  ["review", "Nachbereitung", "star"],
];

function renderReview(event, canManage) {
  const summary = event.budget_summary || {};
  const actual = event.actual_budget_cents ?? summary.expense_cents ?? 0;
  const planned = summary.base_cents || 0;
  const difference = actual - planned;
  return `<div class="widgets mt-2">
    <div class="card w-8"><div class="card-head">${icon("star", 17)}<h3>Nachbereitung</h3><span class="grow"></span>${event.reviewed_at ? `<span class="faint tiny">Geprüft ${esc(fmtDateTime(event.reviewed_at))}</span>` : `<span class="chip chip--warn">noch offen</span>`}</div><div class="card-body">
      <div class="form-grid form-grid--2">
        <div class="field"><label>Tatsächliche Kosten (€)</label><input class="input" type="number" min="0" step="0.01" id="review-actual" value="${(actual / 100).toFixed(2)}" ${canManage ? "" : "disabled"} /></div>
        <div class="field"><label>Teilnehmende / Gäste</label><input class="input" type="number" min="0" id="review-attendance" value="${event.attendance ?? ""}" ${canManage ? "" : "disabled"} /></div>
        <div class="field span-2"><label>Erkenntnisse für das nächste Mal</label><textarea class="textarea" id="review-notes" rows="6" placeholder="Was lief gut? Was sollte beim nächsten Mal anders laufen?" ${canManage ? "" : "disabled"}>${esc(event.review_notes || "")}</textarea></div>
      </div>
      ${canManage ? `<div class="right mt-1"><button class="btn btn--primary" id="review-save">${icon("check", 14)} Nachbereitung speichern</button></div>` : ""}
    </div></div>
    <div class="card w-4"><div class="card-head">${icon("chart", 17)}<h3>Budgetabgleich</h3></div><div class="card-body">
      <div class="row between"><span class="faint small">Geplantes Budget</span><b>${euro(planned)}</b></div>
      <div class="row between mt-1"><span class="faint small">Erfasste Ausgaben</span><span>${euro(summary.expense_cents || 0)}</span></div>
      <div class="row between mt-1"><span class="faint small">Tatsächliche Kosten</span><b>${euro(actual)}</b></div>
      <div class="divider"></div>
      <div class="row between"><span class="faint small">Abweichung</span><b class="${difference > 0 ? "danger-text" : "ok-text"}">${difference > 0 ? "+" : ""}${euro(difference)}</b></div>
      <div class="faint tiny mt-1">${difference > 0 ? "Die tatsächlichen Kosten liegen über dem geplanten Budget." : "Die Veranstaltung blieb im oder unter dem Budget."}</div>
      ${event.attendance != null ? `<div class="divider"></div><div class="row between"><span class="faint small">Teilnehmende</span><b>${event.attendance}</b></div>` : ""}
      ${event.review_notes ? `<div class="divider"></div><div class="faint tiny" style="white-space:pre-line">${esc(event.review_notes)}</div>` : ""}
    </div></div>
  </div>`;
}

const eventDetailView = {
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
    const actions = `<a class="btn" href="#/plugins/events">${icon("arrow-left", 15)} Veranstaltungen</a>
      <button class="btn btn--soft" id="print-event">${icon("printer", 15)} Ablaufplan</button>
      ${canManage ? `<button class="btn btn--soft" id="save-template">${icon("layers", 15)} Als Vorlage</button><button class="btn btn--soft" id="copy-event">${icon("copy", 15)} Kopieren</button><button class="btn btn--soft" id="edit-event">${icon("edit", 15)} Bearbeiten</button>` : ""}
      ${canManage ? `<button class="btn btn--soft" id="delete-event">${icon("trash", 15)} Löschen</button>` : ""}`;
    return `<div class="page">
      ${pageHeader({ title: esc(event.title), sub: `${esc(eventTypeLabel(event.event_type))} · ${esc(fmtDate(event.starts_at))} ${esc(fmtTime(event.starts_at))}–${esc(fmtTime(event.ends_at))} · ${esc(event.room_name || "ohne Raum")} · ${esc(event.organizer_name || "")}`, actions, back: "/plugins/events" })}
      <div class="row row--wrap" style="gap:6px">${eventBadges(event)}
        ${event.rehearsal_at ? `<span class="chip">${icon("calendar", 12)} Probe ${esc(fmtDateTime(event.rehearsal_at))}</span>` : ""}
        ${event.approval_status === "approved" ? badge("Freigegeben", "ok") : event.approval_status === "rejected" ? badge("Abgelehnt", "crit") : badge("Freigabe offen", "warn")}
        <span class="chip">${icon("check", 12)} ${percent}% vorbereitet</span></div>

      ${(data.conflicts || []).length ? `<div class="note note--warn">${icon("alert", 15)}<div><b>Raumkonflikt:</b> ${esc(data.conflicts.map((conflict) => `${conflict.title} (${fmtTime(conflict.starts_at)}–${fmtTime(conflict.ends_at)})`).join(", "))}</div></div>` : ""}
      ${event.crew_conflicts?.length ? `<div class="note note--danger">${icon("users", 15)}<div><b>Personaldoppelung:</b> ${esc(event.crew_conflicts.map((conflict) => `${conflict.display_name} ist auch bei ${conflict.title}`).join(" · "))}</div></div>` : ""}

      <div class="event-tabs">${TABS.map(([key, label, iconName]) => `<a class="event-tab ${activeTab === key ? "active" : ""}" href="${tabHref(key)}">${icon(iconName, 14)} ${label}${tabCount[key] ? `<span>${tabCount[key]}</span>` : ""}</a>`).join("")}</div>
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
    root.querySelector("#edit-event")?.addEventListener("click", () => openEventModal(event, ctx.refs?.rooms || [], data.staff || [], data.templates || [], ctx));
    root.querySelector("#print-event")?.addEventListener("click", () => printEvent(event, data.school));
    root.querySelector("#save-template")?.addEventListener("click", () => {
      openFormModal({
        title: "Als Vorlage speichern",
        size: "narrow",
        submitId: "save-template-name",
        footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="save-template-name">Vorlage speichern</button>`,
        body: `<div class="field"><label for="template-name">Name der Vorlage</label><input class="input" id="template-name" value="${esc(`${event.title} – Vorlage`)}" maxlength="120" /></div>`,
        validate: ({ root: modalRoot }) => (modalRoot.querySelector("#template-name")?.value.trim() ? null : "Bitte einen Namen eingeben."),
        onSubmit: async ({ root: modalRoot }) => {
          const name = modalRoot.querySelector("#template-name")?.value.trim();
          await api.post("/api/event-templates", { event_id: event.id, name });
          return true;
        },
        onSuccess: () => toast("Vorlage gespeichert"),
        onMount: ({ root: modalRoot }) => modalRoot.querySelector("#template-name")?.focus(),
      });
    });
    root.querySelector("#copy-event")?.addEventListener("click", async () => {
      const yes = await confirmDialog({
        title: "Veranstaltung kopieren?",
        text: `„${event.title}“ wird mit Team, Material, Aufgaben, Zeitplan und Technik als neue Veranstaltung eine Woche später angelegt.`,
        confirmLabel: "Kopie anlegen",
      });
      if (!yes) return;
      try {
        const result = await api.post(`/api/events/${event.id}/copy`, {});
        toast(result.conflicts?.length ? `Kopie angelegt – ${result.conflicts.length} Konflikt(e) prüfen` : "Veranstaltung kopiert", result.conflicts?.length ? "warn" : "ok");
        location.hash = `#/plugins/events/${result.id}`;
      } catch (err) {
        toast(err.message, "error");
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
          updated_at: event.updated_at,
        });
        toast("Nachbereitung gespeichert");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#delete-event")?.addEventListener("click", async () => {
      if (!(await confirmDialog({ title: "Veranstaltung löschen?", text: `„${event.title}“ und alle zugehörigen Aufgaben, Materialien und Protokolle werden entfernt.`, confirmLabel: "Veranstaltung löschen", danger: true }))) return;
      try {
        await api.del(`/api/events/${event.id}`);
        location.hash = "#/plugins/events";
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#event-comment-form")?.addEventListener("submit", async (submitEvent) => {
      submitEvent.preventDefault();
      const body = root.querySelector("#event-comment-body").value.trim();
      if (!body) return;
      try {
        await api.post(`/api/events/${event.id}/comments`, { body });
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelectorAll("[data-task-open]").forEach((card) => card.addEventListener("click", () => {
      const task = (event.tasks || []).find((entry) => entry.id === card.getAttribute("data-task-open"));
      if (task) openTaskModal(event, task, data.staff || [], ctx);
    }));
    root.querySelector("#add-task")?.addEventListener("click", () => openTaskModal(event, null, data.staff || [], ctx));
    root.querySelector("#add-schedule")?.addEventListener("click", () => openScheduleModal(event, ctx));
    root.querySelector("#add-crew")?.addEventListener("click", () => openCrewModal(event, data.staff || [], ctx));
    root.querySelector("#add-material")?.addEventListener("click", () => openMaterialModal(event, data.items || [], ctx));
    root.querySelector("#add-budget")?.addEventListener("click", () => openBudgetModal(event, ctx));

    // Drag and drop: moving a task between Kanban columns changes its status.
    const taskStatuses = ["open", "in_progress", "done"];
    root.querySelectorAll("[data-task-id]").forEach((card) => {
      card.addEventListener("dragstart", (dragEvent) => {
        dragEvent.dataTransfer.setData("text/plain", card.getAttribute("data-task-id"));
        card.classList.add("is-dragging");
      });
      card.addEventListener("dragend", () => card.classList.remove("is-dragging"));
      card.addEventListener("keydown", async (keyEvent) => {
        if (!keyEvent.altKey || !["ArrowLeft", "ArrowRight"].includes(keyEvent.key)) return;
        keyEvent.preventDefault();
        const taskId = card.getAttribute("data-task-id");
        const task = (event.tasks || []).find((entry) => entry.id === taskId);
        if (!task) return;
        const current = taskStatuses.includes(taskStatus(task)) ? taskStatus(task) : "open";
        const index = taskStatuses.indexOf(current) + (keyEvent.key === "ArrowRight" ? 1 : -1);
        const next = taskStatuses[index];
        if (!next) return;
        try {
          await api.patch(`/api/events/${event.id}/tasks/${taskId}`, { status: next });
          toast(`Status: ${next === "open" ? "Offen" : next === "in_progress" ? "In Arbeit" : "Erledigt"}`);
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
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
        if (!taskId) return;
        try {
          await api.patch(`/api/events/${event.id}/tasks/${taskId}`, { status: column.getAttribute("data-drop-status") });
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelectorAll("[data-remove-eq]").forEach((button) => button.addEventListener("click", async () => {
      try {
        await api.del(`/api/events/${event.id}/equipment/${button.getAttribute("data-remove-eq")}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    root.querySelector("#eq-add")?.addEventListener("click", async () => {
      const itemId = root.querySelector("#eq-item").value;
      if (!itemId) return toast("Bitte ein Gerät wählen.", "warn");
      let force = false;
      try {
        const windowStart = event.setup_at || event.starts_at - 2 * 3600000;
        const windowEnd = event.teardown_at || event.ends_at + 3600000;
        const check = await api.get("/api/events/conflicts", {
          starts_at: windowStart,
          ends_at: windowEnd,
          item_ids: itemId,
          exclude_id: event.id,
        });
        if (check.conflicts?.length) {
          const proceed = await confirmDialog({
            title: "Gerät bereits belegt",
            text: `${check.conflicts.map((conflict) => `${conflict.title}: ${conflict.detail}`).join(" ")} Trotzdem hinzufügen?`,
            confirmLabel: "Trotzdem hinzufügen",
          });
          if (!proceed) return;
          force = true;
        }
        const result = await api.post(`/api/events/${event.id}/equipment`, { item_id: itemId, force });
        toast(result.conflicts?.length ? "Gerät mit Konflikt hinzugefügt" : "Gerät zum Technikplan hinzugefügt", result.conflicts?.length ? "warn" : "ok");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#reserve-event")?.addEventListener("click", async () => {
      try {
        const result = await api.post(`/api/events/${event.id}/reserve-equipment`, {});
        toast(`Technik reserviert: ${result.loan.code}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#return-event-loan")?.addEventListener("click", () => {
      if (event.loan) openReturnLoan(event.loan.id, ctx, () => ctx.refresh());
    });
    root.querySelectorAll("[data-delete-schedule]").forEach((button) => button.addEventListener("click", async () => {
      if (!(await confirmDialog({ title: "Programmpunkt löschen?", text: "Der Eintrag wird aus dem Zeitplan entfernt.", confirmLabel: "Löschen", danger: true }))) return;
      try {
        await api.del(`/api/events/${event.id}/schedule/${button.getAttribute("data-delete-schedule")}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-crew]").forEach((button) => button.addEventListener("click", async () => {
      if (!(await confirmDialog({ title: "Person entfernen?", text: "Die Person wird aus dem Zeitplan dieser Veranstaltung entfernt.", confirmLabel: "Entfernen", danger: true }))) return;
      try {
        await api.del(`/api/events/${event.id}/crew/${button.getAttribute("data-delete-crew")}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-material]").forEach((button) => button.addEventListener("click", async () => {
      try {
        await api.del(`/api/events/${event.id}/materials/${button.getAttribute("data-delete-material")}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-budget]").forEach((button) => button.addEventListener("click", async () => {
      try {
        await api.del(`/api/events/${event.id}/budget/${button.getAttribute("data-delete-budget")}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-doc]").forEach((button) => button.addEventListener("click", async () => {
      if (!(await confirmDialog({ title: "Dokument entfernen?", text: "Der Anhang wird aus der Veranstaltung entfernt.", confirmLabel: "Entfernen", danger: true }))) return;
      try {
        await api.del(`/api/events/${event.id}/attachments/${button.getAttribute("data-delete-doc")}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-delete-log]").forEach((button) => button.addEventListener("click", async () => {
      if (!(await confirmDialog({ title: "Protokolleintrag löschen?", text: "Der Eintrag wird dauerhaft aus dem Veranstaltungsprotokoll entfernt.", confirmLabel: "Löschen", danger: true }))) return;
      try {
        await api.del(`/api/events/${event.id}/logs/${button.getAttribute("data-delete-log")}`);
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    root.querySelector("#event-doc-form")?.addEventListener("submit", async (submitEvent) => {
      submitEvent.preventDefault();
      const input = root.querySelector("#event-doc-file");
      if (!input.files?.length) return toast("Bitte eine Datei wählen.", "warn");
      const form = new FormData();
      for (const file of input.files) form.append("file", file);
      form.append("kind", root.querySelector("#event-doc-kind").value);
      try {
        await api.upload(`/api/events/${event.id}/attachments`, form);
        toast("Dokument hinzugefügt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#event-log-form")?.addEventListener("submit", async (submitEvent) => {
      submitEvent.preventDefault();
      const body = root.querySelector("#event-log-body").value.trim();
      if (!body) return toast("Bitte einen Protokolltext eingeben.", "warn");
      const form = new FormData();
      form.append("kind", root.querySelector("#event-log-kind").value);
      form.append("title", root.querySelector("#event-log-title").value.trim());
      form.append("body", body);
      const file = root.querySelector("#event-log-photo").files?.[0];
      if (file) form.append("photo", file);
      try {
        await api.upload(`/api/events/${event.id}/logs`, form);
        toast("Protokolleintrag gespeichert");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  },
};

export { eventDetailView };
