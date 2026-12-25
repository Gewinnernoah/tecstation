import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  acquireUpdateLock,
  appVersion,
  assertAllowedUpdateUrl,
  compareVersions,
  createReleaseFiles,
  createReleaseTarGz,
  createSignedManifest,
  createSignedRelease,
  extractGitHubSourceArchive,
  extractReleaseArchive,
  fetchReleaseArchive,
  fetchSignedManifest,
  generateUpdateKeyPair,
  getUpdateSettings,
  isAllowedReleasePath,
  isServiceSupervised,
  isWithinUpdateWindow,
  pruneRollbackSnapshots,
  readUpdateStatus,
  shouldAttemptUpdate,
  snapshotManagedApp,
  updateConfigurationIssues,
  UPDATE_MANAGED_PATHS,
  updateKeyFingerprint,
  verifySignedManifest,
  writeUpdateStatus,
  type UpdatePayload,
} from "../src/server/update-format";
import { applyLatestSource } from "../tools/install-github";
const readText = (path: string) => readFileSync(path, "utf8");

const realRoot = join(import.meta.dir, "..");
const passphrase = "fixture-backup-passphrase-2026";
const tempDirs: string[] = [];
const servers: ReturnType<typeof Bun.serve>[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function cleanupDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows can briefly lock files; temp cleanup is best effort. */
  }
}

const RELEASE_100_TOP_LEVEL_DIRS = new Set(["src", "tools", "tests", ".github"]);
const RELEASE_100_TOP_LEVEL_FILES = new Set([
  "package.json",
  "bun.lock",
  "README.md",
  "BETRIEB.md",
  "DATENBANK.md",
  "API.md",
  "INSTALLATION.md",
  "GO-LIVE-CHECKLISTE.md",
  "install.cmd",
  "install.sh",
]);

/** Exact path allowlist of v1.0.0; releases must stay installable from that version. */
function isAllowedByRelease100(rawPath: string): boolean {
  if (typeof rawPath !== "string" || !rawPath || rawPath.includes("\0") || rawPath.includes("\\")) return false;
  if (rawPath.startsWith("/") || /^[a-zA-Z]:/.test(rawPath)) return false;
  const parts = rawPath.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false;
  if (RELEASE_100_TOP_LEVEL_DIRS.has(parts[0])) return parts.length >= 2;
  return parts.length === 1 && RELEASE_100_TOP_LEVEL_FILES.has(parts[0]);
}

afterAll(() => {
  for (const server of servers) {
    try {
      server.stop(true);
    } catch {
      /* already stopped */
    }
  }
  for (const dir of tempDirs) cleanupDir(dir);
}, 60_000);

function baseEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    TEC_VAULT_KEY: "",
    TEC_BACKUP_PASSPHRASE: "",
    TEC_BACKUP_PASSPHRASE_FILE: "",
    TEC_METRICS_TOKEN: "",
    TEC_UPDATE_URL: "",
    TEC_UPDATE_PUBLIC_KEY: "",
    TEC_UPDATE_AUTO: "false",
    TEC_UPDATE_WINDOW: "always",
    TEC_UPDATE_PRIVATE_KEY_FILE: "",
    TEC_SMTP_PASSWORD: "",
    TEC_SMTP_PASS: "",
    NODE_ENV: "test",
    ...extra,
  };
}

function randomPort(): number {
  return 26000 + Math.floor(Math.random() * 8000);
}

function fixtureServerSource(badHealth: boolean): string {
  return `import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const dataDir = process.env.TEC_DATA_DIR || join(root, "data");
mkdirSync(dataDir, { recursive: true });
appendFileSync(join(dataDir, "server-starts.log"), version + "\\n");
const badHealth = ${badHealth ? "true" : "false"};
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT || 8787),
  fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz" || url.pathname === "/api/health") {
      const ok = !badHealth;
      return Response.json(
        { ok, status: ok ? "ok" : "degraded", database: ok ? "ok" : "error", version },
        { status: ok ? 200 : 503 },
      );
    }
    return new Response("fixture " + version);
  },
});
function stop() {
  try {
    server.stop(true);
  } finally {
    process.exit(0);
  }
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
`;
}

function createFixture(root: string, version: string, options: { badHealth?: boolean; withModules?: boolean } = {}): void {
  mkdirSync(join(root, "src", "server"), { recursive: true });
  mkdirSync(join(root, "tools"), { recursive: true });
  mkdirSync(join(root, "tests"), { recursive: true });
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    `${JSON.stringify(
      {
        name: "tecstation",
        version,
        private: true,
        type: "module",
        dependencies: { qrcode: "^1.5.4" },
        scripts: {
          build: "bun run tools/fixture-build.ts",
          test: "bun test tests/fixture.test.ts",
          start: "bun run src/server/index.ts",
        },
      },
      null,
      2,
    )}\n`,
  );
  // Keep the fixture lockfile production-only so update runs stay small and offline-friendly.
  const fixtureLock = (Bun as any).JSONC.parse(readFileSync(join(realRoot, "bun.lock"), "utf8"));
  if (fixtureLock.workspaces?.[""]) delete fixtureLock.workspaces[""].devDependencies;
  writeFileSync(join(root, "bun.lock"), `${JSON.stringify(fixtureLock, null, 2)}\n`);
  cpSync(join(realRoot, "src", "server", "update-format.ts"), join(root, "src", "server", "update-format.ts"));
  cpSync(join(realRoot, "tools", "update.ts"), join(root, "tools", "update.ts"));
  cpSync(join(realRoot, "tools", "service.ts"), join(root, "tools", "service.ts"));
  writeFileSync(join(root, "tools", "fixture-build.ts"), 'console.log("fixture build ok");\n');
  writeFileSync(
    join(root, "tests", "fixture.test.ts"),
    'import { expect, test } from "bun:test";\ntest("fixture", () => expect(1).toBe(1));\n',
  );
  writeFileSync(join(root, "src", "server", "index.ts"), fixtureServerSource(Boolean(options.badHealth)));
  writeFileSync(join(root, "src", "server", "db.ts"), "export const db = { close() {} };\n");
  writeFileSync(
    join(root, "src", "server", "backup-bundle.ts"),
    `import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export async function createBackupBundle() {
  const dataDir = process.env.TEC_DATA_DIR;
  const backups = join(dataDir, "backups");
  mkdirSync(backups, { recursive: true });
  const path = join(backups, "backup-fixture.sqlite");
  writeFileSync(path, "fixture-backup");
  return { name: "backup-fixture.sqlite", path, fileCount: 1, keyIncluded: true, verification: { ok: true, error: null } };
}
`,
  );
  writeFileSync(
    join(root, "tools", "restore-backup.ts"),
    `import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const backup = args.find((arg) => !arg.startsWith("--"));
const dataDir = process.env.TEC_DATA_DIR;
if (!backup || !existsSync(backup)) {
  console.error("fixture backup missing");
  process.exit(1);
}
writeFileSync(join(dataDir, "restored-from.txt"), readFileSync(backup, "utf8"));
`,
  );
  if (options.withModules) cpSync(join(realRoot, "node_modules"), join(root, "node_modules"), { recursive: true });
}

