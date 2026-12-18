import { api } from "../api.js";
import { page } from "../router.js";
import { badge, emptyState, esc, fmtDate, fmtDateTime, fmtTime, icon, priorityBadge, timeAgo } from "../ui.js";
import { pageHeader } from "./shared.js";

function taskLink(task) {
  return `<a class="list-item list-item--link ${task.overdue ? "task-list-row--overdue" : ""}" href="#/tasks/task/${esc(task.id)}" style="text-decoration:none">
    <div class="list-main">
      <div class="list-title">${esc(task.title)}</div>
      <div class="list-sub">${esc(task.project_key || "")} ${esc(task.project_name || "")} · ${task.due_at ? esc(task.overdue ? `überfällig seit ${fmtDate(task.due_at)}` : fmtDateTime(task.due_at)) : "ohne Fälligkeit"}${task.status ? ` · ${esc(task.status)}` : ""}</div>
    </div>
    <div class="list-side">${priorityBadge(task.priority)}</div>
  </a>`;
}

function loanLink(loan, showTeacher = false) {
  const tone = loan.status === "overdue" ? "crit" : loan.status === "requested" ? "warn" : "info";
  return `<a class="list-item list-item--link" href="#/loans/${esc(loan.id)}" style="text-decoration:none">
    <div class="list-main">
      <div class="list-title">${esc(loan.item_names || "Reservierung")}</div>
      <div class="list-sub">${esc(loan.code)}${showTeacher && loan.teacher_name ? ` · ${esc(loan.teacher_name)}` : ""}${loan.room_name ? ` · ${esc(loan.room_name)}` : ""} · ${loan.status === "requested" ? "angefragt" : `fällig ${esc(fmtDateTime(loan.due_at))}`}</div>
    </div>
    <div class="list-side">${badge({ requested: "Angefragt", approved: "Genehmigt", issued: "Ausgeliehen", overdue: "Überfällig" }[loan.status] || loan.status, tone)}</div>
  </a>`;
}

function printLink(print) {
  const ready = print.status === "completed";
  return `<a class="list-item list-item--link" href="#/prints/${esc(print.id)}" style="text-decoration:none">
    <div class="list-main">
      <div class="list-title">${esc(print.title)}</div>
      <div class="list-sub">${esc(print.code)} · ${ready ? `abholbereit${print.pickup_location ? ` · ${esc(print.pickup_location)}` : ""}${print.pickup_code ? ` · Code ${esc(print.pickup_code)}` : ""}` : print.eta_at ? `voraussichtlich fertig ${esc(fmtDateTime(print.eta_at))}` : "in Bearbeitung"}</div>
    </div>
    <div class="list-side">${badge(ready ? "Abholbereit" : print.status === "printing" ? "Druckt" : print.status === "paused" ? "Pausiert" : "Warteschlange", ready ? "ok" : print.status === "paused" ? "warn" : "info")}</div>
  </a>`;
}

