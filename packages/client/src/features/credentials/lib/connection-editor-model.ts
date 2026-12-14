// The connection EDITOR's pure model (inference program §5.3a, step 9 · the step-3b
// mock): the TIER-LEVEL derived content — the inferred-kind verdict,
// the servable-role rail, the two tier count badges, the Extras rows and their belt gloss, the
// request-body overrides field, and the private-endpoint admission predicate. No JSX, no hooks — every
// function here is a fold over data already on the wire.
//
// The Advanced tier's FACT-ROW grammar (both blocks' rows, their source lines and the per-field Override
// write path) is the other half, at `connection-fact-model.ts`, and the
// honesty rules that govern what a source line may say live in THAT file's header.

import type {
  BeltOwnedBodyKey,
  Capability,
  CapabilityWithFacts,
  CatalogStrategy,
  EndpointFeatures,
  ModelCatalogEntry,
  ModelKind,
  ProviderAuth,
  RoutableTask,
  RouteBodyTransport,
  SpacePatchField,
  Task,
  Wire,
  WireRequirementClause,
} from "@orb/contracts/inference";
import {
  isBeltOwnedBodyKey,
  isGuessed,
  leafAt,
  RERANK_REQUEST,
  requirementMet,
  routeBodyTransportSchema,
  settableWindowMax,
  taskDef,
  wireRequirementGaps,
} from "@orb/contracts/inference";
import { effectiveHttpPort } from "@orb/kit/http-endpoint";
import type { UserCredentialId } from "@orb/kit/ids";
import type { JsonObject, JsonValue } from "@orb/kit/json";
import { parseJsonText } from "@orb/kit/json";
// Direct, not through `#lib`: node-side CT specs import this module.
import { ROLE_ROWS_ORDERED } from "#src/lib/connection-roles.ts";
import { MAX_CONTEXT_NAME } from "#src/lib/context-names.ts";
import { RERANK_PATH_NAME, RERANK_REQUEST_NAME } from "#src/lib/endpoint-feature-leaves.ts";
import { grouped } from "#src/lib/fact-format.ts";
import type { RouteDeclared } from "#src/lib/fact-types.ts";
import { factRowId } from "#src/lib/fact-types.ts";
import { SPACE_PATCH_FIELDS } from "./connection-draft.ts";
import { ENDPOINT_QUIRKS_LABEL, GUARDED_FIELD_NAMES } from "./credentials-names.ts";
import { fieldText, parsePastedObject } from "./pasted-fields.ts";

/** A missing credential is keyless only when the provider itself declares no authentication. */
export function credentialReadout(auth: ProviderAuth, credentialId: UserCredentialId | null): string {
  if (credentialId !== null) {
    return "saved";
  }
  return auth === "none" ? "none: this provider needs no key" : "not set: this provider requires a saved credential";
}

/** ONE `extras` row while it is being edited. `id` is the row's IDENTITY (§5.3a property 1): the delete
 *  button removes THAT row and editing a key does not rebuild the list under the caret. A row with an empty
 *  key is HELD (property 2) — it survives an autosave instead of being pruned out from under the typist — and
 *  simply does not reach the saved object. */
export interface ExtraRow {
  readonly id: string;
  readonly key: string;
  readonly value: string;
}

// ── the Purpose tier: the inferred-kind verdict ────────────────────────────────────────────────────────

/** The three options §5.3a names, in TASK words — `kind` is SEALED, so the schema member never reaches copy. */
export const KIND_VERDICT_LABELS: Record<ModelKind, string> = {
  generation: "chat & writing",
  embedding: "search vectors",
  rerank: "reranking search results",
};

/** The picker's items for the verdict's inline change control (sentence case as §5.3a spells the options). */
export const KIND_VERDICT_ITEMS: readonly { readonly label: string; readonly value: ModelKind }[] = [
  { label: "Chat & writing", value: "generation" },
  { label: "Search vectors", value: "embedding" },
  { label: "Reranking search results", value: "rerank" },
];

