// The MEASURED tier's loader (§6.2: `measured` = a probe receipt, dated, named script — it outranks the catalog's
// advertisement and the curated rows, and yields only to a connection's own `declared` block). Rows are matched
// exactly like the curated tier (`../rows.ts`: model regex / id list × provider / wire / api), which is what makes
// a per-model, per-route measurement expressible at all — until 2026-09-20 the resolver handed the whole
// anthropic list to every anthropic-family id (`resolve-task.ts` `family === "anthropic" ? MEASURED_ANTHROPIC : []`),
// so a row measured for opus-5 would have hit haiku too. Files are grouped by the ROUTE the probe ran on:
// `openrouter.ts`, `nanogpt.ts` and `literouter.ts` = measured THROUGH that router (any family), `anthropic.ts` and `google.ts` = measured on the vendor's direct wire,
// `local-servers.ts` = measured on a local server (vLLM, llama.cpp, …).

import type { CapabilityOverride } from "@orb/contracts/inference";
import type { CompiledRow, RowQuery } from "#src/contract/capability.ts";
import { compileRows, matchingRows } from "../rows.ts";
import { measuredAnthropicRows } from "./anthropic.ts";
import { measuredGoogleRows } from "./google.ts";
import { measuredLiteRouterRows } from "./literouter.ts";
import { measuredLocalServerRows } from "./local-servers.ts";
import { measuredNanoGptRows } from "./nanogpt.ts";
import { measuredOpenRouterRows } from "./openrouter.ts";

const MEASURED: readonly CompiledRow[] = [
  ...compileRows("measured/anthropic.ts", measuredAnthropicRows),
  ...compileRows("measured/google.ts", measuredGoogleRows),
  ...compileRows("measured/openrouter.ts", measuredOpenRouterRows),
  ...compileRows("measured/nanogpt.ts", measuredNanoGptRows),
  ...compileRows("measured/literouter.ts", measuredLiteRouterRows),
  ...compileRows("measured/local-servers.ts", measuredLocalServerRows),
];

/** Every dated measurement that matches this (model × route), in file order. Empty ⇒ nothing measured. */
export function measuredRows(query: RowQuery): readonly CapabilityOverride[] {
  return matchingRows(MEASURED, query);
}
