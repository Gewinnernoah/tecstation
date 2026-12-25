/**
 * Repeatable concurrent smoke load test against a temporary data directory.
 *
 * Usage:
 *   bun run load-test
 *   LOAD_CLIENTS=12 LOAD_ROUNDS=3 bun run load-test
 *
 * Never touches the real data directory. Starts a production-mode server on a
 * random loopback port and exercises login, inventory create/scan, loans,
 * tickets, print uploads, list views, metrics and a full backup verification.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const moduleUrl = (path: string) => new URL(path, `file:///${root.replace(/\\/g, "/")}/`).href;
const clients = Math.max(1, Math.min(32, Number(process.env.LOAD_CLIENTS) || 8));
const rounds = Math.max(1, Math.min(20, Number(process.env.LOAD_ROUNDS) || 5));
const port = 19000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
const token = "load-test-metrics-token";
const passphrase = "load-test-passphrase-2026";
const tempDir = mkdtempSync(join(tmpdir(), "tec-load-"));
const env = {
  ...process.env,
  TEC_DATA_DIR: tempDir,
  TEC_VAULT_KEY: "",
  TEC_BACKUP_PASSPHRASE: passphrase,
  TEC_BACKUP_PASSPHRASE_FILE: "",
  TEC_METRICS_TOKEN: token,
  TEC_SQLITE_SYNCHRONOUS: "NORMAL",
  NODE_ENV: "production",
  PORT: String(port),
  HOST: "127.0.0.1",
};

const samples: Record<string, number[]> = {};
const failures: string[] = [];
let server: ReturnType<typeof Bun.spawn> | null = null;

function record(kind: string, ms: number) {
  (samples[kind] ||= []).push(ms);
}

function summary(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    count: values.length,
    avg_ms: Math.round(avg * 100) / 100,
    p95_ms: Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] * 100) / 100,
    max_ms: Math.round(sorted[sorted.length - 1] * 100) / 100,
  };
}

function metric(text: string, prefix: string): number {
  const line = text.split("\n").find((entry) => entry.startsWith(prefix));
  return line ? Number(line.slice(prefix.length).trim()) : NaN;
}

function cubeStl(): string {
  const vertices = [
    [0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0],
    [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
    [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ];
  const lines = ["solid cube"];
  for (const face of faces) {
    lines.push("facet normal 0 0 0", "outer loop");
    for (const index of face) lines.push(`vertex ${vertices[index].join(" ")}`);
    lines.push("endloop", "endfacet");
  }
  lines.push("endsolid cube");
  return lines.join("\n");
}

async function cleanup() {
  try {
    if (server && server.exitCode === null) {
      server.kill();
      await Promise.race([server.exited, Bun.sleep(3000)]);
    }
  } catch {
    /* server already stopped */
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      rmSync(tempDir, { recursive: true, force: true });
      return;
    } catch {
      await Bun.sleep(200);
    }
  }
  console.warn(`Temporäres Verzeichnis konnte nicht gelöscht werden: ${tempDir}`);
}

