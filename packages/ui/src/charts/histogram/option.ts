// Pure ECharts option builder behind <Histogram> — split out (no React/echarts-for-react import) so
// it's cheaply unit-testable. Chrome colors arrive as concrete resolved values, never var() literals.
import { NO_VALUE } from "@orb/kit/strings";
import type { BarSeriesOption, EChartsOption } from "echarts";
import { AXIS_LABEL_OUTER_BOUNDS, chartTooltipChrome } from "../chart/merge-option.ts";
import type { ChartColors } from "../chart/use-chart-theme.ts";

export interface HistogramBucket {
  /** Pre-formatted range label (e.g. "0–99") — no Intl/number logic in ui. */
  readonly label: string;
  /** `null` when the bucket recorded no value: drawn as a gap, never as a zero bar, and left out of the text equivalent. */
  readonly count: number | null;
  /** The bucket's own reading in the tooltip and the text equivalent, when it says more than the value axis can (a
   *  per-bucket estimate mark and word). The value axis always reads the plain `countFormatter`, because a gridline is
   *  never an estimate. */
  readonly valueLabel?: string;
}

/** What a bucket reads as outside the value axis: its own label, else the axis form, else the em dash of a gap. */
export function histogramValueLabel(bucket: HistogramBucket, countFormatter: (count: number) => string): string {
  if (bucket.valueLabel !== undefined) {
    return bucket.valueLabel;
  }
  return bucket.count === null ? NO_VALUE : countFormatter(bucket.count);
}

export function buildHistogramOption(buckets: readonly HistogramBucket[], colors: ChartColors, countFormatter: (count: number) => string): EChartsOption {
  return {
    grid: {
      left: colors.metrics.padding,
      right: colors.metrics.padding,
      top: colors.metrics.padding,
      bottom: colors.metrics.padding,
      ...AXIS_LABEL_OUTER_BOUNDS,
    },
    tooltip: {
      trigger: "axis",
      axisPointer: { lineStyle: { color: colors.axisLine } },
      valueFormatter: (_value, dataIndex): string => {
        const bucket = buckets[dataIndex];
        return bucket === undefined ? NO_VALUE : histogramValueLabel(bucket, countFormatter);
      },
      ...chartTooltipChrome(colors),
    },
    xAxis: {
      type: "category",
      data: buckets.map((bucket) => bucket.label),
      axisLine: { lineStyle: { color: colors.axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: colors.axisLabelMuted,
        fontFamily: colors.fontFamily,
        fontSize: colors.metrics.fontSize,
        fontWeight: colors.fontWeight,
        lineHeight: colors.metrics.lineHeight,
      },
    },
    yAxis: {
      type: "value",
      splitLine: { lineStyle: { color: colors.axisLine } },
      // The SAME voice as every figure beside it: a raw `1200000` on this axis next to "1.2M" everywhere
      // else made one surface speak two number vocabularies (side-eye ANALYTICS 2026-08-19, P2f).
      axisLabel: {
        color: colors.axisLabelMuted,
        fontFamily: colors.fontFamily,
        fontSize: colors.metrics.fontSize,
        fontWeight: colors.fontWeight,
        lineHeight: colors.metrics.lineHeight,
        formatter: (value: number) => countFormatter(value),
      },
    },
    series: [
      {
        type: "bar",
        // ECharts draws `"-"` as an empty slot, so a bucket with no value stays a gap on the shared axis.
        data: buckets.map((bucket) => bucket.count ?? "-"),
        barCategoryGap: "0%",
        itemStyle: { color: colors.series },
      } satisfies BarSeriesOption,
    ],
  };
}
