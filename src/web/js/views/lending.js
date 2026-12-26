import { api } from "../api.js";
import { page } from "../router.js";
import { comboboxHtml, emptyState, esc, fmtDateTime, icon, itemStatusBadge, loanStatusBadge, openModal, scanFeedback, timeAgo, toast, validateCombobox, withBusy } from "../ui.js";
import { openKioskWindow } from "../kiosk-window.js";
import { bindScanNameSearch, bindScanner, openIssueLoan, openReturnLoan, pageHeader, roomComboboxHtml, scanPane, scanResultCard, scanSuggestionHtml } from "./shared.js";

var TABS = [
  { key: "requests", label: "Anfragen", icon: "send" },
  { key: "pickups", label: "Abholungen", icon: "box" },
  { key: "returns", label: "Rückgaben", icon: "refresh" },
  { key: "overdue", label: "Überfällig", icon: "alert" },
  { key: "open", label: "Alle offen", icon: "list" },
  { key: "history", label: "Verlauf", icon: "clock" }
];
async function load(ctx) {
  const tab = ctx.query.get("tab") || "requests";
  const [queue, today] = await Promise.all([api.get("/api/lending/queue"), api.get("/api/lending/today")]);
  let loans = null;
  if (tab === "open")
    loans = await api.get("/api/lending/loans", { status: "requested,approved,issued,overdue", limit: 100 });
  if (tab === "history")
    loans = await api.get("/api/lending/loans", { status: "returned,rejected,cancelled", limit: 60 });
  const overdue = tab === "overdue" ? await api.get("/api/lending/overdue") : null;
  return { tab, queue, today, loans, overdue };
}
function metric(label, value, tone) {
  return `<div class="metric"><b class="${tone || ""}">${value}</b><span>${esc(label)}</span></div>`;
}
function overdueWorklistHtml(data) {
  const overdue = data.overdue || { total: 0, groups: [] };
  if (!overdue.groups?.length) {
    return emptyState({
      iconName: "check",
      title: "Keine überfälligen Ausleihen",
      text: "Alle Geräte sind im Zeitplan. Überfällige Ausleihen erscheinen hier gruppiert nach Lehrkraft."
    });
  }
  return `<div class="note note--danger">${icon("alert", 16)}<div><b>${overdue.total} überfällige Ausleihe${overdue.total === 1 ? "" : "n"}</b> bei ${overdue.groups.length} Lehrkraft${overdue.groups.length === 1 ? "" : "en"}. Bitte kontaktieren und Rückgabe dokumentieren.</div></div>
    <div class="col mt-2" style="gap:12px">${overdue.groups.map((group) => `<div class="card card--soft"><div class="card-head">
        <div class="list-dot" style="color:var(--danger)">${icon("users", 18)}</div>
        <h3>${esc(group.teacher_name)}</h3><span class="chip chip--warn">${group.count} Ausleihe${group.count === 1 ? "" : "n"}</span><span class="chip">${group.item_count} Gerät${group.item_count === 1 ? "" : "e"}</span>
        <span class="grow"></span><span class="faint tiny">älteste fällig ${esc(fmtDateTime(group.oldest_due_at))}</span></div>
        <div class="card-body card-body--flush"><div class="list">${group.loans.map((loan) => `<div class="list-item">
          <div class="list-dot" style="color:${loan.days_overdue >= 1 ? "var(--danger)" : "var(--warn)"}">${icon("clock", 17)}</div>
          <div class="list-main"><div class="list-title"><span class="mono">${esc(loan.code)}</span> · ${esc(loan.item_names || "—")}</div>
            <div class="list-sub">fällig ${esc(fmtDateTime(loan.due_at))} · ${loan.days_overdue ? `${loan.days_overdue} Tag${loan.days_overdue === 1 ? "" : "e"} überfällig` : "heute überfällig"}${loan.room_name ? ` · ${esc(loan.room_name)}` : ""}${loan.overdue_escalation ? ` · Erinnerung ${loan.overdue_escalation}` : ""}</div></div>
          <div class="btn-row"><button class="btn btn--sm btn--ghost" data-open-loan="${esc(loan.id)}">Details</button><button class="btn btn--sm btn--primary" data-return="${esc(loan.id)}">${icon("refresh", 13)} Zurückgeben</button></div></div>`).join("")}</div></div></div>`).join("")}</div>`;
}
function requestRow(loan, ctx) {
  return `<tr>
    <td><div class="cell-main mono">${esc(loan.code)}</div><div class="cell-sub">${esc(timeAgo(loan.created_at))}</div></td>
    <td><div class="cell-main">${esc(loan.teacher_name || "—")}</div><div class="cell-sub">${esc(loan.purpose || "—")}</div></td>
    <td style="max-width:280px"><div class="small">${esc(loan.item_names || "—")}</div><div class="cell-sub">${loan.item_count || 0} Gerät${loan.item_count === 1 ? "" : "e"}</div></td>
    <td><div class="small">${esc(fmtDateTime(loan.starts_at))}</div><div class="cell-sub">fällig ${esc(fmtDateTime(loan.due_at))}</div></td>
    <td class="cell-sub">${esc(loan.room_name || "—")}</td>
    <td class="right"><div class="btn-row" style="justify-content:flex-end">
      <button class="btn btn--sm btn--ghost" data-open-loan="${esc(loan.id)}">Öffnen</button>
      <button class="btn btn--sm btn--soft" data-reject="${esc(loan.id)}" data-code="${esc(loan.code)}">Ablehnen</button>
      <button class="btn btn--sm btn--primary" data-approve="${esc(loan.id)}">${icon("check", 13)} Genehmigen</button>
    </div></td></tr>`;
}
function pickupRow(loan, ctx) {
  const late = loan.starts_at < Date.now() - 15 * 60000;
  return `<tr>
    <td><div class="cell-main">${esc(loan.teacher_name || "—")}</div><div class="cell-sub">${esc(loan.purpose || "")}</div></td>
    <td><div class="small">${esc(loan.item_names || "—")}</div><div class="cell-sub">${esc(loan.code)}</div></td>
    <td><div class="small ${late ? "danger-text" : ""}">${esc(fmtDateTime(loan.starts_at))}</div><div class="cell-sub">fällig ${esc(fmtDateTime(loan.due_at))}</div></td>
    <td class="cell-sub">${esc(loan.room_name || "—")}</td>
    <td class="right"><div class="btn-row" style="justify-content:flex-end">
      <button class="btn btn--sm btn--ghost" data-open-loan="${esc(loan.id)}">Details</button>
      <button class="btn btn--sm btn--primary" data-issue="${esc(loan.id)}">${icon("fingerprint", 14)} Ausgeben</button>
    </div></td></tr>`;
}
function returnRow(loan, ctx) {
  const overdue = loan.due_at < Date.now();
  return `<tr>
    <td><div class="cell-main">${esc(loan.teacher_name || "—")}</div><div class="cell-sub">${esc(loan.code)}</div></td>
    <td style="max-width:300px"><div class="small">${esc(loan.item_names || "—")}</div></td>
    <td><div class="small ${overdue ? "danger-text" : ""}">${esc(fmtDateTime(loan.due_at))}</div><div class="cell-sub">${overdue ? `überfällig · ${timeAgo(loan.due_at)}` : `in ${Math.max(1, Math.round((loan.due_at - Date.now()) / 60000))} min`}</div></td>
    <td>${loanStatusBadge(loan.status)}</td>
    <td class="right"><div class="btn-row" style="justify-content:flex-end">
      <button class="btn btn--sm btn--ghost" data-open-loan="${esc(loan.id)}">Details</button>
      <button class="btn btn--sm btn--soft" data-return="${esc(loan.id)}">${icon("refresh", 14)} Zurückgeben</button>
    </div></td></tr>`;
}
function historyRow(loan, ctx) {
  const canViewLoan = ctx.has("lending.request");
  return `<tr>
    <td>${canViewLoan ? `<a class="table-link mono" href="#/loans/${esc(loan.id)}">${esc(loan.code)}</a>` : `<span class="mono">${esc(loan.code)}</span>`}</td>
    <td>${esc(loan.teacher_name || "—")}</td>
    <td style="max-width:260px" class="small">${esc(loan.item_names || "—")}</td>
    <td class="cell-sub">${esc(fmtDateSafe(loan.starts_at))} → ${esc(fmtDateSafe(loan.returned_at || loan.due_at))}</td>
    <td>${loanStatusBadge(loan.status)}</td></tr>`;
}
function fmtDateSafe(ts) {
  return ts ? fmtDateTime(ts) : "—";
}
function openReject(loanId, code, ctx) {
  openModal({
    title: `Ablehnen: ${code}`,
    size: "narrow",
    body: `<div class="field"><label>Grund <span class="faint tiny">(wird der Lehrkraft angezeigt)</span></label>
      <textarea class="textarea" id="reject-reason" placeholder="z. B. Der Raum hat bereits einen Beamer; das Gerät ist für die Prüfung reserviert."></textarea></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--danger" id="reject-confirm">Anfrage ablehnen</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#reject-confirm").addEventListener("click", async () => {
        const reason = modal.querySelector("#reject-reason").value.trim();
        if (!reason) {
          toast("Bitte einen Grund für die Ablehnung angeben.", "warn");
          return;
        }
        try {
          await api.post(`/api/lending/loans/${loanId}/reject`, { reason });
          toast("Anfrage abgelehnt");
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}
function quickLend(item, ctx) {
  const users = (ctx.refs?.users || []).filter((u) => u.active !== false);
  const peopleOptions = users
    .filter((u) => ["teacher", "staff", "student"].includes(u.role))
    .map((u) => ({
      id: u.id,
      label: u.display_name,
      sub: [u.username ? `@${u.username}` : "", u.class_code || u.subject || ""].filter(Boolean).join(" · "),
      keywords: `${u.username || ""} ${u.role || ""} ${u.subject || ""} ${u.class_code || ""}`
    }));
  const rooms = ctx.refs?.rooms || [];
  openModal({
    title: "Jetzt ausgeben",
    size: "wide",
    body: `<div class="row mb-2">${itemStatusBadge(item.status)}<div><b>${esc(item.name)}</b><div class="faint tiny mono">${esc(item.inv_no)} · ${esc(item.storage_label || "")}</div></div></div>
      <form id="quick-lend" class="form-grid">
        <div class="field span-2"><label for="teacher_id-search">Lehrkraft *</label>${comboboxHtml({ id: "teacher_id", name: "teacher_id", options: peopleOptions, placeholder: "Name der Lehrkraft eintippen und aus Treffern wählen …", emptyHint: "Bitte Namen eingeben, um passende Personen zu sehen." })}</div>
        <div class="field"><label for="room_id-search">Raum</label>${roomComboboxHtml({ id: "room_id", name: "room_id", allowEmpty: true, rooms })}</div>
        <div class="field span-2"><label>Rückgabe</label><div class="note note--info" id="ql-auto-due">${icon("clock", 15)}<div>Rückgabe automatisch: Ende der nächsten großen Pause, sonst am darauffolgenden Tag.</div></div></div>
        <div class="field span-all"><label>Zweck</label><input class="input" name="purpose" placeholder="z. B. Präsentation in der 8b" /></div>
      </form>
      <div id="ql-conflicts" class="mt-2"></div>
      <div class="note note--ok mt-2">${icon("fingerprint", 15)}<div>Im nächsten Schritt wird die Unterschrift der Lehrkraft zur Bestätigung erfasst; sie wird nicht gespeichert. Die Übergabe wird mit Ihrem Team-Konto verknüpft.</div></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="ql-create">${icon("arrow-right", 15)} Anlegen & unterschreiben</button>`,
    onMount: async (modal, close) => {
      const form = modal.querySelector("#quick-lend");
      const conflictBox = modal.querySelector("#ql-conflicts");
      const dueBox = modal.querySelector("#ql-auto-due");
      let autoDue = null;
      const checkQuickConflicts = async () => {
        const start = Date.now();
        const due = autoDue?.due_at || start + 90 * 60000;
        try {
          const result = await api.get("/api/lending/conflict-check", {
            item_ids: item.id,
            room_id: form.room_id.value || undefined,
            starts_at: start,
            due_at: due
          });
          const conflicts = result.conflicts || [];
          if (!conflicts.length) {
            conflictBox.innerHTML = "";
            return;
          }
          conflictBox.innerHTML = `<div class="note note--warn">${icon("alert", 15)}<div><b>Konflikt im geplanten Zeitraum:</b> ${esc(conflicts.map((conflict) => `${conflict.title} (${conflict.detail})`).join(" "))}${(result.alternative_windows || []).length ? `<div class="tiny mt-1">Freie Zeitfenster: ${result.alternative_windows.map((window) => `${esc(fmtDateTime(window.starts_at))}–${esc(new Date(window.due_at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }))}`).join(" · ")}</div>` : ""}</div></div>`;
        } catch {
          conflictBox.innerHTML = "";
        }
      };
      try {
        autoDue = await api.get("/api/lending/auto-due");
        if (dueBox && autoDue?.due_at) {
          const kind = autoDue.kind === "big_break" ? `nächste große Pause (${autoDue.label || "Pause"})` : "Folgetag";
          dueBox.innerHTML = `${icon("clock", 15)}<div><b>Rückgabe automatisch:</b> ${esc(fmtDateTime(autoDue.due_at))} <span class="faint tiny">· ${esc(kind)}</span></div>`;
        }
      } catch {
        /* the server still computes the automatic return time */
      }
      form.room_id.addEventListener("change", () => void checkQuickConflicts());
      void checkQuickConflicts();
      modal.querySelector("#ql-create").addEventListener("click", async () => {
        const form = modal.querySelector("#quick-lend");
        if (!validateCombobox(modal, "room_id", { allowEmpty: true })) return;
        if (!form.reportValidity())
          return;
        try {
          if (!validateCombobox(modal, "teacher_id")) return;
          const result = await api.post("/api/lending/loans", {
            items: [item.id],
            teacher_id: form.teacher_id.value,
            room_id: form.room_id.value || null,
            purpose: form.purpose.value.trim(),
            starts_at: Date.now(),
            auto_approve: true
          });
          close();
          if (result.loan.status === "requested") {
            toast("Anfrage erstellt und wartet auf Freigabe.", "warn");
            ctx.refresh();
            return;
          }
          openIssueLoan(result.loan.id, ctx);
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}
page("/lending", {
  permission: "lending.process",
  hideRoles: ["teacher"],
  title: "Ausleihtheke",
  refreshOn: ["loans", "inventory"],
  async load(ctx) {
    return load(ctx);
  },
  render(data, ctx) {
    const tab = data.tab;
    const queue = data.queue || { pending: [], pickups: [], returns: [] };
    const schedule = data.today?.schedule || queue.breaks || {};
    const inBreak = Boolean(schedule.current_break);
    const canViewInventory = ctx.has("inventory.view");
    const canRequest = canViewInventory && ctx.has("lending.request");
    const actions = `${canViewInventory ? `<a class="btn" href="#/calendar">${icon("calendar", 16)} Kalender</a>` : ""}
      ${canRequest ? `<a class="btn" href="#/reserve">${icon("plus", 16)} Neue Anfrage</a>` : ""}
      ${ctx.has("kiosk.use") ? `<button class="btn btn--primary" id="open-kiosk-page">${icon("scan", 16)} Vollbild-Kiosk</button>` : ""}`;
    const rows = tab === "requests" ? queue.pending : tab === "pickups" ? queue.pickups : tab === "returns" ? queue.returns : data.loans?.loans || [];
    const headers = tab === "requests" ? ["Anfrage", "Lehrkraft", "Geräte", "Zeitraum", "Raum", ""] : tab === "pickups" ? ["Lehrkraft", "Geräte", "Abholung", "Raum", ""] : tab === "returns" ? ["Lehrkraft", "Geräte", "Fällig", "Status", ""] : ["Ausleihe", "Lehrkraft", "Geräte", "Zeitraum", "Status"];
    const rowFn = tab === "requests" ? requestRow : tab === "pickups" ? pickupRow : tab === "returns" ? returnRow : historyRow;
    return `<div class="page">
      ${pageHeader({ title: "Ausleihtheke", sub: "Geräte genehmigen, ausgeben und zurücknehmen – jede Aktion wird unterschrieben und zugeordnet.", actions })}

      <div class="metric-strip">
        ${metric("Wartende Anfragen", data.today?.pending ?? queue.pending.length, data.today?.pending ? "warn-text" : "")}
        ${metric("Abholungen heute", data.today?.pickups ?? queue.pickups.length)}
        ${metric("Heute fällig", data.today?.due_today ?? 0)}
        ${metric("Überfällig", data.today?.overdue ?? queue.overdue ?? 0, data.today?.overdue ? "danger-text" : "ok-text")}
        ${metric("Aktuelle Pause", inBreak ? schedule.current_break.label : "—", inBreak ? "ok-text" : "warn-text")}
      </div>

      ${schedule.pickup_in_breaks_only && !inBreak ? `<div class="note note--warn">${icon("clock", 16)}<div><b>Außerhalb der Pausenzeit.</b> Übergabe und Rückgaben sind auf Pausen beschränkt. Personal mit Ausnahmeberechtigung kann eine begründete Ausnahme im Übergabedialog dokumentieren.</div></div>` : `<div class="note note--ok">${icon("clock", 16)}<div>Übergabe erlaubt${inBreak ? ` während ${esc(schedule.current_break.label)}` : ""}.</div></div>`}

      <div class="grid grid--lending">
        <div class="card">
          <div class="card-head">${icon("scan", 17)}<h3>Scan-Station</h3><span class="grow"></span><span class="faint tiny">Tastatur-Scanner unterstützt</span></div>
          <div class="card-body">
            ${scanPane({ id: "desk-scan", title: "Gerät scannen oder nach Namen suchen", hint: "Barcode, NFC-Tag, Inventarnummer oder Gerätename" })}
            <div id="desk-scan-suggestions" class="mt-1"></div>
            <div id="scan-output" class="mt-2"><div class="faint small">Scannen Sie ein Gerät, um Verfügbarkeit, Regalposition und die nächste Aktion zu sehen.</div></div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">${icon("zap", 17)}<h3>Warteschlangen-Verknüpfungen</h3></div>
          <div class="card-body">
            <div class="col" style="gap:8px">
              <button class="btn btn--soft" id="jump-requests" style="justify-content:space-between">Wartende Anfragen <b>${queue.pending.length}</b></button>
              <button class="btn btn--soft" id="jump-pickups" style="justify-content:space-between">Abholbereit <b>${queue.pickups.length}</b></button>
              <button class="btn btn--soft" id="jump-returns" style="justify-content:space-between">Rückgaben fällig <b>${queue.returns.length}</b></button>
            </div>
            <div class="divider"></div>
            <div class="small muted">Schnellaktionen:</div>
            <div class="btn-row mt-1">
              ${canRequest ? `<a class="btn btn--sm" href="#/reserve">${icon("plus", 13)} Für Lehrkraft reservieren</a>` : ""}
              ${ctx.has("inventory.audit") && ctx.user?.role !== "teacher" ? `<a class="btn btn--sm" href="#/inventory?tab=audits">${icon("scan", 13)} Inventur</a>` : ""}
            </div>
            <div class="hint mt-2">Tipp: Scannen Sie zuerst das Gerät und wählen Sie dann „Jetzt ausgeben“. Die Regalposition wird hervorgehoben, damit Sie das richtige Gerät greifen.</div>
          </div>
        </div>
      </div>

      <div class="tabs">${TABS.map((entry) => `<a class="tab ${entry.key === tab ? "active" : ""}" href="#/lending?tab=${entry.key}">
          ${icon(entry.icon, 15)} ${esc(entry.label)}
          ${entry.key === "requests" && queue.pending.length ? `<span class="count">${queue.pending.length}</span>` : ""}
          ${entry.key === "returns" && queue.returns.length ? `<span class="count">${queue.returns.length}</span>` : ""}
          ${entry.key === "overdue" && data.overdue?.total ? `<span class="count">${data.overdue.total}</span>` : ""}
        </a>`).join("")}</div>

      <div class="card">
        <div class="card-head">${icon("list", 17)}<h3>${esc(TABS.find((t) => t.key === tab)?.label || "")}</h3>
          <span class="grow"></span><span class="faint tiny">${tab === "overdue" ? `${data.overdue?.total || 0} überfällig` : `${rows.length} ${rows.length === 1 ? "Eintrag" : "Einträge"}`}</span></div>
        <div class="card-body ${tab === "overdue" ? "" : "card-body--flush"}">
          ${tab === "overdue" ? overdueWorklistHtml(data) : rows.length ? `<div class="table-wrap"><table class="table"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
              <tbody>${rows.map((loan) => rowFn(loan, ctx)).join("")}</tbody></table></div>` : emptyState({
      iconName: tab === "returns" ? "check" : "box",
      title: tab === "returns" ? "Keine Rückgaben offen" : tab === "requests" ? "Keine wartenden Anfragen" : "Nichts vorhanden",
      text: tab === "requests" ? "Neue Reservierungen von Lehrkräften erscheinen hier zur Genehmigung." : tab === "history" ? "Abgeschlossene Ausleihen werden hier aufgeführt." : "Die Warteschlange ist leer.",
      action: tab === "returns" ? "" : ctx.has("lending.request") && ctx.has("inventory.view") ? `<a class="btn btn--soft btn--sm" href="#/reserve">Gerät reservieren</a>` : ""
    })}
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelectorAll("[data-open-loan]").forEach((button) => button.addEventListener("click", () => location.hash = `#/loans/${button.getAttribute("data-open-loan")}`));
    root.querySelectorAll("[data-approve]").forEach((button) => button.addEventListener("click", async () => {
      const id = button.getAttribute("data-approve");
      await withBusy(button, async () => {
        try {
          await api.post(`/api/lending/loans/${id}/approve`, {});
          toast("Anfrage genehmigt – bereit zur Übergabe");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }));
    root.querySelectorAll("[data-reject]").forEach((button) => button.addEventListener("click", () => openReject(button.getAttribute("data-reject"), button.getAttribute("data-code"), ctx)));
    root.querySelectorAll("[data-issue]").forEach((button) => button.addEventListener("click", () => openIssueLoan(button.getAttribute("data-issue"), ctx)));
    root.querySelectorAll("[data-return]").forEach((button) => button.addEventListener("click", () => openReturnLoan(button.getAttribute("data-return"), ctx)));
    const jump = (tab) => location.hash = `#/lending?tab=${tab}`;
    root.querySelector("#jump-requests")?.addEventListener("click", () => jump("requests"));
    root.querySelector("#jump-pickups")?.addEventListener("click", () => jump("pickups"));
    root.querySelector("#jump-returns")?.addEventListener("click", () => jump("returns"));
    root.querySelector("#open-kiosk-page")?.addEventListener("click", () => openKioskWindow());
    const input = root.querySelector("#desk-scan");
    const output = root.querySelector("#scan-output");
    const handle = async (code) => {
      output.innerHTML = `<div class="skeleton skeleton-line" style="height:80px"></div>`;
      try {
        const result = await api.get("/api/lending/scan", { code });
        if (!result.item) {
          const matches = result.matches || [];
          scanFeedback(false, "Kein Gerät gefunden");
          output.innerHTML = matches.length
            ? `<div class="note note--info">${icon("search", 15)}<div>Kein exakter Treffer für „${esc(code)}“. Bitte das passende Gerät auswählen.</div></div>${scanSuggestionHtml(matches)}`
            : `<div class="note note--danger">${icon("alert", 15)}<div>Kein Gerät gefunden für „${esc(code)}“.</div></div>`;
          output.querySelectorAll("[data-scan-match]").forEach((button) =>
            button.addEventListener("click", () => handle(button.getAttribute("data-scan-match") || "")));
          input?.focus();
          return;
        }
        const item = result.item;
        const actions = `${ctx.has("inventory.view") && ctx.user?.role !== "teacher" ? `<a class="btn btn--sm" href="#/inventory/${esc(item.id)}">${icon("box", 13)} Gerät öffnen</a>` : ""}
          ${result.active_loan ? `<button class="btn btn--sm btn--primary" data-scan-return="${esc(result.active_loan.id)}">${icon("refresh", 13)} Rückgabe starten</button>` : ""}
          ${!result.active_loan && result.reserved_for ? `<button class="btn btn--sm btn--primary" data-scan-issue="${esc(result.reserved_for.id)}">${icon("fingerprint", 13)} Ausgeben: ${esc(result.reserved_for.code)}</button>` : ""}
          ${!result.active_loan && !result.reserved_for && item.status === "available" ? `<button class="btn btn--sm btn--primary" data-scan-lend="${esc(item.id)}">${icon("arrow-right", 13)} Jetzt ausgeben</button>` : ""}
          ${item.status === "maintenance" || item.status === "defective" ? `<span class="badge badge--crit">nicht ausleihbar</span>` : ""}`;
        scanFeedback(true, `${item.name} · ${item.inv_no}`);
        output.innerHTML = scanResultCard(item, {
          activeLoan: result.active_loan,
          reservedFor: result.reserved_for,
          storage: item.storage,
          actions
        });
        output.querySelector("[data-scan-return]")?.addEventListener("click", (event) => openReturnLoan(event.currentTarget.getAttribute("data-scan-return"), ctx));
        output.querySelector("[data-scan-issue]")?.addEventListener("click", (event) => openIssueLoan(event.currentTarget.getAttribute("data-scan-issue"), ctx));
        output.querySelector("[data-scan-lend]")?.addEventListener("click", () => quickLend(item, ctx));
        if (result.repairs?.length) {
          const note = document.createElement("div");
          note.className = "note note--warn mt-1";
          note.innerHTML = `${icon("wrench", 14)}<div><b>Reparatur öffnen:</b> ${esc(result.repairs[0].issue).slice(0, 120)}</div>`;
          output.appendChild(note);
        }
        if (input)
          input.select();
      } catch (err) {
        scanFeedback(false, "Kein Gerät gefunden");
        output.innerHTML = `<div class="note note--danger">${icon("alert", 15)}<div>${esc(err.message)}</div></div>`;
        input?.select();
      }
    };
    if (input) {
      bindScanner(input, handle);
      bindScanNameSearch(input, { container: root.querySelector("#desk-scan-suggestions"), onPick: (value) => handle(value) });
      root.querySelector("#desk-scan-nfc")?.addEventListener("click", () => {
        toast("NFC-Tag an den Leser halten – die Kennung wird in das Feld eingetragen.", "info");
        input.focus();
      });
    }
  }
});

export { TABS, fmtDateSafe, historyRow, load, metric, openReject, pickupRow, quickLend, requestRow, returnRow };
