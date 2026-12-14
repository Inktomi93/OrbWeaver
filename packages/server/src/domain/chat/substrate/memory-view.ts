import type { MemoryView, MemoryViewOffReason, MemoryViewStatus } from "@orb/contracts/chat";
import { MEMORY_VIEW_OFF_REASONS, memoryItemKeySchema } from "@orb/contracts/chat";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

const strikeIdSchema = typeIdSchema(ID_PREFIX.chatMemoryStrike);

/** The `memoryView` procedure's output schema, pinned to {@link MemoryView}. */
export const memoryViewSchema = z.strictObject({
  status: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("off"), reason: z.enum(MEMORY_VIEW_OFF_REASONS) }),
    z.strictObject({ kind: z.literal("too-short") }),
    z.strictObject({ kind: z.literal("pending") }),
    z.strictObject({ kind: z.literal("before-your-history") }),
    z.strictObject({ kind: z.literal("ready") }),
  ]),
  items: z
    .array(
      z.strictObject({
        key: memoryItemKeySchema,
        bucket: z.enum(["shared", "scoped"]),
        topicAnchor: z.string().nullable(),
        text: z.string(),
        keywords: z.array(z.string()).readonly(),
        speakers: z.array(typeIdSchema(ID_PREFIX.character)).readonly(),
        strike: z.strictObject({ strikeId: strikeIdSchema.nullable(), changedSinceStrike: z.boolean() }).nullable(),
        retellsStruck: z.boolean(),
      }),
    )
    .readonly(),
  unmatchedStrikes: z
    .array(
      z.strictObject({
        strikeId: strikeIdSchema.nullable(),
        scopedCharacterId: typeIdSchema(ID_PREFIX.character).nullable(),
        topicAnchor: z.string().nullable(),
      }),
    )
    .readonly(),
  recentWindowStartsAt: typeIdSchema(ID_PREFIX.message).nullable(),
}) satisfies z.ZodType<MemoryView>;

/** Why the room's memory is off, or null when it runs. The app's switch outranks the host's. */
export function memoryOffReason(room: { readonly appModeOff: boolean; readonly hostEnabled: boolean }): MemoryViewOffReason | null {
  if (room.appModeOff) {
    return "app-off";
  }
  return room.hostEnabled ? null : "host-off";
}

/** The status of a room whose memory runs, from its canon head, what is stored and what the caller may see. Uses
 *  the build's own aged-out rule: a block can exist only once `maxSeq - verbatimWindow` reaches `blockSize`. */
export function memoryViewStatus(room: {
  readonly maxSeq: number;
  readonly verbatimWindow: number;
  readonly blockSize: number;
  readonly storedItems: number;
  readonly listedItems: number;
}): Exclude<MemoryViewStatus, { readonly kind: "off" }> {
  if (room.listedItems > 0) {
    return { kind: "ready" };
  }
  if (room.storedItems > 0) {
    return { kind: "before-your-history" };
  }
  return room.maxSeq - room.verbatimWindow < room.blockSize ? { kind: "too-short" } : { kind: "pending" };
}
