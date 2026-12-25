/**
 * Dynamic permission keys for extensions plus the registry of active plugins.
 * The registry lets permission checks and session payloads recognize the
 * current extensions without creating an import cycle with plugins.ts.
 */

import { PERMISSIONS } from "./defaults";
import { isPluginPermission, pluginPermissionFor, pluginPermissionLabel } from "../shared/plugin-permissions.js";

export { isPluginPermission, pluginPermissionFor, pluginPermissionLabel };

let activePermissions: string[] = [];

export function setActivePluginPermissions(ids: Iterable<string>): void {
  activePermissions = [
    ...new Set(
      [...ids]
        .map((id) => String(id ?? "").trim())
        .filter(Boolean)
        .map((id) => pluginPermissionFor(id)),
    ),
  ].sort();
}

export function activePluginPermissions(): string[] {
  return [...activePermissions];
}

export function isKnownPermission(permission: string): boolean {
  return (PERMISSIONS as string[]).includes(permission) || activePermissions.includes(permission);
}