/** The models the editor's picker offers a saved row. Only a built-in catalog states every entry's kind, so only
 *  there is the list narrowed to the row's kind, since another kind would break the roles the row is bound to.
 *  Elsewhere the row's kind can be the `"generation"` fallback for an embedder its own list names, so the whole
 *  list is offered. The row's saved model is always offered. The add-model dialog never narrows: a new row takes
 *  any kind. */
export function editorPickerModels<T extends Pick<ModelCatalogEntry, "id" | "kind">>(
  models: readonly T[],
  row: { readonly catalog: CatalogStrategy; readonly kind: ModelKind; readonly savedModel: string },
): T[] {
  if (row.catalog !== "builtin") {
    return [...models];
  }
  return models.filter((entry) => entry.id === row.savedModel || entry.kind === undefined || entry.kind === row.kind);
}

/** The row's kind, from the SERVER'S OWN verdict rather than a second client copy of the id heuristic: the
 *  domain already folded `declared.kind ?? curatedKind(...) ?? "generation"` into `ConnectionView.tasks`
 *  (`domain/connection/substrate/kind.ts`), and `tasksOfKind` partitions the three kinds disjointly. A row
 *  the server could not classify lists generation tasks, which is the same `"generation"` fallback. */
export function inferredKindOf(tasks: readonly Task[]): ModelKind {
  if (tasks.includes("rerank")) {
    return "rerank";
  }
  return tasks.includes("embed") || tasks.includes("imageEmbed") ? "embedding" : "generation";
}

// ── the Purpose tier: the servable-role rail ───────────────────────────────────────────────────────────

/** One Model-roles slot this connection can serve, as the Purpose rail names it. */
export interface ServableRole {
  readonly task: RoutableTask;
  readonly label: string;
}

/** The Model-roles slots this connection can serve, in the pane's own order. A slot is listed when it is of
 *  the connection's kind, the capability meets what its task requires, and the provider serves the task. A
 *  slot the connection cannot serve is left out: Model roles is where its reason is read. */
export function servableRoles(capability: Capability, tasks: readonly Task[]): readonly ServableRole[] {
  return ROLE_ROWS_ORDERED.filter(({ task }) => {
    const def = taskDef(task);
    return def.kind === capability.kind && requirementMet(capability, def.requires).ok && tasks.includes(task);
  }).map(({ task, label }) => ({ task, label }));
}

/** One Purpose line, and the fact row it is about where it names one (its `data-fact` handle). */
export interface PurposeNote {
  readonly text: string;
  readonly fact?: string | undefined;
}

/** The Purpose tier's notes: what an unstated or guessed fact costs the user, and where to state it. Only facts
 *  the facts guess: on an own-server row an unstated tool-call or structured-output leaf (a hosted catalog
 *  states those), and anywhere a floor-guessed window or vector width. */
export function purposeNotes({ capability, facts }: CapabilityWithFacts, ownServer: boolean): readonly string[] {
  if (capability.kind === "embedding") {
    return facts.kind === "embedding" && isGuessed(leafAt(facts.leaves, ["dims"]))
      ? [
          `This server doesn't report the vector width, so we assume ${grouped(capability.embedding.dims)}. If the guess is wrong, indexing stops. Check the model's card for its output size and set the vector width under Advanced: changing it rebuilds your search index.`,
        ]
      : [];
  }
  if (capability.kind !== "generation") {
    return [];
  }
  const generation = capability.generation;
  const notes: string[] = [];
  if (ownServer && generation.tools === undefined) {
    notes.push(
      "Game mode writes its state with tool calls, and this model has none stated, so a game on it stays read-only. If your server supports tool calls, set tool calls under Advanced.",
    );
  }
  if (ownServer && (generation.output.structured?.length ?? 0) === 0) {
    notes.push("The Utility role's structured extraction needs structured output. If your server supports it, set structured output under Advanced.");
  }
  if (facts.kind === "generation" && isGuessed(leafAt(facts.leaves, ["context", "window"]))) {
    // A route that sends the window runs whatever the chat preset's Max context asks for, so that is where it is set.
    const settableMax = settableWindowMax(generation.context);
    notes.push(
      settableMax === undefined
        ? `This server doesn't report its context size, so we assume ${grouped(generation.context.window)} tokens. If the server's real size is smaller, long chats lose their start; set the context window under Advanced.`
        : `Chats here use ${grouped(generation.context.window)} tokens of context. To use more, raise ${MAX_CONTEXT_NAME} in your preset (Presets › Params), up to ${grouped(settableMax)}.`,
    );
  }
  return notes;
}

