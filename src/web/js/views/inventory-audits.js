import { api } from "../api.js";
import { refresh } from "../router.js";
import { badge, emptyState, esc, fmtDateTime, icon, initSignaturePad, openModal, printDocument, toast } from "../ui.js";
import { openFormModal } from "../form-modal.js";
import { currentSchoolName } from "../../../shared/branding.js";
import { cameraActiveHtml, cameraButtonHtml, cameraErrorHtml, cameraPanelHtml, createCameraScanner } from "../camera-scan.js";

function auditStatusText(status) {
  return status === "finished" ? "Abgeschlossen" : "Läuft";
}

function storedSignature(audit) {
  const value = audit?.signature_png;
  return typeof value === "string" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value) ? value : "";
}

function missingReportRowsHtml(entries) {
  if (!entries.length) return `<p class="muted">Keine fehlenden Geräte.</p>`;
  return `<table><thead><tr><th>Inventarnr.</th><th>Gerät</th><th>Kategorie</th><th>Erwarteter Lagerort</th><th>Aktueller Lagerort</th><th>Status</th><th>Hinweis</th></tr></thead>
    <tbody>${entries.map((entry) => `<tr>
      <td>${esc(entry.inv_no || "—")}</td>
      <td>${esc(entry.name || "Unbekannt")}</td>
      <td>${esc(entry.category || "—")}</td>
      <td>${esc(entry.expected_storage_label || "—")}</td>
      <td>${esc(entry.current_storage_label || "—")}</td>
      <td>${esc(entry.status || "—")}</td>
      <td>${esc(entry.hint || "—")}</td>
    </tr>`).join("")}</tbody></table>`;
}

function unexpectedReportRowsHtml(entries) {
  if (!entries.length) return `<p class="muted">Keine unerwarteten Geräte oder unbekannten Codes.</p>`;
  return `<table><thead><tr><th>Inventarnr.</th><th>Scan-Code</th><th>Gerät</th><th>Kategorie</th><th>Aktueller Lagerort</th><th>Status</th><th>Hinweis</th></tr></thead>
    <tbody>${entries.map((entry) => `<tr>
      <td>${esc(entry.inv_no || "—")}</td>
      <td>${esc(entry.scan_code || "—")}</td>
      <td>${esc(entry.name || "Unbekannter Code")}</td>
      <td>${esc(entry.category || "—")}</td>
      <td>${esc(entry.current_storage_label || "—")}</td>
      <td>${esc(entry.status || "—")}</td>
      <td>${esc(entry.hint || "—")}</td>
    </tr>`).join("")}</tbody></table>`;
}

export function auditReportHtml(data) {
  const audit = data?.audit || {};
  const report = Array.isArray(data?.report) ? data.report : [];
  const missing = report.filter((entry) => entry.kind === "missing");
  const unexpected = report.filter((entry) => entry.kind !== "missing");
  const notes = String(audit.notes || "").trim();
  const signature = storedSignature(audit);
  const signedName = audit.signed_by_name || audit.started_by_name || "—";
  return `<div class="head">
      <div><h1>Inventurbericht</h1><div class="school">${esc(currentSchoolName())}</div></div>
      <div class="school" style="text-align:right"><b>${esc(auditStatusText(audit.status))}</b><br>${esc(fmtDateTime(audit.started_at))}</div>
    </div>
    <div class="meta">
      <div><b>Gestartet von</b><span>${esc(audit.started_by_name || "Personal")}</span></div>
      <div><b>Abgeschlossen</b><span>${audit.finished_at ? esc(fmtDateTime(audit.finished_at)) : "—"}</span></div>
      <div><b>Bereich</b><span>${esc(audit.storage_filter_label || "Alle Lagerorte")}</span></div>
      <div><b>Abgeschlossen von</b><span>${esc(audit.signed_by_name || "—")}</span></div>
      <div><b>Erwartet / gescannt</b><span>${Number(audit.expected_count) || 0} / ${Number(audit.found_count) || 0}</span></div>
      <div><b>Fehlend / unerwartet</b><span>${missing.length} / ${unexpected.length}</span></div>
    </div>
    <h2>Fehlende Geräte (${missing.length})</h2>
    ${missingReportRowsHtml(missing)}
    <h2>Unerwartete Geräte (${unexpected.length})</h2>
    ${unexpectedReportRowsHtml(unexpected)}
    ${notes ? `<h2>Notizen</h2><p>${esc(notes).replace(/\n/g, "<br>")}</p>` : ""}
    <div class="sig-row">
      <div class="sig">
        <div><b>Unterschrift der durchführenden Person</b></div>
        ${signature ? `<img src="${esc(signature)}" alt="Unterschrift ${esc(signedName)}" style="display:block;max-height:80px;max-width:260px;margin:6px 0" />` : `<div style="min-height:54px;padding-top:16px">Keine Unterschrift gespeichert</div>`}
        <div>${esc(signedName)}${audit.signed_at ? ` · ${esc(fmtDateTime(audit.signed_at))}` : ""}</div>
      </div>
    </div>`;
}

