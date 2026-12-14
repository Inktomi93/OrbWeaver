import { streamRoomRefSchema } from "@orb/contracts/stream";
import { brandedId } from "@orb/kit/ids";
import { z } from "zod";

/** `stream.detach` — drop one room. Idempotent (detaching an unattached room is a no-op). */
export const streamDetachInputSchema = z.strictObject({
  socketId: brandedId("SocketId"),
  ref: streamRoomRefSchema,
});
