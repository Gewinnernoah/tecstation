import { api } from "./api.js";
import { esc, fmtTime, icon, openModal, toast } from "./ui.js";

export function createSessionController({ state }) {
  async function logout() {
    try {
      await api.post("/api/auth/logout", {});
    } catch {}
    state.idle?.stop?.();
    location.replace("/");
  }

  function startIdleTimer() {
    stopIdleTimer();
    const idleMinutes = state.me?.user?.idle_minutes_effective;
    if (!idleMinutes)
      return;
    const idleMs = idleMinutes * 60000;
    let lastActivity = Date.now();
    let warningOpen = false;
    let warningModal = null;
    let deadlineText = null;
    const markActive = () => {
      lastActivity = Date.now();
      if (warningOpen && warningModal) {
        warningModal.close();
        warningOpen = false;
        warningModal = null;
      }
    };
    const activityEvents = ["pointerdown", "keydown", "wheel", "touchstart"];
    for (const eventName of activityEvents)
      window.addEventListener(eventName, markActive, { passive: true });
    const tick = async () => {
      const remaining = lastActivity + idleMs - Date.now();
      if (remaining <= 0) {
        stop();
        toast("Sie wurden wegen Inaktivität abgemeldet.", "warn");
        try {
          await api.post("/api/auth/logout", {});
        } catch {}
        location.replace("/");
        return;
      }
      if (remaining < 70000 && !warningOpen) {
        warningOpen = true;
        let seconds = Math.round(remaining / 1000);
        warningModal = openModal({
          title: "Sitzung läuft bald ab",
          size: "narrow",
          dismissable: false,
          body: `<p class="muted">Sie waren inaktiv. Zu Ihrer Sicherheit werden Sie abgemeldet in <b id="idle-count">${seconds}</b> Sekunden.</p>`,
          footer: `<button class="btn" id="idle-out">Jetzt abmelden</button><button class="btn btn--primary" id="idle-stay">${icon("refresh", 16)} Angemeldet bleiben</button>`,
          onMount: (modal, close) => {
            deadlineText = modal.querySelector("#idle-count");
            const interval = setInterval(() => {
              seconds -= 1;
              if (deadlineText && seconds >= 0)
                deadlineText.textContent = String(Math.max(0, seconds));
            }, 1000);
            modal.querySelector("#idle-stay").addEventListener("click", async () => {
              clearInterval(interval);
              await api.post("/api/auth/heartbeat", {});
              lastActivity = Date.now();
              warningOpen = false;
              warningModal = null;
              close();
            });
            modal.querySelector("#idle-out").addEventListener("click", () => {
              clearInterval(interval);
              close();
              logout();
            });
            modal.addEventListener("remove", () => clearInterval(interval));
            modal._idleInterval = interval;
          },
          onClose: () => {
            warningOpen = false;
            warningModal = null;
          }
        });
      }
    };
    const interval = setInterval(tick, 3000);
    const stop = () => {
      clearInterval(interval);
      for (const eventName of activityEvents)
        window.removeEventListener(eventName, markActive);
      if (warningModal?._idleInterval)
        clearInterval(warningModal._idleInterval);
    };
    state.idle = { stop, interval };
  }

  function stopIdleTimer() {
    state.idle?.stop?.();
    state.idle = null;
  }

  function startClock() {
    const render = () => {
      const el = document.getElementById("clock");
      if (!el)
        return;
      const now = new Date;
      const period = state.me?.schedule?.current_period;
      el.innerHTML = `<b>${fmtTime(now.getTime())}</b><span>${esc(new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "short" }).format(now))}${period ? ` · ${esc(period.label)}` : ""}</span>`;
    };
    render();
    setInterval(render, 15000);
  }

  return { startIdleTimer, stopIdleTimer, startClock, logout };
}
