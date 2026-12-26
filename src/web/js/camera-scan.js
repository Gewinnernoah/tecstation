import jsQR from "./vendor/jsqr.js";
import { esc, icon } from "./ui.js";

const UNSUPPORTED_MESSAGE =
  "Kamera-Scan wird von diesem Browser oder ohne sichere Verbindung nicht unterstützt. Bitte HTTPS/localhost, Handscanner oder manuelle Eingabe nutzen.";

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
    return `<div class="note note--warn">${icon("camera", 15)}<div><b>Kamera-Scan wird hier nicht unterstützt.</b> Bitte die Seite über HTTPS oder localhost öffnen, einen Handscanner oder die manuelle Eingabe nutzen.</div></div>`;
  return `<div class="note note--danger">${icon("alert", 15)}<div>${esc(message)}</div></div>`;
}

function cameraErrorMessage(err) {
  const name = String(err?.name || "");
  if (name === "NotAllowedError" || name === "PermissionDeniedError") return "Kamerazugriff wurde nicht erlaubt.";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "Keine Kamera gefunden.";
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError")
    return "Die Kamera konnte nicht gestartet werden. Sie wird möglicherweise von einem anderen Programm verwendet.";
  if (name === "SecurityError") return "Die Kamera benötigt eine sichere Verbindung (HTTPS oder localhost).";
  if (name === "NotSupportedError" || name === "TypeError") return "Die Kamera wird von diesem Browser nicht unterstützt.";
  return "Die Kamera konnte nicht gestartet werden.";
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
 * Uses the browser's native BarcodeDetector when available and falls back to
 * the bundled jsQR decoder for QR codes (most desktop browsers and iOS).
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
  let canvas = null;

  const canUseCamera = () => {
    if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") return false;
    if (typeof window === "undefined") return false;
    if (window.isSecureContext === false) return false;
    return true;
  };

  const createNativeDetector = () => {
    if (typeof window === "undefined" || !("BarcodeDetector" in window) || typeof window.BarcodeDetector !== "function")
      return null;
    try {
      return new window.BarcodeDetector({ formats: ["qr_code", "code_128", "code_39", "ean_13"] });
    } catch {
      try {
        return new window.BarcodeDetector();
      } catch {
        return null;
      }
    }
  };

  const decodeWithJsQr = (source) => {
    if (typeof document === "undefined" || typeof document.createElement !== "function") return "";
    const width = Number(source.videoWidth) || 0;
    const height = Number(source.videoHeight) || 0;
    if (!width || !height) return "";
    try {
      const scale = Math.min(1, 960 / Math.max(width, height));
      const canvasWidth = Math.max(1, Math.round(width * scale));
      const canvasHeight = Math.max(1, Math.round(height * scale));
      if (!canvas) canvas = document.createElement("canvas");
      if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) {
        canvas.width = canvasWidth;
        canvas.height = canvasHeight;
      }
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return "";
      context.drawImage(source, 0, 0, canvasWidth, canvasHeight);
      const image = context.getImageData(0, 0, canvasWidth, canvasHeight);
      const result = jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" });
      return result?.data ? String(result.data) : "";
    } catch {
      return "";
    }
  };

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
    if (!active || !video) return;
    const run = generation;
    try {
      if (video.readyState >= 2) {
        let raw = "";
        if (detector) {
          try {
            const found = await detector.detect(video);
            // Ignore results that arrive after the camera was stopped or restarted.
            if (!active || run !== generation) return;
            raw = found?.[0]?.rawValue ? String(found[0].rawValue) : "";
          } catch {
            // The native detector failed (e.g. unsupported format): use jsQR.
            detector = null;
          }
        }
        if (!detector) raw = decodeWithJsQr(video);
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
    if (!canUseCamera()) {
      onError?.(UNSUPPORTED_MESSAGE, { unsupported: true });
      return;
    }
    const run = ++generation;
    try {
      let nextStream;
      try {
        nextStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false
        });
      } catch (firstError) {
        const name = String(firstError?.name || "");
        if (["NotAllowedError", "PermissionDeniedError", "SecurityError"].includes(name)) throw firstError;
        // Retry without constraints: some browsers reject facingMode even though a camera exists.
        nextStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (run !== generation) {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = nextStream;
      if (video) {
        video.srcObject = stream;
        try {
          await video.play?.();
        } catch {
          /* some browsers start playback as soon as srcObject is assigned */
        }
      }
      detector = createNativeDetector();
      active = true;
      lastCode = "";
      lastAt = 0;
      if (wrap) wrap.hidden = false;
      onStart?.();
      void loop();
    } catch (err) {
      stop();
      onError?.(cameraErrorMessage(err), { unsupported: false });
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
