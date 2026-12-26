import { api } from "../api.js";
import { page } from "../router.js";
import { badge, emptyState, esc, fmtTime, icon, itemStatusBadge, ITEM_STATUS, scanFeedback, toast } from "../ui.js";
import { bindScanNameSearch, pageHeader } from "./shared.js";
import { cameraActiveHtml, cameraButtonHtml, cameraErrorHtml, cameraPanelHtml, createCameraScanner } from "../camera-scan.js";

let activeScanner = null;

function modeLabel(mode) {
  return mode === "audit" ? "Inventur" : mode === "lending" ? "Ausleihe" : mode === "relocate" ? "Standortwechsel" : "Gerät suchen";
}

function resultRow(entry) {
  return `<div class="list-item mobile-scan-row" style="border-left:3px solid ${entry.ok ? "var(--accent)" : "var(--danger)"};padding-left:10px">
    <div class="list-dot" style="color:${entry.ok ? "var(--accent)" : "var(--danger)"}">${icon(entry.ok ? "check" : "alert", 17)}</div>
    <div class="list-main">
      <div class="list-title">${esc(entry.title)}</div>
      <div class="list-sub">${esc(entry.sub || "")}</div>
      ${entry.meta ? `<div class="faint tiny mt-1">${esc(entry.meta)}</div>` : ""}
    </div>
    <div class="list-side" style="text-align:right">
      <span class="faint tiny">${esc(entry.time)}</span>
      ${entry.href ? `<div class="mt-1"><a class="btn btn--sm btn--ghost" href="${esc(entry.href)}">Öffnen</a></div>` : ""}
    </div>
  </div>`;
}

