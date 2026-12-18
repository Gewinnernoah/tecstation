import { api } from "../api.js";
import { page } from "../router.js";
import { CHART_COLORS, barList, donut, emptyState, esc, fmtDur, icon, lineChart, money } from "../ui.js";
import { pageHeader } from "./shared.js";

var RANGES = [
  [7, "7 Tage"],
  [30, "30 Tage"],
  [90, "90 Tage"],
  [365, "12 Monate"]
];
page("/analytics", {
  permission: "analytics.view",
  title: "Auswertungen",
  refreshOn: ["loans", "tickets", "prints", "inventory"],
  async load(ctx) {
    const days = Number(ctx.query.get("days")) || 30;
    const data = await api.get("/api/analytics", { days });
    return { ...data, days };
  },
  render(data, ctx) {
    const k = data.kpis;
    const dayLabels = (rows) => rows.map((row) => row.date.slice(5));
    const loansSeries = data.loans_by_day.map((row) => row.count);
    const returnsSeries = data.loans_by_day.map((row) => row.returned);
    const ticketSeries = data.tickets_by_day.map((row) => row.count);
    const printSeries = data.prints_by_day.map((row) => row.count);
    const kpi = (label, value, foot, tone = "") => `<div class="card stat ${tone} w-3"><div class="stat-label">${esc(label)}</div><div class="stat-value">${value}</div><div class="stat-foot">${esc(foot)}</div></div>`;
    return `<div class="page">
      ${pageHeader({
      title: "Auswertungen",
      sub: `Trends zu Ausleihe, Support, Druck und Netzwerk · ${data.range.days} Tage · ${esc(data.range.timezone)}`,
      actions: `<div class="btn-row">${RANGES.map(([days, label]) => `<a class="btn btn--sm ${data.days === days ? "btn--primary" : ""}" href="#/analytics?days=${days}">${label}</a>`).join("")}</div>
          ${ctx.has("export.data") && ctx.has("tickets.view_all") ? `<a class="btn btn--soft" href="/api/tickets-export">${icon("download", 15)} Tickets CSV</a>` : ""}`
    })}

      <div class="widgets">
        ${kpi("Ausleihen", k.loans, `${k.loans_returned} zurückgegeben · ø ${k.avg_duration_minutes ? fmtDur(k.avg_duration_minutes) : "—"}`)}
        ${kpi("Überfälligkeitsquote", `${k.overdue_rate}%`, "der Rückgaben verspätet", k.overdue_rate > 10 ? "stat--warn" : "")}
        ${kpi("Tickets", k.tickets, `${k.tickets_resolved} gelöst${k.avg_resolution_hours != null ? ` · Ø ${k.avg_resolution_hours} Std.` : ""}`)}
        ${kpi("SLA-Verstöße", k.sla_breaches, `${k.avg_response_minutes ?? "—"} Min. erste Antwort`, k.sla_breaches ? "stat--warn" : "stat--ok")}
        ${kpi("3D-Drucke", k.prints, `${k.prints_completed} abgeschlossen · ${k.prints_failed} fehlgeschlagen`)}
        ${kpi("Druckerfolg", k.print_success_rate == null ? "—" : `${k.print_success_rate}%`, `${k.print_grams} g Material`)}
        ${kpi("Netzwerkmessungen", k.network_samples, `${k.outages} Ausfälle erfasst`)}
        ${kpi("Inventar", k.items, `${money(data.inventory_value.reduce((s, c) => s + (c.value || 0), 0))} Wert`)}
      </div>

      <div class="card">
        <div class="card-head">${icon("chart", 17)}<h3>Ausleihaktivität</h3><span class="grow"></span>
          <span class="row" style="gap:12px"><span class="row" style="gap:4px"><i class="legend-dot" style="background:#5be3a6"></i><span class="faint tiny">Reservierungen</span></span>
          <span class="row" style="gap:4px"><i class="legend-dot" style="background:#7cc4ff"></i><span class="faint tiny">Rückgaben</span></span></span></div>
        <div class="card-body">${lineChart({
      series: [
        { values: loansSeries, color: "#5be3a6" },
        { values: returnsSeries, color: "#7cc4ff" }
      ],
      labels: dayLabels(data.loans_by_day),
      height: 200
    })}</div>
      </div>

      <div class="grid grid--2">
        <div class="card"><div class="card-head">${icon("box", 17)}<h3>Meistausgeliehene Geräte</h3></div><div class="card-body">
          ${barList(data.top_items.map((i) => ({ label: i.name, value: i.count })))}</div></div>
        <div class="card"><div class="card-head">${icon("tag", 17)}<h3>Ausleihen nach Kategorie</h3></div><div class="card-body">
          ${data.categories.length ? donut({ segments: data.categories.slice(0, 7).map((c, i) => ({ label: c.category, value: c.count, color: CHART_COLORS[i % CHART_COLORS.length] })) }) : emptyState({ iconName: "chart", title: "Keine Ausleihen in diesem Zeitraum" })}</div></div>
        <div class="card"><div class="card-head">${icon("building", 17)}<h3>Raumnutzung</h3></div><div class="card-body">
          ${barList(data.rooms.map((r) => ({ label: r.room, value: r.count })), { color: "#7cc4ff" })}</div></div>
        <div class="card"><div class="card-head">${icon("users", 17)}<h3>Aktivste Lehrkräfte</h3></div><div class="card-body">
          ${barList(data.teachers.map((t) => ({ label: t.name, value: t.count })), { color: "#b79bff" })}</div></div>
      </div>

      <div class="card"><div class="card-head">${icon("ticket", 17)}<h3>Supportvolumen</h3><span class="grow"></span>
        <span class="faint tiny">${k.tickets} Tickets · Ø ${k.avg_resolution_hours ?? "—"} Std. Lösungszeit</span></div>
        <div class="card-body">${lineChart({ series: [{ values: ticketSeries, color: "#ff8296" }], labels: dayLabels(data.tickets_by_day), height: 170 })}</div></div>

      <div class="grid grid--2">
        <div class="card"><div class="card-head">${icon("ticket", 17)}<h3>Ticketkategorien</h3></div><div class="card-body">
          ${barList(data.ticket_categories.map((t) => ({ label: t.category, value: t.count })), { color: "#ff8296" })}</div></div>
        <div class="card"><div class="card-head">${icon("map", 17)}<h3>Tickets nach Raum</h3></div><div class="card-body">
          ${barList(data.ticket_rooms.map((t) => ({ label: t.room, value: t.count })), { color: "#f6c177" })}</div></div>
      </div>

      <div class="card"><div class="card-head">${icon("wifi", 17)}<h3>Netzwerkqualität nach Raum</h3><span class="grow"></span>${ctx.has("monitoring.view") ? `<a class="card-link" href="#/monitoring">Live-Überwachung</a>` : ""}</div>
        <div class="card-body card-body--flush">
          ${data.network.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Raum</th><th>Gebäude</th><th class="num">Wert</th><th class="num">Latenz</th><th class="num">Download</th><th class="num">Verlust</th><th class="num">Messwerte</th></tr></thead>
              <tbody>${data.network.map((n) => `<tr><td><b>${esc(n.room)}</b></td><td class="cell-sub">${esc(n.building || "—")}</td>
                <td class="num ${n.score != null && n.score < 45 ? "danger-text" : n.score != null && n.score < 75 ? "warn-text" : "ok-text"}">${n.score ?? "—"}</td>
                <td class="num">${n.latency ?? "—"} ms</td><td class="num">${n.down ?? "—"}</td><td class="num">${n.loss ?? "—"}%</td><td class="num">${n.samples}</td></tr>`).join("")}</tbody></table></div>` : emptyState({ iconName: "wifi", title: "Keine Netzwerkmessungen", text: "Raummessungen und Prüfungen erscheinen hier." })}
        </div></div>

      <div class="grid grid--2">
        <div class="card"><div class="card-head">${icon("printer", 17)}<h3>Druckaufträge im Zeitverlauf</h3></div><div class="card-body">
          ${lineChart({ series: [{ values: printSeries, color: "#f6c177" }], labels: dayLabels(data.prints_by_day), height: 160 })}
          <div class="divider"></div>
          ${barList(data.print_materials.map((m) => ({ label: m.material, value: m.count })), { color: "#f6c177" })}</div></div>
        <div class="card"><div class="card-head">${icon("tag", 17)}<h3>Verbrauchsmaterial-Nutzung</h3></div><div class="card-body">
          ${data.consumption.length ? `<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Artikel</th><th class="num">Verwendet</th><th class="num">Nachgefüllt</th></tr></thead>
              <tbody>${data.consumption.map((c) => `<tr><td>${esc(c.name)}</td><td class="num">${c.used} ${esc(c.unit)}</td><td class="num">+${c.restocked}</td></tr>`).join("")}</tbody></table></div>` : `<p class="faint small">Keine Bestandsbewegungen in diesem Zeitraum.</p>`}</div></div>
      </div>

      <div class="grid grid--2">
        <div class="card"><div class="card-head">${icon("calendar", 17)}<h3>Saisonales Muster</h3></div><div class="card-body">
          ${barList(["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((label, i) => ({ label, value: data.seasonal.weekdays[i] || 0 })))}
          <div class="divider"></div>
          ${barList(data.seasonal.hours.map((v, h) => ({ label: `${String(h).padStart(2, "0")}:00`, value: v })).filter((row) => row.value))}</div></div>
        <div class="card"><div class="card-head">${icon("box", 17)}<h3>Gerätenutzung</h3><span class="grow"></span><span class="faint tiny">Ausleihen im Zeitraum</span></div><div class="card-body">
          ${barList(data.utilisation.map((u) => ({ label: `${u.name}`, value: u.loans })), { color: "#7fe3e3" })}
          <div class="divider"></div><div class="faint tiny">Inventarwert nach Kategorie</div>
          ${barList(data.inventory_value.map((c) => ({ label: c.category, value: c.value || 0 })), { format: (v) => money(v), color: "#b79bff" })}</div></div>
      </div>
    </div>`;
  }
});

export { RANGES };
