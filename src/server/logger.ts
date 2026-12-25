import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";

const MAX_BYTES = 5 * 1024 * 1024;
const KEEP_ROTATED = 10;

function logPath() {
  return join(config.logDir, "app.log");
}

function pruneRotatedLogs() {
  try {
    const files = readdirSync(config.logDir)
      .filter((name) => /^app-\d+\.log$/.test(name))
      .map((name) => ({ path: join(config.logDir, name), mtime: statSync(join(config.logDir, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const file of files.slice(KEEP_ROTATED)) unlinkSync(file.path);
  } catch {
    /* retention must never break logging */
  }
}

function rotateIfNeeded() {
  try {
    if (existsSync(logPath()) && statSync(logPath()).size > MAX_BYTES) {
      renameSync(logPath(), join(config.logDir, `app-${Date.now()}.log`));
      pruneRotatedLogs();
    }
  } catch {
    /* ignore */
  }
}

export function log(level: "info" | "warn" | "error", message: string, meta?: Record<string, any>) {
  const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${message}${meta ? " " + JSON.stringify(meta) : ""}\n`;
  try {
    mkdirSync(config.logDir, { recursive: true });
    rotateIfNeeded();
    appendFileSync(logPath(), line);
  } catch {
    /* logging must never break the request */
  }
  if (level === "error") console.error(line.trim());
  else if (level === "warn") console.warn(line.trim());
}

export function tailLogs(lines = 200): string[] {
  try {
    if (!existsSync(logPath())) return [];
    const content = readFileSync(logPath(), "utf8");
    return content.split(/\r?\n/).filter(Boolean).slice(-Math.min(2000, lines));
  } catch {
    return [];
  }
}

/** Recent WARN/ERROR lines, deduplicated and limited to a time window. */
export function recentLogProblems(limit = 10, windowMs = 7 * 86400000, at = Date.now()): string[] {
  const seen = new Set<string>();
  const picked: string[] = [];
  for (const line of tailLogs(2000).reverse()) {
    if (!line.includes("[ERROR]") && !line.includes("[WARN]")) continue;
    const ts = Date.parse(line.slice(0, 24));
    if (Number.isFinite(ts) && at - ts > windowMs) continue;
    const body = line.replace(/^\d{4}-\d{2}-\d{2}T\S+\s+/, "");
    const key = body.replace(/\d+/g, "#").slice(0, 220);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(line);
    if (picked.length >= limit) break;
  }
  return picked.reverse();
}

export function logFiles(): { name: string; size: number }[] {
  try {
    const { readdirSync } = require("node:fs") as typeof import("node:fs");
    return readdirSync(config.logDir)
      .filter((f: string) => f.endsWith(".log"))
      .map((f: string) => ({ name: f, size: statSync(join(config.logDir, f)).size }))
      .sort((a: any, b: any) => b.size - a.size);
  } catch {
    return [];
  }
}
