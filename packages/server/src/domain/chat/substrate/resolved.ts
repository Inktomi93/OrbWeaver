import type { SendAvailability } from "@orb/contracts/inference";
import { unavailableCauseSchema } from "@orb/contracts/inference";
import { z } from "zod";

export const sendAvailabilitySchema = z.discriminatedUnion("available", [
  z.strictObject({ available: z.literal(true) }),
  z.strictObject({ available: z.literal(false), cause: unavailableCauseSchema }),
]) satisfies z.ZodType<SendAvailability>;
