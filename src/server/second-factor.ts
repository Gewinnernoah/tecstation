import { q } from "./db";
import { log } from "./logger";
import { decryptTotpSecret } from "./secrets";
import { hashRecoveryCode, verifyTotp } from "./totp";

/**
 * Verify a TOTP code or a one-time recovery code for an authenticated user.
 *
 * Recovery codes stay usable when the TOTP seed cannot be decrypted (missing
 * key sidecar, rotated key, corrupted ciphertext), so a broken seed never locks
 * a user out of second-factor protected actions. A used recovery code is
 * deleted immediately, which keeps it single-use.
 */
export function checkSecondFactor(user: any, code: string): boolean {
  const clean = String(code || "").trim();
  if (/^\d{6}$/.test(clean.replace(/\s/g, "")) && user.totp_secret) {
    try {
      if (verifyTotp(decryptTotpSecret(user.id, user.totp_secret), clean).valid) return true;
    } catch (error: any) {
      // Fall through to recovery codes when the TOTP seed cannot be decrypted.
      log("warn", "TOTP seed could not be decrypted while checking a second factor", {
        user_id: user.id,
        error: String(error?.message || error),
      });
    }
  }
  if (!/^[A-Za-z0-9-]{8,20}$/.test(clean)) return false;
  const recovery = q<any>(
    "SELECT id FROM user_recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL"
  ).get(user.id, hashRecoveryCode(clean));
  if (!recovery) return false;
  q("DELETE FROM user_recovery_codes WHERE id = ?").run(recovery.id);
  return true;
}
