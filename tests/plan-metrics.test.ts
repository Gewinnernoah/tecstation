import { describe, expect, test } from "bun:test";
import {
  DEFAULT_METRIC_THRESHOLDS,
  formatMetric,
  metricLegend,
  metricLevel,
  normalizeMetric,
} from "../src/web/js/plan-metrics.js";

describe("plan metric presentation", () => {
  test("falls back to the quality score for unknown metrics", () => {
    expect(normalizeMetric("latency")).toBe("latency");
    expect(normalizeMetric("bogus")).toBe("score");
    expect(normalizeMetric(null)).toBe("score");
  });

  test("uses metric-specific thresholds instead of always colouring by score", () => {
    const thresholds = DEFAULT_METRIC_THRESHOLDS;
    expect(metricLevel("latency", 59.9, thresholds)).toBe("good");
    expect(metricLevel("latency", 60, thresholds)).toBe("warn");
    expect(metricLevel("latency", 140, thresholds)).toBe("crit");
    expect(metricLevel("down", 25, thresholds)).toBe("good");
    expect(metricLevel("down", 8, thresholds)).toBe("warn");
    expect(metricLevel("down", 7.9, thresholds)).toBe("crit");
    expect(metricLevel("loss", 1.9, thresholds)).toBe("good");
    expect(metricLevel("loss", 2, thresholds)).toBe("warn");
    expect(metricLevel("loss", 6, thresholds)).toBe("crit");
    expect(metricLevel("score", 75, thresholds)).toBe("good");
    expect(metricLevel("score", 44, thresholds)).toBe("crit");
    expect(metricLevel("latency", null, thresholds)).toBe("unknown");
  });

  test("formats values with German decimals and the matching unit", () => {
    expect(formatMetric("score", 82.4)).toBe("82/100");
    expect(formatMetric("latency", 31.6)).toBe("32 ms");
    expect(formatMetric("down", 48.25)).toBe("48,3 Mbit/s");
    expect(formatMetric("loss", 2)).toBe("2,0 %");
    expect(formatMetric("latency", null)).toBe("—");
  });

  test("builds a legend from the configured thresholds", () => {
    expect(metricLegend("latency", DEFAULT_METRIC_THRESHOLDS).map((item) => item.text)).toEqual([
      "unter 60 ms",
      "60–139 ms",
      "ab 140 ms",
    ]);
    expect(metricLegend("down", DEFAULT_METRIC_THRESHOLDS)[2].text).toBe("unter 8 Mbit/s");
    expect(metricLegend("score").map((item) => item.level)).toEqual(["good", "warn", "crit"]);
  });
});
