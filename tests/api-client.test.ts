import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { api, ApiError } from "../src/web/js/api";

const hits: Record<string, number> = {};
let server: ReturnType<typeof Bun.serve>;
let base = "";

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname.slice(1);
      hits[path] = (hits[path] || 0) + 1;

      if (path === "retry-success") {
        if (hits[path] < 3)
          return Response.json({ error: "Vorübergehend nicht verfügbar" }, { status: 503 });
        return Response.json({ ok: true });
      }
      if (path === "retry-once") {
        if (hits[path] === 1)
          return Response.json({ error: "Vorübergehend nicht verfügbar" }, { status: 503 });
        return Response.json({ ok: true });
      }
      if (path === "always-503")
        return Response.json({ error: "Vorübergehend nicht verfügbar" }, { status: 503 });
      if (path === "post-fail")
        return Response.json({ error: "Schreiben fehlgeschlagen" }, { status: 503 });
      if (path === "not-found")
        return Response.json({ error: "Nicht gefunden" }, { status: 404 });
      if (path === "slow") {
        await Bun.sleep(120);
        return Response.json({ ok: true });
      }
      return Response.json({ error: "Unbekannt" }, { status: 500 });
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server?.stop(true);
});

describe("API client", () => {
  test("makes one default GET retry", async () => {
    expect((await api.get(`${base}/retry-once`, undefined, { timeoutMs: 1000 })) as any).toEqual({ ok: true });
    expect(hits["retry-once"]).toBe(2);
  });

  test("honors a higher configured GET retry count", async () => {
    expect((await api.get(`${base}/retry-success`, undefined, { timeoutMs: 1000, retries: 2 })) as any).toEqual({ ok: true });
    expect(hits["retry-success"]).toBe(3);
  });

  test("stops a GET after the configured retries", async () => {
    await expect(api.get(`${base}/always-503`, undefined, { retries: 2 })).rejects.toMatchObject({ status: 503 });
    expect(hits["always-503"]).toBe(3);
  });

  test("does not retry a POST after a server error", async () => {
    await expect(api.post(`${base}/post-fail`, {})).rejects.toMatchObject({ status: 503 });
    expect(hits["post-fail"]).toBe(1);
  });

  test("does not retry a 404 GET", async () => {
    await expect(api.get(`${base}/not-found`, undefined, { retries: 2 })).rejects.toMatchObject({
      status: 404,
      message: "Nicht gefunden",
    });
    expect(hits["not-found"]).toBe(1);
  });

  test("turns a slow response into a TIMEOUT error", async () => {
    const started = Date.now();
    let error: unknown;
    try {
      await api.get(`${base}/slow`, undefined, { timeoutMs: 25, retries: 0 });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: "TIMEOUT" });
    expect(hits.slow).toBe(1);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
