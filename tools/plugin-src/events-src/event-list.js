import { api } from "./plugin-api.js";
import { badge, emptyState, esc, fmtTime, icon, PRIORITY } from "/js/ui.js";
import { pageHeader } from "/js/views/shared.js";
import { openEventModal, openTemplateList } from "./event-modals.js";
import { openCalendarSubscribe } from "/js/views/calendar.js";
import { euro, eventStatusLabel, eventTypeLabel, priorityKind, statusKind } from "./event-shared.js";

const eventListView = {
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
      api.get("/api/event-templates").catch(() => ({ templates: [] })),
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
      ["Personaleinsatz", stats.crew_assignments || 0, "users", "neutral"],
    ];
    return `<div class="page">
      ${pageHeader({
        title: "Veranstaltungen & Technik",
        sub: "Technik, Personal, Zeitplan, Aufgaben, Budget und Sicherheit an einem Ort.",
        actions: `<button class="btn btn--soft" id="event-subscribe">${icon("calendar", 15)} Kalender</button><a class="btn btn--soft" href="/api/calendar/export.ics" download>${icon("download", 15)} ICS</a>
          <a class="btn ${data.past ? "" : "btn--soft"}" href="#/plugins/events${data.past ? "" : "?past=1"}">${data.past ? "Kommende" : "Vergangene"}</a>
          <button class="btn" id="event-templates">${icon("layers", 15)} Vorlagen</button>
          ${ctx.has("export.data") ? `<a class="btn btn--soft" href="/api/events-export">${icon("download", 15)} CSV</a>` : ""}
          ${canManage ? `<button class="btn btn--primary" id="new-event">${icon("plus", 16)} Veranstaltung planen</button>` : ""}`,
      })}
      <div class="event-stats">${statCards.map(([label, value, iconName, tone]) => `<div class="event-stat event-stat--${tone}">${icon(iconName, 16)}<div><b>${value}</b><span>${label}</span></div></div>`).join("")}</div>
      <div class="row row--wrap mt-2" style="gap:6px">
        <a class="chip chip--button ${!data.status ? "chip--accent" : ""}" href="#/plugins/events${data.past ? "?past=1" : ""}">Alle</a>
        <a class="chip chip--button ${data.status === "planning,setup" ? "chip--accent" : ""}" href="#/plugins/events?status=planning,setup${data.past ? "&past=1" : ""}">In Planung</a>
        <a class="chip chip--button ${data.status === "live,teardown" ? "chip--accent" : ""}" href="#/plugins/events?status=live,teardown${data.past ? "&past=1" : ""}">Durchführung</a>
        <a class="chip chip--button ${data.status === "done" ? "chip--accent" : ""}" href="#/plugins/events?status=done${data.past ? "&past=1" : ""}">Abgeschlossen</a>
      </div>
      ${events.length ? `<div class="grid grid--2 mt-2">${events.map((event) => {
        const taskPercent = event.task_count ? Math.round((event.task_done || 0) / event.task_count * 100) : 0;
        return `<a class="event-card event-card--rich" href="#/plugins/events/${esc(event.id)}">
          <div class="event-date"><b>${new Date(event.starts_at).getDate()}</b><span>${new Date(event.starts_at).toLocaleDateString("de-DE", { month: "short" })}</span></div>
          <div class="grow">
            <div class="row between" style="gap:8px"><b>${esc(event.title)}</b>${badge(eventStatusLabel(event.status), statusKind(event.status))}</div>
            <div class="row row--wrap mt-1" style="gap:5px">${badge(eventTypeLabel(event.event_type), "neutral")}${badge(PRIORITY[event.priority]?.[0] || "Normal", priorityKind(event.priority))}</div>
            <div class="faint tiny mt-1">${icon("clock", 11)} ${esc(fmtTime(event.starts_at))}–${esc(fmtTime(event.ends_at))} · ${esc(event.room_name || "ohne Raum")} · ${esc(event.organizer_name || "")}</div>
            <div class="row row--wrap mt-2" style="gap:6px">
              <span class="chip">${icon("check", 11)} ${event.task_done || 0}/${event.task_count || 0} Aufgaben</span>
              <span class="chip">${icon("box", 11)} ${event.equipment_count || 0} Geräte</span>
              <span class="chip">${icon("users", 11)} ${event.crew_count || 0} Personen</span>
              ${event.equipment_issues ? `<span class="chip chip--crit">${icon("alert", 11)} ${event.equipment_issues} Technik prüfen</span>` : ""}
              ${event.task_overdue ? `<span class="chip chip--crit">${icon("clock", 11)} ${event.task_overdue} überfällig</span>` : ""}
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
  },
};

export { eventListView };
