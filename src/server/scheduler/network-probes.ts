import { connect } from "node:net";
import { promises as dns } from "node:dns";
import { getSetting, notify, now, q } from "../db";
import { recordNetworkSample } from "../net";
import { changed } from "../realtime";
import { log } from "../logger";
import { state } from "./state";

function tcpProbe(host: string, port: number, timeoutMs: number) {
  return new Promise<{ ok: boolean; ms: number }>((resolve) => {
    const start = performance.now();
    const socket = connect({ host, port });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, ms: Math.round(performance.now() - start) });
    };
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => finish(true));
    socket.on("timeout", () => finish(false));
    socket.on("error", () => finish(false));
  });
}

export type ProbeResult = { key: string; label: string; ok: boolean; ms: number | null; error?: string };

export async function runProbesNow(): Promise<ProbeResult[]> {
  const monitoring = getSetting("monitoring");
  const timeout = Number(monitoring.probe_timeout_ms) || 4000;
  const targets: any[] = Array.isArray(monitoring.targets) ? monitoring.targets : [];
  const results: ProbeResult[] = [];
  for (const target of targets) {
    let result: ProbeResult = { key: target.key, label: target.label, ok: false, ms: null };
    try {
      if (target.type === "http" && target.url) {
        const start = performance.now();
        const res = await fetch(target.url, { signal: AbortSignal.timeout(timeout), redirect: "manual" });
        const ms = Math.round(performance.now() - start);
        result = { ...result, ok: res.status < 500, ms };
      } else if (target.type === "dns") {
        const start = performance.now();
        await dns.resolve("www.cloudflare.com");
        result = { ...result, ok: true, ms: Math.round(performance.now() - start) };
      } else if (target.type === "tcp" && target.url) {
        const [host, portRaw] = String(target.url).split(":");
        const probe = await tcpProbe(host, Number(portRaw) || 443, timeout);
        result = { ...result, ok: probe.ok, ms: probe.ms };
      } else {
        result = { ...result, error: "Ziel ist nicht konfiguriert" };
      }
    } catch (err: any) {
      result = { ...result, ok: false, error: String(err?.message || err).slice(0, 200) };
    }
    results.push(result);
    recordNetworkSample(
      {
        room_id: null,
        ts: now(),
        source: "probe",
        kind: target.type,
        latency_ms: result.ms,
        loss_pct: result.ok ? 0 : 100,
        note: `${target.key}:${result.error ? result.error : "ok"}`,
      },
      null
    );
  }
  state.lastProbeAt = now();
  state.probeSequence += 1;

  const internet = results.find((r) => r.key === "internet") || results[0];
  if (internet) {
    if (!internet.ok) state.consecutiveFailures += 1;
    else state.consecutiveFailures = 0;
    const monitoringSettings = getSetting("monitoring");
    const threshold = Math.max(1, Number(monitoringSettings.outage_after_failures) || 3);
    const openAuto = q<any>("SELECT * FROM outages WHERE ended_at IS NULL AND auto = 1 AND room_id IS NULL ORDER BY started_at DESC LIMIT 1").get();
    if (!internet.ok && state.consecutiveFailures >= threshold && !openAuto) {
      const id = crypto.randomUUID();
      q("INSERT INTO outages (id, room_id, building, started_at, severity, cause, auto) VALUES (?,NULL,'All',?,?,?,1)").run(
        id,
        now(),
        "critical",
        `Automatische Messung ${state.consecutiveFailures}× fehlgeschlagen (${internet.error || "Zeitüberschreitung"})`
      );
      notify({
        role: "staff",
        kind: "outage.auto",
        title: "Internetausfall erkannt",
        body: `Die Verbindungsmessung ist ${state.consecutiveFailures}-mal in Folge fehlgeschlagen. Das Monitoring hat einen kritischen Ausfall markiert.`,
        level: "crit",
        link: "/monitoring",
        dedupeKey: `outage-auto:${id}`,
      });
      notify({ role: "admin", kind: "outage.auto", title: "Internetausfall erkannt", body: "Automatische Messfehler haben den Schwellenwert erreicht.", level: "crit", link: "/monitoring", dedupeKey: `outage-auto-admin:${id}` });
      log("warn", "outage detected", { failures: state.consecutiveFailures });
    } else if (internet.ok && openAuto) {
      q("UPDATE outages SET ended_at = ?, cause = coalesce(cause, '') || ' (recovered)' WHERE id = ?").run(now(), openAuto.id);
      log("info", "outage recovered", { id: openAuto.id });
    }
  }
  changed("network");
  return results;
}

