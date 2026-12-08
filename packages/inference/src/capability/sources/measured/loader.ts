// The MEASURED tier's loader: a dated probe receipt with its script named. It outranks the catalog's advertisement and
// the curated rows, and yields only to a connection's own `declared` block. Rows match exactly like the curated tier
// (`packages/inference/src/capability/sources/rows.ts`: model regex or id list, narrowed by provider, wire and api), so a
// measurement is per model and per route, never per family. Files are grouped by the ROUTE the probe ran on:
// `openrouter.ts`, `nanogpt.ts` and `literouter.ts` are measured THROUGH that router (any family), `anthropic.ts` and
// `google.ts` on the vendor's direct wire, `local-servers.ts` on a local server (vLLM, llama.cpp, ...).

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
