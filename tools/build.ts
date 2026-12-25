import { rmSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

// Bun leaves old hashed chunks behind when the output directory is reused.
rmSync(join(root, ".build", "server"), { recursive: true, force: true });
rmSync(join(root, ".build", "web"), { recursive: true, force: true });

function run(args: string[]) {
  const result = Bun.spawnSync([process.execPath, "build", ...args], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
}

run(["src/server/index.ts", "--target=bun", "--outdir", ".build/server"]);
run(["src/web/js/app.js", "--target=browser", "--outdir", ".build/web", "--splitting"]);
