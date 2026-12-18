import { api } from "../api.js";
import { refresh } from "../router.js";
import { badge, confirmDialog, emptyState, esc, fmtDateTime, icon, money, openModal, toast } from "../ui.js";
import { openFormModal } from "../form-modal.js";

export function auditsHtml(data, ctx) {
  return `<div class="card">
    <div class="card-head">${icon("scan", 17)}<h3>Inventuren</h3><span class="grow"></span>
      ${ctx.has("inventory.audit") ? `<button class="btn btn--sm btn--primary" id="start-audit">${icon("plus", 14)} Inventur starten</button>` : ""}</div>
    <div class="card-body card-body--flush">
      ${(data.audits?.audits || []).length ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>Gestartet</th><th>Von</th><th>Status</th><th class="num">Erwartet</th><th class="num">Gefunden</th><th class="num">Fehlt</th><th></th></tr></thead>
          <tbody>${data.audits.audits.map((audit) => `<tr><td>${esc(fmtDateTime(audit.started_at))}</td><td>${esc(audit.started_by_name || "—")}</td>
                <td>${audit.status === "running" ? badge("Läuft", "info") : badge("Abgeschlossen", "ok")}</td>
                <td class="num">${audit.expected_count}</td><td class="num">${audit.found_count}</td>
                <td class="num ${audit.missing_count ? "danger-text" : ""}">${audit.missing_count}</td>
                <td class="right"><button class="btn btn--sm btn--soft" data-open-audit="${esc(audit.id)}">${audit.status === "running" ? "Fortsetzen" : "Bericht"}</button></td></tr>`).join("")}</tbody></table></div>` : emptyState({ iconName: "scan", title: "Noch keine Inventuren", text: "Scannen Sie alle Geräte gegen den erwarteten Bestand, um fehlende Ausstattung zu finden und das Risiko zu bewerten.", action: ctx.has("inventory.audit") ? `<button class="btn btn--soft btn--sm" id="start-audit-empty">Inventur starten</button>` : "" })}
    </div>
  </div>
  <div class="note">${icon("info", 15)}<div>Inventuren vergleichen den erwarteten Bestand mit den tatsächlich gescannten Geräten. Fehlende Geräte werden mit ihrem Wert aufgeführt, damit Sie das Risiko einschätzen können; das Team wird beim Abschluss benachrichtigt.</div></div>`;
}

export async function openAudit(auditId, ctx, canEdit) {
  let data;
  try {
    data = await api.get(`/api/inventory/audits/${auditId}`);
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const audit = data.audit;
  const running = audit.status === "running";
  const renderBody = () => `<div class="row between mb-2">
      <div><div style="font-weight:650">${esc(fmtDateTime(audit.started_at))} · ${esc(audit.started_by_name || "Personal")}</div>
      <div class="faint small">${data.entries.length} geprüft · Risiko <b class="${data.risk === "high" ? "danger-text" : data.risk === "medium" ? "warn-text" : "ok-text"}">${esc({ high: "Hoch", medium: "Mittel", low: "Niedrig" }[data.risk] || data.risk)}</b></div></div>
      ${running ? badge("Läuft", "info") : badge("Abgeschlossen", "ok")}
    </div>
    <div class="metric-strip mb-2">
      <div><b>${audit.expected_count}</b><span>erwartet</span></div>
      <div><b class="ok-text">${data.entries.filter((e) => e.found).length}</b><span>gescannt</span></div>
      <div><b class="danger-text">${data.missing.length}</b><span>fehlen</span></div>
      <div><b>${money(data.missing_value_cents)}</b><span>Risikowert</span></div>
    </div>
    ${running && canEdit ? `<div class="scanner mb-2"><input class="input scan-input" id="audit-scan" placeholder="Inventarnummer, Barcode oder NFC scannen…" autocomplete="off" />
      <div class="scanner-hint"><span>Nach jedem Scan Enter drücken</span><span id="audit-feedback" class="ok-text"></span></div></div>` : ""}
    ${data.missing.length ? `<div class="section-title">Fehlende Geräte</div><div class="list" style="border:1px solid var(--border);border-radius:10px">${data.missing.map((entry) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(entry.item_name || "Unbekannt")}</div>
          <div class="list-sub mono">${esc(entry.inv_no || "")} · ${esc(entry.category || "")}</div></div>
          <span class="badge badge--crit">fehlt</span></div>`).join("")}</div>` : `<div class="note note--ok">${icon("check", 15)}<div>Alle erwarteten Geräte wurden gescannt.</div></div>`}
    ${data.unexpected.length ? `<div class="section-title mt-2">Unerwartete Scans</div>${data.unexpected.map((e) => `<span class="chip">${esc(e.code || e.inv_no || "")}</span>`).join(" ")}` : ""}
    ${data.entries.filter((e) => e.found && e.item_id).length ? `<div class="section-title mt-2">Gescannt</div><div class="tags">${data.entries.filter((e) => e.found && e.item_id).slice(0, 80).map((e) => `<span class="chip chip--accent">${esc(e.inv_no || e.item_name)}</span>`).join("")}</div>` : ""}`;
  openModal({
    title: "Inventur",
    size: "wide",
    body: renderBody(),
    footer: `${running && canEdit ? `<button class="btn" data-close>Schließen</button><button class="btn btn--primary" id="finish-audit">${icon("check", 16)} Inventur abschließen</button>` : `<button class="btn" data-close>Schließen</button>`}`,
    onMount: (modal, close) => {
      const attachScan = (input) => {
        input.focus();
        input.addEventListener("keydown", async (event) => {
          if (event.key !== "Enter")
            return;
          event.preventDefault();
          const code = input.value.trim();
          if (!code)
            return;
          try {
            const result = await api.post(`/api/inventory/audits/${auditId}/scan`, { code });
            if (result.unexpected)
              toast(`Unbekannter Code: ${result.code}`, "warn");
            else
              toast(`${result.item.name} · ${result.found}/${result.expected} gescannt`);
            data = await api.get(`/api/inventory/audits/${auditId}`);
            modal.querySelector(".modal-body").innerHTML = renderBody();
            const next = modal.querySelector("#audit-scan");
            if (next)
              attachScan(next);
          } catch (err) {
            toast(err.message, "error");
            input.select();
          }
        });
      };
      const first = modal.querySelector("#audit-scan");
      if (first)
        attachScan(first);
      modal.querySelector("#finish-audit")?.addEventListener("click", async () => {
        const ok = await confirmDialog({ title: "Inventur abschließen?", text: "Fehlende Geräte werden gemeldet und das Team benachrichtigt.", confirmLabel: "Inventur abschließen" });
        if (!ok)
          return;
        try {
          const result = await api.post(`/api/inventory/audits/${auditId}/finish`, {});
          toast(`Inventur abgeschlossen · ${result.missing} fehlen · Risiko ${({ high: "Hoch", medium: "Mittel", low: "Niedrig" }[result.risk] || result.risk)}`);
          close();
          refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}

function openStartAudit(storages, ctx) {
  openFormModal({
    title: "Inventur starten",
    size: "narrow",
    body: `<p class="muted small">Jedes aktive Gerät wird der Inventur hinzugefügt. Scannen Sie es beim Rundgang durch die Lagerräume.</p>
      <form class="field mt-2"><label for="audit-storage">Auf Lagerort begrenzen (optional)</label>
        <select class="select" id="audit-storage"><option value="">Alle Lagerorte</option>${storages.map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join("")}</select></form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="audit-start">${icon("play", 15)} Start</button>`,
    submitId: "audit-start",
    onSubmit: ({ root }) => api.post("/api/inventory/audits", { storage_id: root.querySelector("#audit-storage").value || null }),
    onSuccess: (result) => {
      refresh();
      openAudit(result.audit.id, ctx, true);
    },
  });
}

export const auditsTab = {
  key: "audits",
  label: "Inventuren",
  icon: "scan",
  permission: "inventory.audit",
  count(data) {
    return data.audits?.audits?.filter((audit) => audit.status === "running").length;
  },
  async load(ctx, common) {
    const audits = await api.get("/api/inventory/audits");
    return { ...common, audits };
  },
  render(data, ctx) {
    return auditsHtml(data, ctx);
  },
  mount(root, data, ctx) {
    root.querySelector("#start-audit")?.addEventListener("click", () => openStartAudit(data.storages?.storages || [], ctx));
    root.querySelector("#start-audit-empty")?.addEventListener("click", () => openStartAudit(data.storages?.storages || [], ctx));
    root.querySelectorAll("[data-open-audit]").forEach((button) => {
      button.addEventListener("click", () => openAudit(button.getAttribute("data-open-audit"), ctx, ctx.has("inventory.audit")));
    });
  }
};
