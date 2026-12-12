// The connection ROLES as the client names and judges them (inference program §5.3a): the label each routable
// task wears, the Model-roles row descriptors, and the per-row readout, status and repair model. Pure and
// barrel-free, because node-side CT specs import it; the rendered row is `components/connection-role-slot.tsx`.

import type { Capability, CapabilityRequirement, RequirementClause, RoutableTask, Task, UnavailableCause } from "@orb/contracts/inference";
import { CONNECTION_LABEL_SEPARATOR, canFund, ROUTABLE_TASKS, requirementClauses, requirementMet } from "@orb/contracts/inference";
import { DEFAULT_MEMORY_DEFAULTS } from "@orb/contracts/settings";
import {
  ADD_CONNECTION_SETTING,
  CHAT_MODEL_SETTING,
  CONNECTIONS_LIST_SUB,
  MODEL_ROLES_SUBCATEGORY_ID,
  RERANK_MODEL_SETTING,
  UTILITY_MODEL_SETTING,
} from "@orb/contracts/settings-catalog";
import type { UserConnectionId } from "@orb/kit/ids";
import { modelDisplayName } from "@orb/kit/model-name";
import { stripLabelSuffix } from "@orb/kit/strings";
import { itemSwitchName } from "./item-switch-names.ts";
import { REVOKED_KEY_COPY } from "./revoked-key-copy.ts";

export const CONNECTION_ROLE_LABELS: Record<RoutableTask, string> = {
  chat: "Chat",
  summarize: "Utility model",
  generateImage: "Image generation",
  embed: "Text embedding",
  imageEmbed: "Image embedding",
  rerank: "Rerank",
  buddy: "Familiar",
};

/** ONE CLAUSE of what a Model-roles slot demands of the connection bound to it, as the row's `Needs:` rail
 *  renders it: the user's word for the clause, the `CapabilityRequirement` `requirementMet` judges it by,
 *  and WHAT SKIPS when it is unmet.
 *
 *  Per CLAUSE, not per row, because a slot's consumers fail SEPARATELY (§5.3a): the Utility slot carries
 *  three tasks and a text-only model bound there still summarizes — it is captioning alone that goes
 *  silent. One merged verdict could not say which part.
 *
 *  The clause list is AUTHORED rather than folded out of `TASK_DEFS`, because two of the Utility slot's
 *  three consumers are not distinct tasks: `summarize` states no `requires` at all and captioning is a
 *  `structured`/`summarize` call that happens to carry an image. The Utility rail must therefore describe
 *  image input as well as the task-level requirements. */
interface RoleRequirement {
  readonly label: string;
  readonly requires: CapabilityRequirement;
  /** The consequence sentence for the unmet arm — §5.3a: a cannot-serve verdict states its REASON. */
  readonly unmet: string;
}

const NEEDS_PROSE: RoleRequirement = { label: "prose", requires: { output: ["text"] }, unmet: "summaries will skip" };
const NEEDS_REPLY_PROSE: RoleRequirement = { label: "prose", requires: { output: ["text"] }, unmet: "replies cannot run" };
const NEEDS_STRUCTURED: RoleRequirement = { label: "structured JSON", requires: { structured: ["schema"] }, unmet: "structured extraction will skip" };
const NEEDS_CAPTION_INPUT: RoleRequirement = { label: "image input", requires: { input: ["image"] }, unmet: "image captions will skip" };
const NEEDS_IMAGE_OUTPUT: RoleRequirement = { label: "image output", requires: { output: ["image"] }, unmet: "/imagine will say it can't run" };
const NEEDS_BUDDY_PROSE: RoleRequirement = { label: "prose", requires: { output: ["text"] }, unmet: "your familiar cannot build" };
const NEEDS_TOOLS: RoleRequirement = { label: "tool calls", requires: { tools: true }, unmet: "your familiar cannot build" };
const NEEDS_VECTOR_INPUT: RoleRequirement = {
  label: "image input",
  requires: { input: ["image"] },
  unmet: "picture search falls back to the captioned-text lens",
};

