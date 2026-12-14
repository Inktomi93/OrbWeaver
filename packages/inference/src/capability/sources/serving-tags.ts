// What a router's serving tag (the text after an id's first `:`) does to the model's facts, per router, from each
// router's law doc. A `same-model` tag routes or bills the base model, so a model-table id row matches it with the tag
// removed. An `overlay` tag serves the base model with a stated change, applied after the curated rows. Any other tag,
// whether listed `unknown` or not listed at all, keeps the whole id: no table id row reaches it, and the fold warns.
// A router this table does not name has no tags: a `:` there is part of the model name (an Ollama size tag).

import type { BuiltinProviderId, CapabilityOverride, CapabilityOverrideInput, ProviderId } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  capabilityOverrideSchema,
  LITEROUTER_PROVIDER_ID,
  modelIdSchema,
  NANOGPT_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  VLLM_PROVIDER_ID,
} from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { readOwnKey } from "@orb/kit/objects";

const TAG_SEPARATOR = ":";

type ServingTag =
  | { readonly kind: "same-model"; readonly cite: string }
  | { readonly kind: "overlay"; readonly row: Omit<CapabilityOverrideInput, "match"> }
  | { readonly kind: "unknown"; readonly cite: string };

const LITEROUTER_BUDGETS = {
  "32k-context": 32_000,
  "64k-context": 64_000,
  "128k-context": 128_000,
  "256k-context": 256_000,
} as const;

// The law names a budget beside `:metered` and beside `:free` without spelling the pair; the pair is spelled as the
// stated `metered:full-context` is, the two tags joined by a colon.
function budgetsAfter(prefix: string): Readonly<Record<string, number>> {
  return Object.fromEntries(Object.entries(LITEROUTER_BUDGETS).map(([tag, window]) => [`${prefix}${TAG_SEPARATOR}${tag}`, window]));
}

/** The window each LiteRouter variant serves: the model's native window, or an input budget in tokens that the native
 *  window still bounds. The plain and `metered` variants run the account's chat-memory setting, which no read states, so
 *  they are absent, as is any variant this table does not name. */
export const LITEROUTER_VARIANT_WINDOWS: Readonly<Record<string, number | "native">> = {
  "full-context": "native",
  "metered:full-context": "native",
  payg: "native",
  ...LITEROUTER_BUDGETS,
  ...budgetsAfter("metered"),
  free: 5000,
  ...budgetsAfter("free"),
};

const OPENROUTER_VARIANTS = "docs/law/openrouter-api-surface.md, Model variants";
const LITEROUTER_VARIANTS = "docs/law/literouter-api-surface.md, Model ids and variants";
const NANOGPT_SUFFIXES = "docs/law/nanogpt-api-surface.md, Model suffixes";

const OPENROUTER_ROUTING: ServingTag = { kind: "same-model", cite: `${OPENROUTER_VARIANTS}: a routing shortcut` };
const OPENROUTER_OWN_ROW: ServingTag = {
  kind: "unknown",
  cite: `${OPENROUTER_VARIANTS}: a catalog variant with a row of its own, whose change from the base no source states`,
};
const LITEROUTER_NATIVE: ServingTag = { kind: "same-model", cite: `${LITEROUTER_VARIANTS}: the native window, billed differently` };
const NANOGPT_ROUTING: ServingTag = { kind: "same-model", cite: `${NANOGPT_SUFFIXES}: provider routing preference` };
const NANOGPT_UNSTATED: ServingTag = { kind: "unknown", cite: `${NANOGPT_SUFFIXES}: changes the turn in a way no capability fact states` };

function liteRouterBudget(window: number): ServingTag {
  return {
    kind: "overlay",
    row: {
      generation: { context: { window } },
      evidence: { dated: "2026-12-13", cite: `${LITEROUTER_VARIANTS}: the variant serves this input budget within the native window` },
    },
  };
}

