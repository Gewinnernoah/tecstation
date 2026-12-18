import { api } from "../api.js";
import { page } from "../router.js";
import { badge, emptyState, esc, icon, timeAgo } from "../ui.js";
import { pageHeader } from "./shared.js";

var SEVERITY = {
  critical: { label: "Kritisch", kind: "crit", icon: "alert" },
  warning: { label: "Warnung", kind: "warn", icon: "alert" },
  info: { label: "Vorschlag", kind: "info", icon: "zap" },
  success: { label: "Gesund", kind: "ok", icon: "check" }
};
page("/insights", {
  permission: "insights.view",
  title: "Automatisierung & Hinweise",
  refreshOn: ["loans", "inventory", "tickets", "prints", "network"],
  async load() {
    return api.get("/api/insights");
  },
  render(data) {
    const counts = data.counts || {};
    return `<div class="page">
      ${pageHeader({
      title: "Automatisierung & Hinweise",
      sub: "Das System analysiert Inventar, Ausleihe, Support und Netzwerk und schlägt konkrete nächste Schritte vor.",
      actions: `<button class="btn" id="reload-insights">${icon("refresh", 15)} Neu berechnen</button>`
    })}

      <div class="widgets">
        <div class="card stat ${counts.critical ? "stat--crit" : ""} w-3"><div class="stat-label">Kritisch</div><div class="stat-value">${counts.critical || 0}</div><div class="stat-foot">sofort handeln</div></div>
        <div class="card stat ${counts.warning ? "stat--warn" : ""} w-3"><div class="stat-label">Warnungen</div><div class="stat-value">${counts.warning || 0}</div><div class="stat-foot">diese Woche einplanen</div></div>
        <div class="card stat stat--info w-3"><div class="stat-label">Vorschläge</div><div class="stat-value">${counts.info || 0}</div><div class="stat-foot">Ablaufverbesserungen</div></div>
        <div class="card stat w-3"><div class="stat-label">Letzte Analyse</div><div class="stat-value" style="font-size:18px">${esc(timeAgo(data.generated_at))}</div><div class="stat-foot">Regeln auf Live-Daten</div></div>
      </div>

      ${(data.insights || []).length ? `<div class="col" style="gap:12px">${data.insights.map((insight) => {
      const meta = SEVERITY[insight.severity] || SEVERITY.info;
      return `<div class="card insight-card insight-card--${insight.severity}">
                <div class="card-body">
                  <div class="row row--top" style="gap:14px">
                    <div class="insight-icon insight-icon--${insight.severity}">${icon(meta.icon, 20)}</div>
                    <div class="grow">
                      <div class="row between"><div><div class="row" style="gap:8px">${badge(meta.label, meta.kind)}<span class="chip">${esc(insight.category)}</span></div>
                        <div style="font-weight:650;font-size:15px;margin-top:6px">${esc(insight.title)}</div></div>
                        ${insight.metric ? `<div class="insight-metric">${esc(insight.metric)}</div>` : ""}</div>
                      <div class="muted small mt-1" style="line-height:1.55">${esc(insight.detail)}</div>
                      ${insight.action ? `<a class="btn btn--sm btn--soft mt-2" href="#${esc(insight.action.link)}">${esc(insight.action.label)} ${icon("arrow-right", 13)}</a>` : ""}
                    </div>
                  </div>
                </div>
              </div>`;
    }).join("")}</div>` : emptyState({ iconName: "zap", title: "Nichts zu melden", text: "Hinweise erscheinen, sobald genügend Daten vorliegen." })}

      <div class="note">${icon("info", 15)}<div>Empfehlungen basieren auf echten Betriebsdaten mit deterministischen Regeln – kein externer KI-Dienst, keine Daten verlassen den Schulserver. Sie aktualisieren sich nach Änderungen und alle paar Minuten automatisch.</div></div>
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelector("#reload-insights")?.addEventListener("click", () => ctx.refresh());
  }
});

export { SEVERITY };
