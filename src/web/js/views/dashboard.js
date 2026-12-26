import { api } from "../api.js";
import { page, refresh } from "../router.js";
import { badge, emptyState, esc, fmtDate, fmtDateTime, fmtTime, fmtUptime, icon, printStatusBadge, priorityBadge, ticketStatusBadge, timeAgo, traffic } from "../ui.js";
import { dueTone, openReturnLoan, pageHeader } from "./shared.js";
import { roomText } from "../../../shared/domain.js";

const openFolds = new Set();
function moreHtml(count, href, label) {
  if (count <= 0) return "";
  return `<div class="dash-more"><a href="#${href}">+${count} ${esc(label)} ${icon("chevron-right", 12)}</a></div>`;
}
function systemStatusLabel(overall) {
  return overall === "ok" ? "Alles in Ordnung" : overall === "warn" ? "Einige Punkte prüfen" : overall === "crit" ? "Kritische Punkte vorhanden" : "Keine Daten";
}

function teacherTaskRow(task) {
  return `<a class="list-item list-item--link ${task.overdue ? "task-list-row--overdue" : ""}" href="#/tasks/task/${esc(task.id)}" style="text-decoration:none">
    <div class="list-main">
      <div class="list-title">${esc(task.title)}</div>
      <div class="list-sub">${esc(task.project_key || "")} ${esc(task.project_name || "")} · ${task.due_at ? esc(task.overdue ? `überfällig seit ${fmtDate(task.due_at)}` : fmtDateTime(task.due_at)) : "ohne Fälligkeit"}${task.status ? ` · ${esc(task.status)}` : ""}</div>
    </div>
    <div class="list-side">${priorityBadge(task.priority)}</div>
  </a>`;
}
function teacherTasksCard(tasks) {
  const overdue = tasks.overdue || [];
  const today = tasks.today || [];
  const upcomingAll = (tasks.list || []).filter((task) => !task.overdue && !today.some((entry) => entry.id === task.id));
  const upcoming = upcomingAll.slice(0, 4);
  const hidden = Math.max(0, overdue.length - 4) + Math.max(0, today.length - 4) + Math.max(0, upcomingAll.length - 4);
  return `<div class="card w-6">
    <div class="card-head">${icon("check", 17)}<h3>Meine Aufgaben</h3><span class="grow"></span>${overdue.length ? `<span class="chip chip--crit">${overdue.length} überfällig</span>` : ""}<a class="card-link" href="#/tasks">Alle ${icon("chevron-right", 13)}</a></div>
    <div class="card-body card-body--flush">
      ${overdue.length ? `<div class="list">${overdue.slice(0, 4).map(teacherTaskRow).join("")}</div>` : ""}
      ${today.length ? `<div class="section-title" style="padding:10px 14px 4px">Heute fällig</div><div class="list">${today.slice(0, 4).map(teacherTaskRow).join("")}</div>` : ""}
      ${upcoming.length ? `<div class="section-title" style="padding:10px 14px 4px">Demnächst</div><div class="list">${upcoming.map(teacherTaskRow).join("")}</div>` : ""}
      ${!overdue.length && !today.length && !upcoming.length ? emptyState({ iconName: "check", title: "Keine offenen Aufgaben", text: "Für heute und die nächsten Tage ist nichts zugewiesen.", action: `<a class="btn btn--soft btn--sm" href="#/tasks">Aufgaben öffnen</a>` }) : ""}
      ${moreHtml(hidden, "/tasks", "weitere Aufgaben")}
    </div>
  </div>`;
}
function teacherEventsCard(events, eventTasks, canOpen = true) {
  const otherTasks = eventTasks.filter((task) => !events.some((event) => event.id === task.event_id));
  const hidden = Math.max(0, events.length - 4) + Math.max(0, otherTasks.length - 4);
  const itemTag = canOpen ? "a" : "div";
  const itemClass = `list-item${canOpen ? " list-item--link" : ""}`;
  const linkAttrs = (href) => canOpen ? ` href="${href}" style="text-decoration:none"` : "";
  return `<div class="card w-6">
    <div class="card-head">${icon("star", 17)}<h3>Veranstaltungen & Schichten</h3><span class="grow"></span>${canOpen ? `<a class="card-link" href="#/events">Alle ${icon("chevron-right", 13)}</a>` : ""}</div>
    <div class="card-body card-body--flush">
      ${events.length || eventTasks.length ? `<div class="list">
        ${events.slice(0, 4).map((event) => `<${itemTag} class="${itemClass}"${linkAttrs(`#/events/${esc(event.id)}`)}>
          <div class="list-main"><div class="list-title">${esc(event.title)}</div><div class="list-sub">${esc(fmtDateTime(event.starts_at))}–${esc(fmtTime(event.ends_at))}${event.room_name ? ` · ${esc(event.room_name)}` : ""}${event.crew_role ? ` · ${esc(event.crew_role)}` : event.id ? " · Organisation" : ""}${event.shift_starts_at ? ` · Schicht ${esc(fmtTime(event.shift_starts_at))}–${esc(fmtTime(event.shift_ends_at))}` : ""}</div>
          ${event.my_open_tasks ? `<div class="faint tiny">${event.my_open_tasks} offene Aufgabe${event.my_open_tasks === 1 ? "" : "n"}</div>` : ""}</div>
          <div class="list-side">${badge({ planning: "Planung", setup: "Aufbau", live: "Läuft", teardown: "Abbau", done: "Fertig" }[event.status] || event.status, event.status === "live" ? "ok" : "info")}</div></${itemTag}>`).join("")}
        ${otherTasks.slice(0, 4).map((task) => `<${itemTag} class="${itemClass}"${linkAttrs(`#/events/${esc(task.event_id)}?tab=tasks`)}>
          <div class="list-main"><div class="list-title">${esc(task.title)}</div><div class="list-sub">${esc(task.event_title)}${task.due_at ? ` · fällig ${esc(fmtDate(task.due_at))}` : ""}</div></div>
          <div class="list-side">${priorityBadge(task.priority)}</div></${itemTag}>`).join("")}
      </div>` : emptyState({ iconName: "calendar", title: "Keine Veranstaltungen", text: "Eigene Schichten und Veranstaltungen der nächsten Tage erscheinen hier.", action: canOpen ? `<a class="btn btn--soft btn--sm" href="#/events">Veranstaltungen öffnen</a>` : "" })}
      ${canOpen ? moreHtml(hidden, "/events", "weitere Einträge") : ""}
    </div>
  </div>`;
}
function teacherLoanRow(loan, showTeacher = false) {
  const tone = loan.status === "overdue" ? "crit" : loan.status === "requested" ? "warn" : "info";
  return `<a class="list-item list-item--link" href="#/loans/${esc(loan.id)}" style="text-decoration:none">
    <div class="list-main">
      <div class="list-title">${esc(loan.item_names || "Reservierung")}</div>
      <div class="list-sub">${esc(loan.code)}${showTeacher && loan.teacher_name ? ` · ${esc(loan.teacher_name)}` : ""}${loan.room_name ? ` · ${esc(loan.room_name)}` : ""} · ${loan.status === "requested" ? "angefragt" : `fällig ${esc(fmtDateTime(loan.due_at))}`}</div>
    </div>
    <div class="list-side">${badge({ requested: "Angefragt", approved: "Genehmigt", issued: "Ausgeliehen", overdue: "Überfällig" }[loan.status] || loan.status, tone)}</div>
  </a>`;
}
function teacherStaffLoansCard(loans) {
  const pickups = loans.pickups || [];
  const returns = loans.returns || [];
  const overdue = loans.overdue_count || 0;
  return `<div class="card w-6">
    <div class="card-head">${icon("scan", 17)}<h3>Ausleihtheke heute</h3><span class="grow"></span>${overdue ? `<span class="chip chip--crit">${overdue} überfällig</span>` : `<span class="faint tiny">alles im Zeitplan</span>`}<a class="card-link" href="#/lending">Theke ${icon("chevron-right", 13)}</a></div>
    <div class="card-body card-body--flush">
      ${pickups.length ? `<div class="section-title" style="padding:10px 14px 4px">Abholungen</div><div class="list">${pickups.slice(0, 4).map((loan) => teacherLoanRow(loan, true)).join("")}</div>` : ""}
      ${returns.length ? `<div class="section-title" style="padding:10px 14px 4px">Offene Rückgaben</div><div class="list">${returns.slice(0, 4).map((loan) => teacherLoanRow(loan, true)).join("")}</div>` : ""}
    </div>
  </div>`;
}
function teacherLoansCard(loans, ctx) {
  return `<div class="card w-8">
    <div class="card-head">${icon("clock", 17)}<h3>Meine Ausleihen</h3><span class="grow"></span><a class="card-link" href="#/loans">Alle ${icon("chevron-right", 13)}</a></div>
    <div class="card-body card-body--flush">
      ${loans.length ? `<div class="list">${loans.slice(0, 5).map(teacherLoanRow).join("")}</div>` : emptyState({ iconName: "check", title: "Keine eigenen Ausleihen", text: "Aktive Reservierungen und Ausleihen erscheinen hier.", action: `${ctx.has("lending.request") && ctx.user?.role !== "teacher" ? `<a class="btn btn--soft btn--sm" href="#/reserve">Gerät reservieren</a>` : ""}` })}
      ${moreHtml(loans.length - 5, "/loans", "weitere Ausleihen")}
    </div>
  </div>`;
}
function teacherPrintsCard(prints, ctx) {
  const canOpen = ctx.has("prints.request") && ctx.has("plugin.3d-print.use");
  const itemTag = canOpen ? "a" : "div";
  const itemClass = `list-item${canOpen ? " list-item--link" : ""}`;
  return `<div class="card w-6">
    <div class="card-head">${icon("printer", 17)}<h3>3D-Druck & Abholung</h3><span class="grow"></span>${canOpen ? `<a class="card-link" href="#/prints">Alle ${icon("chevron-right", 13)}</a>` : ""}</div>
    <div class="card-body card-body--flush">
      ${prints.length ? `<div class="list">${prints.slice(0, 5).map((print) => {
        const ready = print.status === "completed";
        return `<${itemTag} class="${itemClass}"${canOpen ? ` href="#/prints/${esc(print.id)}" style="text-decoration:none"` : ""}>
          <div class="list-main">
            <div class="list-title">${esc(print.title)}</div>
            <div class="list-sub">${esc(print.code)} · ${ready ? `abholbereit${print.pickup_location ? ` · ${esc(print.pickup_location)}` : ""}${print.pickup_code ? ` · Code ${esc(print.pickup_code)}` : ""}` : print.eta_at ? `voraussichtlich fertig ${esc(fmtDateTime(print.eta_at))}` : "in Bearbeitung"}</div>
          </div>
          <div class="list-side">${badge(ready ? "Abholbereit" : print.status === "printing" ? "Druckt" : print.status === "paused" ? "Pausiert" : "Warteschlange", ready ? "ok" : print.status === "paused" ? "warn" : "info")}</div>
        </${itemTag}>`;
      }).join("")}</div>` : emptyState({ iconName: "printer", title: "Keine Druckaufträge", text: "Eigene laufende und abholbereite Drucke erscheinen hier.", action: canOpen ? `<a class="btn btn--soft btn--sm" href="#/prints">Druckaufträge öffnen</a>` : "" })}
      ${canOpen ? moreHtml(prints.length - 5, "/prints", "weitere Druckaufträge") : ""}
    </div>
  </div>`;
}
function printsQueueCard(prints, canOpen = true) {
  return `<div class="card w-6">
    <div class="card-head">${icon("printer", 17)}<h3>3D-Druck-Warteschlange</h3><span class="grow"></span>${canOpen ? `<a class="card-link" href="#/prints">Alle Aufträge ${icon("chevron-right", 13)}</a>` : ""}</div>
    <div class="card-body card-body--flush">
      ${prints.length ? `<div class="list">${prints.slice(0, 4).map((job) => `<div class="list-item"><div class="list-dot" style="color:${esc(job.color_hex || "#1f5c43")}">${icon("layers", 17)}</div>
        <div class="list-main"><div class="list-title">${esc(job.title)}</div>
          <div class="list-sub">${esc(job.teacher_name || "")} · ${esc(job.printer_name || "nicht zugewiesen")} · ${esc(job.code)}</div>
          ${job.status === "printing" ? `<div class="progress progress--thin mt-1"><div class="progress-bar" style="width:${Math.max(2, job.progress || 0)}%"></div></div>` : ""}
        </div>
        <div class="list-side">${printStatusBadge(job.status)}
          ${job.status === "printing" ? `<div class="faint tiny mt-1">${Math.round(job.progress || 0)}% · voraussichtlich ${esc(fmtTime(job.eta_at))}</div>` : ""}</div></div>`).join("")}</div>` : emptyState({ iconName: "printer", title: "Die Druckwarteschlange ist leer", text: "Lehrkräfte können Modelle auf der 3D-Druck-Seite einreichen." })}
      ${canOpen ? moreHtml(prints.length - 4, "/prints", "weitere Aufträge") : ""}
    </div>
  </div>`;
}
function greeting() {
  const hour = new Date().getHours();
  if (hour < 11)
    return "Guten Morgen";
  if (hour < 15)
    return "Guten Tag";
  if (hour < 19)
    return "Guten Abend";
  return "Guten Abend";
}
function dueLabel(ts) {
  const diff = ts - Date.now();
  if (diff < 0)
    return `überfällig ${timeAgo(ts)}`;
  if (diff < 3600000)
    return `in ${Math.max(1, Math.round(diff / 60000))} Min.`;
  if (diff < 86400000)
    return `in ${Math.round(diff / 3600000)} Std.`;
  return fmtDateTime(ts);
}
function loanRow(loan, staff, canViewLoan) {
  const tone = loan.status === "overdue" ? "crit" : dueTone(loan.due_at);
  return `<div class="list-item">
    <span class="traffic traffic--${tone === "crit" ? "crit" : tone === "warn" ? "warn" : "ok"}"></span>
    <div class="list-main">
      <div class="list-title">${esc(loan.teacher_name || "Lehrkraft")} <span class="faint">·</span> <span class="muted">${esc(loan.item_names || "")}</span></div>
      <div class="list-sub">${esc(loan.room_name || "Kein Raum")} · ${esc(loan.code)} ${loan.status === "overdue" ? "· überfällig" : `· fällig ${esc(fmtTime(loan.due_at))}`}</div>
    </div>
    <div class="list-side">
      <div class="small ${tone === "crit" ? "danger-text" : tone === "warn" ? "warn-text" : "muted"}">${esc(dueLabel(loan.due_at))}</div>
      <div class="row" style="gap:4px;justify-content:flex-end;margin-top:2px">
        ${staff ? `<button class="btn btn--sm btn--ghost" type="button" data-return-loan="${esc(loan.id)}">Zurückgeben</button>` : ""}
        ${canViewLoan ? `<a class="btn btn--sm btn--ghost" href="#/loans/${esc(loan.id)}">Öffnen</a>` : ""}
      </div>
    </div>
  </div>`;
}
function networkCard(network, canViewRooms = false, canOpen = true) {
  const score = network?.score;
  const level = score == null ? "unknown" : score >= 75 ? "good" : score >= 45 ? "warn" : "crit";
  const poorAll = network?.poor || [];
  const poor = poorAll.slice(0, 3);
  return `<div class="card w-6">
    <div class="card-head">${icon("wifi", 17)}<h3>Netzwerkzustand</h3><span class="grow"></span>
      ${canOpen ? `<a class="card-link" href="#/monitoring">Monitor ${icon("chevron-right", 13)}</a>` : ""}</div>
    <div class="card-body">
      <div class="row" style="gap:16px;align-items:flex-start">
        <div>
          <div class="stat-value ${level === "crit" ? "danger-text" : level === "warn" ? "warn-text" : "ok-text"}">${score ?? "—"}<small>/100</small></div>
          <div class="faint tiny">durchschnittliche Raumqualität</div>
          <div class="mt-1">${traffic(level, level === "good" ? "Gesund" : level === "warn" ? "Beeinträchtigt" : level === "crit" ? "Kritisch" : "Keine Daten")}</div>
        </div>
        <div class="grow">
          ${poor.length ? `<div class="section-title">Räume mit Handlungsbedarf</div>${poor.map((room) => `<div class="row between" style="padding:5px 0;border-bottom:1px solid var(--border-soft)">
                    <div class="row" style="gap:8px">${traffic(room.level)}${canViewRooms ? `<a href="#/rooms/${esc(room.room_id)}" style="color:var(--text)">${esc(roomText(room.name))}</a>` : `<span>${esc(roomText(room.name))}</span>`}
                    <span class="faint tiny">${esc(room.building || "")}</span></div>
                    <span class="small ${room.level === "crit" ? "danger-text" : "warn-text"}">${room.score}/100</span></div>`).join("")}${poorAll.length > 3 ? `<div class="faint tiny" style="padding-top:4px">+${poorAll.length - 3} weitere Räume</div>` : ""}` : `<div class="section-title">Alle Räume</div><div class="ok-text small">${icon("check", 14)} In den letzten 24 Stunden wurden keine Qualitätsprobleme festgestellt.</div>`}
          ${network?.outages?.length ? `<div class="note note--danger mt-2">${icon("alert", 14)}<div><b>${network.outages.length} aktive Störung${network.outages.length === 1 ? "" : "en"}</b><br>${esc(network.outages[0].cause || network.outages[0].room_name || "Netzwerkstörung")}</div></div>` : ""}
        </div>
      </div>
    </div>
  </div>`;
}
function inventoryCard(dash, canManage) {
  const counts = Object.fromEntries((dash.inventory || []).map((c) => [c.status, c.c]));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const bar = (label, key, color) => {
    const value = counts[key] || 0;
    return `<div class="row between" style="padding:3px 0"><span class="small muted">${label}</span><span class="small num" style="color:${color}">${value}</span></div>`;
  };
  return `<div class="card w-6">
    <div class="card-head">${icon("box", 17)}<h3>Gerätestatus</h3><span class="grow"></span><a class="card-link" href="#/inventory">Inventar ${icon("chevron-right", 13)}</a></div>
    <div class="card-body">
      <div class="row" style="gap:20px;align-items:flex-start">
        <div style="min-width:110px"><div class="stat-value">${total}</div><div class="faint tiny">aktive Geräte</div>
          <div class="faint tiny mt-1">${counts.borrowed || 0} derzeit ausgeliehen</div></div>
        <div class="grow">
          ${bar("Verfügbar", "available", "var(--accent)")}
          ${bar("Ausgeliehen", "borrowed", "var(--accent-2)")}
          ${bar("Wartung", "maintenance", "var(--warn)")}
          ${bar("Defekt", "defective", "var(--danger)")}
          ${counts.internal ? bar("Interner Gebrauch", "internal", "var(--purple)") : ""}
        </div>
      </div>
      <div class="divider"></div>
      <div class="row between">
        <div class="row" style="gap:8px">${icon("zap", 15)}<span class="small">Laden fällig</span></div>
        <span class="${dash.charging_due ? "warn-text" : "muted"} small">${dash.charging_due} Gerät${dash.charging_due === 1 ? "" : "e"}</span>
      </div>
      ${canManage ? `<div class="row between mt-1">
        <div class="row" style="gap:8px">${icon("wrench", 15)}<span class="small">Offene Reparaturen</span></div>
        <span class="${dash.stats.repairs_open ? "warn-text" : "muted"} small">${dash.stats.repairs_open}</span>
      </div>` : ""}
      <div class="row between mt-1">
        <div class="row" style="gap:8px">${icon("tag", 15)}<span class="small">Artikel mit niedrigem Bestand</span></div>
        <span class="${dash.stats.low_stock ? "danger-text" : "muted"} small">${dash.stats.low_stock}</span>
      </div>
    </div>
  </div>`;
}
function shortcutHtml(action) {
  return `<a class="dash-shortcut dash-shortcut--${esc(action.tone || "green")}" href="#${esc(action.href)}" title="${esc(action.text)}">
    <span class="dash-shortcut-icon">${icon(action.iconName, 17)}</span>
    <b>${esc(action.title)}</b>
    ${icon("arrow-right", 14, "dash-shortcut-arrow")}
  </a>`;
}
function quickActionsHtml(ctx) {
  const actions = [];
  if (ctx.user?.role !== "teacher" && ctx.has("lending.request") && ctx.has("inventory.view"))
    actions.push({ href: "/reserve", iconName: "calendar", tone: "green", title: "Gerät reservieren", text: "Für den Unterricht vormerken" });
  if (ctx.has("tickets.view"))
    actions.push({ href: "/tickets", iconName: "ticket", tone: "amber", title: "Problem melden", text: "Defekt oder Frage an das TEC-Team" });
  if (ctx.has("prints.request") && ctx.has("plugin.3d-print.use"))
    actions.push({ href: "/prints", iconName: "printer", tone: "blue", title: "3D-Druck starten", text: "Modell hochladen und verfolgen" });
  if (actions.length < 4)
    actions.push({ href: "/kb", iconName: "book", tone: "neutral", title: "Hilfe-Center", text: "Anleitungen und Antworten" });
  return `<div class="dash-shortcuts" role="group" aria-label="Schnellstart">
    ${actions.slice(0, 4).map(shortcutHtml).join("")}
    <button class="dash-shortcut dash-shortcut--ghost" type="button" data-help title="Kurze Einführung öffnen">${icon("info", 17)}<b>Einführung</b></button>
  </div>`;
}
function overdueWorklistCard(worklist, staff) {
  const total = worklist?.total || 0;
  if (!total) return "";
  const groups = worklist.groups || [];
  const shownGroups = groups.slice(0, 3);
  const shownLoans = shownGroups.reduce((sum, group) => sum + (Number(group.count) || 0), 0);
  const hidden = Math.max(0, total - shownLoans);
  const link = staff ? "#/lending?tab=overdue" : "#/loans";
  return `<div class="card w-12 dash-overdue">
    <div class="card-head">${icon("alert", 17)}<h3>Überfällige Ausleihen</h3><span class="grow"></span>
      <span class="chip chip--crit">${total}</span>
      <a class="card-link" href="${link}">${staff ? "Arbeitsliste" : "Meine Ausleihen"} ${icon("chevron-right", 13)}</a></div>
    <div class="card-body ${groups.length ? "card-body--flush" : ""}">
      ${groups.length ? `<div class="list">${shownGroups.map((group) => `<div class="list-item">
        <div class="list-dot" style="color:var(--danger)">${icon("clock", 16)}</div>
        <div class="list-main"><div class="list-title">${esc(group.teacher_name || "Unbekannte Lehrkraft")} <span class="faint">·</span> ${group.count} ${group.count === 1 ? "Ausleihe" : "Ausleihen"}</div>
          <div class="list-sub">${esc((group.loans || []).map((loan) => loan.item_names || loan.code).filter(Boolean).join(", ").slice(0, 90))} · älteste fällig ${esc(fmtDateTime(group.oldest_due_at))}</div></div>
        <div class="list-side"><span class="danger-text tiny">${esc(timeAgo(group.oldest_due_at))}</span></div></div>`).join("")}</div>` : `<div class="muted small">Keine überfälligen Ausleihen.</div>`}
      ${moreHtml(hidden, link, "weitere überfällige Ausleihen")}
    </div>
  </div>`;
}
function systemStatusCard(check) {
  if (!check) return "";
  const overall = check.overall || "info";
  const level = overall === "ok" ? "good" : overall === "warn" ? "warn" : overall === "crit" ? "crit" : "unknown";
  const label = systemStatusLabel(overall);
  const attention = (check.checks || []).filter((entry) => entry.status === "warn" || entry.status === "crit").slice(0, 3);
  return `<div class="card w-6">
    <div class="card-head">${icon("shield", 17)}<h3>Systemstatus</h3><span class="grow"></span>
      <a class="card-link" href="#/system-check">Zum Systemcheck ${icon("chevron-right", 13)}</a></div>
    <div class="card-body">
      <div class="row between"><span class="small">Gesamtbewertung</span>${traffic(level, label)}</div>
      <div class="row between mt-1"><span class="small">Geprüfte Punkte</span><span class="small"><b class="ok-text">${check.counts?.ok || 0}</b> OK · <b class="warn-text">${check.counts?.warn || 0}</b> Warnung${check.counts?.warn === 1 ? "" : "en"} · <b class="danger-text">${check.counts?.crit || 0}</b> kritisch</span></div>
      ${attention.length ? `<div class="divider"></div><div class="section-title">Handlungsbedarf</div>${attention.map((entry) => `<div class="row between" style="padding:3px 0;gap:10px"><span class="small">${esc(entry.title)}</span><span class="${entry.status === "crit" ? "danger-text" : "warn-text"} tiny">${esc(entry.detail).slice(0, 60)}${entry.detail.length > 60 ? "…" : ""}</span></div>`).join("")}` : `<div class="ok-text small mt-2">${icon("check", 14)} Keine offenen Warnungen.</div>`}

    </div>
  </div>`;
}
function welcomeHtml(userId) {
  let dismissed = true;
  const storageKey = `tec-welcome-dismissed:${userId || "guest"}`;
  try {
    dismissed = localStorage.getItem(storageKey) === "1";
  } catch {}
  if (dismissed)
    return "";
  return `<div class="welcome-banner" id="welcome-banner" role="region" aria-label="Willkommen">
    <div class="welcome-mark" aria-hidden="true">${icon("book", 22)}</div>
    <div class="welcome-copy"><b>Willkommen bei TEC Station</b><span>Ausleihen, Support, 3D-Druck und Schultechnik – hier finden Sie den passenden Einstieg.</span></div>
    <div class="welcome-actions">
      <button class="btn btn--soft btn--sm" type="button" data-help>${icon("info", 15)} Kurze Einführung</button>
      <button class="btn btn--ghost btn--sm btn--icon" type="button" data-dismiss-welcome title="Ausblenden" aria-label="Willkommenstext ausblenden">${icon("x", 15)}</button>
    </div>
  </div>`;
}
/** Compact start-page summary: what is scheduled today and what already happened. */
function todaySummaryHtml(myDay, ctx, { staff = false } = {}) {
  const today = myDay?.today;
  if (!today) return "";
  const canViewTasks = ctx.has("tasks.view");
  const duties = Array.isArray(today.duties) ? today.duties : [];
  const events = Array.isArray(today.events) ? today.events : [];
  const serviceItems = [
    ...duties.map((duty) => ({
      time: duty.start ? `${duty.start}${duty.end ? `–${duty.end}` : ""}` : "",
      title: `${duty.substitute ? "Vertretung: " : ""}${duty.title || "Dienst"}`,
      href: "#/calendar",
      tone: "info"
    })),
    ...events.map((event) => ({
      time: event.starts_at ? `${fmtTime(event.starts_at)}${event.ends_at ? `–${fmtTime(event.ends_at)}` : ""}` : "",
      title: event.title || "Veranstaltung",
      href: event.id ? `#/events/${esc(event.id)}` : "#/calendar",
      tone: "ok"
    }))
  ].slice(0, 4);
  const loans = today.loans || {};
  const loanFacts = [
    Number(loans.due) ? { text: `${loans.due} heute fällig`, tone: "info" } : null,
    Number(loans.overdue) ? { text: `${loans.overdue} überfällig`, tone: "crit" } : null,
    Number(loans.issued) ? { text: `${loans.issued} ausgegeben`, tone: "ok" } : null,
    Number(loans.returned) ? { text: `${loans.returned} zurückgegeben`, tone: "ok" } : null,
    staff && Number(loans.pickups) ? { text: `${loans.pickups} Abholungen offen`, tone: "warn" } : null,
    staff && Number(loans.requested) ? { text: `${loans.requested} Anfragen offen`, tone: "warn" } : null
  ].filter(Boolean);
  const tasks = today.tasks;
  const taskFacts = tasks
    ? [
        Number(tasks.due) ? { text: `${tasks.due} heute fällig`, tone: "info" } : null,
        Number(tasks.overdue) ? { text: `${tasks.overdue} überfällig`, tone: "crit" } : null,
        Number(tasks.completed) ? { text: `${tasks.completed} heute erledigt`, tone: "ok" } : null,
        Number(tasks.open) ? { text: `${tasks.open} offen`, tone: "neutral" } : null
      ].filter(Boolean)
    : [];
  const factChip = (fact) => `<span class="chip ${fact.tone === "crit" ? "chip--crit" : fact.tone === "warn" ? "chip--warn" : fact.tone === "ok" ? "chip--ok" : ""}">${esc(fact.text)}</span>`;
  const column = (iconName, title, href, linkLabel, body) => `<div class="dash-today-col" style="min-width:0">
      <div class="row between" style="gap:8px;margin-bottom:6px"><span class="row" style="gap:6px"><b class="small">${icon(iconName, 15)} ${esc(title)}</b></span><a class="card-link" href="${href}">${esc(linkLabel)} ${icon("chevron-right", 12)}</a></div>
      ${body}
    </div>`;
  const servicesBody = serviceItems.length
    ? `<div class="col" style="gap:4px">${serviceItems.map((item) => `<a class="row" style="gap:8px;text-decoration:none" href="${item.href}"><span class="mono tiny faint" style="min-width:82px">${esc(item.time)}</span><span class="small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(item.title)}</span></a>`).join("")}</div>`
    : `<div class="faint small">Heute keine Dienste oder Veranstaltungen.</div>`;
  const loansBody = loanFacts.length
    ? `<div class="row row--wrap" style="gap:6px">${loanFacts.map(factChip).join("")}</div>`
    : `<div class="faint small">Heute keine Ausleihen oder Rückgaben.</div>`;
  const tasksBody = tasks
    ? taskFacts.length
      ? `<div class="row row--wrap" style="gap:6px">${taskFacts.map(factChip).join("")}</div>`
      : `<div class="faint small">Heute keine Aufgaben fällig oder erledigt.</div>`
    : `<div class="faint small">Aufgaben sind für Sie nicht sichtbar.</div>`;
  return `<div class="card w-12 dash-today" id="dash-today">
    <div class="card-head">${icon("sun", 17)}<h3>Heute</h3><span class="grow"></span><span class="faint tiny">${esc(new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" }))}</span></div>
    <div class="card-body">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px">
        ${column("calendar", "Dienste", "#/calendar", "Kalender", servicesBody)}
        ${ctx.has("lending.request") || staff ? column("clock", "Ausleihen", staff ? "#/lending" : "#/loans", staff ? "Theke" : "Übersicht", loansBody) : ""}
        ${canViewTasks ? column("check", "Aufgaben", "#/tasks", "Alle", tasksBody) : ""}
      </div>
    </div>
  </div>`;
}

