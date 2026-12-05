// The connection editor's FACT-ROW model — the ONE grammar both Advanced blocks render through (inference
// program §5.3a · the step-3b mock `editor.html` Board B): `declared` ("What this server accepts") and
// `features` ("Endpoint quirks") are different schemas with the same reading job, so they get one row shape,
// one source-line derivation and one per-field Override write path. Apart from
// `connection-editor-model.ts`: that file keeps the tier-level reads (the
// verdict, the badge rail, the extras rows, the admission predicate), this one keeps the grammar and the
// quirk rows, and `connection-capability-fact-model.ts` keeps the capability rows.
//
// THE SOURCE LINE IS DERIVED, NEVER ASSERTED, and the two blocks are honest to DIFFERENT depths — stated
// here because the mock is not:
//   • QUIRKS are fully derivable. `ProviderDef.features` rides to the client on
//     `connection.providersAvailable`, `foldFeatures`/`WIRE_DEFAULT_FEATURES` are isomorphic
//     (`@orb/contracts/inference/features.ts`), and the row's own override is `declared.features`. So a quirk
//     row states its true resolved value, its true layer, and — when overridden — the exact value it replaced.
//   • CAPABILITY rows are NOT. `connection.capabilities` returns the FOLDED descriptor plus a `baseline` (the
//     same fold without the row's `declared`), and no per-field provenance; the synthesis is node-only. The
//     mock's "reported by the server" / "measured on the first turn" strings are MOCK INVENTION, so they are
//     NOT rendered: a fabricated number is the worst thing a diagnostics surface can carry. A row says only
//     what is true: the value, "assumed" where the fold marks the value as a floor guess, and the replaced
//     value from `baseline` when the row is overridden.
//
// A LEAF THE FOLD DOES NOT STATE STILL RENDERS when it can be declared on its own (`unset`): a local model
// with no stated tool calls must be able to say "this server takes tools", and a missing row cannot be
// overridden. Composite leaves whose schema needs a sibling (`sleep`, `pricing`, `embedBatch`) render only
// when stated, because a lone half would not parse at the verb.

import type { DeclaredCapability, EndpointFeatures, ProviderId } from "@orb/contracts/inference";
import { foldFeatures } from "@orb/contracts/inference";
import { isPrimitive } from "@orb/kit/guards";
import { omitKey } from "@orb/kit/objects";
import { parseCount } from "@orb/kit/strings";
import type { BooleanLabels, FactLeaf, FactRow } from "#lib";
import { ENDPOINT_FEATURE_LEAVES_BY_FIELD, grouped as formatGrouped, tokens as formatTokens } from "#lib";
import { pricingSiblings } from "./connection-pricing.ts";
import { FACT_COUNT_INVALID, FACT_NUMBER_INVALID, FACT_POSITIVE_INVALID, FACT_WHOLE_INVALID, factMaximumLabel, factMinimumLabel } from "./credentials-names.ts";

export type { BooleanLabels, FactChoice, FactLeaf, FactRow } from "#lib";

export const grouped = formatGrouped;
export const tokens = formatTokens;

// ── the Advanced tier: ONE fact-row grammar for both blocks ────────────────────────────────────────────

/** The refusal for a typed number outside its fact's bounds, else `null`. */
export function boundRefusal(edit: FactRow["edit"], raw: string): string | null {
  if (edit.kind !== "number" || raw.trim() === "") {
    return null;
  }
  const value = numberOf(edit, raw);
  if (value === undefined || (edit.whole === true && !Number.isInteger(value)) || (edit.positive === true && value <= 0)) {
    return invalidNumberText(edit);
  }
  const below = edit.min !== undefined && value < edit.min.value ? factMinimumLabel(edit.min.reads) : null;
  return below ?? (edit.max !== undefined && value > edit.max.value ? factMaximumLabel(edit.max.reads) : null);
}

/** A number fact's typed value: a count reads the forms people type, any other number reads as written. Text that is no
 *  finite number reads as `undefined`, never `NaN`, so no caller can save it. */
function numberOf(edit: Extract<FactRow["edit"], { kind: "number" }>, raw: string): number | undefined {
  if (edit.count === true) {
    return parseCount(raw);
  }
  const typed = Number(raw.trim());
  return Number.isFinite(typed) ? typed : undefined;
}

