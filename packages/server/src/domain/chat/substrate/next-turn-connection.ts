import { CARRIED_ONLY_ATTACHMENT_TYPES } from "@orb/contracts/assets";
import type { RoomInput, RoomSendAvailability } from "@orb/contracts/chat";
import { TURN_HOST_UNAVAILABLE_OP_CODE } from "@orb/contracts/chat";
import { sendAvailabilitySchema } from "@orb/contracts/inference";
import { z } from "zod";

export const roomInputSchema = z.strictObject({ attachable: z.array(z.enum(CARRIED_ONLY_ATTACHMENT_TYPES)).readonly() }) satisfies z.ZodType<RoomInput>;

export const roomSendAvailabilitySchema = z.union([
  sendAvailabilitySchema,
  z.strictObject({ available: z.literal(false), cause: z.literal(TURN_HOST_UNAVAILABLE_OP_CODE) }),
]) satisfies z.ZodType<RoomSendAvailability>;