export async function printAuditReport(auditId) {
  try {
    const data = await api.get(`/api/inventory/audits/${encodeURIComponent(auditId)}`);
    if (data?.audit?.status !== "finished") {
      toast("Der Inventurbericht ist erst nach Abschluss der Inventur verfügbar.", "warn");
      return;
    }
    printDocument("Inventurbericht", auditReportHtml(data));
  } catch (err) {
    toast(err.message || "Inventurbericht konnte nicht geladen werden.", "error");
  }
}

export function auditFooterHtml(audit, ctx, running, canEdit) {
  if (running) {
    return `<button class="btn" data-close>Schließen</button>${canEdit ? `<button class="btn btn--primary" id="finish-audit">${icon("check", 16)} Inventur abschließen</button>` : ""}`;
  }
  const exportHref = `/api/inventory/audits/${encodeURIComponent(String(audit?.id || ""))}/export.csv`;
  const printButton = `<button class="btn btn--soft" id="print-audit" type="button">${icon("printer", 15)} Bericht drucken</button>`;
  const exportButton = ctx?.has?.("export.data")
    ? `<a class="btn" id="export-audit" href="${esc(exportHref)}" download>${icon("download", 15)} CSV</a>`
    : "";
  const resignButton = canEdit
    ? `<button class="btn btn--soft" id="resign-audit" type="button">${icon("edit", 15)} Unterschrift ändern</button>`
    : "";
  return `<button class="btn" data-close>Schließen</button>${resignButton}${printButton}${exportButton}`;
}

export function auditScannerHtml() {
  return `<div class="scanner mb-2"><input class="input scan-input" id="audit-scan" placeholder="Inventarnummer, Name, Barcode oder NFC scannen…" autocomplete="off" />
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
                <td class="right"><button class="btn btn--sm btn--soft" data-open-audit="${esc(audit.id)}">${audit.status === "running" ? "Fortsetzen" : "Bericht"}</button></td></tr>`).join("")}</tbody></table></div>` : emptyState({ iconName: "scan", title: "Noch keine Inventuren", text: "Scannen Sie alle Geräte gegen den erwarteten Bestand, um fehlende Ausstattung und Abweichungen zu finden.", action: ctx.has("inventory.audit") ? `<button class="btn btn--soft btn--sm" id="start-audit-empty">Inventur starten</button>` : "" })}
    </div>
  </div>
  <div class="note">${icon("info", 15)}<div>Inventuren vergleichen den erwarteten Bestand mit den tatsächlich gescannten Geräten. Bericht und CSV stehen erst nach Abschluss und digitaler Unterschrift bereit. Das Team wird beim Abschluss über fehlende Geräte benachrichtigt.</div></div>`;
}

