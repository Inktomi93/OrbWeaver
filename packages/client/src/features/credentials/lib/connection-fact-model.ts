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

import type { DeclaredCapability, EndpointFeatures, ProviderId, SamplerEnvelope } from "@orb/contracts/inference";
import {
  BANNED_STRINGS_SPELLINGS,
  EFFORT_SPELLINGS,
  endpointFeaturesSchema,
  foldFeatures,
  IMAGE_ARMS,
  MODEL_INFO_APIS,
  NATIVE_CHAT_APIS,
  OUTPUT_CAP_FIELDS,
  PREFILL_MODES,
  REASONING_BUDGET_FIELDS,
  RESPONSES_REASONING_STREAMS,
  SAMPLER_KNOBS,
  SAMPLER_ORDER_SPELLINGS,
  STRICT_JSON_MODES,
  THINKING_OFF_SPELLINGS,
  TOKENIZE_APIS,
  VLLM_PROVIDER_ID,
} from "@orb/contracts/inference";
import { isPrimitive } from "@orb/kit/guards";
import { omitKey } from "@orb/kit/objects";
import { parseCount } from "@orb/kit/strings";
import { samplerKnobWords } from "#lib";
import { numberEdit } from "./connection-fact-bounds.ts";
import { grouped as formatGrouped, tokens as formatTokens } from "./connection-fact-format.ts";
import type { BooleanLabels, FactLeaf, FactRow } from "./connection-fact-types.ts";
import { pricingFactLeaves, pricingSiblings } from "./connection-pricing.ts";
import {
  ANTISLOP_NEEDS,
  FACT_COUNT_INVALID,
  FACT_NAMES,
  FACT_NUMBER_INVALID,
  FACT_POSITIVE_INVALID,
  FACT_WHOLE_INVALID,
  factMaximumLabel,
  factMinimumLabel,
  SAMPLER_ENVELOPE_NEEDS,
} from "./credentials-names.ts";

export type { BooleanLabels, FactChoice, FactLeaf, FactRow } from "./connection-fact-types.ts";

export const grouped = formatGrouped;
export const tokens = formatTokens;

// ── the Advanced tier: ONE fact-row grammar for both blocks ────────────────────────────────────────────

// The number quirks take their bounds from the schema the server parses `features` with.
const FEATURE_FIELDS = endpointFeaturesSchema.shape;
const CONCURRENCY_FIELDS = FEATURE_FIELDS.concurrency.unwrap().shape;
const EMBED_BATCH_FIELDS = FEATURE_FIELDS.embedBatch.unwrap().shape;

/** The one envelope the switch writes, named so a second envelope never becomes what it writes by tuple position. */
const VLLM_XARGS_ENVELOPE: SamplerEnvelope = "vllm-xargs";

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
const NOT_SET = "not set";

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

/** Immutably set one dotted path, minting the intermediate objects it needs. */
function writePath(root: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const [head, ...rest] = path.split(".");
  if (head === undefined) {
    return root;
  }
  if (rest.length === 0) {
    return { ...root, [head]: value };
  }
  const child = root[head];
  const branch = typeof child === "object" && child !== null && !Array.isArray(child) ? (child as Record<string, unknown>) : {};
  return { ...root, [head]: writePath(branch, rest.join("."), value) };
}

/** Immutably drop one dotted path, PRUNING every ancestor the drop empties — an override that leaves
 *  `{ generation: { context: {} } }` behind still counts as a stated field to the badge and to the server. */
function erasePath(root: Record<string, unknown>, path: string): Record<string, unknown> {
  const [head, ...rest] = path.split(".");
  if (head === undefined || !(head in root)) {
    return root;
  }
  if (rest.length === 0) {
    return omitKey(root, head);
  }
  const child = root[head];
  if (typeof child !== "object" || child === null || Array.isArray(child)) {
    return root;
  }
  const pruned = erasePath(child as Record<string, unknown>, rest.join("."));
  return Object.keys(pruned).length === 0 ? omitKey(root, head) : { ...root, [head]: pruned };
}

