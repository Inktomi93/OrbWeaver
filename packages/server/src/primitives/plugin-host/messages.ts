import type { VariablePrecondition, VariablePreconditions } from "@orb/contracts/chat";
import { z } from "zod";

// Strip mode: also reads plugin guest data.
const variablePreconditionSchema = z.object({ key: z.string(), expected: z.string().nullable() }).strip() satisfies z.ZodType<VariablePrecondition>;

export const variablePreconditionsSchema = z
  .array(variablePreconditionSchema)
  .transform((preconditions): VariablePreconditions => preconditions) satisfies z.ZodType<VariablePreconditions>;
