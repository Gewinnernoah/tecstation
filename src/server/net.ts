import { getSetting, now, q } from "./db";
import { DEFAULT_METRIC_THRESHOLDS } from "../web/js/plan-metrics.js";
import { bad } from "./http";

export type NetworkSample = {
  id?: string;
  room_id?: string | null;
  ts?: number;
  latency_ms?: number | null;
  jitter_ms?: number | null;
  down_mbps?: number | null;
  up_mbps?: number | null;
  loss_pct?: number | null;
  signal_dbm?: number | null;
  source?: string | null;
  kind?: string | null;
  note?: string | null;
};

export type Quality = { score: number; level: "good" | "warn" | "crit"; reasons: string[] };

/** Thresholds configured in monitoring settings, used by the plan heatmap. */
export function metricThresholds() {
  const s = getSetting("monitoring");
  return {
    latency_warn_ms: Number(s?.latency_warn_ms ?? DEFAULT_METRIC_THRESHOLDS.latency_warn_ms),
    latency_crit_ms: Number(s?.latency_crit_ms ?? DEFAULT_METRIC_THRESHOLDS.latency_crit_ms),
    down_warn_mbps: Number(s?.down_warn_mbps ?? DEFAULT_METRIC_THRESHOLDS.down_warn_mbps),
    down_crit_mbps: Number(s?.down_crit_mbps ?? DEFAULT_METRIC_THRESHOLDS.down_crit_mbps),
    loss_warn_pct: Number(s?.loss_warn_pct ?? DEFAULT_METRIC_THRESHOLDS.loss_warn_pct),
    loss_crit_pct: Number(s?.loss_crit_pct ?? DEFAULT_METRIC_THRESHOLDS.loss_crit_pct),
  };
}

