import { z } from "zod";

export const LOCAL_LIGHT_CPU_PERCENT_FULL = 100;
const DEFAULT_CPU_PERCENT = 50;

/** Percentage of allocated CPUs used to derive a native thread budget, not a CPU-time quota. */
export const localLightCpuPercentSchema = z.int().min(1).max(LOCAL_LIGHT_CPU_PERCENT_FULL).default(DEFAULT_CPU_PERCENT);
export type LocalLightCpuPercent = z.infer<typeof localLightCpuPercentSchema>;

/** Whether the local-light worker pool keeps a dedicated query worker beside the shared one. `off` runs every call on
 *  the shared worker and saves the query worker's copy of the encoder. */
export const localLightQueryWorkerSchema = z.enum(["on", "off"]).default("on");
export type LocalLightQueryWorker = z.infer<typeof localLightQueryWorkerSchema>;

/** The execution devices the local-light kernel takes. The kernel's own device union is checked against this list in
 *  `packages/inference/src/backends/local-light/model-cache.ts`, so a device the kernel adds fails `tsc` there. */
export const LOCAL_LIGHT_DEVICES = ["auto", "gpu", "cpu", "wasm", "webgpu", "cuda", "coreml", "dml", "webnn", "webnn-npu", "webnn-gpu", "webnn-cpu"] as const;
export const localLightDeviceSchema = z.enum(LOCAL_LIGHT_DEVICES);
export type LocalLightDevice = z.infer<typeof localLightDeviceSchema>;

/** What the native thread budget reads of the host, as data a worker thread can be started with: the CPUs the process may
 *  use, and the directory the `/proc` and `/sys/fs/cgroup` reads resolve under. Absent, the budget reads the real host. */
export interface LocalLightCpuHost {
  readonly affinity?: number | undefined;
  readonly fsRoot?: string | undefined;
}
