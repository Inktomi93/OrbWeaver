// The PATCH-LIST shape of the structured state round: one entry per scalar value, `{plane, call, field, item, value}`,
// generated from the round's OWN wire tools for a grammar that caps optional and union-typed properties. The decoder
// only ASSEMBLES raw tool-call arguments; the tool round's shared path validates them, so equal intent records equally.

import { z } from "zod";
import type { RpgRecordedToolCall, RpgToolCall, RpgUnassembledValue } from "./extraction.ts";
import { partyBatchEntrySchema, RPG_NO_CHANGES_TOOL, recordUnassembledCall } from "./extraction.ts";
import type { RpgStateRoundTool, RpgStructuredChanges } from "./structured-round.ts";
import { RPG_STATE_CHANGES_FIELD } from "./structured-round.ts";

const PLANE_KEY = "plane";
const CALL_KEY = "call";
const FIELD_KEY = "field";
const ITEM_KEY = "item";
const VALUE_KEY = "value";
/** A path segment's separator in `field` (`addCondition.name`, `presentUpsert.relationship.kind`). */
const PATH_SEPARATOR = ".";
// The largest `call` / `item` id a reply may use: far beyond any real beat, and well inside safe integers.
const RPG_PATCH_INDEX_MAX = 999;
/** A strict decimal number: the only text a numeric field shapes into a number. */
const NUMERIC = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u;
/** ES2025 `JSON.rawJSON`, shipped by every runtime this server supports (engines: node 26 or later) but not yet in TS's
 *  lib. It writes a number's digits into the arguments verbatim, so a value too large for a double parses to the same
 *  `Infinity` the tool round's `JSON.parse` sees, and the shared parse refuses it the same way. */
const rawJson = (JSON as JSON & { readonly rawJSON: (text: string) => unknown }).rawJSON;
/** Why an entry could not be assembled, in the per-call parse's own vocabulary. The path and message carry only
 *  schema words and numbers: a member's view strips hidden spans from the sent half alone, so every name the model
 *  sent (a field, a plane) rides in the sent value instead. */
const ID_RANGE = `expected a whole number from 0 to ${RPG_PATCH_INDEX_MAX}`;
const UNASSEMBLED_PATH = { tool: "(tool)", call: "(call)", item: "(item)", field: "(field)", entry: "(entry)" } as const;

type SchemaNode = Readonly<Record<string, unknown>>;
type Args = Record<string, unknown>;

/** One writable scalar of a tool: where it lands and the schema node that types it. `arrayAt` is the index of the
 *  path segment that is an array of objects (its element is chosen by the entry's `item`); `append` marks a leaf
 *  that is itself an array of scalars (each entry adds one element). */
interface PatchLeaf {
  readonly segments: readonly string[];
  readonly arrayAt: number | null;
  readonly append: boolean;
  readonly node: SchemaNode;
}

