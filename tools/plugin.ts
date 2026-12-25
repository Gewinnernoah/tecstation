/**
 * TEC Station extension CLI: install extensions from GitHub links and run
 * update checks manually while the server is stopped.
 *
 * Usage:
 *   bun run plugins -- install <github-link> [--by <user>]
 *   bun run plugins -- update [id] [--by <user>]
 *   bun run plugins -- list
 */

import { loadDb, requireSettingsPermission, resolveActor } from "./cli-common";
import { resolveGithubRelease } from "../src/server/plugin-github";

function usage(): string {
  return `TEC Station – Erweiterungen per CLI verwalten

Aufruf (Server vorher stoppen):
  bun run plugins -- install <GitHub-Link> [--by <benutzer>]
  bun run plugins -- update [id] [--by <benutzer>]
  bun run plugins -- list

Beispiele:
  bun run plugins -- install https://github.com/Gewinnernoah/tecstation-plugin-events
  bun run plugins -- install https://github.com/Gewinnernoah/tecstation-plugin-events/releases/tag/v1.0.0
  bun run plugins -- update
  bun run plugins -- update events

Der GitHub-Link zeigt auf ein Repository oder ein Release. Der Server liest
das neueste Release (oder den angegebenen Tag), wählt die ZIP-Datei und
aktiviert die Erweiterung. Mit update ohne ID werden alle Erweiterungen mit
GitHub-Quelle nur geprüft; neuere Releases werden als ausstehend gemeldet.
Mit update <id> wird das geprüfte Update ausdrücklich freigegeben und
installiert.

Die Datenbank wird über TEC_DATA_DIR gewählt (Standard: data/).`;
}

type Parsed = { command: string; target: string; by: string; help: boolean };

function parseArgs(argv: string[]): Parsed {
  const out: Parsed = { command: "", target: "", by: "", help: false };
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--by") {
      const value = argv[++index];
      if (!value) throw new Error("Option --by erwartet einen Benutzernamen.");
      out.by = value;
    } else if (arg.startsWith("--by=")) out.by = arg.slice("--by=".length);
    else if (arg.startsWith("--")) throw new Error(`Unbekannte Option: ${arg}`);
    else positional.push(arg);
  }
  out.command = (positional[0] || "").toLowerCase();
  out.target = positional[1] || "";
  if (positional.length > 2) throw new Error("Zu viele Argumente. Hilfe: bun run plugins -- --help");
  return out;
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help || !parsed.command) {
    console.log(usage());
    return;
  }
  if (!["install", "update", "list"].includes(parsed.command)) {
    throw new Error(`Unbekannter Befehl „${parsed.command}“. Hilfe: bun run plugins -- --help`);
  }
  if (parsed.command === "list" && parsed.target) throw new Error("list erwartet keine weiteren Argumente.");
  if (parsed.command === "install" && !parsed.target) throw new Error("Bitte einen GitHub-Link angeben. Hilfe: bun run plugins -- --help");

  const dbModule = await loadDb();
  const runtime = await import("../src/server/plugins");
  await runtime.initializePlugins({ watchers: false });
  try {
    if (parsed.command === "list") {
      const status = runtime.pluginStatus();
      if (!status.active.length) {
        console.log("Keine Erweiterungen installiert.");
      } else {
        console.log(`Erweiterungen (${status.active.length}):`);
        for (const plugin of status.active) {
          const source = plugin.source;
          console.log(`- ${plugin.name} (${plugin.id}) v${plugin.version}`);
          if (source) {
            console.log(`  GitHub: https://github.com/${source.repo} · Release ${source.release_tag || "—"}`);
            if (source.update_available) console.log(`  Update verfügbar: ${source.latest_version || source.latest_tag || "neueres Release"}`);
            if (source.last_error) console.log(`  Letzter Fehler: ${source.last_error}`);
          } else {
            console.log("  GitHub: keine Quelle hinterlegt");
          }
        }
      }
      if (status.update_check_minutes > 0) {
        console.log(`\nAutomatische Update-Prüfung alle ${status.update_check_minutes} Minuten (TEC_PLUGIN_UPDATE_CHECK_MINUTES).`);
      }
      return;
    }

    const actor = await resolveActor(parsed.by || undefined);
    requireSettingsPermission(dbModule, actor, "an Erweiterungen");
    if (parsed.command === "install") {
      const result = await runtime.installPluginFromGithub(parsed.target, { actorId: actor.id, ip: "cli" });
      console.log(
        `${result.action === "updated" ? "Aktualisiert" : "Installiert"}: ${result.plugin.name} (${result.plugin.id}) v${result.plugin.version}`,
      );
      console.log(`Quelle: https://github.com/${result.release.repo} · Release ${result.release.tag} · Datei ${result.release.asset}`);
      return;
    }
    if (parsed.command === "update") {
      let results;
      if (parsed.target) {
        if (!runtime.getActivePlugin(parsed.target)) throw new Error(`Erweiterung „${parsed.target}“ ist nicht installiert.`);
        // Resolve and pin the exact release in this explicit CLI action. The
        // update itself resolves again and rejects any change in between.
        const source = runtime.readPluginSource(parsed.target);
        const release = source?.link ? await resolveGithubRelease(source.link) : null;
        results = [
          await runtime.updatePluginFromGithub(parsed.target, {
            actorId: actor.id,
            ip: "cli",
            approved: true,
            expectedTag: release?.tag,
            expectedAsset: release?.assetName,
            expectedDigest: release?.assetDigest ?? undefined,
          }),
        ];
      } else {
        results = await runtime.runPluginUpdateCheck({ actorId: actor.id, ip: "cli", automatic: false });
      }
      if (!results.length) {
        console.log("Keine Erweiterung mit GitHub-Quelle installiert.");
        return;
      }
      let errors = 0;
      for (const entry of results) {
        if (entry.status === "updated") {
          console.log(`Aktualisiert: ${entry.id} ${entry.from_version} → ${entry.to_version} (Release ${entry.tag || "—"})`);
        } else if (entry.status === "available") {
          console.log(`Update verfügbar (Freigabe erforderlich): ${entry.id} ${entry.from_version || ""} → ${entry.latest_version || entry.tag || "neueres Release"}`.trim());
          console.log(`  Freigeben und installieren: bun run plugins -- update ${entry.id}${parsed.by ? ` --by ${parsed.by}` : ""}`);
        } else if (entry.status === "current") {
          console.log(`Aktuell: ${entry.id} ${entry.latest_version || ""}`.trim());
        } else if (entry.status === "error") {
          errors += 1;
          console.log(`Fehler: ${entry.id} – ${entry.error || "unbekannter Fehler"}`);
        } else {
          console.log(`Übersprungen: ${entry.id}`);
        }
      }
      if (errors) process.exitCode = 2;
    }
  } finally {
    await runtime.shutdownPlugins();
    try {
      dbModule.db.close();
    } catch {
      /* already closed */
    }
  }
}

main().catch((error: any) => {
  console.error(`Erweiterungs-Befehl fehlgeschlagen: ${error?.message || error}`);
  process.exitCode = 1;
});
