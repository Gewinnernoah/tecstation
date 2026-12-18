export const DEFAULT_METRIC_THRESHOLDS = {
  latency_warn_ms: 60,
  latency_crit_ms: 140,
  down_warn_mbps: 25,
  down_crit_mbps: 8,
  loss_warn_pct: 2,
  loss_crit_pct: 6,
};

export const PLAN_METRICS = {
  score: {
    label: "Qualität",
    unit: "/100",
    description: "Gesamtwert aus Latenz, Jitter, Download und Paketverlust.",
  },
  latency: {
    label: "Latenz",
    unit: "ms",
    description: "Durchschnittliche Antwortzeit im gewählten Zeitraum.",
  },
  down: {
    label: "Download",
    unit: "Mbit/s",
    description: "Durchschnittlicher Download im gewählten Zeitraum.",
  },
  loss: {
    label: "Paketverlust",
    unit: "%",
    description: "Anteil verlorener Pakete im gewählten Zeitraum.",
  },
};

export function normalizeMetric(value) {
  const key = String(value || "");
  return Object.hasOwn(PLAN_METRICS, key) ? key : "score";
}

function number(value) {
  if (value === null || value === undefined || value === "")
    return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Map one metric value to the same good/warn/crit scale the map uses. */
export function metricLevel(metric, value, thresholds = DEFAULT_METRIC_THRESHOLDS) {
  const v = number(value);
  if (v === null)
    return "unknown";
  if (metric === "score")
    return v >= 75 ? "good" : v >= 45 ? "warn" : "crit";
  if (metric === "down")
    return v >= thresholds.down_warn_mbps ? "good" : v >= thresholds.down_crit_mbps ? "warn" : "crit";
  if (metric === "latency")
    return v < thresholds.latency_warn_ms ? "good" : v < thresholds.latency_crit_ms ? "warn" : "crit";
  return v < thresholds.loss_warn_pct ? "good" : v < thresholds.loss_crit_pct ? "warn" : "crit";
}

/** German-formatted metric value including its unit, or an em dash without data. */
export function formatMetric(metric, value) {
  const v = number(value);
  if (v === null)
    return "—";
  const info = PLAN_METRICS[metric];
  if (metric === "score")
    return `${Math.round(v)}${info.unit}`;
  const digits = metric === "latency" ? 0 : 1;
  const text = v.toFixed(digits).replace(".", ",");
  return `${text} ${info.unit}`;
}

function thresholdText(value, digits = 0) {
  return Number(value).toFixed(digits).replace(".", ",");
}

/** Human-readable colour legend for the selected metric, driven by the configured thresholds. */
export function metricLegend(metric, thresholds = DEFAULT_METRIC_THRESHOLDS) {
  if (metric === "score")
    return [
      { level: "good", text: "ab 75/100" },
      { level: "warn", text: "45–74/100" },
      { level: "crit", text: "unter 45/100" },
    ];
  if (metric === "latency")
    return [
      { level: "good", text: `unter ${thresholdText(thresholds.latency_warn_ms)} ms` },
      { level: "warn", text: `${thresholdText(thresholds.latency_warn_ms)}–${thresholdText(thresholds.latency_crit_ms - 1)} ms` },
      { level: "crit", text: `ab ${thresholdText(thresholds.latency_crit_ms)} ms` },
    ];
  if (metric === "down")
    return [
      { level: "good", text: `ab ${thresholdText(thresholds.down_warn_mbps)} Mbit/s` },
      { level: "warn", text: `${thresholdText(thresholds.down_crit_mbps)}–${thresholdText(thresholds.down_warn_mbps - 1)} Mbit/s` },
      { level: "crit", text: `unter ${thresholdText(thresholds.down_crit_mbps)} Mbit/s` },
    ];
  return [
    { level: "good", text: `unter ${thresholdText(thresholds.loss_warn_pct, 1)} %` },
    { level: "warn", text: `${thresholdText(thresholds.loss_warn_pct, 1)}–${thresholdText(thresholds.loss_crit_pct - 0.1, 1)} %` },
    { level: "crit", text: `ab ${thresholdText(thresholds.loss_crit_pct, 1)} %` },
  ];
}
