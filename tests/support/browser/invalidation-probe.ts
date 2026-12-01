// The CT invalidation probe (4453): records every filter the central invalidation seam hands the query client, so a spec
// can count invalidations per bus event. The seam is the ONE door to `invalidateQueries` (gate
// `orb/no-inline-invalidate-outside-seam`), so its query client is the observation point a network recorder cannot give:
// React Query may reuse or cancel a refetch, but it cannot hide the invalidation call itself.
//
// Installed through `CtRuntimeOptions.configureQueryClient` by the story, which reaches the runtime's own client before the
// app mounts. Readings land under `INVALIDATION_PROBE_KEY` on the browser's `globalThis`; a spec reads them back with
// `page.evaluate`, naming the same key from the iso door.
//
// The reading array is SHARED across installs. StrictMode runs the runtime's initializer twice, so the probe is installed
// on two clients while only one of them is kept; a per-install array would leave the spec reading the discarded one.

import type { InvalidationReading } from "@orb/testkit/iso";
import { INVALIDATION_PROBE_KEY } from "@orb/testkit/iso";
import type { InvalidateQueryFilters, QueryClient } from "@tanstack/react-query";

// The tRPC filter's dotted path: query keys are `[["buddy","transcript"], input]`, so the first element is the path.
function readingOf(filters: InvalidateQueryFilters | undefined): InvalidationReading {
  const queryKey = filters?.queryKey;
  const path = Array.isArray(queryKey) ? queryKey[0] : undefined;
  return { path: Array.isArray(path) ? path.join(".") : "?" };
}

function isReading(value: unknown): value is InvalidationReading {
  return typeof value === "object" && value !== null && typeof Reflect.get(value, "path") === "string";
}

function sharedReadings(): InvalidationReading[] {
  const existing: unknown = Reflect.get(globalThis, INVALIDATION_PROBE_KEY);
  if (Array.isArray(existing) && existing.every(isReading)) {
    return existing;
  }
  const readings: InvalidationReading[] = [];
  Reflect.set(globalThis, INVALIDATION_PROBE_KEY, readings);
  return readings;
}

export function installInvalidationProbe(queryClient: QueryClient): void {
  const readings = sharedReadings();
  const native = queryClient.invalidateQueries.bind(queryClient);
  queryClient.invalidateQueries = (filters?: InvalidateQueryFilters, options?: Parameters<typeof native>[1]): Promise<void> => {
    readings.push(readingOf(filters));
    return native(filters, options);
  };
}