// What each wire requirement a rerank route leaves unmet tells the user to set, beside the row that sets it.
const WIRE_REQUIREMENT_NOTES: Readonly<Record<WireRequirementClause, PurposeNote>> = {
  "features.rerankPath": {
    text: `This server's ${RERANK_PATH_NAME} isn't set, so it can't rerank yet. Set it under ${ENDPOINT_QUIRKS_LABEL} to the path the server takes reranks on.`,
    fact: factRowId(["features", "rerankPath"]),
  },
  "features.rerankRequest": {
    text: `This server's ${RERANK_REQUEST_NAME} isn't set, so it can't rerank yet. Set it under ${ENDPOINT_QUIRKS_LABEL}: ${RERANK_REQUEST.scoreParams} is vLLM's body, and ${RERANK_REQUEST.textQueryImageDocuments} is the plain query-and-documents body OpenRouter, NanoGPT and llama.cpp take.`,
    fact: factRowId(["features", "rerankRequest"]),
  },
};

/** The Purpose notes for a rerank model on a route that posts a plain rerank body: one per fact the route leaves unset
 *  ({@link wireRequirementGaps}, the rule the resolver reads `requirement-unmet` by), each naming the row that sets it. */
export function rerankWireNotes(capability: Capability, wire: Wire, features: Partial<EndpointFeatures>): readonly PurposeNote[] {
  return capability.kind === "rerank" ? wireRequirementGaps("rerank", wire, features).map((clause) => WIRE_REQUIREMENT_NOTES[clause]) : [];
}

// ── the two tier count badges ──────────────────────────────────────────────────────────────────────────

function countLeaves(value: unknown): number {
  if (value === undefined) {
    return 0;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return 1;
  }
  return Object.values(value).reduce<number>((total, child) => total + countLeaves(child), 0);
}

/** How many LEAF fields a `declared` block states — the Advanced tier's badge, and §5.3a's
 *  `declared_overrides_measured` sentence in its second home ("3 fields overridden"; the connection row's
 *  badge is the first). `kind` counts: it is an override of the inferred verdict. */
export function declaredOverrideCount(declared: RouteDeclared | null): number {
  return declared === null ? 0 : countLeaves(declared);
}

/** The Diagnostics tier's badge count. NOT "overridden": an Extras field and a transport map are ADDITIONS,
 *  not overrides of anything, so the badge reads "N set" (the mock design §2.4). */
export function diagnosticsSetCount(extras: Readonly<Record<string, unknown>> | null, transport: Readonly<Record<string, unknown>> | null): number {
  return Object.keys(extras ?? {}).length + Object.keys(transport ?? {}).length;
}

// ── the Diagnostics tier: the Extras row editor ────────────────────────────────────────────────────────

const BELT_STREAM_KEYS: readonly BeltOwnedBodyKey[] = ["stream", "stream_options"];
const BELT_IDENTITY_KEYS: readonly BeltOwnedBodyKey[] = ["model", "messages"];

