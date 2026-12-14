import type { DisconnectResult, RemovePersonaResult } from "@orb/contracts/persona";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

export const removePersonaResultSchema = z.strictObject({
  newDefaultPersonaId: typeIdSchema(ID_PREFIX.persona).nullable(),
}) satisfies z.ZodType<RemovePersonaResult>;

export const disconnectResultSchema = z.strictObject({ disconnected: z.boolean() }) satisfies z.ZodType<DisconnectResult>;
