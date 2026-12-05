// The SIBLING-ROUTE tier: what the persisted OpenRouter catalog states about a model, offered to a route that is not
// OpenRouter's, ranked below `curated` so a vendor cite or the route's own statement always wins (decision 8 of the
// model-facts plan). Generation-only and whitelisted (decision 6), because an embedding or rerank leaf is hashed into a
// persisted generation id and a copied value would move a live vector space. Nothing is copied onto an `auth: endpoint`
// row: its own server is the truth about the window it serves and the input it takes. The whitelist, onto any other row:
//   • the model's context window, from the row's model-level `context_length`, never a served window;
//   • the input modalities;
//   • never an output cap: the catalog's only cap is its `top_provider`'s, a router upstream's figure, not the model's;
//   • never a maximum input: the catalog states no model-level one.
// A value the catalog states under this exact model name is stated; one it states only under the model's key (a dated
// or dashed spelling of the same generation) is estimated.

import type { AttemptCite, ModelCatalogEntry } from "@orb/contracts/inference";
import { generationInputOf, parseModalities } from "@orb/contracts/inference";
import type { LookupText, ModelId } from "@orb/kit/ids";
import { findSiblingModel } from "#identity";
import type { GenerationPatch, Stated } from "#src/contract/capability.ts";

/** Where every sibling-route statement can be checked: the OpenRouter models API the persisted snapshot is read from. */
export const SIBLING_ROUTE_CITE = {
  cite: "https://openrouter.ai/api/v1/models: the model's row, its context_length and architecture.input_modalities",
} as const satisfies AttemptCite;

/** Whether the row the stage writes onto answers for its own server (`auth: endpoint`). */
export interface SiblingTarget {
  readonly endpointRow: boolean;
}

/** The catalog rows that state a model's own facts: generation rows that are not an alias of another id. */
function modelRows(catalog: readonly ModelCatalogEntry[]): readonly ModelCatalogEntry[] {
  return catalog.filter((entry) => (entry.kind === undefined || entry.kind === "generation") && entry.aliasOf === undefined);
}

/** The sibling-route patch for `model`, or `undefined` when the catalog states nothing the whitelist takes. */
export function siblingFromOpenRouter(
  catalog: readonly ModelCatalogEntry[],
  model: LookupText<ModelId>,
  target: SiblingTarget,
): Stated<GenerationPatch> | undefined {
  // An own-server row's window and input are whatever that deployment serves, which no router states.
  const match = target.endpointRow ? undefined : findSiblingModel(modelRows(catalog), model);
  if (match === undefined) {
    return;
  }
  const { row, exact } = match;
  const input = generationInputOf(parseModalities(row.inputModalities).modalities);
  const patch: GenerationPatch = {
    ...(row.contextLength === null ? {} : { context: { window: row.contextLength } }),
    ...(input.length === 0 ? {} : { input }),
  };
  if (Object.keys(patch).length === 0) {
    return;
  }
  // A row read under the model's key rather than its exact name states every leaf it copies as a guess.
  return { patch, guesses: exact ? [] : [{ keys: ["context", "window"] }, { keys: ["input"] }] };
}
