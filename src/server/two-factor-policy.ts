import { getSetting, now, q } from "./db";

/**
 * Optional policy: members of selected roles must enroll in TOTP two-factor
 * authentication. Existing accounts are not locked out immediately; each
 * affected account receives a per-user deadline (grace period) the first time
 * the policy applies to it. After the deadline password sign-in is refused until
 * 2FA is enabled or an administrator resets the account.
 *
 * Passkey/Windows Hello sign-in is possession plus user verification and stays
 * available, so a strong credential is never replaced by a lockout.
 */

export const TWO_FACTOR_ROLES = ["admin", "staff", "teacher", "student"] as const;
const DAY_MS = 86_400_000;

export type TwoFactorPolicy = {
  roles: string[];
  grace_days: number;
};

export function twoFactorPolicy(): TwoFactorPolicy {
  const security = getSetting("security") || {};
  const roles: string[] = Array.isArray(security.require_2fa_roles)
    ? security.require_2fa_roles
        .map((role: any) => String(role))
        .filter((role: string) => (TWO_FACTOR_ROLES as readonly string[]).includes(role))
    : [];
  const configured = Number(security.require_2fa_grace_days);
  const graceDays = Number.isFinite(configured) ? Math.max(0, Math.min(365, configured)) : 14;
  return { roles: [...new Set(roles)], grace_days: graceDays };
}

export function roleRequiresTwoFactor(role: string): boolean {
  return twoFactorPolicy().roles.includes(String(role));
}

function clearDeadline(user: any) {
  if (!user.totp_required_until) return;
  q("UPDATE users SET totp_required_until = NULL WHERE id = ?").run(user.id);
  user.totp_required_until = null;
}

/**
 * Deadline for this account, created on first observation. Returns null when
 * the policy does not apply or the account already has 2FA enabled.
 * Accepts both raw user rows (`totp_enabled`) and session users
 * (`two_factor_enabled`).
 */
export function ensureTwoFactorRequirement(user: any, at = now()): number | null {
  if (!user?.id) return null;
  if (!roleRequiresTwoFactor(user.role)) {
    clearDeadline(user);
    return null;
  }
  if (user.totp_enabled || user.two_factor_enabled) {
    clearDeadline(user);
    return null;
  }
  const existing = Number(user.totp_required_until || 0);
  if (existing) return existing;
  const deadline = at + twoFactorPolicy().grace_days * DAY_MS;
  q("UPDATE users SET totp_required_until = ? WHERE id = ?").run(deadline, user.id);
  user.totp_required_until = deadline;
  return deadline;
}

/** dd.mm.yyyy for user-facing messages, independent of server locale. */
export function formatDeadline(deadline: number): string {
  const date = new Date(deadline);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}
