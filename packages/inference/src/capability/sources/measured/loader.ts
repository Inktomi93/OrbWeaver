// The MEASURED tier's loader: a dated probe receipt with its script named. It outranks the catalog's advertisement and
// the curated rows, and yields only to a connection's own `declared` block. Rows match exactly like the curated tier
// (`packages/inference/src/capability/sources/rows.ts`: model regex or id list, narrowed by provider, wire and api), so a
// measurement is per model and per route, never per family. Files are grouped by the ROUTE the probe ran on:
// `openrouter.ts`, `nanogpt.ts` and `literouter.ts` are measured THROUGH that router (any family), `anthropic.ts` and
// `google.ts` on the vendor's direct wire, `local-servers.ts` on a local server (vLLM, llama.cpp, ...).

import type { CapabilityOverride } from "@orb/contracts/inference";
import { capabilityOverrideSchema } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { modelKeyOf } from "#identity";
import type { CompiledRow, RowQuery } from "#src/contract/capability.ts";
import { compileRows, matchingRows } from "../rows.ts";
import { overlayRows } from "../serving-tags.ts";
import { measuredAnthropicRows } from "./anthropic.ts";
import { measuredGoogleRows } from "./google.ts";
import { measuredLiteRouterRows } from "./literouter.ts";
import { measuredLocalServerRows } from "./local-servers.ts";
import { measuredNanoGptRows } from "./nanogpt.ts";
import { measuredOpenRouterRows } from "./openrouter.ts";

const EVIDENCE_FIELD = "evidence";

const MEASURED: readonly CompiledRow[] = [
  ...compileRows("measured/anthropic.ts", measuredAnthropicRows),
  ...compileRows("measured/google.ts", measuredGoogleRows),
  ...compileRows("measured/openrouter.ts", measuredOpenRouterRows),
  ...compileRows("measured/nanogpt.ts", measuredNanoGptRows),
  ...compileRows("measured/literouter.ts", measuredLiteRouterRows),
  ...compileRows("measured/local-servers.ts", measuredLocalServerRows),
];

/** Every dated measurement that matches this (model × route), in file order. Empty ⇒ nothing measured. Under a serving
 *  tag that overlays its base model, a measurement of the base states nothing about the cells the overlay changes, so
 *  those cells leave every measured row and the overlay's statement holds. */
export function measuredRows(query: RowQuery): readonly CapabilityOverride[] {
  const rows = matchingRows(MEASURED, query);
  const [overlay] = overlayRows(modelKeyOf(query.model), query.route.provider, []);
  return overlay === undefined ? rows : rows.map((row) => capabilityOverrideSchema.parse(withoutCells(row, overlay)));
}

// `row` without each leaf `overlay` states. The cells an overlay states sit in per-cell blocks (`LEAF_GRANULARITY`), so a
// leaf leaves alone and its siblings stay measured. A row's own evidence is never a cell.
function withoutCells(row: Readonly<Record<string, unknown>>, overlay: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).flatMap(([cell, measured]) => {
      const stated = overlay[cell];
      if (stated === undefined || cell === EVIDENCE_FIELD) {
        return [[cell, measured]];
      }
      return isPlainObject(measured) && isPlainObject(stated) ? [[cell, withoutCells(measured, stated)]] : [];
    }),
  );
}
