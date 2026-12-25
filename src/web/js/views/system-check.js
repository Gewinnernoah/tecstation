import { api } from "../api.js";
import { page } from "../router.js";
import { badge, emptyState, esc, fmtDateTime, icon, toast, traffic, withBusy } from "../ui.js";
import { pageHeader } from "./shared.js";

const STATUS_LABEL = { ok: "OK", warn: "Warnung", crit: "Kritisch", info: "Hinweis" };
const STATUS_RANK = { crit: 0, warn: 1, info: 2, ok: 3 };
const STATUS_TONE = { ok: "ok", warn: "warn", crit: "crit", info: "none" };

function statusBadge(status) {
  const tone = STATUS_TONE[status] || "neutral";
  return badge(STATUS_LABEL[status] || "Hinweis", tone === "none" ? "neutral" : tone);
}

function statusTraffic(status) {
  return traffic(status === "ok" ? "ok" : status === "warn" ? "warn" : status === "crit" ? "crit" : "unknown");
}

function worstStatus(items) {
  let worst = "ok";
  for (const item of items || []) {
    if (STATUS_RANK[item.status] !== undefined && STATUS_RANK[item.status] < STATUS_RANK[worst]) worst = item.status;
  }
  return worst;
}

function checkRow(check) {
  return `<div class="list-item sc-item">
    <div class="list-dot">${statusTraffic(check.status)}</div>
    <div class="list-main">
      <div class="sc-item-head"><span>${esc(check.title)}</span>${statusBadge(check.status)}</div>
      <div class="sc-item-detail">${esc(check.detail || "")}</div>
    </div>
    ${check.link ? `<div class="list-side"><a class="btn btn--sm btn--ghost" href="#${esc(check.link)}">Öffnen ${icon("chevron-right", 12)}</a></div>` : ""}
  </div>`;
}

function groupChecks(checks) {
  const groups = [];
  for (const check of checks) {
    let group = groups.find((entry) => entry.name === check.group);
    if (!group) {
      group = { name: check.group, items: [], counts: { ok: 0, warn: 0, crit: 0, info: 0 } };
      groups.push(group);
    }
    group.items.push(check);
  }
  for (const group of groups) {
    group.items.sort((a, b) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9));
    for (const item of group.items) group.counts[item.status] = (group.counts[item.status] || 0) + 1;
    group.worst = worstStatus(group.items);
  }
  return groups.sort((a, b) => (STATUS_RANK[a.worst] ?? 9) - (STATUS_RANK[b.worst] ?? 9));
}

function groupSummary(counts) {
  return ["crit", "warn", "info", "ok"]
    .filter((status) => counts[status] > 0)
    .map((status) => (status === "crit" ? badge(`${counts[status]} kritisch`, "crit") : status === "warn" ? badge(`${counts[status]} ${counts[status] === 1 ? "Warnung" : "Warnungen"}`, "warn") : status === "info" ? badge(`${counts[status]} ${counts[status] === 1 ? "Hinweis" : "Hinweise"}`, "neutral") : badge(`${counts[status]} OK`, "ok")))
    .join("");
}

