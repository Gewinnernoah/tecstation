import { afterEach, describe, expect, test } from "bun:test";
import { NAV, navHtml } from "../src/web/js/app-nav.js";
import { createPluginHost, loadPlugins, pluginEntryPath, resetPluginNav } from "../src/web/js/app-plugins.js";
import { match, registry } from "../src/web/js/router.js";

function plugin(overrides: Record<string, any> = {}) {
  const id = String(overrides.id || "demo-helper");
  return {
    id,
    name: "Demo-Helfer",
    version: "1.0.0",
    description: "Test",
    author: "Test",
    permission: "tasks.view",
    access_permission: `plugin.${id}.use`,
    ...overrides,
  };
}

afterEach(() => {
  resetPluginNav();
});

describe("plugin navigation", () => {
  test("creates its own section with subpage entries", () => {
    const before = registry.length;
    try {
      const host = createPluginHost(plugin());
      host.registerPage({ title: "Übersicht", path: "/plugins/demo-helper", render: () => "<div>root</div>", permission: "admin" });
      host.registerPage({ title: "Archiv", path: "/plugins/demo-helper/archiv", render: () => "<div>archiv</div>" });
      host.registerPage({ title: "Detail", path: "/plugins/demo-helper/items/:id", render: () => "<div>detail</div>" });
      const result = host.registerNavSection({
        label: "Demo-Werkzeuge",
        items: [
          { label: "Übersicht", icon: "star", path: "/plugins/demo-helper" },
          { label: "Archiv", icon: "list", path: "/plugins/demo-helper/archiv" },
          { label: "Doppelt", icon: "box", path: "/plugins/demo-helper/archiv" },
        ],
      });
      expect(result).toEqual({ label: "Demo-Werkzeuge", items: 2 });
      const group = NAV.find((entry) => entry.group === "Demo-Werkzeuge");
      expect(group?.pluginOwned).toBe(true);
      expect(group?.pluginId).toBe("demo-helper");
      expect(group?.items.map((item: any) => item.path)).toEqual(["/plugins/demo-helper", "/plugins/demo-helper/archiv"]);
      expect(group?.items.every((item: any) => item.perm === "plugin.demo-helper.use")).toBe(true);
      expect(group?.items.find((item: any) => item.label === "Archiv")?.icon).toBe("list");
      expect(NAV.findIndex((entry) => entry.group === "Demo-Werkzeuge")).toBeLessThan(
        NAV.findIndex((entry) => entry.group === "Administration")
      );
      expect(pluginEntryPath("demo-helper")).toBe("/plugins/demo-helper");

      const root = match("/plugins/demo-helper");
      const archive = match("/plugins/demo-helper/archiv");
      const detail = match("/plugins/demo-helper/items/42");
      expect(root?.route.path).toBe("/plugins/demo-helper");
      expect(archive?.route.path).toBe("/plugins/demo-helper/archiv");
      expect(detail?.route.path).toBe("/plugins/demo-helper/items/:id");
      expect(detail?.params).toEqual({ id: "42" });
      // The extension permission is authoritative; pages cannot widen access.
      expect(root?.route.view?.permission).toBe("plugin.demo-helper.use");
      expect(archive?.route.view?.render()).toBe("<div>archiv</div>");

      const withPerm = navHtml({ me: { user: { role: "teacher", permissions: ["plugin.demo-helper.use"] } }, badges: {} });
      expect(withPerm).toContain("Demo-Werkzeuge");
      expect(withPerm).toContain('href="#/plugins/demo-helper/archiv"');
      const withoutPerm = navHtml({ me: { user: { role: "teacher", permissions: ["tasks.view"] } }, badges: {} });
      expect(withoutPerm).not.toContain("Demo-Werkzeuge");
      expect(withoutPerm).not.toContain('href="#/plugins/demo-helper"');
    } finally {
      registry.length = before;
    }
  });

  test("keeps classic entries in the shared group and merges repeated sections", () => {
    const before = registry.length;
    try {
      const classic = createPluginHost(plugin({ id: "classic-helper", name: "Klassiker", permission: "authenticated" }));
      classic.registerNav({ label: "Klassiker", icon: "star", path: "/plugins/classic-helper" });
      const shared = NAV.find((entry) => entry.group === "Erweiterungen");
      expect(shared?.pluginOwned).toBe(true);
      expect(shared?.items.some((item: any) => item.path === "/plugins/classic-helper" && item.perm === "plugin.classic-helper.use")).toBe(true);

      const multi = createPluginHost(plugin({ id: "multi-helper", name: "Multi", permission: "inventory.view" }));
      expect(multi.registerNavSection({ label: "Multi-Bereich" })).toEqual({ label: "Multi-Bereich", items: 0 });
      multi.registerNav({ label: "Start", icon: "box", path: "/plugins/multi-helper", section: "Multi-Bereich" });
      multi.registerNav({ label: "Details", icon: "list", path: "/plugins/multi-helper/details", section: { label: "Multi-Bereich" } });
      multi.registerNavSection({
        label: "Multi-Bereich",
        items: [{ label: "Mehr", icon: "box", path: "/plugins/multi-helper/mehr" }],
      });
      const groups = NAV.filter((entry) => entry.pluginOwned && entry.pluginId === "multi-helper");
      expect(groups.length).toBe(1);
      expect(groups[0].group).toBe("Multi-Bereich");
      expect(groups[0].items.map((item: any) => item.label)).toEqual(["Start", "Details", "Mehr"]);
      expect(groups[0].items.every((item: any) => item.perm === "plugin.multi-helper.use")).toBe(true);

      const ownIndex = NAV.findIndex((entry) => entry.group === "Multi-Bereich");
      const sharedIndex = NAV.findIndex((entry) => entry.group === "Erweiterungen");
      const adminIndex = NAV.findIndex((entry) => entry.group === "Administration");
      expect(ownIndex).toBeLessThan(sharedIndex);
      expect(sharedIndex).toBeLessThan(adminIndex);
      expect(NAV.some((entry) => entry.pluginOwned && entry.group === "Erweiterungen" && !entry.pluginId)).toBe(true);
    } finally {
      registry.length = before;
    }
  });

  test("protects reserved section titles and page/path boundaries", () => {
    const before = registry.length;
    try {
      const host = createPluginHost(plugin({ id: "safe-helper", name: "Sicher", permission: "authenticated" }));
      host.registerNavSection({ label: "Administration", items: [{ label: "Start", path: "/plugins/safe-helper" }] });
      const own = NAV.find((entry) => entry.pluginOwned && entry.pluginId === "safe-helper");
      expect(own).toBeTruthy();
      expect(own?.group).not.toBe("Administration");
      expect(own?.group).toContain("Sicher");

      const second = createPluginHost(plugin({ id: "other-helper", name: "Andere", permission: "authenticated" }));
      second.registerNavSection({ label: own!.group, items: [{ label: "Start", path: "/plugins/other-helper" }] });
      const other = NAV.find((entry) => entry.pluginOwned && entry.pluginId === "other-helper");
      expect(other?.group).not.toBe(own?.group);
      expect(other?.group).toContain("other-helper");

      expect(() => host.registerPage({ title: "Falsch", path: "/plugins/other-helper", render: () => "" })).toThrow("Plugin-Seiten");
      expect(() => host.registerNav({ label: "Falsch", path: "/plugins/other-helper/x" })).toThrow("Plugin-Seiten");
      expect(() => host.registerPage({ title: "Pfad", path: "/plugins/safe-helper/../other", render: () => "" })).toThrow("Plugin-Seiten");
      expect(() => host.registerNavSection(null as any)).toThrow("registerNavSection");

      resetPluginNav();
      expect(NAV.some((entry) => entry.pluginOwned)).toBe(false);
    } finally {
      registry.length = before;
    }
  });

  test("rejects invalid entries without leaving partial navigation", () => {
    const before = registry.length;
    try {
      const host = createPluginHost(plugin({ id: "atomic-helper", name: "Atomar", permission: "authenticated" }));
      expect(() =>
        host.registerNavSection({
          label: "Atomar",
          items: [
            { label: "Gut", path: "/plugins/atomic-helper" },
            { label: "Schlecht", path: "/plugins/other/falsch" },
          ],
        })
      ).toThrow("Plugin-Seiten");
      expect(NAV.some((entry) => entry.group === "Atomar")).toBe(false);
      expect(match("/plugins/atomic-helper")).toBeNull();
      expect(() => host.registerNav({ label: "Falsch", path: "/plugins/other/falsch" })).toThrow("Plugin-Seiten");
      expect(NAV.some((entry) => entry.pluginOwned)).toBe(false);
    } finally {
      registry.length = before;
    }
  });

  test("loads plugins end to end, rolls back a broken client and reloads cleanly", async () => {
    const before = registry.length;
    const originalError = console.error;
    console.error = () => {};
    const modules: Record<string, any> = {
      "/api/plugins/alpha/client.js": {
        default(host: any) {
          host.registerPage({ title: "Alpha", path: "/plugins/alpha", render: () => "<p>alpha</p>" });
          host.registerPage({ title: "Archiv", path: "/plugins/alpha/archiv", render: () => "<p>archiv</p>" });
          host.registerNavSection({
            label: "Alpha",
            items: [
              { label: "Start", icon: "star", path: "/plugins/alpha" },
              { label: "Archiv", icon: "list", path: "/plugins/alpha/archiv" },
            ],
          });
        },
      },
      "/api/plugins/broken/client.js": {
        default(host: any) {
          host.registerNavSection({ label: "Kaputt", items: [{ label: "Start", path: "/plugins/broken" }] });
          host.registerNav({ label: "Kaputt", path: "/plugins/broken/teil" });
          host.registerPage({ title: "Kaputt", path: "/plugins/broken", render: () => "<p>kaputt</p>" });
          throw new Error("kaputt");
        },
      },
      "/api/plugins/open/client.js": {
        default(host: any) {
          host.registerNav({ label: "Offen", icon: "book", path: "/plugins/open/start" });
          host.registerPage({ title: "Offen", path: "/plugins/open/start", render: () => "<p>offen</p>" });
        },
      },
    };
    const importClient = async (url: string) => modules[url];
    try {
      const first = await loadPlugins({
        ui: async () => ({
          plugins: [
            { id: "alpha", name: "Alpha", permission: "tasks.view", client_url: "/api/plugins/alpha/client.js" },
            { id: "broken", name: "Kaputt", permission: "tasks.view", client_url: "/api/plugins/broken/client.js" },
            { id: "open", name: "Offen", permission: "authenticated", client_url: "/api/plugins/open/client.js" },
          ],
        }),
        importClient,
      });
      expect(first).toEqual(["alpha", "open"]);
      const alpha = NAV.find((entry) => entry.group === "Alpha");
      expect(alpha?.items.map((item: any) => item.path)).toEqual(["/plugins/alpha", "/plugins/alpha/archiv"]);
      expect(alpha?.items.every((item: any) => item.perm === "plugin.alpha.use")).toBe(true);
      expect(NAV.some((entry) => entry.group === "Kaputt")).toBe(false);
      expect(NAV.some((entry) => entry.pluginId === "broken")).toBe(false);
      expect(match("/plugins/broken")).toBeNull();
      const shared = NAV.find((entry) => entry.group === "Erweiterungen");
      expect(shared?.items.some((item: any) => item.path === "/plugins/open/start" && item.perm === "plugin.open.use")).toBe(true);
      expect(match("/plugins/open/start")?.route.view?.permission).toBe("plugin.open.use");
      expect(pluginEntryPath("open")).toBe("/plugins/open/start");
      expect(pluginEntryPath("broken")).toBe("/plugins/broken");

      const second = await loadPlugins({
        ui: async () => ({
          plugins: [{ id: "alpha", name: "Alpha", permission: "tasks.view", client_url: "/api/plugins/alpha/client.js" }],
        }),
        importClient,
      });
      expect(second).toEqual(["alpha"]);
      expect(NAV.filter((entry) => entry.group === "Alpha").length).toBe(1);
      expect(NAV.some((entry) => entry.group === "Erweiterungen")).toBe(false);
      expect(NAV.some((entry) => entry.pluginId === "open")).toBe(false);
    } finally {
      console.error = originalError;
      registry.length = before;
    }
  });
});