/** One Model-roles row's descriptor. */
export interface RoleRow {
  readonly task: RoutableTask;
  /** The role's NAME — the badge on a connection row, the picker's accessible name, the nav entry. Short
   *  by construction: it has to fit a pill beside five siblings. */
  readonly label: string;
  /** The row's HEADING in the section. `label` for five rows; §5.3a renames the Summarize slot to name its
   *  three consumers, because a user who reads "Summaries" and binds a text-only model breaks captioning. */
  readonly heading: string;
  /** What the role is for. It may sit behind the info trigger: nothing here depends on the role's state. */
  readonly description: string;
  /** The consequence of the user's own role being unset, shown as the unset readout so it is visible in that state.
   *  Absent where the plain "nothing is set" sentence says it all. */
  readonly unsetEffect?: string;
  /** A consequence that holds in every state, shown beside the picker. */
  readonly standingEffect?: string;
  /** `true` for the vector-space rows: leaving them unset means search reads nothing, not "a default". */
  readonly optional: boolean;
  /** The `Needs:` rail. Empty where the slot demands nothing a user could get wrong by picking. */
  readonly requirements: readonly RoleRequirement[];
}

/** The rows keyed on `RoutableTask` — a new routable task is a `tsc` error here until it has a row. The
 *  Summarize slot is the UTILITY row (§5.3a): `structured` rides it, so its copy names all three consumers. */
const ROLE_ROWS: Record<RoutableTask, RoleRow> = {
  chat: {
    task: "chat",
    label: CONNECTION_ROLE_LABELS.chat,
    heading: "Chat",
    // Game mode's tool-call need is stated here, not as a rail clause: a `✗ tools` on every chat model that
    // never plays a game is the unactionable red the roles oracle test exempts.
    description:
      "The main conversation model. Every turn you trigger runs on it. Game mode writes its state through this model's tool calls; a model without them keeps a game read-only.",
    optional: false,
    requirements: [NEEDS_REPLY_PROSE],
  },
  summarize: {
    task: "summarize",
    label: CONNECTION_ROLE_LABELS.summarize,
    heading: "Utility model: summaries, structured extraction, captions",
    description:
      "Point this at a cheap model; it needs background work allowed. Several things use this slot. Memory digests, summaries, extraction and image captions.",
    unsetEffect: "Nothing. No connection is set, so memory digests are paused.",
    optional: false,
    requirements: [NEEDS_PROSE, NEEDS_STRUCTURED, NEEDS_CAPTION_INPUT],
  },
  generateImage: {
    task: "generateImage",
    label: CONNECTION_ROLE_LABELS.generateImage,
    heading: "Image generation",
    description: "Renders pictures from prompts (the /imagine surface). Optional.",
    unsetEffect: "Nothing. No connection is set, so /imagine tells you it can't run.",
    optional: true,
    requirements: [NEEDS_IMAGE_OUTPUT],
  },
  embed: {
    task: "embed",
    label: CONNECTION_ROLE_LABELS.embed,
    heading: "Text embedding",
    description: "Vectorizes text for search and memory.",
    // Unbinding the text embedder queues nothing: the stored index stays, and search keeps answering from it.
    unsetEffect: "None set. Search keeps using your last index until you pick an embedder.",
    standingEffect: "Changing it re-embeds your whole index.",
    optional: false,
    requirements: [],
  },
  imageEmbed: {
    task: "imageEmbed",
    label: CONNECTION_ROLE_LABELS.imageEmbed,
    heading: "Image embedding",
    description: "A multimodal embedder for searching images directly.",
    unsetEffect: "Nothing. No connection is set, so picture search uses the captioned-text lens.",
    optional: true,
    requirements: [NEEDS_VECTOR_INPUT],
  },
  rerank: {
    task: "rerank",
    label: CONNECTION_ROLE_LABELS.rerank,
    heading: "Rerank",
    description: "Reorders retrieved results by relevance, and picks who replies in rooms set to Smart.",
    optional: false,
    requirements: [],
  },
  buddy: {
    task: "buddy",
    label: CONNECTION_ROLE_LABELS.buddy,
    heading: "Familiar",
    description:
      "The model your familiar builds plugins with. Every step it takes is a tool call, and a build keeps running after you close the tab, so it needs background work allowed.",
    unsetEffect: "Nothing. No connection is set, so your familiar cannot build.",
    optional: true,
    requirements: [NEEDS_BUDDY_PROSE, NEEDS_TOOLS],
  },
};

/** Each role's place in the pane: a total record over the routable tasks, so a new task fails `tsc` until it has one. */
const ROLE_RENDER_RANK: Readonly<Record<RoutableTask, number>> = {
  chat: 0,
  summarize: 1,
  generateImage: 2,
  embed: 3,
  imageEmbed: 4,
  rerank: 5,
  buddy: 6,
};