function serveDirectory(directory: string) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const name = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, "");
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return new Response("not found", { status: 404 });
      const path = join(directory, name);
      if (!existsSync(path)) return new Response("not found", { status: 404 });
      return new Response(Bun.file(path));
    },
  });
  servers.push(server);
  return { server, url: `http://127.0.0.1:${server.port}` };
}

function buildRelease(
  builderRoot: string,
  outDir: string,
  version: string,
  privateKeyPem: string,
  options: { badHealth?: boolean } = {},
) {
  const builder = join(builderRoot, `builder-${version}-${Math.random().toString(36).slice(2)}`);
  createFixture(builder, version, { badHealth: options.badHealth });
  return createSignedRelease({
    appRoot: builder,
    outDir,
    privateKeyPem,
    notes: `Fixture release ${version}`,
    publishedAt: Date.now(),
  });
}

async function runUpdateCli(cwd: string, args: string[], env: NodeJS.ProcessEnv) {
  const proc = Bun.spawn({
    cmd: [process.execPath, "run", "tools/update.ts", ...args],
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdoutPromise = new Response(proc.stdout).text();
  const stderrPromise = new Response(proc.stderr).text();
  const code = await proc.exited;
  const [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);
  let json: any = null;
  try {
    const line = stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .pop();
    if (line) json = JSON.parse(line);
  } catch {
    /* human output */
  }
  return { code, stdout, stderr, json };
}

function spawnService(cwd: string, env: NodeJS.ProcessEnv) {
  const proc = Bun.spawn({
    cmd: [process.execPath, "run", "tools/service.ts"],
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let logs = "";
  const decoder = new TextDecoder();
  const collect = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        logs += decoder.decode(value, { stream: true });
      }
    } catch {
      /* stream closed */
    }
  };
  void collect(proc.stdout);
  void collect(proc.stderr);
  return { proc, logs: () => logs };
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await check()) return true;
    } catch {
      /* keep polling */
    }
    await Bun.sleep(150);
  }
  return false;
}

async function stopService(proc: ReturnType<typeof Bun.spawn>): Promise<void> {
  if (proc.exitCode !== null) return;
  try {
    proc.kill("SIGTERM");
  } catch {
    /* already ended */
  }
  const exited = await Promise.race([proc.exited.then(() => true), Bun.sleep(4000).then(() => false)]);
  if (!exited) {
    try {
      proc.kill();
    } catch {
      /* already ended */
    }
    await Promise.race([proc.exited, Bun.sleep(2000)]);
  }
}

