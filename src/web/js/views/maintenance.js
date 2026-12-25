import { api } from "../api.js";
import { page, refresh } from "../router.js";
import { badge, confirmDialog, emptyState, esc, fmtDate, fmtDateTime, icon, toast } from "../ui.js";
import { openFormModal } from "../form-modal.js";
import { imageFileToDataUrl, pageHeader } from "./shared.js";

const DUE_STATES = {
  overdue: ["Überfällig", "crit"],
  today: ["Heute fällig", "warn"],
  upcoming: ["Geplant", "info"],
  inactive: ["Inaktiv", "neutral"],
};

function dateTimeInput(ts) {
  if (!ts) return "";
  const date = new Date(ts);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultDueInput() {
  const date = new Date(Date.now() + 7 * 86400000);
  date.setHours(8, 0, 0, 0);
  return dateTimeInput(date.getTime());
}

function assigneeLabel(users, id) {
  if (!id) return "Nicht zugewiesen";
  return users.find((user) => user.id === id)?.display_name || "Unbekannte Person";
}

function intervalLabel(days) {
  const value = Number(days) || 1;
  if (value === 1) return "täglich";
  if (value === 7) return "wöchentlich";
  if (value === 30) return "monatlich";
  if (value === 90) return "vierteljährlich";
  if (value === 365) return "jährlich";
  return `alle ${value} Tage`;
}

function evidenceHtml(entry) {
  return `<div class="list-item" style="align-items:flex-start">
    <div class="list-main">
      <div class="list-title">${esc(entry.completed_by_name || "Unbekannt")} <span class="faint">·</span> <span class="faint tiny">${esc(fmtDateTime(entry.completed_at))}</span></div>
      <div class="list-sub">${esc(entry.note || "")}</div>
      <div class="faint tiny mt-1">Nächste Fälligkeit: ${esc(fmtDate(entry.next_due_at))}</div>
    </div>
    ${entry.photo_url ? `<a href="${esc(entry.photo_url)}" target="_blank" rel="noopener" title="Nachweisfoto öffnen"><img src="${esc(entry.photo_url)}" alt="Nachweisfoto" loading="lazy" style="width:64px;height:64px;object-fit:cover;border-radius:8px;border:1px solid var(--border)" /></a>` : ""}
  </div>`;
}

function taskCard(task, users) {
  const [stateLabel, stateTone] = DUE_STATES[task.due_state] || DUE_STATES.upcoming;
  const evidence = task.evidence || [];
  const last = task.last_evidence;
  return `<div class="card" data-maintenance-card="${esc(task.id)}">
    <div class="card-head">
      ${icon("wrench", 17)}
      <h3>${esc(task.title)}</h3>
      <span class="grow"></span>
      ${badge(stateLabel, stateTone)}
    </div>
    <div class="card-body">
      ${task.description ? `<p class="small muted" style="margin-top:0">${esc(task.description)}</p>` : ""}
      <div class="row between" style="gap:10px"><span class="faint small">Intervall</span><span class="small">${esc(intervalLabel(task.interval_days))} (${Number(task.interval_days) || 1} Tage)</span></div>
      <div class="row between mt-1"><span class="faint small">Fällig</span><span class="small ${task.overdue ? "danger-text" : task.due_today ? "warn-text" : ""}">${esc(fmtDateTime(task.due_at))}</span></div>
      <div class="row between mt-1"><span class="faint small">Zuständig</span><span class="small">${esc(task.assignee_name || assigneeLabel(users, task.assignee_id))}</span></div>
      ${last ? `<div class="divider"></div><div class="list-item" style="align-items:flex-start;padding:0"><div class="list-main"><div class="faint tiny">Zuletzt erledigt: ${esc(fmtDateTime(last.completed_at))} von ${esc(last.completed_by_name || "Unbekannt")}</div><div class="small mt-1">${esc(last.note)}</div></div>${last.photo_url ? `<a href="${esc(last.photo_url)}" target="_blank" rel="noopener" title="Nachweisfoto öffnen"><img src="${esc(last.photo_url)}" alt="Nachweisfoto" loading="lazy" style="width:64px;height:64px;object-fit:cover;border-radius:8px;border:1px solid var(--border)" /></a>` : ""}</div>` : `<div class="faint tiny mt-2">Noch kein Nachweis vorhanden.</div>`}
      ${evidence.length > 1 ? `<details class="mt-2"><summary class="small">Alle Nachweise (${evidence.length})</summary><div class="list mt-1">${evidence.map(evidenceHtml).join("")}</div></details>` : ""}
      <div class="btn-row mt-2" style="flex-wrap:wrap;justify-content:flex-start">
        ${task.active ? `<button class="btn btn--primary btn--sm" data-complete-task="${esc(task.id)}">${icon("check", 14)} Erledigt &amp; Nachweis</button>` : ""}
        <button class="btn btn--sm" data-edit-task="${esc(task.id)}">${icon("edit", 14)} Bearbeiten</button>
        <button class="btn btn--sm btn--ghost" data-toggle-task="${esc(task.id)}">${task.active ? "Deaktivieren" : "Aktivieren"}</button>
        <button class="btn btn--sm btn--ghost danger-text" data-delete-task="${esc(task.id)}">${icon("trash", 14)} Löschen</button>
      </div>
    </div>
  </div>`;
}

function openTaskModal(task, users) {
  const editing = Boolean(task);
  const body = `<form class="form-grid form-grid--2" id="maintenance-form">
    <div class="field span-2"><label for="maintenance-title">Titel</label><input class="input" id="maintenance-title" maxlength="160" required value="${esc(task?.title || "")}" placeholder="z. B. Beamer-Filter reinigen" /></div>
    <div class="field span-2"><label for="maintenance-description">Beschreibung</label><textarea class="textarea" id="maintenance-description" maxlength="4000" placeholder="Was ist zu prüfen oder zu warten?">${esc(task?.description || "")}</textarea></div>
    <div class="field"><label for="maintenance-interval">Intervall (Tage)</label><input class="input" id="maintenance-interval" type="number" min="1" max="3650" step="1" required value="${esc(String(task?.interval_days ?? 30))}" /></div>
    <div class="field"><label for="maintenance-due">Nächste Fälligkeit</label><input class="input" id="maintenance-due" type="datetime-local" required value="${esc(task ? dateTimeInput(task.due_at) : defaultDueInput())}" /></div>
    <div class="field span-2"><label for="maintenance-assignee">Zuständig</label><select class="select" id="maintenance-assignee"><option value="">Nicht zugewiesen</option>${users.map((user) => `<option value="${esc(user.id)}" ${task?.assignee_id === user.id ? "selected" : ""}>${esc(user.display_name)}${user.role ? ` · ${esc(user.role)}` : ""}</option>`).join("")}</select></div>
    ${editing ? `<div class="field span-2"><label class="check"><input type="checkbox" id="maintenance-active" ${task.active ? "checked" : ""} /><span>Aufgabe aktiv</span></label></div>` : ""}
  </form>`;
  openFormModal({
    title: editing ? "Prüf- oder Wartungsaufgabe bearbeiten" : "Neue Prüf- oder Wartungsaufgabe",
    size: "wide",
    body,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="maintenance-save">${editing ? "Speichern" : "Aufgabe anlegen"}</button>`,
    submitId: "maintenance-save",
    validate: ({ root }) => {
      if (!root.querySelector("#maintenance-title").value.trim()) return "Bitte einen Titel eingeben.";
      const interval = Number(root.querySelector("#maintenance-interval").value);
      if (!Number.isInteger(interval) || interval < 1 || interval > 3650) return "Das Intervall muss zwischen 1 und 3650 Tagen liegen.";
      const dueValue = root.querySelector("#maintenance-due").value;
      if (!dueValue || !Number.isFinite(new Date(dueValue).getTime())) return "Bitte eine gültige Fälligkeit angeben.";
      return null;
    },
    onSubmit: async ({ root }) => {
      const dueValue = root.querySelector("#maintenance-due").value;
      const payload = {
        title: root.querySelector("#maintenance-title").value.trim(),
        description: root.querySelector("#maintenance-description").value.trim(),
        interval_days: Number(root.querySelector("#maintenance-interval").value),
        due_at: new Date(dueValue).toISOString(),
        assignee_id: root.querySelector("#maintenance-assignee").value || null,
      };
      if (editing) {
        payload.active = root.querySelector("#maintenance-active").checked;
        await api.patch(`/api/maintenance/${task.id}`, payload);
        toast("Wartungsaufgabe gespeichert");
      } else {
        await api.post("/api/maintenance", payload);
        toast("Wartungsaufgabe angelegt");
      }
    },
    refresh,
  });
}

function openCompleteModal(task) {
  const body = `<form class="form-grid" id="maintenance-complete-form">
    <div class="note mb-2">${icon("wrench", 15)}<div><b>${esc(task.title)}</b><br />Intervall: ${esc(intervalLabel(task.interval_days))} · bisher fällig ${esc(fmtDateTime(task.due_at))}</div></div>
    <div class="field"><label for="maintenance-note">Nachweis (erforderlich)</label><textarea class="textarea" id="maintenance-note" maxlength="2000" required placeholder="Was wurde geprüft oder gewartet? Ergebnis, Messwerte, ersetzte Teile …"></textarea></div>
    <div class="field"><label for="maintenance-proof-photo">Foto als Nachweis (optional)</label><input class="input" id="maintenance-proof-photo" type="file" accept="image/*" /><div class="hint">Das Foto wird beim Speichern verkleinert und mit dem Nachweis abgelegt.</div></div>
  </form>`;
  openFormModal({
    title: "Wartung abschließen",
    size: "wide",
    body,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="maintenance-complete-save">${icon("check", 14)} Abschließen</button>`,
    submitId: "maintenance-complete-save",
    validate: ({ root }) => (root.querySelector("#maintenance-note").value.trim().length >= 2 ? null : "Bitte einen Nachweis mit mindestens 2 Zeichen angeben."),
    onSubmit: async ({ root }) => {
      const note = root.querySelector("#maintenance-note").value.trim();
      const file = root.querySelector("#maintenance-proof-photo").files?.[0];
      const photo = file ? await imageFileToDataUrl(file, 1400) : undefined;
      const result = await api.post(`/api/maintenance/${task.id}/complete`, { note, photo });
      toast(`Wartung abgeschlossen · nächste Fälligkeit ${fmtDate(result.next_due_at)}`);
    },
    refresh,
  });
}

page("/maintenance", {
  permission: "inventory.manage",
  hideRoles: ["teacher"],
  title: "Prüfung & Wartung",
  refreshOn: ["maintenance"],
  async load() {
    const [data, refs] = await Promise.all([
      api.get("/api/maintenance", { include_inactive: "1" }),
      api.get("/api/refs"),
    ]);
    return { tasks: data.tasks || [], users: refs.users || [] };
  },
  render(data, ctx) {
    const tasks = data.tasks || [];
    const users = data.users || [];
    const active = tasks.filter((task) => task.active);
    const overdue = active.filter((task) => task.overdue);
    const today = active.filter((task) => task.due_today);
    const upcoming = active.filter((task) => task.due_state === "upcoming");
    return `<div class="page">
      ${pageHeader({
        title: "Prüfung & Wartung",
        sub: "Wiederkehrende Prüfungen und Wartungen mit Zuständigkeit, Fälligkeit und Nachweis.",
        actions: `<button class="btn btn--primary" id="maintenance-new">${icon("plus", 15)} Neue Aufgabe</button>`,
      })}
      <div class="widgets">
        <div class="card stat ${overdue.length ? "stat--crit" : "stat--ok"} w-3"><div class="stat-label">${icon("alert", 13)} Überfällig</div><div class="stat-value">${overdue.length}</div><div class="stat-foot">sofort erledigen</div></div>
        <div class="card stat ${today.length ? "stat--warn" : ""} w-3"><div class="stat-label">${icon("clock", 13)} Heute fällig</div><div class="stat-value">${today.length}</div><div class="stat-foot">bis Tagesende</div></div>
        <div class="card stat w-3"><div class="stat-label">${icon("calendar", 13)} Nächste 7 Tage</div><div class="stat-value">${upcoming.length}</div><div class="stat-foot">geplante Prüfungen</div></div>
        <div class="card stat w-3"><div class="stat-label">${icon("wrench", 13)} Aktiv</div><div class="stat-value">${active.length}</div><div class="stat-foot">${tasks.length - active.length} inaktiv</div></div>
      </div>
      ${tasks.length
        ? `<div class="grid grid--2 mt-2">${tasks.map((task) => taskCard(task, users)).join("")}</div>`
        : `<div class="card mt-2"><div class="card-body">${emptyState({ iconName: "wrench", title: "Keine Prüf- oder Wartungsaufgaben", text: "Legen Sie wiederkehrende Aufgaben an, damit Fälligkeiten im Tagesüberblick und Team-Dashboard erscheinen.", action: `<button class="btn btn--soft btn--sm" id="maintenance-new-empty">${icon("plus", 13)} Aufgabe anlegen</button>` })}</div></div>`}
    </div>`;
  },
  mount(root, data) {
    const tasks = data.tasks || [];
    const users = data.users || [];
    const byId = (id) => tasks.find((task) => task.id === id);
    root.querySelector("#maintenance-new")?.addEventListener("click", () => openTaskModal(null, users));
    root.querySelector("#maintenance-new-empty")?.addEventListener("click", () => openTaskModal(null, users));
    root.querySelectorAll("[data-edit-task]").forEach((button) => {
      button.addEventListener("click", () => {
        const task = byId(button.getAttribute("data-edit-task"));
        if (task) openTaskModal(task, users);
      });
    });
    root.querySelectorAll("[data-complete-task]").forEach((button) => {
      button.addEventListener("click", () => {
        const task = byId(button.getAttribute("data-complete-task"));
        if (task) openCompleteModal(task);
      });
    });
    root.querySelectorAll("[data-toggle-task]").forEach((button) => {
      button.addEventListener("click", async () => {
        const task = byId(button.getAttribute("data-toggle-task"));
        if (!task) return;
        try {
          await api.patch(`/api/maintenance/${task.id}`, { active: !task.active });
          toast(task.active ? "Aufgabe deaktiviert" : "Aufgabe aktiviert");
          await refresh();
        } catch (error) {
          toast(error.message, "error");
        }
      });
    });
    root.querySelectorAll("[data-delete-task]").forEach((button) => {
      button.addEventListener("click", async () => {
        const task = byId(button.getAttribute("data-delete-task"));
        if (!task) return;
        const ok = await confirmDialog({
          title: "Wartungsaufgabe löschen?",
          text: `„${task.title}“ und alle Nachweise werden dauerhaft gelöscht.`,
          confirmLabel: "Löschen",
          danger: true,
        });
        if (!ok) return;
        try {
          await api.del(`/api/maintenance/${task.id}`);
          toast("Wartungsaufgabe gelöscht");
          await refresh();
        } catch (error) {
          toast(error.message, "error");
        }
      });
    });
  },
});

export { assigneeLabel, dateTimeInput, intervalLabel, taskCard };