/** The routable tasks in the pane's order. */
const ROLE_RENDER_ORDER: readonly RoutableTask[] = ROUTABLE_TASKS.toSorted((a, b) => ROLE_RENDER_RANK[a] - ROLE_RENDER_RANK[b]);

/** The role rows in render order. A surface shows a row only for a task the server lists for the user: the buddy row
 *  appears once they hatch (D362). */
export const ROLE_ROWS_ORDERED: readonly RoleRow[] = ROLE_RENDER_ORDER.map((task) => ROLE_ROWS[task]);

const NO_BREAK_SPACE_CODE_POINT = 0xa0;
const ZERO_WIDTH_SPACE_CODE_POINT = 0x20_0b;
const NO_BREAK_SPACE = String.fromCodePoint(NO_BREAK_SPACE_CODE_POINT);
const ZERO_WIDTH_SPACE = String.fromCodePoint(ZERO_WIDTH_SPACE_CODE_POINT);
/** The separator with its leading space made unbreakable, so a wrapped label never starts a line on the dot. */
const BOUND_SEPARATOR = `${NO_BREAK_SPACE}${CONNECTION_LABEL_SEPARATOR.trimStart()}`;

/** A connection row's one-line identity, the one label Model roles' picker, readout and repair all show:
 *  `<label> · <model name>` when the label was not auto-minted from the model. The model reads by its display name
 *  ({@link modelDisplayName}), never its repository path (`jinaai/jina-clip-v2` reads `jina-clip-v2`).
 *
 *  The text is for reading, not storing: the separator's dot is bound to the provider before it, and a slash is a
 *  zero-width place to break, because the browser offers none after one and would split a model id inside a name.
 *  Both characters are invisible to the accessible name, which whitespace-normalizing matchers read unchanged. */
export function connectionSummary(row: { readonly label: string; readonly model: string }): string {
  const name = modelDisplayName(row.model);
  const text = labelNamesModel(row.label, row.model) ? row.label : `${row.label}${CONNECTION_LABEL_SEPARATOR}${name}`;
  return text.replaceAll(CONNECTION_LABEL_SEPARATOR, BOUND_SEPARATOR).replaceAll("/", `/${ZERO_WIDTH_SPACE}`);
}

/** The connection setting that lets unattended work run on a row. */
export const ALLOW_BACKGROUND_SETTING = "Allow background work";

/** The name of a row's one `allowBackground` switch, which lives in its editor; every other surface shows the state and {@link openConnectionName}. */
export function allowBackgroundSwitchName(row: { readonly label: string; readonly model: string }): string {
  return itemSwitchName(ALLOW_BACKGROUND_SETTING, connectionSummary(row));
}

/** The door that opens one connection's editor from outside the Connections list. */
export function openConnectionName(row: { readonly label: string; readonly model: string }): string {
  return `Open ${connectionSummary(row)}`;
}

// A retained label must name the complete current model, not its provider or a partial model name.
function labelNamesModel(label: string, model: string): boolean {
  const names = new Set([model, modelDisplayName(model)].map((name) => name.toLowerCase()));
  const segments = stripLabelSuffix(label).split(CONNECTION_LABEL_SEPARATOR);
  const modelSegments = segments.length > 1 ? segments.slice(1) : segments;
  return modelSegments.some((segment) => names.has(segment.trim().toLowerCase()));
}

// Settings → Connections → Model roles, as `openConfigTo` addresses it. The Connections nav takes its ids from here,
// so a door and the leaf it opens cannot drift apart.
/** Where a door to Model roles lands, for a role with no picker of its own to name: Image generation. */
export const MODEL_ROLES_DOOR = { group: "connections", sub: MODEL_ROLES_SUBCATEGORY_ID } as const;

/** Where a door to the Utility role lands: Model roles, at the Utility picker. */
export const UTILITY_ROLE_DOOR = { ...MODEL_ROLES_DOOR, setting: UTILITY_MODEL_SETTING } as const;

/** Where a door to the Rerank role lands: Model roles, at the Rerank picker. */
export const RERANK_ROLE_DOOR = { ...MODEL_ROLES_DOOR, setting: RERANK_MODEL_SETTING } as const;

