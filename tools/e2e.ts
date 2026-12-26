import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Browser smoke test for TEC Station.
 *
 * Starts an isolated server with a temporary data directory, launches a local
 * Chromium browser in headless mode and controls it through the DevTools
 * protocol. It covers setup, login state, navigation with lazy views, the
 * main create flows, lending and return with signature, inventory audits,
 * two-factor authentication, plugin install and backup/restore. If no
 * browser is installed the test exits successfully with a clear skip message.
 */

const root = join(import.meta.dir, "..");

function browserCandidates(): string[] {
  const env = process.env.TECSTATION_BROWSER;
  const list: string[] = [];
  if (env) list.push(env);
  if (process.platform === "win32") {
    list.push(
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
      "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
    );
  } else if (process.platform === "darwin") {
    list.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium"
    );
  } else {
    list.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/microsoft-edge"
    );
  }
  return list;
}

const browserPath = browserCandidates().find((candidate) => existsSync(candidate));
if (!browserPath) {
  console.log("E2E übersprungen: Kein Chrome oder Edge gefunden. Setzen Sie TECSTATION_BROWSER auf den Browserpfad.");
  process.exit(0);
}

const e2eRoot = mkdtempSync(join(tmpdir(), "tec-e2e-"));
const dataDir = join(e2eRoot, "data");
const profileDir = join(e2eRoot, "profile");
const port = 22000 + Math.floor(Math.random() * 6000);
const debugPort = 28000 + Math.floor(Math.random() * 3000);
const base = `http://127.0.0.1:${port}`;
const password = "E2eTestPass2026!";
let server: any = null;
let browser: any = null;
let client: any = null;
let pluginGithubServer: any = null;
let pluginZipBytes: Buffer | null = null;

type CdpClient = {
  send: (method: string, params?: Record<string, any>) => Promise<any>;
  on: (method: string, handler: (params: any) => void) => void;
  close: () => void;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = String(input || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let acc = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    acc = (acc << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((acc >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function totpCode(secret: string, offset = 0): string {
  const step = Math.floor(Date.now() / 30000) + offset;
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  counter.writeUInt32BE(step >>> 0, 4);
  const digest = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const index = digest[digest.length - 1] & 0x0f;
  const value = ((digest[index] & 0x7f) << 24) | (digest[index + 1] << 16) | (digest[index + 2] << 8) | digest[index + 3];
  return String(value % 1000000).padStart(6, "0");
}

function latestBackupPath(): string {
  const dir = join(dataDir, "backups");
  if (!existsSync(dir)) return "";
  const files = readdirSync(dir)
    .filter((name) => /^backup-.*\.sqlite$/i.test(name))
    .sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs);
  return files.length ? join(dir, files[0]) : "";
}

/** Build a small stored (uncompressed) ZIP for the browser plugin smoke test. */
function makeStoredZip(files: { name: string; data: string }[]): Buffer {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  const crc = (data: Buffer) => {
    let value = 0xffffffff;
    for (let i = 0; i < data.length; i += 1) value = table[(value ^ data[i]) & 0xff] ^ (value >>> 8);
    return (value ^ 0xffffffff) >>> 0;
  };
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const data = Buffer.from(file.data, "utf8");
    const checksum = crc(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt32LE(checksum, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(0x031e, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt32LE(checksum, 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    dir.writeUInt32LE(offset, 42);
    local.push(header, name, data);
    central.push(dir, name);
    offset += header.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

async function waitForHttp(url: string, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs;
  let lastError: any = null;
  while (Date.now() < until) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
      lastError = new Error(`${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await sleep(150);
  }
  throw new Error(`Server nicht erreichbar: ${url} (${String(lastError?.message || lastError)})`);
}

async function connectCdp(wsUrl: string): Promise<CdpClient> {
  const ws = new WebSocket(wsUrl);
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const handlers = new Map<string, ((params: any) => void)[]>();
  let sequence = 0;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP WebSocket timeout")), 10000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("CDP WebSocket error"));
    });
  });
  ws.addEventListener("message", (event) => {
    let message: any;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (message.id) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(message.error.message || "CDP error"));
      else entry.resolve(message.result);
      return;
    }
    for (const handler of handlers.get(message.method) || []) {
      try {
        handler(message.params || {});
      } catch {
        /* listener errors are not protocol errors */
      }
    }
  });
  return {
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }, 20000);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, handler) {
      const list = handlers.get(method) || [];
      list.push(handler);
      handlers.set(method, list);
    },
    close() {
      try {
        ws.close();
      } catch {}
    },
  };
}

const pageErrors: string[] = [];
function recordError(message: string) {
  if (!message) return;
  if (/favicon\.ico/i.test(message)) return;
  if (/401|Unauthorized/i.test(message) && /auth\/me|Failed to load resource/i.test(message)) return;
  if (/AbortError|ABORTED|ResizeObserver/i.test(message)) return;
  pageErrors.push(message);
}

async function startBrowser() {
  browser = Bun.spawn({
    cmd: [
      browserPath!,
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-sync",
      "--remote-allow-origins=*",
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${debugPort}`,
      "--window-size=1280,900",
      "about:blank",
    ],
    stdout: "ignore",
    stderr: "ignore",
  });
  const version = await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`, 20000);
  const created = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: "PUT" }).then((res) => res.json());
  client = await connectCdp(created.webSocketDebuggerUrl || version.webSocketDebuggerUrl);
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  client.on("Runtime.exceptionThrown", (params) => {
    recordError(params?.exceptionDetails?.exception?.description || params?.exceptionDetails?.text || "Uncaught exception");
  });
  client.on("Runtime.consoleAPICalled", (params) => {
    if (params?.type !== "error") return;
    const text = (params.args || []).map((arg: any) => arg.value ?? arg.description ?? "").join(" ");
    recordError(text);
  });
}

async function evaluate(expression: string, awaitPromise = true) {
  if (!client) throw new Error("Browser ist nicht verbunden.");
  const response = await client.send("Runtime.evaluate", {
    expression,
    awaitPromise,
    returnByValue: true,
    userGesture: true,
  });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || "JS error");
  }
  return response.result?.value;
}

async function waitFor(expression: string, label: string, timeoutMs = 12000) {
  const until = Date.now() + timeoutMs;
  let lastError: any = null;
  while (Date.now() < until) {
    try {
      if (await evaluate(`Boolean(${expression})`)) return;
    } catch (err) {
      lastError = err;
    }
    await sleep(120);
  }
  const snippet = await evaluate(`[document.querySelector("#view-root")?.innerText, document.querySelector(".modal-body")?.innerText, document.querySelector("#user-summary")?.innerText].filter(Boolean).join(" ||| ").slice(0, 800)`).catch(() => "");
  throw new Error(`Warten auf „${label}“ fehlgeschlagen. ${lastError?.message || ""} Sichtbar: ${String(snippet || "").replace(/\s+/g, " ").slice(0, 260)}`);
}

async function click(selector: string) {
  const ok = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    el.click();
    return true;
  })()`);
  if (!ok) throw new Error(`Element für Klick nicht gefunden: ${selector}`);
}

async function pressEnter(selector: string) {
  const ok = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.focus();
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    return true;
  })()`);
  if (!ok) throw new Error(`Eingabefeld für Enter nicht gefunden: ${selector}`);
}

async function selectCombobox(selector: string) {
  return evaluate(`(() => {
    const box = document.querySelector(${JSON.stringify(selector)});
    if (!box) return false;
    const options = JSON.parse(box.getAttribute("data-combobox-options") || "[]");
    const option = options.find((entry) => entry.id);
    if (!option) return false;
    const input = box.querySelector(".combobox-input");
    if (!input) return false;
    input.focus();
    input.value = option.label;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const hit = box.querySelector(".combobox-option");
    if (!hit) return false;
    hit.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    return Boolean(box.querySelector('input[type="hidden"]')?.value);
  })()`);
}

async function browserJson(path: string, options: any = {}) {
  const init: any = { method: options.method || "GET" };
  if (options.body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(options.body);
  }
  const result = await evaluate(`(async () => {
    const res = await fetch(${JSON.stringify(path)}, ${JSON.stringify(init)});
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { ok: res.ok, status: res.status, data, text };
  })()`);
  if (!result?.ok) throw new Error(`API ${path} fehlgeschlagen (${result?.status}): ${String(result?.text || "").slice(0, 240)}`);
  return result.data;
}

async function drawSignature(selector = "#sig-canvas") {
  const rect = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const box = el.getBoundingClientRect();
    return { x: box.left, y: box.top, width: box.width, height: box.height };
  })()`);
  if (!rect || !rect.width || !rect.height) throw new Error(`Unterschriftenfeld nicht sichtbar: ${selector}`);
  const start = { x: rect.x + rect.width * 0.2, y: rect.y + rect.height * 0.6 };
  const middle = { x: rect.x + rect.width * 0.45, y: rect.y + rect.height * 0.35 };
  const end = { x: rect.x + rect.width * 0.75, y: rect.y + rect.height * 0.55 };
  await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x: start.x, y: start.y, button: "left", buttons: 1, clickCount: 1 });
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: middle.x, y: middle.y, button: "left", buttons: 1 });
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: end.x, y: end.y, button: "left", buttons: 1 });
  await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: end.x, y: end.y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(60);
}

