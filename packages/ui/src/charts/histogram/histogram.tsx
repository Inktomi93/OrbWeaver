// A distribution chart over pre-binned buckets — binning is the caller's decision, this only renders
// already-bucketed counts. Bars sit flush (barCategoryGap: "0%"), distinguishing it from an ordinary bar chart.
import type { ReactElement } from "react";
import { labelledValueTable } from "../chart/data-table.ts";
import type { OrbEChartsInstance } from "../chart/index.ts";
import { Chart } from "../chart/index.ts";
import { useChartTheme } from "../chart/use-chart-theme.ts";
import { LabeledChartFrame } from "../labeled-chart-frame/index.ts";
import type { HistogramBucket } from "./option.ts";
import { buildHistogramOption, histogramValueLabel } from "./option.ts";

/** The text equivalent's two column names: what a bucket is, and what its value counts. */
interface HistogramColumns {
  readonly bucket: string;
  readonly value: string;
}

const DEFAULT_COLUMNS: HistogramColumns = { bucket: "Bucket", value: "Count" };

export interface HistogramProps {
  /** Pre-binned buckets, in domain order (left to right). */
  readonly buckets: readonly HistogramBucket[];
  readonly label: string;
  /** Pre-formatted count display for the value axis, and for a bucket's tooltip and text equivalent when it carries
   *  no `valueLabel` (no Intl in ui). Pass the SAME formatter the surrounding figures use — a raw `1200000` on this
   *  axis beside "1.2M" everywhere else is two number vocabularies on one screen. */
  readonly countFormatter?: (count: number) => string;
  readonly columns?: HistogramColumns;
  readonly height?: number | "100%";
  readonly onChartReady?: ((instance: OrbEChartsInstance) => void) | undefined;
}

function defaultCountFormatter(count: number): string {
  return String(count);
}

export function Histogram({
  buckets,
  label,
  countFormatter = defaultCountFormatter,
  columns = DEFAULT_COLUMNS,
  height,
  onChartReady,
}: HistogramProps): ReactElement {
  // Called unconditionally (before the empty-state branch) to satisfy rules-of-hooks.
  const colors = useChartTheme();
  const isEmpty = buckets.length === 0;

  return (
    <LabeledChartFrame
      isEmpty={isEmpty}
      label={label}
      slot="histogram"
      table={labelledValueTable(
        columns.bucket,
        columns.value,
        buckets.flatMap((bucket, index) =>
          bucket.count === null ? [] : [{ id: String(index), label: bucket.label, value: histogramValueLabel(bucket, countFormatter) }],
        ),
      )}
    >
      {isEmpty ? null : <Chart height={height} label={label} onChartReady={onChartReady} option={buildHistogramOption(buckets, colors, countFormatter)} />}
    </LabeledChartFrame>
  );
}
