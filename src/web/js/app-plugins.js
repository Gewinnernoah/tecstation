import { api } from "./api.js";
import { page, navigate } from "./router.js";
import { NAV } from "./app-nav.js";
import { esc, printDocument, toast } from "./ui.js";

const PLUGIN_NAV_GROUP = "Erweiterungen";
const pluginEntryPaths = new Map();

/** First page or navigation path registered by a client plugin (for the admin list). */
export function pluginEntryPath(id) {
  return pluginEntryPaths.get(id) || pluginPrefix(id);
}

function pluginPrefix(id) {
  return `/plugins/${id}`;
}

function pluginPagePath(id, value) {
  const path = String(value || pluginPrefix(id)).trim().replace(/\/+$/, "") || pluginPrefix(id);
  const prefix = pluginPrefix(id);
  if (path !== prefix && !path.startsWith(`${prefix}/`)) throw new Error(`Plugin-Seiten müssen unter ${prefix} beginnen.`);
  if (path.includes("..") || path.includes("?") || path.includes("#") || /\s/.test(path)) throw new Error("Ungültiger Plugin-Seitenpfad.");
  return path;
}

function pluginApiPath(id, value) {
  const suffix = String(value || "").trim();
  if (!/^\/[A-Za-z0-9._:/-]*$/.test(suffix) || suffix.includes("..")) throw new Error("Ungültiger Plugin-API-Pfad.");
  return `/api/plugins/${id}${suffix === "/" ? "" : suffix}`;
}

function resetPluginNav() {
  const index = NAV.findIndex((group) => group.group === PLUGIN_NAV_GROUP);
  if (index >= 0) NAV.splice(index, 1);
}

function ensurePluginNavGroup() {
  let group = NAV.find((entry) => entry.group === PLUGIN_NAV_GROUP);
  if (group) return group;
  group = { group: PLUGIN_NAV_GROUP, items: [] };
  const adminIndex = NAV.findIndex((entry) => entry.group === "Administration");
  if (adminIndex >= 0) NAV.splice(adminIndex, 0, group);
  else NAV.push(group);
  return group;
}

function createHost(plugin) {
  const prefix = pluginPrefix(plugin.id);
  const permission = plugin.permission && plugin.permission !== "authenticated" ? plugin.permission : null;
  const basePath = `/api/plugins/${plugin.id}`;
  const pluginApi = {
    get: (path, params, opts) => api.get(pluginApiPath(plugin.id, path), params, opts),
    post: (path, body, opts) => api.post(pluginApiPath(plugin.id, path), body, opts),
    patch: (path, body, opts) => api.patch(pluginApiPath(plugin.id, path), body, opts),
    put: (path, body, opts) => api.put(pluginApiPath(plugin.id, path), body, opts),
    del: (path, body, opts) => api.del(pluginApiPath(plugin.id, path), body, opts),
    upload: (path, formData, opts) => api.upload(pluginApiPath(plugin.id, path), formData, opts)
  };
  return {
    plugin: {
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      author: plugin.author,
      permission: plugin.permission
    },
    api: pluginApi,
    esc,
    toast,
    printDocument: (title, bodyHtml, options) => printDocument(title, bodyHtml, options),
    navigate: (path) => navigate(String(path || "")),
    assetUrl: (path) => {
      const value = String(path || "").replace(/^\/+/, "");
      if (!/^[A-Za-z0-9._/-]+$/.test(value) || value.includes("..")) throw new Error("Ungültiger Asset-Pfad.");
      return `${basePath}/assets/${value}`;
    },
    registerPage(view) {
      if (!view || typeof view !== "object" || typeof view.render !== "function")
        throw new Error("registerPage braucht eine Ansicht mit render-Funktion.");
      const path = pluginPagePath(plugin.id, view.path || prefix);
      const entry = { ...view, path, title: view.title || plugin.name };
      if (!pluginEntryPaths.has(plugin.id)) pluginEntryPaths.set(plugin.id, path);
      // The manifest permission is authoritative; a plugin cannot widen its own access.
      if (permission) entry.permission = permission;
      else delete entry.permission;
      delete entry.permissions;
      delete entry.permissionAny;
      delete entry.permissionPrefix;
      page(path, entry);
    },
    registerNav(item = {}) {
      const path = pluginPagePath(plugin.id, item.path || prefix);
      const label = String(item.label || plugin.name).trim().slice(0, 60) || plugin.name;
      const icon = /^[a-z0-9-]+$/.test(String(item.icon || "")) ? String(item.icon) : "star";
      const group = ensurePluginNavGroup();
      if (!pluginEntryPaths.has(plugin.id)) pluginEntryPaths.set(plugin.id, path);
      if (!group.items.some((entry) => entry.path === path)) {
        group.items.push({ path, label, icon, ...(permission ? { perm: permission } : {}), pluginId: plugin.id });
      }
    }
  };
}

/** Load active UI plugins and let them register pages and navigation entries. */
export async function loadPlugins() {
  pluginEntryPaths.clear();
  resetPluginNav();
  let payload;
  try {
    payload = await api.get("/api/plugins/ui");
  } catch (err) {
    console.warn("Erweiterungen konnten nicht geladen werden", err);
    return [];
  }
  const plugins = Array.isArray(payload?.plugins) ? payload.plugins : [];
  const loaded = [];
  for (const plugin of plugins) {
    if (!plugin?.client_url) continue;
    try {
      const module = await import(plugin.client_url);
      const register = module?.default;
      if (typeof register !== "function") throw new Error("client.js muss eine Funktion als Standard-Export bereitstellen.");
      await register(createHost(plugin));
      loaded.push(plugin.id);
    } catch (err) {
      console.error(`Erweiterung ${plugin.id} konnte im Browser nicht geladen werden`, err);
    }
  }
  if (!NAV.some((group) => group.group === PLUGIN_NAV_GROUP && group.items.length)) {
    const index = NAV.findIndex((group) => group.group === PLUGIN_NAV_GROUP);
    if (index >= 0) NAV.splice(index, 1);
  }
  return loaded;
}
