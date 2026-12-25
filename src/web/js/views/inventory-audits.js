import { api } from "../api.js";
import { refresh } from "../router.js";
import { badge, confirmDialog, emptyState, esc, fmtDateTime, icon, money, openModal, printDocument, toast } from "../ui.js";
import { openFormModal } from "../form-modal.js";
import { currentSchoolName } from "../../../shared/branding.js";
import { cameraActiveHtml, cameraButtonHtml, cameraErrorHtml, cameraPanelHtml, createCameraScanner } from "../camera-scan.js";

const RISK_LABELS = { high: "Hoch", medium: "Mittel", low: "Niedrig" };

function riskText(risk) {
  return RISK_LABELS[risk] || risk || "—";
}

function auditStatusText(status) {
  return status === "finished" ? "Abgeschlossen" : "Läuft";
}

function reportValue(entry) {
  return entry.value_cents === null || entry.value_cents === undefined ? "—" : money(Number(entry.value_cents) || 0);
}

function missingReportRowsHtml(entries) {
  if (!entries.length) return `<p class="muted">Keine fehlenden Geräte.</p>`;
  return `<table><thead><tr><th>Inventarnr.</th><th>Gerät</th><th>Kategorie</th><th>Erwarteter Lagerort</th><th>Aktueller Lagerort</th><th>Status</th><th>Wert</th><th>Hinweis</th></tr></thead>
    <tbody>${entries.map((entry) => `<tr>
      <td>${esc(entry.inv_no || "—")}</td>
      <td>${esc(entry.name || "Unbekannt")}</td>
      <td>${esc(entry.category || "—")}</td>
      <td>${esc(entry.expected_storage_label || "—")}</td>
      <td>${esc(entry.current_storage_label || "—")}</td>
      <td>${esc(entry.status || "—")}</td>
      <td>${esc(reportValue(entry))}</td>
      <td>${esc(entry.hint || "—")}</td>
    </tr>`).join("")}</tbody></table>`;
}

function unexpectedReportRowsHtml(entries) {
  if (!entries.length) return `<p class="muted">Keine unerwarteten Geräte oder unbekannten Codes.</p>`;
  return `<table><thead><tr><th>Inventarnr.</th><th>Scan-Code</th><th>Gerät</th><th>Kategorie</th><th>Aktueller Lagerort</th><th>Status</th><th>Wert</th><th>Hinweis</th></tr></thead>
    <tbody>${entries.map((entry) => `<tr>
      <td>${esc(entry.inv_no || "—")}</td>
      <td>${esc(entry.scan_code || "—")}</td>
      <td>${esc(entry.name || "Unbekannter Code")}</td>
      <td>${esc(entry.category || "—")}</td>
      <td>${esc(entry.current_storage_label || "—")}</td>
      <td>${esc(entry.status || "—")}</td>
      <td>${esc(reportValue(entry))}</td>
      <td>${esc(entry.hint || "—")}</td>
    </tr>`).join("")}</tbody></table>`;
}

export function auditReportHtml(data) {
  const audit = data?.audit || {};
  const report = Array.isArray(data?.report) ? data.report : [];
  const missing = report.filter((entry) => entry.kind === "missing");
  const unexpected = report.filter((entry) => entry.kind !== "missing");
  const notes = String(audit.notes || "").trim();
  return `<div class="head">
      <div><h1>Inventurbericht</h1><div class="school">${esc(currentSchoolName())}</div></div>
      <div class="school" style="text-align:right"><b>${esc(auditStatusText(audit.status))}</b><br>${esc(fmtDateTime(audit.started_at))}</div>
    </div>
    <div class="meta">
      <div><b>Gestartet von</b><span>${esc(audit.started_by_name || "Personal")}</span></div>
      <div><b>Abgeschlossen</b><span>${audit.finished_at ? esc(fmtDateTime(audit.finished_at)) : "—"}</span></div>
      <div><b>Bereich</b><span>${esc(audit.storage_filter_label || "Alle Lagerorte")}</span></div>
      <div><b>Risiko</b><span>${esc(riskText(data?.risk))}</span></div>
      <div><b>Erwartet / gescannt</b><span>${Number(audit.expected_count) || 0} / ${Number(audit.found_count) || 0}</span></div>
      <div><b>Fehlend / unerwartet</b><span>${missing.length} / ${unexpected.length}</span></div>
      <div><b>Risikowert</b><span>${esc(money(Number(data?.missing_value_cents) || 0))}</span></div>
    </div>
    <h2>Fehlende Geräte (${missing.length})</h2>
    ${missingReportRowsHtml(missing)}
    <h2>Unerwartete Geräte (${unexpected.length})</h2>
    ${unexpectedReportRowsHtml(unexpected)}
    ${notes ? `<h2>Notizen</h2><p>${esc(notes).replace(/\n/g, "<br>")}</p>` : ""}
    <div class="sig-row"><div class="sig">Inventur durchgeführt von</div><div class="sig">Geprüft / Datum</div></div>`;
}

