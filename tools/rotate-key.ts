/**
 * Rotate the active vault key and re-encrypt vault values and TOTP seeds.
 *
 * Usage:
 *   TEC_BACKUP_PASSPHRASE="..." bun run rotate-key --yes
 *
 * Stop TEC Station first. The command creates and verifies a complete backup,
 * then re-encrypts every vault password/note and TOTP seed in one transaction.
 * The old key is kept in data/vault.keys for compatibility; all new ciphertexts
 * use the new active key after a successful run.
 */

import { config } from "../src/server/config";

const args = process.argv.slice(2);
let assumeYes = false;

function usage(): string {
  return `
TEC Station · Vault-Key rotieren

  TEC_BACKUP_PASSPHRASE="…" bun run rotate-key [--yes]

Optionen:
  --yes          Bestätigung überspringen (für Skripte)
  --help         Diese Hilfe anzeigen

Der Server muss gestoppt sein. Vor der Rotation wird ein vollständiges,
verifiziertes Backup erstellt. Danach werden alle Vault-Werte und TOTP-Seeds
in einer Transaktion mit dem neuen Key neu verschlüsselt und vollständig
probe-entschlüsselt. Der alte Key bleibt unter data/vault.keys erhalten.
`.trim();
}

if (args.includes("--help") || args.includes("-h")) {
  console.log(usage());
  process.exit(0);
}
for (const arg of args) {
  if (arg === "--yes" || arg === "-y") {
    assumeYes = true;
  } else if (arg.startsWith("--")) {
    console.error(`Unbekannte Option: ${arg}\n\n${usage()}`);
    process.exit(1);
  } else {
    console.error(`Unerwartetes Argument: ${arg}\n\n${usage()}`);
    process.exit(1);
  }
}

function fail(message: string): never {
  console.error(`Key-Rotation abgebrochen: ${message}`);
  process.exit(1);
}

async function serverIsRunning(): Promise<boolean> {
  const host = config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
  const urlHost = host.includes(":") ? `[${host}]` : host;
  try {
    await fetch(`http://${urlHost}:${config.port}/api/health`, {
      signal: AbortSignal.timeout(700),
    });
    // Any HTTP response (even a degraded 503) proves the server is running.
    return true;
  } catch (error: any) {
    // A timeout means the server may still be busy; never assume it is stopped.
    return error?.name === "TimeoutError" || error?.name === "AbortError";
  }
}

async function main() {
  if (process.env.TEC_VAULT_KEY?.trim())
    fail("TEC_VAULT_KEY ist gesetzt. Der neue Datei-Key würde beim Start ignoriert; bitte die Variable entfernen.");
  if (!config.backupPassphrase)
    fail("TEC_BACKUP_PASSPHRASE fehlt. Ohne verifiziertes Backup wird nicht rotiert.");
  if (await serverIsRunning())
    fail(`TEC Station antwortet auf Port ${config.port}. Bitte den Server zuerst stoppen.`);

  // Load the database only after the server check, so a running server is
  // never touched by an accidental import-time migration.
  const { db } = await import("../src/server/db");
  const { createBackupBundle } = await import("../src/server/backup-bundle");
  const { rotateEncryptionKeys } = await import("../src/server/key-rotation");
  const { activeKeyId, getKeyringStatus, retiredKeyIds } = await import("../src/server/secrets");

  const oldId = activeKeyId();
  console.log(`Aktive Key-ID: ${oldId}`);
  if (!assumeYes) {
    if (!process.stdin.isTTY)
      fail("Keine interaktive Bestätigung möglich. Mit --yes erneut starten.");
    const answer = prompt("Neuen Vault-Key erzeugen und alle Daten neu verschlüsseln? [y/N]");
    if (!/^y(es)?$/i.test(String(answer || "").trim()))
      fail("Vom Benutzer abgebrochen.");
  }

  console.log("Erstelle vollständiges Backup vor der Rotation …");
  const backup = await createBackupBundle();
  if (!backup.verification.ok)
    fail(`Backup-Verifikation fehlgeschlagen: ${backup.verification.error || "unbekannter Fehler"}`);
  if (!backup.keyIncluded)
    fail("Das Backup enthält keinen Key-Sidecar und ist nicht vollständig wiederherstellbar.");
  console.log(`Backup: ${backup.name} (${backup.fileCount} Dateien, verifiziert)`);

  const report = rotateEncryptionKeys(db);
  db.close();

  console.log("Key-Rotation abgeschlossen.");
  console.log(`  Alter Key:  ${report.old_key_id} (im Keyring behalten)`);
  console.log(`  Neuer Key:  ${report.new_key_id} (aktiv)`);
  console.log(`  Vault:      ${report.vault_secrets} Passwörter, ${report.vault_notes} Notizen`);
  console.log(`  TOTP:       ${report.totp_seeds} Seeds`);
  console.log(`  Keyring:    ${getKeyringStatus().keys.length} Keys, davon ${retiredKeyIds().length} stillgelegt`);
  console.log("Server jetzt starten. Alte Ciphertexte bleiben über den Keyring lesbar.");
}

await main();
