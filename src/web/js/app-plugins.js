import { api } from "./api.js";
import { page, navigate, registry } from "./router.js";
import { NAV } from "./app-nav.js";
import { esc, printDocument, toast } from "./ui.js";
import { pluginPermissionFor } from "../../shared/plugin-permissions.js";

export const PLUGIN_NAV_GROUP = "Erweiterungen";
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

function normalizeNavLabel(value, fallback, max = 60) {
  const text = String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  return text || String(fallback ?? "").trim().replace(/\s+/g, " ").slice(0, max);
}

function coreNavGroupLabels() {
  return new Set(NAV.filter((entry) => !entry.pluginOwned).map((entry) => String(entry.group || "").toLowerCase()));
}

function uniqueSectionLabel(plugin, rawLabel) {
  const reserved = coreNavGroupLabels();
  reserved.add(PLUGIN_NAV_GROUP.toLowerCase());
  let label = normalizeNavLabel(rawLabel, plugin.name) || plugin.id;
  if (reserved.has(label.toLowerCase())) label = normalizeNavLabel(plugin.name, plugin.id) || plugin.id;
  if (reserved.has(label.toLowerCase())) label = normalizeNavLabel(`${plugin.name} (${plugin.id})`, plugin.id);
  const taken = NAV.some(
    (entry) =>
      entry.pluginOwned &&
      entry.pluginId &&
      entry.pluginId !== plugin.id &&
      String(entry.group || "").toLowerCase() === label.toLowerCase()
  );
  if (taken) label = normalizeNavLabel(`${label} (${plugin.id})`, plugin.id);
  return label;
}

function ensureSharedNavGroup() {
  let group = NAV.find((entry) => entry.pluginOwned && !entry.pluginId);
  if (group) return group;
  group = { group: PLUGIN_NAV_GROUP, pluginOwned: true, items: [] };
  const adminIndex = NAV.findIndex((entry) => entry.group === "Administration");
  if (adminIndex >= 0) NAV.splice(adminIndex, 0, group);
  else NAV.push(group);
  return group;
}

function ensurePluginSection(plugin, rawLabel) {
  const label = uniqueSectionLabel(plugin, rawLabel);
  const existing = NAV.find(
    (entry) =>
      entry.pluginOwned &&
      entry.pluginId === plugin.id &&
      String(entry.group || "").toLowerCase() === label.toLowerCase()
  );
  if (existing) return existing;
  const group = { group: label, pluginOwned: true, pluginId: plugin.id, items: [] };
  // Dedicated extension sections sit before the shared "Erweiterungen" group.
  const sharedIndex = NAV.findIndex((entry) => entry.pluginOwned && !entry.pluginId);
  const adminIndex = NAV.findIndex((entry) => entry.group === "Administration");
  const insertAt = sharedIndex >= 0 ? sharedIndex : adminIndex >= 0 ? adminIndex : NAV.length;
  NAV.splice(insertAt, 0, group);
  return group;
}

/** Remove every extension-owned section and entry (before a fresh plugin load). */
export function resetPluginNav() {
  for (let index = NAV.length - 1; index >= 0; index -= 1) {
    if (NAV[index].pluginOwned) NAV.splice(index, 1);
  }
  pluginEntryPaths.clear();
}

/** Remove only the navigation entries of one extension (rollback after a failed client). */
function removePluginNav(pluginId) {
  for (let index = NAV.length - 1; index >= 0; index -= 1) {
    const group = NAV[index];
    if (!group.pluginOwned) continue;
    if (group.pluginId === pluginId) {
      NAV.splice(index, 1);
      continue;
    }
    if (!group.pluginId) group.items = group.items.filter((item) => item.pluginId !== pluginId);
  }
}

function sectionLabelFrom(section) {
  if (typeof section === "string") return section;
  if (section && typeof section === "object") return section.label || section.title || "";
  return "";
}

