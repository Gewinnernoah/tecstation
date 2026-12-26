import { api } from "../api.js";
import { page } from "../router.js";
import { esc, icon } from "../ui.js";
import { pageHeader } from "./shared.js";
import { currentParams, navigateInventory } from "./inventory-utils.js";
import { devicesTab, filtersHtml, devicesTable, openNewDevice, mountGlobalDeviceActions } from "./inventory-devices.js";
import { kitsHtml, kitsTab, mapHtml, mapTab, openNewStorage } from "./inventory-map.js";
import { consumablesTab, consumablesHtml, openConsumableModal, openAdjustModal } from "./inventory-consumables.js";
import { auditsTab, auditsHtml, openAudit } from "./inventory-audits.js";
import { repairsTab, repairsHtml, openEditRepair } from "./inventory-repairs.js";

const TABS = [devicesTab, mapTab, kitsTab, consumablesTab, auditsTab, repairsTab];

function tabByKey(key) {
  return TABS.find((tab) => tab.key === key) || null;
}

function tabsHtml(active, data, ctx) {
  const tabs = TABS.filter((tab) => !tab.permission || ctx?.has?.(tab.permission));
  return `<div class="tabs">${tabs.map((tab) => {
    const count = tab.count?.(data);
    return `<a class="tab ${tab.key === active ? "active" : ""}" href="#/inventory?tab=${tab.key}">
      ${icon(tab.icon, 15)} ${esc(tab.label)}${count ? `<span class="count">${count}</span>` : ""}</a>`;
  }).join("")}</div>`;
}

async function loadInventory(ctx) {
  const query = ctx.query;
  const requested = ctx.path.endsWith("/repairs") ? "repairs" : query.get("tab") || "devices";
  let tab = tabByKey(requested) || devicesTab;
  if (tab.permission && !ctx.has(tab.permission))
    tab = devicesTab;
  const common = { storages: await api.get("/api/inventory/storages") };
  const data = await tab.load(ctx, common);
  return { tab: tab.key, ...data };
}

page("/inventory", {
  permission: "inventory.view",
  hideRoles: ["teacher"],
  title: "Inventar",
  refreshOn: ["inventory", "consumables"],
  async load(ctx) {
    return loadInventory(ctx);
  },
  render(data, ctx) {
    const tab = tabByKey(data.tab) || devicesTab;
    const actions = `<a class="btn" href="#/inventory?tab=map">${icon("map", 16)} Lagerortkarte</a>
      ${ctx.has("inventory.manage") ? `<button class="btn btn--soft" id="scan-device">${icon("scan", 16)} Scannen</button>` : ""}
      ${ctx.has("inventory.manage") ? `<button class="btn btn--primary" id="add-device">${icon("plus", 16)} Gerät hinzufügen</button>` : ""}`;
    return `<div class="page">
      ${pageHeader({ title: "Inventar", sub: "Jedes Gerät mit Lagerort, Fach, Zustand und Verfügbarkeit.", actions })}
      ${tabsHtml(tab.key, data, ctx)}
      ${tab.render(data, ctx)}
    </div>`;
  },
  mount(root, data, ctx) {
    const tab = tabByKey(data.tab) || devicesTab;
    mountGlobalDeviceActions(root, data, ctx);
    tab.mount?.(root, data, ctx);
  }
});

page("/inventory/repairs", {
  permission: "inventory.manage",
  hideRoles: ["teacher"],
  title: "Reparaturen",
  refreshOn: ["inventory"],
  async load(ctx) {
    const [repairs, storages] = await Promise.all([api.get("/api/inventory/repairs"), api.get("/api/inventory/storages")]);
    return { tab: "repairs", repairs, storages };
  },
  render(data, ctx) {
    return `<div class="page">${pageHeader({
      title: "Reparaturen",
      sub: "Schadensmeldungen, Aufnahmeformulare und Reparaturverlauf.",
      actions: `<a class="btn" href="#/inventory">${icon("box", 16)} Inventar</a>`
    })}${repairsHtml(data, ctx)}</div>`;
  },
  mount(root, data, ctx) {
    repairsTab.mount(root, data, ctx);
  }
});

export {
  TABS,
  auditsHtml,
  consumablesHtml,
  currentParams,
  devicesTable,
  filtersHtml,
  kitsHtml,
  kitsTab,
  loadInventory,
  mapHtml,
  navigateInventory,
  openAdjustModal,
  openAudit,
  openConsumableModal,
  openEditRepair,
  openNewDevice,
  openNewStorage,
  repairsHtml,
  tabsHtml
};