/** WHY a belt key is refused, in the user's terms — one gloss per FAILURE CLASS, not one per key, because
 *  the eight keys at `@orb/contracts/inference::BELT_OWNED_BODY_KEYS` fail in exactly three ways. Written
 *  fresh from the transport: the `SCOPE_GLOSS` §5.3a used to point at went with `9a6061b487` and there is no
 *  prior string to recover. Rendered at AUTHORING time, before the turn — never as a
 *  `custom_parameters_ignored` warning after it. */
export function beltKeyGloss(key: string): string | null {
  if (!isBeltOwnedBodyKey(key)) {
    return null;
  }
  if (BELT_STREAM_KEYS.includes(key)) {
    return `We own ${key}: it is how the reply is read back as it arrives. This row is dropped before the request is sent.`;
  }
  if (BELT_IDENTITY_KEYS.includes(key)) {
    return `We own ${key}: the connection and the room already decide it. This row is dropped before the request is sent.`;
  }
  return `We own ${key}: getting it wrong hangs or 400s the turn, so the history fit sets it. This row is dropped before the request is sent.`;
}

// A value is strict JSON or exactly the text typed, surrounding whitespace included: a chat template or a
// `[INST]` marker is a string, and only a Field-box paste reads the looser formats.
function parseExtraValue(raw: string): JsonValue {
  const text = raw.trim();
  // Non-JSON text is the answer: `raw` is the string arm `extrasFromRows` saves and `rowWithReadValue` leaves as typed.
  return text === "" ? raw : (parseJsonText(text) ?? raw);
}

/** The `extras` object a set of edit rows saves to: keyed rows only, last spelling of a duplicated key wins,
 *  values parsed as JSON where they parse and kept as strings where they do not (a server field is as often
 *  `"research"` as it is `40`). An empty set saves `null`, which is the column's "nothing set". */
export function extrasFromRows(rows: readonly ExtraRow[]): JsonObject | null {
  const out: JsonObject = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (key !== "") {
      out[key] = parseExtraValue(row.value);
    }
  }
  return Object.keys(out).length === 0 ? null : out;
}

/** The saved `extras` object as edit rows, with one empty row appended so there is always somewhere to type. */
export function rowsFromExtras(extras: Readonly<Record<string, unknown>> | null, nextId: (index: number) => string): readonly ExtraRow[] {
  const saved = Object.entries(extras ?? {}).map(([key, value], index): ExtraRow => ({ id: nextId(index), key, value: fieldText(value) }));
  return [...saved, { id: nextId(saved.length), key: "", value: "" }];
}

/** Pasted fields spliced into the rows at `id`: an empty row is replaced by the first field, a filled one keeps its
 *  place and the fields follow it. Each field's value is shown as the JSON it saves. */
export function rowsWithPastedFields(
  rows: readonly ExtraRow[],
  id: string,
  fields: Readonly<Record<string, unknown>>,
  mintRowId: () => string,
): readonly ExtraRow[] {
  const at = rows.findIndex((row) => row.id === id);
  const target = rows[at];
  if (target === undefined) {
    return rows;
  }
  const replaces = target.key.trim() === "" && target.value.trim() === "";
  const pasted = Object.entries(fields).map(
    ([key, value], index): ExtraRow => ({ id: replaces && index === 0 ? id : mintRowId(), key, value: fieldText(value) }),
  );
  return [...rows.slice(0, replaces ? at : at + 1), ...pasted, ...rows.slice(at + 1)];
}

/** The row with a JSON object or list value rewritten as the indented JSON it saves; any other value stays as typed. */
export function rowWithReadValue(row: ExtraRow): ExtraRow {
  const value = parseExtraValue(row.value);
  return typeof value === "object" && value !== null ? { ...row, value: fieldText(value) } : row;
}

// ── the Diagnostics tier: request-body overrides (`transport.includeBody`) ─────────────────────────────

/** What the overrides field saves: the object (`undefined` clears it), or why the text is refused unsaved. */
type IncludeBodyParse = { readonly ok: true; readonly includeBody: RouteBodyTransport["includeBody"] } | { readonly ok: false; readonly reason: string };

