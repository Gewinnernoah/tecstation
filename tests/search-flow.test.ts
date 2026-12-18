import { describe, expect, test } from "bun:test";
import { latestRequest } from "../src/web/js/api.js";
import { firstSearchHref, isSearchTermReady, searchResultGroups } from "../src/web/js/search.js";

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("global search race handling", () => {
  test("aborts the previous request and ignores its late result", async () => {
    const gate = latestRequest();
    let firstSignal: AbortSignal | undefined;
    const firstGate = deferred<string>();
    const first = gate.run((signal: AbortSignal) => {
      firstSignal = signal;
      return firstGate.promise;
    });

    const second = await gate.run(async () => "latest");

    expect(firstSignal?.aborted).toBe(true);
    firstGate.resolve("stale");
    expect(await first).toBeUndefined();
    expect(second).toBe("latest");
  });

  test("drops a stale result even when the task ignores the abort signal", async () => {
    const gate = latestRequest();
    let finishFirst!: (value: string) => void;
    const first = gate.run(
      () =>
        new Promise<string>((resolve) => {
          finishFirst = resolve;
        })
    );

    expect(await gate.run(async () => "latest")).toBe("latest");
    finishFirst("stale");
    expect(await first).toBeUndefined();
  });

  test("cancel aborts and discards a pending search", async () => {
    const gate = latestRequest();
    const pending = gate.run(
      (signal: AbortSignal) =>
        new Promise((_, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
            { once: true }
          );
        })
    );

    gate.cancel();
    expect(await pending).toBeUndefined();
  });
});

describe("search Enter target", () => {
  test("uses the first row of the first non-empty group", () => {
    const groups = searchResultGroups({
      tickets: [{ id: "t1" }],
      items: [{ id: "i1" }],
    });

    expect(groups.map(([label]) => label)).toEqual(["Geräte", "Tickets"]);
    expect(firstSearchHref(groups)).toBe("/inventory/i1");
  });

  test("builds targets for tickets, tasks, articles and rooms", () => {
    expect(firstSearchHref(searchResultGroups({ tickets: [{ id: "t1" }] }))).toBe("/tickets/t1");
    expect(firstSearchHref(searchResultGroups({ tasks: [{ id: "task1" }] }))).toBe("/tasks/task/task1");
    expect(firstSearchHref(searchResultGroups({ kb: [{ slug: "wlan" }] }))).toBe("/kb/wlan");
    expect(firstSearchHref(searchResultGroups({ rooms: [{ id: "r1" }] }))).toBe("/rooms/r1");
  });

  test("has no Enter target without results", () => {
    expect(firstSearchHref(searchResultGroups({}))).toBeNull();
    expect(firstSearchHref([])).toBeNull();
  });

  test("requires at least two non-space characters", () => {
    expect(isSearchTermReady("")).toBe(false);
    expect(isSearchTermReady(" a ")).toBe(false);
    expect(isSearchTermReady("ab")).toBe(true);
  });
});
