import { api } from "./api.js";
import { router } from "./router.js";
import { badgeClass } from "./app-nav.js";

export function timeAgoShort(ts) {
  const diff = Date.now() - ts;
  if (diff < 60000)
    return "jetzt";
  if (diff < 3600000)
    return `${Math.round(diff / 60000)} Min.`;
  if (diff < 86400000)
    return `${Math.round(diff / 3600000)} Std.`;
  return `${Math.round(diff / 86400000)} Tg.`;
}

export function createRealtimeController({ state }) {
  let pluginReloadTimer = null;
  async function refreshBadges() {
    try {
      const badges = await api.get("/api/badges");
      state.badges = badges;
      document.querySelectorAll("[data-badge]").forEach((el) => {
        const key = el.getAttribute("data-badge");
        const value = badges[key] || 0;
        el.textContent = value > 99 ? "99+" : value;
        el.classList.toggle("hidden", !value);
        el.classList.toggle("nav-badge--hot", key === "overdue" || key === "insights");
        el.classList.toggle("nav-badge--warn", key === "loans_pending" || key === "prints_queue" || key === "my_tasks");
      });
      document.getElementById("notif-dot")?.classList.toggle("hidden", !badges.notifications);
      const period = state.me?.schedule?.current_period;
      const sidebarPeriod = document.getElementById("sidebar-period");
      if (sidebarPeriod)
        sidebarPeriod.textContent = period?.label || "Außerhalb des Unterrichts";
    } catch {}
  }

  function connectRealtime() {
    if (state.ws && state.ws.readyState <= 1)
      return;
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    let socket;
    try {
      socket = new WebSocket(`${protocol}://${location.host}/ws`);
    } catch {
      return;
    }
    state.ws = socket;
    socket.addEventListener("open", () => {
      state.wsRetry = 0;
    });
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.type === "data:changed") {
        if (message.payload?.resource === "plugins") {
          // Reloading re-runs plugin registration cleanly: pages, navigation
          // and client modules always match the server's current plugin set.
          clearTimeout(pluginReloadTimer);
          pluginReloadTimer = setTimeout(() => location.reload(), 500);
          return;
        }
        refreshBadges();
        router.realtime(message.payload || {});
      } else if (message.type === "notification") {
        refreshBadges();
      }
    });
    socket.addEventListener("close", () => {
      state.ws = null;
      state.wsRetry = Math.min(state.wsRetry + 1, 6);
      setTimeout(connectRealtime, Math.min(30000, 1000 * 2 ** state.wsRetry));
    });
    socket.addEventListener("error", () => socket.close());
  }

  setInterval(() => {
    if (state.ws?.readyState === WebSocket.OPEN)
      state.ws.send("ping");
  }, 45000);

  return { refreshBadges, connectRealtime };
}
