import { now } from "../db";
import { log } from "../logger";

export const state = {
  startedAt: now(),
  tasks: new Map<string, { last_run: number | null; last_result: any; ok: boolean }>(),
  lastTick: null as number | null,
  lastProbeAt: null as number | null,
  probeSequence: 0,
  consecutiveFailures: 0,
  lastDailyBackup: 0,
  running: false,
  timer: null as ReturnType<typeof setInterval> | null,
  startupTimer: null as ReturnType<typeof setTimeout> | null,
};

function mark(name: string, result: any, ok = true) {
  state.tasks.set(name, { last_run: now(), last_result: result, ok });
}

export async function runTask(name: string, fn: () => Promise<any> | any) {
  try {
    const result = await fn();
    mark(name, result);
    return result;
  } catch (err: any) {
    mark(name, String(err?.message || err), false);
    log("error", `scheduler task failed: ${name}`, { error: String(err?.stack || err) });
    return null;
  }
}
