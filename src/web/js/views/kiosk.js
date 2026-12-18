import { api } from "../api.js";
import { page } from "../router.js";
import { esc, fmtTime, icon, itemStatusBadge, openModal, scanFeedback, timeAgo, toast, withBusy } from "../ui.js";
import { openIssueLoan, openReturnLoan, roomOptions, scanResultCard, teacherOptions } from "./shared.js";

function audienceAllowed(item, role) {
  const audience = item.audience || "all";
  if (audience === "all") return true;
  if (role === "admin" || role === "staff") return true;
  if (audience === "teachers") return role === "teacher";
  return false;
}

function openBatchLend(user, items, ctx) {
  const rooms = ctx.refs?.rooms || [];
  openModal({
    title: `Sammelausleihe · ${user.display_name}`,
    size: "wide",
    body: `<div class="row mb-2"><b>${esc(user.display_name)}</b><span class="chip">${esc(user.class_code || user.username)}</span><span class="faint small">${items.length === 1 ? "1 Gerät" : `${items.length} Geräte`}</span></div>
      <div class="tags mb-2">${items.map((item) => `<span class="chip">${icon("box", 11)} ${esc(item.name)} · ${esc(item.inv_no)}</span>`).join("")}</div>
      <form id="batch-lend" class="form-grid">
        <div class="field span-2"><label>Raum</label><select class="select" name="room_id"><option value="">—</option>${roomOptions(rooms)}</select></div>
        <div class="field"><label>Dauer</label><select class="select" name="duration" id="batch-duration">
          <option value="45">Einzelstunde · 45 Min.</option><option value="90" selected>Doppelstunde · 90 Min.</option>
          <option value="135">Dreifachstunde · 135 Min.</option><option value="480">Schultag · 8 Std.</option>
        </select></div>
        <div class="field"><label>Zweck</label><input class="input" name="purpose" placeholder="z. B. Laptopwagen für 8b" /></div>
      </form>
      <div class="note note--ok mt-2">${icon("fingerprint", 15)}<div>Eine Unterschrift bestätigt die gesamte Ausleihe. Das Personal wird automatisch zugeordnet.</div></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="batch-lend-go">${icon("arrow-right", 16)} Ausleihe abschließen</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#batch-lend-go").addEventListener("click", async (event) => {
        const form = modal.querySelector("#batch-lend");
        if (!form.reportValidity())
          return;
        await withBusy(event.currentTarget, async () => {
          try {
            const result = await api.post("/api/lending/loans", {
              items: items.map((item) => item.id),
              teacher_id: user.id,
              room_id: form.room_id.value || null,
              starts_at: Date.now(),
              duration_minutes: Number(form.duration.value),
              purpose: form.purpose.value.trim(),
              auto_approve: true
            });
            close();
            if (result.loan.status === "requested") {
              toast("Anfrage wartet auf Freigabe.", "warn");
              ctx.refresh();
              return;
            }
            openIssueLoan(result.loan.id, ctx);
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
}

function quickLend(item, ctx) {
  openModal({
    title: `Ausgeben · ${item.name}`,
    size: "wide",
    body: `<div class="row mb-2">${itemStatusBadge(item.status)}<b>${esc(item.inv_no)}</b></div>
      <div class="form-grid">
        <div class="field span-2"><label>Lehrkraft</label><select class="select select--lg" id="kiosk-teacher">${teacherOptions(ctx.refs?.users || [])}</select></div>
        <div class="field"><label>Raum</label><select class="select" id="kiosk-room"><option value="">—</option>${roomOptions(ctx.refs?.rooms || [])}</select></div>
        <div class="field"><label>Dauer</label><select class="select" id="kiosk-duration"><option value="45">Einzelstunde (45 Min.)</option><option value="90" selected>Doppelstunde (90 Min.)</option><option value="135">Dreifachstunde (135 Min.)</option></select></div>
        <div class="field span-all"><label>Zweck</label><input class="input" id="kiosk-purpose" placeholder="optional" /></div>
      </div>`,
    footer: `<button class="btn btn--lg" data-close>Abbrechen</button><button class="btn btn--primary btn--lg" id="kiosk-lend-go">${icon("arrow-right", 18)} Ausgeben & unterschreiben</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#kiosk-lend-go").addEventListener("click", async () => {
        try {
          const result = await api.post("/api/lending/loans", {
            items: [item.id],
            teacher_id: modal.querySelector("#kiosk-teacher").value,
            room_id: modal.querySelector("#kiosk-room").value || null,
            starts_at: Date.now(),
            duration_minutes: Number(modal.querySelector("#kiosk-duration").value),
            purpose: modal.querySelector("#kiosk-purpose").value.trim(),
            auto_approve: true
          });
          close();
          if (result.loan.status === "requested") {
            toast("Anfrage wartet auf Freigabe.", "warn");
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
page("/kiosk", {
  permissions: ["kiosk.use", "lending.process"],
  title: "Ausleihkiosk",
  fullscreen: true,
  refreshOn: ["loans", "inventory"],
  async load() {
    const [queue, today] = await Promise.all([api.get("/api/lending/queue"), api.get("/api/lending/today")]);
    return { queue, today };
  },
  render(data, ctx) {
    const queue = data.queue || {};
    const schedule = data.today?.schedule || queue.breaks || {};
    const period = schedule.current_period;
    return `<div class="kiosk" id="kiosk">
      <header class="kiosk-head">
        <div class="kiosk-brand"><div class="brand-mark">TEC</div><div><div class="kiosk-title">Ausleihtheke</div>
          <div class="faint small">${esc(ctx.schoolName())} · ${esc(ctx.user?.display_name || "")}</div></div></div>
        <div class="kiosk-now"><div class="kiosk-clock" id="kiosk-clock">${esc(fmtTime(Date.now()))}</div>
          <div class="faint small">${period ? esc(period.label) : "Zwischen den Stunden"}${schedule.current_break ? ` · ${esc(schedule.current_break.label)}` : ""}</div></div>
        <div class="row" style="gap:8px">
          <button class="btn btn--soft btn--lg" id="kiosk-lock">${icon("lock", 18)} Sperren</button>
          <a class="btn btn--lg" href="#/dashboard" id="kiosk-exit">${icon("x", 18)} Beenden</a>
        </div>
      </header>

      <div class="kiosk-grid">
        <section class="kiosk-scan">
          <div class="kiosk-scan-title">${icon("scan", 26)} Gerät scannen</div>
          <div class="kiosk-scan-sub">Barcode, NFC-Tag oder Inventarnummer – nach dem Scannen Enter drücken.</div>
          <input class="kiosk-input" id="kiosk-scan-input" autocomplete="off" placeholder="Hier scannen…" />
          <div class="kiosk-break ${schedule.pickup_in_breaks_only && !schedule.current_break ? "kiosk-break--closed" : ""}">
            ${schedule.pickup_in_breaks_only ? schedule.current_break ? `${icon("check", 18)} Übergabe offen · ${esc(schedule.current_break.label)}` : `${icon("clock", 18)} Übergabe nur in Pausen` : `${icon("check", 18)} Übergabe möglich`}
          </div>
          <div id="kiosk-result" class="kiosk-result"><div class="kiosk-hint">${icon("box", 30)}<p>Scannen Sie ein Gerät, um es auszugeben oder zurückzunehmen.</p></div></div>
          <div class="kiosk-batch" style="margin-top:18px;border-top:1px solid var(--border);padding-top:16px">
            <div class="row between"><div><div style="font-weight:650">Sammelausleihe</div><div class="faint tiny">Karte scannen → Geräte scannen → abschließen</div></div><span class="chip">Schnellmodus</span></div>
            <div id="kiosk-batch-body" class="mt-2"></div>
          </div>
        </section>

        <section class="kiosk-queue">
          <div class="kiosk-panel">
            <div class="kiosk-panel-head">${icon("box", 18)} Abholungen <span>${queue.pickups?.length || 0}</span></div>
            <div class="kiosk-list">${(queue.pickups || []).length ? queue.pickups.slice(0, 8).map((loan) => `<button class="kiosk-row" data-pickup="${esc(loan.id)}">
                  <div class="grow"><b>${esc(loan.teacher_name || "")}</b><div class="faint tiny">${esc(loan.item_names || "")}</div>
                    <div class="faint tiny">${esc(fmtTime(loan.starts_at))} → ${esc(fmtTime(loan.due_at))} · ${esc(loan.room_name || "")}</div></div>
                  ${icon("chevron-right", 18)}</button>`).join("") : `<div class="kiosk-empty">Keine Abholungen offen</div>`}</div>
          </div>
          <div class="kiosk-panel">
            <div class="kiosk-panel-head">${icon("refresh", 18)} Rückgaben <span>${queue.returns?.length || 0}</span></div>
            <div class="kiosk-list">${(queue.returns || []).length ? queue.returns.slice(0, 8).map((loan) => `<button class="kiosk-row" data-return="${esc(loan.id)}">
                  <div class="grow"><b>${esc(loan.teacher_name || "")}</b><div class="faint tiny">${esc(loan.item_names || "")}</div>
                    <div class="faint tiny ${loan.status === "overdue" ? "danger-text" : ""}">fällig ${esc(fmtTime(loan.due_at))}${loan.status === "overdue" ? ` · überfällig ${esc(timeAgo(loan.due_at))}` : ""}</div></div>
                  ${icon("chevron-right", 18)}</button>`).join("") : `<div class="kiosk-empty">Nichts zurückzugeben</div>`}</div>
          </div>
          <div class="kiosk-panel">
            <div class="kiosk-panel-head">${icon("send", 18)} Anfragen <span>${queue.pending?.length || 0}</span></div>
            <div class="kiosk-list">${(queue.pending || []).length ? queue.pending.slice(0, 6).map((loan) => `<button class="kiosk-row" data-request="${esc(loan.id)}">
                  <div class="grow"><b>${esc(loan.teacher_name || "")}</b><div class="faint tiny">${esc(loan.item_names || "")}</div></div>
                  <span class="badge badge--warn">Prüfen</span></button>`).join("") : `<div class="kiosk-empty">Keine wartenden Anfragen</div>`}</div>
          </div>
        </section>
      </div>

      <div class="kiosk-lock" id="kiosk-lock-screen" hidden>
        <div class="kiosk-lock-box">
          <div class="brand-mark" style="margin:0 auto 12px">TEC</div>
          <h2>Station gesperrt</h2>
          <p class="faint">Passwort eingeben, um fortzufahren. Fingerabdrücke des Ausleihteams können über die normale Anmeldung genutzt werden.</p>
          <input class="input input--lg" type="password" id="kiosk-unlock-password" placeholder="Passwort" autocomplete="current-password" />
          <input class="input input--lg mono twofactor-code-input hidden" id="kiosk-unlock-code" placeholder="Sicherheitscode" inputmode="numeric" autocomplete="one-time-code" maxlength="20" />
          <div class="row mt-2" style="gap:8px"><button class="btn btn--lg grow" id="kiosk-unlock-cancel">Abbrechen</button>
            <button class="btn btn--primary btn--lg grow" id="kiosk-unlock">Entsperren</button></div>
          <div class="faint tiny mt-2" id="kiosk-unlock-error"></div>
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    const input = root.querySelector("#kiosk-scan-input");
    const result = root.querySelector("#kiosk-result");
    const batchBody = root.querySelector("#kiosk-batch-body");
    let batchUser = null;
    let batchItems = [];
    const lockScreen = root.querySelector("#kiosk-lock-screen");
    const idleMinutes = ctx.refs?.security?.kiosk_idle_minutes || 5;
    const clock = setInterval(() => {
      const el = root.querySelector("#kiosk-clock");
      if (el)
        el.textContent = fmtTime(Date.now());
    }, 1e4);
    let unlockChallenge = "";
    const showLock = () => {
      lockScreen.hidden = false;
      unlockChallenge = "";
      const code = root.querySelector("#kiosk-unlock-code");
      if (code) {
        code.value = "";
        code.classList.add("hidden");
      }
      root.querySelector("#kiosk-unlock-password")?.focus();
    };
    const hideLock = () => {
      lockScreen.hidden = true;
      unlockChallenge = "";
      for (const id of ["#kiosk-unlock-password", "#kiosk-unlock-code"]) {
        const field = root.querySelector(id);
        if (field) field.value = "";
      }
      root.querySelector("#kiosk-unlock-code")?.classList.add("hidden");
      root.querySelector("#kiosk-unlock-error").textContent = "";
      input?.focus();
    };
    let timer = null;
    const resetIdle = () => {
      clearTimeout(timer);
      if (!lockScreen.hidden)
        return;
      timer = setTimeout(showLock, idleMinutes * 60000);
    };
    ["pointerdown", "keydown", "touchstart"].forEach((evt) => root.addEventListener(evt, resetIdle, { passive: true }));
    resetIdle();
    root.querySelector("#kiosk-lock")?.addEventListener("click", showLock);
    root.querySelector("#kiosk-unlock-cancel")?.addEventListener("click", hideLock);
    const unlock = async () => {
      const password = root.querySelector("#kiosk-unlock-password").value;
      const codeField = root.querySelector("#kiosk-unlock-code");
      const code = codeField?.value.trim() || "";
      if (unlockChallenge) {
        if (!code) {
          codeField?.focus();
          return;
        }
        try {
          await api.post("/api/auth/2fa/login", { challenge_token: unlockChallenge, code }, { suppressAuthEvent: true });
          hideLock();
          toast("Station entsperrt");
        } catch (err) {
          root.querySelector("#kiosk-unlock-error").textContent = err.message;
        }
        return;
      }
      if (!password)
        return;
      try {
        const result = await api.post("/api/auth/login", { username: ctx.user?.username, password });
        if (result?.requires_2fa) {
          unlockChallenge = result.challenge_token || "";
          root.querySelector("#kiosk-unlock-error").textContent = "Sicherheitscode aus der Authenticator-App eingeben.";
          codeField?.classList.remove("hidden");
          codeField?.focus();
          return;
        }
        hideLock();
        toast("Station entsperrt");
      } catch (err) {
        root.querySelector("#kiosk-unlock-error").textContent = err.message;
      }
    };
    root.querySelector("#kiosk-unlock")?.addEventListener("click", unlock);
    for (const id of ["#kiosk-unlock-password", "#kiosk-unlock-code"]) {
      root.querySelector(id)?.addEventListener("keydown", (event) => {
        if (event.key === "Enter")
          unlock();
      });
    }
    const handleScan = async () => {
      const code = input.value.trim();
      if (!code)
        return;
      input.value = "";
      result.innerHTML = `<div class="skeleton skeleton-line" style="height:120px"></div>`;
      try {
        const scan = await api.get("/api/lending/scan", { code });
        const item = scan.item;
        const actions = `${scan.active_loan ? `<button class="btn btn--lg btn--primary" data-act-return="${esc(scan.active_loan.id)}">${icon("refresh", 20)} Zurücknehmen</button>` : ""}
          ${!scan.active_loan && scan.reserved_for ? `<button class="btn btn--lg btn--primary" data-act-issue="${esc(scan.reserved_for.id)}">${icon("fingerprint", 20)} ${esc(scan.reserved_for.code)} ausgeben</button>` : ""}
          ${!scan.active_loan && !scan.reserved_for && item.status === "available" ? `<button class="btn btn--lg btn--primary" data-act-lend="${esc(item.id)}">${icon("arrow-right", 20)} Jetzt ausleihen</button>` : ""}
          ${ctx.has("inventory.view") ? `<a class="btn btn--lg" href="#/inventory/${esc(item.id)}">${icon("box", 18)} Details</a>` : ""}`;
        scanFeedback(true, `${item.name} · ${item.inv_no}`);
        result.innerHTML = scanResultCard(item, { activeLoan: scan.active_loan, reservedFor: scan.reserved_for, storage: item.storage, actions });
        result.querySelector("[data-act-return]")?.addEventListener("click", (event) => openReturnLoan(event.currentTarget.getAttribute("data-act-return"), ctx));
        result.querySelector("[data-act-issue]")?.addEventListener("click", (event) => openIssueLoan(event.currentTarget.getAttribute("data-act-issue"), ctx));
        result.querySelector("[data-act-lend]")?.addEventListener("click", () => quickLend(item, ctx));
        input.focus();
      } catch (err) {
        scanFeedback(false, "Kein Gerät gefunden");
        result.innerHTML = `<div class="note note--danger">${icon("alert", 18)}<div>${esc(err.message)}</div></div>`;
        input.focus();
      }
    };
    const renderBatch = () => {
      if (!batchBody)
        return;
      if (!batchUser) {
        batchBody.innerHTML = `<input class="kiosk-input" id="kiosk-card-input" autocomplete="off" placeholder="Benutzerkarte oder Benutzername scannen…" />
          <div class="scanner-hint"><span>Ausweiskarte, Benutzername oder E-Mail</span><span>Danach mehrere Geräte scannen</span></div>`;
        const cardInput = batchBody.querySelector("#kiosk-card-input");
        cardInput?.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            scanCard(cardInput.value.trim());
          }
        });
        return;
      }
      batchBody.innerHTML = `<div class="note note--ok">${icon("users", 16)}<div><b>${esc(batchUser.display_name)}</b> · ${esc(batchUser.class_code || batchUser.username)}${batchUser.role === "student" ? " · Schüler/in" : batchUser.role === "teacher" ? " · Lehrkraft" : ""}</div></div>
        <div class="row mt-2" style="gap:8px"><input class="input input--lg grow" id="kiosk-batch-item" autocomplete="off" placeholder="Gerät scannen…" /><button class="btn btn--lg btn--ghost" id="kiosk-batch-reset" title="Andere Person">${icon("refresh", 18)}</button></div>
        <div class="col mt-2" style="gap:6px" id="kiosk-batch-items">${batchItems.length ? batchItems.map((item) => `<div class="row between" style="border:1px solid var(--border);border-radius:8px;padding:8px 10px"><div><b class="small">${esc(item.name)}</b><div class="faint tiny mono">${esc(item.inv_no)}</div></div><button class="btn btn--sm btn--ghost" data-batch-remove="${esc(item.id)}">${icon("x", 14)}</button></div>`).join("") : `<div class="faint small">Noch keine Geräte gescannt.</div>`}</div>
        <div class="row between mt-2"><button class="btn btn--lg btn--primary" id="kiosk-batch-done" ${batchItems.length ? "" : "disabled"}>${icon("check", 18)} ${batchItems.length === 1 ? "1 Gerät ausgeben" : `${batchItems.length} Geräte ausgeben`}</button><span class="faint tiny">Max. ${ctx.refs?.lending?.max_items_per_request || 50}</span></div>
        ${(batchUser._active_loans || []).length ? `<div class="divider"></div><div class="section-title">Offene Rückgaben</div><div class="col" style="gap:6px">${batchUser._active_loans.map((loan) => `<button class="btn btn--soft" data-batch-return="${esc(loan.id)}" style="justify-content:space-between"><span>${esc(loan.code)} · ${esc(loan.item_names || "")}</span><span class="chip">${esc(fmtTime(loan.due_at))}</span></button>`).join("")}</div>` : ""}`;
      const itemInput = batchBody.querySelector("#kiosk-batch-item");
      itemInput?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          addBatchItem(itemInput.value.trim());
        }
      });
      batchBody.querySelector("#kiosk-batch-reset")?.addEventListener("click", () => {
        batchUser = null;
        batchItems = [];
        renderBatch();
      });
      batchBody.querySelectorAll("[data-batch-remove]").forEach((button) => button.addEventListener("click", () => {
        batchItems = batchItems.filter((item) => item.id !== button.getAttribute("data-batch-remove"));
        renderBatch();
      }));
      batchBody.querySelectorAll("[data-batch-return]").forEach((button) => button.addEventListener("click", () => openReturnLoan(button.getAttribute("data-batch-return"), ctx)));
      batchBody.querySelector("#kiosk-batch-done")?.addEventListener("click", () => openBatchLend(batchUser, batchItems, ctx));
      setTimeout(() => itemInput?.focus(), 80);
    };
    const scanCard = async (code) => {
      if (!code)
        return;
      try {
        const data = await api.get("/api/lending/scan-user", { code });
        batchUser = { ...data.user, _active_loans: data.active_loans || [] };
        batchItems = [];
        scanFeedback(true, `${batchUser.display_name} erkannt`);
        renderBatch();
        toast(`${batchUser.display_name} erkannt`);
      } catch (err) {
        scanFeedback(false, "Karte nicht erkannt");
        toast(err.message, "error");
      }
    };
    const addBatchItem = async (code) => {
      if (!code)
        return;
      try {
        const scan = await api.get("/api/lending/scan", { code });
        const item = scan.item;
        if (batchItems.some((entry) => entry.id === item.id))
          throw new Error(`${item.name} ist bereits in dieser Ausleihe.`);
        if (scan.active_loan)
          throw new Error(`${item.name} ist bereits an ${scan.active_loan.teacher_name} ausgeliehen.`);
        if (scan.reserved_for)
          throw new Error(`${item.name} ist für ${scan.reserved_for.teacher_name} reserviert (${scan.reserved_for.code}).`);
        if (!audienceAllowed(item, batchUser.role))
          throw new Error(`${item.name} ist nicht für ${batchUser.role === "student" ? "Schüler/innen" : "diese Rolle"} freigegeben.`);
        if (item.status !== "available")
          throw new Error(`${item.name} ist nicht verfügbar (${item.status}).`);
        batchItems.push(item);
        scanFeedback(true, `${item.name} hinzugefügt`);
        renderBatch();
        toast(`${item.name} hinzugefügt`);
      } catch (err) {
        scanFeedback(false, "Scan nicht möglich", { toastKind: "error" });
        toast(err.message, "error");
      }
    };
    renderBatch();
    input?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        handleScan();
      }
    });
    root.querySelectorAll("[data-pickup]").forEach((button) => button.addEventListener("click", () => openIssueLoan(button.getAttribute("data-pickup"), ctx)));
    root.querySelectorAll("[data-return]").forEach((button) => button.addEventListener("click", () => openReturnLoan(button.getAttribute("data-return"), ctx)));
    root.querySelectorAll("[data-request]").forEach((button) => button.addEventListener("click", () => location.hash = `#/loans/${button.getAttribute("data-request")}`));
    setTimeout(() => input?.focus(), 200);
    return () => clearInterval(clock);
  }
});

export { quickLend };
