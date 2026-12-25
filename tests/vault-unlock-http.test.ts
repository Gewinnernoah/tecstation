import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentTotpStep, totpForStep } from "../src/server/totp";

/**
 * HTTP-level regression test for the vault unlock rules:
 * - notes are empty and not searchable while the session is locked,
 * - unlocking with active 2FA requires a TOTP or recovery code,
 * - revealing a password without a valid unlock window is rejected.
 *
 * Runs a real server against a throwaway data directory so routing, session
 * cookies, 2FA and the vault handlers are exercised together.
 */

const root = join(import.meta.dir, "..");
const dataDir = mkdtempSync(join(tmpdir(), "tec-vault-http-"));
const port = 18000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
const password = "Testpasswort2026";
const noteToken = "notiz-kuerzel-4711";
let server: ReturnType<typeof Bun.spawn> | null = null;
let cookie = "";

afterAll(async () => {
  try {
    server?.kill();
    await server?.exited;
  } catch {
    /* already gone */
  }
  rmSync(dataDir, { recursive: true, force: true });
});

async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(base + path, {
    ...init,
    headers: { ...(init.headers || {}), ...(cookie ? { cookie } : {}) },
  });
  const raw = res.headers.get("set-cookie");
  if (raw) cookie = raw.split(";")[0];
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

const post = (path: string, body: unknown) =>
  api(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const get = (path: string) => api(path);

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    if (server && server.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {
      /* still starting */
    }
    await Bun.sleep(250);
  }
  let diagnostics = "";
  if (server?.exitCode === null) {
    server.kill();
    await server.exited;
  }
  try {
    diagnostics = (await new Response(server?.stderr as any).text()).slice(-600);
  } catch {
    /* stderr already consumed */
  }
  throw new Error(`server did not start on ${base}: ${diagnostics}`);
}

describe("vault unlock rules over HTTP", () => {
  test("locks notes and protects unlock/reveal with the second factor", async () => {
    server = Bun.spawn({
      cmd: [process.execPath, "run", "src/server/index.ts"],
      cwd: root,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        TEC_DATA_DIR: dataDir,
        TEC_VAULT_KEY: "",
        TEC_BACKUP_PASSPHRASE: "vault-unlock-http-passphrase-2026",
      },
      stdout: "ignore",
      stderr: "pipe",
    });
    await waitForServer();

    expect((await post("/api/setup", { username: "vault-http", password, school_name: "Vault HTTP" })).status).toBe(200);

    const created = await post("/api/vault", { name: "HTTP Eintrag", password: "geheim-4711", notes: noteToken });
    expect(created.status).toBe(201);
    const entryId = created.data.id as string;

    // Locked: notes must not be decrypted, neither in the list nor for search.
    const locked = await get("/api/vault");
    const lockedEntry = locked.data.entries.find((entry: any) => entry.id === entryId);
    expect(locked.data.notes_unlocked).toBe(false);
    expect(lockedEntry.notes).toBe("");
    expect(lockedEntry.notes_locked).toBe(true);
    const lockedSearch = await get(`/api/vault?q=${encodeURIComponent(noteToken)}`);
    expect(lockedSearch.data.total).toBe(0);

    // 2FA on, same session: unlock without a code is refused.
    const setup2fa = await post("/api/auth/2fa/setup", { password });
    expect(setup2fa.status).toBe(200);
    const secret = setup2fa.data.secret as string;
    const code = (offset = 0) => totpForStep(secret, currentTotpStep() + offset);
    const enableCode = code(0);
    const enable = await post("/api/auth/2fa/enable", { code: enableCode });
    expect(enable.status).toBe(200);
    const recoveryCode = enable.data.recovery_codes?.[0];
    expect(typeof recoveryCode).toBe("string");

    // The code used to enable 2FA must not be replayable for another action.
    const enableReplay = await post("/api/auth/2fa/recovery-codes", { code: enableCode });
    expect(enableReplay.status).toBe(400);

    const unlockWithoutCode = await post("/api/vault/unlock", { password });
    expect(unlockWithoutCode.status).toBe(400);
    expect(unlockWithoutCode.data.code).toBe("SECOND_FACTOR_REQUIRED");

    // Reveal without an unlock window is refused for the same reason.
    const revealWithoutWindow = await post(`/api/vault/${entryId}/reveal`, { password });
    expect(revealWithoutWindow.status).toBe(400);
    expect(revealWithoutWindow.data.code).toBe("SECOND_FACTOR_REQUIRED");

    // Password plus code unlocks for this session; notes and note search follow.
    const unlockCode = code(1);
    const unlock = await post("/api/vault/unlock", { password, code: unlockCode });
    expect(unlock.status).toBe(200);

    // The same TOTP step must not be accepted a second time for a sensitive action.
    const replayed = await post("/api/auth/2fa/recovery-codes", { code: unlockCode });
    expect(replayed.status).toBe(400);

    const unlocked = await get("/api/vault");
    const unlockedEntry = unlocked.data.entries.find((entry: any) => entry.id === entryId);
    expect(unlocked.data.notes_unlocked).toBe(true);
    expect(unlockedEntry.notes).toBe(noteToken);
    expect(unlockedEntry.notes_locked).toBe(false);
    const unlockedSearch = await get(`/api/vault?q=${encodeURIComponent(noteToken)}`);
    expect(unlockedSearch.data.total).toBe(1);

    const revealInWindow = await post(`/api/vault/${entryId}/reveal`, { password });
    expect(revealInWindow.status).toBe(200);
    expect(revealInWindow.data.password).toBe("geheim-4711");

    // The window is bound to the session: a fresh login needs its own unlock.
    cookie = "";
    const login = await post("/api/auth/login", { username: "vault-http", password });
    expect(login.data.requires_2fa).toBe(true);
    const secondLogin = await post("/api/auth/2fa/login", {
      challenge_token: login.data.challenge_token,
      code: recoveryCode,
    });
    expect(secondLogin.status).toBe(200);

    const freshReveal = await post(`/api/vault/${entryId}/reveal`, { password });
    expect(freshReveal.status).toBe(400);
    expect(freshReveal.data.code).toBe("SECOND_FACTOR_REQUIRED");

    const freshList = await get("/api/vault");
    const freshEntry = freshList.data.entries.find((entry: any) => entry.id === entryId);
    expect(freshEntry.notes).toBe("");
    expect(freshEntry.notes_locked).toBe(true);
  }, 30_000);
});
