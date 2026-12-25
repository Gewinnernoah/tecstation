/*
 * Permission keys owned by extensions. Every installed extension receives its
 * own key; administrators grant it through users and permission presets.
 */
export function pluginPermissionFor(id) {
  return `plugin.${String(id ?? "").trim()}.use`;
}

export function isPluginPermission(permission) {
  return /^plugin\.[a-z0-9][a-z0-9-]{1,39}\.use$/.test(String(permission ?? ""));
}

export function pluginPermissionLabel(name) {
  const label = String(name ?? "").trim() || "Erweiterung";
  return `Erweiterung „${label}“ nutzen`;
}
