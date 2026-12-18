/**
 * Restore the vault key from a backup sidecar.
 *
 * Usage:
 *   TEC_BACKUP_PASSPHRASE="..." bun run restore-key -- data/backups/backup-....key
 *   bun run restore-key -- data/backups/backup-....key --out data/vault.key --force
 *
 * Stop TEC Station first. Without --force an existing vault.key is not
 * overwritten. The passphrase is read from TEC_BACKUP_PASSPHRASE or
 * TEC_BACKUP_PASSPHRASE_FILE, never from a command-line argument.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { config } from "../src/server/config";
import { isWrappedVaultKey, parseVaultKey, unwrapVaultKey } from "../src/server/secrets";

const args = process.argv.slice(2);

function usage(): string {
  return `
TEC Station · Vault-Key wiederherstellen

  bun run restore-key -- <backup.key> [Optionen]

Optionen:
  --out <pfad>   Zielpfad (Standard: <TEC_DATA_DIR>/vault.key)
  --force        Vorhandenen Ziel-Key überschreiben
  --help         Diese Hilfe anzeigen

Die Backup-Passphrase wird aus TEC_BACKUP_PASSPHRASE oder
TEC_BACKUP_PASSPHRASE_FILE gelesen. Der Server muss vorher gestoppt sein.
`.trim();
}

if (args.includes("--help") || args.includes("-h")) {
  console.log(usage());
  process.exit(0);
}

let source = "";
let output = resolve(config.dataDir, "vault.key");
let force = false;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--force") {
    force = true;
  } else if (arg === "--out") {
    const value = args[++i];
    if (!value) {
      console.error("--out erwartet einen Pfad.");
      process.exit(1);
    }
    output = resolve(value);
  } else if (arg.startsWith("--")) {
    console.error(`Unbekannte Option: ${arg}\n\n${usage()}`);
    process.exit(1);
  } else if (!source) {
    source = resolve(arg);
  } else {
    console.error(`Unerwartetes Argument: ${arg}`);
    process.exit(1);
  }
}

if (!source) {
  console.error(usage());
  process.exit(1);
}
if (!existsSync(source)) {
  console.error(`Key-Sidecar nicht gefunden: ${source}`);
  process.exit(1);
}
if (existsSync(output) && !force) {
  console.error(`Ziel-Key existiert bereits: ${output}\nMit --force bewusst überschreiben.`);
  process.exit(1);
}

let key: Buffer;
try {
  const raw = readFileSync(source, "utf8");
  if (isWrappedVaultKey(raw)) {
    const passphrase = config.backupPassphrase;
    if (!passphrase) {
      console.error("Der Key-Sidecar ist passphrasegeschützt, aber TEC_BACKUP_PASSPHRASE ist nicht gesetzt.");
      process.exit(1);
    }
    key = unwrapVaultKey(raw, passphrase);
  } else {
    key = parseVaultKey(raw);
  }
} catch (error: any) {
  console.error(`Key konnte nicht geöffnet werden: ${String(error?.message || error)}`);
  process.exit(1);
}

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${key.toString("base64")}\n`, { mode: 0o600 });
try {
  chmodSync(output, 0o600);
} catch {
  /* Windows uses the ACL of the data directory. */
}

const fingerprint = createHash("sha256").update(key).digest("hex").slice(0, 12);
console.log(`Vault-Key wiederhergestellt: ${output}`);
console.log(`Fingerprint: ${fingerprint}`);
console.log("Server jetzt starten. Die Datenbank muss aus derselben Sicherung stammen.");
