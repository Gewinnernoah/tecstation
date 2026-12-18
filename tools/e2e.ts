import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Browser smoke test for TEC Station.
 *
 * Starts an isolated server with a temporary data directory, launches a local
 * Chromium browser in headless mode and controls it through the DevTools
 * protocol. It covers setup, login state, navigation with lazy views and the
 * main create flows. If no browser is installed the test exits successfully
 * with a clear skip message.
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
let server: ReturnType<typeof Bun.spawn> | null = null;
let browser: ReturnType<typeof Bun.spawn> | null = null;
let client: CdpClient | null = null;

type CdpClient = {
  send: (method: string, params?: Record<string, any>) => Promise<any>;
  on: (method: string, handler: (params: any) => void) => void;
  close: () => void;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  const snippet = await evaluate(`document.querySelector("#view-root")?.innerText?.slice(0, 500) || document.body?.innerText?.slice(0, 500)`).catch(() => "");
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
  server = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "test",
      TEC_DATA_DIR: dataDir,
      TEC_VAULT_KEY: "",
      TEC_BACKUP_PASSPHRASE: "e2e-test-passphrase-2026",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const health = await waitForHttp(`${base}/healthz`, 20000);
  if (!health.ok) throw new Error("Server meldet nicht ok.");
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
    await waitFor(`document.querySelectorAll(".nav-link").length >= 10 && Boolean(document.querySelector(".quick-start")) && /Schnellstart/i.test(document.body.innerText)`, "Navigation und Schnellstart");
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
    const room = await evaluate(`(() => {
      const select = document.querySelector("#ticket-room");
      if (!select) return false;
      const option = [...select.options].find((entry) => entry.value);
      if (!option) return false;
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    if (!room) throw new Error("Kein Raum für das Ticket verfügbar.");
    await click("#ticket-submit");
    await waitFor(`location.hash.startsWith("#/tickets/") && document.body.innerText.includes("E2E Ticket")`, "Ticket gespeichert", 15000);
  });

  await step("Selten genutzte Bereiche nachladen", async () => {
    await go("/prints");
    await waitFor(`document.querySelector("#new-print") || document.body.innerText.includes("3D-Druck")`, "3D-Druck");
    await go("/rooms");
    await waitFor(`document.querySelector("#add-room") || document.body.innerText.includes("Räume & Gebäude")`, "Räume");
    await go("/admin/users");
    await waitFor(`document.body.innerText.includes("Benutzer") && document.querySelector("#view-root .page")`, "Benutzerverwaltung");
    await go("/vault");
    await waitFor(`document.querySelector("#view-root .page") && !document.querySelector(".skeleton")`, "Passwortmanager");
    await go("/my-day");
    await waitFor(`document.body.innerText.includes("Mein Tag")`, "Mein Tag");
    await go("/scan");
    await waitFor(`document.querySelector("#mobile-scan-input")`, "Mobiler Scan");
    await go("/admin/audit");
    await waitFor(`document.querySelector("#view-root .page") && !document.querySelector(".skeleton")`, "Audit-Protokoll");
    await go("/system-check");
    await waitFor(`document.querySelector(".system-check, .system-check-list") || /Systemcheck/i.test(document.body.innerText)`, "Systemcheck");
    await go("/dashboard");
    await waitFor(`Boolean(document.querySelector(".quick-start")) && /Schnellstart/i.test(document.body.innerText)`, "Zurück auf dem Dashboard");
  });

  await step("Erweiterung hochladen, automatisch anwenden und entfernen", async () => {
    await go("/admin/plugins");
    await waitFor(`Boolean(document.querySelector("#plugins-page")) && document.querySelector("#plugin-file") && /Erweiterung hinzufügen/i.test(document.body.innerText)`, "Plugin-Seite");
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
    const pluginZipPath = join(e2eRoot, "e2e-helper.zip");
    writeFileSync(pluginZipPath, pluginZip);
    const documentNode = await client!.send("DOM.getDocument", { depth: 1 });
    const fileInputNode = await client!.send("DOM.querySelector", { nodeId: documentNode.root.nodeId, selector: "#plugin-file" });
    if (!fileInputNode?.nodeId) throw new Error("Plugin-Dateifeld nicht gefunden.");
    await client!.send("DOM.setFileInputFiles", { nodeId: fileInputNode.nodeId, files: [pluginZipPath] });
    // The server broadcasts a plugin change; the client reloads its plugin registrations.
    await waitFor(`Boolean(document.querySelector('[data-nav-path="/plugins/e2e-helper"]')) && document.querySelector("#plugins-page") && Boolean(document.querySelector('[data-plugin-card="e2e-helper"]'))`, "Plugin in Navigation und Admin-Liste", 15000);
    await go("/plugins/e2e-helper");
    await waitFor(`Boolean(document.querySelector("#e2e-plugin-page")) && /e2e\.admin/.test(document.body.innerText) && /e2e/.test(document.body.innerText)`, "Plugin-Seite mit Live-API", 15000);
    await go("/admin/plugins");
    await waitFor(`Boolean(document.querySelector("#plugins-page")) && Boolean(document.querySelector('[data-plugin-card="e2e-helper"]'))`, "Plugin in Admin-Liste", 10000);
    await click('[data-plugin-card="e2e-helper"] [data-remove-plugin="e2e-helper"]');
    await waitFor(`Boolean(document.querySelector("#confirm-yes"))`, "Bestätigungsdialog Plugin entfernen", 10000);
    await click("#confirm-yes");
    await waitFor(`!document.querySelector('[data-nav-path="/plugins/e2e-helper"]') && Boolean(document.querySelector("#plugins-page")) && !document.querySelector('[data-plugin-card="e2e-helper"]')`, "Plugin entfernt", 15000);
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
    const stderr = server?.stderr ? await new Response(server.stderr).text().catch(() => "") : "";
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
    rmSync(e2eRoot, { recursive: true, force: true });
  } catch {}
}
