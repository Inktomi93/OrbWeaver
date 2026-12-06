// The room's pre-send reads: whether the next chat turn can run, and what it can carry.

import { z } from "zod";
import type { CarriedOnlyAttachmentType } from "../assets/index.ts";
import { CARRIED_ONLY_ATTACHMENT_TYPES } from "../assets/index.ts";
import type { UnavailableCause } from "../inference/resolved.ts";
import { sendAvailabilitySchema } from "../inference/resolved.ts";
import { TURN_HOST_UNAVAILABLE_OP_CODE } from "./bus.ts";

/** Why the room's next turn cannot run: the host connection's own cause, or the host is outside the room's consent
 *  set. The host cause is the same code a refused send carries and names no account state. */
export type RoomUnavailableCause = UnavailableCause | typeof TURN_HOST_UNAVAILABLE_OP_CODE;

/** The room's pre-send verdict, which any present member reads. */
export type RoomSendAvailability = { readonly available: true } | { readonly available: false; readonly cause: RoomUnavailableCause };

/** What the room's next turn can carry beside pictures and video: the attachment types the host's chat route sends,
 *  which any present member reads so the composer offers only attachments the turn sends. It names no model and no
 *  connection. */
export interface RoomInput {
  readonly attachable: readonly CarriedOnlyAttachmentType[];
}

export const roomInputSchema = z.strictObject({ attachable: z.array(z.enum(CARRIED_ONLY_ATTACHMENT_TYPES)).readonly() }) satisfies z.ZodType<RoomInput>;

export const roomSendAvailabilitySchema = z.union([
  sendAvailabilitySchema,
  z.strictObject({ available: z.literal(false), cause: z.literal(TURN_HOST_UNAVAILABLE_OP_CODE) }),
]) satisfies z.ZodType<RoomSendAvailability>;
