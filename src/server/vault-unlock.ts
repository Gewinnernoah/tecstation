/**
 * A vault unlock proves that the user re-authenticated for the password
 * manager shortly before: account password plus, when enabled, a TOTP or
 * recovery code. Vault notes are only decrypted and searched inside this
 * window, and the window is bound to the server-side session record, so another
 * session cannot use it and it disappears with the short timeout.
 *
 * The state is intentionally in memory: it is disposable, never survives a
 * restart and is not business data that belongs in the database.
 */

export const VAULT_UNLOCK_TTL_MS = 2 * 60_000;
const MAX_TRACKED_SESSIONS = 500;
const unlocks = new Map<string, number>();

function prune(now: number) {
  for (const [sessionId, expiresAt] of unlocks) {
    if (expiresAt <= now) unlocks.delete(sessionId);
  }
}

/** Open (or refresh) the window for a session and return its expiry time. */
export function grantVaultUnlock(sessionId: string | null | undefined): number | null {
  if (!sessionId) return null;
  const now = Date.now();
  if (unlocks.size >= MAX_TRACKED_SESSIONS) prune(now);
  const expiresAt = now + VAULT_UNLOCK_TTL_MS;
  unlocks.set(sessionId, expiresAt);
  return expiresAt;
}

/** Expiry of an active window, or null when the session is locked. */
function vaultUnlockExpiresAt(sessionId: string | null | undefined): number | null {
  if (!sessionId) return null;
  const expiresAt = unlocks.get(sessionId);
  if (!expiresAt) return null;
  if (expiresAt <= Date.now()) {
    unlocks.delete(sessionId);
    return null;
  }
  return expiresAt;
}

export function hasVaultUnlock(sessionId: string | null | undefined): boolean {
  return vaultUnlockExpiresAt(sessionId) !== null;
}
