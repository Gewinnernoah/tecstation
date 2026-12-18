import { effectivePermissions } from "./db";
import { ROLE_PERMISSIONS } from "./defaults";
import { bad } from "./http";

/**
 * Account and role policy for users.manage. A non-admin must never be able to
 * grant more permissions than they hold themselves, nor take over accounts
 * that have broader access.
 */

export function assignRoleIssue(actor: any, role: string): string | null {
  if (!actor || actor.role === "admin") return null;
  if (role === "admin") {
    return "Nur Administratorinnen und Administratoren dürfen Administrator-Konten verwalten.";
  }
  const own = new Set<string>(effectivePermissions(actor));
  const needed = (ROLE_PERMISSIONS[role] || []) as string[];
  const missing = needed.filter((permission) => !own.has(permission));
  if (missing.length) {
    return `Diese Rolle hat weitergehende Berechtigungen als Ihr Konto (fehlt: ${missing.join(", ")}).`;
  }
  return null;
}

export function assertCanAssignRole(actor: any, role: string) {
  const issue = assignRoleIssue(actor, role);
  if (issue) throw bad(issue, 403, "PERMISSION_ESCALATION");
}

export function manageAccountIssue(actor: any, target: any): string | null {
  if (!actor || actor.role === "admin") return null;
  if (target?.role === "admin") {
    return "Nur Administratorinnen und Administratoren dürfen Administratorkonten ändern.";
  }
  const own = new Set<string>(effectivePermissions(actor));
  const targetPermissions = effectivePermissions(target) as string[];
  const missing = targetPermissions.filter((permission) => !own.has(permission));
  if (missing.length) {
    return `Sie dürfen keine Konten mit weitergehenden Berechtigungen verwalten (fehlt: ${missing.join(", ")}).`;
  }
  return null;
}

export function assertCanManageAccount(actor: any, target: any) {
  const issue = manageAccountIssue(actor, target);
  if (issue) throw bad(issue, 403, "PERMISSION_ESCALATION");
}

export function assertCanGrantPermissions(actor: any, permissions: string[]) {
  if (actor?.role === "admin") return;
  const own = new Set<string>(effectivePermissions(actor));
  const missing = [...new Set(permissions.filter((permission) => !own.has(permission)))];
  if (missing.length) {
    throw bad(
      `Sie können nur Berechtigungen vergeben, die Sie selbst besitzen (fehlt: ${missing.join(", ")}).`,
      403,
      "PERMISSION_ESCALATION"
    );
  }
}
