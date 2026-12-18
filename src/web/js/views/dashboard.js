import { api } from "../api.js";
import { page, refresh } from "../router.js";
import { badge, emptyState, esc, fmtDateTime, fmtTime, icon, printStatusBadge, priorityBadge, ticketStatusBadge, timeAgo, traffic } from "../ui.js";
import { dueTone, openReturnLoan, pageHeader } from "./shared.js";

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
        ${staff ? `<button class="btn btn--sm btn--ghost" data-return-loan="${esc(loan.id)}">Zurückgeben</button>` : ""}
        ${canViewLoan ? `<a class="btn btn--sm btn--ghost" href="#/loans/${esc(loan.id)}">Öffnen</a>` : ""}
      </div>
    </div>
  </div>`;
}
function networkCard(network) {
  const score = network?.score;
  const level = score == null ? "unknown" : score >= 75 ? "good" : score >= 45 ? "warn" : "crit";
  const poor = network?.poor || [];
  return `<div class="card w-6">
    <div class="card-head">${icon("wifi", 17)}<h3>Netzwerkzustand</h3><span class="grow"></span>
      <a class="card-link" href="#/monitoring">Monitor ${icon("chevron-right", 13)}</a></div>
    <div class="card-body">
      <div class="row" style="gap:16px;align-items:flex-start">
        <div>
          <div class="stat-value ${level === "crit" ? "danger-text" : level === "warn" ? "warn-text" : "ok-text"}">${score ?? "—"}<small>/100</small></div>
          <div class="faint tiny">durchschnittliche Raumqualität</div>
          <div class="mt-1">${traffic(level, level === "good" ? "Gesund" : level === "warn" ? "Beeinträchtigt" : level === "crit" ? "Kritisch" : "Keine Daten")}</div>
        </div>
        <div class="grow">
          ${poor.length ? `<div class="section-title">Räume mit Handlungsbedarf</div>${poor.map((room) => `<div class="row between" style="padding:5px 0;border-bottom:1px solid var(--border-soft)">
                    <div class="row" style="gap:8px">${traffic(room.level)}<a href="#/rooms/${esc(room.room_id)}" style="color:var(--text)">${esc(room.name)}</a>
                    <span class="faint tiny">${esc(room.building || "")}</span></div>
                    <span class="small ${room.level === "crit" ? "danger-text" : "warn-text"}">${room.score}/100</span></div>`).join("")}` : `<div class="section-title">Alle Räume</div><div class="ok-text small">${icon("check", 14)} In den letzten 24 Stunden wurden keine Qualitätsprobleme festgestellt.</div>`}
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
    const pct = total ? Math.round(value / total * 100) : 0;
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
function quickActionHtml(action) {
  return `<a class="quick-action quick-action--${esc(action.tone || "green")}" href="#${esc(action.href)}">
    <span class="quick-action-icon">${icon(action.iconName, 20)}</span>
    <span class="quick-action-text"><b>${esc(action.title)}</b><small>${esc(action.text)}</small></span>
    <span class="quick-action-arrow">${icon("arrow-right", 15)}</span>
  </a>`;
}
function quickActionsHtml(ctx) {
  const actions = [];
  if (ctx.has("lending.request") && ctx.has("inventory.view"))
    actions.push({ href: "/reserve", iconName: "calendar", tone: "green", title: "Gerät reservieren", text: "Für den Unterricht vormerken" });
  actions.push({ href: "/tickets", iconName: "ticket", tone: "amber", title: "Problem melden", text: "Defekt oder Frage an das TEC-Team" });
  if (ctx.has("prints.request"))
    actions.push({ href: "/prints", iconName: "printer", tone: "blue", title: "3D-Druck starten", text: "Modell hochladen und verfolgen" });
  if (ctx.has("passwords.view"))
    actions.push({ href: "/vault", iconName: "key", tone: "purple", title: "Passwort nachschlagen", text: "Zugangsdaten sicher anzeigen" });
  if (actions.length < 4)
    actions.push({ href: "/kb", iconName: "book", tone: "neutral", title: "Hilfe-Center", text: "Anleitungen und Antworten" });
  return `<div class="quick-start">
    <div class="quick-start-head">
      <div><div class="section-title">Schnellstart</div><p class="faint tiny">Die häufigsten Aufgaben mit einer kurzen Erklärung.</p></div>
      <button class="btn btn--ghost btn--sm" data-help>${icon("info", 15)} Einführung</button>
    </div>
    <div class="quick-grid">${actions.slice(0, 4).map(quickActionHtml).join("")}</div>
  </div>`;
}
function overdueWorklistCard(worklist, staff) {
  const total = worklist?.total || 0;
  if (!total) return "";
  const groups = worklist.groups || [];
  const link = staff ? "#/lending?tab=overdue" : "#/loans";
  return `<div class="card w-6">
    <div class="card-head">${icon("alert", 17)}<h3>Überfällige Ausleihen</h3><span class="grow"></span>
      <span class="chip chip--crit">${total}</span>
      <a class="card-link" href="${link}">${staff ? "Arbeitsliste" : "Meine Ausleihen"} ${icon("chevron-right", 13)}</a></div>
    <div class="card-body ${groups.length ? "card-body--flush" : ""}">
      ${groups.length ? `<div class="list">${groups.slice(0, 5).map((group) => `<div class="list-item">
        <div class="list-dot" style="color:var(--danger)">${icon("clock", 16)}</div>
        <div class="list-main"><div class="list-title">${esc(group.teacher_name || "Unbekannte Lehrkraft")} <span class="faint">·</span> ${group.count} ${group.count === 1 ? "Ausleihe" : "Ausleihen"}</div>
          <div class="list-sub">${esc((group.loans || []).map((loan) => loan.item_names || loan.code).filter(Boolean).join(", ").slice(0, 90))} · älteste fällig ${esc(fmtDateTime(group.oldest_due_at))}</div></div>
        <div class="list-side"><span class="danger-text tiny">${esc(timeAgo(group.oldest_due_at))}</span></div></div>`).join("")}</div>` : `<div class="muted small">Keine überfälligen Ausleihen.</div>`}
    </div>
  </div>`;
}
function systemStatusCard(check) {
  if (!check) return "";
  const overall = check.overall || "info";
  const level = overall === "ok" ? "good" : overall === "warn" ? "warn" : overall === "crit" ? "crit" : "unknown";
  const label = overall === "ok" ? "Alles in Ordnung" : overall === "warn" ? "Aufmerksamkeit nötig" : overall === "crit" ? "Kritischer Zustand" : "Keine Daten";
  const attention = (check.checks || []).filter((entry) => entry.status === "warn" || entry.status === "crit").slice(0, 4);
  return `<div class="card w-6">
    <div class="card-head">${icon("shield", 17)}<h3>Systemstatus</h3><span class="grow"></span>
      <a class="card-link" href="#/system-check">Systemcheck ${icon("chevron-right", 13)}</a></div>
    <div class="card-body">
      <div class="row between"><span class="small">Backup-Ampel</span>${traffic(level, label)}</div>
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
  return `<div class="welcome-banner" id="welcome-banner">
    <div class="welcome-mark">${icon("book", 22)}</div>
    <div class="welcome-copy"><b>Willkommen bei TEC Station</b><span>Ausleihen, Support, 3D-Druck und Schultechnik – hier finden Sie den passenden Einstieg.</span></div>
    <div class="welcome-actions">
      <button class="btn btn--soft btn--sm" data-help>${icon("info", 15)} Kurze Einführung</button>
      <button class="btn btn--ghost btn--sm btn--icon" data-dismiss-welcome title="Ausblenden" aria-label="Willkommenstext ausblenden">${icon("x", 15)}</button>
    </div>
  </div>`;
}
page("/dashboard", {
  title: "Übersicht",
  refreshOn: ["loans", "inventory", "tickets", "prints", "network", "rooms"],
  async load(ctx) {
    const dashboard = await api.get("/api/dashboard");
    let insights = null;
    if (ctx.has("insights.view")) {
      try {
        insights = await api.get("/api/insights");
      } catch {
        insights = null;
      }
    }
    let systemCheck = null;
    if (ctx.has("diagnostics.view")) {
      try {
        systemCheck = await api.get("/api/system-check");
      } catch {
        systemCheck = null;
      }
    }
    return { dashboard, insights, systemCheck };
  },
  render({ dashboard: dash, insights, systemCheck }, ctx) {
    const user = ctx.user;
    const staff = ctx.has("lending.process");
    const canViewInventory = ctx.has("inventory.view");
    const canViewMonitoring = ctx.has("monitoring.view");
    const canViewPrints = ctx.has("prints.request");
    const canViewAllTickets = ctx.has("tickets.view_all");
    const ticketLinkLabel = canViewAllTickets ? "Alle Tickets" : "Meine Tickets";
    const period = dash.schedule?.current_period;
    const breakNow = dash.schedule?.current_break;
    const stats = dash.stats;
    const actions = `
      ${canViewInventory ? `<a class="btn" href="#/calendar">${icon("calendar", 16)} Kalender</a>` : ""}
      ${ctx.has("lending.request") && canViewInventory ? `<a class="btn btn--primary" href="#/reserve">${icon("plus", 16)} Gerät reservieren</a>` : ""}
      ${staff ? `<a class="btn btn--soft" href="#/lending">${icon("scan", 16)} Ausleihtheke</a>` : ""}`;
    const insightsList = (insights?.insights || []).slice(0, 3);
    const lowStock = [...(dash.low_stock.consumables || []).map((c) => ({ name: c.name, detail: `${c.qty} ${c.unit} übrig · min. ${c.min_qty}`, level: "warn" })), ...(dash.low_stock.filaments || []).map((f) => ({ name: f.name, detail: `${Math.round(f.remaining_g)} g übrig`, level: "warn" }))].slice(0, 4);
    return `<div class="page">
      ${pageHeader({
      title: `${greeting()}, ${esc((user.display_name || "").split(" ")[0])}`,
      sub: `${esc(dash.schedule?.school_day ? period ? `${period.label} · bis ${fmtTime(new Date().setHours(...period.end.split(":").map(Number), 0, 0))}` : "Zwischen den Stunden" : "Heute keine Schule")} · ${esc(new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" }))}`,
      actions
    })}

      ${welcomeHtml(ctx.user.id)}
      ${quickActionsHtml(ctx)}

      ${dash.notifications?.length ? `<div class="note note--warn">${icon("bell", 16)}<div><b>${stats.unread_notifications} ungelesene Benachrichtigung${stats.unread_notifications === 1 ? "" : "en"}.</b> ${esc(dash.notifications[0].title)} — <a href="#" data-open-notifications>alle ansehen</a></div></div>` : ""}

      <div class="widgets">
        <div class="card stat stat--info w-3"><div class="stat-label">${icon("clock", 13)} Aktive Ausleihen</div><div class="stat-value">${stats.active_loans}</div>
          <div class="stat-foot">${dash.loans.my_pending ? `${dash.loans.my_pending} Ihrer Anfragen offen` : `${stats.due_today} in den nächsten 24 Std. fällig`}</div>${icon("clock", 34, "stat-icon")}</div>
        <div class="card stat ${stats.pending_requests ? "stat--warn" : ""} w-3"><div class="stat-label">${icon("calendar", 13)} Anfragen</div><div class="stat-value">${stats.pending_requests}</div>
          <div class="stat-foot">${stats.pending_requests ? "warten auf Freigabe" : "Warteschlange ist leer"}</div>${icon("send", 34, "stat-icon")}</div>
        ${canViewPrints ? `<div class="card stat stat--ok w-3"><div class="stat-label">${icon("printer", 13)} Druckaufträge</div><div class="stat-value">${stats.prints_active}</div>
          <div class="stat-foot">${(dash.prints || []).filter((p) => p.status === "printing").length} ${(dash.prints || []).filter((p) => p.status === "printing").length === 1 ? "druckt" : "drucken"} gerade</div>${icon("printer", 34, "stat-icon")}</div>` : ""}
        <div class="card stat ${stats.urgent_tickets ? "stat--crit" : ""} w-3"><div class="stat-label">${icon("ticket", 13)} ${canViewAllTickets ? "Offene Tickets" : "Meine Tickets"}</div><div class="stat-value">${stats.open_tickets}</div>
          <div class="stat-foot">${stats.urgent_tickets ? `${stats.urgent_tickets} dringend` : "keine dringenden Tickets"}</div>${icon("ticket", 34, "stat-icon")}</div>

        <div class="card w-8">
          <div class="card-head">${icon("clock", 17)}<h3>Aktuelle Ausleihen & Rückgaben</h3><span class="grow"></span>
            <span class="faint tiny">${staff ? "alle Lehrkräfte" : "Ihre Ausleihen"}</span>
            <a class="card-link" href="#${staff ? "/lending" : "/loans"}">${staff ? "Theke" : "Alle"} ${icon("chevron-right", 13)}</a></div>
          <div class="card-body card-body--flush">
            ${(dash.loans.list || []).length ? `<div class="list">${dash.loans.list.map((loan) => loanRow(loan, staff, ctx.has("lending.request"))).join("")}</div>` : emptyState({ iconName: "check", title: "Momentan nichts ausgeliehen", text: "Alles ist im Regal. Reservierungen erscheinen hier, sobald sie ausgegeben wurden.", action: ctx.has("lending.request") && canViewInventory ? `<a class="btn btn--soft btn--sm" href="#/reserve">Gerät reservieren</a>` : "" })}
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("activity", 17)}<h3>Jetzt</h3></div>
          <div class="card-body">
            <div class="row between"><span class="faint small">Unterrichtsstunde</span><b>${esc(period?.label || "—")}</b></div>
            <div class="row between mt-1"><span class="faint small">Pause</span><span>${breakNow ? badge(breakNow.label, "ok") : `<span class="muted small">keine</span>`}</span></div>
            <div class="row between mt-1"><span class="faint small">Übergabe</span><span class="${dash.schedule?.pickup_in_breaks_only && !breakNow ? "warn-text" : "ok-text"} small">${dash.schedule?.pickup_in_breaks_only ? breakNow ? "jetzt erlaubt" : "nur in Pausen" : "jederzeit"}</span></div>
            <div class="divider"></div>
            <div class="section-title">Nächste Pausen</div>
            ${(dash.schedule?.breaks || []).map((b) => `<div class="row between" style="padding:3px 0"><span class="small ${b.activeNow ? "ok-text" : "muted"}">${esc(b.label)}</span><span class="faint tiny">${esc(b.start)}–${esc(b.end)}</span></div>`).join("")}
            <div class="divider"></div>
            ${canViewMonitoring ? `<div class="row between"><span class="faint small">Netzwerk</span><span>${traffic(stats.avg_network_score >= 75 ? "good" : stats.avg_network_score >= 45 ? "warn" : "crit", `${stats.avg_network_score ?? "—"}/100`)}</span></div>` : ""}
            <div class="row between mt-1"><span class="faint small">Server</span><span class="ok-text small">${icon("check", 12)} online · ${Math.floor((dash.system.uptime_seconds || 0) / 3600)} Std.</span></div>
          </div>
        </div>

        ${overdueWorklistCard(dash.overdue_worklist, staff)}
        ${systemStatusCard(systemCheck)}
        ${canViewMonitoring ? networkCard(dash.network) : ""}
        ${canViewInventory ? inventoryCard(dash, ctx.has("inventory.manage")) : ""}

        ${canViewPrints ? `<div class="card w-6">
          <div class="card-head">${icon("printer", 17)}<h3>3D-Druck-Warteschlange</h3><span class="grow"></span><a class="card-link" href="#/prints">Alle Aufträge ${icon("chevron-right", 13)}</a></div>
          <div class="card-body card-body--flush">
            ${(dash.prints || []).length ? `<div class="list">${dash.prints.map((job) => `<div class="list-item"><div class="list-dot" style="color:${esc(job.color_hex || "#5be3a6")}">${icon("layers", 17)}</div>
                      <div class="list-main"><div class="list-title">${esc(job.title)}</div>
                        <div class="list-sub">${esc(job.teacher_name || "")} · ${esc(job.printer_name || "nicht zugewiesen")} · ${esc(job.code)}</div>
                        ${job.status === "printing" ? `<div class="progress progress--thin mt-1"><div class="progress-bar" style="width:${Math.max(2, job.progress || 0)}%"></div></div>` : ""}
                      </div>
                      <div class="list-side">${printStatusBadge(job.status)}
                        ${job.status === "printing" ? `<div class="faint tiny mt-1">${Math.round(job.progress || 0)}% · voraussichtlich ${esc(fmtTime(job.eta_at))}</div>` : ""}</div></div>`).join("")}</div>` : emptyState({ iconName: "printer", title: "Die Druckwarteschlange ist leer", text: "Lehrkräfte können Modelle auf der 3D-Druck-Seite einreichen." })}
          </div>
        </div>` : ""}

        <div class="card w-6">
          <div class="card-head">${icon("ticket", 17)}<h3>Support-Tickets</h3><span class="grow"></span><a class="card-link" href="#/tickets">${ticketLinkLabel} ${icon("chevron-right", 13)}</a></div>
          <div class="card-body card-body--flush">
            ${(dash.tickets.list || []).length ? `<div class="list">${dash.tickets.list.map((ticket) => `<a class="list-item list-item--link" href="#/tickets/${esc(ticket.id)}" style="text-decoration:none">
                      <div class="list-main"><div class="list-title">${esc(ticket.title)}</div>
                        <div class="list-sub">${esc(ticket.code)} · ${esc(ticket.category_name || "")}${ticket.room_name ? ` · ${esc(ticket.room_name)}` : ""} · ${esc(timeAgo(ticket.created_at))}</div></div>
                      <div class="list-side column" style="display:flex;flex-direction:column;gap:3px;align-items:flex-end">${priorityBadge(ticket.priority)}${ticketStatusBadge(ticket.status)}</div></a>`).join("")}</div>` : emptyState({ iconName: "check", title: "Keine offenen Tickets", text: "Support-Anfragen von Lehrkräften erscheinen hier." })}
          </div>
        </div>

        <div class="card w-6">
          <div class="card-head">${icon("zap", 17)}<h3>Automatische Hinweise</h3><span class="grow"></span>${ctx.has("insights.view") ? `<a class="card-link" href="#/insights">Alle Hinweise ${icon("chevron-right", 13)}</a>` : ""}</div>
          <div class="card-body">
            ${insightsList.length ? `<div class="col" style="gap:10px">${insightsList.map((insight) => `<div class="row row--top" style="gap:10px">
                      <span class="traffic traffic--${insight.severity === "critical" ? "crit" : insight.severity === "warning" ? "warn" : "ok"}" style="margin-top:5px"></span>
                      <div><div style="font-weight:600;font-size:13px">${esc(insight.title)}</div>
                      <div class="faint tiny">${esc(insight.detail).slice(0, 150)}${insight.detail.length > 150 ? "…" : ""}</div>
                      ${insight.action ? `<a class="card-link mt-1" href="#${esc(insight.action.link)}">${esc(insight.action.label)} ${icon("chevron-right", 12)}</a>` : ""}</div></div>`).join("")}</div>` : `<div class="muted small">Hinweise erscheinen, sobald das System Daten gesammelt hat.</div>`}
            ${lowStock.length ? `<div class="divider"></div><div class="section-title">Bald nachbestellen</div>${lowStock.map((s) => `<div class="row between" style="padding:2px 0"><span class="small">${esc(s.name)}</span><span class="warn-text tiny">${esc(s.detail)}</span></div>`).join("")}` : ""}
          </div>
        </div>

        <div class="card w-6">
          <div class="card-head">${icon("bell", 17)}<h3>Dringende Benachrichtigungen</h3><span class="grow"></span><button class="btn btn--sm btn--ghost" data-open-notifications>Alle öffnen</button></div>
          <div class="card-body card-body--flush">
            ${(dash.notifications || []).length ? `<div class="list">${dash.notifications.slice(0, 5).map((n) => `<div class="list-item"><div class="list-dot" style="color:${n.level === "crit" ? "var(--danger)" : n.level === "warn" ? "var(--warn)" : "var(--accent)"}">${icon(n.level === "crit" ? "alert" : "bell", 16)}</div>
                      <div class="list-main"><div class="list-title">${esc(n.title)}</div><div class="list-sub">${esc(n.body || "")}</div></div>
                      <div class="list-side faint tiny">${esc(timeAgo(n.created_at))}</div></div>`).join("")}</div>` : emptyState({ iconName: "bell", title: "Nichts Dringendes", text: "Erinnerungen zu fälligen Ausleihen, Beständen und Netzwerkproblemen erscheinen hier." })}
          </div>
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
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

export { dueLabel, greeting, inventoryCard, loanRow, networkCard };