/** Where a door to the Chat role lands: Model roles, at the Chat picker. */
export const CHAT_ROLE_DOOR = { ...MODEL_ROLES_DOOR, setting: CHAT_MODEL_SETTING } as const;

/** Settings → Connections → the Connections list, as `openConfigTo` addresses it. */
export const CONNECTIONS_LIST_ADDRESS = { group: "connections", sub: CONNECTIONS_LIST_SUB } as const;

/** Settings → Connections → the Connections list's add flow, as `openConfigTo` addresses it. */
export const ADD_CONNECTION_DOOR = { ...CONNECTIONS_LIST_ADDRESS, setting: ADD_CONNECTION_SETTING } as const;

/** Whether a resolved Utility model reads pictures, which avatar analysis and picture families need. */
export function utilityReadsImages(capability: Capability): boolean {
  return requirementMet(capability, NEEDS_CAPTION_INPUT.requires).ok;
}

/** What Memory costs, said wherever a person turns it on or picks the model it runs on. */
export const MEMORY_COST_SENTENCE = `Memory makes about one extra summary call on your Utility model for every ${DEFAULT_MEMORY_DEFAULTS.blockSize} messages once a chat grows long.`;

/** What Smart's Utility-model picker costs, said under the switch that turns it on. */
export const SMART_POLICY_COST_SENTENCE =
  "Turning this on adds one extra call on your Utility model each time Smart picks who replies. The call is skipped when the last message names characters and every name is clear.";

/** The inline refusal a Model-roles row shows BEFORE writing a binding (§5.3a — the slot is the first
 *  enforcement point): a background task on a row with `allowBackground` off. `null` = bindable. */
export function bindRefusal(row: { readonly allowBackground: boolean }, task: RoutableTask): string | null {
  return canFund(row, task) ? null : "This connection doesn't allow background work. Turn it on to use it here.";
}

// ═══ THE PERSISTED-RESOLVE READOUT (§5.3a) ════════════════════════════════════════════════════════════
// One sentence per role row saying what a turn uses TODAY, read from the PERSISTED `listBindings` view and
// never from form state — the 2026-08-01 incident (two hours of a NULL `roleDefaults` under a "Saved" chip)
// is what this readout exists for.
//
// FOUR ARMS, not two. §5.3a specifies the divergence sentence; rendering the mock found that `unset` and
// `blocked` are real states with real sentences, and they are the two the grey ring and the amber dot
// depend on. Building two and letting the other two fall through to arm 1 would make the row say a turn
// runs on something when nothing runs at all.
//
// THE DIVERGENCE CONDITION IS DRAFT-vs-PERSISTED, NEVER REQUEST-IN-FLIGHT. A `busDriven` write's read
// serves the PRE-write row between its 200 and the bus tick (the `createEntityMutation` `echo` seam), so a surface keying honesty on request state calls a SAVED
// selection unsaved for the length of that window. `draftConnectionId === undefined` means the picker has
// not been touched this mount, which is the only state that can never diverge.

/** The `listBindings` view as this model READS it — structural, so the pure lib never imports the trpc
 *  inference type. */
export interface RoleBindingView {
  readonly task: RoutableTask;
  readonly binding: { readonly connectionId: UserConnectionId | null } | null;
  readonly resolved: { readonly connectionId: UserConnectionId } | null;
  readonly unavailableCause: UnavailableCause | null;
  readonly unmet: readonly RequirementClause[];
}

/** What the readout needs to know about the connection it is about to NAME. `{X}` is the connection's
 *  LABEL — never a registry id or a raw model id — because the readout's whole job is comparison against
 *  the picker beside it, and two vocabularies make that a translation exercise (side-eye F6). */
export interface RoleConnectionFacts {
  readonly label: string;
  /** `host[:port]` of the row's base URL, for the blocked arm's §5.3a sentence. `null` for a hosted row. */
  readonly host: string | null;
}

/** The four arms, as ONE discriminated union. It is deliberately NOT an exported `type` alias: a client
 *  feature's `lib/` is not a type home (§7.4), so the shape is DERIVED at every reader through
 *  `ReturnType<typeof roleReadout>` — one home, and a fifth arm is a `tsc` error at every consumer. */
type RoleReadout =
  // `connection: null` — the picker beside the sentence already shows what a turn uses, so the sentence does not
  // say it twice; a name appears only when a turn runs on something the picker does not show.
  | { readonly kind: "steady"; readonly connection: string | null }
  | { readonly kind: "divergent"; readonly connection: string }
  | { readonly kind: "unset" }
  | { readonly kind: "blocked"; readonly cause: string };