/** The canonical schema the connection writer validates with, so the field refuses exactly what a save would. */
const INCLUDE_BODY_SCHEMA = routeBodyTransportSchema.shape.includeBody;
export const INCLUDE_BODY_SHAPE_REASON = "Every value must be plain JSON: text, a number, true or false, null, a list or an object.";

/** The overrides field's text, in any pasted format {@link parsePastedObject} reads, as the transport value it saves.
 *  Empty text, or an empty object, clears it. */
export async function parseIncludeBody(raw: string): Promise<IncludeBodyParse> {
  const text = raw.trim();
  if (text === "") {
    return { ok: true, includeBody: undefined };
  }
  const read = await parsePastedObject(text);
  if (!read.ok) {
    return { ok: false, reason: read.reason };
  }
  const parsed = INCLUDE_BODY_SCHEMA.safeParse(read.value);
  if (!parsed.success || parsed.data === undefined) {
    return { ok: false, reason: INCLUDE_BODY_SHAPE_REASON };
  }
  return { ok: true, includeBody: Object.keys(parsed.data).length === 0 ? undefined : parsed.data };
}

/** The saved overrides as the field's text: indented JSON, or empty when none are set. */
export function includeBodyText(includeBody: RouteBodyTransport["includeBody"]): string {
  return includeBody === undefined ? "" : JSON.stringify(includeBody, null, 2);
}

// ── the Diagnostics tier: the private-endpoint admission affordance ────────────────────────────────────

/** The host the unlisted-model sentence names — the endpoint's own host for a self-hosted row, the provider's
 *  LABEL for a hosted one (a user has no URL to recognise there, and "api.openai.com" is not the noun they
 *  picked). Distinct from {@link endpointHostOf}, which answers a NETWORK question and must never fall back
 *  to a label. */
export function hostLabel(baseUrl: string | null, providerLabel: string): string {
  return endpointHostOf(baseUrl) === null ? providerLabel : (URL.parse(baseUrl ?? "")?.host ?? providerLabel);
}

/** The host a connection's base URL dials, or `null` when the row has no URL (a hosted or in-process row). */
export function endpointHostOf(baseUrl: string | null): string | null {
  if (baseUrl === null) {
    return null;
  }
  const parsed = URL.parse(baseUrl);
  return parsed === null || parsed.hostname === "" ? null : parsed.hostname.toLowerCase();
}

/** The exact private-endpoint entry this URL can admit; IPv6 retains its authority brackets. */
export function endpointAuthorityOf(baseUrl: string | null): string | null {
  const parsed = baseUrl === null ? null : URL.parse(baseUrl);
  if (parsed === null || parsed.hostname === "") {
    return null;
  }
  const port = effectiveHttpPort(parsed.protocol, parsed.port);
  return port === null ? null : `${parsed.hostname.toLowerCase()}:${port}`;
}

/** Check only the exact written authority; resolved-address and CIDR decisions belong to the server. */
export function endpointNamedInAllowlist(authority: string, entries: readonly string[]): boolean {
  const target = authority.toLowerCase();
  return entries.some((entry) => entry.trim().toLowerCase() === target);
}

/** A connection field whose edit can move the owner's vector space, so the editor guards it. */
export type GuardedField = SpacePatchField;

function isGuardedField(field: string): field is GuardedField {
  return Object.hasOwn(GUARDED_FIELD_NAMES, field);
}

/** The guarded fields a patch writes, in {@link SPACE_PATCH_FIELDS} order; empty for a patch the editor writes straight. */
export function guardedFieldsOf(patch: Readonly<Partial<Record<GuardedField, unknown>>>): readonly GuardedField[] {
  return SPACE_PATCH_FIELDS.filter(isGuardedField).filter((field) => patch[field] !== undefined);
}
