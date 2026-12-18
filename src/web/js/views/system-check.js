import { api } from "../api.js";
import { page } from "../router.js";
import { badge, emptyState, esc, fmtDateTime, icon, toast, traffic, withBusy } from "../ui.js";
import { pageHeader } from "./shared.js";

function statusBadge(status) {
  if (status === "ok") return badge("OK", "ok");
  if (status === "warn") return badge("Warnung", "warn");
  if (status === "crit") return badge("Kritisch", "crit");
  return badge("Hinweis", "neutral");
}

function statusTone(status) {
  return status === "ok" ? "good" : status === "warn" ? "warn" : status === "crit" ? "crit" : "unknown";
}

page("/system-check", {
  permission: "diagnostics.view",
  title: "Systemcheck",
  refreshOn: ["system"],
  async load() {
    return api.get("/api/system-check");
  },
  render(data) {
    const groups = [];
    for (const check of data.checks || []) {
      let group = groups.find((entry) => entry.name === check.group);
      if (!group) {
        group = { name: check.group, items: [] };
        groups.push(group);
      }
      group.items.push(check);
    }
    return `<div class="page">
      ${pageHeader({
      title: "Systemcheck",
      sub: `Backup-Ampel, Sicherheit, Datenbank und Betrieb auf einen Blick · Stand ${fmtDateTime(data.generated_at)}`,
      actions: `<a class="btn" href="#/admin/diagnostics">${icon("cpu", 15)} Diagnose</a><button class="btn btn--soft" id="verify-backup-check">${icon("shield", 15)} Sicherung prüfen</button><button class="btn btn--primary" id="refresh-check">${icon("refresh", 15)} Aktualisieren</button>`
    })}
      <div class="note ${data.overall === "crit" ? "note--danger" : data.overall === "warn" ? "note--warn" : ""}">
        ${icon(data.overall === "ok" ? "check" : "alert", 16)}
        <div><b>${data.overall === "ok" ? "Alles in Ordnung" : data.overall === "warn" ? "Einige Punkte benötigen Aufmerksamkeit" : "Kritische Punkte gefunden"}</b>
          <span> · ${data.counts?.ok || 0} OK, ${data.counts?.warn || 0} Warnungen, ${data.counts?.crit || 0} kritisch.</span></div>
      </div>

      <div class="widgets">
        <div class="card stat ${data.counts?.ok ? "stat--ok" : ""} w-3"><div class="stat-label">OK</div><div class="stat-value">${data.counts?.ok || 0}</div><div class="stat-foot">geprüfte Punkte</div></div>
        <div class="card stat ${data.counts?.warn ? "stat--warn" : ""} w-3"><div class="stat-label">Warnungen</div><div class="stat-value">${data.counts?.warn || 0}</div><div class="stat-foot">bitte prüfen</div></div>
        <div class="card stat ${data.counts?.crit ? "stat--crit" : ""} w-3"><div class="stat-label">Kritisch</div><div class="stat-value">${data.counts?.crit || 0}</div><div class="stat-foot">sofort handeln</div></div>
        <div class="card stat w-3"><div class="stat-label">Hinweise</div><div class="stat-value">${data.counts?.info || 0}</div><div class="stat-foot">zur Information</div></div>
      </div>

      ${groups.length ? `<div class="grid grid--2">${groups.map((group) => `<div class="card">
        <div class="card-head">${icon("shield", 17)}<h3>${esc(group.name)}</h3><span class="grow"></span><span class="faint tiny">${group.items.length}</span></div>
        <div class="card-body card-body--flush"><div class="list">${group.items.map((check) => `<div class="list-item">
          <div class="list-dot" style="color:${check.status === "ok" ? "var(--accent)" : check.status === "warn" ? "var(--warn)" : check.status === "crit" ? "var(--danger)" : "var(--muted)"}">${traffic(statusTone(check.status))}</div>
          <div class="list-main"><div class="list-title">${esc(check.title)} ${statusBadge(check.status)}</div><div class="list-sub">${esc(check.detail || "")}</div></div>
          ${check.link ? `<div class="list-side"><a class="btn btn--sm btn--ghost" href="#${esc(check.link)}">Öffnen ${icon("chevron-right", 12)}</a></div>` : ""}
        </div>`).join("")}</div></div>
      </div>`).join("")}</div>` : emptyState({ iconName: "shield", title: "Keine Prüfpunkte", text: "Der Systemcheck konnte keine Daten sammeln." })}
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelector("#refresh-check")?.addEventListener("click", () => ctx.refresh());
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
