import type { BuddyTraceRead } from "@orb/contracts/buddy";
import { buddyTraceReadObjectSchema } from "@orb/contracts/buddy";
import type { z } from "zod";

/** How many records one build read returns unless the caller asks for another count. */
export const BUDDY_TRACE_READ_DEFAULT = 500;

export const buddyTraceReadSchema: z.ZodType<BuddyTraceRead> = buddyTraceReadObjectSchema;
