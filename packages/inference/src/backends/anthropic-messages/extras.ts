// The Anthropic `extras` keys the SDK models under its own option names (`providerOptions.anthropic`), read into the
// SDK's typed spelling. Every other `extras` key is the user's own body (D311) and rides verbatim through the wire's
// body hook (`packages/inference/src/backends/wire/user-body.ts`), `fallbacks` and `context_management` included: when
// one fires, the API bills per iteration (`usage.iterations[]`), which `iterations.ts` folds into the turn's tokens and cost.
//
// The user's body merges over the SDK's, so it wins a collision with a modelled knob, as on every other wire. The body
// hook's denylist still drops its infra-owned keys loudly.

import { createHash } from "node:crypto";
import type { AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import type { JSONObject } from "@ai-sdk/provider";
import type { GenerationCapability, ResolvedWarning } from "@orb/contracts/inference";
import type { UserId } from "@orb/kit/ids";
import { z } from "zod";
import { customParameterIgnored } from "#backends/wire";
import type { Resolved } from "#contract";

// The keys a connection's `extras` may carry on this wire. Each schema's output is bound to the SDK's own option type,
// so a key the SDK renames or a value it narrows fails `tsc`.
const ANTHROPIC_EXTRAS_SCHEMAS = {
  // The latency/price tier.
  speed: z.enum(["fast", "standard"]),
  // Where inference may run: a data-residency choice, so a property of the connection.
  inferenceGeo: z.enum(["us", "global"]),
  // A token budget for a whole agentic task, which the API decrements across calls.
  taskBudget: z.object({ type: z.literal("tokens"), total: z.number().int().positive(), remaining: z.number().int().nonnegative().optional() }).strip(),
} as const satisfies { readonly [K in keyof AnthropicLanguageModelOptions]?: z.ZodType<NonNullable<AnthropicLanguageModelOptions[K]>> };

function isExtrasKey(key: string): key is keyof typeof ANTHROPIC_EXTRAS_SCHEMAS {
  return Object.hasOwn(ANTHROPIC_EXTRAS_SCHEMAS, key);
}

// The API answers a 400 for `speed` on a model without fast mode, `standard` included, and for `inference_geo` on a
// model before Claude 4.6, so each key rides only where the capability states it, and drops by name elsewhere.
const GATED_EXTRAS = {
  speed: { stated: (generation) => generation.fastMode === true, lacks: "has no fast mode" },
  inferenceGeo: { stated: (generation) => generation.inferenceGeo === true, lacks: "takes no inference region" },
} as const satisfies {
  readonly [K in keyof typeof ANTHROPIC_EXTRAS_SCHEMAS]?: { readonly stated: (generation: GenerationCapability) => boolean; readonly lacks: string };
};

function isGatedKey(key: string): key is keyof typeof GATED_EXTRAS {
  return Object.hasOwn(GATED_EXTRAS, key);
}

// Why the connection's model refuses a gated key, or undefined when it takes it.
function refusalOf(key: string, connection: Resolved): string | undefined {
  if (!isGatedKey(key)) {
    return undefined;
  }
  const gate = GATED_EXTRAS[key];
  return connection.capability.kind === "generation" && gate.stated(connection.capability.generation) ? undefined : gate.lacks;
}

/** The `extras` keys {@link anthropicExtras} places through the SDK, which the body hook therefore does not merge. */
export const ANTHROPIC_PLACED_EXTRAS: readonly string[] = Object.keys(ANTHROPIC_EXTRAS_SCHEMAS);

// The abuse-attribution id Anthropic asks for (`metadata.user_id`) is a fact about who is spending, not a user
// preference, so it is never read from `extras`. It is a SHA-256 digest of the connection's owner (the funder): a raw
// `user_…` TypeID would hand a third party a stable handle that joins across every other surface of this product.
//
// The salt is a fixed, non-secret domain string on purpose: a per-deployment secret would make the digest unstable
// across a restore and defeat the correlation the field exists for, and the id space is small enough that no salt
// stops a brute force. What the digest stops is the raw id leaving the box.
const USER_ID_DIGEST_DOMAIN = "orbweaver:anthropic-metadata-user-id:v1";

// The only value that leaves the box for `metadata.userId`.
function anthropicUserIdDigest(ownerId: UserId): string {
  return createHash("sha256").update(`${USER_ID_DIGEST_DOMAIN}:${ownerId}`).digest("hex");
}

/** The connection's SDK-modelled `extras` keys as the `providerOptions.anthropic` slice, beside the abuse-attribution
 *  id. A modelled key whose value does not parse drops with `custom_parameters_ignored`; every other key rides the body. */
export function anthropicExtras(connection: Resolved, warnings: ResolvedWarning[]): JSONObject {
  const out: JSONObject = { metadata: { userId: anthropicUserIdDigest(connection.ownerId) } };
  for (const [key, value] of Object.entries(connection.extras ?? {})) {
    const schema = isExtrasKey(key) ? ANTHROPIC_EXTRAS_SCHEMAS[key] : undefined;
    if (schema === undefined) {
      continue;
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      warnings.push(customParameterIgnored(key, `the value is not a valid ${key} block`));
      continue;
    }
    const refusal = refusalOf(key, connection);
    if (refusal !== undefined) {
      warnings.push(customParameterIgnored(key, `${connection.model} ${refusal}`));
      continue;
    }
    out[key] = parsed.data;
  }
  return out;
}