/** The raw value an Override control's text produces, by control kind. */
export function parseFactValue(edit: FactRow["edit"], raw: string): unknown {
  if (edit.kind === "number") {
    return numberOf(edit, raw);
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
 *  control's first choice (a boolean seeds "no", the cautious answer) or an empty field. */
export function draftOf(edit: FactRow["edit"], value: unknown): string {
  if (edit.kind === "choice") {
    return (value === undefined ? edit.choices[0] : edit.choices.find((choice) => choice.matches(value)))?.label ?? "";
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

/** The quirk rows, in the PANE's render order (the schema's declaration order is not a UI decision).
 *
 *  §5.3a's KEY rule, applied leaf by leaf: a quirk key stays in the WIRE's spelling only when that exact
 *  string IS the wire's. `prefill` is the one such case — §5.3a's own worked example and a real wire
 *  technique. Every other key here is our own TypeScript property name, which no server's documentation
 *  contains, so it is written in plain words and the wire's string stays in the VALUE (`reasoning fields` →
 *  `reasoning, reasoning_content`). */
// The rendered row definitions are total over the schema, so every feature requires an editor decision.
const QUIRK_LEAVES_BY_FEATURE: Record<keyof Required<EndpointFeatures>, readonly FactLeaf[]> = {
  prefill: [{ path: "prefill", name: "prefill", edit: { kind: "enum", options: PREFILL_MODES }, unset: NOT_SET }],
  prefillSuppressesThinking: [{ path: "prefillSuppressesThinking", name: "prefill suppresses thinking", edit: { kind: "boolean" }, unset: NOT_SET }],
  betaChatPath: [
    {
      path: "betaChatPath",
      name: "beta chat path",
      edit: { kind: "text" },
      unset: "not set: no beta route; prefix prefills and strict tools ride the row's own base",
    },
  ],
  strictJson: [{ path: "strictJson", name: "strict JSON", edit: { kind: "enum", options: STRICT_JSON_MODES }, unset: NOT_SET }],
  effort: [{ path: "effort", name: "effort field", edit: { kind: "enum", options: EFFORT_SPELLINGS }, unset: NOT_SET }],
  effortMaxLiteral: [{ path: "effortMaxLiteral", name: "effort max rides the wire as-is", edit: { kind: "boolean" }, unset: NOT_SET }],
  outputCapField: [{ path: "outputCapField", name: "output cap field", edit: { kind: "enum", options: OUTPUT_CAP_FIELDS }, unset: NOT_SET }],
  reasoningKeys: [{ path: "reasoningKeys", name: "reasoning fields", edit: { kind: "list" }, unset: NOT_SET }],
  images: [{ path: "images", name: "image generation arm", edit: { kind: "enum", options: IMAGE_ARMS }, unset: "not set: no image generation" }],
  rerankPath: [{ path: "rerankPath", name: "rerank path", edit: { kind: "text" }, unset: "not set: no reranking" }],
  keyCheckPath: [{ path: "keyCheckPath", name: "key check path", edit: { kind: "text" }, unset: "not set: the models list" }],
  forbiddenIsNotCredentialVerdict: [{ path: "forbiddenIsNotCredentialVerdict", name: "a 403 is not a key failure", edit: { kind: "boolean" }, unset: NOT_SET }],
  modelInfoApi: [{ path: "modelInfoApi", name: "model info API", edit: { kind: "enum", options: MODEL_INFO_APIS }, unset: NOT_SET }],
  nativeChat: [{ path: "nativeChat", name: "native chat route", edit: { kind: "enum", options: NATIVE_CHAT_APIS }, unset: "not set: chat uses /v1" }],
  responsesReasoningStream: [
    {
      path: "responsesReasoningStream",
      name: "responses reasoning stream spelling",
      edit: { kind: "enum", options: RESPONSES_REASONING_STREAMS },
      unset: "not set: the SDK's summary spelling",
    },
  ],
  detectServer: [{ path: "detectServer", name: "detect the server", edit: { kind: "boolean" }, unset: NOT_SET }],
  sleep: [
    { path: "sleep.isSleepingPath", name: "sleep check path", edit: { kind: "text" } },
    { path: "sleep.wakePath", name: "wake path", edit: { kind: "text" } },
  ],
  pricing: pricingFactLeaves(NOT_SET),
  concurrency: [
    { path: "concurrency.embed", name: "embeddings at once", edit: numberEdit(CONCURRENCY_FIELDS.embed) },
    { path: "concurrency.imageEmbed", name: "image embeddings at once", edit: numberEdit(CONCURRENCY_FIELDS.imageEmbed) },
    { path: "concurrency.summarize", name: FACT_NAMES.summarizeConcurrency, edit: numberEdit(CONCURRENCY_FIELDS.summarize) },
  ],
  embedBatch: [
    { path: "embedBatch.maxTokens", name: "embedding batch ceiling", edit: numberEdit(EMBED_BATCH_FIELDS.maxTokens), format: tokens },
    {
      path: "embedBatch.floorTokensPerSec",
      name: "embedding slow-server floor",
      edit: numberEdit(EMBED_BATCH_FIELDS.floorTokensPerSec),
      format: (value): string => `${String(value)} tokens/second`,
    },
  ],
  requestTimeoutMs: [
    {
      path: "requestTimeoutMs",
      name: "request deadline",
      edit: numberEdit(FEATURE_FIELDS.requestTimeoutMs),
      format: (value): string => `${String(value)} ms`,
      unset: NOT_SET,
    },
  ],
  samplerOrder: [{ path: "samplerOrder", name: "sampler order vocabulary", edit: { kind: "enum", options: SAMPLER_ORDER_SPELLINGS }, unset: NOT_SET }],
  bannedStrings: [
    { path: "bannedStrings", name: "banned phrases form", edit: { kind: "enum", options: BANNED_STRINGS_SPELLINGS }, unset: "not set: a phrase list" },
  ],
  tokenizeApi: [
    { path: "tokenizeApi", name: "tokenize endpoint", edit: { kind: "enum", options: TOKENIZE_APIS }, unset: "not set: logit bias takes token ids only" },
  ],
  samplerEnvelope: [
    {
      path: "samplerEnvelope",
      name: "extra samplers from vLLM's own processors",
      edit: { kind: "switch", on: VLLM_XARGS_ENVELOPE, labels: { yes: "on: your presets offer the extra samplers", no: "off: only vLLM's stock samplers" } },
      unset: "off: only vLLM's stock samplers",
      needs: SAMPLER_ENVELOPE_NEEDS,
      // Only a server the connection is served as vLLM takes vLLM's request envelope, whatever tokenize endpoint is declared.
      offeredWhen: (servedAs) => servedAs === VLLM_PROVIDER_ID,
    },
  ],
  antislop: [
    {
      path: "antislop",
      name: "antislop proxy in front of the server",
      edit: {
        kind: "switch",
        on: true,
        labels: { yes: "on: banned phrases and slop lists go to the proxy", no: "off: banned phrases go to the server itself" },
      },
      unset: "off: banned phrases go to the server itself",
      needs: ANTISLOP_NEEDS,
    },
  ],
  reasoningBudgetField: [
    {
      path: "reasoningBudgetField",
      name: "thinking budget field",
      edit: { kind: "enum", options: REASONING_BUDGET_FIELDS },
      unset: "not set: no thinking budget",
    },
  ],
  keepAlive: [{ path: "keepAlive", name: "keep model loaded for", edit: { kind: "text" }, unset: "not set: the server's default" }],
  numBatch: [{ path: "numBatch", name: "prompt batch size", edit: numberEdit(FEATURE_FIELDS.numBatch), unset: "not set: the server's default" }],
  thinkingOff: [{ path: "thinkingOff", name: "template thinking switch", edit: { kind: "enum", options: THINKING_OFF_SPELLINGS }, unset: NOT_SET }],
  // One row per spelling the row states; a server that reads the default key needs none.
  samplerKeys: SAMPLER_KNOBS.map((knob): FactLeaf => ({ path: `samplerKeys.${knob}`, name: `${samplerKnobWords(knob)} field`, edit: { kind: "text" } })),
  // Not an editor field: a connection's only non-body inputs are the Advanced capability settings (owner ruling,
  // docs/adr/0301-structured-output-plan-one-home.md), so the grammar vocabulary stays the provider row's or the detected one's.
  structuredMode: [],
  // Not an editor field: which extra spellings a server folds is the provider row's fact, and a user who wants one
  // spelling sets it in their own body, where it stands alone.
  samplerAliases: [],
};

const QUIRK_LEAVES: readonly FactLeaf[] = Object.values(QUIRK_LEAVES_BY_FEATURE).flat();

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