describe("update manifest, release format and configuration", () => {
  test("validates versions, windows, URLs and keeps unsafe manifests out", () => {
    expect(compareVersions("1.1.0", "1.0.0")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0", "1.0.1")).toBe(-1);
    expect(() => compareVersions("1.0", "1.0.0")).toThrow();

    expect(isWithinUpdateWindow("always", new Date(2026, 0, 1, 12, 0))).toBe(true);
    expect(isWithinUpdateWindow("02:00-05:00", new Date(2026, 0, 1, 2, 0))).toBe(true);
    expect(isWithinUpdateWindow("02:00-05:00", new Date(2026, 0, 1, 5, 0))).toBe(false);
    expect(isWithinUpdateWindow("22:00-02:00", new Date(2026, 0, 1, 23, 30))).toBe(true);
    expect(isWithinUpdateWindow("22:00-02:00", new Date(2026, 0, 1, 1, 30))).toBe(true);
    expect(isWithinUpdateWindow("22:00-02:00", new Date(2026, 0, 1, 12, 0))).toBe(false);
    expect(isWithinUpdateWindow("invalid", new Date())).toBe(false);

    expect(assertAllowedUpdateUrl("https://updates.example.school/tecstation-update.json").protocol).toBe("https:");
    expect(assertAllowedUpdateUrl("http://127.0.0.1:8080/tecstation-update.json").hostname).toBe("127.0.0.1");
    expect(() => assertAllowedUpdateUrl("http://updates.example.school/update.json")).toThrow("HTTPS");
    expect(() => assertAllowedUpdateUrl("https://user:pass@updates.example.school/update.json")).toThrow("Zugangsdaten");

    expect(isAllowedReleasePath("src/server/index.ts")).toBe(true);
    expect(isAllowedReleasePath(".github/workflows/check.yml")).toBe(true);
    expect(isAllowedReleasePath("tools/plugin-src/checklists/plugin.json")).toBe(true);
    expect(isAllowedReleasePath("plugin-src/checklists/plugin.json")).toBe(false);
    expect(isAllowedReleasePath("package.json")).toBe(true);
    expect(isAllowedReleasePath("API.md")).toBe(true);
    expect(isAllowedReleasePath("INSTALLATION.md")).toBe(true);
    expect(isAllowedReleasePath("GO-LIVE-CHECKLISTE.md")).toBe(true);
    expect(UPDATE_MANAGED_PATHS).toContain("API.md");
    expect(UPDATE_MANAGED_PATHS).toContain("INSTALLATION.md");
    expect(UPDATE_MANAGED_PATHS).toContain("GO-LIVE-CHECKLISTE.md");
    expect(UPDATE_MANAGED_PATHS).toContain("tools");
    expect(isAllowedReleasePath("backup-schluessel.txt")).toBe(false);
    expect(isAllowedReleasePath("../data/tecstation.sqlite")).toBe(false);
    expect(isAllowedReleasePath("src/../../vault.key")).toBe(false);
    expect(isAllowedReleasePath("data/tecstation.sqlite")).toBe(false);
    expect(isAllowedReleasePath("node_modules/qrcode/index.js")).toBe(false);
    expect(isAllowedReleasePath("src\\server\\index.ts")).toBe(false);

    const empty = updateConfigurationIssues({ TEC_UPDATE_AUTO: "true" } as any);
    expect(empty.join(" ")).toContain("TEC_UPDATE_URL");
    expect(empty.join(" ")).toContain("TEC_UPDATE_PUBLIC_KEY");
    const key = generateUpdateKeyPair();
    expect(
      updateConfigurationIssues({
        TEC_UPDATE_AUTO: "true",
        TEC_UPDATE_URL: "https://updates.example.school/tecstation-update.json",
        TEC_UPDATE_PUBLIC_KEY: key.publicKey,
        TEC_UPDATE_WINDOW: "02:00-05:00",
      } as any),
    ).toEqual([]);
    expect(getUpdateSettings({ TEC_UPDATE_WINDOW: "" } as any).window).toBe("02:00-05:00");
    expect(getUpdateSettings({ TEC_UPDATE_CHECK_MINUTES: "99999" } as any).checkMinutes).toBe(1440);
    expect(getUpdateSettings({ TEC_UPDATE_ROLLBACK_KEEP: "0" } as any).rollbackKeep).toBe(1);
    expect(isServiceSupervised({ TEC_SERVICE_SUPERVISED: "1" } as any)).toBe(true);
    expect(isServiceSupervised({} as any)).toBe(false);
  });

  test("release archive stays compatible with the v1.0.0 path allowlist", () => {
    const files = createReleaseFiles(realRoot);
    expect(files.some((file) => file.path.startsWith("tools/plugin-src/"))).toBe(true);
    expect(files.filter((file) => !isAllowedByRelease100(file.path)).map((file) => file.path)).toEqual([]);
  });

  test("creates a signed archive, verifies it and rejects tampering", async () => {
    const base = tempDir("tec-update-format-");
    const builder = join(base, "builder");
    createFixture(builder, "1.2.0", { withModules: false });
    writeFileSync(join(builder, "src", "secret.key"), "must not be shipped");
    writeFileSync(join(builder, "src", "secret.passphrase"), "must not be shipped");
    writeFileSync(join(builder, "src", "old.sqlite3"), "must not be shipped");
    writeFileSync(join(builder, ".env"), "TEC_SECRET=must-not-ship");
    writeFileSync(join(builder, "data", "private.sqlite"), "private");
    mkdirSync(join(builder, "tools", "plugin-src", "demo"), { recursive: true });
    writeFileSync(join(builder, "tools", "plugin-src", "demo", "plugin.json"), '{"id":"demo"}\n');
    const pair = generateUpdateKeyPair();
    expect(pair.publicKey.length).toBe(44);
    expect(updateKeyFingerprint(pair.publicKey)).toMatch(/^[0-9a-f]{16}$/);
    const outDir = join(base, "release");
    const released = createSignedRelease({
      appRoot: builder,
      outDir,
      privateKeyPem: pair.privateKeyPem,
      notes: "Sicherheitsupdate",
      publishedAt: 1_800_000_000_000,
    });
    expect(released.publicKey).toBe(pair.publicKey);
    expect(released.archiveName).toBe("tecstation-1.2.0.tar.gz");
    expect(released.archiveSize).toBeGreaterThan(100);
    expect(released.archivePath).toEndWith("tecstation-1.2.0.tar.gz");

    const manifest = JSON.parse(readFileSync(released.manifestPath, "utf8"));
    const payload = verifySignedManifest(manifest, pair.publicKey);
    expect(payload.version).toBe("1.2.0");
    expect(payload.notes).toBe("Sicherheitsupdate");
    expect(payload.archive.sha256).toBe(released.archiveSha256);

    const otherKey = generateUpdateKeyPair();
    expect(() => verifySignedManifest(manifest, otherKey.publicKey)).toThrow("Signatur");
    const tampered = structuredClone(manifest);
    tampered.payload.notes = "Manipuliert";
    expect(() => verifySignedManifest(tampered, pair.publicKey)).toThrow("Signatur");
    const badPayload = structuredClone(manifest);
    badPayload.payload.archive.name = "../evil.tar.gz";
    expect(() => verifySignedManifest(badPayload, pair.publicKey)).toThrow();

    // A manifest signed by the same key but with an invalid archive name is rejected by validation.
    const invalidPayload = { ...payload, archive: { ...payload.archive, name: "../evil.tar.gz" } } as UpdatePayload;
    const invalidManifest = createSignedManifest(invalidPayload, pair.privateKeyPem);
    expect(() => verifySignedManifest(invalidManifest, pair.publicKey)).toThrow("Archivname");

    // Extraction produces the allowlisted release tree and excludes secrets, data and dependencies.
    const staging = join(base, "staging");
    mkdirSync(staging);
    const extracted = extractReleaseArchive(readFileSync(released.archivePath), staging);
    expect(extracted.paths).toContain("src/server/index.ts");
    expect(extracted.paths).toContain("tools/update.ts");
    expect(extracted.paths).toContain("package.json");
    expect(extracted.paths).toContain("tools/plugin-src/demo/plugin.json");
    expect(extracted.paths).not.toContain("src/secret.key");
    expect(extracted.paths).not.toContain("src/secret.passphrase");
    expect(extracted.paths).not.toContain("src/old.sqlite3");
    expect(extracted.paths).not.toContain(".env");
    expect(extracted.paths.some((path) => path.startsWith("data/"))).toBe(false);
    expect(extracted.paths.some((path) => path.startsWith("node_modules/"))).toBe(false);
    expect(() => createReleaseTarGz([{ path: "../evil", data: Buffer.from("x"), mode: 0o644 }])).toThrow();

    // The fetch helpers verify signature and archive checksum over HTTP.
    const local = serveDirectory(outDir);
    const fetched = await fetchSignedManifest(`${local.url}/tecstation-update.json`, pair.publicKey);
    expect(fetched.payload.version).toBe("1.2.0");
    const archive = await fetchReleaseArchive(fetched.payload, fetched.manifestUrl);
    expect(archive.length).toBe(payload.archive.size);

    // GitHub's latest/download URL redirects the manifest to a different
    // signed asset host. Archive names must resolve next to the original URL.
    let redirectBase = "";
    const redirectServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const pathname = new URL(req.url).pathname;
        if (pathname === "/latest/tecstation-update.json")
          return Response.redirect(`${redirectBase}/assets/signed-token/tecstation-update.json`, 302);
        if (pathname === "/assets/signed-token/tecstation-update.json")
          return new Response(Bun.file(released.manifestPath));
        if (pathname === `/latest/${payload.archive.name}`)
          return new Response(Bun.file(released.archivePath));
        return new Response("not found", { status: 404 });
      },
    });
    servers.push(redirectServer);
    redirectBase = `http://127.0.0.1:${redirectServer.port}`;
    const redirected = await fetchSignedManifest(`${redirectBase}/latest/tecstation-update.json`, pair.publicKey);
    expect(redirected.manifestUrl).toBe(`${redirectBase}/latest/tecstation-update.json`);
    const redirectedArchive = await fetchReleaseArchive(redirected.payload, redirected.manifestUrl);
    expect(redirectedArchive.length).toBe(payload.archive.size);

    writeFileSync(join(outDir, payload.archive.name), Buffer.concat([archive, Buffer.from([0])]));
    await expect(fetchReleaseArchive(fetched.payload, fetched.manifestUrl)).rejects.toThrow();
    writeFileSync(join(outDir, payload.archive.name), archive);

    // Malformed tar entries (symlinks, traversal) are rejected during extraction.
    const badHeader = Buffer.alloc(512);
    badHeader.write("../escape.txt", 0, 100, "utf8");
    badHeader.write("0000644\0", 100, 8, "ascii");
    badHeader.write("0000000\0", 108, 8, "ascii");
    badHeader.write("0000000\0", 116, 8, "ascii");
    badHeader.write("00000000000\0", 124, 12, "ascii");
    badHeader.write("00000000000\0", 136, 12, "ascii");
    badHeader.fill(0x20, 148, 156);
    badHeader[156] = "0".charCodeAt(0);
    badHeader.write("ustar\0", 257, 6, "ascii");
    badHeader.write("00", 263, 2, "ascii");
    let checksum = 0;
    for (const byte of badHeader) checksum += byte;
    badHeader.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
    const badTar = Buffer.concat([badHeader, Buffer.alloc(1024)]);
    const badTarget = join(base, "bad-staging");
    mkdirSync(badTarget);
    expect(() => extractReleaseArchive(gzipSync(badTar), badTarget)).toThrow("nicht erlaubt");
    expect(existsSync(join(base, "escape.txt"))).toBe(false);
  });

  test("writes update status atomically and protects against concurrent update locks", () => {
    const dir = tempDir("tec-update-state-");
    const dataDir = join(dir, "data");
    writeUpdateStatus(dataDir, { checked_at: 123, latest_version: "1.2.0", update_available: true });
    expect(readUpdateStatus(dataDir).latest_version).toBe("1.2.0");
    writeFileSync(join(dataDir, "updates", "status.json"), "{broken");
    expect(readUpdateStatus(dataDir)).toEqual({});
    const lock = acquireUpdateLock(dataDir);
    expect(() => acquireUpdateLock(dataDir)).toThrow("läuft bereits");
    lock.release();
    const second = acquireUpdateLock(dataDir);
    second.release();
    expect(existsSync(join(dataDir, "updates", "update.lock"))).toBe(false);
  });

  test("suppresses retries for failed versions and prunes old rollback snapshots", () => {
    expect(shouldAttemptUpdate({}, "1.1.0")).toBe(true);
    expect(shouldAttemptUpdate({ failed_version: "1.1.0" }, "1.1.0")).toBe(false);
    expect(shouldAttemptUpdate({ failed_version: "1.1.0" }, "1.2.0")).toBe(true);
    expect(
      shouldAttemptUpdate(
        {
          failed_version: "1.1.0",
          pending: {
            from_version: "1.0.0",
            to_version: "1.1.0",
            backup_path: "backup.sqlite",
            rollback_dir: "rollback",
            started_at: 1,
            phase: "swapped",
          },
        },
        "1.2.0",
      ),
    ).toBe(false);

    const dataDir = join(tempDir("tec-update-retention-"), "data");
    const rollbackRoot = join(dataDir, "updates", "rollback");
    const entries = ["old", "pending", "keep1", "keep2"] as const;
    for (const name of entries) mkdirSync(join(rollbackRoot, name), { recursive: true });
    const times: Record<string, number> = { old: 1000, pending: 2000, keep1: 3000, keep2: 4000 };
    for (const name of entries) utimesSync(join(rollbackRoot, name), times[name], times[name]);
    writeUpdateStatus(dataDir, {
      pending: {
        from_version: "1.0.0",
        to_version: "1.1.0",
        backup_path: join(dataDir, "backup.sqlite"),
        rollback_dir: join(rollbackRoot, "pending"),
        started_at: 1,
        phase: "swapped",
      },
    });
    expect(pruneRollbackSnapshots(dataDir, 2)).toBe(1);
    expect(existsSync(join(rollbackRoot, "old"))).toBe(false);
    expect(existsSync(join(rollbackRoot, "keep1"))).toBe(true);
    expect(existsSync(join(rollbackRoot, "keep2"))).toBe(true);
    expect(existsSync(join(rollbackRoot, "pending"))).toBe(true);
    writeUpdateStatus(dataDir, { pending: null });
    utimesSync(join(rollbackRoot, "pending"), 5000, 5000);
    expect(pruneRollbackSnapshots(dataDir, 2)).toBe(1);
    expect(existsSync(join(rollbackRoot, "keep1"))).toBe(false);
    expect(existsSync(join(rollbackRoot, "keep2"))).toBe(true);
    expect(existsSync(join(rollbackRoot, "pending"))).toBe(true);
  });
});

