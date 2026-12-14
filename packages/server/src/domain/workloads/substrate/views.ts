import type { WorkloadKind, WorkloadResultByKind } from "@orb/contracts/workloads";
import { workloadOutputShapes } from "@orb/contracts/workloads";
import type { z } from "zod";

/** The canonical result validator for one stored workload kind. */
export function workloadResultSchemaOf(kind: WorkloadKind): z.ZodType<WorkloadResultByKind[WorkloadKind]> {
  return workloadOutputShapes[kind].result;
}
