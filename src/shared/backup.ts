/** Shared rules for the backup passphrase (TEC_BACKUP_PASSPHRASE / _FILE). */
export const MIN_BACKUP_PASSPHRASE_LENGTH = 12;

export function isValidBackupPassphrase(value: string | null | undefined): boolean {
  return String(value ?? "").trim().length >= MIN_BACKUP_PASSPHRASE_LENGTH;
}
