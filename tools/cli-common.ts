/** Shared helpers for TEC Station server-side CLIs (database, actor, prompts, JSON files). */

import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

export async function ensureDatabase(): Promise<void> {
  const { config } = await import("../src/server/config");
  if (!existsSync(config.dbPath)) {
    throw new Error(
      `Datenbank nicht gefunden: ${config.dbPath}. Bitte TEC Station zuerst einrichten (bun run setup) oder TEC_DATA_DIR setzen.`
    );
  }
}

export async function loadDb(): Promise<any> {
  await ensureDatabase();
  return import("../src/server/db");
}

export async function resolveActor(identifier?: string): Promise<any> {
  const { q } = await import("../src/server/db");
  const wanted = String(identifier || "").trim();
  const row = wanted
    ? q("SELECT * FROM users WHERE id = ? OR lower(username) = lower(?)").get(wanted, wanted)
    : q("SELECT * FROM users WHERE role = 'admin' AND active = 1 ORDER BY created_at LIMIT 1").get();
  if (!row) {
    throw new Error(
      wanted
        ? `Benutzer „${wanted}“ wurde nicht gefunden.`
        : "Kein aktives Administratorkonto gefunden. Bitte zuerst die Einrichtung abschließen oder --by <benutzer> angeben."
    );
  }
  if (!row.active) throw new Error(`Benutzer „${row.username}“ ist inaktiv.`);
  return row;
}

export function requireSettingsPermission(db: any, actor: any, subject = "an den Einstellungen"): void {
  if (!db.can(actor, "settings.manage")) {
    throw new Error(`Dem Benutzer „${actor.username}“ fehlt die Berechtigung settings.manage für Änderungen ${subject}.`);
  }
}

export async function askYes(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(`${question} [j/N] `)).trim().toLowerCase();
    return ["j", "ja", "y", "yes"].includes(answer);
  } finally {
    rl.close();
  }
}

export function readJsonFile(filePath: string, label: string): unknown {
  if (!existsSync(filePath)) throw new Error(`${label} nicht gefunden: ${filePath}`);
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (error: any) {
    throw new Error(`${label} konnte nicht gelesen werden: ${error?.message || error}`);
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch (error: any) {
    throw new Error(`${label} ist kein gültiges JSON: ${error?.message || error}`);
  }
}