function githubTarHeader(name: string, size: number, type: string, mode = 0o644): Buffer {
  const header = Buffer.alloc(512);
  header.write(name.slice(0, 100), 0, 100, "utf8");
  header.write(`${(mode & 0o777).toString(8).padStart(7, "0")}\0`, 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  header.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  header.write("00000000000\0", 136, 12, "ascii");
  header.fill(0x20, 148, 156);
  header.write(type, 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return header;
}

/** Build an archive shaped like GitHub's archive/refs/heads/<ref>.tar.gz. */
function githubTar(entries: { name: string; data?: string | Buffer; type?: string }[]): Buffer {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const type = entry.type || "0";
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || "", "utf8");
    chunks.push(githubTarHeader(entry.name, type === "5" ? 0 : data.length, type));
    if (type !== "5") {
      chunks.push(data, Buffer.alloc((512 - (data.length % 512)) % 512));
    }
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks));
}

describe("GitHub source installation", () => {
  test("extracts GitHub archives safely and takes only managed app files", () => {
    const base = tempDir("tec-github-extract-");
    const out = join(base, "staging");
    const archive = githubTar([
      { name: "pax_global_header", type: "g", data: "52 comment=abc\n" },
      { name: "tecstation-main/", type: "5" },
      { name: "tecstation-main/.github/", type: "5" },
      { name: "tecstation-main/.github/workflows/check.yml", data: "name: Check\n" },
      { name: "tecstation-main/package.json", data: '{"name":"tecstation","version":"1.2.3"}\n' },
      { name: "tecstation-main/src/server/index.ts", data: "export {};\n" },
      { name: "tecstation-main/.gitignore", data: "data/\n" },
      { name: "tecstation-main/src/secret.key", data: "secret" },
      { name: "tecstation-main/data/tecstation.sqlite", data: "db" },
      { name: "tecstation-main/node_modules/pkg/index.js", data: "x" },
    ]);
    const result = extractGitHubSourceArchive(archive, out);
    expect(result.prefix).toBe("tecstation-main");
    expect(result.files).toBe(3);
    expect(result.paths).toEqual([".github/workflows/check.yml", "package.json", "src/server/index.ts"]);
    expect(readText(join(out, "package.json"))).toContain('"version":"1.2.3"');
    expect(readText(join(out, ".github", "workflows", "check.yml"))).toBe("name: Check\n");
    expect(existsSync(join(out, ".gitignore"))).toBe(false);
    expect(existsSync(join(out, "src", "secret.key"))).toBe(false);
    expect(existsSync(join(out, "data"))).toBe(false);
    expect(existsSync(join(out, "node_modules"))).toBe(false);

    expect(() =>
      extractGitHubSourceArchive(githubTar([{ name: "tecstation-main/../evil.txt", data: "x" }]), join(base, "bad-traversal")),
    ).toThrow("unsicheren Pfad");
    expect(() =>
      extractGitHubSourceArchive(githubTar([{ name: "/tecstation-main/package.json", data: "{}" }]), join(base, "bad-absolute")),
    ).toThrow("absoluten Pfad");
    expect(() =>
      extractGitHubSourceArchive(
        githubTar([
          { name: "tecstation-main/package.json", data: "{}" },
          { name: "other-repo/file.txt", data: "x" },
        ]),
        join(base, "bad-root"),
      ),
    ).toThrow("Wurzelordner");
    expect(() =>
      extractGitHubSourceArchive(
        githubTar([{ name: "tecstation-main/link", type: "2", data: "" }]),
        join(base, "bad-link"),
      ),
    ).toThrow("Nicht unterstützter Eintrag");
    expect(() => extractGitHubSourceArchive(Buffer.from("not gzip"), join(base, "bad-gzip"))).toThrow("konnte nicht entpackt");
  });

  test("installs the latest GitHub source and keeps local data, git and modules untouched", async () => {
    const base = tempDir("tec-github-apply-");
    const app = join(base, "app");
    mkdirSync(join(app, "src", "server"), { recursive: true });
    mkdirSync(join(app, "tools"), { recursive: true });
    mkdirSync(join(app, "data"), { recursive: true });
    mkdirSync(join(app, "node_modules", "qrcode"), { recursive: true });
    mkdirSync(join(app, ".git"), { recursive: true });
    mkdirSync(join(app, ".build"), { recursive: true });
    writeFileSync(join(app, "package.json"), '{"name":"tecstation","version":"1.0.0"}\n');
    writeFileSync(join(app, "bun.lock"), "old lock\n");
    writeFileSync(join(app, "src", "server", "index.ts"), "// old\n");
    writeFileSync(join(app, "tools", "install.ts"), "// old installer\n");
    writeFileSync(join(app, "tools", "README.old.md"), "old tool file\n");
    writeFileSync(join(app, "data", "tecstation.sqlite"), "keep-db");
    writeFileSync(join(app, "node_modules", "qrcode", "index.js"), "keep-module");
    writeFileSync(join(app, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(app, ".build", "keep.txt"), "keep-build");

    const archive = githubTar([
      { name: "tecstation-main/", type: "5" },
      { name: "tecstation-main/package.json", data: '{"name":"tecstation","version":"9.9.9"}\n' },
      { name: "tecstation-main/bun.lock", data: "new lock\n" },
      { name: "tecstation-main/src/", type: "5" },
      { name: "tecstation-main/src/server/index.ts", data: "// new\n" },
      { name: "tecstation-main/src/server/update-format.ts", data: "// format\n" },
      { name: "tecstation-main/tools/", type: "5" },
      { name: "tecstation-main/tools/install.ts", data: "// new installer\n" },
      { name: "tecstation-main/tools/install-github.ts", data: "// new helper\n" },
      { name: "tecstation-main/data/evil.txt", data: "must be skipped" },
    ]);
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        new URL(request.url).pathname === "/main.tar.gz" ? new Response(archive as any) : new Response("not found", { status: 404 }),
    });
    servers.push(server);
    const archiveUrl = `http://127.0.0.1:${server.port}/main.tar.gz`;
    const result = await applyLatestSource({ appRoot: app, archiveUrl });
    expect(result).toMatchObject({ version: "9.9.9", files: 6 });
    expect(result.rollbackDir).toBeUndefined();
    expect(readText(join(app, "package.json"))).toContain("9.9.9");
    expect(readText(join(app, "bun.lock"))).toBe("new lock\n");
    expect(readText(join(app, "src", "server", "index.ts"))).toBe("// new\n");
    expect(readText(join(app, "src", "server", "update-format.ts"))).toBe("// format\n");
    expect(readText(join(app, "tools", "install.ts"))).toBe("// new installer\n");
    expect(readText(join(app, "tools", "install-github.ts"))).toBe("// new helper\n");
    expect(existsSync(join(app, "tools", "README.old.md"))).toBe(false);
    expect(readText(join(app, "data", "tecstation.sqlite"))).toBe("keep-db");
    expect(existsSync(join(app, "data", "evil.txt"))).toBe(false);
    expect(readText(join(app, "node_modules", "qrcode", "index.js"))).toBe("keep-module");
    expect(readText(join(app, ".git", "HEAD"))).toBe("ref: refs/heads/main\n");
    expect(readText(join(app, ".build", "keep.txt"))).toBe("keep-build");

    writeFileSync(join(app, "package.json"), '{"name":"tecstation","version":"8.8.8"}\n');
    const kept = await applyLatestSource({ appRoot: app, archiveUrl, keepSnapshot: true });
    expect(kept.rollbackDir).toBeTruthy();
    expect(readText(join(kept.rollbackDir!, "package.json"))).toContain("8.8.8");
    expect(readText(join(app, "package.json"))).toContain("9.9.9");
    rmSync(kept.rollbackDir!, { recursive: true, force: true });

    await expect(applyLatestSource({ appRoot: app, archiveUrl: `http://127.0.0.1:${server.port}/missing.tar.gz` })).rejects.toThrow(
      "HTTP 404",
    );
    expect(readText(join(app, "package.json"))).toContain("9.9.9");

    const incomplete = githubTar([{ name: "tecstation-main/package.json", data: '{"name":"tecstation","version":"9.9.9"}\n' }]);
    const incompleteServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(incomplete as any),
    });
    servers.push(incompleteServer);
    await expect(
      applyLatestSource({ appRoot: app, archiveUrl: `http://127.0.0.1:${incompleteServer.port}/main.tar.gz` }),
    ).rejects.toThrow("Pflichtdatei");
    expect(readText(join(app, "bun.lock"))).toBe("new lock\n");
    expect(readText(join(app, "src", "server", "index.ts"))).toBe("// new\n");
  });

  test("installer help documents the GitHub download and the skip option", async () => {
    const proc = Bun.spawn([process.execPath, "run", join(realRoot, "tools", "install.ts"), "--help"], {
      cwd: realRoot,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, , code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(code).toBe(0);
    expect(stdout).toContain("--skip-update");
    expect(stdout).toContain("Gewinnernoah/tecstation");
    expect(stdout).toContain("neueste Version von GitHub");
  });
});