let exitCode = 0;
try {
  const seedScript = `
    import { db, q, uid, now } from ${JSON.stringify(moduleUrl("src/server/db.ts"))};
    import { hashPassword } from ${JSON.stringify(moduleUrl("src/server/auth.ts"))};
    const passwordHash = await hashPassword("LoadTest2026!");
    for (let i = 1; i <= ${clients}; i++) {
      q("INSERT INTO users (id, username, display_name, role, password_hash, active, created_at) VALUES (?,?,?,?,?,?,?)")
        .run(uid(), "loadtest" + i, "Lasttest " + i, "admin", passwordHash, 1, now());
    }
    db.close();
  `;
  const seed = Bun.spawnSync({ cmd: [process.execPath, "-e", seedScript], cwd: root, env, stdout: "pipe", stderr: "pipe" });
  if (seed.exitCode !== 0) throw new Error(`Testdaten konnten nicht angelegt werden: ${seed.stderr.toString()}`);

  server = Bun.spawn({
    cmd: [process.execPath, "run", "src/server/index.ts"],
    cwd: root,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(`Server vorzeitig beendet: ${await new Response(server.stderr as any).text()}`);
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* still starting */
    }
    await Bun.sleep(150);
  }
  if (!(await fetch(`${base}/healthz`)).ok) throw new Error("Server wurde nicht rechtzeitig bereit.");

  const readMetrics = async () => {
    const response = await fetch(`${base}/metrics`, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`/metrics antwortet HTTP ${response.status}`);
    const text = await response.text();
    return {
      rss_bytes: metric(text, "tecstation_process_resident_memory_bytes "),
      db_main_bytes: metric(text, 'tecstation_database_size_bytes{kind="main"} '),
      db_wal_bytes: metric(text, 'tecstation_database_size_bytes{kind="wal"} '),
      sessions: metric(text, "tecstation_sessions_active "),
      requests: metric(text, "tecstation_http_requests_total "),
    };
  };

  async function timed<T>(kind: string, fn: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      const value = await fn();
      record(kind, performance.now() - start);
      return value;
    } catch (error) {
      record(kind, performance.now() - start);
      failures.push(`${kind}: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }

  async function request(method: string, path: string, options: { cookie?: string; json?: any; form?: FormData } = {}) {
    const headers: Record<string, string> = { origin: base };
    if (options.cookie) headers.cookie = options.cookie;
    let body: BodyInit | undefined;
    if (options.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(options.json);
    } else if (options.form) {
      body = options.form;
    }
    const response = await fetch(base + path, { method, headers, body });
    const text = await response.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, data, headers: response.headers };
  }

  async function expectStatus<T extends { status: number; data: any }>(label: string, promise: Promise<T>, allowed = [200, 201]): Promise<T> {
    const result = await promise;
    if (!allowed.includes(result.status)) {
      throw new Error(`${label} HTTP ${result.status}: ${JSON.stringify(result.data).slice(0, 300)}`);
    }
    return result;
  }

  const before = await readMetrics();
  const stl = cubeStl();
  const started = performance.now();
  const cookies: string[] = [];
  await Promise.all(
    Array.from({ length: clients }, async (_, index) => {
      const username = `loadtest${index + 1}`;
      const login = await timed("login", () =>
        expectStatus("login", request("POST", "/api/auth/login", { json: { username, password: "LoadTest2026!" } }), [200]),
      );
      const cookie = login.headers.get("set-cookie")?.split(";", 1)[0] || "";
      if (!cookie) throw new Error(`Keine Sitzung für ${username}`);
      cookies[index] = cookie;
      for (let round = 1; round <= rounds; round++) {
        const itemResult = await timed("item_create", () =>
          expectStatus(
            "item_create",
            request("POST", "/api/inventory/items", {
              cookie,
              json: {
                name: `Lasttest Gerät ${index + 1}-${round}`,
                category: "Beamer",
                serial: `LOAD-${index + 1}-${round}`,
                model: "LT-1",
              },
            }),
            [201],
          ),
        );
        const item = itemResult.data.item;
        const scan = await timed("inventory_scan", () =>
          expectStatus(
            "inventory_scan",
            request("GET", `/api/lending/scan?code=${encodeURIComponent(item.inv_no || item.inventory_number)}`, { cookie }),
            [200],
          ),
        );
        if (!scan.data.item) throw new Error("Scan lieferte kein Gerät.");
        await timed("loan_create", () =>
          expectStatus(
            "loan_create",
            request("POST", "/api/lending/loans", {
              cookie,
              json: { items: [item.id], starts_at: Date.now() + 3600000, duration_minutes: 60, auto_approve: true },
            }),
            [200, 201],
          ),
        );
        await timed("ticket_create", () =>
          expectStatus(
            "ticket_create",
            request("POST", "/api/tickets", {
              cookie,
              json: {
                category: "technical_question",
                title: `Lasttest Ticket ${index + 1}-${round}`,
                description: "Automatischer Lasttest auf einer temporären Datenbank.",
              },
            }),
            [201],
          ),
        );
        const form = new FormData();
        form.set("title", `Lasttest Druck ${index + 1}-${round}`);
        form.set("grams", "10");
        form.set("notes", "Lasttest");
        form.set("file", new Blob([stl], { type: "model/stl" }), `loadtest-${index + 1}-${round}.stl`);
        await timed("print_upload", () =>
          expectStatus("print_upload", request("POST", "/api/prints", { cookie, form }), [200, 201]),
        );
        await timed("list_items", () => expectStatus("list_items", request("GET", "/api/inventory/items?limit=20", { cookie }), [200]));
        await timed("list_loans", () => expectStatus("list_loans", request("GET", "/api/lending/loans", { cookie }), [200]));
        await timed("list_tickets", () => expectStatus("list_tickets", request("GET", "/api/tickets", { cookie }), [200]));
        await timed("list_prints", () => expectStatus("list_prints", request("GET", "/api/prints", { cookie }), [200]));
      }
    }),
  );
  const workloadMs = Math.round(performance.now() - started);
  const afterWorkload = await readMetrics();

  const backupStart = performance.now();
  const backup = await expectStatus("backup", request("POST", "/api/admin/backup", { cookie: cookies[0] }), [200]);
  const backupMs = Math.round(performance.now() - backupStart);
  const afterBackup = await readMetrics();
  const diagnostics = await expectStatus("diagnostics", request("GET", "/api/admin/diagnostics", { cookie: cookies[0] }), [200]);

  const walNow = existsSync(`${join(tempDir, "tecstation.sqlite")}-wal`) ? statSync(join(tempDir, "tecstation.sqlite-wal")).size : 0;
  console.log(
    JSON.stringify(
      {
        clients,
        rounds_per_client: rounds,
        workload_ms: workloadMs,
        failures,
        latency_ms: Object.fromEntries(Object.entries(samples).map(([kind, values]) => [kind, summary(values)])),
        metrics: { before, after_workload: afterWorkload, after_backup: afterBackup },
        wal_growth_bytes: afterWorkload.db_wal_bytes - before.db_wal_bytes,
        rss_growth_bytes: afterWorkload.rss_bytes - before.rss_bytes,
        backup: {
          duration_ms: backupMs,
          ok: backup.data?.verification?.ok,
          file: backup.data?.file,
          files: backup.data?.files,
          checks: backup.data?.verification?.checks,
        },
        diagnostics: {
          schema: diagnostics.data?.database?.schema?.current,
          integrity_ok: diagnostics.data?.database?.integrity_ok,
          orphan_records: diagnostics.data?.database?.orphan_records,
        },
        wal_bytes_after_backup: walNow,
      },
      null,
      2,
    ),
  );
  if (failures.length || backup.data?.verification?.ok !== true || diagnostics.data?.database?.schema?.current !== 16) exitCode = 1;
} catch (error: any) {
  console.error("Lasttest fehlgeschlagen:", error?.stack || String(error));
  exitCode = 1;
} finally {
  await cleanup();
}
process.exit(exitCode);
