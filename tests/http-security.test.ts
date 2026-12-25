import { describe, expect, test } from "bun:test";
import { csvResponse, HttpError, matchRoute, parseFormLimited, route, sameOrigin, unregisterRoutes } from "../src/server/http";

describe("CSRF origin checks", () => {
  test("accepts a same-origin POST", () => {
    const request = new Request("http://127.0.0.1:8787/api/setup", {
      method: "POST",
      headers: { origin: "http://127.0.0.1:8787", "sec-fetch-site": "same-origin" },
    });
    expect(sameOrigin(request)).toBe(true);
  });

  test("rejects a same-host origin with a different scheme", () => {
    const request = new Request("http://127.0.0.1:8787/api/setup", {
      method: "POST",
      headers: { origin: "https://127.0.0.1:8787" },
    });
    expect(sameOrigin(request)).toBe(false);
  });

  test("rejects a cross-site request even without an Origin header", () => {
    const request = new Request("http://127.0.0.1:8787/api/setup", {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(sameOrigin(request)).toBe(false);
  });

  test("rejects a foreign host", () => {
    const request = new Request("http://127.0.0.1:8787/api/setup", {
      method: "POST",
      headers: { origin: "http://evil.example" },
    });
    expect(sameOrigin(request)).toBe(false);
  });
});

describe("route matching", () => {
  test("a trailing wildcard matches nested asset paths and decodes them", () => {
    route("GET", "/__test/wildcard/:id/assets/*", () => new Response("ok"), { owner: "test-wildcard" });
    try {
      const match = matchRoute("GET", "/__test/wildcard/demo-helper/assets/img/logo%20neu.png");
      expect(match?.params.id).toBe("demo-helper");
      expect(match?.params["*"]).toBe("img/logo neu.png");
    } finally {
      unregisterRoutes("test-wildcard");
    }
    expect(matchRoute("GET", "/__test/wildcard/demo-helper/assets/img/logo.png")).toBeNull();
  });
});

describe("limited multipart parsing", () => {
  const multipart = (payload: string) => {
    const boundary = "----tec-test-boundary";
    return {
      contentType: `multipart/form-data; boundary=${boundary}`,
      body: `--${boundary}\r\nContent-Disposition: form-data; name="note"\r\n\r\nhello\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="tiny.png"\r\nContent-Type: image/png\r\n\r\n${payload}\r\n--${boundary}--\r\n`,
    };
  };
  const chunkedRequest = (body: string, contentType: string) =>
    new Request("http://localhost/upload", {
      method: "POST",
      headers: { "content-type": contentType },
      body: new ReadableStream({
        start(controller) {
          const bytes = new TextEncoder().encode(body);
          controller.enqueue(bytes.slice(0, 40));
          controller.enqueue(bytes.slice(40));
          controller.close();
        },
      }),
      duplex: "half",
    } as any);

  test("parses a valid chunked upload without Content-Length", async () => {
    const { contentType, body } = multipart("png-bytes");
    const parsed = await parseFormLimited(chunkedRequest(body, contentType), 4096);
    expect(parsed.fields.note).toBe("hello");
    expect(parsed.files[0]?.file.name).toBe("tiny.png");
  });

  test("rejects a chunked upload that exceeds the hard limit", async () => {
    const { contentType, body } = multipart("x".repeat(500));
    let error: any = null;
    try {
      await parseFormLimited(chunkedRequest(body, contentType), 200, "Zu groß.");
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(413);
    expect(error.code).toBe("FILE_TOO_LARGE");
    expect(error.message).toBe("Zu groß.");
  });
});

describe("CSV export hardening", () => {
  test("neutralizes spreadsheet formulas without changing ordinary values", async () => {
    const response = csvResponse(
      [
        { name: "=cmd|' /C calc'!A0", phone: "+49 123", negative: -5, date: "2026-12-07", note: "normal" },
        { name: "@SUM(1,1)", phone: "0049", negative: 5, date: "2026-12-08", note: 'quote " inside' },
      ],
      "test.csv"
    );
    const text = await response.text();
    expect(text).toContain("'=cmd|' /C calc'!A0");
    expect(text).toContain("'+49 123");
    expect(text).not.toContain("'-5");
    expect(text.split("\r\n")[1].split(";")).toContain("-5");
    expect(text).toContain("'@SUM(1,1)");
    expect(text).toContain("2026-12-07");
    expect(text).toContain('"quote "" inside"');
  });

  test("keeps explicit columns for an empty export", async () => {
    const response = csvResponse([], "leer.csv", ["Art", "Bezeichnung"]);
    const text = await response.text();
    expect(text.replace(/^\uFEFF/, "")).toBe("Art;Bezeichnung");
    expect(String(response.headers.get("content-type"))).toContain("text/csv");
  });
});
