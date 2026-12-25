import { pageHeader } from "/js/views/shared.js";
import { accentColor, badge, emptyState, esc, fmtDateTime, fmtTime, icon, lineChart, timeAgo, traffic } from "/js/ui.js";

const OUTAGE_SEVERITY_LABELS = { minor: "Gering", major: "Erheblich", critical: "Kritisch" };

export default function register(host) {
  host.registerNav({ label: "Netzwerk", icon: "activity", path: "/plugins/network-diagnostics" });
  host.registerPage({
    path: "/plugins/network-diagnostics",
    title: "Netzwerk",
    refreshOn: ["network", "rooms", "tickets"],
    async load() {
      return host.api.get("/proxy/monitor");
    },
    render(data) {
      const summary = data.summary || {};
      const probes = data.probes || [];
      return `<div class="page">
      ${pageHeader({ title: "Netzwerk- & Gebäudeüberwachung", sub: `Live-Messung alle ${summary.interval_seconds || "—"} s · aktualisiert ${esc(fmtTime(data.updated_at))}`, actions: `<a class="btn" href="#/rooms?tab=plan">${icon("map", 16)} Plan</a>${summary.targets ? `<span class="chip">Ziele ${esc(summary.targets.map((t) => t.label || t.name || t.host || t.url || t.target || String(t)).join(", "))}</span>` : ""}` })}

      <div class="widgets">
        <div class="card stat ${summary.active_outages ? "stat--crit" : ""} w-3"><div class="stat-label">Aktive Ausfälle</div><div class="stat-value">${summary.active_outages || 0}</div><div class="stat-foot">${data.outages?.length || 0} erfasst</div></div>
        <div class="card stat w-3"><div class="stat-label">Räume online</div><div class="stat-value">${summary.online || 0}<small>/${summary.rooms || 0}</small></div><div class="stat-foot">in den letzten 6 Std. gemessen</div></div>
        <div class="card stat ${summary.avg_score != null && summary.avg_score < 60 ? "stat--warn" : "stat--ok"} w-3"><div class="stat-label">Durchschnittsqualität</div><div class="stat-value">${summary.avg_score ?? "—"}</div><div class="stat-foot">${summary.measured || 0} Räume mit Daten</div></div>
        <div class="card stat w-3"><div class="stat-label">Messverfügbarkeit</div><div class="stat-value">${data.probe_uptime ?? "—"}<small>%</small></div><div class="stat-foot">letzte 24 Std.</div></div>

        <div class="card w-8">
          <div class="card-head">${icon("map", 17)}<h3>Raumqualität</h3><span class="grow"></span><a class="card-link" href="#/rooms?tab=plan">Heatmap</a></div>
          <div class="card-body card-body--flush">
            ${(data.rooms || []).length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Raum</th><th>Qualität</th><th>Latenz</th><th>Download</th><th>Verlust</th><th>Letzte Messung</th><th>Offene Tickets</th></tr></thead>
                <tbody>${data.rooms.map((room) => `<tr class="is-clickable" data-room="${esc(room.room_id)}">
                  <td><b>${esc(room.name)}</b><div class="cell-sub">${esc(room.building || "")}</div></td>
                  <td>${traffic(room.level, `${room.score}/100`)}</td>
                  <td>${room.sample?.latency_ms ?? "—"} ms</td><td>${room.sample?.down_mbps ?? "—"} Mbit/s</td><td>${room.sample?.loss_pct ?? "—"} %</td>
                  <td class="cell-sub">${room.sample ? esc(timeAgo(room.sample.ts)) : "nie"}</td>
                  <td>${(data.tickets_by_room || []).find((t) => t.room_id === room.room_id)?.c || 0}</td></tr>`).join("")}</tbody></table></div>` : emptyState({ iconName: "wifi", title: "Keine Raumdaten", text: "Messen Sie Räume oder lassen Sie den Scheduler das Netzwerk prüfen." })}
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("alert", 17)}<h3>Handlungsbedarf</h3></div>
          <div class="card-body">
            ${(data.poor_rooms || []).length ? data.poor_rooms.map((room) => `<a class="list-item list-item--link" href="#/rooms/${esc(room.room_id)}" style="text-decoration:none">
                  <span class="traffic traffic--${room.level}"></span>
                  <div class="list-main"><div class="list-title">${esc(room.name)}</div><div class="list-sub">${esc((room.reasons || []).slice(0, 2).join(" · "))}</div></div>
                  <b class="${room.level === "crit" ? "danger-text" : "warn-text"}">${room.score}</b></a>`).join("") : `<div class="note note--ok">${icon("check", 14)}<div>Alle Räume im Zielbereich.</div></div>`}
            <div class="divider"></div>
            <div class="section-title">Letzte Messung</div>
            ${data.latest_probe ? `<div class="small">${esc(fmtDateTime(data.latest_probe.ts))}</div>
              <div class="row between mt-1"><span class="faint small">Latenz</span><b>${data.latest_probe.latency_ms ?? "—"} ms</b></div>
              <div class="row between"><span class="faint small">Herunterladen</span><b>${data.latest_probe.down_mbps ?? "—"} Mbit/s</b></div>
              <div class="row between"><span class="faint small">Verlust</span><b>${data.latest_probe.loss_pct ?? "—"} %</b></div>` : `<p class="faint small">Noch keine Messdaten.</p>`}
          </div>
        </div>

        <div class="card w-8">
          <div class="card-head">${icon("activity", 17)}<h3>Messverlauf</h3><span class="grow"></span><span class="faint tiny">Latenz & Durchsatz</span></div>
          <div class="card-body">${lineChart({
      series: [
        { values: probes.slice().reverse().map((p) => p.latency_ms || 0), color: "#7cc4ff" },
        { values: probes.slice().reverse().map((p) => p.down_mbps || 0), color: accentColor() }
      ],
      labels: probes.slice().reverse().map((p) => fmtTime(p.ts)),
      height: 160
    })}</div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("alert", 17)}<h3>Ausfälle</h3></div>
          <div class="card-body card-body--flush">
            ${(data.outages || []).length ? `<div class="list">${data.outages.slice(0, 8).map((outage) => `<div class="list-item"><div class="list-main">
                  <div class="list-title">${esc(outage.room_name || outage.building || "Netzwerk")} ${outage.open ? badge("aktiv", "crit") : badge("behoben", "ok")}</div>
                  <div class="list-sub">${esc(fmtDateTime(outage.started_at))} · ${esc(OUTAGE_SEVERITY_LABELS[outage.severity] || outage.severity)}</div>
                  ${outage.cause ? `<div class="faint tiny">${esc(outage.cause)}</div>` : ""}</div></div>`).join("")}</div>` : `<div class="empty" style="padding:24px"><p class="faint">Keine Ausfälle erfasst.</p></div>`}
          </div>
        </div>
      </div>
    </div>`;
    },
    mount(root) {
      root.querySelectorAll("[data-room]").forEach((row) => row.addEventListener("click", () => location.hash = `#/rooms/${row.getAttribute("data-room")}`));
    }
  });
}
