import { api } from "../api.js";
import { roomText } from "../../../shared/domain.js";
import { page } from "../router.js";
import { esc, fmtDateTime, fmtTime, fmtUptime, icon, PRINT_STATUS, timeAgo, traffic } from "../ui.js";
import { brandMarkHtml } from "../../../shared/branding.js";

page("/wall", {
  permission: "monitoring.view",
  title: "TEC-Wandanzeige",
  fullscreen: true,
  refreshOn: ["loans", "prints", "tickets", "network", "rooms", "settings"],
  async load(ctx) {
    if (!ctx.has("monitoring.view"))
      return { forbidden: true };
    const [dashboard, monitor, insights] = await Promise.all([
      api.get("/api/dashboard"),
      api.get("/api/facilities/monitor"),
      ctx.has("insights.view") ? api.get("/api/insights").catch(() => ({ insights: [] })) : Promise.resolve({ insights: [] })
    ]);
    return { dashboard, monitor, insights: insights.insights || [] };
  },
  render(data, ctx) {
    if (data.forbidden) {
      return `<div class="wall wall--message"><h1>Wandanzeige</h1><p>Diese Anzeige benötigt die Berechtigung für die Netzwerküberwachung.</p><a class="btn" href="#/dashboard">Zurück</a></div>`;
    }
    const dash = data.dashboard;
    const monitor = data.monitor;
    const rooms = monitor.rooms || [];
    const loans = dash.loans?.list || [];
    const prints = (dash.prints || []).filter((p) => ["printing", "paused", "queued", "approved"].includes(p.status));
    const tickets = dash.tickets?.list || [];
    const stats = dash.stats || {};
    const period = dash.schedule?.current_period;
    const urgent = [...data.insights || []].filter((i) => i.severity === "critical").slice(0, 3);
    const branding = ctx.refs?.branding || {};
    const schoolName = ctx.schoolName();
    const wallTitle = String(branding.wall_title || "").trim() || schoolName;
    const wallSub = [wallTitle === schoolName ? "" : schoolName, "Technik", "Ausstattung", "Support"].filter(Boolean).join(" · ");
    return `<div class="wall">
      <header class="wall-head">
        <div class="row" style="gap:16px">${brandMarkHtml(branding, ctx.refs?.school, "brand-mark--lg")}
          <div><div class="wall-school">${esc(wallTitle)}</div>
            <div class="wall-sub">${esc(wallSub)}</div></div></div>
        <div class="wall-now"><div class="wall-clock" id="wall-clock">${esc(fmtTime(Date.now()))}</div>
          <div class="wall-sub">${esc(new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" }))} · ${esc(period?.label || "Zwischen den Stunden")}${dash.schedule?.current_break ? ` · ${esc(dash.schedule.current_break.label)}` : ""}</div></div>
        <div class="wall-status">
          ${traffic(stats.avg_network_score == null ? "unknown" : stats.avg_network_score >= 75 ? "good" : stats.avg_network_score >= 45 ? "warn" : "crit", `Netzwerk ${stats.avg_network_score ?? "—"}/100`)}
          <span class="wall-pill">${icon("clock", 16)} ${stats.active_loans} Ausleihen</span>
          <span class="wall-pill">${icon("ticket", 16)} ${stats.open_tickets} Tickets</span>
          <span class="wall-pill">${icon("printer", 16)} ${stats.prints_active} Drucke</span>
        </div>
      </header>

      <div class="wall-grid">
        <section class="wall-panel wall-panel--loans">
          <div class="wall-panel-head">${icon("clock", 20)} Rückgaben fällig <span>${loans.length}</span></div>
          <div class="wall-list">${loans.length ? loans.slice(0, 9).map((loan) => {
      const late = loan.due_at < Date.now();
      return `<div class="wall-row">
                  <span class="traffic traffic--${late ? "crit" : loan.due_at - Date.now() < 3600000 ? "warn" : "ok"}"></span>
                  <div class="grow"><b>${esc(loan.teacher_name || "")}</b><div class="wall-sub">${esc(loan.item_names || "")} · ${esc(loan.room_name || "")}</div></div>
                  <div class="wall-time ${late ? "danger-text" : ""}">${esc(fmtTime(loan.due_at))}</div></div>`;
    }).join("") : `<div class="wall-empty">Alle Geräte zurückgegeben</div>`}</div>
        </section>

        <section class="wall-panel wall-panel--rooms">
          <div class="wall-panel-head">${icon("wifi", 20)} Raumqualität <span>${rooms.filter((r) => r.level === "good").length}/${rooms.length} gut</span></div>
          <div class="wall-rooms">${rooms.map((room) => `<div class="wall-room wall-room--${room.level}">
            <div class="wall-room-name">${esc(roomText(room.name))}</div>
            <div class="wall-room-building">${esc(room.building || "")}</div>
            <div class="wall-room-score">${room.sample ? `${room.score}` : "—"}<small>/100</small></div>
            <div class="wall-room-meta">${room.sample?.down_mbps ?? "—"} Mbit/s · ${room.sample?.latency_ms ?? "—"} ms</div>
          </div>`).join("")}</div>
        </section>

        <section class="wall-panel wall-panel--prints">
          <div class="wall-panel-head">${icon("printer", 20)} 3D-Druck <span>${prints.length}</span></div>
          <div class="wall-list">${prints.length ? prints.slice(0, 5).map((job) => `<div class="wall-row wall-row--print">
                <span class="wall-swatch" style="background:${esc(job.color_hex || "#1f5c43")}"></span>
                <div class="grow"><b>${esc(job.title)}</b><div class="wall-sub">${esc(job.teacher_name || "")} · ${esc(job.printer_name || "Warteschlange")} ${job.status === "printing" ? `· ${Math.round(job.progress || 0)}%` : `· ${PRINT_STATUS[job.status]?.[0] || job.status}`}</div>
                  ${job.status === "printing" ? `<div class="progress progress--thin mt-1"><div class="progress-bar" style="width:${Math.max(2, job.progress || 0)}%"></div></div>` : ""}</div>
                <div class="wall-time">${job.eta_at && job.status === "printing" ? esc(fmtTime(job.eta_at)) : ""}</div></div>`).join("") : `<div class="wall-empty">Druckwarteschlange leer</div>`}</div>
        </section>

        <section class="wall-panel wall-panel--tickets">
          <div class="wall-panel-head">${icon("ticket", 20)} Support <span>${tickets.length}</span></div>
          <div class="wall-list">${tickets.length ? tickets.slice(0, 6).map((ticket) => `<div class="wall-row">
                <span class="traffic traffic--${ticket.priority === "urgent" ? "crit" : ticket.priority === "high" ? "warn" : "ok"}"></span>
                <div class="grow"><b>${esc(ticket.title)}</b><div class="wall-sub">${esc(ticket.room_name || "")} · ${esc(ticket.category_name || "")} · ${esc(timeAgo(ticket.created_at))}</div></div></div>`).join("") : `<div class="wall-empty">Keine offenen Tickets</div>`}</div>
        </section>

        <section class="wall-panel wall-panel--alerts">
          <div class="wall-panel-head">${icon("alert", 20)} Handlungsbedarf</div>
          <div class="wall-list">
            ${urgent.map((insight) => `<div class="wall-alert"><b>${esc(insight.title)}</b><div class="wall-sub">${esc(insight.detail).slice(0, 150)}</div></div>`).join("")}
            ${(monitor.poor_rooms || []).slice(0, 3).map((room) => `<div class="wall-alert"><b>${esc(roomText(room.name))} · ${room.score}/100</b><div class="wall-sub">${esc((room.reasons || []).join(" · "))}</div></div>`).join("")}
            ${!urgent.length && !(monitor.poor_rooms || []).length ? `<div class="wall-empty">Keine kritischen Probleme</div>` : ""}
          </div>
        </section>
      </div>

      <footer class="wall-foot">
        <span>${esc(dash.system?.version ? `TEC Station ${dash.system.version}` : "TEC Station")} · Server online · ${esc(fmtUptime(dash.system?.uptime_seconds))} · ${dash.system?.ws_clients ?? 0} aktive Verbindungen</span>
        <span>Aktualisiert automatisch · ${esc(fmtDateTime(Date.now()))}</span>
      </footer>
    </div>`;
  },
  mount(root, data, ctx) {
    const clock = setInterval(() => {
      const el = root.querySelector("#wall-clock");
      if (el)
        el.textContent = fmtTime(Date.now());
    }, 1e4);
    const refresh = setInterval(() => {
      if (!document.querySelector(".modal-backdrop"))
        ctx.refresh();
    }, 30000);
    return () => {
      clearInterval(clock);
      clearInterval(refresh);
    };
  }
});


