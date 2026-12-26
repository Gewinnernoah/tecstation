import { api } from "../api.js";
import { page } from "../router.js";
import { exitKiosk, readKioskLocked, setKioskLocked } from "../kiosk-window.js";
import { closeAllModals, comboboxHtml, esc, fmtTime, icon, itemStatusBadge, openModal, scanFeedback, timeAgo, toast, validateCombobox, withBusy } from "../ui.js";
import { bindScanNameSearch, loanDetailsHtml, openIssueLoan, openLoanDetails, openReturnLoan, printLoanReceipt, roomComboboxHtml, scanResultCard, scanSuggestionHtml, toastLoanDetails } from "./shared.js";
import { brandMarkHtml } from "../../../shared/branding.js";
import { cameraActiveHtml, cameraButtonHtml, cameraErrorHtml, cameraPanelHtml, createCameraScanner } from "../camera-scan.js";

const KIOSK_LOAN_OPTIONS = { printReceipt: true, reopenDetails: true };
const LAST_COMPLETED_KEY = "tec-kiosk-last-completed:";
let lastCompletedMemory = null;
let kioskLocked = readKioskLocked();
let activeKioskCamera = null;

function normalizeLastCompleted(value) {
  if (!value || typeof value !== "object" || typeof value.id !== "string" || !value.id)
    return null;
  return {
    id: value.id,
    code: typeof value.code === "string" ? value.code : "",
    kind: value.kind === "return" ? "return" : "issue",
    at: Number(value.at) || null
  };
}
function lastCompletedStorageKey(userId) {
  return `${LAST_COMPLETED_KEY}${userId || "unknown"}`;
}
function readLastCompleted(userId) {
  const key = lastCompletedStorageKey(userId);
  try {
    if (typeof localStorage !== "undefined") {
      const parsed = normalizeLastCompleted(JSON.parse(localStorage.getItem(key) || "null"));
      if (parsed)
        return parsed;
    }
  } catch {}
  if (lastCompletedMemory && lastCompletedMemory.key === key)
    return lastCompletedMemory.value;
  return null;
}
function rememberCompletedLoan(userId, kind, loan) {
  if (!loan?.id)
    return null;
  const value = normalizeLastCompleted({ id: String(loan.id), code: loan.code ? String(loan.code) : "", kind, at: Date.now() });
  if (!value)
    return null;
  const key = lastCompletedStorageKey(userId);
  lastCompletedMemory = { key, value };
  try {
    if (typeof localStorage !== "undefined")
      localStorage.setItem(key, JSON.stringify(value));
  } catch {}
  return value;
}
function kioskIssueLoan(loanId, ctx) {
  return openIssueLoan(loanId, ctx, (loan) => {
    rememberCompletedLoan(ctx.user?.id, "issue", loan || { id: loanId });
  }, KIOSK_LOAN_OPTIONS);
}
function kioskReturnLoan(loanId, ctx) {
  return openReturnLoan(loanId, ctx, (loan) => {
    rememberCompletedLoan(ctx.user?.id, "return", loan || { id: loanId });
  }, KIOSK_LOAN_OPTIONS);
}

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
        <div class="field span-2"><label for="batch-room-search">Raum</label>${roomComboboxHtml({ id: "batch-room", name: "room_id", allowEmpty: true, rooms })}</div>
        <div class="field span-2"><label>Zweck</label><input class="input" name="purpose" placeholder="z. B. Laptopwagen für 8b" /></div>
      </form>
      <div class="note note--info mt-2">${icon("clock", 15)}<div><b>Rückgabe automatisch:</b> Ende der nächsten großen Pause, sonst am darauffolgenden Tag.</div></div>
      <div class="note note--ok mt-2">${icon("fingerprint", 15)}<div>Eine Unterschrift bestätigt die gesamte Ausleihe. Sie wird nicht gespeichert; das Personal wird automatisch zugeordnet.</div></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="batch-lend-go">${icon("arrow-right", 16)} Ausleihe abschließen</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#batch-lend-go").addEventListener("click", async (event) => {
        const form = modal.querySelector("#batch-lend");
        if (!validateCombobox(modal, "batch-room", { allowEmpty: true })) return;
        if (!form.reportValidity())
          return;
        await withBusy(event.currentTarget, async () => {
          try {
            const result = await api.post("/api/lending/loans", {
              items: items.map((item) => item.id),
              teacher_id: user.id,
              room_id: form.room_id.value || null,
              starts_at: Date.now(),
              purpose: form.purpose.value.trim(),
              auto_approve: true
            });
            close();
            if (result.loan.status === "requested") {
              toastLoanDetails("Anfrage wartet auf Freigabe.", result.loan.id, "warn");
              ctx.refresh();
              return;
            }
            kioskIssueLoan(result.loan.id, ctx);
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
}

function quickLend(item, ctx) {
  const peopleOptions = (ctx.refs?.users || [])
    .filter((user) => ["teacher", "staff", "student"].includes(user.role))
    .map((user) => ({
      id: user.id,
      label: user.display_name,
      sub: [user.username ? `@${user.username}` : "", user.class_code || user.subject || ""].filter(Boolean).join(" · "),
      keywords: `${user.username || ""} ${user.role || ""} ${user.subject || ""} ${user.class_code || ""}`
    }));
  openModal({
    title: `Ausgeben · ${item.name}`,
    size: "wide",
    body: `<div class="row mb-2">${itemStatusBadge(item.status)}<b>${esc(item.inv_no)}</b></div>
      <div class="form-grid">
        <div class="field span-2"><label for="kiosk-teacher-search">Lehrkraft</label>${comboboxHtml({ id: "kiosk-teacher", options: peopleOptions, placeholder: "Name eintippen und aus Treffern wählen …", emptyHint: "Bitte Namen eingeben, um passende Personen zu sehen." })}</div>
        <div class="field"><label for="kiosk-room-search">Raum</label>${roomComboboxHtml({ id: "kiosk-room", allowEmpty: true, rooms: ctx.refs?.rooms || [] })}</div>
        <div class="field span-all"><label>Zweck</label><input class="input" id="kiosk-purpose" placeholder="optional" /></div>
      </div>
      <div class="note note--info mt-2">${icon("clock", 15)}<div><b>Rückgabe automatisch:</b> Ende der nächsten großen Pause, sonst am darauffolgenden Tag.</div></div>`,
    footer: `<button class="btn btn--lg" data-close>Abbrechen</button><button class="btn btn--primary btn--lg" id="kiosk-lend-go">${icon("arrow-right", 18)} Ausgeben & unterschreiben</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#kiosk-lend-go").addEventListener("click", async () => {
        if (!validateCombobox(modal, "kiosk-teacher")) return;
        if (!validateCombobox(modal, "kiosk-room", { allowEmpty: true })) return;
        try {
          const result = await api.post("/api/lending/loans", {
            items: [item.id],
            teacher_id: modal.querySelector("#kiosk-teacher").value,
            room_id: modal.querySelector("#kiosk-room").value || null,
            starts_at: Date.now(),
            purpose: modal.querySelector("#kiosk-purpose").value.trim(),
            auto_approve: true
          });
          close();
          if (result.loan.status === "requested") {
            toastLoanDetails("Anfrage wartet auf Freigabe.", result.loan.id, "warn");
            ctx.refresh();
            return;
          }
          kioskIssueLoan(result.loan.id, ctx);
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}
async function openKioskRequest(loanId, ctx) {
  let detail;
  try {
    detail = await api.get(`/api/lending/loans/${loanId}`);
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const loan = detail?.loan;
  if (!loan) {
    toast("Anfrage nicht gefunden.", "error");
    return;
  }
  const canApprove = ctx.has("lending.approve");
  openModal({
    title: `Anfrage ${loan.code || ""}`.trim(),
    size: "wide",
    body: `${loanDetailsHtml(loan)}
      ${canApprove ? `<div class="field mt-3"><label for="kiosk-request-reason">Grund für Ablehnung <span class="faint tiny">(nur bei Ablehnung nötig)</span></label>
        <input class="input" id="kiosk-request-reason" autocomplete="off" placeholder="z. B. Gerät ist in diesem Zeitraum belegt" /></div>` : ""}`,
    footer: `<button class="btn" data-close>Schließen</button>${canApprove ? `<button class="btn btn--danger" id="kiosk-request-reject" type="button">Ablehnen</button><button class="btn btn--primary" id="kiosk-request-approve" type="button">${icon("check", 16)} Genehmigen</button>` : ""}`,
    onMount: (modal, close) => {
      modal.querySelector("#kiosk-request-approve")?.addEventListener("click", async (event) => {
        await withBusy(event.currentTarget, async () => {
          try {
            await api.post(`/api/lending/loans/${loan.id}/approve`, {});
            close();
            toast("Anfrage genehmigt – bereit zur Übergabe");
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
      modal.querySelector("#kiosk-request-reject")?.addEventListener("click", async (event) => {
        const reasonField = modal.querySelector("#kiosk-request-reason");
        const reason = reasonField?.value.trim() || "";
        if (!reason) {
          toast("Bitte einen Grund für die Ablehnung eingeben.", "warn");
          reasonField?.focus();
          return;
        }
        await withBusy(event.currentTarget, async () => {
          try {
            await api.post(`/api/lending/loans/${loan.id}/reject`, { reason });
            close();
            toast("Anfrage abgelehnt");
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
}
page("/kiosk", {
  permissions: ["kiosk.use", "lending.process"],
  title: "Ausleihkiosk",
  fullscreen: true,
  refreshOn: ["loans", "inventory", "settings"],
  shouldSkipAutoRefresh: () => Boolean(activeKioskCamera?.isActive()),
  async load(ctx) {
    const [queue, today] = await Promise.all([api.get("/api/lending/queue"), api.get("/api/lending/today")]);
    return { queue, today, last_completed: readLastCompleted(ctx?.user?.id) };
  },
  render(data, ctx) {
    const queue = data.queue || {};
    const schedule = data.today?.schedule || queue.breaks || {};
    const period = schedule.current_period;
    const branding = ctx.refs?.branding || {};
    const last = data.last_completed ?? readLastCompleted(ctx?.user?.id);
    const canReviewRequests = ctx.has("lending.request") && ctx.has("lending.view_all");
    return `<div class="kiosk" id="kiosk">
      <header class="kiosk-head"${kioskLocked ? " inert" : ""}>
        <div class="kiosk-brand">${brandMarkHtml(branding, ctx.refs?.school)}<div><div class="kiosk-title">Ausleihtheke</div>
          <div class="faint small">${esc(ctx.schoolName())} · <span id="kiosk-current-user">${esc(ctx.user?.display_name || "")}</span></div></div></div>
        <div class="kiosk-now"><div class="kiosk-clock" id="kiosk-clock">${esc(fmtTime(Date.now()))}</div>
          <div class="faint small">${period ? esc(period.label) : "Zwischen den Stunden"}${schedule.current_break ? ` · ${esc(schedule.current_break.label)}` : ""}</div></div>
        <div class="row kiosk-head-actions" style="gap:8px">
          <button class="btn btn--soft btn--lg" id="kiosk-fullscreen" type="button">${icon("monitor", 18)} Vollbild</button>
          <button class="btn btn--soft btn--lg" id="kiosk-lock" type="button">${icon("lock", 18)} Sperren</button>
          <button class="btn btn--lg" id="kiosk-exit" type="button">${icon("x", 18)} Beenden</button>
        </div>
      </header>

      <div class="kiosk-grid"${kioskLocked ? " inert" : ""}>
        <section class="kiosk-scan">
          <div class="kiosk-scan-title">${icon("scan", 26)} Gerät scannen</div>
          <div class="kiosk-scan-sub">Barcode, NFC-Tag, Inventarnummer oder Gerätename – nach dem Scannen Enter drücken. Auf Tablet und Handy auch per Kamera.</div>
          <input class="kiosk-input" id="kiosk-scan-input" autocomplete="off" placeholder="Hier scannen oder Gerätenamen eingeben…" />
          <div id="kiosk-scan-suggestions" class="mt-1"></div>
          <div class="row mt-2" style="gap:8px">${cameraButtonHtml({ id: "kiosk-camera-btn", className: "btn btn--soft btn--lg" })}</div>
          <div id="kiosk-camera-status" class="mt-2" role="status" aria-live="polite"></div>
          ${cameraPanelHtml({ wrapId: "kiosk-camera-wrap", videoId: "kiosk-camera", stopId: "kiosk-camera-stop", maxHeight: "32vh" })}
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
          ${last ? `<div class="kiosk-panel kiosk-last" id="kiosk-last-completed">
            <div class="kiosk-panel-head">${icon("history", 18)} Letzter Vorgang <span>${esc(last.kind === "return" ? "Rückgabe" : "Ausgabe")}</span></div>
            <div class="kiosk-last-body">
              <div class="grow"><b class="mono">${esc(last.code || "Ausleihe")}</b>
                <div class="faint tiny">${last.kind === "return" ? "Rückgabe abgeschlossen" : "Ausgabe abgeschlossen"}${last.at ? ` · ${esc(fmtTime(last.at))}` : ""}</div></div>
              <div class="row" style="gap:8px;flex-wrap:wrap">
                <button class="btn btn--soft" id="kiosk-last-details" type="button">${icon("eye", 16)} Details öffnen</button>
                <button class="btn btn--primary" id="kiosk-last-print" type="button">${icon("printer", 16)} Beleg drucken</button>
              </div>
            </div>
          </div>` : ""}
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
            <div class="kiosk-list">${(queue.pending || []).length ? queue.pending.slice(0, 6).map((loan) => canReviewRequests ? `<button class="kiosk-row" data-request="${esc(loan.id)}">
                  <div class="grow"><b>${esc(loan.teacher_name || "")}</b><div class="faint tiny">${esc(loan.item_names || "")}</div></div>
                  <span class="badge badge--warn">Prüfen</span></button>` : `<div class="kiosk-row" style="cursor:default">
                  <div class="grow"><b>${esc(loan.teacher_name || "")}</b><div class="faint tiny">${esc(loan.item_names || "")}</div></div>
                  <span class="badge">Keine Freigabe</span></div>`).join("") : `<div class="kiosk-empty">Keine wartenden Anfragen</div>`}</div>
          </div>
        </section>
      </div>

      <div class="kiosk-lock" id="kiosk-lock-screen" role="dialog" aria-modal="true" aria-labelledby="kiosk-lock-title" ${kioskLocked ? "" : "hidden"}>
        <div class="kiosk-lock-box">
          <div style="display:flex;justify-content:center;margin-bottom:12px">${brandMarkHtml(branding, ctx.refs?.school)}</div>
          <h2 id="kiosk-lock-title">Station gesperrt</h2>
          <div class="kiosk-lock-user" id="kiosk-lock-user" aria-live="polite">
            <span class="faint tiny">Angemeldet als</span>
            <b id="kiosk-lock-name">${esc(ctx.user?.display_name || "Unbekannt")}</b>
            <span class="faint small mono" id="kiosk-lock-username">${esc(ctx.user?.username ? `@${ctx.user.username}` : "")}</span>
          </div>
          <p class="faint">Passwort für dieses Konto eingeben, um fortzufahren. Fingerabdrücke des Ausleihteams können über die normale Anmeldung genutzt werden.</p>
          <input class="input input--lg" type="password" id="kiosk-unlock-password" placeholder="Passwort" autocomplete="current-password" />
          <input class="input input--lg mono twofactor-code-input hidden" id="kiosk-unlock-code" placeholder="Sicherheitscode" inputmode="numeric" autocomplete="one-time-code" maxlength="20" />
          <div class="row mt-2" style="gap:8px"><button class="btn btn--lg grow" id="kiosk-unlock-logout" type="button">Abmelden</button>
            <button class="btn btn--primary btn--lg grow" id="kiosk-unlock" type="button">Entsperren</button></div>
          <div class="faint tiny mt-2" id="kiosk-unlock-error"></div>
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    const input = root.querySelector("#kiosk-scan-input");
    const result = root.querySelector("#kiosk-result");
    const batchBody = root.querySelector("#kiosk-batch-body");
    const kioskCameraStatus = root.querySelector("#kiosk-camera-status");
    let kioskCamera = null;
    const setCameraStatus = (html) => {
      if (kioskCameraStatus)
        kioskCameraStatus.innerHTML = html;
    };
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
    let currentUser = ctx.user || null;
    const applyLockUser = () => {
      const name = root.querySelector("#kiosk-lock-name");
      if (name) name.textContent = currentUser?.display_name || "Unbekannt";
      const username = root.querySelector("#kiosk-lock-username");
      if (username) username.textContent = currentUser?.username ? `@${currentUser.username}` : "";
      const headerUser = root.querySelector("#kiosk-current-user");
      if (headerUser) headerUser.textContent = currentUser?.display_name || "";
    };
    applyLockUser();
    let timer = null;
    let lockRequest = 0;
    const setBackgroundInert = (locked) => {
      for (const selector of [".kiosk-head", ".kiosk-grid"]) {
        const element = root.querySelector(selector);
        if (!element) continue;
        if (locked) element.setAttribute("inert", "");
        else element.removeAttribute("inert");
      }
      document.getElementById("toast-root")?.toggleAttribute("inert", locked);
    };
    const enableLockInput = (request) => {
      if (request !== lockRequest)
        return;
      const password = root.querySelector("#kiosk-unlock-password");
      if (password) {
        password.disabled = false;
        if (!lockScreen.hidden) password.focus();
      }
    };
    const showLock = () => {
      kioskLocked = setKioskLocked(true);
      clearTimeout(timer);
      closeAllModals();
      kioskCamera?.stop();
      setCameraStatus("");
      setBackgroundInert(true);
      const request = ++lockRequest;
      lockScreen.hidden = false;
      unlockChallenge = "";
      const code = root.querySelector("#kiosk-unlock-code");
      if (code) {
        code.value = "";
        code.classList.add("hidden");
      }
      const password = root.querySelector("#kiosk-unlock-password");
      if (password) {
        password.value = "";
        password.disabled = true;
      }
      const error = root.querySelector("#kiosk-unlock-error");
      if (error) error.textContent = "";
      applyLockUser();
      api.get("/api/auth/me", undefined, { suppressAuthEvent: true, retries: 0, timeoutMs: 4000 }).then((me) => {
        if (me?.user && request === lockRequest) {
          currentUser = me.user;
          applyLockUser();
        }
      }).catch(() => {}).finally(() => enableLockInput(request));
    };
    const hideLock = () => {
      kioskLocked = setKioskLocked(false);
      lockRequest += 1;
      lockScreen.hidden = true;
      setBackgroundInert(false);
      unlockChallenge = "";
      for (const id of ["#kiosk-unlock-password", "#kiosk-unlock-code"]) {
        const field = root.querySelector(id);
        if (field) field.value = "";
      }
      const password = root.querySelector("#kiosk-unlock-password");
      if (password) password.disabled = false;
      root.querySelector("#kiosk-unlock-code")?.classList.add("hidden");
      root.querySelector("#kiosk-unlock-error").textContent = "";
      input?.focus();
    };
    const resetIdle = () => {
      clearTimeout(timer);
      if (!lockScreen.hidden)
        return;
      timer = setTimeout(showLock, idleMinutes * 60000);
    };
    const activityEvents = ["pointerdown", "keydown", "touchstart"];
    activityEvents.forEach((evt) => document.addEventListener(evt, resetIdle, { passive: true }));
    const guardKeys = (event) => {
      if (!kioskLocked)
        return;
      const target = event.target;
      if (target && typeof target.closest === "function" && target.closest("#kiosk-lock-screen"))
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    document.addEventListener("keydown", guardKeys, true);
    const desktopKiosk = /(?:[?&])desktop=1(?:&|$)/.test(location.hash);
    const desktopFullscreen = /(?:[?&])fullscreen=1(?:&|$)/.test(location.hash);
    root.querySelector("#kiosk-lock")?.addEventListener("click", showLock);
    const logoutKiosk = async () => {
      kioskLocked = setKioskLocked(false);
      try {
        await api.post("/api/auth/logout", {});
      } catch {}
      location.replace("/");
    };
    root.querySelector("#kiosk-exit")?.addEventListener("click", () => {
      exitKiosk({ closeWindow: desktopKiosk, onBlocked: desktopFullscreen ? logoutKiosk : undefined });
    });
    root.querySelector("#kiosk-unlock-logout")?.addEventListener("click", logoutKiosk);
    const fullscreenButton = root.querySelector("#kiosk-fullscreen");
    const syncFullscreen = () => {
      if (!fullscreenButton) return;
      fullscreenButton.innerHTML = `${icon("monitor", 18)} ${document.fullscreenElement ? "Vollbild beenden" : "Vollbild"}`;
    };
    const toggleFullscreen = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        toast("Vollbild ist in diesem Fenster nicht verfügbar.", "warn");
      }
    };
    fullscreenButton?.addEventListener("click", toggleFullscreen);
    document.addEventListener("fullscreenchange", syncFullscreen);
    syncFullscreen();
    const unlock = async () => {
      const passwordInput = root.querySelector("#kiosk-unlock-password");
      if (passwordInput?.disabled)
        return;
      const password = passwordInput.value;
      const codeField = root.querySelector("#kiosk-unlock-code");
      const code = codeField?.value.trim() || "";
      if (unlockChallenge) {
        if (!code) {
          codeField?.focus();
          return;
        }
        try {
          const result = await api.post("/api/auth/2fa/login", { challenge_token: unlockChallenge, code }, { suppressAuthEvent: true });
          if (result?.user) {
            currentUser = result.user;
            applyLockUser();
          }
          hideLock();
          resetIdle();
          toast("Station entsperrt");
          ctx.refreshSession?.();
        } catch (err) {
          root.querySelector("#kiosk-unlock-error").textContent = err.message;
        }
        return;
      }
      if (!password)
        return;
      const username = currentUser?.username || ctx.user?.username || "";
      if (!username) {
        root.querySelector("#kiosk-unlock-error").textContent = "Keine Anmeldung gefunden. Bitte die Seite neu laden.";
        return;
      }
      try {
        const result = await api.post("/api/auth/login", { username, password }, { suppressAuthEvent: true });
        if (result?.requires_2fa) {
          unlockChallenge = result.challenge_token || "";
          root.querySelector("#kiosk-unlock-error").textContent = "Sicherheitscode aus der Authenticator-App eingeben.";
          codeField?.classList.remove("hidden");
          codeField?.focus();
          return;
        }
        if (result?.user) {
          currentUser = result.user;
          applyLockUser();
        }
        hideLock();
        resetIdle();
        toast("Station entsperrt");
        ctx.refreshSession?.();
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
    if (kioskLocked)
      showLock();
    else
      resetIdle();
    const handleScan = async (rawCode) => {
      const code = String(rawCode ?? input?.value ?? "").trim();
      if (!code)
        return;
      if (input) input.value = "";
      result.innerHTML = `<div class="skeleton skeleton-line" style="height:120px"></div>`;
      try {
        const scan = await api.get("/api/lending/scan", { code });
        if (!scan.item) {
          const matches = scan.matches || [];
          if (matches.length) {
            scanFeedback(false, "Gerät auswählen");
            result.innerHTML = `<div class="note note--info">${icon("search", 18)}<div>Kein exakter Treffer für „${esc(code)}“. Bitte das passende Gerät auswählen.</div></div>${scanSuggestionHtml(matches)}`;
            result.querySelectorAll("[data-scan-match]").forEach((button) =>
              button.addEventListener("click", () => handleScan(button.getAttribute("data-scan-match") || "")));
          } else {
            scanFeedback(false, "Kein Gerät gefunden");
            result.innerHTML = `<div class="note note--danger">${icon("alert", 18)}<div>Kein Gerät gefunden für „${esc(code)}“.</div></div>`;
          }
          input?.focus();
          return;
        }
        const item = scan.item;
        const actions = `${scan.active_loan ? `<button class="btn btn--lg btn--primary" data-act-return="${esc(scan.active_loan.id)}">${icon("refresh", 20)} Zurücknehmen</button>` : ""}
          ${!scan.active_loan && scan.reserved_for ? `<button class="btn btn--lg btn--primary" data-act-issue="${esc(scan.reserved_for.id)}">${icon("fingerprint", 20)} ${esc(scan.reserved_for.code)} ausgeben</button>` : ""}
          ${!scan.active_loan && !scan.reserved_for && item.status === "available" ? `<button class="btn btn--lg btn--primary" data-act-lend="${esc(item.id)}">${icon("arrow-right", 20)} Jetzt ausleihen</button>` : ""}
          ${ctx.has("inventory.view") && ctx.user?.role !== "teacher" ? `<a class="btn btn--lg" href="#/inventory/${esc(item.id)}">${icon("box", 18)} Details</a>` : ""}`;
        scanFeedback(true, `${item.name} · ${item.inv_no}`);
        result.innerHTML = scanResultCard(item, { activeLoan: scan.active_loan, reservedFor: scan.reserved_for, storage: item.storage, actions });
        result.querySelector("[data-act-return]")?.addEventListener("click", (event) => kioskReturnLoan(event.currentTarget.getAttribute("data-act-return"), ctx));
        result.querySelector("[data-act-issue]")?.addEventListener("click", (event) => kioskIssueLoan(event.currentTarget.getAttribute("data-act-issue"), ctx));
        result.querySelector("[data-act-lend]")?.addEventListener("click", () => quickLend(item, ctx));
        input?.focus();
      } catch (err) {
        scanFeedback(false, "Kein Gerät gefunden");
        result.innerHTML = `<div class="note note--danger">${icon("alert", 18)}<div>${esc(err.message)}</div></div>`;
        input?.focus();
      }
    };
    kioskCamera = createCameraScanner({
      video: root.querySelector("#kiosk-camera"),
      wrap: root.querySelector("#kiosk-camera-wrap"),
      button: root.querySelector("#kiosk-camera-btn"),
      stopButton: root.querySelector("#kiosk-camera-stop"),
      stopAfterScan: true,
      onCode: (code) => {
        setCameraStatus("");
        return handleScan(code);
      },
      onStart: () => setCameraStatus(cameraActiveHtml()),
      onStop: () => {
        setCameraStatus("");
        input?.focus();
      },
      onError: (message, { unsupported }) => {
        setCameraStatus(cameraErrorHtml(message, { unsupported }));
        toast(message, unsupported ? "warn" : "error");
      }
    });
    activeKioskCamera = kioskCamera;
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
        <div class="row mt-2" style="gap:8px"><input class="input input--lg grow" id="kiosk-batch-item" autocomplete="off" placeholder="Gerät scannen oder Namen eingeben…" /><button class="btn btn--lg btn--ghost" id="kiosk-batch-reset" title="Andere Person">${icon("refresh", 18)}</button></div>
        <div id="kiosk-batch-suggestions" class="mt-1"></div>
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
      bindScanNameSearch(itemInput, {
        container: batchBody.querySelector("#kiosk-batch-suggestions"),
        onPick: (value) => addBatchItem(value)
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
      batchBody.querySelectorAll("[data-batch-return]").forEach((button) => button.addEventListener("click", () => kioskReturnLoan(button.getAttribute("data-batch-return"), ctx)));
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
        if (!item) throw new Error(`Kein Gerät gefunden für „${code}“.`);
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
    bindScanNameSearch(input, {
      container: root.querySelector("#kiosk-scan-suggestions"),
      onPick: (value) => handleScan(value)
    });
    root.querySelectorAll("[data-pickup]").forEach((button) => button.addEventListener("click", () => kioskIssueLoan(button.getAttribute("data-pickup"), ctx)));
    root.querySelectorAll("[data-return]").forEach((button) => button.addEventListener("click", () => kioskReturnLoan(button.getAttribute("data-return"), ctx)));
    root.querySelectorAll("[data-request]").forEach((button) => button.addEventListener("click", () => openKioskRequest(button.getAttribute("data-request"), ctx)));
    root.querySelector("#kiosk-last-details")?.addEventListener("click", () => {
      const last = readLastCompleted(ctx?.user?.id);
      if (last?.id) openLoanDetails(last.id);
    });
    root.querySelector("#kiosk-last-print")?.addEventListener("click", () => {
      const last = readLastCompleted(ctx?.user?.id);
      if (last?.id) printLoanReceipt(last.id);
    });
    setTimeout(() => input?.focus(), 200);
    return () => {
      if (activeKioskCamera === kioskCamera)
        activeKioskCamera = null;
      kioskCamera?.destroy();
      kioskCamera = null;
      clearInterval(clock);
      clearTimeout(timer);
      activityEvents.forEach((evt) => document.removeEventListener(evt, resetIdle));
      document.removeEventListener("fullscreenchange", syncFullscreen);
      document.removeEventListener("keydown", guardKeys, true);
    };
  }
});

export { quickLend, readLastCompleted, rememberCompletedLoan };
