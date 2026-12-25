import { api } from "./plugin-api.js";
import { bytes, confirmDialog, esc, fmtDateTime, icon, openModal, PRIORITY, toast } from "/js/ui.js";
import { openFormModal } from "/js/form-modal.js";
import {
  APPROVAL_LABELS,
  EVENT_STATUS_LABELS,
  EVENT_TASK_STATUS_LABELS,
  EVENT_TYPE_LABELS,
  MATERIAL_AREA_LABELS,
  SCHEDULE_KIND_LABELS,
} from "/shared/domain.js";
import { roomComboboxHtml } from "/js/views/shared.js";
import { dateInput, itemOptions, taskStatus, toInput } from "./event-shared.js";

function renderConflictNotice(container, conflicts) {
  if (!container) return;
  if (!conflicts?.length) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `<div class="note note--warn">${icon("alert", 15)}<div><b>${conflicts.length} mögliche Terminüberschneidung${conflicts.length === 1 ? "" : "en"}:</b>
    <ul style="margin:6px 0 0 18px;padding:0">${conflicts.map((conflict) => `<li>${esc(conflict.title)} · ${esc(conflict.detail)} <span class="faint tiny">(${new Date(conflict.starts_at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}–${new Date(conflict.ends_at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })})</span></li>`).join("")}</ul>
    <div class="faint tiny mt-1">Sie können trotzdem speichern und die Überschneidung danach klären.</div></div></div>`;
}