page("/scan", {
  permissionAny: ["inventory.audit", "lending.process", "inventory.view"],
  hideRoles: ["teacher"],
  title: "Mobiler Scan",
  refreshOn: ["inventory", "loans"],
  shouldSkipAutoRefresh: () => Boolean(activeScanner?.isActive()),
  async load(ctx) {
    let audits = [];
    if (ctx.has("inventory.audit")) {
      try {
        const data = await api.get("/api/inventory/audits");
        audits = (data.audits || []).filter((audit) => audit.status === "running");
      } catch {
        audits = [];
      }
    }
    return { audits };
  },
  render(data, ctx) {
    const auditMode = ctx.has("inventory.audit");
    const lendingMode = ctx.has("lending.process");
    const manageMode = ctx.has("inventory.manage");
    const modes = [];
    if (auditMode) modes.push(["audit", "Inventur", "scan"]);
    if (lendingMode) modes.push(["lending", "Ausleihe", "refresh"]);
    if (manageMode) modes.push(["relocate", "Standortwechsel", "map"]);
    if (!auditMode && !lendingMode) modes.push(["lookup", "Gerät suchen", "search"]);
    const preferred = ctx.query.get("mode");
    const activeMode = modes.some(([key]) => key === preferred) ? preferred : modes[0][0];
    const running = data.audits || [];
    return `<div class="page scan-mobile">
      ${pageHeader({
        title: "Mobiler Scan",
        sub: "Scannen mit Handscanner, Tastatur oder Kamera – optimiert für Tablet und Handy.",
        actions: `<a class="btn" href="#/inventory">${icon("box", 15)} Inventar</a>${ctx.has("lending.process") ? `<a class="btn" href="#/lending">${icon("scan", 15)} Ausleihtheke</a>` : ""}`
      })}

      <div class="card">
        <div class="card-body">
          <div class="segmented mb-2" role="tablist" aria-label="Scan-Modus">
            ${modes.map(([key, label, iconName]) => `<button type="button" role="tab" class="${key === activeMode ? "active" : ""}" aria-selected="${key === activeMode}" data-scan-mode="${key}">${icon(iconName, 14)} ${esc(label)}</button>`).join("")}
          </div>

          <div data-mode-panel="audit" ${activeMode === "audit" ? "" : "hidden"}>
            ${running.length
              ? `<div class="field"><label for="scan-audit-select">Laufende Inventur</label><select class="select select--lg" id="scan-audit-select">${running.map((audit) => `<option value="${esc(audit.id)}">${esc(new Date(audit.started_at).toLocaleString("de-DE"))} · ${audit.found_count || 0}/${audit.expected_count} gefunden</option>`).join("")}</select></div>`
              : `<div class="note note--warn">${icon("info", 15)}<div><b>Keine laufende Inventur.</b> Starten Sie zuerst eine Inventur im Inventar, um Geräte mobil zu erfassen.<div class="mt-1"><a class="btn btn--sm btn--soft" href="#/inventory?tab=audits">Zu den Inventuren</a></div></div></div>`}
          </div>
          <div data-mode-panel="lending" ${activeMode === "lending" ? "" : "hidden"}>
            <div class="hint mb-2">Gerät scannen: Der Status zeigt sofort, ob ein Gerät verfügbar, ausgeliehen oder reserviert ist. Rückgaben und Ausgaben werden an der Ausleihtheke abgeschlossen.</div>
          </div>
          <div data-mode-panel="relocate" ${activeMode === "relocate" ? "" : "hidden"}>
            <div class="hint mb-2">Gerät scannen, danach das Etikett des neuen Regals oder Schranks scannen. Der Standort wird sofort aktualisiert. Etiketten drucken Sie in der <a href="#/inventory?tab=map">Lagerortkarte</a>.</div>
            <div id="relocate-guide"></div>
          </div>
          <div data-mode-panel="lookup" ${activeMode === "lookup" ? "" : "hidden"}>
            <div class="hint mb-2">Inventarnummer, Barcode oder NFC-Tag scannen, um das Gerät zu finden.</div>
          </div>

          <div class="scanner scan-mobile-scanner">
            <input class="input scan-input scan-mobile-input" id="mobile-scan-input" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done" placeholder="Code scannen oder Gerätenamen eingeben…" aria-label="Scan-Code" />
            <div id="mobile-scan-suggestions" class="mt-1"></div>
            <div class="row row--wrap mt-2" style="gap:8px">
              <button class="btn btn--primary btn--lg grow" type="button" id="mobile-scan-submit">${icon("scan", 18)} Prüfen</button>
              ${cameraButtonHtml({ id: "mobile-camera-btn" })}
              <button class="btn btn--lg btn--ghost" type="button" id="mobile-clear">${icon("refresh", 16)} Leeren</button>
            </div>
            ${cameraPanelHtml({ wrapId: "mobile-camera-wrap", videoId: "mobile-camera", stopId: "mobile-camera-stop" })}
            <div class="scanner-hint"><span>Enter drücken nach dem Scannen</span><span>Name eintippen zeigt passende Geräte</span></div>
          </div>

          <div id="mobile-scan-status" class="mt-2" role="status" aria-live="polite"></div>
          <div id="mobile-scan-stats" class="metric-strip mt-2"></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">${icon("list", 17)}<h3>Letzte Scans</h3><span class="grow"></span><span class="faint tiny" id="mobile-scan-count">0 Scans</span></div>
        <div class="card-body card-body--flush" id="mobile-scan-list">
          ${emptyState({ iconName: "scan", title: "Noch keine Scans", text: "Scannen Sie ein Gerät oder eine Inventurmarke. Die letzten Ergebnisse bleiben hier sichtbar." })}
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    const input = root.querySelector("#mobile-scan-input");
    const statusBox = root.querySelector("#mobile-scan-status");
    const statsBox = root.querySelector("#mobile-scan-stats");
    const listBox = root.querySelector("#mobile-scan-list");
    const countBox = root.querySelector("#mobile-scan-count");
    const cameraWrap = root.querySelector("#mobile-camera-wrap");
    const cameraVideo = root.querySelector("#mobile-camera");
    const cameraButton = root.querySelector("#mobile-camera-btn");
    const auditSelect = root.querySelector("#scan-audit-select");
    const relocateGuide = root.querySelector("#relocate-guide");
    const hasAudit = ctx.has("inventory.audit");
    const hasLending = ctx.has("lending.process");
    const canRelocate = ctx.has("inventory.manage");
    const modes = root.querySelectorAll("[data-scan-mode]");
    let mode = root.querySelector("[data-scan-mode].active")?.getAttribute("data-scan-mode") || (hasAudit ? "audit" : hasLending ? "lending" : canRelocate ? "relocate" : "lookup");
    let auditId = auditSelect?.value || "";
    let auditState = null;
    let pendingRelocateItem = null;
    let results = [];
    let codes = [];

    const setStatus = (html) => {
      if (statusBox) statusBox.innerHTML = html;
    };
    const renderStats = () => {
      if (!statsBox) return;
      if (mode === "audit") {
        statsBox.innerHTML = auditState
          ? `<div><b>${auditState.found}</b><span>gefunden</span></div><div><b>${Math.max(0, auditState.expected - auditState.found)}</b><span>offen</span></div><div><b>${codes.length}</b><span>Scans</span></div>`
          : `<div><b>${codes.length}</b><span>Scans</span></div><div><b>—</b><span>Inventur wählen</span></div>`;
      } else {
        const okCount = results.filter((entry) => entry.ok).length;
        statsBox.innerHTML = `<div><b>${results.length}</b><span>Scans</span></div><div><b class="ok-text">${okCount}</b><span>erkannt</span></div><div><b class="${results.length - okCount ? "danger-text" : ""}">${results.length - okCount}</b><span>Fehler</span></div>`;
      }
    };
    const renderList = () => {
      if (countBox) countBox.textContent = `${results.length} Scan${results.length === 1 ? "" : "s"}`;
      if (!listBox) return;
      listBox.innerHTML = results.length
        ? `<div class="list">${results.map(resultRow).join("")}</div>`
        : emptyState({ iconName: "scan", title: "Noch keine Scans", text: "Scannen Sie ein Gerät oder eine Inventurmarke. Die letzten Ergebnisse bleiben hier sichtbar." });
    };
    const focusInput = () => {
      setTimeout(() => {
        input?.focus();
        input?.select?.();
      }, 60);
    };
    const syncPlaceholder = () => {
      if (!input) return;
      input.placeholder = mode === "audit"
        ? "Inventarnummer, Barcode oder NFC scannen…"
        : mode === "lending"
          ? "Gerät scannen oder Namen eingeben (Ausleihe)…"
          : mode === "relocate"
            ? pendingRelocateItem ? "Regal- oder Schrank-Etikett scannen…" : "Gerät scannen oder Namen eingeben…"
            : "Name, Inventarnummer, Barcode oder NFC eingeben…";
      input.setAttribute("aria-label", mode === "relocate" ? (pendingRelocateItem ? "Etikett des neuen Lagerorts scannen" : "Gerät scannen") : input.placeholder);
    };
    const updateRelocateUi = () => {
      if (relocateGuide && mode === "relocate") {
        relocateGuide.innerHTML = pendingRelocateItem
          ? `<div class="note note--info">${icon("box", 15)}<div><b>Schritt 2 von 2:</b> Gerät <b>${esc(pendingRelocateItem.name)}</b> (<span class="mono">${esc(pendingRelocateItem.inv_no)}</span>) erkannt. Jetzt das Regal- oder Schrank-Etikett scannen.</div></div>`
          : `<div class="note note--info">${icon("scan", 15)}<div><b>Schritt 1 von 2:</b> Gerät scannen, danach das Etikett des neuen Regals oder Schranks.</div></div>`;
      }
      syncPlaceholder();
    };
    const syncModeUi = () => {
      modes.forEach((button) => {
        const active = button.getAttribute("data-scan-mode") === mode;
        button.classList.toggle("active", active);
        button.setAttribute("aria-selected", String(active));
      });
      root.querySelectorAll("[data-mode-panel]").forEach((panel) => {
        panel.hidden = panel.getAttribute("data-mode-panel") !== mode;
      });
      updateRelocateUi();
      renderStats();
      focusInput();
    };

    const addResult = (entry) => {
      results.unshift({ ...entry, time: fmtTime(Date.now()) });
      if (results.length > 100) results.length = 100;
      renderList();
      renderStats();
    };

    const processCode = async (rawCode) => {
      const code = String(rawCode || "").trim();
      if (!code) return;
      if (input) input.value = "";
      if (mode === "relocate") {
        if (!canRelocate) {
          toast("Für den Standortwechsel fehlt die Berechtigung zum Verwalten des Inventars.", "warn");
          focusInput();
          return;
        }
        try {
          if (!pendingRelocateItem) {
            const result = await api.get("/api/inventory/lookup", { code });
            const item = result.item;
            if (item.archived) {
              addResult({ ok: false, title: "Gerät archiviert", sub: `${item.name} · ${item.inv_no}`, meta: "Archivierte Geräte können nicht umgelagert werden." });
              scanFeedback(false, "Gerät archiviert");
              setStatus(`<div class="note note--warn">${icon("alert", 15)}<div><b>${esc(item.name)}</b> ist archiviert und kann nicht umgelagert werden.</div></div>`);
              focusInput();
              return;
            }
            if (item.status === "borrowed" || item.active_loan) {
              addResult({ ok: false, title: "Gerät ausgeliehen", sub: `${item.name} · ${item.inv_no}`, meta: item.active_loan?.code ? `Ausleihe ${item.active_loan.code}` : "Status: Ausgeliehen" });
              scanFeedback(false, "Gerät ausgeliehen");
              setStatus(`<div class="note note--warn">${icon("alert", 15)}<div><b>${esc(item.name)}</b> ist ausgeliehen oder reserviert und kann nicht umgelagert werden. Bitte zuerst zurückgeben.</div></div>`);
              focusInput();
              return;
            }
            pendingRelocateItem = item;
            addResult({
              ok: true,
              title: item.name,
              sub: `${item.inv_no} · ${item.category || ""}`,
              meta: `Standort: ${item.storage_label || "Nicht zugewiesen"} · Jetzt Lagerort scannen`,
              href: `#/inventory/${item.id}`,
            });
            scanFeedback(true, `${item.name}: Lagerort scannen`);
            setStatus(`<div class="note note--info">${icon("box", 15)}<div><b>${esc(item.name)}</b> <span class="mono">${esc(item.inv_no)}</span> erkannt. Jetzt das Etikett des neuen Regals oder Schranks scannen.</div></div>`);
            updateRelocateUi();
          } else {
            const result = await api.post(`/api/inventory/items/${encodeURIComponent(pendingRelocateItem.id)}/relocate`, { storage_code: code });
            const item = result.item;
            const location = result.storage?.label || item.storage_label || "Lagerort";
            if (result.unchanged) {
              addResult({ ok: true, title: "Standort unverändert", sub: `${item.name} · ${item.inv_no}`, meta: location, href: `#/inventory/${item.id}` });
              scanFeedback(true, `${item.name}: Standort unverändert`);
              setStatus(`<div class="note note--info">${icon("check", 15)}<div><b>${esc(item.name)}</b> liegt bereits im Lagerort <b>${esc(location)}</b>.</div></div>`);
            } else {
              addResult({ ok: true, title: "Standort aktualisiert", sub: `${item.name} · ${item.inv_no}`, meta: `Neu: ${location}`, href: `#/inventory/${item.id}` });
              scanFeedback(true, `${item.name}: ${location}`);
              setStatus(`<div class="note note--ok">${icon("map", 15)}<div><b>${esc(item.name)}</b> wurde umgelagert. Neuer Standort: <b>${esc(location)}</b>.</div></div>`);
            }
            pendingRelocateItem = null;
            updateRelocateUi();
          }
        } catch (err) {
          const storageStep = Boolean(pendingRelocateItem);
          addResult({ ok: false, title: storageStep ? "Lagerort nicht erkannt" : "Gerät nicht erkannt", sub: code, meta: err.message });
          scanFeedback(false, storageStep ? "Lagerort nicht erkannt" : "Gerät nicht erkannt");
          setStatus(`<div class="note note--danger">${icon("alert", 15)}<div>${esc(err.message)}</div></div>`);
          if (storageStep && ["ITEM_ON_LOAN", "ITEM_ARCHIVED"].includes(err?.code)) pendingRelocateItem = null;
          updateRelocateUi();
        }
        focusInput();
        return;
      }
      if (mode === "audit") {
        if (!auditId) {
          toast("Bitte zuerst eine laufende Inventur wählen.", "warn");
          setStatus(`<div class="note note--warn">${icon("alert", 15)}<div>Keine laufende Inventur ausgewählt. Starten Sie eine Inventur im Inventar.</div></div>`);
          focusInput();
          return;
        }
        try {
          const result = await api.post(`/api/inventory/audits/${auditId}/scan`, { code });
          codes.push(code);
          if (result.unexpected) {
            addResult({ ok: false, title: "Unbekannter Code", sub: result.code || code, meta: "Nicht erwartet" });
            scanFeedback(false, "Unbekannter Code");
            setStatus(`<div class="note note--danger">${icon("alert", 15)}<div><b>Unbekannter Code:</b> ${esc(result.code || code)}. Der Scan wurde als unerwartet vermerkt.</div></div>`);
          } else {
            const item = result.item;
            auditState = { found: result.found || 0, expected: result.expected || 0, auditId };
            addResult({
              ok: true,
              title: item.name,
              sub: `${item.inv_no} · ${item.category || ""}`,
              meta: `${result.found}/${result.expected} gescannt`,
              href: `#/inventory/${item.id}`
            });
            scanFeedback(true, `${item.name} · ${result.found}/${result.expected}`);
            const complete = result.expected && result.found >= result.expected;
            setStatus(`<div class="note note--${complete ? "ok" : "info"}">${icon(complete ? "check" : "scan", 15)}<div>${complete ? "<b>Alle erwarteten Geräte wurden gescannt.</b> Die Inventur kann im Inventar abgeschlossen werden." : `<b>${result.found} von ${result.expected}</b> Geräten gescannt.`}</div></div>`);
          }
        } catch (err) {
          addResult({ ok: false, title: "Scan fehlgeschlagen", sub: code, meta: err.message });
          scanFeedback(false, "Scan fehlgeschlagen");
          setStatus(`<div class="note note--danger">${icon("alert", 15)}<div>${esc(err.message)}</div></div>`);
        }
        focusInput();
        return;
      }
      try {
        const result = mode === "lending" ? await api.get("/api/lending/scan", { code }) : await api.get("/api/inventory/lookup", { code });
        if (!result.item) {
          const names = (result.matches || []).map((match) => `${match.name} (${match.inv_no})`);
          throw new Error(`Kein Gerät gefunden für „${code}“.${names.length ? ` Ähnliche Geräte: ${names.join(", ")}` : ""}`);
        }
        const item = result.item;
        const active = result.active_loan;
        const reserved = result.reserved_for;
        const available = item.status === "available" && !active;
        const statusText = active
          ? `Ausgeliehen an ${active.teacher_name || "Lehrkraft"} · fällig ${new Date(active.due_at).toLocaleString("de-DE")}`
          : reserved
            ? `Reserviert für ${reserved.teacher_name || "Lehrkraft"} (${reserved.code})`
            : available
              ? "Verfügbar"
              : `Status: ${ITEM_STATUS[item.status]?.[0] || item.status}`;
        const ok = available || Boolean(active) || Boolean(reserved);
        addResult({
          ok,
          title: item.name,
          sub: `${item.inv_no} · ${item.category || ""}`,
          meta: `${statusText}${item.storage_label ? ` · ${item.storage_label}` : ""}`,
          href: `#/inventory/${item.id}`
        });
        scanFeedback(ok || Boolean(active), available ? `${item.name} verfügbar` : `${item.name}: ${available ? "verfügbar" : active ? "ausgeliehen" : reserved ? "reserviert" : item.status}`);
        setStatus(`<div class="note note--${available ? "ok" : active ? "warn" : "info"}">${icon(available ? "check" : "clock", 15)}<div><b>${esc(item.name)}</b> <span class="mono">${esc(item.inv_no)}</span><br>${esc(statusText)}${result.repairs?.length ? `<br><span class="warn-text">Offene Reparatur: ${esc(result.repairs[0].issue || "")}</span>` : ""}</div></div>`);
      } catch (err) {
        addResult({ ok: false, title: "Nicht gefunden", sub: code, meta: err.message });
        scanFeedback(false, "Nicht gefunden");
        setStatus(`<div class="note note--danger">${icon("alert", 15)}<div>${esc(err.message)}</div></div>`);
      }
      focusInput();
    };

    bindScanNameSearch(input, {
      container: root.querySelector("#mobile-scan-suggestions"),
      fetcher: async (query) => {
        if (mode === "audit") return [];
        if (mode === "lending") {
          const result = await api.get("/api/lending/scan", { code: query });
          return result.matches || [];
        }
        if (mode === "relocate" && pendingRelocateItem) return [];
        const data = await api.get("/api/inventory/items", { q: query, limit: 8, sort: "name" });
        return (data.items || []).map((item) => ({
          id: item.id,
          inv_no: item.inv_no,
          name: item.name,
          category: item.category,
          status: item.status,
          storage_label: item.storage_label
        }));
      },
      onPick: (value) => void processCode(value)
    });

    const scanner = createCameraScanner({
      video: cameraVideo,
      wrap: cameraWrap,
      button: cameraButton,
      stopButton: root.querySelector("#mobile-camera-stop"),
      onCode: processCode,
      onStart: () => setStatus(cameraActiveHtml()),
      onStop: () => {
        setStatus("");
        focusInput();
      },
      onError: (message, { unsupported }) => {
        setStatus(cameraErrorHtml(message, { unsupported }));
        toast(message, unsupported ? "warn" : "error");
      }
    });

    modes.forEach((button) => button.addEventListener("click", () => {
      const next = button.getAttribute("data-scan-mode");
      if (!next || next === mode) return;
      mode = next;
      results = [];
      codes = [];
      auditState = null;
      pendingRelocateItem = null;
      scanner.stop();
      renderList();
      setStatus("");
      syncModeUi();
    }));
    auditSelect?.addEventListener("change", () => {
      auditId = auditSelect.value;
      results = [];
      codes = [];
      auditState = null;
      renderList();
      renderStats();
      setStatus("");
      focusInput();
    });
    input?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void processCode(input.value);
      }
    });
    root.querySelector("#mobile-scan-submit")?.addEventListener("click", () => void processCode(input?.value || ""));
    root.querySelector("#mobile-clear")?.addEventListener("click", () => {
      results = [];
      codes = [];
      auditState = null;
      pendingRelocateItem = null;
      renderList();
      renderStats();
      setStatus(mode === "audit" && !auditId ? `<div class="note note--warn">${icon("alert", 15)}<div>Keine laufende Inventur. Starten Sie zuerst eine Inventur im Inventar.</div></div>` : "");
      updateRelocateUi();
      scanner.stop();
      focusInput();
    });

    activeScanner = scanner;
    renderStats();
    renderList();
    syncModeUi();
    if (mode === "audit" && !runningHasAudit(auditSelect)) {
      setStatus(`<div class="note note--warn">${icon("alert", 15)}<div>Keine laufende Inventur. Starten Sie zuerst eine Inventur im Inventar.</div></div>`);
    }
    return () => {
      scanner.stop();
      if (activeScanner === scanner)
        activeScanner = null;
    };
  }
});

function runningHasAudit(select) {
  return Boolean(select && select.options && select.options.length && !select.disabled);
}

export { modeLabel, resultRow };