function isRecord(value: unknown): value is Args {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function unionArms(node: SchemaNode): readonly SchemaNode[] | null {
  const arms = node["anyOf"] ?? node["oneOf"];
  return Array.isArray(arms) ? arms.filter(isRecord) : null;
}

const SCALAR_TYPES: readonly unknown[] = ["string", "number", "integer", "boolean"];

function isScalar(node: SchemaNode): boolean {
  const arms = unionArms(node);
  return arms !== null ? arms.every(isScalar) : SCALAR_TYPES.includes(node["type"]) || Array.isArray(node["enum"]);
}

const CHILD_KINDS = ["append", "object-array", "tools-only", "scalar", "object"] as const;
type ChildKind = (typeof CHILD_KINDS)[number];

/** How one property is written in the patch list. A second array-of-objects level has no `item` to address it. */
function childKind(child: SchemaNode, insideArray: boolean): ChildKind {
  const items = child["items"];
  if (child["type"] === "array") {
    if (isRecord(items) && isScalar(items)) {
      return "append";
    }
    return insideArray ? "tools-only" : "object-array";
  }
  return isScalar(child) ? "scalar" : "object";
}

function collectLeaves(node: SchemaNode, at: { readonly segments: readonly string[]; readonly arrayAt: number | null }, out: PatchLeaf[]): void {
  const properties = node["properties"];
  for (const [key, child] of Object.entries(isRecord(properties) ? properties : {})) {
    if (!isRecord(child)) {
      continue;
    }
    const segments = [...at.segments, key];
    const items = isRecord(child["items"]) ? child["items"] : {};
    CHILD_HANDLERS[childKind(child, at.arrayAt !== null)]({ child, items, segments, arrayAt: at.arrayAt, out });
  }
}

interface ChildVisit {
  readonly child: SchemaNode;
  readonly items: SchemaNode;
  readonly segments: readonly string[];
  readonly arrayAt: number | null;
  readonly out: PatchLeaf[];
}

/** What each kind of property contributes — a mapped Record, so a new kind without a handler fails tsc. */
const CHILD_HANDLERS: Readonly<Record<ChildKind, (visit: ChildVisit) => void>> = {
  append: (v) => v.out.push({ segments: v.segments, arrayAt: v.arrayAt, append: true, node: v.items }),
  scalar: (v) => v.out.push({ segments: v.segments, arrayAt: v.arrayAt, append: false, node: v.child }),
  "object-array": (v) => collectLeaves(v.items, { segments: v.segments, arrayAt: v.segments.length - 1 }, v.out),
  object: (v) => collectLeaves(v.child, { segments: v.segments, arrayAt: v.arrayAt }, v.out),
  "tools-only": () => undefined,
};

/** A tool's parameter branches (one, or one per union arm — the per-actor tracker split), each with its leaves
 *  keyed by field path. Map-keyed, so a model-sent `constructor` or `toString` finds nothing. An `update_party` batch
 *  is read through to its entry: a patch call is one entry, and the fold reads it as the flat call it is. */
function toolBranches(tool: Pick<RpgStateRoundTool, "inputSchema">): {
  readonly branches: readonly ReadonlyMap<string, PatchLeaf>[];
} {
  const entry = partyBatchEntrySchema(tool.inputSchema) ?? tool.inputSchema;
  const arms = unionArms(entry);
  const roots = arms !== null && arms.length > 0 ? arms : [entry];
  const branches = roots.map((root) => {
    const leaves: PatchLeaf[] = [];
    collectLeaves(root, { segments: [], arrayAt: null }, leaves);
    return new Map(leaves.map((leaf) => [leaf.segments.join(PATH_SEPARATOR), leaf] as const));
  });
  return { branches };
}

// Every field path a tool's patch entries may name, in schema order, across its branches.
function patchFieldPaths(tool: Pick<RpgStateRoundTool, "inputSchema">): readonly string[] {
  return [...new Set(toolBranches(tool).branches.flatMap((branch) => [...branch.keys()]))];
}

/** What a leaf accepts, as the model reads it: its allowed words, `number`, or nothing for free text. */
function leafHint(node: SchemaNode): string {
  const arms = unionArms(node);
  if (arms !== null) {
    return [...new Set(arms.map(leafHint).filter((hint) => hint !== ""))].join(" or ");
  }
  const allowed = node["enum"];
  if (Array.isArray(allowed)) {
    return `one of ${allowed.join(" | ")}`;
  }
  return node["type"] === "number" || node["type"] === "integer" ? "number" : "";
}

function enumValues(leaf: PatchLeaf): readonly unknown[] | null {
  const allowed = leaf.node["enum"];
  return Array.isArray(allowed) ? allowed : null;
}

/** The field that picks a branch (`targetRef` across the per-actor tracker split): a top-level closed field every
 *  branch has, with different values per branch. Each branch is named by its values ("Mira", "Kael or Mira"). */
function branchOwners(branches: readonly ReadonlyMap<string, PatchLeaf>[]): { readonly path: string; readonly names: readonly string[] } | null {
  const [first] = branches;
  if (branches.length < 2 || first === undefined) {
    return null;
  }
  for (const [path, leaf] of first) {
    const values = branches.map((branch) => {
      const own = branch.get(path);
      return own === undefined || own.segments.length !== 1 ? null : enumValues(own);
    });
    if (leaf.segments.length === 1 && values.every((own) => own !== null) && new Set(values.map((own) => JSON.stringify(own))).size > 1) {
      return { path, names: values.map((own) => own.join(" or ")) };
    }
  }
  return null;
}

/** One path's hint across branches: plain when every branch takes the same, else each value set with the branch it
 *  belongs to (`hp for Mira, mana for Corvin`), so no branch's values drop out of the model's only guidance. */
function mergedHint(path: string, branches: readonly ReadonlyMap<string, PatchLeaf>[], owners: ReturnType<typeof branchOwners>): string {
  const present = branches.flatMap((branch, index) => {
    const leaf = branch.get(path);
    return leaf === undefined ? [] : [{ leaf, owner: owners?.names[index] ?? "" }];
  });
  const hints = present.map(({ leaf }) => leafHint(leaf.node));
  if (owners === null || owners.path === path || (present.length === branches.length && new Set(hints).size === 1)) {
    const values = present.flatMap(({ leaf }) => enumValues(leaf) ?? []);
    return values.length > 0 ? `one of ${[...new Set(values)].join(" | ")}` : (hints[0] ?? "");
  }
  const grouped = new Map<string, string[]>();
  for (const { leaf, owner } of present) {
    const accepts = enumValues(leaf)?.join(" | ") ?? leafHint(leaf.node);
    grouped.set(accepts, [...(grouped.get(accepts) ?? []), owner]);
  }
  return [...grouped].map(([accepts, names]) => `${accepts === "" ? "" : `${accepts} `}for ${names.join(" or ")}`).join(", ");
}

/** A tool's field paths as the prompt teaches them: each path, with the values it accepts where they are closed or
 *  numeric, merged across per-actor branches. The grammar cannot carry these (every value is text), so the prompt
 *  carries them. */
export function describePatchFields(tool: Pick<RpgStateRoundTool, "inputSchema">): readonly string[] {
  const { branches } = toolBranches(tool);
  const owners = branchOwners(branches);
  return patchFieldPaths(tool).map((path) => {
    const hint = mergedHint(path, branches, owners);
    return hint === "" ? path : `${path} (${hint})`;
  });
}

// One tool's patch entry: the tool, the call and the array element it groups under, one of the tool's field paths and
// the value as text. Strict, as model-authored data under the 3121 ruling: an unrecognised key refuses the entry.
// biome-ignore lint/nursery/useExplicitReturnType: inference-carried; the zod builder's inferred schema is the entry type (law 2).
function valueEntryMember(tool: RpgStateRoundTool, fields: readonly [string, ...string[]]) {
  return z
    .strictObject({
      [PLANE_KEY]: z.enum([tool.name]),
      [CALL_KEY]: z.int().nonnegative().max(RPG_PATCH_INDEX_MAX),
      [FIELD_KEY]: z.enum(fields),
      [ITEM_KEY]: z.int().nonnegative().max(RPG_PATCH_INDEX_MAX),
      [VALUE_KEY]: z.string(),
    })
    .describe(tool.description);
}

// biome-ignore lint/nursery/useExplicitReturnType: inference-carried; the zod builder's inferred schema is the entry type (law 2).
function noChangesEntryMember(tool: RpgStateRoundTool) {
  return z.strictObject({ [PLANE_KEY]: z.enum([RPG_NO_CHANGES_TOOL]) }).describe(tool.description);
}

type PatchEntryMember = ReturnType<typeof valueEntryMember> | ReturnType<typeof noChangesEntryMember>;

// The one builder of a patch entry's members, in tool order. The grammar and the reader are both built from it, so a
// field the grammar offers is a field the reader reads.
function patchEntryMembers(tools: readonly RpgStateRoundTool[]): readonly PatchEntryMember[] {
  return tools.flatMap((tool): readonly PatchEntryMember[] => {
    if (tool.name === RPG_NO_CHANGES_TOOL) {
      return [noChangesEntryMember(tool)];
    }
    const [first, ...rest] = patchFieldPaths(tool);
    return first === undefined ? [] : [valueEntryMember(tool, [first, ...rest])];
  });
}

/** The generated patch grammar pins each tool and field; call/item group entries without optional properties. The
 *  members join as a plain union: a discriminated union projects to `oneOf`, which the anthropic-format wire refuses
 *  (`packages/contracts/src/inference/wire-subset.ts`), while `anyOf` passes every wire. */
// biome-ignore lint/nursery/useExplicitReturnType: inference-carried; the zod builder's inferred schema is the entry type (law 2).
export function stateRoundPatchSchema(tools: readonly RpgStateRoundTool[]) {
  return z.strictObject({ [RPG_STATE_CHANGES_FIELD]: z.array(z.union(patchEntryMembers(tools))).min(1) });
}

/** The reader of one patch entry: the grammar's own members, discriminated on the tool. With no tools the union of no
 *  members refuses every entry as an unknown tool, as the discriminated union's no-match does. */
// biome-ignore lint/nursery/useExplicitReturnType: inference-carried; the zod builder's inferred schema is the entry type (law 2).
function patchEntrySchema(tools: readonly RpgStateRoundTool[]) {
  const [first, ...rest] = patchEntryMembers(tools);
  return first === undefined ? z.union([]) : z.discriminatedUnion(PLANE_KEY, [first, ...rest]);
}

/** One read entry: `{ plane: string; call: number; field: string; item: number; value: string }`, or the no-changes
 *  entry `{ plane: "no_changes" }`. The plane is a `string` because each member's tool name is known only at run time. */
type PatchEntry = z.infer<ReturnType<typeof patchEntrySchema>>;
type PatchValueEntry = Extract<PatchEntry, { readonly value: string }>;

/** Why an entry could not form an argument of its call, each named by the zod issue its parse gave. */
const PATCH_REFUSALS = ["unknown tool", "unknown field", "call out of range", "item out of range", "malformed value"] as const;
type PatchRefusal = (typeof PATCH_REFUSALS)[number];

/** An entry the reader could see: a `plane` it can file the refusal under, and the rest as sent. */
const readableEntrySchema = z.looseObject({ [PLANE_KEY]: z.string() });
type ReadableEntry = z.infer<typeof readableEntrySchema>;

/** Each refusal's record value. The path and message carry only schema words and numbers: a member's view strips hidden
 *  spans from the sent half alone, so every name the model sent (a field, a plane) rides in the sent value. A total
 *  record, so a new refusal fails `tsc` until it has words. */
const PATCH_REFUSAL_VALUES: Readonly<Record<PatchRefusal, (entry: ReadableEntry) => RpgUnassembledValue>> = {
  "unknown tool": (entry) => ({
    path: UNASSEMBLED_PATH.tool,
    message: "this pass offered no tool by that name, so these values were dropped",
    sent: { plane: entry[PLANE_KEY], field: entry[FIELD_KEY], value: entry[VALUE_KEY] },
  }),
  "unknown field": (entry) => ({
    path: UNASSEMBLED_PATH.field,
    message: "this tool has no such field, so this value was dropped",
    sent: { field: entry[FIELD_KEY], value: entry[VALUE_KEY] },
  }),
  "call out of range": (entry) => ({
    path: UNASSEMBLED_PATH.call,
    message: `Invalid call: ${ID_RANGE}, received ${String(entry[CALL_KEY])}`,
    sent: { field: entry[FIELD_KEY], value: entry[VALUE_KEY] },
  }),
  "item out of range": (entry) => ({
    path: UNASSEMBLED_PATH.item,
    message: `Invalid item: ${ID_RANGE}, received ${String(entry[ITEM_KEY])}`,
    sent: { field: entry[FIELD_KEY], value: entry[VALUE_KEY] },
  }),
  "malformed value": (entry) => ({
    path: UNASSEMBLED_PATH.entry,
    message: "this entry has a value of the wrong type or a key the grammar does not have, so it was dropped",
    sent: entry,
  }),
};

// The issue codes that name a cause; every other issue (a wrong type, an unrecognised key) is a malformed value.
const RANGE_CODES: ReadonlySet<string> = new Set(["too_big", "too_small"]);

function refusalOf(issues: readonly z.core.$ZodIssue[]): PatchRefusal {
  const [issue] = issues;
  if (issue?.code === "invalid_union") {
    return "unknown tool";
  }
  const key = issue?.path[0];
  if (issue?.code === "invalid_value" && key === FIELD_KEY) {
    return "unknown field";
  }
  if (issue !== undefined && RANGE_CODES.has(issue.code)) {
    if (key === CALL_KEY) {
      return "call out of range";
    }
    if (key === ITEM_KEY) {
      return "item out of range";
    }
  }
  return "malformed value";
}

/** Every declared scalar type a leaf may take, across its union arms. */
function scalarTypes(node: SchemaNode): ReadonlySet<unknown> {
  const arms = unionArms(node);
  return new Set(arms !== null ? arms.flatMap((arm) => [...scalarTypes(arm)]) : [node["type"]]);
}

/**
 * Shape one value's text into what a tool call would carry: strict digits become those digits as a JSON number where
 * the field takes one (number first, so a number|string `"5"` lands as `5`), `true`/`false` a boolean where it takes one, and every other
 * text stays the string sent. A SHAPING step only: a value its field will refuse is kept as sent, and the shared
 * per-call parse refuses it exactly as it refuses that value in a tool call's arguments.
 */
function shapeValue(node: SchemaNode, raw: string): unknown {
  const types = scalarTypes(node);
  if ((types.has("number") || types.has("integer")) && NUMERIC.test(raw)) {
    return rawJson(raw);
  }
  if (types.has("boolean") && (raw === "true" || raw === "false")) {
    return raw === "true";
  }
  return raw;
}

/** A tool's writable leaves by field path, across its per-actor branches (they share paths and types and differ only
 *  in per-round enums, which the shared parse never sees). Map-keyed, so a model-sent `constructor` finds nothing. */
function toolLeaves(tool: Pick<RpgStateRoundTool, "inputSchema">): ReadonlyMap<string, PatchLeaf> {
  const leaves = new Map<string, PatchLeaf>();
  for (const branch of toolBranches(tool).branches) {
    for (const [path, leaf] of branch) {
      if (!leaves.has(path)) {
        leaves.set(path, leaf);
      }
    }
  }
  return leaves;
}

/** The record at `cursor[segment]`, created when absent. */
function childRecord(cursor: Args, segment: string): Args {
  const existing = cursor[segment];
  if (isRecord(existing)) {
    return existing;
  }
  const created: Args = {};
  cursor[segment] = created;
  return created;
}

/** Walk to the object that owns a leaf's last segment; an array-of-objects segment steps into element `item`. */
function leafOwner(args: Args, leaf: PatchLeaf, item: number): Args {
  let cursor = args;
  for (const [index, segment] of leaf.segments.slice(0, -1).entries()) {
    cursor = childRecord(cursor, segment);
    if (index === leaf.arrayAt) {
      cursor = childRecord(cursor, String(item));
    }
  }
  return cursor;
}

/** The leaf a parsed entry lands on: the schema already checked the tool, the field and both ids. */
function leafOf(entry: PatchValueEntry, leavesByPlane: ReadonlyMap<string, ReadonlyMap<string, PatchLeaf>>): PatchLeaf | undefined {
  return leavesByPlane.get(entry.plane)?.get(entry.field);
}

/** Place one entry's shaped value in its call's arguments. A scalar set twice keeps the LATER value, as a tool call's
 *  repeated JSON key does. */
function place(args: Args, entry: PatchValueEntry, leaf: PatchLeaf): void {
  const owner = leafOwner(args, leaf, entry.item);
  const key = leaf.segments.at(-1) ?? "";
  const value = shapeValue(leaf.node, entry.value);
  owner[key] = leaf.append ? [...(Array.isArray(owner[key]) ? owner[key] : []), value] : value;
}

/** Turn every `item`-keyed record under an array-of-objects segment back into an array, in item order. */
function finishArrays(args: Args, leaves: Iterable<PatchLeaf>): Args {
  for (const leaf of leaves) {
    if (leaf.arrayAt === null) {
      continue;
    }
    const owner = leaf.segments.slice(0, leaf.arrayAt).reduce<unknown>((cursor, segment) => (isRecord(cursor) ? cursor[segment] : undefined), args);
    const key = leaf.segments[leaf.arrayAt] ?? "";
    const elements = isRecord(owner) ? owner[key] : undefined;
    if (isRecord(owner) && isRecord(elements)) {
      owner[key] = Object.entries(elements)
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([, element]) => element);
    }
  }
  return args;
}