describe("update apply, rollback and service supervisor", () => {
  test("checks, applies on a stopped server, and rolls back app files and backup data", async () => {
    const base = tempDir("tec-update-cli-");
    const appRoot = join(base, "app");
    createFixture(appRoot, "1.0.0", { withModules: true });
    const releasesDir = join(base, "releases");
    const pair = generateUpdateKeyPair();
    const released = buildRelease(base, releasesDir, "1.1.0", pair.privateKeyPem);
    const local = serveDirectory(releasesDir);
    const dataDir = join(appRoot, "data");
    const port = randomPort();
    const env = baseEnv({
      PORT: String(port),
      HOST: "127.0.0.1",
      TEC_DATA_DIR: dataDir,
      TEC_BACKUP_PASSPHRASE: passphrase,
      TEC_UPDATE_URL: `${local.url}/tecstation-update.json`,
      TEC_UPDATE_PUBLIC_KEY: pair.publicKey,
    });

    // check reports the signed release without modifying the app.
    const checked = await runUpdateCli(appRoot, ["check", "--json"], env);
    expect(checked.code).toBe(0);
    expect(checked.json).toMatchObject({
      ok: true,
      current_version: "1.0.0",
      latest_version: "1.1.0",
      update_available: true,
    });
    expect(checked.json.notes || checked.stdout).toContain("Fixture release 1.1.0");
    expect(appVersion(appRoot)).toBe("1.0.0");

    // check with the wrong public key fails closed.
    const wrongKey = await runUpdateCli(appRoot, ["check", "--json"], { ...env, TEC_UPDATE_PUBLIC_KEY: generateUpdateKeyPair().publicKey });
    expect(wrongKey.code).toBe(1);
    expect(wrongKey.json.ok).toBe(false);

    // apply refuses to run while a server answers on the configured port.
    const running = Bun.spawn({
      cmd: [process.execPath, "run", "src/server/index.ts"],
      cwd: appRoot,
      env: { ...env, TEC_DATA_DIR: join(base, "running-data") },
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      expect(await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/healthz`)).ok, 8000)).toBe(true);
      const blocked = await runUpdateCli(appRoot, ["apply", "--yes", "--json"], env);
      expect(blocked.code).toBe(1);
      expect(`${blocked.stderr}\n${blocked.stdout}`).toContain("Server zuerst stoppen");
      expect(appVersion(appRoot)).toBe("1.0.0");
    } finally {
      running.kill("SIGTERM");
      await Promise.race([running.exited, Bun.sleep(2000)]);
      if (running.exitCode === null) running.kill();
      await Promise.race([running.exited, Bun.sleep(1000)]);
    }

    const applied = await runUpdateCli(appRoot, ["apply", "--yes", "--json"], env);
    expect(applied.code, `${applied.stderr}\n${applied.stdout}`).toBe(0);
    expect(applied.json).toMatchObject({
      ok: true,
      updated: true,
      phase: "swapped",
      from_version: "1.0.0",
      to_version: "1.1.0",
    });
    expect(appVersion(appRoot)).toBe("1.1.0");
    const afterApply = readUpdateStatus(dataDir);
    expect(afterApply.pending?.phase).toBe("swapped");
    expect(afterApply.pending?.to_version).toBe("1.1.0");
    expect(existsSync(applied.json.backup_path)).toBe(true);
    expect(existsSync(applied.json.rollback_dir)).toBe(true);
    expect(existsSync(join(released.archivePath))).toBe(true);

    const manualRollback = await runUpdateCli(appRoot, ["rollback", "--yes", "--json"], env);
    expect(manualRollback.code, `${manualRollback.stderr}\n${manualRollback.stdout}`).toBe(0);
    expect(manualRollback.json).toMatchObject({ ok: false, rolled_back: true, from_version: "1.0.0", to_version: "1.1.0" });
    expect(appVersion(appRoot)).toBe("1.0.0");
    expect(readText(join(dataDir, "restored-from.txt"))).toBe("fixture-backup");
    const afterRollback = readUpdateStatus(dataDir);
    expect(afterRollback.pending).toBeNull();
    expect(afterRollback.last_update?.rolled_back).toBe(true);
    expect(afterRollback.last_update?.ok).toBe(false);
    expect(existsSync(join(dataDir, "logs", "update.log"))).toBe(true);

    // After rollback another apply is possible (rollback snapshot restored the old release).
    const appliedAgain = await runUpdateCli(appRoot, ["apply", "--yes", "--json"], env);
    expect(appliedAgain.code, `${appliedAgain.stderr}\n${appliedAgain.stdout}`).toBe(0);
    expect(appVersion(appRoot)).toBe("1.1.0");

    // Manual flow: start the new version, verify health, then finalize the pending transaction.
    expect(readUpdateStatus(dataDir).pending?.phase).toBe("swapped");
    const newServer = Bun.spawn({
      cmd: [process.execPath, "run", "src/server/index.ts"],
      cwd: appRoot,
      env: { ...env, TEC_DATA_DIR: join(base, "finalize-data") },
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      expect(await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/healthz`)).ok, 8000)).toBe(true);
      const finalized = await runUpdateCli(appRoot, ["finalize", "--json"], env);
      expect(finalized.code, `${finalized.stderr}\n${finalized.stdout}`).toBe(0);
      expect(finalized.json).toMatchObject({ ok: true, finalized: true, from_version: "1.0.0", to_version: "1.1.0", version: "1.1.0" });
      const finalStatus = readUpdateStatus(dataDir);
      expect(finalStatus.pending).toBeNull();
      expect(finalStatus.last_update?.ok).toBe(true);
      expect(finalStatus.last_success_at).toBeGreaterThan(0);
    } finally {
      newServer.kill("SIGTERM");
      await Promise.race([newServer.exited, Bun.sleep(2000)]);
      if (newServer.exitCode === null) newServer.kill();
      await Promise.race([newServer.exited, Bun.sleep(1000)]);
    }
  }, 60_000);

  test("service supervisor applies a release automatically and finalizes the transaction", async () => {
    const base = tempDir("tec-update-service-ok-");
    const appRoot = join(base, "app");
    createFixture(appRoot, "1.0.0", { withModules: true });
    const releasesDir = join(base, "releases");
    const pair = generateUpdateKeyPair();
    buildRelease(base, releasesDir, "1.1.0", pair.privateKeyPem);
    const local = serveDirectory(releasesDir);
    const dataDir = join(appRoot, "data");
    const port = randomPort();
    const env = baseEnv({
      PORT: String(port),
      HOST: "127.0.0.1",
      TEC_DATA_DIR: dataDir,
      TEC_BACKUP_PASSPHRASE: passphrase,
      TEC_UPDATE_URL: `${local.url}/tecstation-update.json`,
      TEC_UPDATE_PUBLIC_KEY: pair.publicKey,
      TEC_UPDATE_AUTO: "true",
      TEC_UPDATE_WINDOW: "always",
      TEC_UPDATE_INITIAL_DELAY_SECONDS: "0",
      TEC_UPDATE_HEALTH_TIMEOUT_SECONDS: "8",
      TEC_UPDATE_CHECK_MINUTES: "60",
      TEC_SERVICE_STOP_TIMEOUT_SECONDS: "3",
      TEC_SERVICE_RESTART_DELAY_SECONDS: "0.2",
    });
    const service = spawnService(appRoot, env);
    try {
      const done = await waitFor(async () => {
        const status = readUpdateStatus(dataDir);
        if (status.pending || !status.last_update?.ok) return false;
        if (!service.logs().includes("service.update_completed")) return false;
        try {
          const response = await fetch(`http://127.0.0.1:${port}/healthz`);
          const data: any = await response.json();
          return response.ok && data.version === "1.1.0";
        } catch {
          return false;
        }
      }, 30_000);
      expect(done, `service logs:\n${service.logs()}\nstatus:\n${JSON.stringify(readUpdateStatus(dataDir), null, 2)}`).toBe(true);
      expect(appVersion(appRoot)).toBe("1.1.0");
      const status = readUpdateStatus(dataDir);
      expect(status.pending).toBeNull();
      expect(status.last_update).toMatchObject({
        from_version: "1.0.0",
        to_version: "1.1.0",
        ok: true,
        rolled_back: false,
      });
      expect(status.last_update?.backup_path && existsSync(status.last_update.backup_path)).toBe(true);
      expect(status.failed_version ?? null).toBeNull();
      expect(readText(join(dataDir, "server-starts.log"))).toContain("1.1.0");
      expect(service.logs()).toContain("service.update_completed");
    } finally {
      await stopService(service.proc);
    }
  }, 60_000);

  test("service supervisor rolls back app files and pre-update backup when the new version is unhealthy", async () => {
    const base = tempDir("tec-update-service-bad-");
    const appRoot = join(base, "app");
    createFixture(appRoot, "1.0.0", { withModules: true });
    const releasesDir = join(base, "releases");
    const pair = generateUpdateKeyPair();
    buildRelease(base, releasesDir, "1.1.0", pair.privateKeyPem, { badHealth: true });
    const local = serveDirectory(releasesDir);
    const dataDir = join(appRoot, "data");
    const port = randomPort();
    const env = baseEnv({
      PORT: String(port),
      HOST: "127.0.0.1",
      TEC_DATA_DIR: dataDir,
      TEC_BACKUP_PASSPHRASE: passphrase,
      TEC_UPDATE_URL: `${local.url}/tecstation-update.json`,
      TEC_UPDATE_PUBLIC_KEY: pair.publicKey,
      TEC_UPDATE_AUTO: "true",
      TEC_UPDATE_WINDOW: "always",
      TEC_UPDATE_INITIAL_DELAY_SECONDS: "0",
      TEC_UPDATE_HEALTH_TIMEOUT_SECONDS: "1",
      TEC_UPDATE_CHECK_MINUTES: "60",
      TEC_SERVICE_STOP_TIMEOUT_SECONDS: "3",
      TEC_SERVICE_RESTART_DELAY_SECONDS: "0.2",
    });
    const service = spawnService(appRoot, env);
    try {
      const rolledBack = await waitFor(async () => {
        const status = readUpdateStatus(dataDir);
        if (status.pending || !status.last_update?.rolled_back) return false;
        if (!service.logs().includes("service.rollback_completed")) return false;
        try {
          const response = await fetch(`http://127.0.0.1:${port}/healthz`);
          const data: any = await response.json();
          return response.ok && data.version === "1.0.0";
        } catch {
          return false;
        }
      }, 30_000);
      expect(rolledBack, `service logs:\n${service.logs()}\nstatus:\n${JSON.stringify(readUpdateStatus(dataDir), null, 2)}`).toBe(true);
      expect(appVersion(appRoot)).toBe("1.0.0");
      const status = readUpdateStatus(dataDir);
      expect(status.pending).toBeNull();
      expect(status.last_update).toMatchObject({
        from_version: "1.0.0",
        to_version: "1.1.0",
        ok: false,
        rolled_back: true,
      });
      expect(readText(join(dataDir, "restored-from.txt"))).toBe("fixture-backup");
      expect(readText(join(dataDir, "server-starts.log"))).toContain("1.1.0");
      expect(readText(join(dataDir, "server-starts.log")).trim().split(/\r?\n/).pop()).toBe("1.0.0");
      expect(status.failed_version).toBe("1.1.0");
      expect(shouldAttemptUpdate(status, "1.1.0")).toBe(false);
      expect(shouldAttemptUpdate(status, "1.2.0")).toBe(true);
      expect(service.logs()).toContain("service.rollback_completed");

      // The failed version stays blocked for automatic retries until an operator clears it.
      const retry = await runUpdateCli(appRoot, ["retry", "--json"], env);
      expect(retry.code, `${retry.stderr}\n${retry.stdout}`).toBe(0);
      expect(retry.json).toMatchObject({ ok: true, retried: true, version: "1.1.0" });
      const afterRetry = readUpdateStatus(dataDir);
      expect(afterRetry.failed_version).toBeNull();
      expect(shouldAttemptUpdate(afterRetry, "1.1.0")).toBe(true);
    } finally {
      await stopService(service.proc);
    }
  }, 60_000);

  test("service supervisor recovers an interrupted swap on startup and rolls back", async () => {
    const base = tempDir("tec-update-crash-swap-");
    const appRoot = join(base, "app");
    createFixture(appRoot, "1.0.0", { withModules: true });
    const dataDir = join(appRoot, "data");
    const rollbackDir = join(dataDir, "updates", "rollback", "1.0.0-crash");
    snapshotManagedApp(appRoot, rollbackDir);
    const backupPath = join(dataDir, "backups", "backup-crash.sqlite");
    mkdirSync(join(dataDir, "backups"), { recursive: true });
    writeFileSync(backupPath, "fixture-backup");
    // Simulate a power loss in the middle of replacing the app files.
    writeFileSync(join(appRoot, "src", "server", "index.ts"), 'throw new Error("partial swap");\n');
    const pkg = JSON.parse(readFileSync(join(appRoot, "package.json"), "utf8"));
    writeFileSync(join(appRoot, "package.json"), `${JSON.stringify({ ...pkg, version: "1.1.0" }, null, 2)}\n`);
    writeUpdateStatus(dataDir, {
      pending: {
        from_version: "1.0.0",
        to_version: "1.1.0",
        backup_path: backupPath,
        rollback_dir: rollbackDir,
        started_at: Date.now(),
        phase: "swapping",
      },
    });
    const port = randomPort();
    const env = baseEnv({
      PORT: String(port),
      HOST: "127.0.0.1",
      TEC_DATA_DIR: dataDir,
      TEC_BACKUP_PASSPHRASE: passphrase,
      TEC_UPDATE_AUTO: "false",
      TEC_UPDATE_HEALTH_TIMEOUT_SECONDS: "8",
      TEC_SERVICE_STOP_TIMEOUT_SECONDS: "3",
      TEC_SERVICE_RESTART_DELAY_SECONDS: "0.2",
    });
    const service = spawnService(appRoot, env);
    try {
      const recovered = await waitFor(async () => {
        const status = readUpdateStatus(dataDir);
        if (status.pending || !status.last_update?.rolled_back) return false;
        if (!service.logs().includes("service.rollback_completed")) return false;
        try {
          const response = await fetch(`http://127.0.0.1:${port}/healthz`);
          const data: any = await response.json();
          return response.ok && data.version === "1.0.0";
        } catch {
          return false;
        }
      }, 30_000);
      expect(recovered, `service logs:\n${service.logs()}\nstatus:\n${JSON.stringify(readUpdateStatus(dataDir), null, 2)}`).toBe(true);
      expect(appVersion(appRoot)).toBe("1.0.0");
      expect(readText(join(appRoot, "src", "server", "index.ts"))).toContain("badHealth");
      expect(readText(join(dataDir, "restored-from.txt"))).toBe("fixture-backup");
      const status = readUpdateStatus(dataDir);
      expect(status.last_update).toMatchObject({
        from_version: "1.0.0",
        to_version: "1.1.0",
        ok: false,
        rolled_back: true,
      });
      expect(status.failed_version).toBe("1.1.0");
      expect(service.logs()).toContain("service.rollback_completed");
    } finally {
      await stopService(service.proc);
    }
  }, 60_000);

  test("service supervisor finalizes a completed swap on startup when the new version is healthy", async () => {
    const base = tempDir("tec-update-crash-finalize-");
    const appRoot = join(base, "app");
    createFixture(appRoot, "1.1.0", { withModules: true });
    const dataDir = join(appRoot, "data");
    const oldRoot = join(base, "old");
    createFixture(oldRoot, "1.0.0");
    const rollbackDir = join(dataDir, "updates", "rollback", "1.0.0-crash");
    snapshotManagedApp(oldRoot, rollbackDir);
    const backupPath = join(dataDir, "backups", "backup-crash.sqlite");
    mkdirSync(join(dataDir, "backups"), { recursive: true });
    writeFileSync(backupPath, "fixture-backup");
    writeUpdateStatus(dataDir, {
      pending: {
        from_version: "1.0.0",
        to_version: "1.1.0",
        backup_path: backupPath,
        rollback_dir: rollbackDir,
        started_at: Date.now(),
        phase: "swapped",
      },
    });
    const port = randomPort();
    const env = baseEnv({
      PORT: String(port),
      HOST: "127.0.0.1",
      TEC_DATA_DIR: dataDir,
      TEC_BACKUP_PASSPHRASE: passphrase,
      TEC_UPDATE_AUTO: "false",
      TEC_UPDATE_HEALTH_TIMEOUT_SECONDS: "8",
      TEC_SERVICE_STOP_TIMEOUT_SECONDS: "3",
      TEC_SERVICE_RESTART_DELAY_SECONDS: "0.2",
    });
    const service = spawnService(appRoot, env);
    try {
      const finalized = await waitFor(async () => {
        const status = readUpdateStatus(dataDir);
        if (status.pending || !status.last_update?.ok) return false;
        if (!service.logs().includes("service.update_completed")) return false;
        try {
          const response = await fetch(`http://127.0.0.1:${port}/healthz`);
          const data: any = await response.json();
          return response.ok && data.version === "1.1.0";
        } catch {
          return false;
        }
      }, 30_000);
      expect(finalized, `service logs:\n${service.logs()}\nstatus:\n${JSON.stringify(readUpdateStatus(dataDir), null, 2)}`).toBe(true);
      expect(appVersion(appRoot)).toBe("1.1.0");
      const status = readUpdateStatus(dataDir);
      expect(status.pending).toBeNull();
      expect(status.last_update).toMatchObject({ from_version: "1.0.0", to_version: "1.1.0", ok: true, rolled_back: false });
      expect(status.failed_version ?? null).toBeNull();
      expect(existsSync(join(dataDir, "restored-from.txt"))).toBe(false);
      expect(service.logs()).toContain("service.update_completed");
    } finally {
      await stopService(service.proc);
    }
  }, 60_000);
});