page("/dashboard", {
  title: "Übersicht",
  refreshOn: ["loans", "inventory", "tickets", "prints", "network", "rooms", "tasks", "events", "notifications", "maintenance"],
  async load(ctx) {
    const isTeacher = ctx.user?.role === "teacher";
    const [dashboard, myDay] = await Promise.all([
      api.get("/api/dashboard"),
      api.get("/api/my-day").catch(() => null)
    ]);
    let insights = null;
    if (ctx.has("insights.view")) {
      try {
        insights = await api.get("/api/insights");
      } catch {
        insights = null;
      }
    }
    let systemCheck = null;
    if (ctx.user?.role === "admin") {
      try {
        systemCheck = await api.get("/api/system-check");
      } catch {
        systemCheck = null;
      }
    }
    return { dashboard, insights, systemCheck, myDay };
  },
  render({ dashboard: dash, insights, systemCheck, myDay }, ctx) {
    const user = ctx.user;
    const teacher = user.role === "teacher";
    const isAdmin = user.role === "admin";
    const dayTasks = myDay?.tasks || { list: [], overdue: [], today: [], open_count: 0 };
    const dayEvents = myDay?.events || [];
    const dayEventTasks = myDay?.event_tasks || [];
    const dayPrints = myDay?.prints || [];
    const canViewTasks = ctx.has("tasks.view");
    const canViewEvents = ctx.has("events.view");
    const staff = ctx.has("lending.process") && !teacher;
    const canViewAllLoans = ctx.has("lending.view_all") || staff;
    const hasStaffLoans = staff && Boolean(myDay?.loans?.pickups?.length || myDay?.loans?.returns?.length || myDay?.loans?.overdue_count);
    const notifications = teacher && myDay?.notifications ? myDay.notifications : (dash.notifications || []);
    const canViewInventory = ctx.has("inventory.view");
    const canSeeInventory = canViewInventory && !teacher;
    const canManageMaintenance = ctx.has("inventory.manage") && !teacher && Boolean(dash.maintenance);
    const canViewMonitoring = ctx.has("monitoring.view");
    const canViewPrints = ctx.has("prints.request");
    const canOpenEvents = canViewEvents && ctx.has("plugin.events.use");
    const canOpenMonitoring = canViewMonitoring && ctx.has("plugin.network-diagnostics.use");
    const canOpenPrints = canViewPrints && ctx.has("plugin.3d-print.use");
    const canViewTickets = ctx.has("tickets.view");
    const canViewAllTickets = canViewTickets && ctx.has("tickets.view_all");
    const ticketLinkLabel = canViewAllTickets ? "Alle Tickets" : "Meine Tickets";
    const period = dash.schedule?.current_period;
    const breakNow = dash.schedule?.current_break;
    const stats = dash.stats;
    const actions = `
      ${canViewInventory ? `<a class="btn" href="#/calendar">${icon("calendar", 16)} Kalender</a>` : ""}
      ${staff ? `<a class="btn btn--primary" href="#/lending">${icon("scan", 16)} Ausleihtheke</a>` : ""}`;
    const allInsights = insights?.insights || [];
    const insightsList = allInsights.slice(0, 2);
    const ticketList = dash.tickets?.list || [];
    const loanList = dash.loans.list || [];
    const lowStock = [...(dash.low_stock.consumables || []).map((c) => ({ name: c.name, detail: `${c.qty} ${c.unit} übrig · min. ${c.min_qty}`, level: "warn" })), ...(dash.low_stock.filaments || []).map((f) => ({ name: f.name, detail: `${Math.round(f.remaining_g)} g übrig`, level: "warn" }))].slice(0, 3);
    const nextBreak = dash.schedule?.next_break || null;
    const networkScore = stats.avg_network_score;
    const networkTone = networkScore == null ? "unknown" : networkScore >= 75 ? "good" : networkScore >= 45 ? "warn" : "crit";
    const systemOverall = systemCheck?.overall || "info";
    const systemLabel = systemStatusLabel(systemOverall);
    const totalItems = (dash.inventory || []).reduce((sum, entry) => sum + (Number(entry.c) || 0), 0);

    const ticketsCard = canViewTickets ? `<div class="card w-6">
      <div class="card-head">${icon("ticket", 17)}<h3>Support-Tickets</h3><span class="grow"></span><a class="card-link" href="#/tickets">${ticketLinkLabel} ${icon("chevron-right", 13)}</a></div>
      <div class="card-body card-body--flush">
        ${ticketList.length ? `<div class="list">${ticketList.slice(0, 4).map((ticket) => `<a class="list-item list-item--link" href="#/tickets/${esc(ticket.id)}" style="text-decoration:none">
                  <div class="list-main"><div class="list-title">${esc(ticket.title)}</div>
                    <div class="list-sub">${esc(ticket.code)} · ${esc(ticket.category_name || "")}${ticket.room_name ? ` · ${esc(ticket.room_name)}` : ""} · ${esc(timeAgo(ticket.created_at))}</div></div>
                  <div class="list-side column" style="display:flex;flex-direction:column;gap:3px;align-items:flex-end">${priorityBadge(ticket.priority)}${ticketStatusBadge(ticket.status)}</div></a>`).join("")}</div>` : emptyState({ iconName: "check", title: "Keine offenen Tickets", text: "Support-Anfragen von Lehrkräften erscheinen hier." })}
        ${moreHtml(ticketList.length - 4, "/tickets", "weitere Tickets")}
      </div>
    </div>` : "";

    const insightsCard = !teacher || ctx.has("insights.view") ? `<div class="card w-6">
      <div class="card-head">${icon("zap", 17)}<h3>Automatische Hinweise</h3><span class="grow"></span>${ctx.has("insights.view") ? `<a class="card-link" href="#/insights">Alle Hinweise ${icon("chevron-right", 13)}</a>` : ""}</div>
      <div class="card-body">
        ${insightsList.length ? `<div class="col" style="gap:10px">${insightsList.map((insight) => `<div class="row row--top" style="gap:10px">
                  <span class="traffic traffic--${insight.severity === "critical" ? "crit" : insight.severity === "warning" ? "warn" : "ok"}" style="margin-top:5px"></span>
                  <div><div style="font-weight:600;font-size:13px">${esc(insight.title)}</div>
                  <div class="faint tiny">${esc(insight.detail).slice(0, 150)}${insight.detail.length > 150 ? "…" : ""}</div>
                  ${insight.action ? `<a class="card-link mt-1" href="#${esc(insight.action.link)}">${esc(insight.action.label)} ${icon("chevron-right", 12)}</a>` : ""}</div></div>`).join("")}</div>` : `<div class="muted small">Hinweise erscheinen, sobald das System Daten gesammelt hat.</div>`}
        ${lowStock.length ? `<div class="divider"></div><div class="section-title">Bald nachbestellen</div>${lowStock.map((s) => `<div class="row between" style="padding:2px 0"><span class="small">${esc(s.name)}</span><span class="warn-text tiny">${esc(s.detail)}</span></div>`).join("")}` : ""}
      </div>
      ${ctx.has("insights.view") ? moreHtml(allInsights.length - 2, "/insights", "weitere Hinweise") : ""}
    </div>` : "";

    const alertsCard = `<div class="card w-6">
      <div class="card-head">${icon("bell", 17)}<h3>Dringende Benachrichtigungen</h3><span class="grow"></span><button class="btn btn--sm btn--ghost" type="button" data-open-notifications>Alle öffnen</button></div>
      <div class="card-body card-body--flush">
        ${notifications.length ? `<div class="list">${notifications.slice(0, 3).map((n) => `<div class="list-item"><div class="list-dot" style="color:${n.level === "crit" ? "var(--danger)" : n.level === "warn" ? "var(--warn)" : "var(--accent)"}">${icon(n.level === "crit" ? "alert" : "bell", 16)}</div>
                  <div class="list-main"><div class="list-title">${esc(n.title)}</div><div class="list-sub">${esc(n.body || "")}</div></div>
                  <div class="list-side faint tiny">${esc(timeAgo(n.created_at))}</div></div>`).join("")}</div>` : emptyState({ iconName: "bell", title: "Nichts Dringendes", text: "Erinnerungen zu fälligen Ausleihen, Beständen und Netzwerkproblemen erscheinen hier." })}
      </div>
    </div>`;

    const printsCard = canViewPrints ? (teacher ? teacherPrintsCard(dayPrints, ctx) : printsQueueCard(dash.prints || [], canOpenPrints)) : "";
    const opsBody = [
      isAdmin ? systemStatusCard(systemCheck) : "",
      canViewMonitoring ? networkCard(dash.network, ctx.has("members.view"), canOpenMonitoring) : "",
      canSeeInventory ? inventoryCard(dash, ctx.has("inventory.manage")) : ""
    ].filter(Boolean).join("");
    const opsSummary = [
      isAdmin && systemCheck ? `System: ${systemLabel}` : "",
      canViewMonitoring ? `Netzwerk ${dash.network?.score ?? networkScore ?? "—"}/100` : "",
      canSeeInventory ? `${totalItems} Geräte${stats.repairs_open ? ` · ${stats.repairs_open} Reparaturen` : ""}${stats.low_stock ? ` · ${stats.low_stock} Bestandswarnungen` : ""}` : ""
    ].filter(Boolean).join(" · ");
    const serviceBody = [printsCard, ticketsCard, insightsCard, alertsCard].filter(Boolean).join("");
    const serviceSummary = [
      canViewPrints ? (teacher ? `${dayPrints.length} eigene Druckaufträge` : `${(dash.prints || []).length} in der Druckwarteschlange`) : "",
      canViewTickets ? `${stats.open_tickets} ${stats.open_tickets === 1 ? "offenes Ticket" : "offene Tickets"}` : "",
      insightsList.length ? `${insightsList.length} Hinweise` : "",
      `${stats.unread_notifications} ungelesen`
    ].filter(Boolean).join(" · ");
    const foldHtml = (id, iconName, title, summary, body) => body ? `<details class="dash-fold" id="${id}"${openFolds.has(id) ? " open" : ""}>
      <summary class="dash-fold-summary">
        <span class="dash-fold-icon">${icon(iconName, 18)}</span>
        <span class="dash-fold-title"><b>${esc(title)}</b><small>${esc(summary || "Details anzeigen")}</small></span>
        <span class="dash-fold-caret">${icon("chevron-right", 16)}</span>
      </summary>
      <div class="dash-fold-body widgets">${body}</div>
    </details>` : "";

    const nowCard = `<div class="card w-4 dash-now">
      <div class="card-head">${icon("activity", 17)}<h3>Jetzt</h3></div>
      <div class="card-body">
        <div class="row between"><span class="faint small">Unterrichtsstunde</span><span class="small">${period ? `<b>${esc(period.label)}</b> <span class="faint tiny">${esc(period.start)}–${esc(period.end)}</span>` : `<span class="muted">—</span>`}</span></div>
        <div class="row between mt-1"><span class="faint small">Pause</span><span>${breakNow ? badge(breakNow.label, "ok") : `<span class="muted small">keine</span>`}</span></div>
        <div class="row between mt-1"><span class="faint small">Übergabe</span><span class="${dash.schedule?.pickup_in_breaks_only && !breakNow ? "warn-text" : "ok-text"} small">${dash.schedule?.pickup_in_breaks_only ? breakNow ? "jetzt erlaubt" : "nur in Pausen" : "jederzeit"}</span></div>
        ${nextBreak ? `<div class="row between mt-1"><span class="faint small">Nächste Pause</span><span class="small">${esc(nextBreak.label)} <span class="faint tiny">${nextBreak.next_school_day ? "nächster Schultag · " : nextBreak.tomorrow ? "morgen · " : ""}${esc(nextBreak.start)}–${esc(nextBreak.end)}</span></span></div>` : ""}
        <div class="divider"></div>
        ${canViewMonitoring ? `<div class="row between"><span class="faint small">Netzwerk</span><span>${traffic(networkTone, `${networkScore ?? "—"}/100`)}</span></div>` : ""}
        <div class="row between ${canViewMonitoring ? "mt-1" : ""}"><span class="faint small">Server</span><span class="ok-text small">${icon("check", 12)} online · ${esc(fmtUptime(dash.system?.uptime_seconds))}</span></div>
      </div>
    </div>`;

    const maintenanceData = dash.maintenance || { overdue: [], today: [], upcoming: [], due_count: 0 };
    const maintenanceTasks = [...(maintenanceData.overdue || []), ...(maintenanceData.today || [])];
    const maintenanceRow = (task) => `<a class="list-item list-item--link" href="#/maintenance" style="text-decoration:none">
      <div class="list-main"><div class="list-title">${esc(task.title)}</div><div class="list-sub">${task.assignee_name ? `Zuständig: ${esc(task.assignee_name)} · ` : "Ohne Zuständigkeit · "}fällig ${esc(fmtDateTime(task.due_at))}</div></div>
      <div class="list-side">${badge(task.due_state === "overdue" ? "Überfällig" : "Heute fällig", task.due_state === "overdue" ? "crit" : "warn")}</div></a>`;
    const maintenanceCard = canManageMaintenance ? `<div class="card w-6">
      <div class="card-head">${icon("wrench", 17)}<h3>Prüfung &amp; Wartung</h3><span class="grow"></span>${maintenanceData.due_count ? `<span class="chip chip--crit">${maintenanceData.due_count} fällig</span>` : ""}<a class="card-link" href="#/maintenance">Alle ${icon("chevron-right", 13)}</a></div>
      <div class="card-body card-body--flush">
        ${maintenanceTasks.length ? `<div class="list">${maintenanceTasks.slice(0, 5).map(maintenanceRow).join("")}</div>` : emptyState({ iconName: "check", title: "Keine fälligen Wartungen", text: "Überfällige und heute fällige Prüf- und Wartungsaufgaben erscheinen hier.", action: `<a class="btn btn--soft btn--sm" href="#/maintenance">Wartung öffnen</a>` })}
        ${maintenanceTasks.length > 5 ? moreHtml(maintenanceTasks.length - 5, "/maintenance", "weitere fällige Aufgaben") : ""}
      </div>
    </div>` : "";

    const primaryLoansCard = teacher && !canViewAllLoans && myDay ? teacherLoansCard(myDay.loans?.mine || [], ctx) : `<div class="card w-8">
      <div class="card-head">${icon("clock", 17)}<h3>Aktuelle Ausleihen & Rückgaben</h3><span class="grow"></span>
        <span class="faint tiny">${staff ? "alle Lehrkräfte" : "Ihre Ausleihen"}</span>
        <a class="card-link" href="#${staff ? "/lending" : "/loans"}">${staff ? "Theke" : "Alle"} ${icon("chevron-right", 13)}</a></div>
      <div class="card-body card-body--flush">
        ${loanList.length ? `<div class="list">${loanList.slice(0, 5).map((loan) => loanRow(loan, staff, ctx.has("lending.request"))).join("")}</div>` : emptyState({ iconName: "check", title: "Momentan nichts ausgeliehen", text: "Alles ist im Regal. Reservierungen erscheinen hier, sobald sie ausgegeben wurden.", action: ctx.has("lending.request") && canViewInventory && !teacher ? `<a class="btn btn--soft btn--sm" href="#/reserve">Gerät reservieren</a>` : "" })}
        ${moreHtml(loanList.length - 5, staff ? "/lending" : "/loans", "weitere Ausleihen")}
      </div>
    </div>`;

    return `<div class="page dash-page">
      ${pageHeader({
      title: `${greeting()}, ${esc((user.display_name || "").split(" ")[0])}`,
      sub: `${esc(dash.schedule?.school_day ? period ? `${period.label} · ${period.start}–${period.end}` : "Zwischen den Stunden" : "Heute keine Schule")} · ${esc(new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" }))}`,
      actions
    })}

      ${welcomeHtml(ctx.user.id)}
      ${quickActionsHtml(ctx)}
      ${todaySummaryHtml(myDay, ctx, { staff })}

      ${dash.notifications?.length ? `<div class="note note--warn dash-unread">${icon("bell", 16)}<div><b>${stats.unread_notifications} ungelesene Benachrichtigung${stats.unread_notifications === 1 ? "" : "en"}.</b> ${esc(dash.notifications[0].title)} — <a href="#" data-open-notifications>alle ansehen</a></div></div>` : ""}

      <div class="widgets dash-stats">
        <div class="card stat stat--info w-3"><div class="stat-label">${icon("clock", 13)} Aktive Ausleihen</div><div class="stat-value">${stats.active_loans}</div>
          <div class="stat-foot">${dash.loans.my_pending ? `${dash.loans.my_pending} Ihrer Anfragen offen` : `${stats.due_today} in den nächsten 24 Std. fällig`}</div>${icon("clock", 34, "stat-icon")}</div>
        ${teacher && canViewTasks ? `<div class="card stat ${dayTasks.overdue.length ? "stat--crit" : "stat--ok"} w-3"><div class="stat-label">${icon("check", 13)} Aufgaben</div><div class="stat-value">${dayTasks.open_count || 0}</div>
          <div class="stat-foot">${dayTasks.overdue.length} überfällig · ${dayTasks.today.length} heute fällig</div>${icon("list", 34, "stat-icon")}</div>` : `<div class="card stat ${stats.pending_requests ? "stat--warn" : ""} w-3"><div class="stat-label">${icon("calendar", 13)} Anfragen</div><div class="stat-value">${stats.pending_requests}</div>
          <div class="stat-foot">${stats.pending_requests ? "warten auf Freigabe" : "Warteschlange ist leer"}</div>${icon("send", 34, "stat-icon")}</div>`}
        ${canViewPrints ? `<div class="card stat stat--ok w-3"><div class="stat-label">${icon("printer", 13)} Druckaufträge</div><div class="stat-value">${teacher ? dayPrints.length : stats.prints_active}</div>
          <div class="stat-foot">${teacher ? `${dayPrints.filter((p) => p.status === "completed").length} abholbereit` : `${(dash.prints || []).filter((p) => p.status === "printing").length} ${(dash.prints || []).filter((p) => p.status === "printing").length === 1 ? "druckt" : "drucken"} gerade`}</div>${icon("printer", 34, "stat-icon")}</div>` : ""}
        ${canViewTickets ? `<div class="card stat ${stats.urgent_tickets ? "stat--crit" : ""} w-3"><div class="stat-label">${icon("ticket", 13)} ${canViewAllTickets ? "Offene Tickets" : "Meine Tickets"}</div><div class="stat-value">${stats.open_tickets}</div>
          <div class="stat-foot">${stats.urgent_tickets ? `${stats.urgent_tickets} dringend` : "keine dringenden Tickets"}</div>${icon("ticket", 34, "stat-icon")}</div>` : ""}
      </div>

      <div class="widgets dash-focus">
        ${primaryLoansCard}
        ${nowCard}
        ${overdueWorklistCard(dash.overdue_worklist, staff)}
        ${maintenanceCard}
        ${teacher && canViewTasks ? teacherTasksCard(dayTasks) : ""}
        ${teacher && canViewEvents ? teacherEventsCard(dayEvents, dayEventTasks, canOpenEvents) : ""}
        ${teacher && hasStaffLoans ? teacherStaffLoansCard(myDay.loans) : ""}
      </div>

      ${foldHtml("dash-fold-ops", "shield", "Betrieb & System", opsSummary, opsBody)}
      ${foldHtml("dash-fold-service", "printer", "Druck, Support & Hinweise", serviceSummary, serviceBody)}
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelectorAll("details.dash-fold").forEach((fold) => {
      fold.addEventListener("toggle", () => {
        if (fold.open) openFolds.add(fold.id);
        else openFolds.delete(fold.id);
      });
    });
    root.querySelectorAll("[data-return-loan]").forEach((button) => {
      button.addEventListener("click", () => openReturnLoan(button.getAttribute("data-return-loan"), ctx));
    });
    root.querySelectorAll("[data-open-notifications]").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        ctx.openNotifications();
      });
    });
    root.querySelectorAll("[data-help]").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        ctx.openHelp();
      });
    });
    root.querySelector("[data-dismiss-welcome]")?.addEventListener("click", () => {
      try {
        localStorage.setItem(`tec-welcome-dismissed:${ctx.user.id || "guest"}`, "1");
      } catch {}
      root.querySelector("#welcome-banner")?.remove();
    });
    const interval = setInterval(() => {
      if (!document.querySelector(".modal-backdrop"))
        refresh();
    }, 45000);
    return () => clearInterval(interval);
  }
});

export { dueLabel, greeting, inventoryCard, loanRow, networkCard, todaySummaryHtml };