/** What a refused number says it needs to be, by what the fact accepts. */
function invalidNumberText(edit: Extract<FactRow["edit"], { kind: "number" }>): string {
  if (edit.count === true) {
    return FACT_COUNT_INVALID;
  }
  if (edit.whole === true) {
    return FACT_WHOLE_INVALID;
  }
  return edit.positive === true ? FACT_POSITIVE_INVALID : FACT_NUMBER_INVALID;
}

/** The plain reading of a boolean fact, for a leaf that states no labels of its own. */
export const PLAIN_BOOLEAN_LABELS: BooleanLabels = { yes: "yes", no: "no" };

export const NOT_STATED = "not stated";

export function readPath(root: unknown, path: string): unknown {
  let cursor: unknown = root;
  for (const segment of path.split(".")) {
    if (typeof cursor !== "object" || cursor === null) {
      return;
    }
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
}

/** A path segment that addresses a member of a stated list, such as the first prompt-length price step. */
const LIST_INDEX = /^\d+$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Immutably set one dotted path, minting the intermediate objects it needs. */
function writePath(root: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const written = setIn(root, path.split("."), value);
  return isRecord(written) ? written : root;
}

/** The member of a record or list a path segment names, or `undefined` when the node holds neither. */
function memberOf(node: unknown, segment: string): unknown {
  if (Array.isArray(node)) {
    return node[Number(segment)];
  }
  return isRecord(node) ? node[segment] : undefined;
}

function setIn(root: unknown, segments: readonly string[], value: unknown): unknown {
  const [head, ...rest] = segments;
  if (head === undefined) {
    return root;
  }
  const held = memberOf(root, head);
  const child = rest.length === 0 ? value : setIn(held, rest, value);
  if (LIST_INDEX.test(head)) {
    const list = Array.isArray(root) ? [...root] : [];
    list[Number(head)] = child;
    return list;
  }
  return { ...(isRecord(root) ? root : {}), [head]: child };
}

/** What `node` holds once the path is dropped, or `undefined` when nothing is left of it. A path that names nothing
 *  leaves the node as it was. */
function pruned(node: unknown, segments: readonly string[]): unknown {
  const [head, ...rest] = segments;
  if (head === undefined) {
    return undefined;
  }
  if (Array.isArray(node)) {
    const index = LIST_INDEX.test(head) ? Number(head) : -1;
    if (index < 0 || index >= node.length) {
      return node;
    }
    const kept = node.flatMap((member: unknown, position) => {
      const left = position === index ? pruned(member, rest) : member;
      return left === undefined ? [] : [left];
    });
    return kept.length === 0 ? undefined : kept;
  }
  if (!(isRecord(node) && head in node)) {
    return node;
  }
  const left = pruned(node[head], rest);
  if (left === undefined) {
    const remaining = omitKey(node, head);
    return Object.keys(remaining).length === 0 ? undefined : remaining;
  }
  return { ...node, [head]: left };
}

/** Immutably drop one dotted path, PRUNING every ancestor the drop empties — an override that leaves
 *  `{ generation: { context: {} } }` behind still counts as a stated field to the badge and to the server. */
function erasePath(root: Record<string, unknown>, path: string): Record<string, unknown> {
  const left = pruned(root, path.split("."));
  return isRecord(left) ? left : {};
}

const SET_DRAFT_SEPARATOR = ",";

/** The members a set fact's draft names. An empty draft names none. */
export function setSelection(draft: string): string[] {
  return draft === "" ? [] : draft.split(SET_DRAFT_SEPARATOR);
}

/** A set fact's draft for the members chosen, always in the fact's own member order so equal choices spell one draft. */
export function setDraftOf(edit: Extract<FactRow["edit"], { kind: "set" }>, chosen: readonly string[]): string {
  return edit.members
    .filter((member) => chosen.includes(member.value))
    .map((member) => member.value)
    .join(SET_DRAFT_SEPARATOR);
}

/** The raw value an Override control's text produces, by control kind. */
export function parseFactValue(edit: FactRow["edit"], raw: string): unknown {
  if (edit.kind === "number") {
    return numberOf(edit, raw);
  }
  if (edit.kind === "set") {
    return setSelection(raw);
  }
  if (edit.kind === "boolean") {
    return raw === "true";
  }
  if (edit.kind === "list") {
    return raw
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");
  }
  if (edit.kind === "choice") {
    return edit.choices.find((choice) => choice.label === raw)?.writes;
  }
  return raw.trim();
}

function factValueText(value: unknown): string {
  return isPrimitive(value) ? String(value) : JSON.stringify(value);
}

/** The seed of a leaf the fold states nothing for: a boolean and a switch seed "no", an enum its first option. */
function unstatedDraft(edit: FactRow["edit"]): string {
  if (edit.kind === "boolean" || edit.kind === "switch") {
    return "false";
  }
  return edit.kind === "enum" ? (edit.options[0] ?? "") : "";
}

/** The control's seed for a resolved value — the inverse of {@link parseFactValue}. An unstated leaf seeds the
 *  control's first choice (a boolean seeds "no", the cautious answer) or an empty field, and a set leaf seeds nothing
 *  chosen. */
export function draftOf(edit: FactRow["edit"], value: unknown): string {
  if (edit.kind === "choice") {
    return (value === undefined ? edit.choices[0] : edit.choices.find((choice) => choice.matches(value)))?.label ?? "";
  }
  if (edit.kind === "set") {
    return Array.isArray(value)
      ? setDraftOf(
          edit,
          value.map((member) => String(member)),
        )
      : "";
  }
  if (value === undefined) {
    return unstatedDraft(edit);
  }
  if (edit.kind === "switch") {
    return value === edit.on ? "true" : "false";
  }
  if (edit.kind === "list") {
    return Array.isArray(value) ? value.map((part) => String(part)).join(", ") : "";
  }
  return factValueText(value);
}

/** How a raw leaf value READS when the leaf states no formatter of its own. */
function readValue(edit: FactRow["edit"], value: unknown): string {
  if (edit.kind === "switch") {
    return value === edit.on ? edit.labels.yes : edit.labels.no;
  }
  if (edit.kind === "boolean") {
    const labels = edit.labels ?? PLAIN_BOOLEAN_LABELS;
    return value === true ? labels.yes : labels.no;
  }
  if (edit.kind === "list") {
    return Array.isArray(value) ? value.map((part) => String(part)).join(", ") : "";
  }
  if (edit.kind === "choice") {
    return edit.choices.find((choice) => choice.matches(value))?.label ?? String(value);
  }
  return factValueText(value);
}

export function formatLeaf(leaf: FactLeaf, value: unknown): string {
  return leaf.format === undefined ? readValue(leaf.edit, value) : leaf.format(value);
}

/** Write ONE fact override into the row's `declared` block (the patch `connection.update` takes). */
export function withDeclaredOverride(declared: DeclaredCapability | null, row: FactRow, value: unknown): DeclaredCapability {
  let next: Record<string, unknown> = { ...(declared ?? {}) };
  for (const [siblingPath, siblingValue] of Object.entries(row.siblings)) {
    next = writePath(next, siblingPath, siblingValue);
  }
  return writePath(next, row.path, value);
}

/** Drop ONE fact override; `null` once the block states nothing at all (the column's "nothing declared"). */
export function withoutDeclaredOverride(declared: DeclaredCapability | null, row: FactRow): DeclaredCapability | null {
  if (declared === null) {
    return null;
  }
  let next = erasePath({ ...declared }, row.path);
  for (const siblingPath of Object.keys(row.siblings)) {
    // A sibling only exists because the leaf needed it; it goes with the leaf.
    next = erasePath(next, siblingPath);
  }
  return Object.keys(next).length === 0 ? null : next;
}

/** The layer a resolved value came from, named the way a reader can act on. */
function layerSource(providerLabel: string, fromProvider: boolean): string {
  return fromProvider ? `from the ${providerLabel} provider row` : "the default for this kind of server";
}

/** The row for a declarable leaf the fold states nothing for: its absence reading, and an Override that opens
 *  on the control's first choice. Never overridden — a declared leaf has a value. */
export function unsetRow(path: string, leaf: FactLeaf, value: string, source: string): FactRow {
  return { path, name: leaf.name, value, source, overridden: false, edit: leaf.edit, draft: draftOf(leaf.edit, undefined), siblings: {}, ...needsOf(leaf) };
}

function needsOf(leaf: FactLeaf): Pick<FactRow, "needs"> {
  return leaf.needs === undefined ? {} : { needs: leaf.needs };
}

/** An overridden row's source line — it restates the value it REPLACED whenever that value is knowable, so
 *  the thing you overrode is never hidden by the override (§5.3a). `replaced === undefined` means this client
 *  cannot know it (see the header); the line then says so instead of inventing one. */
function overrideSource(providerLabel: string, fromProvider: boolean, replaced: string | undefined): string {
  if (replaced === undefined) {
    return "your override";
  }
  return fromProvider ? `your override: the ${providerLabel} provider row says ${replaced}` : `your override: the default is ${replaced}`;
}

// ── "Endpoint quirks" (= `features`) ───────────────────────────────────────────────────────────────────

/** The quirk leaves a connection edits: the shared table less the facts of the provider row alone. */
const QUIRK_LEAVES: readonly FactLeaf[] = Object.values(ENDPOINT_FEATURE_LEAVES_BY_FIELD)
  .flat()
  .filter((leaf) => leaf.rowOnly !== true);

function unstatedQuirkRow(leaf: FactLeaf, folded: EndpointFeatures, servedAs: ProviderId, showUnset: boolean): FactRow | undefined {
  if (leaf.unset === undefined || leaf.offeredWhen?.(servedAs) === false) {
    return;
  }
  if (leaf.path.startsWith("pricing.") ? folded.pricing === undefined : !showUnset) {
    return;
  }
  return unsetRow(`features.${leaf.path}`, leaf, leaf.unset, "nothing sets it for this kind of server");
}

/** The provider side of a quirk read. */
export interface QuirkProvider {
  /** The rows the connection reads, the registered row first and the detected server's after, folded the way the resolver
   *  folds them (`behavedFeatures`). */
  readonly layers: readonly (EndpointFeatures | undefined)[];
  readonly label: string;
  /** The id of the row the connection is served as: the detected row's when the registered row detects, else its own. */
  readonly servedAs: ProviderId;
  /** An own-server row lists the quirks nothing sets too, so they can be declared. */
  readonly ownServer: boolean;
}

/** "Endpoint quirks" — one row per FOLDED leaf, with the layer it came from and, when the row overrides it,
 *  the value it replaced. Fully derivable: every layer is in the client's hands. `showUnset` adds the
 *  declarable leaves nothing sets — an own-server row is fully user-declared (Tier-3b §10.10), a hosted
 *  provider's quirks are its row's. */
export function quirkFactRows(provider: QuirkProvider, declaredFeatures: EndpointFeatures | undefined): readonly FactRow[] {
  const { layers, label: providerLabel, servedAs, ownServer: showUnset } = provider;
  const base = foldFeatures(...layers);
  const folded = foldFeatures(...layers, declaredFeatures);
  const rows: FactRow[] = [];
  for (const leaf of QUIRK_LEAVES) {
    // Declaring one optional cache rate still needs the two required base rates at the write boundary.
    const siblings = pricingSiblings(leaf.path, folded, declaredFeatures);
    const value = readPath(folded, leaf.path);
    if (value === undefined) {
      const unstated = unstatedQuirkRow(leaf, folded, servedAs, showUnset);
      if (unstated !== undefined) {
        rows.push({ ...unstated, siblings });
      }
      continue;
    }
    const fromProvider = layers.some((layer) => readPath(layer, leaf.path) !== undefined);
    const overridden = readPath(declaredFeatures, leaf.path) !== undefined;
    const replaced = readPath(base, leaf.path);
    rows.push({
      path: `features.${leaf.path}`,
      name: leaf.name,
      value: formatLeaf(leaf, value),
      source: overridden
        ? overrideSource(providerLabel, fromProvider, replaced === undefined ? undefined : formatLeaf(leaf, replaced))
        : layerSource(providerLabel, fromProvider),
      overridden,
      edit: leaf.edit,
      draft: draftOf(leaf.edit, value),
      siblings,
      ...needsOf(leaf),
    });
  }
  return rows;
}