/** One assembled call in the making: its plane and its raw arguments. */
interface CallDraft {
  readonly plane: string;
  readonly args: Args;
}

/** One plane's entries that could not be assembled, as sent, each with why. */
interface Unplaced {
  readonly sent: Args[];
  readonly values: RpgUnassembledValue[];
}

/**
 * Assemble a patch-list reply into the tool calls it stands for, or `null` when it is not a non-empty `changes` list.
 * Entries group into calls by `(plane, call)` and into array elements by `item`; each value is shaped by its field's
 * declared type and placed at its path. Nothing here validates: every assembled call goes through the tool round's
 * own per-call parse, salvage and record, so a value its field refuses is salvaged or dropped there, by the same zod
 * message, at the same path, as in a tool call's arguments.
 *
 * Each entry is read by the grammar's own members ({@link patchEntrySchema}). An entry they refuse (a tool the round does
 * not offer, a field the tool lacks, an id out of range, a value of the wrong type or a key the grammar lacks) never
 * reaches a call: each plane's refused entries become ONE `unassembled` record row, `dropped`, carrying them as sent and
 * naming each one's cause ({@link PATCH_REFUSALS}). One refused entry never drops the others. `unreadable` counts
 * elements that are not an object with a string `plane`.
 */
export function patchChangesToToolCalls(value: unknown, tools: readonly RpgStateRoundTool[]): RpgStructuredChanges | null {
  const changes = isRecord(value) ? value[RPG_STATE_CHANGES_FIELD] : undefined;
  if (!Array.isArray(changes) || changes.length === 0) {
    return null;
  }
  const leavesByPlane = new Map(tools.map((tool) => [tool.name, toolLeaves(tool)] as const));
  const entrySchema = patchEntrySchema(tools);
  const drafts = new Map<string, CallDraft>();
  const unplaced = new Map<string, Unplaced>();
  const dropped: string[] = [];
  const refuse = (entry: ReadableEntry, refusal: PatchRefusal): void => {
    const plane = entry[PLANE_KEY];
    const own = unplaced.get(plane) ?? { sent: [], values: [] };
    own.sent.push(entry);
    own.values.push(PATCH_REFUSAL_VALUES[refusal](entry));
    unplaced.set(plane, own);
    const field = entry[FIELD_KEY];
    dropped.push(`${plane}.${typeof field === "string" ? field : ""}`);
  };
  let unreadable = 0;
  for (const raw of changes) {
    const readable = readableEntrySchema.safeParse(raw);
    if (!readable.success) {
      unreadable += 1;
      continue;
    }
    const parsed = entrySchema.safeParse(raw);
    if (!parsed.success) {
      refuse(readable.data, refusalOf(parsed.error.issues));
      continue;
    }
    const entry = parsed.data;
    if (!(VALUE_KEY in entry)) {
      drafts.set(RPG_NO_CHANGES_TOOL, { plane: RPG_NO_CHANGES_TOOL, args: {} });
      continue;
    }
    const leaf = leafOf(entry, leavesByPlane);
    if (leaf === undefined) {
      refuse(readable.data, "unknown field");
      continue;
    }
    const key = JSON.stringify([entry.plane, entry.call]);
    const draft = drafts.get(key) ?? { plane: entry.plane, args: {} };
    place(draft.args, entry, leaf);
    drafts.set(key, draft);
  }
  const calls: readonly RpgToolCall[] = [...drafts.values()].map((draft) => ({
    name: draft.plane,
    arguments: JSON.stringify(finishArrays(draft.args, leavesByPlane.get(draft.plane)?.values() ?? [])),
  }));
  const unassembledRows: RpgRecordedToolCall[] = [...unplaced].map(([plane, own]) => recordUnassembledCall(plane, JSON.stringify(own.sent), own.values));
  return { calls, unassembled: unassembledRows, unreadable, dropped };
}
