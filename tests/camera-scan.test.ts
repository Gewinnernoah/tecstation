import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cameraActiveHtml,
  cameraButtonHtml,
  cameraErrorHtml,
  cameraPanelHtml,
  createCameraScanner,
} from "../src/web/js/camera-scan.js";

const root = join(import.meta.dir, "..");

function fakeElement(extra: Record<string, any> = {}) {
  const listeners = new Map<string, Function[]>();
  return {
    hidden: true,
    innerHTML: "",
    value: "",
    srcObject: null as any,
    readyState: 2,
    listeners,
    addEventListener(type: string, fn: Function) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type: string, fn: Function) {
      listeners.set(type, (listeners.get(type) || []).filter((entry) => entry !== fn));
    },
    dispatch(type: string) {
      for (const fn of [...(listeners.get(type) || [])])
        fn({ type });
    },
    async play() {},
    focus() {},
    select() {},
    ...extra,
  };
}

function fakeStream() {
  const track = { stopped: 0, stop() { this.stopped += 1; } };
  return { track, stream: { getTracks: () => [track] } };
}

async function withCameraEnv(
  env: { detector?: any; getUserMedia?: (constraints: any) => Promise<any> },
  run: () => Promise<void> | void,
) {
  const previousWindow = (globalThis as any).window;
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  (globalThis as any).window = env.detector === undefined ? {} : { BarcodeDetector: env.detector };
  Object.defineProperty(globalThis, "navigator", {
    value: { mediaDevices: env.getUserMedia ? { getUserMedia: env.getUserMedia } : undefined },
    configurable: true,
    writable: true,
  });
  try {
    await run();
  } finally {
    if (previousWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = previousWindow;
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete (globalThis as any).navigator;
  }
}

describe("shared camera scan", () => {
  test("renders controls and status messages", () => {
    const button = cameraButtonHtml({ id: "audit-camera-btn", className: "btn btn--sm" });
    expect(button).toContain('class="btn btn--sm"');
    expect(button).toContain('type="button"');
    expect(button).toContain('id="audit-camera-btn"');
    expect(button).toContain("Kamera");
    expect(button).toContain("<svg");

    const panel = cameraPanelHtml({
      wrapId: "audit-camera-wrap",
      videoId: "audit-camera",
      stopId: "audit-camera-stop",
      maxHeight: "34vh",
    });
    expect(panel).toContain('id="audit-camera-wrap" class="mt-2" hidden');
    expect(panel).toContain('id="audit-camera"');
    expect(panel).toContain("playsinline muted");
    expect(panel).toContain("max-height:34vh");
    expect(panel).toContain("Der Scan startet automatisch.");
    expect(panel).toContain('id="audit-camera-stop"');
    expect(panel).toContain("Kamera stoppen");

    expect(cameraActiveHtml()).toContain("Kamera aktiv");
    expect(cameraErrorHtml("Zugriff <fehlt>")).toContain("Zugriff &lt;fehlt&gt;");
    expect(cameraErrorHtml("egal", { unsupported: true })).toContain("nicht unterstützt");
    expect(cameraButtonHtml({ id: 'x"y' })).toContain("x&quot;y");
  });

  test("reports unsupported browsers without requesting the camera", async () => {
    await withCameraEnv({}, async () => {
      const errors: any[] = [];
      const scanner = createCameraScanner({
        onError: (message: string, info: any) => errors.push({ message, ...info }),
      });
      await scanner.start();
      expect(errors).toHaveLength(1);
      expect(errors[0].unsupported).toBe(true);
      expect(errors[0].message).toContain("nicht unterstützt");
      expect(errors[0].message).toContain("HTTPS");
      expect(scanner.isActive()).toBe(false);
    });
  });

  test("starts the camera without BarcodeDetector using the jsQR fallback", async () => {
    let requested = 0;
    const tracks: Array<{ stopped: number; stop(): void }> = [];
    await withCameraEnv({
      getUserMedia: async () => {
        requested += 1;
        const next = fakeStream();
        tracks.push(next.track);
        return next.stream;
      },
    }, async () => {
      const errors: any[] = [];
      const video = fakeElement();
      const wrap = fakeElement();
      const scanner = createCameraScanner({
        video,
        wrap,
        intervalMs: 5,
        onError: (message: string, info: any) => errors.push({ message, ...info }),
      });
      await scanner.start();
      expect(errors).toEqual([]);
      expect(requested).toBe(1);
      expect(scanner.isActive()).toBe(true);
      expect(wrap.hidden).toBe(false);
      expect(video.srcObject).not.toBeNull();
      scanner.stop();
      expect(scanner.isActive()).toBe(false);
      expect(wrap.hidden).toBe(true);
      expect(tracks[0].stopped).toBe(1);
    });
  });

  test("retries without facingMode constraints when the first camera request is rejected", async () => {
    const constraints: any[] = [];
    await withCameraEnv({
      detector: class FakeDetector {},
      getUserMedia: async (options: any) => {
        constraints.push(options);
        if (constraints.length === 1) {
          const err: any = new Error("constraint");
          err.name = "OverconstrainedError";
          throw err;
        }
        return fakeStream().stream;
      },
    }, async () => {
      const scanner = createCameraScanner({ video: fakeElement(), wrap: fakeElement(), intervalMs: 5 });
      await scanner.start();
      expect(constraints.length).toBe(2);
      expect(constraints[0].video).toEqual({ facingMode: { ideal: "environment" } });
      expect(constraints[1]).toEqual({ video: true, audio: false });
      expect(scanner.isActive()).toBe(true);
      scanner.stop();
    });
  });

  test("reports a missing camera with a clear message", async () => {
    await withCameraEnv({
      detector: class FakeDetector {},
      getUserMedia: async () => {
        const err: any = new Error("missing");
        err.name = "NotFoundError";
        throw err;
      },
    }, async () => {
      const errors: any[] = [];
      const scanner = createCameraScanner({
        video: fakeElement(),
        onError: (message: string, info: any) => errors.push({ message, ...info }),
      });
      await scanner.start();
      expect(errors).toEqual([{ message: "Keine Kamera gefunden.", unsupported: false }]);
      expect(scanner.isActive()).toBe(false);
    });
  });

  test("reports denied camera access", async () => {
    class FakeDetector {}
    await withCameraEnv({
      detector: FakeDetector,
      getUserMedia: async () => {
        const err: any = new Error("denied");
        err.name = "NotAllowedError";
        throw err;
      },
    }, async () => {
      const errors: any[] = [];
      const wrap = fakeElement();
      const scanner = createCameraScanner({
        video: fakeElement(),
        wrap,
        onError: (message: string, info: any) => errors.push({ message, ...info }),
      });
      await scanner.start();
      expect(errors).toEqual([{ message: "Kamerazugriff wurde nicht erlaubt.", unsupported: false }]);
      expect(wrap.hidden).toBe(true);
      expect(scanner.isActive()).toBe(false);
    });
  });

  test("stops the camera after a scan when requested and scans the same code again on restart", async () => {
    let detected = "TEC:INV-1";
    let formats: any = null;
    class FakeDetector {
      constructor(options: any) { formats = options?.formats; }
      async detect() { return [{ rawValue: detected }]; }
    }
    const seen: string[] = [];
    const tracks: Array<{ stopped: number; stop(): void }> = [];
    let started = 0;
    let startedHidden: boolean | null = null;
    let srcAtStart: any = null;
    await withCameraEnv({
      detector: FakeDetector,
      getUserMedia: async () => {
        const next = fakeStream();
        tracks.push(next.track);
        return next.stream;
      },
    }, async () => {
      const video = fakeElement();
      const wrap = fakeElement();
      const scanner = createCameraScanner({
        video,
        wrap,
        intervalMs: 1,
        repeatDelayMs: 60000,
        stopAfterScan: true,
        onCode: (code: string) => { seen.push(code); },
        onStart: () => {
          started += 1;
          startedHidden = wrap.hidden;
          srcAtStart = video.srcObject;
        },
      });
      await scanner.start();
      expect(formats).toEqual(["qr_code", "code_128", "code_39", "ean_13"]);
      await Bun.sleep(20);
      expect(started).toBe(1);
      expect(startedHidden).toBe(false);
      expect(srcAtStart).not.toBeNull();
      expect(seen).toEqual(["TEC:INV-1"]);
      expect(wrap.hidden).toBe(true);
      expect(video.srcObject).toBeNull();
      expect(tracks[0].stopped).toBe(1);
      expect(scanner.isActive()).toBe(false);

      detected = "TEC:INV-1";
      await scanner.start();
      await Bun.sleep(20);
      expect(started).toBe(2);
      expect(seen).toEqual(["TEC:INV-1", "TEC:INV-1"]);
      expect(tracks[1].stopped).toBe(1);
      expect(wrap.hidden).toBe(true);
    });
  });

  test("ignores a code that stays in view and scans a new code", async () => {
    let detected = "CODE-A";
    class FakeDetector {
      async detect() { return [{ rawValue: detected }]; }
    }
    await withCameraEnv({
      detector: FakeDetector,
      getUserMedia: async () => fakeStream().stream,
    }, async () => {
      const seen: string[] = [];
      const video = fakeElement();
      const wrap = fakeElement();
      const scanner = createCameraScanner({
        video,
        wrap,
        intervalMs: 1,
        repeatDelayMs: 60000,
        onCode: (code: string) => { seen.push(code); },
      });
      await scanner.start();
      await Bun.sleep(20);
      expect(seen).toEqual(["CODE-A"]);
      expect(scanner.isActive()).toBe(true);
      expect(wrap.hidden).toBe(false);
      detected = "CODE-B";
      await Bun.sleep(20);
      expect(seen).toEqual(["CODE-A", "CODE-B"]);
      scanner.stop();
      expect(scanner.isActive()).toBe(false);
      expect(wrap.hidden).toBe(true);
    });
  });

  test("ignores detection results that resolve after the camera was stopped", async () => {
    let release: (value: any) => void = () => {};
    class FakeDetector {
      async detect() {
        return await new Promise((resolve) => { release = resolve; });
      }
    }
    await withCameraEnv({
      detector: FakeDetector,
      getUserMedia: async () => fakeStream().stream,
    }, async () => {
      const seen: string[] = [];
      const scanner = createCameraScanner({
        video: fakeElement(),
        wrap: fakeElement(),
        intervalMs: 1,
        repeatDelayMs: 60000,
        onCode: (code: string) => { seen.push(code); },
      });
      await scanner.start();
      await Bun.sleep(5);
      scanner.stop();
      release([{ rawValue: "LATE-CODE" }]);
      await Bun.sleep(15);
      expect(seen).toEqual([]);
      expect(scanner.isActive()).toBe(false);
    });
  });

  test("toggles from the camera button and releases the camera from the stop button", async () => {
    class FakeDetector {
      async detect() { return []; }
    }
    const tracks: Array<{ stopped: number; stop(): void }> = [];
    await withCameraEnv({
      detector: FakeDetector,
      getUserMedia: async () => {
        const next = fakeStream();
        tracks.push(next.track);
        return next.stream;
      },
    }, async () => {
      const video = fakeElement();
      const wrap = fakeElement();
      const button = fakeElement();
      const stopButton = fakeElement();
      let stopped = 0;
      const scanner = createCameraScanner({
        video,
        wrap,
        button,
        stopButton,
        intervalMs: 5,
        onStop: () => { stopped += 1; },
      });
      button.dispatch("click");
      await Bun.sleep(15);
      expect(scanner.isActive()).toBe(true);
      expect(wrap.hidden).toBe(false);
      stopButton.dispatch("click");
      expect(scanner.isActive()).toBe(false);
      expect(wrap.hidden).toBe(true);
      expect(tracks[0].stopped).toBe(1);
      expect(stopped).toBe(1);

      button.dispatch("click");
      await Bun.sleep(15);
      expect(scanner.isActive()).toBe(true);
      button.dispatch("click");
      expect(scanner.isActive()).toBe(false);
      expect(tracks[1].stopped).toBe(1);
      expect(stopped).toBe(2);

      button.dispatch("click");
      await Bun.sleep(15);
      expect(scanner.isActive()).toBe(true);
      scanner.destroy();
      expect(scanner.isActive()).toBe(false);
      expect(tracks[2].stopped).toBe(1);
      expect(button.listeners.get("click") || []).toHaveLength(0);
      expect(stopButton.listeners.get("click") || []).toHaveLength(0);
    });
  });

  test("router skips auto-refresh when a view asks to keep its camera open", async () => {
    const { shouldSkipAutoRefresh } = await import("../src/web/js/router.js");
    const previousDocument = (globalThis as any).document;
    (globalThis as any).document = { querySelector: () => null, activeElement: null };
    try {
      expect(shouldSkipAutoRefresh({ shouldSkipAutoRefresh: () => true })).toBe(true);
      expect(shouldSkipAutoRefresh({ shouldSkipAutoRefresh: () => false })).toBe(false);
      expect(shouldSkipAutoRefresh()).toBe(false);
    } finally {
      if (previousDocument === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = previousDocument;
    }
  });

  test("mobile scan, kiosk and inventory audit use the shared camera helper", () => {
    const mobileSource = readFileSync(join(root, "src/web/js/views/mobile-scan.js"), "utf8");
    const kioskSource = readFileSync(join(root, "src/web/js/views/kiosk.js"), "utf8");
    const auditSource = readFileSync(join(root, "src/web/js/views/inventory-audits.js"), "utf8");
    for (const source of [mobileSource, kioskSource, auditSource]) {
      expect(source).toContain("createCameraScanner");
      expect(source).toContain("../camera-scan.js");
      expect(source).not.toContain("BarcodeDetector");
      expect(source).not.toContain("getUserMedia");
    }
    expect(mobileSource).toContain('id: "mobile-camera-btn"');
    expect(kioskSource).toContain('id: "kiosk-camera-btn"');
    expect(kioskSource).toContain('wrapId: "kiosk-camera-wrap"');
    expect(auditSource).toContain('id: "audit-camera-btn"');
    expect(auditSource).toContain('wrapId: "audit-camera-wrap"');
    expect(mobileSource).toContain("shouldSkipAutoRefresh: () => Boolean(activeScanner?.isActive())");
    expect(kioskSource).toContain("shouldSkipAutoRefresh: () => Boolean(activeKioskCamera?.isActive())");
    expect(auditSource).toContain("auditClosed");
  });
});