page("/system-check", {
  roles: ["admin"],
  title: "Systemcheck",
  refreshOn: ["system"],
  async load() {
    return api.get("/api/system-check");
  },
  render(data) {
    const checks = data.checks || [];
    const counts = data.counts || {};
    const groups = groupChecks(checks);
    const attention = checks
      .filter((check) => check.status === "crit" || check.status === "warn")
      .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status]);
    const overall = data.overall || "info";
    const tone = overall === "crit" ? "crit" : overall === "warn" ? "warn" : overall === "ok" ? "ok" : "info";
    const verdictTitle = overall === "ok" ? "Alles in Ordnung" : overall === "crit" ? "Kritische Punkte gefunden" : overall === "warn" ? "Einige Punkte benötigen Aufmerksamkeit" : "Noch keine Bewertung";
    const verdictText =
      overall === "ok"
        ? "Alle Prüfungen sind unauffällig. Es besteht kein Handlungsbedarf."
        : attention.length
          ? `${attention.length} ${attention.length === 1 ? "Prüfpunkt braucht" : "Prüfpunkte brauchen"} Ihre Aufmerksamkeit. Die übrigen ${counts.ok || 0} Prüfungen sind in Ordnung.`
          : "Die Ergebnisse liegen zur Information vor.";
    return `<div class="page">
      ${pageHeader({
      title: "Systemcheck",
      sub: `Prüft Sicherung, Sicherheit, Betrieb, Datenbank und weitere Bereiche · Stand ${fmtDateTime(data.generated_at)}`,
      actions: `<a class="btn" href="#/admin/diagnostics">${icon("cpu", 15)} Diagnose & Wartung</a><button class="btn btn--soft" id="verify-backup-check">${icon("shield", 15)} Sicherung prüfen</button><button class="btn btn--primary" id="refresh-check">${icon("refresh", 15)} Aktualisieren</button>`
    })}
      <div class="card sc-verdict sc-verdict--${tone}">
        <div class="card-body">
          <div class="sc-verdict-main">
            <div class="sc-verdict-icon">${icon(overall === "ok" ? "check" : "alert", 22)}</div>
            <div class="grow">
              <div class="sc-verdict-title">${verdictTitle}</div>
              <div class="muted small">${esc(verdictText)}</div>
            </div>
            <div class="sc-verdict-counts">
              ${badge(`${counts.ok || 0} OK`, "ok")}
              ${badge(`${counts.warn || 0} ${counts.warn === 1 ? "Warnung" : "Warnungen"}`, (counts.warn || 0) > 0 ? "warn" : "neutral")}
              ${badge(`${counts.crit || 0} kritisch`, (counts.crit || 0) > 0 ? "crit" : "neutral")}
              ${badge(`${counts.info || 0} ${counts.info === 1 ? "Hinweis" : "Hinweise"}`, "neutral")}
            </div>
          </div>
        </div>
      </div>

      ${attention.length ? `<div class="card">
        <div class="card-head">${icon("alert", 17)}<h3>Handlungsbedarf</h3><span class="grow"></span><span class="faint tiny">nach Dringlichkeit sortiert</span></div>
        <div class="card-body card-body--flush"><div class="list">${attention.map(checkRow).join("")}</div></div>
      </div>` : ""}

      ${groups.length ? `<div>
        <div class="sc-section-head">
          <div><div class="section-title" style="margin:0">Alle Prüfbereiche</div><div class="faint tiny">Bereiche mit Handlungsbedarf sind aufgeklappt, unauffällige Bereiche eingeklappt.</div></div>
          <div class="btn-row"><button class="btn btn--sm btn--ghost" data-sc-expand>Alle ausklappen</button><button class="btn btn--sm btn--ghost" data-sc-collapse>Alle einklappen</button></div>
        </div>
        <div class="sc-groups">${groups.map((group) => `<details class="card sc-group" ${group.worst === "crit" || group.worst === "warn" ? "open" : ""}>
          <summary class="card-head sc-group-head">
            <span class="sc-group-caret">${icon("chevron-right", 16)}</span>
            ${statusTraffic(group.worst)}
            <span class="sc-group-title">${esc(group.name)}</span>
            <span class="grow"></span>
            <span class="sc-group-counts">${groupSummary(group.counts)}</span>
          </summary>
          <div class="card-body card-body--flush"><div class="list">${group.items.map(checkRow).join("")}</div></div>
        </details>`).join("")}</div>
      </div>` : emptyState({ iconName: "shield", title: "Keine Prüfpunkte", text: "Der Systemcheck konnte keine Daten sammeln." })}
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelector("#refresh-check")?.addEventListener("click", () => ctx.refresh());
    root.querySelector("[data-sc-expand]")?.addEventListener("click", () => {
      root.querySelectorAll("details.sc-group").forEach((entry) => { entry.open = true; });
    });
    root.querySelector("[data-sc-collapse]")?.addEventListener("click", () => {
      root.querySelectorAll("details.sc-group").forEach((entry) => { entry.open = false; });
    });
    root.querySelector("#verify-backup-check")?.addEventListener("click", async (event) => {
      await withBusy(event.currentTarget, async () => {
        try {
          const result = await api.post("/api/admin/maintenance", { action: "verify-backup" });
          if (result.detail?.ok) toast("Wiederherstellungsprüfung erfolgreich");
          else toast(`Wiederherstellungsprüfung fehlgeschlagen: ${result.detail?.error || "unbekannter Fehler"}`, "error");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
  }
});
