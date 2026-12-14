// The ONE row compiler + matcher the curated AND measured tiers share. A capability row (`capabilityOverrideSchema`)
// names its subjects by `match` — a model-id regex source OR an explicit id list, both read against the model key
// (`packages/inference/src/identity/model-key.ts`), optionally narrowed by route-key members (`packages/inference/src/identity/route-key.ts`) — because two live cells are functions of (id × wire-shape), not of id alone. Rows are
// parsed at load through `capabilityOverrideSchema`, the schema the curated and measured row modules and the serving-tag overlays parse through (a malformed row is a boot failure, never
// a runtime one) and matched in FILE ORDER (a later row refines an earlier one). This file is the only place a
// row's `match.model` regex is compiled; both tiers match per model,
// never per family, or a per-model measurement is unrepresentable.

import type { BuiltinProviderId, CapabilityOverride, CapabilityOverrideInput } from "@orb/contracts/inference";
import { capabilityOverrideSchema } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { z } from "zod";
import { modelKeyOf, routeMatches } from "#identity";
import type { CompiledRow, RowQuery } from "#src/contract/capability.ts";
import type { ModelTableId } from "./models/ids.ts";
import { servedBase, servingOf } from "./serving-tags.ts";

type WithBuiltinProvider<Match> = Match extends unknown ? Omit<Match, "provider"> & { readonly provider?: BuiltinProviderId } : never;
type WithTableIds<Match> = Match extends { readonly ids: readonly string[] } ? Omit<Match, "ids"> & { readonly ids: readonly ModelTableId[] } : Match;

/** The authoring shape of a curated or measured row: `CapabilityOverrideInput` with `match.provider` narrowed to a shipped
 *  row's id, so a misspelt provider fails `tsc` where a plain string would parse and match nothing, and `match.ids` narrowed
 *  to ids read from a model table (`./models/ids.ts`). A connection's declared block keeps the open shape,
 *  because its provider need not be shipped. */
export type ShippedRowInput = Omit<CapabilityOverrideInput, "match"> & {
  readonly match?: WithTableIds<WithBuiltinProvider<NonNullable<CapabilityOverrideInput["match"]>>>;
};

const rowsSchema = z.array(capabilityOverrideSchema);

/** Parse + compile one row module. `file` names the module in the boot-failure message. */
export function compileRows(file: string, raw: unknown): readonly CompiledRow[] {
  const parsed = rowsSchema.safeParse(raw);
  if (!parsed.success) {
    // `z.prettifyError` rather than a hand-flattened `issues` join: this is a BOOT failure an operator reads,
    // and prettify carries the path that names the offending row and field.
    throw new Error(`${file} is malformed:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data.map((row) => ({
    row,
    model: row.match?.model !== undefined ? new RegExp(row.match.model, "i") : null,
    ids: row.match?.ids !== undefined ? new Set(row.match.ids.map((id) => modelKeyOf(id).toLowerCase())) : null,
  }));
}

function rowMatches(compiled: CompiledRow, key: ModelId, base: ModelId | undefined, query: RowQuery): boolean {
  const match = compiled.row.match;
  if (match === undefined) {
    return false;
  }
  if (compiled.model !== null && !compiled.model.test(key)) {
    return false;
  }
  // A table id row also reaches the base model under a router tag that serves it (`./serving-tags.ts`).
  if (compiled.ids !== null && !compiled.ids.has(key.toLowerCase()) && (base === undefined || !compiled.ids.has(base.toLowerCase()))) {
    return false;
  }
  return routeMatches(match, query.route);
}

/** Every row that matches, in composition order. Empty ⇒ nothing stated for this (model × route). A row's model
 *  pattern is tested against the model KEY, so a dated, dashed or dotted spelling reads its generation's rows. */
export function matchingRows(compiled: readonly CompiledRow[], query: RowQuery): readonly CapabilityOverride[] {
  const key = modelKeyOf(query.model);
  const base = servedBase(servingOf(key, query.route.provider));
  return compiled.filter((candidate) => rowMatches(candidate, key, base, query)).map((candidate) => candidate.row);
}