export function createPluginHost(plugin) {
  const prefix = pluginPrefix(plugin.id);
  // Every extension has its own permission; the manifest permission is an
  // additional server-side requirement and does not replace this key.
  const permission = String(plugin.access_permission || "").trim() || pluginPermissionFor(plugin.id);
  const basePath = `/api/plugins/${plugin.id}`;
  const pluginApi = {
    get: (path, params, opts) => api.get(pluginApiPath(plugin.id, path), params, opts),
    post: (path, body, opts) => api.post(pluginApiPath(plugin.id, path), body, opts),
    patch: (path, body, opts) => api.patch(pluginApiPath(plugin.id, path), body, opts),
    put: (path, body, opts) => api.put(pluginApiPath(plugin.id, path), body, opts),
    del: (path, body, opts) => api.del(pluginApiPath(plugin.id, path), body, opts),
    upload: (path, formData, opts) => api.upload(pluginApiPath(plugin.id, path), formData, opts)
  };
  const rememberEntry = (path) => {
    if (!pluginEntryPaths.has(plugin.id)) pluginEntryPaths.set(plugin.id, path);
  };
  const buildNavEntry = (item) => {
    const path = pluginPagePath(plugin.id, item.path || prefix);
    const label = normalizeNavLabel(item.label, plugin.name) || plugin.name;
    const icon = /^[a-z0-9-]+$/.test(String(item.icon || "")) ? String(item.icon) : "star";
    return { path, label, icon, perm: permission, pluginId: plugin.id };
  };
  const addNavEntry = (group, entry) => {
    rememberEntry(entry.path);
    if (!group.items.some((existing) => existing.path === entry.path)) group.items.push(entry);
  };
  return {
    plugin: {
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      author: plugin.author,
      permission: plugin.permission,
      access_permission: permission,
      docs_url: plugin.docs_url || null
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
      rememberEntry(path);
      // The extension permission is authoritative; a plugin cannot widen its own access.
      entry.permission = permission;
      delete entry.permissions;
      delete entry.permissionAny;
      delete entry.permissionPrefix;
      page(path, entry);
    },
    registerNav(item = {}) {
      if (!item || typeof item !== "object" || Array.isArray(item))
        throw new Error("registerNav braucht ein Objekt.");
      const entry = buildNavEntry(item);
      const section = item.section;
      const group =
        section !== undefined && section !== null && section !== ""
          ? ensurePluginSection(plugin, sectionLabelFrom(section) || plugin.name)
          : ensureSharedNavGroup();
      addNavEntry(group, entry);
    },
    /** Create (or extend) the extension's own section in the left navigation. */
    registerNavSection(section = {}) {
      if (!section || typeof section !== "object" || Array.isArray(section))
        throw new Error("registerNavSection braucht ein Objekt mit label und items.");
      const items = Array.isArray(section.items) ? section.items : [];
      // Validate every item first so a bad entry never leaves a partial section behind.
      const entries = items.map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item))
          throw new Error("registerNavSection: Jeder Eintrag braucht label und path.");
        return buildNavEntry(item);
      });
      const group = ensurePluginSection(plugin, section.label || section.title || plugin.name);
      for (const entry of entries) addNavEntry(group, entry);
      return { label: group.group, items: group.items.length };
    }
  };
}

/** Load active UI plugins and let them register pages and navigation entries. */
export async function loadPlugins(options = {}) {
  resetPluginNav();
  let payload;
  try {
    payload = typeof options.ui === "function" ? await options.ui() : await api.get("/api/plugins/ui");
  } catch (err) {
    console.warn("Erweiterungen konnten nicht geladen werden", err);
    return [];
  }
  const plugins = Array.isArray(payload?.plugins) ? payload.plugins : [];
  const importClient = typeof options.importClient === "function" ? options.importClient : (url) => import(url);
  const loaded = [];
  for (const plugin of plugins) {
    if (!plugin?.client_url) continue;
    const routeCount = registry.length;
    try {
      const module = await importClient(plugin.client_url);
      const register = module?.default;
      if (typeof register !== "function") throw new Error("client.js muss eine Funktion als Standard-Export bereitstellen.");
      await register(createPluginHost(plugin));
      loaded.push(plugin.id);
    } catch (err) {
      // Roll back pages and navigation entries of a client that failed halfway.
      registry.splice(routeCount);
      removePluginNav(plugin.id);
      pluginEntryPaths.delete(plugin.id);
      console.error(`Erweiterung ${plugin.id} konnte im Browser nicht geladen werden`, err);
    }
  }
  for (let index = NAV.length - 1; index >= 0; index -= 1) {
    if (NAV[index].pluginOwned && !NAV[index].items.length) NAV.splice(index, 1);
  }
  return loaded;
}
