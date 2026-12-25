import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Bundle the readable event-page modules from tools/plugin-src/events-src/
 * into the single client.js file the plugin loader serves at
 * /api/plugins/events/client.js. Shared core UI modules stay external so the
 * browser uses the already loaded application modules.
 */
const root = resolve(import.meta.dir, "..");
const sourceDir = join(root, "tools", "plugin-src", "events-src");
const outDir = join(root, "tools", "plugin-src", "events");
const outFile = join(outDir, "client.js");

const result = await Bun.build({
  entrypoints: [join(sourceDir, "entry.js")],
  target: "browser",
  format: "esm",
  minify: false,
  plugins: [
    {
      name: "external-core",
      setup(build) {
        build.onResolve({ filter: /^\/(js|shared)\// }, (args) => ({ path: args.path, external: true }));
      },
    },
  ],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const output = await result.outputs[0].text();
const cleaned = output.replace(/^\/\/ .*\/events-src\/([^/\n]+)$/gm, "// $1");
mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, cleaned);
console.log(`events/client.js geschrieben (${Math.round(Buffer.byteLength(cleaned) / 1024)} KB)`);
