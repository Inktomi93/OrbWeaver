import { existsSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, relative } from "node:path";
import type { LocalLightCpuPercent } from "@orb/contracts/inference";
import { LOCAL_LIGHT_CPU_PERCENT_FULL, localLightCpuPercentSchema } from "@orb/contracts/inference";

const CGROUP_PREFIX = "0::";
const CGROUP_ROOT = "/sys/fs/cgroup";

// An absent cgroup file (a v1 host, no cpu controller) is no quota, and affinity still bounds the session; a file that
// exists but cannot be read is a fault and throws.
function readOptional(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/** The reads of a host whose `/proc` and `/sys/fs/cgroup` live under `root`. */
export function readsUnder(root: string): (path: string) => string | undefined {
  return (path) => readOptional(join(root, path));
}

/** Reserve server headroom within affinity and visible CPU quotas; a native call needs at least one thread. */
export function localLightCpuThreads(
  affinity = availableParallelism(),
  read: (path: string) => string | undefined = readOptional,
  cpuPercent?: LocalLightCpuPercent,
): number {
  const percent = localLightCpuPercentSchema.parse(cpuPercent);
  let budget = affinity;
  const narrow = (quota: string | undefined, period: string | undefined): void => {
    const q = Number(quota);
    const p = Number(period);
    if (Number.isFinite(q) && Number.isFinite(p) && q > 0 && p > 0) {
      budget = Math.min(budget, q / p);
    }
  };
  const group =
    read("/proc/self/cgroup")
      ?.split("\n")
      .find((line) => line.startsWith(CGROUP_PREFIX))
      ?.slice(CGROUP_PREFIX.length) ?? "/";
  const mount = read("/proc/self/mountinfo")
    ?.split("\n")
    .find((line) => line.includes(" - cgroup2 "))
    ?.split(" ");
  const mountRoot = mount?.[3] ?? "/";
  const mountPoint = mount?.[4] ?? CGROUP_ROOT;
  let path = join(mountPoint, relative(mountRoot, group));
  // A namespaced cgroup can name an ancestry outside its mount; only the visible mount can constrain us.
  if (!path.startsWith(`${mountPoint}/`)) {
    path = mountPoint;
  }
  let atRoot = false;
  while (!atRoot) {
    const [quota, period] = read(join(path, "cpu.max"))?.trim().split(/\s+/u) ?? [];
    narrow(quota, period);
    atRoot = path === mountPoint;
    path = dirname(path);
  }
  narrow(read(`${CGROUP_ROOT}/cpu/cpu.cfs_quota_us`), read(`${CGROUP_ROOT}/cpu/cpu.cfs_period_us`));
  return Math.max(1, Math.floor((budget * percent) / LOCAL_LIGHT_CPU_PERCENT_FULL));
}