/** The clause after "Set, but not running — ", per cause, with no closing period: the readout sentence owns its
 *  own end. A mapped `Record` rather than a `switch`: biome reads every arm of a cross-module union switch as
 *  unreachable, and a map makes a new `UnavailableCause` member a `tsc` error here instead of a row with no words. */
const UNAVAILABLE_CLAUSES: Record<UnavailableCause, string> = {
  "no-connection": "the connection it pointed at is gone",
  "key-rejected": REVOKED_KEY_COPY.auth_failed.roleClause,
  "key-revoked-unreachable": REVOKED_KEY_COPY.unreachable.roleClause,
  "key-revoked-by-user": REVOKED_KEY_COPY.user.roleClause,
  // The host arm below wins whenever the row HAS a URL; this is the hosted-provider fallback.
  "endpoint-unreachable": "the server isn't answering",
  "runtime-missing": "the Claude runtime isn't installed on this server",
  "background-refused": "this connection doesn't allow background work",
  // Spoken by the role's own requirement instead (`unmetRequirementClause`); this is the clause for a role that states
  // none, where the model is the wrong kind.
  "requirement-unmet": "this model is the wrong kind for this role; pick another model for this role",
  unavailable: "this connection isn't available on this server",
  "model-load-failed": "its built-in model failed to load on this server; the next use tries again",
};

/** The honest silence for a refusal the server declined to name — never a raw cause code on screen. */
const UNAVAILABLE_UNKNOWN = "it isn't available right now";

/** A resolved connection the `connection.list` read does not carry (a row removed between the two reads).
 *  Named rather than blank: a readout that says nothing reads as "a turn uses <empty>". */
const UNLISTED_CONNECTION = "a connection that is no longer listed";

/** What the bound model lacks, per unmet clause, as it follows "this model". */
const UNMET_CLAUSE_WORDS: Readonly<Record<RequirementClause, string>> = {
  "input:text": "can't read text",
  "input:image": "can't read images",
  "input:video": "can't watch video",
  "input:audio": "can't hear audio",
  "input:file": "can't read files",
  "input:vector": "can't take vectors",
  "output:text": "doesn't write text",
  "output:image": "doesn't make images",
  "output:video": "doesn't make video",
  "output:audio": "doesn't make audio",
  "output:file": "doesn't make files",
  "output:vector": "doesn't make embeddings",
  tools: "doesn't make tool calls",
  structured: "can't return structured output",
  "kind:generation": "doesn't write replies",
  "features.rerankPath": "has no rerank path set on its connection",
  "features.rerankRequest": "has no rerank request body set on its connection (set the body its server takes under the connection's Endpoint quirks)",
  "features.listGated": "is not served on this route by its server's model list",
};

// What the role needs that its bound model lacks, from the clauses the server's resolve named, with the way out.
function unmetRequirementClause(unmet: readonly RequirementClause[]): string {
  if (unmet.length === 0) {
    return UNAVAILABLE_CLAUSES["requirement-unmet"];
  }
  return `this model ${unmet.map((clause) => UNMET_CLAUSE_WORDS[clause]).join(" and ")}, and this role needs it; pick another model for this role`;
}

function unavailableClause(view: RoleBindingView, host: string | null): string {
  const cause = view.unavailableCause;
  if (cause === "endpoint-unreachable" && host !== null) {
    return `can't reach ${host}`;
  }
  if (cause === "requirement-unmet") {
    return unmetRequirementClause(view.unmet);
  }
  return cause === null ? UNAVAILABLE_UNKNOWN : UNAVAILABLE_CLAUSES[cause];
}

/** The `host[:port]` of a base URL, for the blocked readout. String surgery rather than `URL`, because this
 *  module is pure and a readout has no business throwing on a half-typed URL the user saved. */
export function connectionHost(baseUrl: string | null): string | null {
  if (baseUrl === null) {
    return null;
  }
  const authority = baseUrl.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, "").split("/")[0] ?? "";
  const host = authority.split("@").at(-1) ?? "";
  return host === "" ? null : host;
}