/** Turn raw measurements into a 0-100 quality score with human explanations. */
export function scoreSample(sample: NetworkSample): Quality {
  const s = getSetting("monitoring");
  let score = 100;
  const reasons: string[] = [];

  if (sample.latency_ms != null) {
    if (sample.latency_ms >= Number(s.latency_crit_ms)) {
      score -= Math.min(45, 20 + (sample.latency_ms - Number(s.latency_crit_ms)) / 4);
      reasons.push(`Hohe Latenz ${Math.round(sample.latency_ms)} ms`);
    } else if (sample.latency_ms >= Number(s.latency_warn_ms)) {
      score -= 15;
      reasons.push(`Erhöhte Latenz ${Math.round(sample.latency_ms)} ms`);
    }
  }
  if (sample.loss_pct != null && sample.loss_pct > 0) {
    if (sample.loss_pct >= Number(s.loss_crit_pct)) {
      score -= 40;
      reasons.push(`${sample.loss_pct.toFixed(1).replace(".", ",")} % Paketverlust`);
    } else if (sample.loss_pct >= Number(s.loss_warn_pct)) {
      score -= 20;
      reasons.push(`${sample.loss_pct.toFixed(1).replace(".", ",")} % Paketverlust`);
    }
  }
  if (sample.jitter_ms != null && sample.jitter_ms > 30) {
    score -= 10;
    reasons.push(`Instabile Verbindung (±${Math.round(sample.jitter_ms)} ms Jitter)`);
  }
  if (sample.down_mbps != null) {
    if (sample.down_mbps < Number(s.down_crit_mbps)) {
      score -= 30;
      reasons.push(`Sehr langsamer Download ${sample.down_mbps.toFixed(1).replace(".", ",")} Mbit/s`);
    } else if (sample.down_mbps < Number(s.down_warn_mbps)) {
      score -= 12;
      reasons.push(`Langsamer Download ${sample.down_mbps.toFixed(1).replace(".", ",")} Mbit/s`);
    }
  }
  if (sample.signal_dbm != null) {
    if (sample.signal_dbm <= Number(s.wifi_crit_dbm)) {
      score -= 25;
      reasons.push(`Schwaches Signal ${sample.signal_dbm} dBm`);
    } else if (sample.signal_dbm <= Number(s.wifi_warn_dbm)) {
      score -= 10;
      reasons.push(`Mittleres Signal ${sample.signal_dbm} dBm`);
    }
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const level = score >= 75 ? "good" : score >= 45 ? "warn" : "crit";
  if (!reasons.length) reasons.push("Alle Messwerte im Zielbereich");
  return { score, level, reasons };
}

export type RoomNetwork = {
  room_id: string;
  name: string;
  building: string | null;
  score: number;
  level: "good" | "warn" | "crit" | "unknown";
  sample: NetworkSample | null;
  outage: any | null;
  reasons: string[];
};

export function roomNetworkState(): RoomNetwork[] {
  const rooms = q<any>("SELECT id, name, building FROM rooms WHERE archived = 0 ORDER BY building, name").all();
  const result: RoomNetwork[] = [];
  for (const room of rooms) {
    const latest = q<any>(
      "SELECT * FROM network_samples WHERE room_id = ? ORDER BY ts DESC LIMIT 1"
    ).get(room.id);
    const outage = q<any>("SELECT * FROM outages WHERE room_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1").get(room.id);
    const quality = latest ? scoreSample(latest) : { score: 0, level: "unknown" as any, reasons: ["Noch keine Messungen"] };
    result.push({
      room_id: room.id,
      name: room.name,
      building: room.building,
      score: quality.score,
      level: outage ? "crit" : (quality.level as any),
      sample: latest || null,
      outage: outage || null,
      reasons: outage ? ["Aktiver Ausfall gemeldet"] : quality.reasons,
    });
  }
  return result;
}

export function recordNetworkSample(sample: NetworkSample, userId?: string | null) {
  const values = [
    sample.latency_ms,
    sample.jitter_ms,
    sample.down_mbps,
    sample.up_mbps,
    sample.loss_pct,
    sample.signal_dbm,
  ];
  if (!values.some((value) => value != null && Number.isFinite(value)))
    throw bad("Bitte mindestens einen Messwert angeben.", 400, "NO_MEASUREMENTS");
  const id = sample.id || crypto.randomUUID();
  q(
    `INSERT INTO network_samples (id, room_id, ts, source, kind, latency_ms, jitter_ms, down_mbps, up_mbps, loss_pct, signal_dbm, note, user_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    sample.room_id || null,
    sample.ts || now(),
    sample.source || "manual",
    sample.kind || "speedtest",
    sample.latency_ms ?? null,
    sample.jitter_ms ?? null,
    sample.down_mbps ?? null,
    sample.up_mbps ?? null,
    sample.loss_pct ?? null,
    sample.signal_dbm ?? null,
    sample.note ?? null,
    userId || null
  );
  return { id, quality: scoreSample(sample) };
}

/** Validated measurement values accepted from browsers. Shared by every
 * endpoint that writes a network sample so ranges cannot drift apart. */
export function readNetworkMeasurements(input: any) {
  const measure = (value: any, min: number, max: number, name: string) => {
    if (value == null) return null;
    if (typeof value === "string" && !value.trim()) return null;
    if (typeof value !== "number" && typeof value !== "string")
      throw bad(`${name} ist ungültig.`, 400, "INVALID_MEASUREMENT");
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || n > max) throw bad(`${name} ist ungültig.`, 400, "INVALID_MEASUREMENT");
    return n;
  };
  return {
    latency_ms: measure(input.latency_ms, 0, 600_000, "Latenz"),
    jitter_ms: measure(input.jitter_ms, 0, 600_000, "Jitter"),
    down_mbps: measure(input.down_mbps, 0, 100_000, "Downloadrate"),
    up_mbps: measure(input.up_mbps, 0, 100_000, "Uploadrate"),
    loss_pct: measure(input.loss_pct, 0, 100, "Paketverlust"),
    signal_dbm: measure(input.signal_dbm, -200, 0, "Signalstärke"),
  };
}
