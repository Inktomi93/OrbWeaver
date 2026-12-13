// The stored state of a Custom connection after the backfill that moved the old `custom-openai` row's baked values onto
// the connection's own declaration. A connection made before the row stopped baking them relied on them, so the backfill
// states each on the connection where it does not already: the server's image route and error spelling, the thinking
// switch on every route, and the vLLM sampler set as declared sampling. A connection that states its own routes is new
// and is left as written. The migration that does this in SQL is the production counterpart; this function is its oracle
// and the fixtures' way to describe such a connection.

import type { DeclaredCapability, DeclaredRoute, DeclaredRouteKey } from "@orb/contracts/inference";
import { builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, declaredRouteKeysOf, sameDeclaredRoute, THINKING_OFF_SPELLING } from "@orb/contracts/inference";

const CUSTOM_ROW = CUSTOM_OPENAI_PROVIDER_ID;

/** The vLLM chat sampler set the row's curated sampling offered every Custom connection, with its spans. */
const BAKED_SAMPLING = {
  temperature: { min: 0, max: 2 },
  topP: { min: 0.01, max: 1 },
  topK: { min: 0, max: 200 },
  minP: { min: 0, max: 1 },
  repetitionPenalty: { min: 0.01, max: 2 },
  frequencyPenalty: { min: -2, max: 2 },
  presencePenalty: { min: -2, max: 2 },
  seed: true,
  stop: true,
  logitBias: true,
} as const;

function routeKeys(): readonly DeclaredRouteKey[] {
  const row = builtinProvider(CUSTOM_ROW);
  if (row === undefined) {
    throw new Error(`the built-in rows hold no ${CUSTOM_ROW} row`);
  }
  return declaredRouteKeysOf(row);
}

/** `declared` with the old Custom row's baked values stated where the connection states none of its own. */
export function backfillCustomBake(declared: DeclaredCapability | null): DeclaredCapability {
  const stored = declared ?? {};
  if (stored.ownRoutes !== undefined) {
    return stored;
  }
  const keys = routeKeys();
  const entries: readonly DeclaredRoute[] = stored.routes ?? [];
  const baked = keys.map((key): DeclaredRoute => {
    const own = entries.find((entry) => sameDeclaredRoute(entry.route, key));
    return { ...own, route: key, features: { thinkingOff: THINKING_OFF_SPELLING.chatTemplateKwargs, ...own?.features } };
  });
  const foreign = entries.filter((entry) => !keys.some((key) => sameDeclaredRoute(entry.route, key)));
  const generates = stored.kind === undefined || stored.kind === "generation";
  return {
    ...stored,
    server: { imageEmbedApi: "vllm-messages", errorSpellings: ["chat-template-roles"], ...stored.server },
    routes: [...baked, ...foreign],
    ...(generates && stored.generation?.sampling === undefined ? { generation: { ...stored.generation, sampling: BAKED_SAMPLING } } : {}),
  };
}
