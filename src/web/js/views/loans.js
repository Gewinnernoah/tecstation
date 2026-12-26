import { api } from "../api.js";
import { page } from "../router.js";
import { badge, emptyState, esc, fmtDateTime, fmtTime, icon, itemStatusBadge, loanStatusBadge, openModal, timeAgo, toast } from "../ui.js";
import { conditionBadge, openIssueLoan, openReturnLoan, pageHeader, printLoanReceipt } from "./shared.js";

var FILTERS = [
  { key: "open", label: "Offen", status: "requested,approved,issued,overdue" },
  { key: "overdue", label: "Überfällig", status: "overdue" },
  { key: "returned", label: "Zurückgegeben", status: "returned" },
  { key: "all", label: "Alle", status: "" }
];
function localDateTimeInput(ts) {
  const date = new Date(ts);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function openExtendModal(loan, ctx) {
  const base = Math.max(Date.now(), Number(loan.due_at) || Date.now());
  openModal({
    title: "Ausleihe verlängern",
    size: "narrow",
    body: `<p class="small muted">Bisher fällig: <b>${esc(fmtDateTime(loan.due_at))}</b>. Die Verlängerung ist nur möglich, wenn alle Geräte im neuen Zeitraum frei sind.</p>
      <div class="field mt-2"><label for="extend-due">Neue Rückgabe</label><input class="input" type="datetime-local" id="extend-due" value="${localDateTimeInput(base + 86400000)}" /></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="extend-confirm">${icon("check", 14)} Verlängern</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#extend-confirm").addEventListener("click", async () => {
        const value = modal.querySelector("#extend-due").value;
        const due = value ? new Date(value).getTime() : NaN;
        if (!Number.isFinite(due)) {
          toast("Bitte eine gültige neue Rückgabe angeben.", "warn");
          return;
        }
        try {
          await api.post(`/api/lending/loans/${loan.id}/extend`, { due_at: due });
          toast("Ausleihe verlängert");
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}

function openReturnRequestModal(loan, loanItemId, ctx) {
  const item = (loan.items || []).find((entry) => entry.loan_item_id === loanItemId);
  if (!item) return;
  openModal({
    title: "Gerät als zurückgegeben melden",
    size: "narrow",
    body: `<p class="small">Sie melden <b>${esc(item.name)}</b> als zurückgegeben. Das Ausleihteam bestätigt die Rückgabe und den Zustand.</p>
      <div class="field mt-2"><label for="return-request-note">Hinweis (optional)</label><textarea class="textarea" id="return-request-note" maxlength="500" placeholder="z. B. im Fachraum abgegeben, Zubehör vollständig"></textarea></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="return-request-submit">${icon("refresh", 14)} Rückgabe melden</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#return-request-submit").addEventListener("click", async () => {
        try {
          await api.post(`/api/lending/loans/${loan.id}/items/${loanItemId}/return-request`, {
            note: modal.querySelector("#return-request-note").value.trim() || undefined
          });
          toast("Rückgabe gemeldet – das Team bestätigt sie");
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}

function openConfirmReturnModal(loan, loanItemId, ctx) {
  const item = (loan.items || []).find((entry) => entry.loan_item_id === loanItemId);
  if (!item) return;
  openModal({
    title: "Rückgabe bestätigen",
    size: "narrow",
    body: `<p class="small"><b>${esc(item.name)}</b> · Ausleihe ${esc(loan.code)}${item.return_request_note ? `<br /><span class="faint">Hinweis der Lehrkraft: ${esc(item.return_request_note)}</span>` : ""}</p>
      <div class="field mt-2"><label for="confirm-return-condition">Zustand bei Rückgabe</label>
        <select class="select" id="confirm-return-condition"><option value="good">Gut</option><option value="used">Verwendet</option><option value="worn">Abgenutzt</option><option value="damaged">Beschädigt</option></select></div>
      <div class="field mt-2"><label for="confirm-return-note">Notiz (optional)</label><textarea class="textarea" id="confirm-return-note" maxlength="500" placeholder="Notiz zu Zustand oder Zubehör"></textarea></div>
      <div class="note mt-2">${icon("info", 15)}<div>Bei <b>beschädigt</b> entsteht automatisch eine Reparaturaufnahme.</div></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="confirm-return-submit">${icon("check", 14)} Rückgabe bestätigen</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#confirm-return-submit").addEventListener("click", async () => {
        try {
          await api.post(`/api/lending/loans/${loan.id}/items/${loanItemId}/return-confirm`, {
            condition_in: modal.querySelector("#confirm-return-condition").value,
            note: modal.querySelector("#confirm-return-note").value.trim() || undefined
          });
          toast("Rückgabe bestätigt");
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}

function listRow(loan, staff) {
  const overdue = loan.status === "overdue" || loan.status === "issued" && loan.due_at < Date.now();
  return `<tr class="is-clickable" data-href="#/loans/${esc(loan.id)}">
    <td><div class="cell-main mono">${esc(loan.code)}</div><div class="cell-sub">${esc(timeAgo(loan.created_at))}</div></td>
    ${staff ? `<td>${esc(loan.teacher_name || "—")}</td>` : ""}
    <td style="max-width:320px"><div class="small">${esc(loan.item_names || "—")}</div><div class="cell-sub">${loan.item_count || 0} ${loan.item_count === 1 ? "Gerät" : "Geräte"}</div></td>
    <td><div class="small ${overdue ? "danger-text" : ""}">${esc(fmtDateTime(loan.due_at))}</div><div class="cell-sub">Abholung ${esc(fmtTime(loan.starts_at))}</div></td>
    <td class="cell-sub">${esc(loan.room_name || "—")}</td>
    <td>${loanStatusBadge(loan.status)}</td>
    <td class="right">${icon("chevron-right", 15)}</td>
  </tr>`;
}
page("/loans", {
  permission: "lending.request",
  title: "Ausleihen",
  refreshOn: ["loans"],
  async load(ctx) {
    const filter = FILTERS.find((f) => f.key === (ctx.query.get("filter") || "open")) || FILTERS[0];
    const mine = ctx.query.get("mine") === "1";
    const data = await api.get("/api/lending/loans", {
      status: filter.status || undefined,
      mine: mine ? "1" : undefined,
      limit: 100
    });
    return { ...data, filter: filter.key, mine };
  },
  render(data, ctx) {
    const staff = ctx.has("lending.view_all");
    const loans = data.loans || [];
    const mine = staff && data.mine;
    const mineQuery = mine ? "&mine=1" : staff ? "&mine=0" : "";
    return `<div class="page">
      ${pageHeader({
      title: staff ? (mine ? "Meine Ausleihen" : "Alle Ausleihen") : "Meine Ausleihen",
      sub: mine || !staff ? "Ihre Reservierungen, Übergaben und Rückgaben im Überblick." : "Reservierungen, Übergaben und Rückgaben aller Lehrkräfte – mit Zuordnung zum Personal.",
      actions: `${ctx.has("inventory.view") ? `<a class="btn" href="#/calendar">${icon("calendar", 16)} Kalender</a>${ctx.user?.role !== "teacher" ? `<a class="btn btn--primary" href="#/reserve">${icon("plus", 16)} Reservieren</a>` : ""}` : ""}`
    })}
      ${staff ? `<div class="card card--soft mb-2"><div class="card-body" style="padding:10px 12px">
        <div class="row between" style="flex-wrap:wrap;gap:10px">
          <div class="row" style="gap:8px;flex-wrap:wrap" role="group" aria-label="Umfang der Ausleihen">
            <a class="btn ${!mine ? "btn--primary" : "btn--soft"}" id="loans-scope-all" href="#/loans?filter=${data.filter}&mine=0" aria-pressed="${!mine}">${icon("users", 15)} Alle Ausleihen</a>
            <a class="btn ${mine ? "btn--primary" : "btn--soft"}" id="loans-scope-mine" href="#/loans?filter=${data.filter}&mine=1" aria-pressed="${mine}">${icon("users", 15)} Meine Ausleihen</a>
          </div>
          <span class="chip ${mine ? "chip--active" : ""}">${icon("filter", 13)} ${mine ? "Ansicht: Nur meine Ausleihen" : "Ansicht: Alle Ausleihen"}</span>
        </div>
        <div class="hint mt-1">${mine ? "Sie sehen nur Ausleihen, bei denen Sie selbst die Lehrkraft sind." : "Sie sehen die Ausleihen aller Lehrkräfte."}</div>
      </div></div>` : ""}
      <div class="toolbar">
        <div class="tabs" style="margin:0;border:0;padding:0" role="tablist" aria-label="Statusfilter">
          ${FILTERS.map((filter) => `<a class="tab ${filter.key === data.filter ? "active" : ""}" href="#/loans?filter=${filter.key}${mineQuery}" aria-current="${filter.key === data.filter ? "page" : "false"}">${esc(filter.label)}</a>`).join("")}
        </div>
        <span class="grow"></span>
        <span class="faint tiny">${data.total} ${data.total === 1 ? "Ausleihe" : "Ausleihen"}</span>
      </div>
      <div class="card">
        <div class="card-body card-body--flush">
          ${loans.length ? `<div class="table-wrap"><table class="table">
              <thead><tr><th>Ausleihe</th>${staff ? "<th>Lehrkraft</th>" : ""}<th>Geräte</th><th>Fällig</th><th>Raum</th><th>Status</th><th></th></tr></thead>
              <tbody>${loans.map((loan) => listRow(loan, staff)).join("")}</tbody></table></div>` : emptyState({ iconName: "box", title: "Keine Ausleihen in dieser Ansicht", text: ctx.user?.role === "teacher" ? "Ihre Ausleihen erscheinen hier mit Genehmigungs- und Rückgabestatus." : "Reservieren Sie Geräte; sie erscheinen hier mit Genehmigungs- und Rückgabestatus.", action: ctx.has("inventory.view") && ctx.user?.role !== "teacher" ? `<a class="btn btn--soft btn--sm" href="#/reserve">Gerät reservieren</a>` : "" })}
        </div>
      </div>
    </div>`;
  },
  mount() {}
});
page("/loans/:id", {
  permission: "lending.request",
  title: "Ausleihe",
  refreshOn: ["loans"],
  async load(ctx) {
    const data = await api.get(`/api/lending/loans/${ctx.params.id}`);
    return data;
  },
  render(data, ctx) {
    const loan = data.loan;
    const canProcess = ctx.has("lending.process");
    const canApprove = ctx.has("lending.approve");
    const canViewInventory = ctx.has("inventory.view") && ctx.user?.role !== "teacher";
    const open = ["requested", "approved"].includes(loan.status);
    const out = ["issued", "overdue"].includes(loan.status);
    const isOwner = loan.teacher_id === ctx.user.id;
    const canConfirmReturn = ctx.has("lending.return");
    const hasPendingReturn = (loan.items || []).some((item) => !item.returned && item.return_requested_at && !item.return_confirmed_at);
    const actions = `
      <a class="btn" href="#/loans">${icon("arrow-left", 15)} Ausleihen</a>
      ${loan.issued_at ? `<button class="btn btn--soft" id="print-receipt">${icon("printer", 15)} Beleg</button>` : ""}
      ${isOwner && out ? `<button class="btn btn--soft" id="extend-loan" ${hasPendingReturn ? `disabled title="Solange eine Rückgabe gemeldet ist, ist keine Verlängerung möglich."` : ""}>${icon("clock", 15)} Verlängern</button>` : ""}
      ${open && (loan.teacher_id === ctx.user.id || ctx.has("lending.view_all")) ? `<button class="btn btn--soft" id="cancel-loan">${icon("x", 15)} Stornieren</button>` : ""}
      ${loan.status === "requested" && canApprove ? `<button class="btn btn--soft" id="reject-loan">Ablehnen</button><button class="btn btn--primary" id="approve-loan">${icon("check", 15)} Genehmigen</button>` : ""}
      ${loan.status === "approved" && canProcess ? `<button class="btn btn--primary" id="issue-loan">${icon("fingerprint", 15)} Ausgeben</button>` : ""}
      ${out && canProcess ? `<button class="btn btn--primary" id="return-loan">${icon("refresh", 15)} Rückgabe bearbeiten</button>` : ""}`;
    const timeline = [
      ["Angefragt", loan.created_at, loan.requested_by_name || loan.teacher_name],
      loan.approved_at ? ["Genehmigt", loan.approved_at, loan.approved_by_name] : null,
      loan.issued_at ? ["Ausgegeben", loan.issued_at, loan.issued_by_name] : null,
      loan.returned_at ? ["Zurückgegeben", loan.returned_at, loan.returned_by_name] : null,
      loan.status === "cancelled" ? ["Storniert", loan.cancelled_at || loan.updated_at, loan.cancelled_by_name] : null
    ].filter(Boolean);
    return `<div class="page">
      ${pageHeader({
      title: `Ausleihe ${esc(loan.code)}`,
      sub: `${esc(loan.teacher_name || "")} · ${esc(loan.room_name || "Ohne Raum")} · ${esc(fmtDateTime(loan.starts_at))} – ${esc(fmtDateTime(loan.due_at))}`,
      actions,
      back: "/loans"
    })}

      ${loan.status === "overdue" ? `<div class="note note--danger">${icon("alert", 16)}<div><b>Überfällig</b> seit ${esc(fmtDateTime(loan.due_at))}. Kontaktieren Sie die Lehrkraft; Rückgaben müssen vom Personal bearbeitet werden.</div></div>` : ""}
      ${loan.overrides?.length ? `<div class="note note--warn">${icon("alert", 15)}<div><b>Ausnahme außerhalb der Pause:</b> ${esc(loan.overrides.map((o) => o.reason || o).join("; "))}</div></div>` : ""}
      ${loan.status === "cancelled" ? `<div class="note note--warn">${icon("x", 15)}<div><b>Storniert</b>${loan.cancelled_at ? ` am ${esc(fmtDateTime(loan.cancelled_at))}` : ""}${loan.cancelled_by_name ? ` von ${esc(loan.cancelled_by_name)}` : ""}${loan.cancel_reason ? ` · Grund: ${esc(loan.cancel_reason)}` : ""}</div></div>` : ""}

      <div class="widgets">
        <div class="card w-8">
          <div class="card-head">${icon("box", 17)}<h3>Geräte</h3><span class="grow"></span>${loanStatusBadge(loan.status)}</div>
          <div class="card-body card--flush" style="padding:0">
            <div class="table-wrap"><table class="table">
              <thead><tr><th>Gerät</th><th>Inventarnr.</th><th>Lagerort</th><th>Zustand bei Ausgabe</th><th>Zustand bei Rückgabe</th><th>Fotos</th><th>Status</th><th>Aktion</th></tr></thead>
              <tbody>${loan.items.map((item) => {
                const photos = [
                  ...(item.condition_photos_out || []).map((photo) => ({ photo, label: "Ausgabe" })),
                  ...(item.condition_photos_in || []).map((photo) => ({ photo, label: "Rückgabe" }))
                ];
                const pending = !item.returned && item.return_requested_at && !item.return_confirmed_at;
                const statusHtml = item.returned
                  ? `${badge("Zurückgegeben", "ok")}${item.return_confirmed_at ? `<div class="cell-sub">Bestätigt ${esc(fmtDateTime(item.return_confirmed_at))}${item.return_confirmed_by_name ? ` · ${esc(item.return_confirmed_by_name)}` : ""}</div>` : ""}`
                  : pending
                    ? `${badge("Wartet auf Bestätigung", "warn")}<div class="cell-sub">Gemeldet ${esc(fmtDateTime(item.return_requested_at))}${item.return_requested_by_name ? ` · ${esc(item.return_requested_by_name)}` : ""}</div>${item.return_request_note ? `<div class="cell-sub">${esc(item.return_request_note)}</div>` : ""}`
                    : itemStatusBadge(item.status);
                const buttons = [];
                if (!item.returned && out) {
                  if (isOwner && !item.return_requested_at) {
                    buttons.push(`<button class="btn btn--sm btn--soft" type="button" data-request-return="${esc(item.loan_item_id)}">${icon("refresh", 13)} Als zurückgegeben melden</button>`);
                  }
                  if (canConfirmReturn && pending) {
                    buttons.push(`<button class="btn btn--sm btn--primary" type="button" data-confirm-return="${esc(item.loan_item_id)}">${icon("check", 13)} Rückgabe bestätigen</button>`);
                  }
                }
                const actionHtml = buttons.length
                  ? `<div class="row" style="gap:6px;flex-wrap:wrap">${buttons.join("")}</div>`
                  : `<span class="faint tiny">—</span>`;
                return `<tr><td>${canViewInventory ? `<a class="table-link" href="#/inventory/${esc(item.id)}">${esc(item.name)}</a>` : esc(item.name)}</td>
                    <td class="mono cell-sub">${esc(item.inv_no)}</td>
                    <td class="cell-sub">${esc(item.storage_label || "—")}</td>
                    <td>${item.condition_out ? conditionBadge(item.condition_out) : `<span class="faint tiny">—</span>`}</td>
                    <td>${item.condition_in ? conditionBadge(item.condition_in) : `<span class="faint tiny">—</span>`}${item.note ? `<div class="cell-sub">${esc(item.note)}</div>` : ""}</td>
                    <td>${photos.length ? `<div class="row" style="gap:4px;flex-wrap:wrap">${photos.map((entry) => `<a href="/files/${esc(entry.photo)}" target="_blank" rel="noopener" title="${entry.label}"><img src="/files/${esc(entry.photo)}" alt="${entry.label}" loading="lazy" style="width:42px;height:42px;object-fit:cover;border-radius:6px;border:1px solid var(--border)" /></a>`).join("")}</div>` : `<span class="faint tiny">—</span>`}</td>
                    <td>${statusHtml}</td>
                    <td>${actionHtml}</td></tr>`;
              }).join("")}</tbody></table></div>
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("activity", 17)}<h3>Verlauf</h3></div>
          <div class="card-body">
            <div class="timeline">${timeline.map(([label, ts, who]) => `<div class="timeline-item"><span class="timeline-dot"></span>
                  <div><b class="small">${esc(label)}</b><div class="faint tiny">${esc(fmtDateTime(ts))} · ${esc(who || "—")}</div></div></div>`).join("")}</div>
            <div class="divider"></div>
            <div class="row between"><span class="faint small">Lehrkraft</span><b class="small">${esc(loan.teacher_name || "—")}</b></div>
            <div class="row between mt-1"><span class="faint small">Raum</span><span class="small">${esc(loan.room_name || "—")}</span></div>
            <div class="row between mt-1"><span class="faint small">Zweck</span><span class="small">${esc(loan.purpose || "—")}</span></div>
            <div class="row between mt-1"><span class="faint small">Angefragt von</span><span class="small">${esc(loan.requested_by_name || "—")}</span></div>
            <div class="row between mt-1"><span class="faint small">Ausgegeben von</span><span class="small">${esc(loan.issued_by_name || "—")}</span></div>
            <div class="row between mt-1"><span class="faint small">Empfangen von</span><span class="small">${esc(loan.returned_by_name || "—")}</span></div>
            ${loan.condition_out ? `<div class="divider"></div><div class="row between"><span class="faint small">Zustand bei Ausgabe</span>${conditionBadge(loan.condition_out)}</div>` : ""}
            ${loan.condition_in ? `<div class="row between mt-1"><span class="faint small">Zustand bei Rückgabe</span>${conditionBadge(loan.condition_in)}</div>` : ""}
          </div>
        </div>

        <div class="card w-6">
          <div class="card-head">${icon("fingerprint", 17)}<h3>Unterschriften</h3></div>
          <div class="card-body">
            <p class="faint small">Unterschriften werden am Touchscreen nur zur Bestätigung erfasst und nicht gespeichert. Die Zuordnung zum Personal erfolgt automatisch.</p>
          </div>
        </div>

        <div class="card w-6">
          <div class="card-head">${icon("list", 17)}<h3>Kommentare</h3></div>
          <div class="card-body">
            ${(loan.comments || []).length ? `<div class="col" style="gap:10px">${loan.comments.map((comment) => `<div class="comment"><div class="row between"><b class="small">${esc(comment.author_name || "")}</b><span class="faint tiny">${esc(fmtDateTime(comment.created_at))}</span></div>
                      <div class="small mt-1">${esc(comment.body)}</div></div>`).join("")}</div>` : `<p class="faint small">Noch keine Kommentare.</p>`}
            <form id="loan-comment" class="mt-2"><textarea class="textarea" id="loan-comment-body" placeholder="Notiz hinzufügen…" required></textarea>
              <div class="right mt-1"><button class="btn btn--sm btn--primary" type="submit">${icon("send", 13)} Hinzufügen</button></div></form>
          </div>
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    const loan = data.loan;
    root.querySelector("#print-receipt")?.addEventListener("click", () => printLoanReceipt(loan.id));
    root.querySelector("#issue-loan")?.addEventListener("click", () => openIssueLoan(loan.id, ctx));
    root.querySelector("#return-loan")?.addEventListener("click", () => openReturnLoan(loan.id, ctx));
    root.querySelector("#extend-loan")?.addEventListener("click", () => openExtendModal(loan, ctx));
    root.querySelectorAll("[data-request-return]").forEach((button) =>
      button.addEventListener("click", () => openReturnRequestModal(loan, button.getAttribute("data-request-return"), ctx))
    );
    root.querySelectorAll("[data-confirm-return]").forEach((button) =>
      button.addEventListener("click", () => openConfirmReturnModal(loan, button.getAttribute("data-confirm-return"), ctx))
    );
    root.querySelector("#approve-loan")?.addEventListener("click", async () => {
      try {
        await api.post(`/api/lending/loans/${loan.id}/approve`, {});
        toast("Ausleihe genehmigt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#reject-loan")?.addEventListener("click", () => {
      openModal({
        title: "Reservierung ablehnen",
        size: "narrow",
        body: `<div class="field"><label>Grund</label><textarea class="textarea" id="reject-reason" placeholder="Warum wird diese Anfrage abgelehnt?"></textarea></div>`,
        footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--danger" id="reject-go">Ablehnen</button>`,
        onMount: (modal, close) => {
          modal.querySelector("#reject-go").addEventListener("click", async () => {
            const reason = modal.querySelector("#reject-reason").value.trim();
            if (!reason) {
              toast("Bitte einen Grund angeben.", "warn");
              return;
            }
            try {
              await api.post(`/api/lending/loans/${loan.id}/reject`, { reason });
              toast("Reservierung abgelehnt");
              close();
              ctx.refresh();
            } catch (err) {
              toast(err.message, "error");
            }
          });
        }
      });
    });
    root.querySelector("#cancel-loan")?.addEventListener("click", () => {
      openModal({
        title: "Reservierung stornieren",
        size: "narrow",
        body: `<p class="small muted">Die Geräte werden für andere Lehrkräfte freigegeben. Die Stornierung wird mit Grund protokolliert.</p>
          <div class="field mt-2"><label for="cancel-reason">Grund der Stornierung *</label><textarea class="textarea" id="cancel-reason" maxlength="500" required placeholder="z. B. Unterrichtsstunde entfällt"></textarea><div class="hint" id="cancel-reason-error"></div></div>`,
        footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--danger" id="cancel-confirm">Reservierung stornieren</button>`,
        onMount: (modal, close) => {
          modal.querySelector("#cancel-confirm").addEventListener("click", async () => {
            const reasonInput = modal.querySelector("#cancel-reason");
            const errorBox = modal.querySelector("#cancel-reason-error");
            const reason = reasonInput.value.trim();
            if (reason.length < 3) {
              errorBox.textContent = "Bitte einen Grund angeben (mindestens 3 Zeichen).";
              errorBox.className = "hint danger-text";
              reasonInput.focus();
              return;
            }
            try {
              await api.post(`/api/lending/loans/${loan.id}/cancel`, { reason });
              toast("Reservierung storniert");
              close();
              ctx.refresh();
            } catch (err) {
              errorBox.textContent = err.message;
              errorBox.className = "hint danger-text";
              toast(err.message, "error");
            }
          });
        }
      });
    });
    root.querySelector("#loan-comment")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const body = root.querySelector("#loan-comment-body").value.trim();
      if (!body)
        return;
      try {
        await api.post(`/api/lending/loans/${loan.id}/notes`, { body });
        toast("Kommentar hinzugefügt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  }
});

export { FILTERS, listRow };
