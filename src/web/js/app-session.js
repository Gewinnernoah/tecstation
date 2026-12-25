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
    let warning = null;
    let warningInterval = null;
    let deadlineText = null;
    const clearWarningInterval = () => {
      if (warningInterval) {
        clearInterval(warningInterval);
        warningInterval = null;
      }
    };
    const closeWarning = () => {
      clearWarningInterval();
      const current = warning;
      warning = null;
      warningOpen = false;
      deadlineText = null;
      try {
        current?.close?.();
      } catch {
        /* already closed */
      }
    };
    const heartbeat = async () => {
      try {
        await api.post("/api/auth/heartbeat", {});
      } catch {
        /* the unauthorized handler or the next tick reacts to an expired session */
      }
    };
    const markActive = (event) => {
      if (warningOpen) {
        const target = event?.target;
        // Pointer and key events inside the warning belong to its buttons.
        if (warning?.modal && target instanceof Node && warning.modal.contains(target))
          return;
        closeWarning();
        lastActivity = Date.now();
        void heartbeat();
        return;
      }
      lastActivity = Date.now();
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
        warning = openModal({
          title: "Sitzung läuft bald ab",
          size: "narrow",
          dismissable: false,
          body: `<p class="muted">Sie waren inaktiv. Zu Ihrer Sicherheit werden Sie abgemeldet in <b id="idle-count">${seconds}</b> Sekunden.</p>`,
          footer: `<button class="btn" id="idle-out">Jetzt abmelden</button><button class="btn btn--primary" id="idle-stay">${icon("refresh", 16)} Angemeldet bleiben</button>`,
          onMount: (modal, close) => {
            deadlineText = modal.querySelector("#idle-count");
            clearWarningInterval();
            warningInterval = setInterval(() => {
              seconds -= 1;
              if (deadlineText && seconds >= 0)
                deadlineText.textContent = String(Math.max(0, seconds));
            }, 1000);
            modal.querySelector("#idle-stay")?.addEventListener("click", async () => {
              await heartbeat();
              lastActivity = Date.now();
              close();
            });
            modal.querySelector("#idle-out")?.addEventListener("click", () => {
              close();
              void logout();
            });
          },
          onClose: () => {
            clearWarningInterval();
            warningOpen = false;
            warning = null;
            deadlineText = null;
          }
        });
      }
    };
    const interval = setInterval(tick, 3000);
    const stop = () => {
      clearInterval(interval);
      for (const eventName of activityEvents)
        window.removeEventListener(eventName, markActive);
      closeWarning();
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