/** Which of the four sentences this row says, and with what value. */
export function roleReadout(args: {
  readonly view: RoleBindingView | null;
  /** The picker's current selection — `undefined` until the user touches it, `null` for "Not set". */
  readonly draftConnectionId: UserConnectionId | null | undefined;
  readonly factsOf: (connectionId: UserConnectionId) => RoleConnectionFacts | null;
}): RoleReadout {
  const { view } = args;
  if (view === null) {
    return { kind: "unset" };
  }
  const resolved = view.resolved;
  const bound = view.binding?.connectionId ?? null;
  if (resolved !== null) {
    const facts = args.factsOf(resolved.connectionId);
    const connection = facts === null ? UNLISTED_CONNECTION : facts.label;
    const draft = args.draftConnectionId;
    if (draft !== undefined && draft !== resolved.connectionId) {
      return { kind: "divergent", connection };
    }
    return { kind: "steady", connection: bound === resolved.connectionId ? null : connection };
  }
  if (bound === null) {
    return { kind: "unset" };
  }
  const facts = args.factsOf(bound);
  return { kind: "blocked", cause: unavailableClause(view, facts === null ? null : facts.host) };
}

/** The per-role status dot's ONE axis: WOULD A TURN RUN. A failed requirement is deliberately NOT this —
 *  a bound model that cannot read images still runs, and two of the Utility slot's three consumers work.
 *
 *  THE LABEL MAP IS THE AXIS. There is no separate exported union to keep in sync with it (and a client
 *  `lib/` may not home one, §7.4): a state with no accessible name is a state the amber dot
 *  could not be decided without, so the map's keys ARE the states, and `keyof typeof` is how every reader
 *  spells them. The blocked arm's words are REPEATED VERBATIM by the readout's blocked sentence. */
export const ROLE_STATUS_LABELS = {
  running: "Running",
  blocked: "Set, but not running",
  unset: "Not set",
} as const;

type RoleStatus = keyof typeof ROLE_STATUS_LABELS;

export function roleStatus(view: RoleBindingView | null): RoleStatus {
  if (view === null) {
    return "unset";
  }
  if (view.resolved !== null) {
    return "running";
  }
  return (view.binding?.connectionId ?? null) === null ? "unset" : "blocked";
}

/** One clause of the `Needs:` rail, judged. `met: null` = NOT JUDGED — nothing resolves for this role, so
 *  there is no capability to judge against and the rail states the requirement without a verdict. A
 *  cannot-serve verdict is MUTED with a `✗` and its reason, never destructive colour (§5.3a): a chat model
 *  that cannot embed is not broken. */
export interface RoleRequirementVerdict {
  readonly label: string;
  readonly met: boolean | null;
  readonly unmet: string;
}

/** With nothing resolved, a clause the server names as unmet (`RoleBindingView.unmet`, why the role is blocked) still
 *  judges its requirement unmet, so the rail says what the blocked sentence says; every other clause stays unjudged. */
export function roleRequirementVerdicts(
  row: RoleRow,
  capability: Capability | null,
  unmet: readonly RequirementClause[] = [],
): readonly RoleRequirementVerdict[] {
  return row.requirements.map((requirement) => ({
    label: requirement.label,
    met: capability === null ? unmetByServer(requirement.requires, unmet) : requirementMet(capability, requirement.requires).ok,
    unmet: requirement.unmet,
  }));
}

function unmetByServer(requires: CapabilityRequirement, unmet: readonly RequirementClause[]): false | null {
  return requirementClauses(requires).some((clause) => unmet.includes(clause)) ? false : null;
}

/** The connections a Model-roles row REFUSES only because the row's `allowBackground` is off — §5.3a's
 *  inline repair: the refusal plus a door to the connection's editor, where its one switch lives, because the
 *  slot is the FIRST enforcement point and a refusal with no adjacent remedy sends the user hunting for a
 *  switch nobody named. GATED ON THE ROLE HAVING NOTHING RUNNING: a role a turn already runs on has no
 *  problem to repair, and four background rows each offering the same door would be noise, not help. */
export function backgroundRepairs<T extends { readonly allowBackground: boolean; readonly tasks: readonly Task[] }>(args: {
  readonly row: RoleRow;
  readonly connections: readonly T[];
  readonly status: RoleStatus;
}): readonly T[] {
  if (args.status === "running") {
    return [];
  }
  return args.connections.filter((connection) => connection.tasks.includes(args.row.task) && !canFund(connection, args.row.task));
}
