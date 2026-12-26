import { describe, expect, test } from "bun:test";
import { match } from "../src/web/js/router.js";
import { selection } from "../src/web/js/views/reserve.js";
import "../src/web/js/views/reserve.js";

function makeEntry(id: string, name: string, category: string, opts: any = {}) {
  const status = opts.status || "available";
  return {
    available: opts.available !== false,
    status,
    conflicts: opts.conflicts || [],
    item: {
      id,
      name,
      category,
      inv_no: id.toUpperCase(),
      status,
      manufacturer: "Epson",
      model: "X1",
      photo: null,
      storage_label: "Regal A · Fach 2",
    },
  };
}

function reserveView() {
  const view = match("/reserve")?.route.view;
  if (!view) throw new Error("Reserveansicht nicht gefunden.");
  return view;
}

const baseData = (items: any[], kits: any[] = [], extra: any = {}) => ({
  from: Date.now(),
  to: Date.now() + 90 * 60000,
  date: "2026-12-23",
  start: "10:00",
  duration: 90,
  roomId: "",
  items,
  kits,
  recommendations: null,
  windowChosen: false,
  ...extra,
});

const ctx = { refs: { rooms: [], lending: { max_items_per_request: 7 } }, has: () => true } as any;

describe("reserve flow", () => {
  test("shows the period selection only after devices were chosen", () => {
    selection.clear();
    try {
      const data = baseData([makeEntry("b1", "Beamer #1", "Beamer")]);
      const before = reserveView().render(data, ctx);
      expect(before).toContain('id="reserve-schedule"');
      expect(before).toMatch(/id="reserve-schedule"[^>]*hidden/);
      expect(before).toContain('id="reserve-period-jump"');
      expect(before).toContain("Zuerst Geräte auswählen");

      selection.add("b1");
      const after = reserveView().render(data, ctx);
      expect(after).not.toMatch(/id="reserve-schedule"[^>]*hidden/);
      expect(after).toContain("Zeitraum & Raum festlegen");
      expect(after).toContain("Schritt 2");
    } finally {
      selection.clear();
    }
  });

  test("keeps selected devices visible when they are unavailable in the chosen window", () => {
    selection.clear();
    try {
      selection.add("b1");
      const data = baseData([makeEntry("b1", "Beamer #1", "Beamer", { available: false, status: "defective" })], [], { windowChosen: true });
      const html = reserveView().render(data, ctx);
      expect(html).toContain("1</b> gewählt · nicht verfügbar");
      expect(html).toContain('data-unbook-group="0"');
    } finally {
      selection.clear();
    }
  });

  test("labels kit removal as Paket abwählen", () => {
    selection.clear();
    try {
      selection.add("k1");
      const data = baseData(
        [makeEntry("k1", "Kabel #1", "Kabel")],
        [{ id: "kit-1", name: "Präsentationspaket", active: true, items: [{ id: "k1" }] }]
      );
      const html = reserveView().render(data, ctx);
      expect(html).toContain("Paket abwählen (1)");
      expect(html).not.toContain("Aus Paket entfernen");
    } finally {
      selection.clear();
    }
  });
});
