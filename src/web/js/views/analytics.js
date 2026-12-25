import { api } from "../api.js";
import { page } from "../router.js";
import { CHART_COLORS, accentColor, barList, donut, emptyState, esc, fmtDur, icon, lineChart, money } from "../ui.js";
import { pageHeader } from "./shared.js";

var RANGES = [
  [7, "7 Tage"],
  [30, "30 Tage"],
  [90, "90 Tage"],
  [365, "12 Monate"]
];

function formatRangeDay(timestamp, timezone) {
  const value = Number(timestamp);
  if (!Number.isFinite(value))
    return "—";
  try {
    return new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "short", year: "numeric", timeZone: timezone }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleDateString("de-DE");
  }
}

function trendChart({ series, labels, height = 210, emptyTitle = "Keine Daten in diesem Zeitraum" }) {
  if (!series.some((item) => item.values.some((value) => Number(value) > 0)))
    return emptyState({ iconName: "chart", title: emptyTitle, text: "Im gewählten Zeitraum liegen keine Werte vor." });
  return lineChart({ series, labels, height });
}

function analyticsCard({ iconName, title, meta = "", span = 12, body = "" }) {
  return `<div class="card analytics-card analytics-card--span-${span}">
    <div class="card-head"><span class="analytics-card-icon">${icon(iconName, 16)}</span><h3>${esc(title)}</h3>${meta ? `<span class="analytics-card-meta">${esc(meta)}</span>` : ""}</div>
    <div class="card-body">${body}</div>
  </div>`;
}

function chip(label, value, tone = "") {
  return `<span class="analytics-chip${tone ? ` analytics-chip--${tone}` : ""}">${esc(label)} <b>${esc(value)}</b></span>`;
}

function sectionHead(id, iconName, title, text, chips = "") {
  return `<div class="analytics-section-head">
    <span class="analytics-section-icon">${icon(iconName, 19)}</span>
    <div class="analytics-section-title"><h2 id="${id}-title">${esc(title)}</h2><p>${esc(text)}</p></div>
    <div class="analytics-chips">${chips}</div>
  </div>`;
}

function heroStat(target, iconName, label, value, foot) {
  return `<button type="button" class="analytics-hero-stat" data-analytics-jump="${target}">
    <span class="analytics-hero-stat-top">${icon(iconName, 15)}${esc(label)}</span>
    <span class="analytics-hero-stat-value">${esc(value)}</span>
    <span class="analytics-hero-stat-foot">${esc(foot)}</span>
  </button>`;
}

