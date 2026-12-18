import { describe, expect, test } from "bun:test";
import { match } from "../src/web/js/router.js";
import "../src/web/js/views/inventory.js";
import "../src/web/js/views/item.js";

describe("specific navigation", () => {
  test("keeps the literal repairs route ahead of the inventory detail route", () => {
    const found = match("/inventory/repairs");
    expect(found?.route.path).toBe("/inventory/repairs");
    expect(found?.params).toEqual({});
  });

  test("matches and decodes an inventory detail id", () => {
    const found = match("/inventory/geraet%2F42");
    expect(found?.route.path).toBe("/inventory/:id");
    expect(found?.params.id).toBe("geraet/42");
  });

  test("does not match unknown nested paths", () => {
    expect(match("/inventory/repairs/extra")).toBeNull();
    expect(match("/gibt-es-nicht")).toBeNull();
  });
});
