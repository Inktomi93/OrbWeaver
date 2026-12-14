// The curated capability rows — DATA (`*.ts` row modules in ONE schema, `capabilityOverrideSchema`, checked
// at `tsc` through `satisfies` and parsed once at module load through `capabilityOverrideSchema`, the schema the curated and measured row modules and the serving-tag overlays parse through).
// The compiler + matcher are shared with the measured tier (`../rows.ts` — the one place a row's `match.model`
// regex is compiled). A row matches by model regex or id list, optionally narrowed
// by provider / wire / api, because a live cell can be a function of (id × wire-shape), not of id alone. ALL matching
// rows apply, in file order — a later row refines an earlier one — so a family row followed by a version row composes.
//
// A closed set of model ids is a key per model in its vendor's table under `../models/`; a family is a row edit. A
// malformed row is a boot failure, never a runtime one.

import type { CapabilityOverride, CatalogUnlisted, Modality, ProviderId, TokenPricing } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { modelKeyOf } from "#identity";
import type { CompiledRow, RowQuery } from "#src/contract/capability.ts";
import { compileRows, matchingRows } from "../rows.ts";
import { overlayRows } from "../serving-tags.ts";
import { anthropicFamilySamplerRows, anthropicRows } from "./anthropic.ts";
import { deepseekRows } from "./deepseek.ts";
import { embeddersRows } from "./embedders.ts";
import { googleRows } from "./google.ts";
import { hostedRouterRows } from "./hosted-routers.ts";
import { localLightExecutionRows, localLightRows } from "./local-light.ts";
import { customEndpointRows, localServerRows } from "./local-servers.ts";
import { metaRows } from "./meta.ts";
import { mistralRows } from "./mistral.ts";
import { openWeightRows } from "./open-weights.ts";
import { openaiRows } from "./openai.ts";
import { qwenRows } from "./qwen.ts";
import { xaiRows } from "./xai.ts";

// File order is composition order: family-wide rows first, then version rows, then wire-specific rows.
// `tests/inference/capability/sources/curated/curated-id-rows.int.test.ts` fails when a row or row file moves in that order.
// A family's fail-closed sampler set, which also bounds a router's list for an id no model-table row names.
const FAMILY_SAMPLERS: readonly CompiledRow[] = compileRows("curated/anthropic.ts", anthropicFamilySamplerRows);

const CURATED: readonly CompiledRow[] = [
  // A Custom endpoint's default sampler set: first, so any family row that states a set replaces it.
  ...compileRows("curated/local-servers.ts", customEndpointRows),
  // A hosted router's documented sampler set, first for the same reason.
  ...compileRows("curated/hosted-routers.ts", hostedRouterRows),
  ...FAMILY_SAMPLERS,
  ...compileRows("curated/anthropic.ts", anthropicRows),
  ...compileRows("curated/openai.ts", openaiRows),
  ...compileRows("curated/google.ts", googleRows),
  ...compileRows("curated/qwen.ts", qwenRows),
  ...compileRows("curated/meta.ts", metaRows),
  ...compileRows("curated/deepseek.ts", deepseekRows),
  ...compileRows("curated/mistral.ts", mistralRows),
  ...compileRows("curated/xai.ts", xaiRows),
  ...compileRows("curated/open-weights.ts", openWeightRows),
  ...compileRows("curated/local-light.ts", localLightExecutionRows),
  ...compileRows("curated/local-light.ts", localLightRows),
  ...compileRows("curated/embedders.ts", embeddersRows),
  // The local servers' sampler sets are a fact of the server, not the model: they compose last so they win.
  ...compileRows("curated/local-servers.ts", localServerRows),
];

/** Every curated row that matches, in composition order, then the row a router's overlay tag states over them. Empty ⇒
 *  nothing curated for this model. */
export function curatedRows(query: RowQuery): readonly CapabilityOverride[] {
  const rows = matchingRows(CURATED, query);
  return [...rows, ...overlayRows(modelKeyOf(query.model), query.route.provider, rows)];
}

/** The family sampler rows that match, in composition order: what bounds a router's list for an id no model-table row
 *  names. */
export function curatedFamilySamplers(query: RowQuery): readonly CapabilityOverride[] {
  return matchingRows(FAMILY_SAMPLERS, query);
}

/** The curated KIND for a model id, when any matching row states one (the `kindOf` fallback). The LAST row
 *  that states one wins, as every field does: a later row refines an earlier one, so a model row (a Qwen embedder)
 *  overrides its family row (Qwen, generation). */
export function curatedKind(query: RowQuery): CapabilityOverride["kind"] | undefined {
  return curatedRows(query).findLast((row) => row.kind !== undefined)?.kind;
}

/** The output modalities a model's matching curated rows state, the last row that states them winning, as for
 *  {@link curatedKind}; `undefined` when no row states them. A model list reads them to say what a listed model answers
 *  with where the list itself does not. */
export function curatedOutputModalities(query: RowQuery): readonly Modality[] | undefined {
  return curatedRows(query).findLast((row) => row.generation?.output?.modalities !== undefined)?.generation?.output?.modalities;
}

/** Why no list carries this (model × route), when a curated row says so: the last row that states it wins. */
export function curatedUnlisted(query: RowQuery): CatalogUnlisted | undefined {
  return curatedRows(query).findLast((row) => row.catalog?.unlisted !== undefined)?.catalog?.unlisted;
}

/** The price a (model × route)'s matching curated rows state, prompt-length steps included. The last row that states
 *  one wins whole: a price is one fact, never merged field by field across rows. */
export function curatedPricing(rows: readonly CapabilityOverride[]): TokenPricing | undefined {
  return rows.findLast((row) => row.features?.pricing !== undefined)?.features?.pricing;
}

/** Every curated id list flattened — the builtin catalog for a `catalog: "builtin"` provider. */
export function curatedIdsFor(providerId: ProviderId): readonly ModelId[] {
  const ids = new Set<ModelId>();
  for (const compiled of CURATED) {
    // The row's own spellings, not the folded keys the matcher holds: a catalog lists the id a request sends.
    if (compiled.row.match?.provider === providerId) {
      for (const id of compiled.row.match.ids ?? []) {
        ids.add(id);
      }
    }
  }
  return [...ids];
}