page("/analytics", {
  roles: ["admin"],
  title: "Auswertungen",
  refreshOn: ["loans", "tickets", "prints", "inventory", "network"],
  async load(ctx) {
    const days = Number(ctx.query.get("days")) || 30;
    const data = await api.get("/api/analytics", { days });
    return { ...data, days };
  },
  render(data, ctx) {
    const k = data.kpis || {};
    const range = data.range || {};
    const timezone = range.timezone || "Europe/Berlin";
    const rangeText = range.from && range.to
      ? `${formatRangeDay(range.from, timezone)} – ${formatRangeDay(range.to, timezone)}`
      : `${data.days || 30} Tage`;
    const loansByDay = data.loans_by_day || [];
    const ticketsByDay = data.tickets_by_day || [];
    const printsByDay = data.prints_by_day || [];
    const categories = data.categories || [];
    const network = data.network || [];
    const consumption = data.consumption || [];
    const inventoryValue = data.inventory_value || [];
    const seasonal = data.seasonal || { weekdays: [], hours: [] };
    const weekdayRows = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((label, i) => ({ label, value: (seasonal.weekdays || [])[i] || 0 }));
    const hourRows = (seasonal.hours || []).map((value, h) => ({ label: `${String(h).padStart(2, "0")}:00`, value })).filter((row) => row.value);
    const totalInventoryValue = inventoryValue.reduce((sum, item) => sum + (item.value || 0), 0);
    const dayLabels = (rows) => rows.map((row) => String(row.date || "").slice(5));

    return `<div class="page analytics-page">
      ${pageHeader({
      title: "Auswertungen",
      sub: `Schulbetrieb im Zeitraum ${rangeText} · ${esc(timezone)}`,
      actions: `<div class="analytics-range" role="group" aria-label="Zeitraum wählen">${RANGES.map(([days, label]) => `<a class="analytics-range-btn ${data.days === days ? "active" : ""}" href="#/analytics?days=${days}" ${data.days === days ? `aria-current="true"` : ""}>${label}</a>`).join("")}</div>
        ${ctx.has("export.data") && ctx.has("tickets.view_all") ? `<a class="btn btn--soft" href="/api/tickets-export">${icon("download", 15)} Tickets CSV</a>` : ""}`
    })}

      <section class="analytics-hero" aria-labelledby="analytics-hero-title">
        <div class="analytics-hero-top">
          <div>
            <span class="analytics-eyebrow">${icon("shield", 13)} Admin-Bericht</span>
            <h2 id="analytics-hero-title">Schulbetrieb auf einen Blick</h2>
            <p class="analytics-hero-sub">Ausleihe, Support, Netzwerk, 3D-Druck und Inventar im Vergleich · ${esc(rangeText)}</p>
          </div>
          <div class="analytics-range-pill">${icon("calendar", 15)}<span><b>${esc(String(data.days || 30))} Tage</b> · ${esc(timezone)}</span></div>
        </div>
        <div class="analytics-hero-stats">
          ${heroStat("analytics-loans", "box", "Ausleihen", k.loans, `${k.loans_returned} zurückgegeben · ø ${k.avg_duration_minutes ? fmtDur(k.avg_duration_minutes) : "—"}`)}
          ${heroStat("analytics-support", "ticket", "Tickets", k.tickets, `${k.tickets_resolved} gelöst${k.avg_resolution_hours != null ? ` · Ø ${k.avg_resolution_hours} Std.` : ""}`)}
          ${heroStat("analytics-prints", "printer", "3D-Drucke", k.prints, `${k.prints_completed} fertig · ${k.prints_failed} fehlgeschlagen`)}
          ${heroStat("analytics-prints", "layers", "Inventar", k.items, `${money(totalInventoryValue)} Wert`)}
        </div>
        <nav class="analytics-jump" aria-label="Bereiche der Auswertung">
          <button type="button" data-analytics-jump="analytics-loans">${icon("box", 14)} Ausleihe</button>
          <button type="button" data-analytics-jump="analytics-support">${icon("ticket", 14)} Support &amp; Netzwerk</button>
          <button type="button" data-analytics-jump="analytics-prints">${icon("printer", 14)} 3D-Druck &amp; Bestand</button>
        </nav>
      </section>

      <section class="analytics-section" id="analytics-loans" aria-labelledby="analytics-loans-title">
        ${sectionHead("analytics-loans", "box", "Ausleihe", "Reservierungen, Rückgaben und Nutzung der Geräte im Zeitraum",
          chip("Überfälligkeitsquote", `${k.overdue_rate ?? 0}%`, (k.overdue_rate || 0) > 10 ? "warn" : "ok")
          + chip("Ø Ausleihdauer", k.avg_duration_minutes ? fmtDur(k.avg_duration_minutes) : "—")
          + chip("Zurückgegeben", String(k.loans_returned ?? 0)))}
        <div class="analytics-grid">
          ${analyticsCard({
            iconName: "chart",
            title: "Ausleihaktivität",
            meta: `${k.loans ?? 0} Ausleihen im Zeitraum`,
            span: 8,
            body: `<div class="analytics-legend"><span><i style="background:var(--accent)"></i>Reservierungen</span><span><i style="background:var(--chart-2)"></i>Rückgaben</span></div>
              ${trendChart({
                series: [
                  { values: loansByDay.map((row) => row.count), color: accentColor() },
                  { values: loansByDay.map((row) => row.returned), color: "var(--chart-2)" }
                ],
                labels: dayLabels(loansByDay),
                height: 230,
                emptyTitle: "Keine Ausleihen in diesem Zeitraum"
              })}`
          })}
          ${analyticsCard({
            iconName: "tag",
            title: "Ausleihen nach Kategorie",
            span: 4,
            body: categories.length
              ? donut({ segments: categories.slice(0, 7).map((c, i) => ({ label: c.category, value: c.count, color: CHART_COLORS[i % CHART_COLORS.length] })), centerSub: "Ausleihen" })
              : emptyState({ iconName: "chart", title: "Keine Ausleihen in diesem Zeitraum" })
          })}
          ${analyticsCard({ iconName: "box", title: "Meistausgeliehene Geräte", span: 4, body: barList((data.top_items || []).map((i) => ({ label: i.name, value: i.count }))) })}
          ${analyticsCard({ iconName: "building", title: "Raumnutzung", span: 4, body: barList((data.rooms || []).map((r) => ({ label: r.room, value: r.count })), { color: "var(--chart-2)" }) })}
          ${analyticsCard({ iconName: "users", title: "Aktivste Lehrkräfte", span: 4, body: barList((data.teachers || []).map((t) => ({ label: t.name, value: t.count })), { color: "var(--chart-5)" }) })}
        </div>
      </section>

      <section class="analytics-section" id="analytics-support" aria-labelledby="analytics-support-title">
        ${sectionHead("analytics-support", "ticket", "Support & Netzwerk", "Ticketaufkommen, Reaktionszeiten und WLAN-Qualität nach Raum",
          chip("Ø Reaktionszeit", k.avg_response_minutes != null ? `${k.avg_response_minutes} Min.` : "—")
          + chip("Ø Lösungszeit", k.avg_resolution_hours != null ? `${k.avg_resolution_hours} Std.` : "—")
          + chip("SLA-Verstöße", String(k.sla_breaches ?? 0), k.sla_breaches ? "warn" : "ok")
          + chip("Netzwerkmessungen", String(k.network_samples ?? 0))
          + chip("Ausfälle", String(k.outages ?? 0), k.outages ? "warn" : ""))}
        <div class="analytics-grid">
          ${analyticsCard({
            iconName: "chart",
            title: "Supportvolumen",
            meta: `${k.tickets ?? 0} Tickets · ${k.tickets_resolved ?? 0} gelöst`,
            span: 12,
            body: trendChart({ series: [{ values: ticketsByDay.map((row) => row.count), color: "var(--chart-4)" }], labels: dayLabels(ticketsByDay), height: 200, emptyTitle: "Keine Tickets in diesem Zeitraum" })
          })}
          ${analyticsCard({ iconName: "ticket", title: "Ticketkategorien", span: 6, body: barList((data.ticket_categories || []).map((t) => ({ label: t.category, value: t.count })), { color: "var(--chart-4)" }) })}
          ${analyticsCard({ iconName: "map", title: "Tickets nach Raum", span: 6, body: barList((data.ticket_rooms || []).map((t) => ({ label: t.room, value: t.count })), { color: "var(--chart-3)" }) })}
          ${analyticsCard({
            iconName: "wifi",
            title: "Netzwerkqualität nach Raum",
            meta: `${network.length} ${network.length === 1 ? "Raum" : "Räume"} mit Messwerten`,
            span: 12,
            body: network.length
              ? `<div class="table-wrap"><table class="table table--cards"><thead><tr><th>Raum</th><th>Gebäude</th><th class="num">Wert</th><th class="num">Latenz</th><th class="num">Download</th><th class="num">Verlust</th><th class="num">Messwerte</th></tr></thead>
                  <tbody>${network.map((n) => `<tr><td data-label="Raum"><b>${esc(n.room)}</b></td><td data-label="Gebäude" class="cell-sub">${esc(n.building || "—")}</td>
                    <td data-label="Wert" class="num ${n.score != null && n.score < 45 ? "danger-text" : n.score != null && n.score < 75 ? "warn-text" : "ok-text"}">${esc(String(n.score ?? "—"))}</td>
                    <td data-label="Latenz" class="num">${esc(String(n.latency ?? "—"))} ms</td><td data-label="Download" class="num">${esc(String(n.down ?? "—"))}</td><td data-label="Verlust" class="num">${esc(String(n.loss ?? "—"))}%</td><td data-label="Messwerte" class="num">${esc(String(n.samples ?? 0))}</td></tr>`).join("")}</tbody></table></div>`
              : emptyState({ iconName: "wifi", title: "Keine Netzwerkmessungen", text: "Raummessungen und Prüfungen erscheinen hier." })
          })}
        </div>
      </section>

      <section class="analytics-section" id="analytics-prints" aria-labelledby="analytics-prints-title">
        ${sectionHead("analytics-prints", "printer", "3D-Druck & Bestand", "Druckaufträge, Materialverbrauch, Nutzung und Inventarwert",
          chip("Erfolgsquote", k.print_success_rate == null ? "—" : `${k.print_success_rate}%`, k.print_success_rate != null && k.print_success_rate < 80 ? "warn" : "ok")
          + chip("Material", `${k.print_grams ?? 0} g`)
          + chip("Inventarwert", money(totalInventoryValue))
          + chip("Geräte", String(k.items ?? 0)))}
        <div class="analytics-grid">
          ${analyticsCard({
            iconName: "chart",
            title: "Druckaufträge im Zeitverlauf",
            meta: `${k.prints_completed ?? 0} abgeschlossen · ${k.prints_failed ?? 0} fehlgeschlagen`,
            span: 7,
            body: trendChart({ series: [{ values: printsByDay.map((row) => row.count), color: "var(--chart-3)" }], labels: dayLabels(printsByDay), height: 200, emptyTitle: "Keine Druckaufträge in diesem Zeitraum" })
          })}
          ${analyticsCard({ iconName: "layers", title: "Materialverteilung", span: 5, body: barList((data.print_materials || []).map((m) => ({ label: m.material, value: m.count })), { color: "var(--chart-3)" }) })}
          ${analyticsCard({
            iconName: "tag",
            title: "Verbrauchsmaterial-Nutzung",
            span: 6,
            body: consumption.length
              ? `<div class="table-wrap"><table class="table table-compact table--cards"><thead><tr><th>Artikel</th><th class="num">Verwendet</th><th class="num">Nachgefüllt</th></tr></thead>
                  <tbody>${consumption.map((c) => `<tr><td data-label="Artikel">${esc(c.name)}</td><td data-label="Verwendet" class="num">${esc(String(c.used))} ${esc(c.unit)}</td><td data-label="Nachgefüllt" class="num">+${esc(String(c.restocked))}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="faint small">Keine Bestandsbewegungen in diesem Zeitraum.</p>`
          })}
          ${analyticsCard({
            iconName: "calendar",
            title: "Saisonales Muster",
            span: 6,
            body: `<div class="analytics-subhead">Ausleihen nach Wochentag</div>${barList(weekdayRows)}<div class="divider"></div><div class="analytics-subhead">Ausleihen nach Uhrzeit</div>${barList(hourRows)}`
          })}
          ${analyticsCard({ iconName: "box", title: "Gerätenutzung", meta: "Ausleihen im Zeitraum", span: 6, body: barList((data.utilisation || []).map((u) => ({ label: u.name, value: u.loans })), { color: "var(--chart-6)" }) })}
          ${analyticsCard({ iconName: "layers", title: "Inventarwert nach Kategorie", span: 6, body: barList(inventoryValue.map((c) => ({ label: c.category, value: c.value || 0 })), { format: (v) => money(v), color: "var(--chart-5)" }) })}
        </div>
      </section>
    </div>`;
  },
  mount(root) {
    root.querySelectorAll("[data-analytics-jump]").forEach((button) => {
      button.addEventListener("click", () => {
        const target = root.querySelector(`#${button.getAttribute("data-analytics-jump")}`);
        if (!target)
          return;
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        const heading = target.querySelector("h2");
        if (heading) {
          heading.setAttribute("tabindex", "-1");
          heading.focus({ preventScroll: true });
        }
      });
    });
  }
});

export { RANGES };
