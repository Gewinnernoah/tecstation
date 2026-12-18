import { api } from "./api.js";
import { router } from "./router.js";
import { icon, toast } from "./ui.js";

export function createConnectionController({ state, refreshBadges }) {
  function connectionDisplay() {
    const connection = state.connection || { state: "online" };
    if (connection.state === "online")
      return { state: "online", title: "Verbunden", detail: "Serververbindung aktiv.", retrying: false };
    const retrying = Boolean(connection.retrying);
    if (retrying)
      return { state: "retrying", title: "Verbindung wird wiederhergestellt…", detail: "Der Server antwortet nicht. Ein neuer Versuch läuft automatisch.", retrying: true };
    if (connection.state === "server-error")
      return { state: "server-error", title: "Server meldet einen Fehler", detail: `${connection.status ? `HTTP ${connection.status}. ` : ""}${connection.message || "Die Anfrage konnte nicht verarbeitet werden."}`.trim(), retrying: false };
    if (connection.reason === "browser")
      return { state: "offline", title: "Gerät offline", detail: "Prüfen Sie die Netzwerkverbindung. TEC Station verbindet sich automatisch wieder.", retrying: false };
    if (connection.reason === "timeout")
      return { state: "offline", title: "Server antwortet nicht", detail: connection.message || "Die Anfrage hat das Zeitlimit überschritten.", retrying: false };
    return { state: "offline", title: "Server nicht erreichbar", detail: connection.message || "TEC Station ist momentan nicht erreichbar.", retrying: false };
  }

  function renderConnectionStatus() {
    const display = connectionDisplay();
    const pill = document.getElementById("connection-status");
    if (pill) {
      pill.dataset.state = display.state;
      pill.title = `${display.title} ${display.detail}`.trim();
      const dot = document.getElementById("connection-dot");
      if (dot) dot.className = `traffic ${display.state === "online" ? "traffic--ok" : display.state === "retrying" ? "traffic--warn" : "traffic--crit"}`;
      const label = document.getElementById("connection-label");
      if (label) label.textContent = display.state === "online" ? "Verbunden" : display.state === "retrying" ? "Verbinde…" : display.state === "server-error" ? "Serverfehler" : "Offline";
    }
    const banner = document.getElementById("connection-banner");
    if (!banner)
      return;
    banner.classList.toggle("hidden", display.state === "online");
    banner.dataset.state = display.state;
    const title = document.getElementById("connection-banner-title");
    if (title) title.textContent = display.title;
    const detail = document.getElementById("connection-banner-detail");
    if (detail) detail.textContent = display.detail;
    const bannerIcon = document.getElementById("connection-banner-icon");
    if (bannerIcon) bannerIcon.innerHTML = icon(display.state === "retrying" ? "refresh" : display.state === "server-error" ? "alert" : "wifi", 17);
    const retry = document.getElementById("connection-retry");
    if (retry) retry.disabled = display.retrying;
  }

  function clearConnectionTimer() {
    if (state.connectionTimer)
      clearTimeout(state.connectionTimer);
    state.connectionTimer = null;
  }

  function scheduleConnectionProbe(delay = 10000) {
    if (!state.started || !navigator.onLine || state.connection.state === "online" || state.connectionTimer)
      return;
    state.connectionTimer = setTimeout(() => {
      state.connectionTimer = null;
      probeConnection();
    }, delay);
  }

  async function probeConnection({ manual = false } = {}) {
    clearConnectionTimer();
    if (!navigator.onLine) {
      state.connection = { state: "offline", retrying: false, reason: "browser", message: "Dieses Gerät ist offline." };
      renderConnectionStatus();
      return;
    }
    if (!state.started || (state.connection.state === "online" && !manual))
      return;
    const recovered = state.connection.state !== "online";
    try {
      await api.get("/api/health", undefined, { retries: 0, timeoutMs: 4000, statusEvent: false, suppressAuthEvent: true });
      state.connection = { state: "online", retrying: false };
      renderConnectionStatus();
      if (recovered)
        toast("Verbindung wiederhergestellt", "ok");
      refreshBadges();
      if (state.started && !document.querySelector(".modal-backdrop"))
        router.refresh({ soft: false });
    } catch (error) {
      if (!navigator.onLine) {
        state.connection = { state: "offline", retrying: false, reason: "browser", message: "Dieses Gerät ist offline." };
      } else if (error.status && error.status >= 500) {
        state.connection = { state: "server-error", retrying: false, status: error.status, message: error.message };
      } else {
        state.connection = { ...state.connection, state: "offline", retrying: false, reason: state.connection.reason || "network", message: error.message || "TEC Station ist momentan nicht erreichbar." };
      }
      renderConnectionStatus();
      scheduleConnectionProbe();
    }
  }

  function handleConnectionEvent(event) {
    const detail = event?.detail || {};
    state.connection = {
      state: detail.state === "online" ? "online" : detail.state || "offline",
      retrying: Boolean(detail.retrying),
      reason: detail.reason || "",
      status: detail.status,
      message: detail.message || ""
    };
    renderConnectionStatus();
    if (state.connection.state === "online")
      clearConnectionTimer();
    else
      scheduleConnectionProbe();
  }

  function initConnectionStatus() {
    if (state.connectionStarted)
      return;
    state.connectionStarted = true;
    window.addEventListener("tec:connection", handleConnectionEvent);
    window.addEventListener("offline", () => {
      clearConnectionTimer();
      state.connection = { state: "offline", retrying: false, reason: "browser", message: "Dieses Gerät ist offline." };
      renderConnectionStatus();
    });
    window.addEventListener("online", () => {
      if (state.connection.state === "online")
        return;
      state.connection = { state: "offline", retrying: true, reason: "network", message: "Verbindung wird geprüft…" };
      renderConnectionStatus();
      probeConnection();
    });
    renderConnectionStatus();
  }

  return {
    connectionDisplay,
    renderConnectionStatus,
    clearConnectionTimer,
    scheduleConnectionProbe,
    probeConnection,
    handleConnectionEvent,
    initConnectionStatus
  };
}
