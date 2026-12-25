import { esc, icon } from "./ui.js";

const UNSUPPORTED_MESSAGE = "Kamera-Scan wird von diesem Browser nicht unterstützt. Bitte Handscanner oder manuelle Eingabe nutzen.";

/**
 * @param {{ id: string, label?: string, className?: string, size?: number }} options
 */
function cameraButtonHtml({ id, label = "Kamera", className = "btn btn--lg", size = 18 }) {
  return `<button class="${esc(className)}" type="button" id="${esc(id)}">${icon("camera", size)} ${esc(label)}</button>`;
}

/**
 * @param {{ wrapId: string, videoId: string, stopId: string, maxHeight?: string }} options
 */
function cameraPanelHtml({ wrapId, videoId, stopId, maxHeight = "46vh" }) {
  return `<div id="${esc(wrapId)}" class="mt-2" hidden>
    <video id="${esc(videoId)}" playsinline muted style="width:100%;max-height:${esc(maxHeight)};border-radius:12px;background:#000;object-fit:cover"></video>
    <div class="row between mt-1"><span class="hint">Code in den Kamerabereich halten. Der Scan startet automatisch.</span><button class="btn btn--sm" type="button" id="${esc(stopId)}">Kamera stoppen</button></div>
  </div>`;
}

function cameraActiveHtml() {
  return `<div class="note note--info">${icon("camera", 15)}<div>Kamera aktiv. Bitte einen Code in den Kamerabereich halten.</div></div>`;
}

/**
 * @param {string} message
 * @param {{ unsupported?: boolean }} [options]
 */
function cameraErrorHtml(message, { unsupported = false } = {}) {
  if (unsupported)
    return `<div class="note note--warn">${icon("camera", 15)}<div><b>Kamera-Scan wird von diesem Browser nicht unterstützt.</b> Bitte Handscanner oder manuelle Eingabe nutzen.</div></div>`;
  return `<div class="note note--danger">${icon("alert", 15)}<div>${esc(message)}</div></div>`;
}

/**
 * @typedef {object} CameraScannerOptions
 * @property {any} [video]
 * @property {any} [wrap]
 * @property {any} [button]
 * @property {any} [stopButton]
 * @property {(code: string) => any} [onCode]
 * @property {() => void} [onStart]
 * @property {() => void} [onStop]
 * @property {(message: string, info: { unsupported: boolean }) => void} [onError]
 * @property {number} [repeatDelayMs]
 * @property {number} [intervalMs]
 * @property {boolean} [stopAfterScan]
 */

/**
 * Shared camera scanner for mobile scan, kiosk and inventory audit.
 * Uses the browser's BarcodeDetector and rear camera. Each detected code is
 * passed to onCode. While a code stays in view, it is ignored until
 * repeatDelayMs has passed since the last scan.
 * @param {CameraScannerOptions} [options]
 */
function createCameraScanner({
  video,
  wrap,
  button,
  stopButton,
  onCode,
  onStart,
  onStop,
  onError,
  repeatDelayMs = 2500,
  intervalMs = 350,
  stopAfterScan = false
} = {}) {
  let stream = null;
  let detector = null;
  let active = false;
  let timer = null;
  let lastCode = "";
  let lastAt = 0;
  let generation = 0;

  const supported = () =>
    typeof window !== "undefined" &&
    "BarcodeDetector" in window &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function";

  const stop = () => {
    generation += 1;
    active = false;
    clearTimeout(timer);
    timer = null;
    detector = null;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
    }
    if (video) video.srcObject = null;
    if (wrap) wrap.hidden = true;
  };

  const loop = async () => {
    if (!active || !video || !detector) return;
    const run = generation;
    try {
      if (video.readyState >= 2) {
        const found = await detector.detect(video);
        // Ignore results that arrive after the camera was stopped or restarted.
        if (!active || run !== generation) return;
        const raw = found?.[0]?.rawValue ? String(found[0].rawValue) : "";
        if (raw && (raw !== lastCode || Date.now() - lastAt > repeatDelayMs)) {
          lastCode = raw;
          lastAt = Date.now();
          if (stopAfterScan) stop();
          await onCode?.(raw);
        }
      }
    } catch {
      /* keep scanning */
    }
    if (active && run === generation) timer = setTimeout(loop, intervalMs);
  };

  const start = async () => {
    if (stream || active) return;
    if (!supported()) {
      onError?.(UNSUPPORTED_MESSAGE, { unsupported: true });
      return;
    }
    const run = ++generation;
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (run !== generation) {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = nextStream;
      if (video) {
        video.srcObject = stream;
        await video.play?.();
      }
      try {
        detector = new window.BarcodeDetector({ formats: ["qr_code", "code_128", "code_39", "ean_13"] });
      } catch {
        detector = new window.BarcodeDetector();
      }
      active = true;
      lastCode = "";
      lastAt = 0;
      if (wrap) wrap.hidden = false;
      onStart?.();
      void loop();
    } catch (err) {
      stop();
      const message = err?.name === "NotAllowedError" ? "Kamerazugriff wurde nicht erlaubt." : "Die Kamera konnte nicht gestartet werden.";
      onError?.(message, { unsupported: false });
    }
  };

  const toggle = () => {
    if (stream || active) {
      stop();
      onStop?.();
    } else {
      void start();
    }
  };
  const handleStop = () => {
    stop();
    onStop?.();
  };

  button?.addEventListener("click", toggle);
  stopButton?.addEventListener("click", handleStop);

  return {
    start,
    stop,
    toggle,
    isActive: () => active || Boolean(stream),
    destroy() {
      stop();
      button?.removeEventListener?.("click", toggle);
      stopButton?.removeEventListener?.("click", handleStop);
    }
  };
}

export { cameraActiveHtml, cameraButtonHtml, cameraErrorHtml, cameraPanelHtml, createCameraScanner };
