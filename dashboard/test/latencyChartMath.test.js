import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CHART_VIEWBOX,
  SLA_THRESHOLDS_US,
  computeLatencyChartModel,
  formatLatencyUs
} from "../src/utils/latencyChartMath.js";

const INNER_LEFT = CHART_VIEWBOX.padLeft;
const INNER_RIGHT = CHART_VIEWBOX.width - CHART_VIEWBOX.padRight;
const INNER_TOP = CHART_VIEWBOX.padTop;
const INNER_BOTTOM = CHART_VIEWBOX.height - CHART_VIEWBOX.padBottom;

function makeSample(seq, overrides = {}) {
  return {
    timestamp: `2026-12-12T13:06:${String(seq % 60).padStart(2, "0")}.000Z`,
    sequenceId: seq,
    mode: "NORMAL",
    p50LatencyUs: 20,
    p95LatencyUs: 32,
    p99LatencyUs: 38,
    maxLatencyUs: 41,
    contextSwitchesPerSec: 4200,
    cpuLoadAvg: 1.2,
    ...overrides
  };
}

describe("latencyChartMath - Pure Chart Geometry & Rolling Statistics", () => {
  it("formats microsecond, millisecond, zero, and non-finite inputs cleanly", () => {
    assert.equal(formatLatencyUs(0), "0 us");
    assert.equal(formatLatencyUs(42), "42 us");
    assert.equal(formatLatencyUs(850), "850 us");
    assert.equal(formatLatencyUs(1200), "1.2 ms");
    assert.equal(formatLatencyUs(10500), "10.5 ms");
    assert.equal(formatLatencyUs(Number.NaN), "—");
    assert.equal(formatLatencyUs(Number.POSITIVE_INFINITY), "—");
    assert.equal(formatLatencyUs(-5), "—");
    assert.equal(formatLatencyUs(null), "—");
  });

  it("handles null, empty, and single-frame history safely without NaN coordinates", () => {
    const nullModel = computeLatencyChartModel(null);
    assert.equal(nullModel.stats.sampleCount, 0);
    assert.deepEqual(nullModel.series.p99.points, []);
    assert.equal(nullModel.series.p99.pathD, "");

    const emptyModel = computeLatencyChartModel([]);
    assert.equal(emptyModel.stats.sampleCount, 0);
    assert.deepEqual(emptyModel.anomalyBands, []);

    const singleModel = computeLatencyChartModel([makeSample(1)]);
    assert.equal(singleModel.stats.sampleCount, 1);
    assert.equal(singleModel.series.p99.points.length, 1);
    const pt = singleModel.series.p99.points[0];
    assert.ok(Number.isFinite(pt.x) && pt.x >= INNER_LEFT && pt.x <= INNER_RIGHT);
    assert.ok(Number.isFinite(pt.y) && pt.y >= INNER_TOP && pt.y <= INNER_BOTTOM);
    assert.match(singleModel.series.p99.pathD, /^M\s+\d+(\.\d+)?\s+\d+(\.\d+)?$/);
  });

  it("clamps coordinates within inner plot box in both linear and log scales while preserving log separation", () => {
    const history = [
      makeSample(1, { p50LatencyUs: 16, p95LatencyUs: 24, p99LatencyUs: 28 }),
      makeSample(2, { mode: "PRIORITY_INVERSION", p50LatencyUs: 1800, p95LatencyUs: 9200, p99LatencyUs: 10500 }),
      makeSample(3, { p50LatencyUs: 20, p95LatencyUs: 30, p99LatencyUs: 35 })
    ];

    for (const scaleMode of ["linear", "log"]) {
      const model = computeLatencyChartModel(history, { scaleMode });
      for (const seriesKey of ["p50", "p95", "p99"]) {
        for (const pt of model.series[seriesKey].points) {
          assert.ok(Number.isFinite(pt.x) && pt.x >= INNER_LEFT && pt.x <= INNER_RIGHT);
          assert.ok(Number.isFinite(pt.y) && pt.y >= INNER_TOP && pt.y <= INNER_BOTTOM);
        }
      }
      assert.equal(model.slaLines.rtWarning.visible, true);
    }

    const logModel = computeLatencyChartModel(history, { scaleMode: "log" });
    const yBaseline = logModel.series.p50.points[2].y; // 20 us
    const ySpike = logModel.series.p99.points[1].y; // 10,500 us
    // In log mode, 20 us sits well above bottom (not crushed to 0) and well below 10.5ms spike
    assert.ok(yBaseline < INNER_BOTTOM - 20);
    assert.ok(yBaseline - ySpike > 60);
  });

  it("emits contiguous anomalyBands for PRIORITY_INVERSION and MUTEX_CONTENTION frames", () => {
    const history = [
      makeSample(1, { mode: "NORMAL" }),
      makeSample(2, { mode: "PRIORITY_INVERSION", p99LatencyUs: 9400 }),
      makeSample(3, { mode: "PRIORITY_INVERSION", p99LatencyUs: 9800 }),
      makeSample(4, { mode: "NORMAL" }),
      makeSample(5, { mode: "MUTEX_CONTENTION", p99LatencyUs: 2600 }),
      makeSample(6, { mode: "NORMAL" })
    ];

    const model = computeLatencyChartModel(history);
    assert.equal(model.anomalyBands.length, 2);

    assert.equal(model.anomalyBands[0].mode, "PRIORITY_INVERSION");
    assert.equal(model.anomalyBands[0].severity, "critical");
    assert.equal(model.anomalyBands[0].startIndex, 1);
    assert.equal(model.anomalyBands[0].endIndex, 2);
    assert.ok(model.anomalyBands[0].width > 0);

    assert.equal(model.anomalyBands[1].mode, "MUTEX_CONTENTION");
    assert.equal(model.anomalyBands[1].severity, "warning");
    assert.equal(model.anomalyBands[1].startIndex, 4);
    assert.equal(model.anomalyBands[1].endIndex, 4);
  });

  it("computes rolling window statistics and SLA breach count accurately", () => {
    const history = [
      makeSample(10, { p50LatencyUs: 16, p95LatencyUs: 30, p99LatencyUs: 38, contextSwitchesPerSec: 4100 }),
      makeSample(11, { p50LatencyUs: 22, p95LatencyUs: 40, p99LatencyUs: SLA_THRESHOLDS_US.RT_WARNING, contextSwitchesPerSec: 4400 }),
      makeSample(12, { mode: "MUTEX_CONTENTION", p50LatencyUs: 400, p95LatencyUs: 2000, p99LatencyUs: 2600, contextSwitchesPerSec: 8100 }),
      makeSample(13, { mode: "PRIORITY_INVERSION", p50LatencyUs: 1500, p95LatencyUs: 9000, p99LatencyUs: 10200, contextSwitchesPerSec: 11200 })
    ];

    const model = computeLatencyChartModel(history);
    assert.equal(model.stats.sampleCount, 4);
    assert.equal(model.stats.windowMinP50Us, 16);
    assert.equal(model.stats.windowAvgP95Us, Math.round((30 + 40 + 2000 + 9000) / 4));
    assert.equal(model.stats.windowPeakP99Us, 10200);
    // Strict > 1000 us breaches: frames 12 (2600) and 13 (10200), not frame 11 (1000)
    assert.equal(model.stats.slaBreachCount, 2);
    assert.equal(model.stats.latestCtxPerSec, 11200);
  });
});
