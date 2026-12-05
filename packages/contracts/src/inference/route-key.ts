// The route key: what one endpoint does, and the key every route-scoped fact is read under. It is a record of typed
// members, never a joined string, so nothing parses or mis-splits it.

import { z } from "zod";
import type { ChatApi } from "./apis.ts";
import { chatApiSchema } from "./apis.ts";
import type { NativeChatApi, SamplerEnvelope } from "./features.ts";
import { NATIVE_CHAT_APIS, SAMPLER_ENVELOPES } from "./features.ts";
import type { ProviderId } from "./provider-id.ts";
import { providerIdSchema } from "./provider-id.ts";
import type { Wire } from "./wires.ts";
import { wireSchema } from "./wires.ts";

/** `null` is a member the route states none of: no chat api on a non-chat task, the default chat route, the stock
 *  sampler body. */
export interface RouteKey {
  readonly provider: ProviderId;
  readonly wire: Wire;
  readonly api: ChatApi | null;
  readonly nativeChat: NativeChatApi | null;
  readonly samplerEnvelope: SamplerEnvelope | null;
}

export const routeKeySchema = z.strictObject({
  provider: providerIdSchema,
  wire: wireSchema,
  api: chatApiSchema.nullable(),
  nativeChat: z.enum(NATIVE_CHAT_APIS).nullable(),
  samplerEnvelope: z.enum(SAMPLER_ENVELOPES).nullable(),
}) satisfies z.ZodType<RouteKey>;
