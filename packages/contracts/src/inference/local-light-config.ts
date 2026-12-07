import { z } from "zod";

export const LOCAL_LIGHT_CPU_PERCENT_FULL = 100;
const DEFAULT_CPU_PERCENT = 50;

/** Percentage of allocated CPUs used to derive a native thread budget, not a CPU-time quota. */
export const localLightCpuPercentSchema = z.int().min(1).max(LOCAL_LIGHT_CPU_PERCENT_FULL).default(DEFAULT_CPU_PERCENT);
export type LocalLightCpuPercent = z.infer<typeof localLightCpuPercentSchema>;

/** What the native thread budget reads of the host, as data a worker thread can be started with: the CPUs the process may
 *  use, and the directory the `/proc` and `/sys/fs/cgroup` reads resolve under. Absent, the budget reads the real host. */
export interface LocalLightCpuHost {
  readonly affinity?: number | undefined;
  readonly fsRoot?: string | undefined;
}
