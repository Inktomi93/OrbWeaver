/**
 * `@orb/ui/chart` — the ECharts seal (D52). `<Chart>` is the ONE wrapper every chart type renders
 * through (reduced-motion, resize, accessible-name obligations live here — see chart.tsx). The
 * option surface every builder returns is ECharts' own `EChartsOption`.
 */

export type { ECharts as OrbEChartsInstance } from "echarts/core";
export { Chart } from "./chart.tsx";
export type { ChartEvent } from "./contract.ts";