async function clearToasts() {
  await evaluate(`document.querySelectorAll("#toast-root .toast").forEach((el) => el.remove())`);
}

async function setValue(selector: string, value: string) {
  const ok = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, ${JSON.stringify(value)}); else el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  if (!ok) throw new Error(`Eingabefeld nicht gefunden: ${selector}`);
}

async function go(path: string) {
  await evaluate(`location.hash = ${JSON.stringify("#" + path)}`);
}

async function step(name: string, fn: () => Promise<void>) {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log("ok");
}

async function run() {
  pluginGithubServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const downloadBase = `http://127.0.0.1:${pluginGithubServer!.port}`;
      if (url.pathname === "/repos/Gewinnernoah/tecstation-plugin-e2e-helper/releases/latest") {
        return Response.json({
          tag_name: "v1.0.0",
          name: "v1.0.0",
          draft: false,
          prerelease: false,
          assets: [
            {
              name: "e2e-helper-1.0.0.zip",
              size: pluginZipBytes?.length || 0,
              browser_download_url: `${downloadBase}/download/e2e-helper-1.0.0.zip`,
            },
          ],
        });
      }
      if (url.pathname === "/download/e2e-helper-1.0.0.zip" && pluginZipBytes) {
        return new Response(pluginZipBytes as any, {
          headers: { "content-type": "application/zip", "content-length": String(pluginZipBytes.length) },
        });
      }
      return Response.json({ message: "Not Found" }, { status: 404 });
    },
  });
  const pluginGithubBase = `http://127.0.0.1:${pluginGithubServer.port}`;
  // Install only the bundled explanation extension so the browser test can
  // verify the embedded iframe under the real CSP.
  const guideSource = join(root, "tools", "plugin-src", "erklaerung");
  const pluginInbox = join(dataDir, "plugins");
  mkdirSync(pluginInbox, { recursive: true });
  writeFileSync(
    join(pluginInbox, "erklaerung-1.0.0.zip"),
    makeStoredZip([
      { name: "plugin.json", data: readFileSync(join(guideSource, "plugin.json"), "utf8") },
      { name: "client.js", data: readFileSync(join(guideSource, "client.js"), "utf8") },
      { name: "erklaerung.html", data: readFileSync(join(guideSource, "erklaerung.html"), "utf8") },
    ]),
  );
  const serverEnv = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    NODE_ENV: "test",
    TEC_DATA_DIR: dataDir,
    TEC_VAULT_KEY: "",
    TEC_BACKUP_PASSPHRASE: "e2e-test-passphrase-2026",
    TEC_PLUGIN_GITHUB_API: pluginGithubBase,
    TEC_PLUGIN_UPDATE_CHECK_MINUTES: "0",
  };
  const startServer = async () => {
    server = Bun.spawn({
      cmd: [process.execPath, "run", "src/server/index.ts"],
      cwd: root,
      env: serverEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const health = await waitForHttp(`${base}/healthz`, 20000);
    if (!health.ok) throw new Error("Server meldet nicht ok.");
  };
  const stopServer = async () => {
    const proc = server;
    server = null;
    if (!proc) return;
    try {
      proc.kill();
    } catch {}
    await Promise.race([proc.exited.catch(() => {}), sleep(5000)]);
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      try {
        await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(400) });
      } catch {
        return;
      }
      await sleep(100);
    }
  };
  await startServer();
  await startBrowser();
  await client!.send("Page.navigate", { url: `${base}/` });

  await step("Ersteinrichtung über die Oberfläche", async () => {
    await waitFor(`document.querySelector("#setup-form")`, "Einrichtungsformular");
    await setValue("#school_name", "E2E Testschule");
    await setValue("#display_name", "E2E Admin");
    await setValue("#username", "e2e.admin");
    await setValue("#password", password);
    await setValue("#password2", password);
    await evaluate(`(() => { const box = document.querySelector("#load_demo"); if (box) { box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); } })()`);
    await click("#setup-form button[type=submit]");
    await waitFor(`document.querySelector("#dashboard, #view-root .page") && document.querySelector("#shell") && location.hash.includes("/dashboard")`, "Dashboard nach Einrichtung", 20000);
  });

  await step("Dashboard, Navigation und Schnellstart", async () => {
    await waitFor(`document.querySelectorAll(".nav-link").length >= 10 && Boolean(document.querySelector(".dash-shortcuts")) && document.body.innerText.includes("Einführung")`, "Navigation und Schnellstart");
    const title = await evaluate(`document.title`);
    if (!/TEC Station/.test(title)) throw new Error(`Unerwarteter Titel: ${title}`);
  });

  await step("Inventar, Tickets und Aufgaben öffnen", async () => {
    await go("/inventory");
    await waitFor(`document.querySelector("#view-root .page") && document.body.innerText.includes("Inventar")`, "Inventarseite");
    await go("/tickets");
    await waitFor(`document.querySelector("#new-ticket")`, "Ticketseite");
    await go("/tasks");
    await waitFor(`document.querySelector("#task-new-project")`, "Aufgabenübersicht");
  });

  await step("Projekt und Aufgabe über die Oberfläche anlegen", async () => {
    await click("#task-new-project");
    await waitFor(`document.querySelector("#project-form")`, "Projektformular");
    await setValue("#project-name", "E2E Projekt");
    await setValue("#project-key", "E2E");
    await click("#project-save");
    await waitFor(`!document.querySelector("#project-form")`, "Projekt gespeichert");
    await waitFor(`document.body.innerText.includes("E2E Projekt") || document.querySelector("#task-new")`, "Projektansicht");
    if (!(await evaluate(`Boolean(document.querySelector("#task-new"))`))) {
      const href = await evaluate(`document.querySelector(".task-project-card")?.getAttribute("href") || ""`);
      if (href) await evaluate(`location.hash = ${JSON.stringify(href)}`);
    }
    await waitFor(`document.querySelector("#task-new")`, "Projektboard");
    await click("#task-new");
    await waitFor(`document.querySelector("#task-form")`, "Aufgabenformular");
    await setValue("#task-title", "E2E Aufgabe");
    await click("#task-save");
    await waitFor(`!document.querySelector("#task-form")`, "Aufgabe gespeichert");
    await waitFor(`document.body.innerText.includes("E2E Aufgabe")`, "Aufgabe auf dem Board");
  });

  await step("Ticketvalidierung und Ticketanlage", async () => {
    await go("/tickets");
    await waitFor(`document.querySelector("#new-ticket")`, "Ticketseite");
    await click("#new-ticket");
    await waitFor(`document.querySelector("#ticket-form")`, "Ticketformular");
    await click("#ticket-submit");
    await sleep(300);
    if (!(await evaluate(`Boolean(document.querySelector("#ticket-form"))`))) throw new Error("Leeres Ticketformular wurde nicht validiert.");
    await setValue("#ticket-title", "E2E Ticket");
    await setValue("#ticket-description", "Automatischer Test: Beamer zeigt kein Bild im Testraum.");
    if (!(await selectCombobox('[data-combobox="ticket-room"]'))) throw new Error("Kein Raum für das Ticket verfügbar.");
    await click("#ticket-submit");
    await waitFor(`location.hash.startsWith("#/tickets/") && document.body.innerText.includes("E2E Ticket")`, "Ticket gespeichert", 15000);
  });

  await step("Selten genutzte Bereiche nachladen", async () => {
    await go("/prints");
    await waitFor(`document.body.innerText.includes("Erweiterung nicht installiert") && document.body.innerText.includes("3D-Druck") && document.body.innerText.includes("tecstation-plugin-3d-print")`, "3D-Druck-Hinweis");
    await go("/rooms");
    await waitFor(`document.querySelector("#add-room") || document.body.innerText.includes("Räume & Gebäude")`, "Räume");
    await go("/admin/users");
    await waitFor(`document.body.innerText.includes("Benutzer") && document.querySelector("#view-root .page")`, "Benutzerverwaltung");
    await go("/vault");
    await waitFor(`document.querySelector("#view-root .page") && document.body.innerText.includes("Erweiterung nicht installiert") && document.body.innerText.includes("tecstation-plugin-password-manager")`, "Passwortmanager-Hinweis");
    await go("/my-day");
    await waitFor(`location.hash === "#/dashboard" && document.body.innerText.includes("Heute")`, "Mein Tag in Übersicht");
    await go("/scan");
    await waitFor(`document.querySelector("#mobile-scan-input")`, "Mobiler Scan");
    await go("/admin/audit");
    await waitFor(`document.querySelector("#view-root .page") && !document.querySelector(".skeleton")`, "Audit-Protokoll");
    await go("/system-check");
    await waitFor(`document.querySelector(".system-check, .system-check-list") || /Systemcheck/i.test(document.body.innerText)`, "Systemcheck");
    await go("/dashboard");
    await waitFor(`Boolean(document.querySelector(".dash-shortcuts")) && document.body.innerText.includes("Einführung")`, "Zurück auf dem Dashboard");
  });

  await step("Benutzer über den Schritt-für-Schritt-Assistenten anlegen", async () => {
    await go("/admin/users");
    await waitFor(`document.querySelector("#add-user") && document.body.innerText.includes("Benutzer")`, "Benutzerverwaltung");
    await click("#add-user");
    await waitFor(`Boolean(document.querySelector("#user-wizard")) && document.querySelector("#user-wizard-progress")?.textContent.includes("Schritt 1 von 4")`, "Assistent Schritt 1");
    await click("#user-next");
    await waitFor(`!document.querySelector('[data-user-step="0"] [data-wizard-error]').classList.contains("hidden") && document.querySelector("#user-username").getAttribute("aria-invalid") === "true"`, "Pflichtfeld-Hinweis in Schritt 1");
    if (!(await evaluate(`document.querySelector("#user-wizard-progress")?.textContent.includes("Schritt 1 von 4")`))) throw new Error("Leerer Benutzername wurde nicht validiert.");
    await setValue("#user-username", "e2e.lehrkraft");
    await setValue("#user-name", "E2E Lehrkraft");
    await click("#user-next");
    await waitFor(`document.querySelector("#user-wizard-progress")?.textContent.includes("Schritt 2 von 4") && !document.querySelector('[data-user-step="1"]').hidden`, "Assistent Schritt 2");
    if ((await evaluate(`document.querySelector("#user-role")?.value`)) !== "teacher") throw new Error("Standardrolle im Assistenten ist nicht Lehrkraft.");
    await click("#user-next");
    await waitFor(`!document.querySelector('[data-user-step="1"] [data-wizard-error]').classList.contains("hidden") && document.querySelector("#user-password").getAttribute("aria-invalid") === "true"`, "Pflichtfeld-Hinweis in Schritt 2");
    if (!(await evaluate(`document.querySelector("#user-wizard-progress")?.textContent.includes("Schritt 2 von 4")`))) throw new Error("Fehlendes Passwort wurde nicht validiert.");
    await setValue("#user-password", "WizardTest2026!");
    await setValue("#user-card", "E2E-CARD-1");
    await click("#user-next");
    await waitFor(`document.querySelector("#user-wizard-progress")?.textContent.includes("Schritt 3 von 4") && !document.querySelector('[data-user-step="2"]').hidden`, "Assistent Schritt 3");
    await waitFor(`document.querySelectorAll("details[data-perm-group]").length >= 5 && [...document.querySelectorAll("details[data-perm-group]")].every((el) => el.open) && document.querySelector('[data-perm="inventory.view"]')?.checked && document.querySelector('[data-perm="inventory.view"]')?.getAttribute("data-base") === "1" && [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Inventar"))?.querySelector("[data-perm-count]")?.textContent.includes("1 von 3 zusätzlich ausgewählt")`, "Alle Berechtigungen mit Rollenvorauswahl angezeigt");
    await evaluate(`document.querySelector('[data-perm="inventory.manage"]')?.click()`);
    await waitFor(`document.querySelector('[data-perm="inventory.manage"]')?.checked && [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Inventar"))?.querySelector("[data-perm-count]")?.textContent.includes("2 von 3 zusätzlich ausgewählt")`, "Zusatzrecht ausgewählt");
    await evaluate(`document.querySelector('[data-perm="inventory.manage"]')?.click()`);
    await waitFor(`!document.querySelector('[data-perm="inventory.manage"]')?.checked && [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Inventar"))?.querySelector("[data-perm-count]")?.textContent.includes("1 von 3 zusätzlich ausgewählt")`, "Zusatzrecht wieder entfernt");
    await evaluate(`document.querySelector('[data-perm="inventory.view"]')?.click()`);
    await waitFor(`!document.querySelector('[data-perm="inventory.view"]')?.checked && document.querySelector('[data-deny="inventory.view"]')?.checked && [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Inventar"))?.querySelector("[data-perm-count]")?.textContent.includes("0 von 3 zusätzlich ausgewählt")`, "Recht für einzelne Person verweigert");
    await evaluate(`document.querySelector('[data-deny="inventory.view"]')?.click()`);
    await waitFor(`document.querySelector('[data-perm="inventory.view"]')?.checked && !document.querySelector('[data-deny="inventory.view"]')?.checked && [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Inventar"))?.querySelector("[data-perm-count]")?.textContent.includes("1 von 3 zusätzlich ausgewählt")`, "Verweigerung aufgehoben");
    await click("[data-perm-collapse-all]");
    await waitFor(`[...document.querySelectorAll("details[data-perm-group]")].every((el) => !el.open)`, "Alle Berechtigungsgruppen eingeklappt");
    const keyboard = await evaluate(`(() => {
      const group = [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Ausleihe"));
      const summary = group?.querySelector("summary");
      if (!summary) return { ok: false, reason: "summary fehlt" };
      summary.focus();
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      summary.dispatchEvent(event);
      return { ok: document.activeElement === summary && event.defaultPrevented === false && document.querySelector("#user-wizard-progress")?.textContent.includes("Schritt 3 von 4"), prevented: event.defaultPrevented };
    })()`);
    if (!keyboard?.ok) throw new Error(`Enter auf einem Berechtigungsthema wird im Assistenten abgefangen: ${JSON.stringify(keyboard)}`);
    await evaluate(`(() => { const group = [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Ausleihe")); group?.querySelector("summary")?.click(); })()`);
    await waitFor(`[...document.querySelectorAll("details[data-perm-group]")].some((el) => el.innerText.includes("Ausleihe") && el.open)`, "Berechtigungsgruppe per Klick geöffnet");
    await click("[data-perm-expand-all]");
    await waitFor(`[...document.querySelectorAll("details[data-perm-group]")].every((el) => el.open)`, "Alle Berechtigungsgruppen aufgeklappt");
    await click("[data-perm-collapse-all]");
    await waitFor(`[...document.querySelectorAll("details[data-perm-group]")].every((el) => !el.open)`, "Berechtigungsgruppen wieder eingeklappt");
    await click("#user-next");
    await waitFor(`Boolean(document.querySelector("#user-summary")) && document.querySelector("#user-summary").innerText.includes("E2E Lehrkraft") && document.querySelector("#user-summary").innerText.includes("e2e.lehrkraft") && document.querySelector("#user-summary").innerText.includes("Lehrkraft") && /Berechtigungen/i.test(document.querySelector("#user-summary").innerText) && !/Ausdrücklich verweigert/i.test(document.querySelector("#user-summary").innerText)`, "Assistent Übersicht");
    if (await evaluate(`document.querySelector("#user-summary").innerText.includes("WizardTest2026!")`)) throw new Error("Passwort darf nicht in der Zusammenfassung stehen.");
    await click("#user-back");
    await waitFor(`document.querySelector("#user-wizard-progress")?.textContent.includes("Schritt 3 von 4")`, "Assistent zurück");
    await click("#user-next");
    await waitFor(`document.querySelector("#user-wizard-progress")?.textContent.includes("Schritt 4 von 4")`, "Assistent wieder in der Übersicht");
    await click("#user-save");
    await waitFor(`!document.querySelector("#user-wizard") && document.body.innerText.includes("E2E Lehrkraft")`, "Benutzer angelegt", 15000);
    await evaluate(`(() => {
      const row = [...document.querySelectorAll("tr")].find((entry) => entry.innerText.includes("E2E Lehrkraft"));
      row?.querySelector("[data-edit-user]")?.click();
    })()`);
    await waitFor(`Boolean(document.querySelector("#user-form")) && Boolean(document.querySelector("#user-activity-card")) && document.querySelector("#user-name")?.value === "E2E Lehrkraft" && document.querySelector("#user-username").disabled`, "Benutzer verwalten");
    if ((await evaluate(`document.querySelector("#user-username").parentElement.classList.contains("field") && document.querySelectorAll("#user-form > .field").length >= 10`)) !== true) throw new Error("Bearbeiten-Formular ist fehlerhaft aufgebaut.");
    await waitFor(`Boolean(document.querySelector('details[data-perm-group][open]')) && document.querySelector('[data-perm="inventory.view"]')?.checked && [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Inventar"))?.querySelector("[data-perm-count]")?.textContent.includes("1 von 3")`, "Berechtigungsgruppe beim Bearbeiten geöffnet");
    await click("[data-perm-collapse-all]");
    await waitFor(`[...document.querySelectorAll("details[data-perm-group]")].every((el) => !el.open)`, "Berechtigungsgruppen beim Bearbeiten eingeklappt");
    await setValue("#user-name", "E2E Lehrkraft Neu");
    await clearToasts();
    await click("#user-save");
    await waitFor(`[...document.querySelectorAll("#toast-root .toast")].some((el) => el.innerText.includes("Benutzer aktualisiert"))`, "Benutzer aktualisiert", 15000);
    await go("/admin/users");
    await waitFor(`[...document.querySelectorAll("tr")].some((entry) => entry.innerText.includes("E2E Lehrkraft Neu"))`, "Benutzerliste aktualisiert", 15000);
  });

  await step("Berechtigungsgruppe erstellen, zuordnen, bearbeiten und löschen", async () => {
    await go("/admin/users");
    await waitFor(`Boolean(document.querySelector("#manage-presets")) && document.body.innerText.includes("E2E Lehrkraft Neu")`, "Benutzerliste für Gruppen");
    await click("#manage-presets");
    await waitFor(`Boolean(document.querySelector("#new-preset"))`, "Vorlagenliste");
    await click("#new-preset");
    await waitFor(`Boolean(document.querySelector("#preset-edit-name")) && !document.querySelector("#preset-edit-name").value`, "Neue Vorlage");
    await setValue("#preset-edit-name", "E2E Gruppe");
    await setValue("#preset-edit-description", "Browser-Test für Gruppenrechte");
    await evaluate(`(() => { const group = [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Support")); group?.querySelector("summary")?.click(); })()`);
    await waitFor(`[...document.querySelectorAll("details[data-perm-group]")].some((el) => el.innerText.includes("Support") && el.open)`, "Rechtegruppe in Vorlage geöffnet");
    await evaluate(`document.querySelector('[data-perm="tickets.view_all"]')?.click()`);
    await waitFor(`document.querySelector('[data-perm="tickets.view_all"]')?.checked && [...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Support"))?.querySelector("[data-perm-count]")?.textContent.includes("1 von 4 ausgewählt")`, "Recht in Vorlage ausgewählt");
    await click("#preset-edit-save");
    await waitFor(`!document.querySelector("#preset-form") && !document.querySelector(".modal-backdrop") && Boolean(document.querySelector("#manage-presets"))`, "Vorlage erstellt", 15000);
    await sleep(300);

    await evaluate(`(() => {
      const row = [...document.querySelectorAll("tr")].find((entry) => entry.innerText.includes("E2E Lehrkraft Neu"));
      row?.querySelector("[data-edit-user]")?.click();
    })()`);
    await waitFor(`Boolean(document.querySelector("[data-user-preset]")) && Boolean(document.querySelector("#user-preset-info"))`, "Gruppenauswahl im Benutzerformular");
    const selected = await evaluate(`(() => {
      const box = [...document.querySelectorAll("[data-user-preset]")].find((entry) => entry.closest("label")?.innerText.includes("E2E Gruppe"));
      if (!box) return false;
      if (!box.checked) box.click();
      return true;
    })()`);
    if (!selected) throw new Error("Die neue Gruppe ist im Benutzerformular nicht wählbar.");
    await waitFor(`document.querySelector("#user-preset-info")?.innerText.includes("E2E Gruppe") && document.querySelector("#user-preset-info")?.innerText.includes("Support")`, "Gruppenrechte im Benutzerformular angezeigt");
    await clearToasts();
    await click("#user-save");
    await waitFor(`[...document.querySelectorAll("#toast-root .toast")].some((el) => el.innerText.includes("Benutzer aktualisiert"))`, "Gruppe gespeichert", 15000);
    await go("/admin/users");
    await waitFor(`[...document.querySelectorAll("tr")].some((entry) => entry.innerText.includes("E2E Lehrkraft Neu") && entry.innerText.includes("E2E Gruppe"))`, "Gruppe zugeordnet", 15000);

    await click("#manage-presets");
    await waitFor(`document.body.innerText.includes("E2E Gruppe") && document.body.innerText.includes("1 Mitglied(er)")`, "Mitgliedszahl in Vorlagenliste");
    await evaluate(`(() => {
      const row = [...document.querySelectorAll(".list-item")].find((entry) => entry.innerText.includes("E2E Gruppe"));
      row?.querySelector("[data-edit-preset]")?.click();
    })()`);
    await waitFor(`document.querySelector("#preset-edit-name")?.value === "E2E Gruppe" && document.querySelector('[data-perm="tickets.view_all"]')?.checked`, "Vorlage bearbeiten");
    await evaluate(`document.querySelector('[data-perm="tickets.manage"]')?.click()`);
    await waitFor(`[...document.querySelectorAll("details[data-perm-group]")].find((el) => el.innerText.includes("Support"))?.querySelector("[data-perm-count]")?.textContent.includes("2 von 4 ausgewählt")`, "Zweites Recht in Vorlage ausgewählt");
    await click("#preset-edit-save");
    await waitFor(`document.body.innerText.includes("1 zugeordnete Benutzer sofort aktualisiert") && !document.querySelector("#preset-form") && Boolean(document.querySelector("#manage-presets"))`, "Vorlage gespeichert", 15000);
    await sleep(300);

    await click("#manage-presets");
    await waitFor(`document.body.innerText.includes("E2E Gruppe") && document.body.innerText.includes("2 Berechtigung(en)") && document.body.innerText.includes("1 Mitglied(er)")`, "Bearbeitete Vorlage in Liste");
    await evaluate(`(() => {
      const row = [...document.querySelectorAll(".list-item")].find((entry) => entry.innerText.includes("E2E Gruppe"));
      row?.querySelector("[data-delete-preset]")?.click();
    })()`);
    await waitFor(`Boolean(document.querySelector("#confirm-yes"))`, "Löschen bestätigen");
    await click("#confirm-yes");
    await waitFor(`!document.querySelector(".modal-backdrop") && Boolean(document.querySelector("#manage-presets"))`, "Vorlage gelöscht", 15000);
    await sleep(300);
    await click("#manage-presets");
    await waitFor(`Boolean(document.querySelector("#new-preset")) && ![...document.querySelectorAll(".list-item")].some((entry) => entry.innerText.includes("E2E Gruppe"))`, "Gelöschte Vorlage verschwunden");
    await click(".modal-foot [data-close]");
    await waitFor(`!document.querySelector(".modal-backdrop") && ![...document.querySelectorAll("tr")].some((entry) => entry.innerText.includes("E2E Lehrkraft Neu") && entry.innerText.includes("E2E Gruppe"))`, "Gruppenzuordnung entfernt");
  });

  await step("Erklärungsseite als Erweiterung öffnen und einbetten", async () => {
    await go("/plugins/erklaerung");
    await waitFor(`Boolean(document.querySelector("#erklaerung-page")) && Boolean(document.querySelector("#erklaerung-frame"))`, "Erklärungsseite", 15000);
    await waitFor(
      `(() => { const frame = document.querySelector("#erklaerung-frame"); const doc = frame && frame.contentDocument; return Boolean(doc && /TEC Station/.test(doc.title || "") && doc.querySelector("#einbinden")); })()`,
      "Eingebettete Erklärungsseite",
      15000,
    );
  });

  await step("Erweiterung per GitHub-Link installieren, anwenden und entfernen", async () => {
    await go("/admin/settings?tab=plugins");
    await waitFor(`Boolean(document.querySelector("#plugins-page")) && Boolean(document.querySelector("#plugin-github-url")) && !document.querySelector("#plugin-file") && /Erweiterung per GitHub-Link installieren/i.test(document.body.innerText)`, "Plugin-Seite");
    const pluginZip = makeStoredZip([
      {
        name: "plugin.json",
        data: JSON.stringify({
          id: "e2e-helper",
          name: "E2E-Helfer",
          version: "1.0.0",
          description: "Browser-Smoke-Test",
          author: "TEC E2E",
          permission: "authenticated",
          server: "server.js",
          client: "client.js",
        }),
      },
      {
        name: "server.js",
        data: 'export default function activate(api) { api.get("/ping", (ctx) => ctx.json({ ok: true, user: ctx.user.username, app: "e2e" })); }\n',
      },
      {
        name: "client.js",
        data: `export default function register(host) {
  host.registerNav({ label: "E2E-Helfer", icon: "star" });
  host.registerPage({
    title: "E2E-Helfer",
    async load() { return host.api.get("/ping"); },
    render(data) {
      return \`<div class="page" id="e2e-plugin-page"><div class="card"><div class="card-body">
        <h3>\${host.esc(host.plugin.name)}</h3><p>\${host.esc(data.user)} · \${host.esc(data.app)}</p>
      </div></div></div>\`;
    },
  });
}\n`,
      },
    ]);
    pluginZipBytes = pluginZip;
    await setValue("#plugin-github-url", "https://github.com/Gewinnernoah/tecstation-plugin-e2e-helper");
    await click("#plugin-github-install");
    // The server downloads the release, activates it and broadcasts the plugin change.
    await waitFor(`Boolean(document.querySelector('[data-nav-path="/plugins/e2e-helper"]')) && document.querySelector("#plugins-page") && Boolean(document.querySelector('[data-plugin-card="e2e-helper"]'))`, "Plugin in Navigation und Admin-Liste", 15000);
    await go("/plugins/e2e-helper");
    await waitFor(`Boolean(document.querySelector("#e2e-plugin-page")) && /e2e\.admin/.test(document.body.innerText) && /e2e/.test(document.body.innerText)`, "Plugin-Seite mit Live-API", 15000);
    await go("/admin/settings?tab=plugins");
    await waitFor(`Boolean(document.querySelector("#plugins-page")) && Boolean(document.querySelector('[data-plugin-card="e2e-helper"]'))`, "Plugin in Admin-Liste", 10000);
    await click('[data-plugin-card="e2e-helper"] [data-remove-plugin="e2e-helper"]');
    await waitFor(`Boolean(document.querySelector("#confirm-yes"))`, "Bestätigungsdialog Plugin entfernen", 10000);
    await click("#confirm-yes");
    await waitFor(`!document.querySelector('[data-nav-path="/plugins/e2e-helper"]') && Boolean(document.querySelector("#plugins-page")) && !document.querySelector('[data-plugin-card="e2e-helper"]')`, "Plugin entfernt", 15000);
  });

  await step("Ausleihe und Rückgabe über die Ausleihtheke", async () => {
    await go("/lending");
    await waitFor(`Boolean(document.querySelector("#desk-scan")) && document.body.innerText.includes("Ausleihtheke")`, "Ausleihtheke");
    const inventory = await browserJson("/api/inventory/items?status=available&limit=100");
    const item = (inventory.items || []).find((entry: any) => entry.status === "available" && entry.inv_no);
    if (!item) throw new Error("Kein verfügbares Gerät für die Ausleihe gefunden.");
    await clearToasts();
    await setValue("#desk-scan", item.inv_no);
    await pressEnter("#desk-scan");
    await waitFor(`Boolean(document.querySelector("#scan-output [data-scan-lend]"))`, "Scan-Ergebnis mit Ausgabeaktion");
    await click("#scan-output [data-scan-lend]");
    await waitFor(`Boolean(document.querySelector("#quick-lend")) && Boolean(document.querySelector('[data-combobox="teacher_id"]'))`, "Schnellausgabe-Formular");
    if (!(await selectCombobox('[data-combobox="teacher_id"]'))) throw new Error("Keine Lehrkraft für die Schnellausgabe gefunden.");
    await click("#ql-create");
    await waitFor(`Boolean(document.querySelector("#issue-confirm")) && Boolean(document.querySelector("#sig-canvas"))`, "Übergabedialog mit Unterschrift", 15000);
    if (await evaluate(`Boolean(document.querySelector("#override-reason"))`)) await setValue("#override-reason", "E2E: Übergabe außerhalb der Pause");
    await drawSignature();
    await click("#issue-confirm");
    await waitFor(`!document.querySelector("#issue-confirm") && [...document.querySelectorAll("#toast-root .toast")].some((el) => /ausgegeben/.test(el.innerText))`, "Ausleihe ausgegeben", 15000);
    const issued = await browserJson(`/api/lending/scan?code=${encodeURIComponent(item.inv_no)}`);
    if (!issued.active_loan) throw new Error("Ausleihe ist nach der Übergabe nicht aktiv.");
    await waitFor(`document.querySelector("#scan-output")?.innerText.includes("Scannen Sie ein Gerät")`, "Ausleihtheke nach Übergabe", 15000);
    await clearToasts();
    await setValue("#desk-scan", item.inv_no);
    await pressEnter("#desk-scan");
    await waitFor(`Boolean(document.querySelector("#scan-output [data-scan-return]"))`, "Scan-Ergebnis mit Rückgabeaktion", 15000);
    await click("#scan-output [data-scan-return]");
    await waitFor(`Boolean(document.querySelector("#return-confirm")) && Boolean(document.querySelector("#sig-canvas"))`, "Rückgabedialog mit Unterschrift", 15000);
    if (await evaluate(`Boolean(document.querySelector("#override-reason"))`)) await setValue("#override-reason", "E2E: Rückgabe außerhalb der Pause");
    await drawSignature();
    await click("#return-confirm");
    await waitFor(`!document.querySelector("#return-confirm") && [...document.querySelectorAll("#toast-root .toast")].some((el) => /Rückgabe abgeschlossen/.test(el.innerText))`, "Rückgabe abgeschlossen", 15000);
    const returned = await browserJson(`/api/lending/scan?code=${encodeURIComponent(item.inv_no)}`);
    if (returned.active_loan) throw new Error("Ausleihe ist nach der Rückgabe noch aktiv.");
    if (returned.item?.status !== "available") throw new Error(`Gerät hat nach Rückgabe den Status ${returned.item?.status}.`);
  });

  await step("Inventur starten, scannen und abschließen", async () => {
    await go("/inventory?tab=audits");
    await waitFor(`Boolean(document.querySelector("#start-audit"))`, "Inventur-Reiter", 15000);
    await click("#start-audit");
    await waitFor(`Boolean(document.querySelector("#audit-storage")) && Boolean(document.querySelector("#audit-start"))`, "Inventur starten");
    await click("#audit-start");
    await waitFor(`Boolean(document.querySelector("#audit-scan"))`, "Inventurdialog", 15000);
    const inventory = await browserJson("/api/inventory/items?status=available&limit=20");
    const item = (inventory.items || [])[0];
    if (!item) throw new Error("Kein Gerät für die Inventur gefunden.");
    await clearToasts();
    await setValue("#audit-scan", item.inv_no);
    await pressEnter("#audit-scan");
    await waitFor(`[...document.querySelectorAll("#toast-root .toast")].some((el) => /gescannt/.test(el.innerText))`, "Gerät inventarisiert", 15000);
    await click("#finish-audit");
    await waitFor(`Boolean(document.querySelector("#audit-signature")) && Boolean(document.querySelector("#audit-signature-save"))`, "Inventur unterschreiben", 15000);
    await drawSignature("#audit-signature");
    await click("#audit-signature-save");
    await waitFor(`[...document.querySelectorAll("#toast-root .toast")].some((el) => /Inventur abgeschlossen/.test(el.innerText))`, "Inventur abgeschlossen", 15000);
    await waitFor(`Boolean(document.querySelector(".audit-report-preview"))`, "Inventurbericht nach Abschluss", 15000);
    await click(".modal-foot [data-close]");
    await waitFor(`!document.querySelector(".modal-backdrop")`, "Inventurdialog geschlossen", 15000);
    await waitFor(`document.querySelector("#view-root")?.innerText.includes("Abgeschlossen")`, "Abgeschlossene Inventur in der Liste", 15000);
  });

  await step("Zwei-Faktor-Authentifizierung einrichten und anmelden", async () => {
    await go("/account");
    await waitFor(`Boolean(document.querySelector("#setup-2fa"))`, "Kontoseite mit 2FA-Einrichtung", 15000);
    await click("#setup-2fa");
    await waitFor(`Boolean(document.querySelector("#totp-setup-password"))`, "Passwortbestätigung für 2FA");
    await setValue("#totp-setup-password", password);
    await click("#totp-setup-next");
    await waitFor(`Boolean(document.querySelector(".twofactor-secret")) && Boolean(document.querySelector("#totp-enable-code"))`, "TOTP-Schlüssel", 15000);
    const secret = await evaluate(`document.querySelector(".twofactor-secret")?.textContent?.replaceAll(" ", "").trim() || ""`);
    if (!secret) throw new Error("TOTP-Schlüssel konnte nicht gelesen werden.");
    await setValue("#totp-enable-code", totpCode(secret, 0));
    await click("#totp-enable");
    await waitFor(`document.querySelectorAll(".twofactor-codes code").length >= 8`, "Recovery-Codes", 15000);
    const recoveryCount = await evaluate(`document.querySelectorAll(".twofactor-codes code").length`);
    if (recoveryCount < 8) throw new Error("Zu wenige Recovery-Codes angezeigt.");
    await click("#totp-finish");
    await waitFor(`!document.querySelector(".modal-backdrop") && Boolean(document.querySelector("#disable-2fa"))`, "2FA aktiv");
    const twoFactor = await browserJson("/api/auth/2fa");
    if (!twoFactor.enabled) throw new Error("2FA ist nach der Einrichtung nicht aktiv.");
    await go("/dashboard");
    await waitFor(`location.hash === "#/dashboard" && Boolean(document.querySelector(".dash-shortcuts"))`, "Dashboard vor Abmeldung");
    await click("#user-avatar");
    await waitFor(`location.hash === "#/account" && Boolean(document.querySelector("#account-logout"))`, "Kontoseite nach Konto-Symbol", 15000);
    await click("#account-logout");
    await waitFor(`Boolean(document.querySelector("#login-form"))`, "Anmeldeseite nach Abmeldung", 15000);
    await setValue("#username", "e2e.admin");
    await setValue("#password", password);
    await click("#login-form button[type=submit]");
    await waitFor(`Boolean(document.querySelector("#twofactor-step")) && !document.querySelector("#twofactor-step").classList.contains("hidden") && Boolean(document.querySelector("#twofactor-token")?.value)`, "Zwei-Faktor-Schritt", 15000);
    await setValue("#twofactor-code", totpCode(secret, 1));
    await click("#twofactor-form button[type=submit]");
    await waitFor(`Boolean(document.querySelector("#shell")) && Boolean(document.querySelector(".dash-shortcuts"))`, "Anmeldung mit 2FA", 20000);
  });

  await step("Sicherung erstellen und wiederherstellen", async () => {
    await go("/admin/diagnostics");
    await waitFor(`Boolean(document.querySelector("#backup-now"))`, "Diagnoseseite", 15000);
    await clearToasts();
    await click("#backup-now");
    await waitFor(`[...document.querySelectorAll("#toast-root .toast")].some((el) => el.innerText.includes("Sicherung erstellt und geprüft"))`, "Sicherung erstellt", 30000);
    if (await evaluate(`Boolean(document.querySelector('[data-maintenance="verify-backup"]'))`)) {
      await clearToasts();
      await click('[data-maintenance="verify-backup"]');
      await waitFor(`[...document.querySelectorAll("#toast-root .toast")].some((el) => el.innerText.includes("Wiederherstellungsprüfung erfolgreich"))`, "Wiederherstellungsprüfung", 30000);
    }
    // Change data after the backup so the restore must visibly roll this change back.
    await go("/tickets");
    await waitFor(`Boolean(document.querySelector("#new-ticket"))`, "Ticketseite für Änderung nach der Sicherung", 15000);
    await click("#new-ticket");
    await waitFor(`Boolean(document.querySelector("#ticket-form"))`, "Ticketformular für Änderung nach der Sicherung");
    await setValue("#ticket-title", "E2E Nach Sicherung");
    await setValue("#ticket-description", "Diese Änderung muss bei der Wiederherstellung verschwinden.");
    if (!(await selectCombobox('[data-combobox="ticket-room"]'))) throw new Error("Kein Raum für das Ticket nach der Sicherung verfügbar.");
    await click("#ticket-submit");
    await waitFor(`location.hash.startsWith("#/tickets/") && document.body.innerText.includes("E2E Nach Sicherung")`, "Ticket nach Sicherung angelegt", 15000);
    const backupPath = latestBackupPath();
    if (!backupPath) throw new Error("Keine Sicherungsdatei gefunden.");
    await client.send("Page.navigate", { url: "about:blank" });
    await sleep(250);
    await stopServer();
    const restore = Bun.spawnSync({
      cmd: [process.execPath, "run", "tools/restore-backup.ts", backupPath, "--yes"],
      cwd: root,
      env: { ...serverEnv, TEC_VAULT_KEY: "" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = restore.stdout.toString();
    const err = restore.stderr.toString();
    if (restore.exitCode !== 0) throw new Error(`Wiederherstellung fehlgeschlagen (${restore.exitCode}): ${(err || out).slice(-1200)}`);
    if (!/Restore abgeschlossen/.test(out)) throw new Error(`Wiederherstellung ohne Erfolgsmeldung: ${out.slice(-600)}`);
    await startServer();
    await client.send("Page.navigate", { url: `${base}/` });
    await waitFor(`Boolean(document.querySelector("#shell")) && Boolean(document.querySelector(".dash-shortcuts"))`, "Anwendung nach Wiederherstellung", 25000);
    await go("/tickets");
    await waitFor(`Boolean(document.querySelector("#new-ticket")) && document.querySelector("#view-root")?.innerText.includes("E2E Ticket")`, "Ticket nach Wiederherstellung", 15000);
    if (await evaluate(`document.querySelector("#view-root")?.innerText.includes("E2E Nach Sicherung")`)) {
      throw new Error("Die Änderung nach der Sicherung ist durch die Wiederherstellung nicht verschwunden.");
    }
    await go("/admin/users");
    await waitFor(`document.body.innerText.includes("E2E Lehrkraft Neu")`, "Benutzer nach Wiederherstellung", 15000);
  });

  if (pageErrors.length) {
    throw new Error(`Konsolenfehler im Browser:\n${pageErrors.slice(0, 8).map((line) => `  - ${line}`).join("\n")}`);
  }
}

try {
  await run();
  console.log("E2E-Smoke-Test erfolgreich.");
} catch (error: any) {
  console.error(`\nE2E-Smoke-Test fehlgeschlagen: ${error?.message || error}`);
  if (pageErrors.length) console.error(`Browserfehler:\n${pageErrors.slice(0, 8).map((line) => `  - ${line}`).join("\n")}`);
  if (server?.exitCode !== null) {
    const stderr = server?.stderr ? await new Response(server.stderr as any).text().catch(() => "") : "";
    if (stderr) console.error(stderr.slice(-1200));
  }
  process.exitCode = 1;
} finally {
  client?.close();
  try {
    browser?.kill();
  } catch {}
  try {
    server?.kill();
  } catch {}
  await sleep(250);
  try {
    pluginGithubServer?.stop(true);
  } catch {}
  try {
    rmSync(e2eRoot, { recursive: true, force: true });
  } catch {}
}