function signatureDialogHtml({ title: heading, hint }) {
  return `<p class="muted small">${esc(hint)}</p>
    <div class="field mt-2"><label>${esc(heading)} <span class="faint tiny">(mit Maus, Finger oder Stift unterschreiben)</span></label>
      <canvas class="signature-pad" id="audit-signature"></canvas>
      <div class="signature-actions"><span class="hint">Die Unterschrift wird für das Inventurprotokoll gespeichert.</span>
        <button type="button" class="btn btn--sm btn--ghost" id="audit-signature-clear">${icon("refresh", 14)} Löschen</button></div>
    </div>`;
}

function mountSignaturePad(modal) {
  const canvas = modal.querySelector("#audit-signature");
  if (!canvas) return null;
  const pad = initSignaturePad(canvas);
  modal.querySelector("#audit-signature-clear")?.addEventListener("click", () => pad.clear());
  return pad;
}

export async function openAudit(auditId, ctx, canEdit) {
  let data;
  try {
    data = await api.get(`/api/inventory/audits/${encodeURIComponent(auditId)}`);
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const load = async () => {
    data = await api.get(`/api/inventory/audits/${encodeURIComponent(auditId)}`);
    return data;
  };
  const renderBody = () => {
    const audit = data.audit;
    const running = audit.status === "running";
    const signature = storedSignature(audit);
    return `<div class="row between mb-2">
      <div><div style="font-weight:650">${esc(fmtDateTime(audit.started_at))} · ${esc(audit.started_by_name || "Personal")}</div>
      <div class="faint small">${esc(audit.storage_filter_label || "Alle Lagerorte")} · ${data.entries.length} geprüft</div></div>
      ${running ? badge("Läuft", "info") : badge("Abgeschlossen", "ok")}
    </div>
    <div class="metric-strip mb-2">
      <div><b>${audit.expected_count}</b><span>erwartet</span></div>
      <div><b class="ok-text">${data.entries.filter((e) => e.found).length}</b><span>gescannt</span></div>
      <div><b class="danger-text">${data.missing.length}</b><span>fehlen</span></div>
    </div>
    ${!running && signature ? `<div class="field mb-2"><div class="faint tiny">Gespeicherte Unterschrift · ${esc(audit.signed_by_name || "")}${audit.signed_at ? ` · ${esc(fmtDateTime(audit.signed_at))}` : ""}</div><img src="${esc(signature)}" alt="Gespeicherte Unterschrift" style="display:block;max-height:80px;max-width:260px;margin-top:4px" /></div>` : ""}
    ${running && canEdit ? auditScannerHtml() : ""}
    ${data.missing.length ? `<div class="section-title">Fehlende Geräte</div><div class="list" style="border:1px solid var(--border);border-radius:10px">${data.missing.map((entry) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(entry.item_name || "Unbekannt")}</div>
          <div class="list-sub mono">${esc(entry.inv_no || "")} · ${esc(entry.category || "")}</div></div>
          <span class="badge badge--crit">${running ? "offen" : "fehlt"}</span></div>`).join("")}</div>` : `<div class="note note--ok">${icon("check", 15)}<div>Alle erwarteten Geräte wurden gescannt.</div></div>`}
    ${data.unexpected.length ? `<div class="section-title mt-2">Unerwartete Scans</div>${data.unexpected.map((e) => `<span class="chip">${esc(e.code || e.inv_no || "")}</span>`).join(" ")}` : ""}
    ${data.entries.filter((e) => e.found && e.item_id).length ? `<div class="section-title mt-2">Gescannt</div><div class="tags">${data.entries.filter((e) => e.found && e.item_id).slice(0, 80).map((e) => `<span class="chip chip--accent">${esc(e.inv_no || e.item_name)}</span>`).join("")}</div>` : ""}
    ${!running ? `<div class="section-title mt-2">Bericht</div><div class="audit-report-preview" style="border:1px solid var(--border);border-radius:10px;padding:14px">${auditReportHtml(data)}</div>` : ""}`;
  };
  let auditCamera = null;
  let auditClosed = false;
  let mainModal = null;
  let refreshMain = () => {};
  const setAuditCameraStatus = (modal, html) => {
    const box = modal.querySelector("#audit-camera-status");
    if (box) box.innerHTML = html;
  };
  const stopAuditCamera = () => {
    auditCamera?.destroy();
    auditCamera = null;
  };
  const openFinishDialog = () => {
    const missing = data.missing.length;
    const unexpected = data.unexpected.length;
    openModal({
      title: "Inventur abschließen & unterschreiben",
      size: "narrow",
      body: `<p class="muted small">${esc(data.audit.storage_filter_label || "Alle Lagerorte")} · ${missing} fehlend · ${unexpected} unerwartet. Mit der Unterschrift wird das Inventurprotokoll abgeschlossen.</p>
        <div class="field mt-2"><label for="audit-finish-notes">Notiz (optional)</label><textarea class="textarea" id="audit-finish-notes" maxlength="1000">${esc(data.audit.notes || "")}</textarea></div>
        ${signatureDialogHtml({ title: "Unterschrift für das Protokoll", hint: "Bitte am Ende der Inventur digital unterschreiben." })}`,
      footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="audit-signature-save">${icon("check", 16)} Inventur abschließen</button>`,
      onMount: (modal, close) => {
        const pad = mountSignaturePad(modal);
        const save = modal.querySelector("#audit-signature-save");
        save?.addEventListener("click", async () => {
          if (!pad || pad.isEmpty()) {
            toast("Bitte die Unterschrift für das Inventurprotokoll erfassen.", "warn");
            return;
          }
          if (save.disabled) return;
          save.disabled = true;
          try {
            const result = await api.post(`/api/inventory/audits/${encodeURIComponent(auditId)}/finish`, {
              notes: modal.querySelector("#audit-finish-notes")?.value || "",
              signature: pad.toDataURL()
            });
            toast(`Inventur abgeschlossen · ${Number(result?.missing) || 0} fehlen`);
            close();
            await load();
            await refreshMain();
            refresh();
          } catch (err) {
            toast(err.message, "error");
          } finally {
            save.disabled = false;
          }
        });
      }
    });
  };
  const openResignDialog = () => {
    const signature = storedSignature(data.audit);
    openModal({
      title: "Unterschrift ändern",
      size: "narrow",
      body: `${signature ? `<div class="field"><div class="faint tiny">Bisherige Unterschrift · ${esc(data.audit.signed_by_name || "")}</div><img src="${esc(signature)}" alt="Bisherige Unterschrift" style="display:block;max-height:70px;max-width:240px;margin-top:4px" /></div>` : ""}
        ${signatureDialogHtml({ title: "Neue Unterschrift", hint: "Die bisherige Unterschrift im Protokoll wird ersetzt." })}`,
      footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="audit-signature-save">${icon("check", 16)} Unterschrift speichern</button>`,
      onMount: (modal, close) => {
        const pad = mountSignaturePad(modal);
        const save = modal.querySelector("#audit-signature-save");
        save?.addEventListener("click", async () => {
          if (!pad || pad.isEmpty()) {
            toast("Bitte zuerst die neue Unterschrift erfassen.", "warn");
            return;
          }
          if (save.disabled) return;
          save.disabled = true;
          try {
            await api.patch(`/api/inventory/audits/${encodeURIComponent(auditId)}/signature`, {
              signature: pad.toDataURL()
            });
            toast("Unterschrift gespeichert");
            close();
            await load();
            await refreshMain();
            refresh();
          } catch (err) {
            toast(err.message, "error");
          } finally {
            save.disabled = false;
          }
        });
      }
    });
  };
  const renderFooter = () => auditFooterHtml(data.audit, ctx, data.audit.status === "running", canEdit);
  openModal({
    title: "Inventur",
    size: "wide",
    body: renderBody(),
    footer: renderFooter(),
    onClose: () => {
      auditClosed = true;
      stopAuditCamera();
    },
    onMount: (modal, close) => {
      mainModal = modal;
      const bindMain = (root) => {
        const attachScan = (input) => {
          stopAuditCamera();
          input.focus();
          const submit = async (rawCode) => {
            const code = String(rawCode || "").trim();
            if (!code) return;
            try {
              const result = await api.post(`/api/inventory/audits/${encodeURIComponent(auditId)}/scan`, { code });
              if (auditClosed) return;
              if (result.unexpected) toast(`Unbekannter Code: ${result.code}`, "warn");
              else toast(`${result.item.name} · ${result.found}/${result.expected} gescannt`);
              await load();
              if (auditClosed) return;
              await refreshMain();
            } catch (err) {
              if (auditClosed) return;
              toast(err.message, "error");
              input.select();
            }
          };
          input.addEventListener("keydown", async (event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            await submit(input.value);
          });
          auditCamera = createCameraScanner({
            video: root.querySelector("#audit-camera"),
            wrap: root.querySelector("#audit-camera-wrap"),
            button: root.querySelector("#audit-camera-btn"),
            stopButton: root.querySelector("#audit-camera-stop"),
            stopAfterScan: true,
            onCode: async (code) => {
              setAuditCameraStatus(root, "");
              await submit(code);
            },
            onStart: () => setAuditCameraStatus(root, cameraActiveHtml()),
            onStop: () => {
              setAuditCameraStatus(root, "");
              root.querySelector("#audit-scan")?.focus();
            },
            onError: (message, { unsupported }) => {
              setAuditCameraStatus(root, cameraErrorHtml(message, { unsupported }));
              toast(message, unsupported ? "warn" : "error");
            }
          });
        };
        const first = root.querySelector("#audit-scan");
        if (first) attachScan(first);
        const printButton = root.querySelector("#print-audit");
        printButton?.addEventListener("click", async () => {
          if (printButton.disabled) return;
          printButton.disabled = true;
          try {
            await printAuditReport(auditId);
          } finally {
            printButton.disabled = false;
          }
        });
        root.querySelector("#finish-audit")?.addEventListener("click", () => openFinishDialog());
        root.querySelector("#resign-audit")?.addEventListener("click", () => openResignDialog());
      };
      refreshMain = async () => {
        if (!mainModal || auditClosed) return;
        stopAuditCamera();
        mainModal.querySelector(".modal-body").innerHTML = renderBody();
        const foot = mainModal.querySelector(".modal-foot");
        if (foot) foot.innerHTML = renderFooter();
        bindMain(mainModal);
      };
      bindMain(modal);
    }
  });
}

function openStartAudit(storages, ctx) {
  openFormModal({
    title: "Inventur starten",
    size: "narrow",
    body: `<p class="muted small">Jedes aktive Gerät im gewählten Bereich wird der Inventur hinzugefügt. Wählen Sie einen Lagerort oder geben Sie einen Raum, eine Raumnummer (z. B. R103) bzw. einen Bereich als Text ein.</p>
      <form class="mt-2">
        <div class="field"><label for="audit-storage">Lagerort (optional)</label>
          <select class="select" id="audit-storage"><option value="">Alle Lagerorte</option>${storages.map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join("")}</select></div>
        <div class="field mt-2"><label for="audit-start-note">Raum, Raumnummer oder Bereich (optional)</label>
          <input class="input" id="audit-start-note" maxlength="200" autocomplete="off" placeholder="z. B. R103, Medienlabor oder Schrank A" /></div>
      </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="audit-start">${icon("play", 15)} Start</button>`,
    submitId: "audit-start",
    onSubmit: ({ root }) =>
      api.post("/api/inventory/audits", {
        storage_id: root.querySelector("#audit-storage").value || null,
        start_note: root.querySelector("#audit-start-note").value.trim() || null
      }),
    onSuccess: (result) => {
      refresh();
      openAudit(result.audit.id, ctx, true);
    }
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
