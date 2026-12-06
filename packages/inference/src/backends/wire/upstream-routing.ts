// The upstream routing body a route that takes an upstream preference sends (`features.upstreamRouting`), written once
// for every runner whose route states it, so a router's chat, Responses and Messages routes keep the same pin. The pin
// is `order` plus no fallbacks: `order` alone lets a turn walk to another upstream and re-bill the prefix
// (Tier-3b-Providers.md §10). The user's own body wins the key outright: a key it states or excludes is not written.

import type { CachePolicy, UpstreamRouting } from "@orb/contracts/inference";
import type { JsonObject } from "@orb/kit/json";
import type { Resolved } from "#src/contract/resolved.ts";
import { userOwnedBodyKeys } from "#src/plan/turns.ts";

type UpstreamPin = NonNullable<CachePolicy["prefix"]["upstreamPin"]>;

/** Each routing spelling's body key and the value it takes the pin as. */
const ROUTING_BODIES: Readonly<Record<UpstreamRouting, { readonly key: string; readonly value: (pin: UpstreamPin) => JsonObject }>> = {
  // https://openrouter.ai/docs/features/provider-routing: the body's `provider` object.
  "openrouter-provider": { key: "provider", value: (pin) => ({ order: [...pin], ["allow_fallbacks"]: false }) },
};

/** The body field that keeps this turn on its cache upstream, or nothing when the route takes no preference, the
 *  plan asks no pin, or the user's own body owns the key. */
export function upstreamRoutingBody(
  connection: Pick<Resolved, "features" | "extras" | "transport">,
  pin: CachePolicy["prefix"]["upstreamPin"],
): Readonly<Record<string, JsonObject>> {
  const spelling = connection.features.upstreamRouting;
  if (spelling === undefined || pin === null) {
    return {};
  }
  const { key, value } = ROUTING_BODIES[spelling];
  return userOwnedBodyKeys(connection).has(key) ? {} : { [key]: value(pin) };
}
