/**
 * TEC Station desktop launcher.
 *
 * Starts the local server when it is not already running and opens the
 * lending station in a dedicated Chromium app window with its own profile.
 * No personal browser data, extensions or sync state is used.
 *
 * Usage:
 *   bun run desktop                 app window at /#/kiosk (Beenden closes the window)
 *   bun run desktop -- --window     normal app window at /#/dashboard
 *   bun run desktop -- --kiosk      full kiosk mode (Beenden signs out if the window cannot close)
 *   bun run desktop -- --url http://127.0.0.1:8787/#/wall
 *
 * Environment:
 *   PORT                       server port (default 8787)
 *   TECSTATION_URL             full start URL, overrides defaults
 *   TECSTATION_BROWSER         explicit Chrome/Edge executable
 *   TECSTATION_PROFILE         explicit Chromium profile directory
 */

import { existsSync, mkdirSync, openSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const port = Number(process.env.PORT || 8787);
const baseUrl = `http://127.0.0.1:${port}`;
const args = process.argv.slice(2);

function argValue(name: string) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

const kiosk = args.includes("--kiosk");
const windowed = args.includes("--window");
const startHash = kiosk ? "/#/kiosk?desktop=1&fullscreen=1" : windowed ? "/#/dashboard" : "/#/kiosk?desktop=1";
const startUrl = argValue("--url") || process.env.TECSTATION_URL || `${baseUrl}${startHash}`;
const profileDir = resolve(
  argValue("--profile") || process.env.TECSTATION_PROFILE || join(root, "data", "desktop-profile")
);

const candidates = [
  process.env.TECSTATION_BROWSER,
  process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
  process.env["PROGRAMFILES(X86)"] && join(process.env["PROGRAMFILES(X86)"], "Google", "Chrome", "Application", "chrome.exe"),
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
  process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Microsoft", "Edge", "Application", "msedge.exe"),
  process.env["PROGRAMFILES(X86)"] && join(process.env["PROGRAMFILES(X86)"], "Microsoft", "Edge", "Application", "msedge.exe"),
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Microsoft", "Edge", "Application", "msedge.exe"),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
].filter((value): value is string => Boolean(value));

function findBrowser() {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  for (const name of ["google-chrome", "chromium", "microsoft-edge", "chrome"]) {
    const found = Bun.which(name);
    if (found) return found;
  }
  return null;
}

async function serverState(): Promise<"ok" | "degraded" | "none"> {
  try {
    const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1200) });
    const data: any = await response.json().catch(() => null);
    if (data && typeof data.version === "string" && (data.status === "ok" || data.status === "degraded")) {
      return data.status === "ok" ? "ok" : "degraded";
    }
    return "none";
  } catch {
    return "none";
  }
}

async function waitForServer(timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if ((await serverState()) === "ok") return true;
    await Bun.sleep(400);
  }
  return false;
}

async function main() {
  const browser = findBrowser();
  if (!browser) {
    console.error(
      "TEC Station desktop needs Google Chrome or Microsoft Edge.\n" +
        "Install one of them, or set TECSTATION_BROWSER to the browser executable."
    );
    process.exit(1);
  }

  mkdirSync(profileDir, { recursive: true });
  mkdirSync(join(root, "data"), { recursive: true });

  let server: ReturnType<typeof Bun.spawn> | null = null;
  let startedServer = false;

  if ((await serverState()) === "none") {
    console.log(`Starting TEC Station on ${baseUrl} ...`);
    const logPath = join(root, "data", "logs", "desktop-server.log");
    mkdirSync(join(root, "data", "logs"), { recursive: true });
    const log = openSync(logPath, "a");
    const bun = process.execPath || Bun.which("bun") || "bun";
    server = Bun.spawn([bun, "run", "src/server/index.ts"], {
      cwd: root,
      env: { ...process.env, PORT: String(port) },
      stdout: log,
      stderr: log,
      stdin: "ignore",
    });
    startedServer = true;
    if (!(await waitForServer(30_000))) {
      console.error(`The server did not become ready. See ${logPath}`);
      server.kill();
      process.exit(1);
    }
  }

  const browserArgs = [
    `--app=${startUrl}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-background-mode",
    "--disable-component-update",
    "--disable-features=Translate,MediaRouter",
    "--class=tecstation",
  ];
  if (kiosk) browserArgs.push("--kiosk");

  console.log(`Opening ${startUrl}`);
  const child = Bun.spawn([browser, ...browserArgs], {
    cwd: root,
    stdio: ["ignore", "ignore", "ignore"],
  });

  const shutdown = () => {
    if (startedServer && server) {
      try {
        server.kill();
      } catch {
        // already stopped
      }
    }
  };
  process.on("SIGINT", () => {
    child.kill();
    shutdown();
    process.exit(0);
  });
  process.on("SIGTERM", shutdown);

  await child.exited;
  shutdown();
  process.exit(0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