page("/my-day", {
  title: "Mein Tag",
  refreshOn: ["tasks", "events", "loans", "prints", "notifications"],
  async load() {
    return api.get("/api/my-day");
  },
  render(data, ctx) {
    const tasks = data.tasks || { list: [], overdue: [], today: [] };
    const loans = data.loans || { mine: [], pickups: [], returns: [], overdue_count: 0 };
    const events = data.events || [];
    const eventTasks = data.event_tasks || [];
    const prints = data.prints || [];
    const notifications = data.notifications || [];
    const staff = loans.pickups.length || loans.returns.length || loans.overdue_count;
    const period = data.schedule?.current_period;
    const greetingHour = new Date().getHours();
    const greeting = greetingHour < 11 ? "Guten Morgen" : greetingHour < 15 ? "Guten Tag" : "Guten Abend";
    const upcomingTasks = tasks.list.filter((task) => !task.overdue && !tasks.today.some((entry) => entry.id === task.id)).slice(0, 12);
    const readyPrints = prints.filter((print) => print.status === "completed");
    return `<div class="page my-day-page">
      ${pageHeader({
        title: `${greeting}, ${esc((ctx.user?.display_name || "").split(" ")[0])}`,
        sub: `Mein Tag · ${esc(new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" }))}${period ? ` · ${esc(period.label)}` : ""}`,
        actions: `<a class="btn btn--soft" href="#/tasks">${icon("list", 15)} Aufgaben</a><a class="btn btn--primary" href="#/calendar">${icon("calendar", 15)} Kalender</a>`,
      })}

      <div class="widgets">
        <div class="card stat ${tasks.overdue.length ? "stat--crit" : "stat--ok"} w-3"><div class="stat-label">${icon("alert", 13)} Überfällige Aufgaben</div><div class="stat-value">${tasks.overdue.length}</div><div class="stat-foot">${tasks.today.length} heute fällig</div></div>
        <div class="card stat ${loans.mine.some((loan) => loan.status === "overdue") ? "stat--crit" : "stat--info"} w-3"><div class="stat-label">${icon("clock", 13)} Meine Ausleihen</div><div class="stat-value">${loans.mine.length}</div><div class="stat-foot">${loans.mine.filter((loan) => loan.status === "overdue").length} überfällig</div></div>
        <div class="card stat w-3"><div class="stat-label">${icon("star", 13)} Veranstaltungen</div><div class="stat-value">${events.length}</div><div class="stat-foot">${eventTasks.length} offene Aufgaben</div></div>
        <div class="card stat ${readyPrints.length ? "stat--ok" : ""} w-3"><div class="stat-label">${icon("printer", 13)} 3D-Druck</div><div class="stat-value">${prints.length}</div><div class="stat-foot">${readyPrints.length} abholbereit</div></div>
      </div>

      <div class="grid grid--2 mt-2">
        <div class="card">
          <div class="card-head">${icon("check", 17)}<h3>Meine Aufgaben</h3><span class="grow"></span><span class="faint tiny">${tasks.open_count || 0} offen</span></div>
          <div class="card-body card-body--flush">
            ${tasks.overdue.length ? `<div class="list">${tasks.overdue.slice(0, 8).map(taskLink).join("")}</div>` : ""}
            ${tasks.today.length ? `<div class="section-title" style="padding:10px 14px 4px">Heute fällig</div><div class="list">${tasks.today.slice(0, 10).map(taskLink).join("")}</div>` : ""}
            ${upcomingTasks.length ? `<div class="section-title" style="padding:10px 14px 4px">Demnächst</div><div class="list">${upcomingTasks.map(taskLink).join("")}</div>` : ""}
            ${!tasks.overdue.length && !tasks.today.length && !upcomingTasks.length ? emptyState({ iconName: "check", title: "Keine offenen Aufgaben", text: "Für heute und die nächsten Tage ist nichts zugewiesen.", action: `<a class="btn btn--soft btn--sm" href="#/tasks">Aufgaben öffnen</a>` }) : ""}
          </div>
        </div>

        <div class="card">
          <div class="card-head">${icon("calendar", 17)}<h3>Ausleihen & Rückgaben</h3><span class="grow"></span><a class="card-link" href="#/loans">Meine ${icon("chevron-right", 13)}</a></div>
          <div class="card-body card-body--flush">
            ${loans.mine.length ? `<div class="list">${loans.mine.slice(0, 12).map((loan) => loanLink(loan)).join("")}</div>` : emptyState({ iconName: "check", title: "Keine eigenen Ausleihen", text: "Aktive Reservierungen und Ausleihen erscheinen hier.", action: `${ctx.has("lending.request") ? `<a class="btn btn--soft btn--sm" href="#/reserve">Gerät reservieren</a>` : ""}` })}
            ${staff ? `<div class="divider"></div><div class="card-body" style="padding-top:12px">
              <div class="row between"><b class="small">${icon("scan", 14)} Ausleihtheke heute</b>${loans.overdue_count ? `<span class="chip chip--crit">${loans.overdue_count} überfällig</span>` : `<span class="faint tiny">alles im Zeitplan</span>`}</div>
              ${loans.pickups.length ? `<div class="section-title mt-2">Abholungen</div><div class="list">${loans.pickups.slice(0, 6).map((loan) => loanLink(loan, true)).join("")}</div>` : ""}
              ${loans.returns.length ? `<div class="section-title mt-2">Offene Rückgaben</div><div class="list">${loans.returns.slice(0, 6).map((loan) => loanLink(loan, true)).join("")}</div>` : ""}
            </div>` : ""}
          </div>
        </div>

        <div class="card">
          <div class="card-head">${icon("star", 17)}<h3>Veranstaltungen & Schichten</h3><span class="grow"></span><a class="card-link" href="#/events">Alle ${icon("chevron-right", 13)}</a></div>
          <div class="card-body card-body--flush">
            ${events.length || eventTasks.length ? `<div class="list">
              ${events.map((event) => `<a class="list-item list-item--link" href="#/events/${esc(event.id)}" style="text-decoration:none">
                <div class="list-main"><div class="list-title">${esc(event.title)}</div><div class="list-sub">${esc(fmtDateTime(event.starts_at))}–${esc(fmtTime(event.ends_at))}${event.room_name ? ` · ${esc(event.room_name)}` : ""}${event.crew_role ? ` · ${esc(event.crew_role)}` : event.id ? " · Organisation" : ""}${event.shift_starts_at ? ` · Schicht ${esc(fmtTime(event.shift_starts_at))}–${esc(fmtTime(event.shift_ends_at))}` : ""}</div>
                ${event.my_open_tasks ? `<div class="faint tiny">${event.my_open_tasks} offene Aufgabe${event.my_open_tasks === 1 ? "" : "n"}</div>` : ""}</div>
                <div class="list-side">${badge({ planning: "Planung", setup: "Aufbau", live: "Läuft", teardown: "Abbau", done: "Fertig" }[event.status] || event.status, event.status === "live" ? "ok" : "info")}</div></a>`).join("")}
              ${eventTasks.filter((task) => !events.some((event) => event.id === task.event_id)).slice(0, 8).map((task) => `<a class="list-item list-item--link" href="#/events/${esc(task.event_id)}?tab=tasks" style="text-decoration:none">
                <div class="list-main"><div class="list-title">${esc(task.title)}</div><div class="list-sub">${esc(task.event_title)}${task.due_at ? ` · fällig ${esc(fmtDate(task.due_at))}` : ""}</div></div>
                <div class="list-side">${priorityBadge(task.priority)}</div></a>`).join("")}
            </div>` : emptyState({ iconName: "calendar", title: "Keine Veranstaltungen", text: "Eigene Schichten und Veranstaltungen der nächsten Tage erscheinen hier.", action: ctx.has("events.view") ? `<a class="btn btn--soft btn--sm" href="#/events">Veranstaltungen öffnen</a>` : "" })}
          </div>
        </div>

        <div class="card">
          <div class="card-head">${icon("printer", 17)}<h3>3D-Druck & Abholung</h3><span class="grow"></span><a class="card-link" href="#/prints">Alle ${icon("chevron-right", 13)}</a></div>
          <div class="card-body card-body--flush">
            ${prints.length ? `<div class="list">${prints.map(printLink).join("")}</div>` : emptyState({ iconName: "printer", title: "Keine Druckaufträge", text: "Eigene laufende und abholbereite Drucke erscheinen hier.", action: ctx.has("prints.request") ? `<a class="btn btn--soft btn--sm" href="#/prints">Druckaufträge öffnen</a>` : "" })}
          </div>
        </div>

        <div class="card">
          <div class="card-head">${icon("bell", 17)}<h3>Benachrichtigungen</h3><span class="grow"></span><button class="btn btn--sm btn--ghost" data-open-notifications>Alle öffnen</button></div>
          <div class="card-body card-body--flush">
            ${notifications.length ? `<div class="list">${notifications.map((notice) => `<div class="list-item"><div class="list-dot" style="color:${notice.level === "crit" ? "var(--danger)" : notice.level === "warn" ? "var(--warn)" : "var(--accent)"}">${icon(notice.level === "crit" ? "alert" : "bell", 15)}</div>
              <div class="list-main"><div class="list-title">${esc(notice.title)}</div><div class="list-sub">${esc(notice.body || "")}</div></div>
              <div class="list-side faint tiny">${esc(timeAgo(notice.created_at))}</div></div>`).join("")}</div>` : emptyState({ iconName: "bell", title: "Nichts Neues", text: "Neue Hinweise zu Aufgaben, Ausleihen und Veranstaltungen erscheinen hier." })}
          </div>
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelectorAll("[data-open-notifications]").forEach((button) => {
      button.addEventListener("click", () => ctx.openNotifications?.());
    });
  },
});
