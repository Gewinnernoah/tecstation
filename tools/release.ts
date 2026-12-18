/**
 * Create a signed TEC Station release bundle for automatic updates.
 *
 * Usage:
 *   bun run release -- keygen --key-file ~/.config/tecstation-update/signing-key.pem
 *   bun run release -- --key-file ~/.config/tecstation-update/signing-key.pem --out releases
 *
 * The private Ed25519 key signs the manifest and must stay on the release
 * machine, never in the app folder or data directory. The output directory
 * receives tecstation-<version>.tar.gz and tecstation-update.json. Host both
 * files under the HTTPS URL configured as TEC_UPDATE_URL.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  createSignedRelease,
  generateUpdateKeyPair,
  isValidVersion,
  updateKeyFingerprint,
  UPDATE_MANIFEST_NAME,
} from "../src/server/update-format";

const root = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);

function usage(): string {
  return `
TEC Station · Release erstellen und signieren

  bun run release -- [keygen] [Optionen]

Befehle:
  keygen                 Neues Ed25519-Schlüsselpaar erzeugen (benötigt --key-file)

Optionen:
  --key-file <Pfad>      Privater Signierschlüssel (PKCS#8 PEM) oder Zielpfad bei keygen
  --out <Verzeichnis>    Ausgabeverzeichnis für Archiv und Manifest (Standard: releases)
  --notes <Text>         Release-Hinweise für das Manifest
  --notes-file <Pfad>    Release-Hinweise aus einer Datei lesen
  --help                 Diese Hilfe anzeigen

Die Version wird aus package.json gelesen (Format x.y.z). Vor einem Release
die Version in package.json erhöhen. Ausgegeben werden:
  tecstation-<version>.tar.gz   Quellpaket (ohne data/, node_modules/, .build/, Geheimnisse)
  ${UPDATE_MANIFEST_NAME}        signiertes Manifest mit Version, Größe und SHA-256

Der private Schlüssel gehört nicht in den Programmordner oder das Datenverzeichnis.
Die Ausgabe von keygen zeigt den öffentlichen Schlüssel für TEC_UPDATE_PUBLIC_KEY.
`.trim();
}

function fail(message: string): never {
  console.error(`Release abgebrochen: ${message}`);
  process.exit(1);
}

let keygen = false;
let keyFile = "";
let outDir = join(root, "releases");
let notes = "";
let notesFile = "";
const positional: string[] = [];

if (args.includes("--help") || args.includes("-h")) {
  console.log(usage());
  process.exit(0);
}

for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  if (arg === "keygen") {
    keygen = true;
  } else if (arg === "--key-file" || arg === "--out" || arg === "--notes" || arg === "--notes-file") {
    const value = args[index + 1];
    if (!value || value.startsWith("--")) fail(`Option ${arg} erwartet einen Wert.`);
    if (arg === "--key-file") keyFile = value;
    else if (arg === "--out") outDir = value;
    else if (arg === "--notes") notes = value;
    else notesFile = value;
    index++;
  } else if (arg.startsWith("--key-file=")) {
    keyFile = arg.slice("--key-file=".length);
  } else if (arg.startsWith("--out=")) {
    outDir = arg.slice("--out=".length);
  } else if (arg.startsWith("--notes=")) {
    notes = arg.slice("--notes=".length);
  } else if (arg.startsWith("--notes-file=")) {
    notesFile = arg.slice("--notes-file=".length);
  } else if (arg.startsWith("--")) {
    fail(`Unbekannte Option: ${arg}\n\n${usage()}`);
  } else {
    positional.push(arg);
  }
}
if (positional.length) fail(`Unerwartetes Argument: ${positional.join(" ")}`);
keyFile = keyFile || process.env.TEC_UPDATE_PRIVATE_KEY_FILE?.trim() || "";
if (!keyFile) fail("Bitte --key-file <Pfad> angeben oder TEC_UPDATE_PRIVATE_KEY_FILE setzen.");

if (keygen) {
  const target = resolve(keyFile);
  if (existsSync(target)) fail(`Schlüsseldatei existiert bereits und wird nicht überschrieben: ${target}`);
  const pair = generateUpdateKeyPair();
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  writeFileSync(target, pair.privateKeyPem, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(target, 0o600);
  } catch {
    /* Windows ACLs are inherited from the protected folder */
  }
  console.log("Neues Update-Schlüsselpaar erzeugt.");
  console.log(`  Privater Schlüssel: ${target} (Rechte 600, geheim halten und getrennt sichern)`);
  console.log(`  Öffentlicher Schlüssel (TEC_UPDATE_PUBLIC_KEY): ${pair.publicKey}`);
  console.log(`  Fingerprint: ${pair.fingerprint}`);
  console.log("");
  console.log(`Auf dem Server setzen: TEC_UPDATE_PUBLIC_KEY=${pair.publicKey}`);
  console.log("Den privaten Schlüssel niemals in den Programmordner, das Datenverzeichnis oder ein Repository legen.");
  process.exit(0);
}

const keyPath = resolve(keyFile);
if (!existsSync(keyPath)) fail(`Signierschlüssel nicht gefunden: ${keyPath}`);
let privateKeyPem: string;
try {
  const stat = statSync(keyPath);
  if (process.platform !== "win32" && (stat.mode & 0o077) !== 0)
    console.warn("Warnung: Die Schlüsseldatei ist für andere Benutzer lesbar. Empfohlen sind Rechte 600.");
  privateKeyPem = readFileSync(keyPath, "utf8");
} catch (error: any) {
  fail(`Signierschlüssel konnte nicht gelesen werden: ${String(error?.message || error)}`);
}

let pkgVersion = "";
try {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  pkgVersion = String(pkg?.version || "");
} catch {
  /* createSignedRelease reports the detailed error */
}
if (notesFile) {
  try {
    const fromFile = readFileSync(resolve(notesFile), "utf8").trim();
    notes = notes ? `${notes}\n${fromFile}` : fromFile;
  } catch (error: any) {
    fail(`Hinweisdatei konnte nicht gelesen werden: ${String(error?.message || error)}`);
  }
}
if (notes.length > 10_000) fail("Release-Hinweise sind zu lang (maximal 10.000 Zeichen).");

try {
  if (pkgVersion && !isValidVersion(pkgVersion)) fail("Die Version in package.json muss das Format x.y.z haben.");
  const released = createSignedRelease({
    appRoot: root,
    outDir: resolve(outDir),
    privateKeyPem,
    notes,
  });
  console.log("Release erstellt.");
  console.log(`  Version:    ${released.version}`);
  console.log(`  Archiv:     ${released.archivePath} (${released.archiveSize} Bytes)`);
  console.log(`  SHA-256:    ${released.archiveSha256}`);
  console.log(`  Manifest:   ${released.manifestPath}`);
  console.log(`  Signatur:   ${released.signature.slice(0, 24)}…`);
  console.log(`  Public Key: ${released.publicKey}`);
  console.log(`  Fingerprint:${" "}${updateKeyFingerprint(released.publicKey)}`);
  console.log("");
  console.log("Archiv und Manifest gemeinsam auf den HTTPS-Update-Server legen.");
  console.log(`TEC_UPDATE_URL zeigt auf die Manifest-URL (…/${UPDATE_MANIFEST_NAME}).`);
  process.exit(0);
} catch (error: any) {
  fail(String(error?.message || error));
}
