import type { EChartsOption as OrbChartOption } from "echarts";
import type { ECharts as OrbEChartsInstance } from "echarts/core";

/** The ECharts event fields exposed by the shared chart seal. */
export interface ChartEvent {
  readonly data?: unknown;
}

/** The shared chart inputs, independent of the lazy renderer. */
export interface ChartProps {
  readonly option: OrbChartOption;
  readonly label: string;
  readonly height?: number | "100%" | undefined;
  readonly onChartReady?: ((instance: OrbEChartsInstance) => void) | undefined;
  readonly onEvents?: Readonly<Record<string, (event: ChartEvent) => void>> | undefined;
}
