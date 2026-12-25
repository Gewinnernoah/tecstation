import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Escalation follows full elapsed intervals from ticket creation. A second
 * scheduler tick must not skip a level before the next interval has passed.
 */

const root = join(import.meta.dir, "..");
const moduleUrl = (path: string) => pathToFileURL(join(root, "src", "server", path)).href;
const directory = mkdtempSync(join(tmpdir(), "tec-ticket-automation-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("ticket automation escalation", () => {
  test("needs a full elapsed interval for each escalation level", () => {
    const script = `
      import { db, now, q } from ${JSON.stringify(moduleUrl("db.ts"))};
      import { ticketAutomation } from ${JSON.stringify(moduleUrl("scheduler/ticket-automation.ts"))};

      const ts = now();
      const hour = 60 * 60 * 1000;
      q("INSERT INTO tickets (id, code, category, title, status, priority, created_by, created_at, updated_at, escalation_level) VALUES (?,?,?,?,?,?,?,?,?,0)")
        .run("t-auto", "T-AUTO", "general", "Testticket", "open", "normal", "system", ts - 5 * hour, ts);

      const first = ticketAutomation();
      const afterFirst = q("SELECT escalation_level, priority FROM tickets WHERE id = 't-auto'").get();
      const second = ticketAutomation();
      const afterSecond = q("SELECT escalation_level, priority FROM tickets WHERE id = 't-auto'").get();

      q("UPDATE tickets SET created_at = ? WHERE id = 't-auto'").run(ts - 9 * hour);
      const third = ticketAutomation();
      const afterThird = q("SELECT escalation_level, priority FROM tickets WHERE id = 't-auto'").get();
      const comments = q("SELECT count(*) AS c FROM comments WHERE entity_id = 't-auto'").get().c;

      console.log(JSON.stringify({
        firstEscalated: first.escalated,
        secondEscalated: second.escalated,
        thirdEscalated: third.escalated,
        afterFirst,
        afterSecond,
        afterThird,
        comments,
      }));
      db.close();
    `;

    const result = Bun.spawnSync({
      cmd: [process.execPath, "-e", script],
      cwd: root,
      env: {
        ...process.env,
        TEC_DATA_DIR: directory,
        TEC_BACKUP_PASSPHRASE: "ticket-automation-passphrase-2026",
        TEC_VAULT_KEY: "",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (result.exitCode !== 0) {
      throw new Error(`ticket automation probe failed: ${result.stderr.toString()}`);
    }
    const lines = result.stdout.toString().trim().split(/\r?\n/);
    const output = JSON.parse(lines[lines.length - 1]);

    expect(output.firstEscalated).toBe(1);
    expect(output.afterFirst).toEqual({ escalation_level: 1, priority: "high" });
    expect(output.secondEscalated).toBe(0);
    expect(output.afterSecond).toEqual({ escalation_level: 1, priority: "high" });
    expect(output.thirdEscalated).toBe(1);
    expect(output.afterThird).toEqual({ escalation_level: 2, priority: "urgent" });
    expect(output.comments).toBe(2);
  }, 30_000);
});