export async function printAuditReport(auditId) {
  try {
    const data = await api.get(`/api/inventory/audits/${encodeURIComponent(auditId)}`);
    printDocument("Inventurbericht", auditReportHtml(data));
  } catch (err) {
    toast(err.message || "Inventurbericht konnte nicht geladen werden.", "error");
  }
}

export function auditFooterHtml(audit, ctx, running, canEdit) {
  const exportHref = `/api/inventory/audits/${encodeURIComponent(String(audit?.id || ""))}/export.csv`;
  const printButton = `<button class="btn btn--soft" id="print-audit" type="button">${icon("printer", 15)} Bericht drucken</button>`;
  const exportButton = ctx?.has?.("export.data")
    ? `<a class="btn" id="export-audit" href="${esc(exportHref)}" download>${icon("download", 15)} CSV</a>`
    : "";
  if (running && canEdit) {
    return `<button class="btn" data-close>Schließen</button>${printButton}${exportButton}<button class="btn btn--primary" id="finish-audit">${icon("check", 16)} Inventur abschließen</button>`;
  }
  return `<button class="btn" data-close>Schließen</button>${printButton}${exportButton}`;
}

export function auditScannerHtml() {
  return `<div class="scanner mb-2"><input class="input scan-input" id="audit-scan" placeholder="Inventarnummer, Barcode oder NFC scannen…" autocomplete="off" />
      <div class="row mt-2" style="gap:8px">${cameraButtonHtml({ id: "audit-camera-btn", className: "btn btn--sm" })}</div>
      <div id="audit-camera-status" class="mt-2" role="status" aria-live="polite"></div>
      ${cameraPanelHtml({ wrapId: "audit-camera-wrap", videoId: "audit-camera", stopId: "audit-camera-stop", maxHeight: "34vh" })}
      <div class="scanner-hint"><span>Nach jedem Scan Enter drücken</span><span id="audit-feedback" class="ok-text"></span></div></div>`;
}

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
  <div class="note">${icon("info", 15)}<div>Inventuren vergleichen den erwarteten Bestand mit den tatsächlich gescannten Geräten. Fehlende Geräte werden mit ihrem Wert aufgeführt, damit Sie das Risiko einschätzen können; das Team wird beim Abschluss benachrichtigt. Den Bericht können Sie drucken und die Abweichungen als CSV herunterladen.</div></div>`;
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
      <div class="faint small">${data.entries.length} geprüft · Risiko <b class="${data.risk === "high" ? "danger-text" : data.risk === "medium" ? "warn-text" : "ok-text"}">${esc(riskText(data.risk))}</b></div></div>
      ${running ? badge("Läuft", "info") : badge("Abgeschlossen", "ok")}
    </div>
    <div class="metric-strip mb-2">
      <div><b>${audit.expected_count}</b><span>erwartet</span></div>
      <div><b class="ok-text">${data.entries.filter((e) => e.found).length}</b><span>gescannt</span></div>
      <div><b class="danger-text">${data.missing.length}</b><span>fehlen</span></div>
      <div><b>${money(data.missing_value_cents)}</b><span>Risikowert</span></div>
    </div>
    ${running && canEdit ? auditScannerHtml() : ""}
    ${data.missing.length ? `<div class="section-title">Fehlende Geräte</div><div class="list" style="border:1px solid var(--border);border-radius:10px">${data.missing.map((entry) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(entry.item_name || "Unbekannt")}</div>
          <div class="list-sub mono">${esc(entry.inv_no || "")} · ${esc(entry.category || "")}</div></div>
          <span class="badge badge--crit">fehlt</span></div>`).join("")}</div>` : `<div class="note note--ok">${icon("check", 15)}<div>Alle erwarteten Geräte wurden gescannt.</div></div>`}
    ${data.unexpected.length ? `<div class="section-title mt-2">Unerwartete Scans</div>${data.unexpected.map((e) => `<span class="chip">${esc(e.code || e.inv_no || "")}</span>`).join(" ")}` : ""}
    ${data.entries.filter((e) => e.found && e.item_id).length ? `<div class="section-title mt-2">Gescannt</div><div class="tags">${data.entries.filter((e) => e.found && e.item_id).slice(0, 80).map((e) => `<span class="chip chip--accent">${esc(e.inv_no || e.item_name)}</span>`).join("")}</div>` : ""}`;
  let auditCamera = null;
  let auditClosed = false;
  const setAuditCameraStatus = (modal, html) => {
    const box = modal.querySelector("#audit-camera-status");
    if (box) box.innerHTML = html;
  };
  const stopAuditCamera = () => {
    auditCamera?.destroy();
    auditCamera = null;
  };
  openModal({
    title: "Inventur",
    size: "wide",
    body: renderBody(),
    footer: auditFooterHtml(audit, ctx, running, canEdit),
    onClose: () => {
      auditClosed = true;
      stopAuditCamera();
    },
    onMount: (modal, close) => {
      const attachScan = (input) => {
        stopAuditCamera();
        input.focus();
        const submit = async (rawCode) => {
          const code = String(rawCode || "").trim();
          if (!code)
            return;
          try {
            const result = await api.post(`/api/inventory/audits/${auditId}/scan`, { code });
            if (auditClosed)
              return;
            if (result.unexpected)
              toast(`Unbekannter Code: ${result.code}`, "warn");
            else
              toast(`${result.item.name} · ${result.found}/${result.expected} gescannt`);
            stopAuditCamera();
            data = await api.get(`/api/inventory/audits/${auditId}`);
            if (auditClosed)
              return;
            modal.querySelector(".modal-body").innerHTML = renderBody();
            const next = modal.querySelector("#audit-scan");
            if (next)
              attachScan(next);
          } catch (err) {
            if (auditClosed)
              return;
            toast(err.message, "error");
            input.select();
          }
        };
        input.addEventListener("keydown", async (event) => {
          if (event.key !== "Enter")
            return;
          event.preventDefault();
          await submit(input.value);
        });
        auditCamera = createCameraScanner({
          video: modal.querySelector("#audit-camera"),
          wrap: modal.querySelector("#audit-camera-wrap"),
          button: modal.querySelector("#audit-camera-btn"),
          stopButton: modal.querySelector("#audit-camera-stop"),
          stopAfterScan: true,
          onCode: async (code) => {
            setAuditCameraStatus(modal, "");
            await submit(code);
          },
          onStart: () => setAuditCameraStatus(modal, cameraActiveHtml()),
          onStop: () => {
            setAuditCameraStatus(modal, "");
            modal.querySelector("#audit-scan")?.focus();
          },
          onError: (message, { unsupported }) => {
            setAuditCameraStatus(modal, cameraErrorHtml(message, { unsupported }));
            toast(message, unsupported ? "warn" : "error");
          }
        });
      };
      const first = modal.querySelector("#audit-scan");
      if (first)
        attachScan(first);
      const printButton = modal.querySelector("#print-audit");
      printButton?.addEventListener("click", async () => {
        if (printButton.disabled)
          return;
        printButton.disabled = true;
        try {
          await printAuditReport(auditId);
        } finally {
          printButton.disabled = false;
        }
      });
      modal.querySelector("#finish-audit")?.addEventListener("click", async () => {
        const ok = await confirmDialog({ title: "Inventur abschließen?", text: "Fehlende Geräte werden gemeldet und das Team benachrichtigt.", confirmLabel: "Inventur abschließen" });
        if (!ok)
          return;
        try {
          const result = await api.post(`/api/inventory/audits/${auditId}/finish`, {});
          toast(`Inventur abgeschlossen · ${result.missing} fehlen · Risiko ${riskText(result.risk)}`);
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
