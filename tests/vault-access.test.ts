import { describe, expect, test } from "bun:test";
import { VAULT_CATEGORIES, vaultAccessFor, vaultCategoryPermission, vaultScopesImplyView } from "../src/server/vault-access";

function permissions(...keys: string[]) {
  const granted = new Set(keys);
  return (permission: string) => granted.has(permission);
}

const entry = { id: "entry-1", category: "external", created_by: "owner-1" };

describe("vault access scopes", () => {
  test("owners with the manage permission may edit their own entry", () => {
    expect(vaultAccessFor({ id: "owner-1", role: "staff" }, entry, permissions("passwords.manage"))).toBe("manage");
  });

  test("owners without the manage permission only get read access", () => {
    expect(vaultAccessFor({ id: "owner-1", role: "staff" }, entry, permissions("passwords.view"))).toBe("view");
  });

  test("a base view permission no longer exposes another user's entry", () => {
    expect(vaultAccessFor({ id: "other-1", role: "staff" }, entry, permissions("passwords.view"))).toBeNull();
  });

  test("the explicit view-all permission exposes every entry read-only", () => {
    expect(vaultAccessFor({ id: "other-1", role: "staff" }, entry, permissions("passwords.view_all"))).toBe("view");
  });

  test("the explicit manage-all permission exposes every entry for editing", () => {
    expect(vaultAccessFor({ id: "other-1", role: "staff" }, entry, permissions("passwords.manage_all"))).toBe("manage");
  });

  test("a category view scope grants read access only to that category", () => {
    expect(vaultAccessFor({ id: "other-1", role: "staff" }, entry, permissions("passwords.category.external"))).toBe("view");
    expect(vaultAccessFor({ id: "other-1", role: "staff" }, { ...entry, category: "network" }, permissions("passwords.category.external"))).toBeNull();
  });

  test("a category manage scope grants editing access to that category", () => {
    expect(vaultAccessFor({ id: "other-1", role: "staff" }, entry, permissions("passwords.category_manage.external"))).toBe("manage");
    expect(vaultAccessFor({ id: "other-1", role: "staff" }, { ...entry, category: "other" }, permissions("passwords.category_manage.external"))).toBeNull();
  });

  test("administrators keep full access", () => {
    expect(vaultAccessFor({ id: "admin-1", role: "admin" }, entry, permissions())).toBe("manage");
  });

  test("missing users and entries are rejected", () => {
    expect(vaultAccessFor(null, entry, permissions("passwords.view_all"))).toBeNull();
    expect(vaultAccessFor({ id: "owner-1", role: "staff" }, null, permissions("passwords.manage"))).toBeNull();
  });

  test("category permission names are limited to the supported categories", () => {
    for (const category of VAULT_CATEGORIES) {
      expect(vaultCategoryPermission(category, "view")).toBe(`passwords.category.${category}`);
      expect(vaultCategoryPermission(category, "manage")).toBe(`passwords.category_manage.${category}`);
    }
    expect(vaultCategoryPermission("unknown", "view")).toBeNull();
  });

  test("full-entry and category scopes imply access to the vault page", () => {
    expect(vaultScopesImplyView(["passwords.view_all"])).toBe(true);
    expect(vaultScopesImplyView(["passwords.manage_all"])).toBe(true);
    expect(vaultScopesImplyView(["passwords.category.external"])).toBe(true);
    expect(vaultScopesImplyView(["passwords.category_manage.network"])).toBe(true);
    expect(vaultScopesImplyView(["passwords.view", "passwords.manage"])).toBe(false);
    expect(vaultScopesImplyView([])).toBe(false);
  });
});
