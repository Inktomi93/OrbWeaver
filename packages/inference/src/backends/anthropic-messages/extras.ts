// The Anthropic `extras` keys the SDK models under its own option names (`providerOptions.anthropic`), read into the
// SDK's typed spelling. Every other `extras` key is the user's own body (D311) and rides verbatim through the wire's
// body hook (`wire/user-body.ts`), `fallbacks` and `context_management` included: when one fires, the API bills per
// iteration (`usage.iterations[]`), which `iterations.ts` folds into the turn's tokens and cost.
//
// The user's body merges over the SDK's, so it wins a collision with a modelled knob, as on every other wire. The belt's
// denylist still drops its infra-owned keys loudly.

import { createHash } from "node:crypto";
import type { AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import type { JSONObject } from "@ai-sdk/provider";
import type { GenerationCapability, ResolvedWarning } from "@orb/contracts/inference";
import type { UserId } from "@orb/kit/ids";
import { z } from "zod";
import type { Resolved } from "#contract";

/** The keys a connection's `extras` may carry on this wire. Each schema's output is bound to the SDK's own option type,
 *  so a key the SDK renames or a value it narrows fails `tsc`. */
const ANTHROPIC_EXTRAS_SCHEMAS = {
  /** `fast | standard` — the latency/price tier. */
  speed: z.enum(["fast", "standard"]),
  /** `us | global` — where inference may run. A data-residency choice, so a property of the connection. */
  inferenceGeo: z.enum(["us", "global"]),
  /** A token budget for a whole agentic TASK, which the API decrements across calls. */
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

/** The ABUSE-ATTRIBUTION id Anthropic asks for (`metadata.user_id`), and the reason it is NOT plumbed from
 *  `extras`: it is not a user preference, it is a fact about who is spending. Derived here from the
 *  connection's OWNER (the funder) as a SHA-256 hex digest — the API's docs say an opaque
 *  identifier, and a raw `user_…` TypeID would hand a third party a stable handle that joins across every
 *  other surface of this product. The digest is stable per user (so Anthropic can correlate a repeat
 *  offender, which is the whole point) and reverses to nothing without our id space.
 *
 *  SALTED WITH A FIXED, NON-SECRET DOMAIN STRING, deliberately: a per-deployment secret would make the
 *  digest unstable across a restore and defeat the correlation the field exists for, while adding no real
 *  protection — the id space is 26 base32 characters, so a secret salt is the only thing that would stop a
 *  brute-force, and we are not trying to stop one. What we are stopping is the raw id leaving the box. */
const USER_ID_DIGEST_DOMAIN = "orbweaver:anthropic-metadata-user-id:v1";

// The salted digest itself — the ONLY value that leaves the box for `metadata.userId`.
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
      warnings.push({ code: "custom_parameters_ignored", key, message: `extras key "${key}" ignored: the value is not a valid ${key} block` });
      continue;
    }
    const refusal = refusalOf(key, connection);
    if (refusal !== undefined) {
      warnings.push({ code: "custom_parameters_ignored", key, message: `extras key "${key}" ignored: ${connection.model} ${refusal}` });
      continue;
    }
    out[key] = parsed.data;
  }
  return out;
}