// Total over the built-in rows: `null` is a row whose ids carry no serving tag.
const SERVING_TAGS = {
  google: null,
  anthropic: null,
  "claude-sub": null,
  "claude-api": null,
  [OPENAI_PROVIDER_ID]: null,
  deepseek: null,
  [VLLM_PROVIDER_ID]: null,
  "lm-studio": null,
  ollama: null,
  "llama-cpp": null,
  koboldcpp: null,
  [CUSTOM_OPENAI_PROVIDER_ID]: null,
  "local-light": null,
  [OPENROUTER_PROVIDER_ID]: {
    nitro: OPENROUTER_ROUTING,
    floor: OPENROUTER_ROUTING,
    exacto: OPENROUTER_ROUTING,
    online: OPENROUTER_ROUTING,
    thinking: OPENROUTER_OWN_ROW,
    free: OPENROUTER_OWN_ROW,
    extended: OPENROUTER_OWN_ROW,
    batch: OPENROUTER_OWN_ROW,
  },
  [LITEROUTER_PROVIDER_ID]: {
    metered: { kind: "same-model", cite: `${LITEROUTER_VARIANTS}: the base id's window, billed per 5,000 tokens` },
    ...Object.fromEntries(
      Object.entries(LITEROUTER_VARIANT_WINDOWS).map(([tag, window]) => [tag, window === "native" ? LITEROUTER_NATIVE : liteRouterBudget(window)]),
    ),
  },
  [NANOGPT_PROVIDER_ID]: {
    ...Object.fromEntries(
      ["speed", "fast", "throughput", "nitro", "latency", "price", "cheap", "floor", "tools", "caching", "cache", "cached"].map((tag) => [
        tag,
        NANOGPT_ROUTING,
      ]),
    ),
    online: { kind: "same-model", cite: `${NANOGPT_SUFFIXES}: web search, billed per search` },
    thinking: {
      kind: "overlay",
      row: {
        generation: { reasoning: { enabled: true, defaultEnabled: true } },
        evidence: { dated: "2026-12-13", cite: "docs/law/nanogpt-api-surface.md, reasoning: a `:thinking` id reasons without being asked" },
      },
    },
    memory: NANOGPT_UNSTATED,
    redaction: NANOGPT_UNSTATED,
    "reasoning-exclude": NANOGPT_UNSTATED,
  },
} satisfies Readonly<Record<BuiltinProviderId, Readonly<Record<string, ServingTag>> | null>>;

// Each overlay parsed once at load through the row schema, as a row module is: a malformed one is a boot failure.
const OVERLAYS: Readonly<Record<string, CapabilityOverride>> = Object.fromEntries(
  Object.entries(SERVING_TAGS).flatMap(([provider, tags]: [string, Readonly<Record<string, ServingTag>> | null]) =>
    Object.entries(tags ?? {}).flatMap(([tag, entry]) =>
      entry.kind === "overlay" ? [[`${provider}${TAG_SEPARATOR}${tag}`, capabilityOverrideSchema.parse(entry.row)] as const] : [],
    ),
  ),
);

/** A model key served under a router's tag: the base model's key, the tag, and what the router's table says the tag
 *  does, `undefined` for a tag it does not name. */
export interface Serving {
  readonly base: ModelId;
  readonly tag: string;
  readonly kind: ServingTag["kind"] | undefined;
}

/** The serving tag `key` carries on `provider`, or `undefined` when the id has none or the provider takes none. */
export function servingOf(key: ModelId, provider: ProviderId): Serving | undefined {
  const tags: Readonly<Record<string, ServingTag>> | null | undefined = readOwnKey(SERVING_TAGS, provider);
  const at = key.indexOf(TAG_SEPARATOR);
  if (tags === undefined || tags === null || at <= 0) {
    return undefined;
  }
  const tag = key.slice(at + TAG_SEPARATOR.length).toLowerCase();
  return { base: modelIdSchema.parse(key.slice(0, at)), tag, kind: readOwnKey(tags, tag)?.kind };
}

/** The base model's key a table id row reads for `serving`: only a tag that serves the base model reaches it. */
export function servedBase(serving: Serving | undefined): ModelId | undefined {
  return serving?.kind === "same-model" || serving?.kind === "overlay" ? serving.base : undefined;
}

/** The row an overlay tag states over `base`, the base model's matched rows, or none. A window the overlay states never
 *  exceeds the window those rows state: a budget variant serves at most the model's native window. */
export function overlayRows(key: ModelId, provider: ProviderId, base: readonly CapabilityOverride[]): readonly CapabilityOverride[] {
  const serving = servingOf(key, provider);
  const row = serving?.kind === "overlay" ? readOwnKey(OVERLAYS, `${provider}${TAG_SEPARATOR}${serving.tag}`) : undefined;
  if (row === undefined) {
    return [];
  }
  const budget = row.generation?.context?.window;
  const native = base.findLast((stated) => stated.generation?.context?.window !== undefined)?.generation?.context?.window;
  if (budget === undefined || native === undefined || budget <= native) {
    return [row];
  }
  return [{ ...row, generation: { ...row.generation, context: { ...row.generation?.context, window: native } } }];
}
