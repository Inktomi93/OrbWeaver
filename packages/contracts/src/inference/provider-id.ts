// Provider identity is a leaf: pricing/usage provenance needs this parser without importing a provider
// row that itself imports endpoint pricing.
import type { Branded, LookupText } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { z } from "zod";

/** What a plugin row's id starts with: a built-in id is bare, so this prefix keeps the two populations apart. */
export const PLUGIN_PROVIDER_ID_PREFIX = "plugin:";
const PROVIDER_ID = new RegExp(`^(?:[a-z0-9-]+|${PLUGIN_PROVIDER_ID_PREFIX}[a-z0-9-]+/[a-z0-9-]+)$`);
const PLUGIN_PROVIDER_ID = new RegExp(`^${PLUGIN_PROVIDER_ID_PREFIX}([a-z0-9-]+)/[a-z0-9-]+$`);
/** Where a provider row came from: a shipped row, or one an admin or a plugin authored. A capability row can match on
 *  it, because an authored row has no curated row of its own. */
export const PROVIDER_ORIGINS = ["builtin", "authored"] as const;
export type ProviderOrigin = (typeof PROVIDER_ORIGINS)[number];
/** The id of the built-in vLLM row: the one spelling the curated rows, the server detector and the connection editor compare a server against. */
export const VLLM_PROVIDER_ID = "vllm";
/** The id of the built-in OpenRouter row: the provider the boot seeds its env key onto and whose catalog the sweep refreshes. */
export const OPENROUTER_PROVIDER_ID = "openrouter";
/** The id of the built-in LiteRouter row: a router that serves the OpenAI GPT families under their own ids. */
export const LITEROUTER_PROVIDER_ID = "literouter";
/** The id of the built-in NanoGPT row: a router whose curated, measured and catalog rows are scoped to it. */
export const NANOGPT_PROVIDER_ID = "nanogpt";
/** The id of the built-in OpenAI row: the hosted API whose own models, window and pricing the curated rows state. */
export const OPENAI_PROVIDER_ID = "openai";
/** The id of the built-in Custom OpenAI-compatible row: the row a user's own server sits on, which states only the OpenAI standard. */
export const CUSTOM_OPENAI_PROVIDER_ID = "custom-openai";
export type ProviderId = Branded<"ProviderId">;
export const providerIdSchema: z.ZodType<ProviderId, string> = z
  .string()
  .regex(PROVIDER_ID, `a provider id is bare [a-z0-9-]+ (built-in) or ${PLUGIN_PROVIDER_ID_PREFIX}<name>/<id>`)
  .pipe(brandedId("ProviderId"));

export function isPluginProviderId(id: LookupText<ProviderId>): boolean {
  return PLUGIN_PROVIDER_ID.test(id);
}

export function pluginNameOfProviderId(id: LookupText<ProviderId>): string | undefined {
  return PLUGIN_PROVIDER_ID.exec(id)?.[1];
}