function openEventModal(event, rooms, staff, templates, ctx) {
  const isNew = !event;
  let liveConflicts = [];
  let conflictTimer = null;
  const defaultStart = new Date();
  defaultStart.setDate(defaultStart.getDate() + 7);
  defaultStart.setHours(18, 0, 0, 0);
  const start = event?.starts_at || defaultStart.getTime();
  const end = event?.ends_at || start + 2 * 3600000;
  const templateOptions = templates.map((template) => `<option value="${esc(template.id)}">${esc(template.name)} · ${template.tasks?.length || 0} Aufgaben</option>`).join("");
  const { modal } = openFormModal({
    title: isNew ? "Veranstaltung planen" : `Bearbeiten: ${event.title}`,
    size: "wide",
    submitId: "ev-save",
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="ev-save">${icon("check", 15)} ${isNew ? "Veranstaltung anlegen" : "Speichern"}</button>`,
    body: `<div class="form-grid" id="event-form">
      ${isNew ? `<div class="field span-2"><label>Vorlage</label><select class="select" id="ev-template"><option value="">Ohne Vorlage</option>${templateOptions}</select><div class="hint">Aufgaben, Materiallisten und der Zeitplan werden automatisch übernommen.</div></div>` : ""}
      <div class="field span-2"><label>Titel *</label><input class="input" id="ev-title" value="${esc(event?.title || "")}" placeholder="z. B. Sommerkonzert 2027" /></div>
      <div class="field"><label>Veranstaltungsart</label><select class="select" id="ev-type">${Object.entries(EVENT_TYPE_LABELS).map(([value, label]) => `<option value="${value}" ${(event?.event_type || "concert") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Priorität</label><select class="select" id="ev-priority">${Object.entries(PRIORITY).map(([value, [label]]) => `<option value="${value}" ${(event?.priority || "normal") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Status</label><select class="select" id="ev-status">${Object.entries(EVENT_STATUS_LABELS).map(([value, label]) => `<option value="${value}" ${(event?.status || "planning") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Freigabe</label><select class="select" id="ev-approval">${Object.entries(APPROVAL_LABELS).map(([value, label]) => `<option value="${value}" ${(event?.approval_status || "pending") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label for="ev-room-search">Raum / Ort</label>${roomComboboxHtml({ id: "ev-room", value: event?.room_id || "", rooms, allowEmpty: true })}</div>
      <div class="field"><label>Verantwortliche Person</label><select class="select" id="ev-organizer">${staff.map((person) => `<option value="${esc(person.id)}" ${(event?.organizer_id || ctx.user?.id) === person.id ? "selected" : ""}>${esc(person.display_name)}${person.role ? ` · ${esc(person.role)}` : ""}</option>`).join("")}</select></div>
      <div class="field"><label>Beginn *</label><input class="input" type="datetime-local" id="ev-start" value="${toInput(start)}" /></div>
      <div class="field"><label>Ende *</label><input class="input" type="datetime-local" id="ev-end" value="${toInput(end)}" /></div>
      <div class="field"><label>Aufbau ab</label><input class="input" type="datetime-local" id="ev-setup" value="${toInput(event?.setup_at)}" /></div>
      <div class="field"><label>Soundcheck</label><input class="input" type="datetime-local" id="ev-soundcheck" value="${toInput(event?.soundcheck_at)}" /></div>
      <div class="field"><label>Einlass</label><input class="input" type="datetime-local" id="ev-doors" value="${toInput(event?.doors_at)}" /></div>
      <div class="field"><label>Abbau bis</label><input class="input" type="datetime-local" id="ev-teardown" value="${toInput(event?.teardown_at)}" /></div>
      <div class="field"><label>Probe</label><input class="input" type="datetime-local" id="ev-rehearsal" value="${toInput(event?.rehearsal_at)}" /></div>
      <div class="field span-all" id="ev-conflicts" aria-live="polite"></div>
      <div class="field"><label>Budget (€)</label><input class="input" type="number" min="0" step="0.01" id="ev-budget" value="${((event?.budget_cents || 0) / 100).toFixed(2)}" /></div>
      <div class="field span-2"><label>Beschreibung</label><textarea class="textarea" id="ev-description">${esc(event?.description || "")}</textarea></div>
      <div class="field span-2"><label>Technische Anforderungen <span class="faint tiny">(Komma-getrennt)</span></label><input class="input" id="ev-tech" value="${esc((event?.tech_requirements || []).join(", "))}" placeholder="8 Mikrofone, 2 Lautsprecher, Mischpult" /></div>
      <div class="field span-all"><label>Bühnen-/Ablaufplan</label><textarea class="textarea" id="ev-stage" placeholder="Bühnenaufbau, Kabelwege, Positionen…">${esc(event?.stage_plan || "")}</textarea></div>
      <div class="field span-all"><label>Notizen</label><textarea class="textarea" id="ev-notes">${esc(event?.notes || "")}</textarea></div>
      <div class="field span-all"><div class="section-title">Sicherheit & Freigabe</div></div>
      <div class="field span-2"><label>Sicherheitskonzept</label><textarea class="textarea" id="ev-safety" placeholder="Fluchtwege, Absperrungen, Aufsicht…">${esc(event?.safety_plan || "")}</textarea></div>
      <div class="field span-2"><label>Erste Hilfe / Sanitäter</label><textarea class="textarea" id="ev-first-aid">${esc(event?.first_aid || "")}</textarea></div>
      <div class="field"><label>Notfallkontakte</label><textarea class="textarea" id="ev-contacts">${esc(event?.emergency_contacts || "")}</textarea></div>
      <div class="field"><label>Fluchtwege</label><textarea class="textarea" id="ev-evacuation">${esc(event?.evacuation || "")}</textarea></div>
      <div class="field span-2"><label>Wetterrisiko / Außenveranstaltung</label><input class="input" id="ev-weather" value="${esc(event?.weather_risk || "")}" placeholder="z. B. Regenausweichraum Aula" /></div>
    </div>`,
    validate: ({ root }) => {
      const title = root.querySelector("#ev-title").value.trim();
      const starts = root.querySelector("#ev-start").value;
      const ends = root.querySelector("#ev-end").value;
      if (title.length < 3 || !starts || !ends) return "Titel, Beginn und Ende sind erforderlich.";
      if (!root.querySelector("#ev-room").value && root.querySelector("#ev-room-search")?.value.trim())
        return "Bitte einen Raum aus der Trefferliste auswählen.";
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
          confirmLabel: "Trotzdem speichern",
        });
        if (!proceed) return false;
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
        ...(isNew ? {} : { updated_at: event.updated_at }),
      };
      if (isNew) return api.post("/api/events", payload);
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
      const template = root.querySelector("#ev-template");
      template?.addEventListener("change", () => {
        const selected = templates.find((entry) => entry.id === template.value);
        if (!selected) return;
        root.querySelector("#ev-type").value = selected.event_type || "other";
        root.querySelector("#ev-budget").value = ((selected.budget_cents || 0) / 100).toFixed(2);
        if (!root.querySelector("#ev-description").value.trim()) root.querySelector("#ev-description").value = selected.description || "";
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
        if (!(starts > 0) || !(ends > starts)) return;
        try {
          const result = await api.get("/api/events/conflicts", {
            starts_at: starts,
            ends_at: ends,
            room_id: root.querySelector("#ev-room").value || undefined,
            exclude_id: event?.id || undefined,
          });
          liveConflicts = result.conflicts || [];
          renderConflictNotice(container, liveConflicts);
        } catch {
          /* the server still validates on save */
        }
      };
      const scheduleCheck = () => {
        clearTimeout(conflictTimer);
        conflictTimer = setTimeout(check, 300);
      };
      for (const id of ["#ev-start", "#ev-end", "#ev-room", "#ev-room-search"]) {
        root.querySelector(id)?.addEventListener("input", scheduleCheck);
        root.querySelector(id)?.addEventListener("change", scheduleCheck);
      }
      void check();
    },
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
    footer: `${editing ? `<button class="btn btn--danger" id="task-delete">${icon("trash", 14)} Löschen</button>` : ""}<span class="grow"></span><button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="task-save">${icon("check", 15)} Speichern</button>`,
    body: `<div class="form-grid" id="task-form">
      <div class="field span-2"><label>Titel *</label><input class="input" id="task-title" value="${esc(task?.title || "")}" placeholder="z. B. Mikrofone testen" /></div>
      <div class="field span-all"><label>Beschreibung</label><textarea class="textarea" id="task-description">${esc(task?.description || "")}</textarea></div>
      <div class="field"><label>Verantwortlich</label><select class="select" id="task-assignee"><option value="">Nicht zugewiesen</option>${staff.map((person) => `<option value="${esc(person.id)}" ${task?.assignee_id === person.id ? "selected" : ""}>${esc(person.display_name)}</option>`).join("")}</select></div>
      <div class="field"><label>Fällig</label><input class="input" type="date" id="task-due" value="${dateInput(task?.due_at)}" /></div>
      <div class="field"><label>Priorität</label><select class="select" id="task-priority">${Object.entries(PRIORITY).map(([value, [label]]) => `<option value="${value}" ${(task?.priority || "normal") === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Status</label><select class="select" id="task-status">${Object.entries(EVENT_TASK_STATUS_LABELS).map(([value, label]) => `<option value="${value}" ${status === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label>Kategorie</label><input class="input" id="task-category" value="${esc(task?.category || "")}" placeholder="Ton, Licht, Aufbau…" /></div>
      <div class="field"><label>Abhängig von</label><select class="select" id="task-depends"><option value="">Keine Abhängigkeit</option>${dependencies.map((entry) => `<option value="${esc(entry.id)}" ${task?.depends_on_id === entry.id ? "selected" : ""}>${esc(entry.title)}</option>`).join("")}</select></div>
      ${editing ? `<div class="field span-all"><div class="section-title">Kommentare & Anhänge</div>
        <div class="col" id="task-comments" style="gap:8px">${(task.comments || []).length ? task.comments.map((comment) => `<div class="comment"><div class="row between"><b class="small">${esc(comment.author_name || "")}</b><span class="faint tiny">${esc(fmtDateTime(comment.created_at))}</span></div><div class="small mt-1">${esc(comment.body)}</div></div>`).join("") : `<span class="faint small">Noch keine Kommentare.</span>`}</div>
        <div class="row mt-2" style="gap:6px"><input class="input grow" id="task-comment-body" placeholder="Kommentar oder @username erwähnen…" /><button class="btn btn--sm btn--soft" id="task-comment-add">${icon("send", 13)}</button></div>
        <div class="divider"></div>
        <div class="row between"><span class="faint small">Anhänge</span><label class="btn btn--sm btn--ghost">${icon("upload", 13)} Datei<input type="file" id="task-file" hidden /></label></div>
        <div class="col mt-1" style="gap:4px">${(task.attachments || []).length ? task.attachments.map((attachment) => `<a class="attachment-file" href="/files/${esc(attachment.file)}" target="_blank" rel="noopener">${icon("file", 14)} ${esc(attachment.name || "Datei")}<span class="faint tiny">${bytes(attachment.size)}</span></a>`).join("") : `<span class="faint tiny">Noch keine Dateien.</span>`}</div>
      </div>` : ""}
    </div>`,
    validate: ({ root }) => (root.querySelector("#task-title").value.trim() ? null : "Bitte einen Aufgabentitel eingeben."),
    onSubmit: async ({ root }) => {
      const data = {
        title: root.querySelector("#task-title").value.trim(),
        description: root.querySelector("#task-description").value.trim(),
        assignee_id: root.querySelector("#task-assignee").value || null,
        due_at: root.querySelector("#task-due").value ? new Date(`${root.querySelector("#task-due").value}T18:00`).getTime() : null,
        priority: root.querySelector("#task-priority").value,
        status: root.querySelector("#task-status").value,
        category: root.querySelector("#task-category").value.trim(),
        depends_on_id: root.querySelector("#task-depends").value || null,
      };
      if (editing) await api.patch(`/api/events/${event.id}/tasks/${task.id}`, data);
      else await api.post(`/api/events/${event.id}/tasks`, data);
      return true;
    },
    refresh: () => ctx.refresh(),
    onSuccess: () => {
      toast(editing ? "Aufgabe gespeichert" : "Aufgabe hinzugefügt");
    },
    onMount: ({ root, close }) => {
      root.querySelector("#task-delete")?.addEventListener("click", async () => {
        if (!(await confirmDialog({ title: "Aufgabe löschen?", text: "Die Aufgabe und ihre Kommentare werden entfernt. Das lässt sich nicht rückgängig machen.", confirmLabel: "Aufgabe löschen", danger: true }))) return;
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
        if (!text) return;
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
        if (!file) return;
        const form = new FormData();
        form.append("file", file);
        try {
          await api.upload(`/api/events/${event.id}/tasks/${task.id}/attachments`, form);
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    },
  });
  return modal;
}

function openScheduleModal(event, ctx) {
  const { modal } = openFormModal({
    title: "Programmpunkt hinzufügen",
    submitId: "schedule-save",
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="schedule-save">${icon("plus", 14)} Hinzufügen</button>`,
    body: `<div class="form-grid" id="schedule-form">
      <div class="field span-2"><label>Bezeichnung *</label><input class="input" id="schedule-label" placeholder="z. B. Pause, Umbau, Soundcheck" /></div>
      <div class="field"><label>Art</label><select class="select" id="schedule-kind">${Object.entries(SCHEDULE_KIND_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></div>
      <div class="field"><label>Start *</label><input class="input" type="datetime-local" id="schedule-start" value="${toInput(event.starts_at)}" /></div>
      <div class="field"><label>Ende</label><input class="input" type="datetime-local" id="schedule-end" value="${toInput(event.ends_at)}" /></div>
      <div class="field span-2"><label>Notizen</label><textarea class="textarea" id="schedule-notes"></textarea></div>
    </div>`,
    validate: ({ root }) => (root.querySelector("#schedule-label").value.trim() ? null : "Bitte eine Bezeichnung eingeben."),
    onSubmit: async ({ root }) => {
      const label = root.querySelector("#schedule-label").value.trim();
      await api.post(`/api/events/${event.id}/schedule`, {
        label,
        kind: root.querySelector("#schedule-kind").value,
        starts_at: new Date(root.querySelector("#schedule-start").value).getTime(),
        ends_at: root.querySelector("#schedule-end").value ? new Date(root.querySelector("#schedule-end").value).getTime() : null,
        notes: root.querySelector("#schedule-notes").value.trim(),
      });
      return true;
    },
    refresh: () => ctx.refresh(),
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
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="crew-save">${icon("plus", 14)} Einplanen</button>`,
    body: `<div class="form-grid" id="crew-form">
      <div class="field span-2"><label>Person aus dem System</label><select class="select" id="crew-user"><option value="">— freie Eingabe —</option>${staff.map((person) => `<option value="${esc(person.id)}">${esc(person.display_name)}${person.role ? ` · ${esc(person.role)}` : ""}</option>`).join("")}</select></div>
      <div class="field"><label>Name *</label><input class="input" id="crew-name" placeholder="Name" /></div>
      <div class="field"><label>Rolle</label><input class="input" id="crew-role" placeholder="Ton, Licht, Aufbau…" /></div>
      <div class="field"><label>Qualifikation</label><input class="input" id="crew-qualification" placeholder="z. B. Ton, Licht, Video" /></div>
      <div class="field"><label>Telefon</label><input class="input" id="crew-phone" /></div>
      <div class="field"><label>E-Mail</label><input class="input" id="crew-email" type="email" /></div>
      <div class="field"><label>Schicht von</label><input class="input" type="datetime-local" id="crew-start" value="${toInput(event.setup_at || event.starts_at)}" /></div>
      <div class="field"><label>Schicht bis</label><input class="input" type="datetime-local" id="crew-end" value="${toInput(event.teardown_at || event.ends_at)}" /></div>
      <div class="field span-all" id="crew-conflicts" aria-live="polite"></div>
      <div class="field span-all"><label>Notizen</label><textarea class="textarea" id="crew-notes"></textarea></div>
      <div class="field span-all"><label class="check"><input type="checkbox" id="crew-force" /><span>Doppelbelegung trotzdem speichern<small>Nur nach Rücksprache mit der Person.</small></span></label></div>
    </div>`,
    validate: ({ root }) => (root.querySelector("#crew-name").value.trim() ? null : "Bitte einen Namen eingeben."),
    onSubmit: async ({ root }) => {
      const name = root.querySelector("#crew-name").value.trim();
      let force = root.querySelector("#crew-force").checked;
      if (liveConflicts.length && !force) {
        const proceed = await confirmDialog({
          title: "Person bereits eingeplant",
          text: `${liveConflicts.map((conflict) => `${conflict.title}: ${conflict.detail}`).join(" ")} Trotzdem einplanen?`,
          confirmLabel: "Trotzdem einplanen",
        });
        if (!proceed) return false;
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
        force,
      });
      return true;
    },
    refresh: () => ctx.refresh(),
    onMount: ({ root }) => {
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
            check_loans: "0",
          });
          liveConflicts = result.conflicts || [];
          renderConflictNotice(container, liveConflicts);
        } catch {
          /* server validates again on submit */
        }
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
    },
  });
  return modal;
}

function openMaterialModal(event, items, ctx) {
  const { modal } = openFormModal({
    title: "Material hinzufügen",
    submitId: "material-save",
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="material-save">${icon("plus", 14)} Hinzufügen</button>`,
    body: `<div class="form-grid" id="material-form">
      <div class="field span-2"><label>Bezeichnung *</label><input class="input" id="material-name" placeholder="z. B. DMX-Controller" /></div>
      <div class="field"><label>Bereich</label><select class="select" id="material-area">${Object.entries(MATERIAL_AREA_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></div>
      <div class="field"><label>Menge</label><input class="input" type="number" min="0" step="0.5" id="material-qty" value="1" /></div>
      <div class="field"><label>Einheit</label><input class="input" id="material-unit" value="Stk." /></div>
      <div class="field"><label>Inventar (optional)</label><select class="select" id="material-item">${itemOptions(items)}</select></div>
      <div class="field span-2"><label>Notiz</label><input class="input" id="material-notes" /></div>
    </div>`,
    validate: ({ root }) => (root.querySelector("#material-name").value.trim() ? null : "Bitte eine Bezeichnung eingeben."),
    onSubmit: async ({ root }) => {
      const name = root.querySelector("#material-name").value.trim();
      await api.post(`/api/events/${event.id}/materials`, {
        name,
        area: root.querySelector("#material-area").value,
        qty: Number(root.querySelector("#material-qty").value || 1),
        unit: root.querySelector("#material-unit").value.trim(),
        item_id: root.querySelector("#material-item").value || null,
        notes: root.querySelector("#material-notes").value.trim(),
      });
      return true;
    },
    refresh: () => ctx.refresh(),
  });
  return modal;
}

function openBudgetModal(event, ctx) {
  const { modal } = openFormModal({
    title: "Budgetposten hinzufügen",
    submitId: "budget-save",
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="budget-save">${icon("plus", 14)} Hinzufügen</button>`,
    body: `<div class="form-grid" id="budget-form">
      <div class="field span-2"><label>Bezeichnung *</label><input class="input" id="budget-label" placeholder="z. B. Mietkosten Mischpult" /></div>
      <div class="field"><label>Art</label><select class="select" id="budget-kind"><option value="expense">Ausgabe</option><option value="income">Einnahme</option></select></div>
      <div class="field"><label>Betrag (€) *</label><input class="input" type="number" min="0" step="0.01" id="budget-amount" value="0" /></div>
      <div class="field"><label>Kategorie</label><input class="input" id="budget-category" placeholder="Miete, Einkauf, Technik…" /></div>
      <div class="field"><label>Datum</label><input class="input" type="date" id="budget-date" value="${dateInput(Date.now())}" /></div>
      <div class="field span-2"><label>Notiz</label><input class="input" id="budget-notes" /></div>
    </div>`,
    validate: ({ root }) => (root.querySelector("#budget-label").value.trim() ? null : "Bitte eine Bezeichnung eingeben."),
    onSubmit: async ({ root }) => {
      const label = root.querySelector("#budget-label").value.trim();
      await api.post(`/api/events/${event.id}/budget`, {
        label,
        kind: root.querySelector("#budget-kind").value,
        amount_cents: Math.round(Number(root.querySelector("#budget-amount").value || 0) * 100),
        category: root.querySelector("#budget-category").value.trim(),
        incurred_at: root.querySelector("#budget-date").value ? new Date(`${root.querySelector("#budget-date").value}T12:00`).getTime() : null,
        notes: root.querySelector("#budget-notes").value.trim(),
      });
      return true;
    },
    refresh: () => ctx.refresh(),
  });
  return modal;
}

function openTemplateList(templates, ctx) {
  openModal({
    title: "Veranstaltungsvorlagen",
    size: "wide",
    body: `<p class="muted small">Vorlagen legen Aufgaben, Materiallisten und den Zeitplan in einem Schritt an. Eigene Vorlagen entstehen aus einer Veranstaltung über „Als Vorlage speichern“.</p>
      <div class="col mt-2" style="gap:8px">${templates.map((template) => `<div class="row between" style="border:1px solid var(--border);border-radius:8px;padding:10px">
        <div><b>${esc(template.name)}</b>${template.builtin ? ` <span class="badge badge--neutral">eingebaut</span>` : ""}<div class="faint tiny">${template.tasks?.length || 0} Aufgaben · ${template.materials?.length || 0} Materialien · ${template.schedule?.length || 0} Programmpunkte</div></div>
        ${template.builtin || !ctx.has("events.manage") ? "" : `<button class="btn btn--sm btn--ghost" data-delete-template="${esc(template.id)}">${icon("trash", 13)}</button>`}
      </div>`).join("")}</div>`,
    footer: `<a class="btn btn--primary" href="#/plugins/events" data-close>Verstanden</a>`,
    onMount: (root, close) => {
      root.querySelectorAll("[data-delete-template]").forEach((button) => button.addEventListener("click", async () => {
        if (!(await confirmDialog({ title: "Vorlage löschen?", text: "Die Vorlage steht danach nicht mehr für neue Veranstaltungen zur Verfügung.", confirmLabel: "Vorlage löschen", danger: true }))) return;
        try {
          await api.del(`/api/event-templates/${button.getAttribute("data-delete-template")}`);
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      }));
    },
  });
}

export {
  openBudgetModal,
  openCrewModal,
  openEventModal,
  openMaterialModal,
  openScheduleModal,
  openTaskModal,
  openTemplateList,
};
