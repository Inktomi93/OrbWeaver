import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

export const importStartedSchema = z.strictObject({ workloadId: typeIdSchema(ID_PREFIX.workload) });
export type ImportStarted = z.infer<typeof importStartedSchema>;

/** The body of a refused upload route: the server's own line naming what it met. */
export const importRefusalSchema = z.strictObject({ error: z.string() });
export type ImportRefusal = z.infer<typeof importRefusalSchema>;
