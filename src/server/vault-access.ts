export const VAULT_CATEGORIES = ["external", "subprogram", "service", "network", "other"] as const;

export type VaultCategory = (typeof VAULT_CATEGORIES)[number];
export type VaultAccess = "manage" | "view" | null;

export type VaultViewer = {
  id?: string | null;
  role?: string | null;
} | null | undefined;

export type VaultEntryScope = {
  category?: string | null;
  created_by?: string | null;
} | null | undefined;

export function isVaultCategory(value: unknown): value is VaultCategory {
  return typeof value === "string" && (VAULT_CATEGORIES as readonly string[]).includes(value);
}

/** Full-entry and category scopes are only useful if the vault page itself opens. */
export function vaultScopesImplyView(permissions: Iterable<string>): boolean {
  for (const permission of permissions) {
    if (
      permission === "passwords.view_all" ||
      permission === "passwords.manage_all" ||
      permission.startsWith("passwords.category.") ||
      permission.startsWith("passwords.category_manage.")
    ) {
      return true;
    }
  }
  return false;
}

export function vaultCategoryPermission(category: string, mode: "view" | "manage"): string | null {
  if (!isVaultCategory(category)) return null;
  return mode === "manage" ? `passwords.category_manage.${category}` : `passwords.category.${category}`;
}

/**
 * Resolve a user's access to one vault entry.
 *
 * Ownership controls whose entry a user may see; `passwords.manage` is still
 * required for an owner to edit. Category scopes grant access to every entry
 * in that category, and the explicit *_all permissions remain for admins or
 * security leads who need full visibility.
 */
export function vaultAccessFor(
  user: VaultViewer,
  entry: VaultEntryScope,
  hasPermission: (permission: string) => boolean
): VaultAccess {
  if (!user?.id || !entry) return null;
  if (user.role === "admin") return "manage";
  if (hasPermission("passwords.manage_all")) return "manage";

  const category = String(entry.category || "");
  const categoryManage = vaultCategoryPermission(category, "manage");
  if (categoryManage && hasPermission(categoryManage)) return "manage";

  const owner = entry.created_by === user.id;
  if (owner && hasPermission("passwords.manage")) return "manage";
  if (hasPermission("passwords.view_all")) return "view";
  if (owner) return "view";

  const categoryView = vaultCategoryPermission(category, "view");
  if (categoryView && hasPermission(categoryView)) return "view";
  return null;
}
