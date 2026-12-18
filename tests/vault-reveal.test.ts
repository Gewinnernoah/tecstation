import { describe, expect, test } from "bun:test";
import { singleFlight } from "../src/web/js/ui.js";

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("vault reveal double-click guard", () => {
  test("starts only one request while a reveal is in flight", async () => {
    let calls = 0;
    const gate = deferred<void>();
    const reveal = singleFlight(async () => {
      calls += 1;
      await gate.promise;
      return "secret";
    });

    const first = reveal();
    const second = reveal();

    expect(calls).toBe(1);
    expect(await second).toBeUndefined();

    gate.resolve(undefined);
    expect(await first).toBe("secret");
    expect(await reveal()).toBe("secret");
    expect(calls).toBe(2);
  });

  test("allows a retry after a failed confirmation", async () => {
    let attempts = 0;
    const reveal = singleFlight(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("Das Passwort ist nicht korrekt.");
      return "secret";
    });

    await expect(reveal()).rejects.toThrow("nicht korrekt");
    expect(await reveal()).toBe("secret");
    expect(attempts).toBe(2);
  });
});
