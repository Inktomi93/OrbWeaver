import type { CelBindings, CelEvalErrorCode, CelMeter } from "#cel";
import type { ChatId, PluginId, PresetId } from "#ids";
import type { RandomSource } from "./prng.ts";

export type MacroAST = MacroNode[];

export type MacroNode = TextNode | MacroCallNode | MacroBlockNode;

interface TextNode {
  type: "text";
  value: string;
}

/** The source position of a macro call (`{{…}}` as typed). `offset`/`length` are byte-exact against the
 *  render input; `line`/`col` are 1-based, computed from `offset` at parse. Powers `MacroDiagnostic`
 *  (metadata.ts) — an editor field lists it by position (`diagnoseMacros`), assembly threads it into `AssembleTrace`. */
export interface MacroSpan {
  readonly offset: number;
  readonly line: number;
  readonly col: number;
  readonly length: number;
}

/** How one call delivered its args to the handler. The first `given` args are the call's own; padded declared
 *  defaults follow them. When `raw` (the `?` flag or a lazy registration) the call's own args arrive unresolved;
 *  otherwise the engine already resolved them. A block's body is always resolved by the engine. */
export interface ArgDelivery {
  readonly raw: boolean;
  readonly given: number;
  readonly block: boolean;
}

export const MACRO_DIAGNOSTIC_SEVERITIES = ["error", "warning"] as const;

export const MACRO_DIAGNOSTIC_CODES = [
  "unknown-macro",
  "bad-arity",
  "bad-arg-type",
  "unclosed-block",
  "budget-exceeded",
  "expr-error",
  "non-integer-var",
] as const;

/** The card fields a macro reads through its own `{{…}}` call and renders as prose (`{{description}}`, `{{charSysInfo}}`
 *  …), named by the card's own keys (`@orb/contracts/chat` pins each to a `CharacterCard` key). A diagnostic raised
 *  inside one of them carries its name, because its span points into that field's text and not into the text the
 *  render started from. */
export const MACRO_CARD_FIELDS = ["description", "personality", "scenario", "exampleMessages", "systemPrompt", "postHistoryInstructions"] as const;
export type MacroCardField = (typeof MACRO_CARD_FIELDS)[number];

/** A single macro-DX diagnostic — an arg-validation / parse / expr failure carrying the source span of
 *  the offending macro call so an editor field lists it by position and assembly threads it into `AssembleTrace`.
 *  Lives here (not metadata.ts) because MacroContext's diagnostics sink references it and only
 *  needs MacroSpan — keeping the metadata.ts → types.ts import one-directional.
 *
 *  `refusal` is the CEL evaluator's own code on an `expr-error` that came from a refused evaluation (a spent cost
 *  meter or deadline, an invalid pattern). It is a closed vocabulary a log can carry, where `message` can quote
 *  the expression. Absent on a CEL parse error and on every other code.
 *
 *  `field` names the card field whose text `span` points into, when the call sat inside one. Absent when the call
 *  is in the text the render started from. */
export interface MacroDiagnostic {
  readonly severity: (typeof MACRO_DIAGNOSTIC_SEVERITIES)[number];
  readonly code: (typeof MACRO_DIAGNOSTIC_CODES)[number];
  readonly message: string;
  readonly span: MacroSpan;
  readonly refusal?: CelEvalErrorCode;
  readonly field?: MacroCardField;
}

// ── macro-DX vocabulary ──────────────────────────────────────────────────────────────────────────
// The metadata type surface + the category union home here (with the other macro types) so both the
// registry (types.ts's MacroRegisterOptions/MacroRegistry) and the DX functions (metadata.ts:
// checkMacroArgs/queryMacros) reference them without an import cycle — metadata.ts imports DOWN
// from here only.

// ── the reserved flags grammar (the FINAL launch grammar, locked) ──────────────────────────────────
// Flags sit BETWEEN `{{` and the identifier as a flag RUN (`{{<flags><name>::args}}`). ONE table is the
// vocabulary home: the parser derives its char→key map from it, the evaluator re-emits flag chars from it,
// and the macro browser documents the set from it — a new flag is one row here, never a parallel list.
// `status: "reserved"` flags parse + carry but their semantics NO-OP until implemented (degrade-don't-
// throw: `{{~name}}` renders un-reevaluated today, never a parse error). Retrofitting a flag grammar
// post-launch would break stored content permanently — reserving the symbols now is the whole point.

export const MACRO_FLAG_DEFS = [
  { char: "/", key: "closing", status: "implemented", description: "Closes a scoped block: {{name::args}}…{{/name}}." },
  { char: "#", key: "preserveWhitespace", status: "implemented", description: "Keeps a scoped-block body verbatim (skips the default trim + indent-dedent)." },
  { char: "!", key: "immediate", status: "implemented", description: "Forces EAGER arg resolution for this call (overrides a lazy handler default)." },
  { char: "?", key: "delayed", status: "implemented", description: "Defers arg resolution to the handler for this call (raw args; ctx.resolve)." },
  { char: "~", key: "reevaluate", status: "reserved", description: "Re-runs the macro's output through the parser once (reserved — parses, semantics no-op)." },
  { char: ">", key: "pipe", status: "reserved", description: "Feeds output through a filter/pipe chain (reserved — parses, semantics no-op)." },
] as const;
export type MacroFlagKey = (typeof MACRO_FLAG_DEFS)[number]["key"];

/** The parsed flag run of one tag — key present (`true`) only when its char appeared. `closing` never
 *  survives onto an AST node (the parser consumes it structurally: a `/`-flagged tag IS the block close);
 *  it lives in the key union because it is part of the one flag vocabulary. */
export type MacroFlags = { readonly [K in MacroFlagKey]?: true };

const MACRO_CATEGORIES = [
  "identity", // char/user/group…
  "card", // description/personality/…
  "conversation", // input/lastMessage/…
  "variables", // getvar/setvar/getglobalvar/…
  "time", // date/time/isodate/…
  "random", // roll/random/pick…
  "expression", // expr
  "system", // memory/compact_summary/guided_instruction/original/structural…
  "user", // preset/game-authored template macros — registered via registerUserMacros
] as const;
export type MacroCategory = (typeof MACRO_CATEGORIES)[number];

/** The declared-arg type vocabulary — ONE tuple so `MacroArgDef.type` and the contracts-side
 *  user-macro authoring schema (`z.enum(MACRO_ARG_TYPES)`) derive from the same home, never re-spell it. */
export const MACRO_ARG_TYPES = ["string", "number", "boolean"] as const;
export type MacroArgType = (typeof MACRO_ARG_TYPES)[number];

/** Where a non-builtin macro came from — the macro browser names it. Absent on a metadata record ⇒ a builtin.
 *  A plugin macro is authored by neither a preset nor a game, and labelling it as either would tell a person
 *  to edit a surface that does not contain it. */
export const MACRO_SOURCE_KINDS = ["preset", "game", "plugin"] as const;
export type MacroSourceKind = (typeof MACRO_SOURCE_KINDS)[number];

/** The id each source kind carries. A kind with no entry here fails `tsc` at {@link MacroSourceRef}. A preset id is
 *  `null` only where no preset row backs the macros: the built-in default preset, and a client view whose settings
 *  have not loaded yet. A server build of a real preset always carries its id. */
interface MacroSourceIdByKind {
  readonly preset: PresetId | null;
  readonly game: ChatId;
  readonly plugin: PluginId;
}

/** A source ref is a union on `kind`, so an id of the wrong brand cannot compile. */
export type MacroSourceRef = { readonly [K in MacroSourceKind]: { readonly kind: K; readonly id: MacroSourceIdByKind[K] } }[MacroSourceKind];

/** The source ref for one kind. */
export type MacroSourceOf<K extends MacroSourceKind> = Extract<MacroSourceRef, { readonly kind: K }>;

/** One positional argument of a macro. `optional` + `default` drive the arity check and the browser copy.
 *  These declarations are the RUNTIME contract too — the evaluator pads a missing optional
 *  arg with its `default` before the handler runs, and `type` is enforced in the execution path
 *  (violations degrade per `MacroArgViolation`, never throw). Optional args form a CONTIGUOUS SUFFIX
 *  after the required ones (the arity check counts on it). */
export interface MacroArgDef {
  readonly name: string;
  readonly type: MacroArgType;
  readonly optional: boolean;
  // `| undefined` (not bare optional): the contracts-side authoring schema infers explicit-undefined
  // optionals under exactOptionalPropertyTypes, and its output must be assignable HERE unmapped.
  readonly default?: string | undefined;
  readonly description?: string | undefined;
}

/** The lower bound on a variadic macro's TOTAL arg count (the LIST spec — `{{pick}}` declares min 1 so a
 *  pick-of-nothing is an authoring diagnostic). Only meaningful with `variadic: true`; absent ⇒ unbounded. */
export interface MacroListSpec {
  readonly min?: number;
}

// ── typed arg-violation classing ─────────────────────────────────────────────────────────────────
// The runtime-enforcement error CLASS — richer than the two MacroDiagnostic codes it maps onto
// ("bad-arity"/"bad-arg-type", kept narrow so no diagnostic consumer churns). checkMacroArgs
// (metadata.ts) produces these; macroArgDiagnostics derives the diagnostics FROM them (one home for the
// messages). The fail-open posture is unchanged: a violation renders best-effort (lenient) or ""
// (strict) — never a throw into prose.

// The violation vocabulary is module-local; consumers receive it through MacroArgViolation.kind.
const MACRO_ARG_VIOLATION_KINDS = ["missing-required", "too-many-args", "list-bounds", "bad-type"] as const;
type MacroArgViolationKind = (typeof MACRO_ARG_VIOLATION_KINDS)[number];

interface MacroArgViolationBase {
  readonly message: string;
}

export type MacroArgViolation = MacroArgViolationBase &
  (
    | { readonly kind: "bad-type"; readonly argIndex: number; readonly argName: string }
    | { readonly kind: Exclude<MacroArgViolationKind, "bad-type">; readonly argIndex?: never; readonly argName?: never }
  );

/** The FULL browser/autocomplete record for a macro. `volatile` is composed by the registry from the
 *  `registerVolatileMacros` set (never hand-authored — see registry.ts). */
export interface MacroMetadata {
  readonly name: string;
  readonly description: string; // one sentence; the autocomplete/browser copy
  readonly category: MacroCategory;
  readonly args: readonly MacroArgDef[];
  readonly aliases: readonly string[]; // alternate registered spellings of the same macro
  /** Accepts an unbounded tail of args (`{{random::a::b::c}}`, `{{pick}}`) — suppresses the too-many
   *  arity diagnostic and validates the tail against the last arg def. */
  readonly variadic: boolean;
  /** Total-arg-count bounds for a variadic macro (the LIST spec) — absent ⇒ unbounded. */
  readonly list?: MacroListSpec;
  /** `true` ⇒ this macro's arg violations render "" even under a LENIENT context (per-macro strict
   *  mode) — still a degrade, never a throw; the author-time surface gets the error report.
   *  Absent/false ⇒ the context's `strictArgs` governs. No builtin sets it (available to extensions
   *  and the user-macro surface). */
  readonly strict?: boolean;
  /** Renders a different value across calls/turns (time/random/conversation/var-mutation) — the assembly
   *  cache-buster trace reads this. DERIVED from the volatile registration path, never authored here. */
  readonly volatile: boolean;
  /** Source attribution: where a user macro came from, named by the macro browser and the completion row.
   *  Absent ⇒ a builtin. Composed by `registerUserMacros`. */
  readonly source?: MacroSourceRef;
}

/** The AUTHORED metadata shape — everything except `volatile`, which the registry composes from the
 *  `registerVolatileMacros` membership so a second volatile list can never drift (D51). */
export type MacroMetadataInput = Omit<MacroMetadata, "volatile">;

export interface MacroCallNode {
  type: "macro";
  name: string;
  args: string[];
  /** The original source span (`{{name:one,two}}` exactly as typed) — the evaluator re-emits this
   *  for unrecognized macros, since parsed args normalize colon/whitespace forms. Absent →
   *  reconstructed `{{name::args}}` fallback. */
  raw?: string;
  /** Positional span of this call — offset/line/col/length, for diagnostics. Set by the parser;
   *  absent on hand-built AST nodes (tests/callers that construct nodes directly). */
  span?: MacroSpan;
  /** The parsed flag run (`{{#name}}`, `{{~name}}`). Absent when no flags were written; the
   *  raw re-emit carries the original flag bytes via `raw`. */
  flags?: MacroFlags;
}

export interface MacroBlockNode {
  type: "block";
  name: string;
  args: string[];
  children: MacroAST;
  /** Original source span of the OPEN tag (`{{name::args}}` as typed) — same re-emission
   *  rationale as MacroCallNode.raw. */
  raw?: string;
  /** Positional span of the OPEN tag — same rationale as MacroCallNode.span. */
  span?: MacroSpan;
  /** The OPEN tag's parsed flag run (`#` = preserve-whitespace skips the body trim/dedent). */
  flags?: MacroFlags;
  /** Original source of the CLOSE tag (`{{/name}}` as typed, flags-verbatim) — an unknown-name block
   *  re-emits BOTH tags byte-identical. Absent on hand-built nodes → reconstructed `{{/name}}`. */
  closeRaw?: string;
}

/** A macro's runtime variable bag (the `{{get}}`/`{{if}}` key→value store). Values are `unknown`:
 *  mutation handlers write strings, but `{{if}}` and consumer-provided fixtures may legitimately
 *  hold booleans/numbers for truthiness tests, so the type stays open. */
export type MacroEnv = Record<string, unknown>;

/** One recorded runtime variable mutation. `set`/`add` carry `value`; `inc`/`dec`/`delete` don't.
 *  Pushed to {@link MacroContext.opLog} and REPLAYED (`foldVarOps`) along the selected-variant
 *  chain to derive current state — deriving, not stamping, so a swipe/fork rewinds correctly. */
export type VarOp =
  | { readonly op: "set"; readonly key: string; readonly value: string }
  | { readonly op: "add"; readonly key: string; readonly value: string }
  | { readonly op: "inc"; readonly key: string }
  | { readonly op: "dec"; readonly key: string }
  | { readonly op: "delete"; readonly key: string };

/** ONE volatile-macro occurrence resolved by a COMMIT-TIME FREEZE pass (D129-F). The freeze is
 *  byte-destructive by design — `{{roll}}`/`{{random}}`/`{{pick}}`/the clock family resolve once against the
 *  turn's pinned clock + seeded PRNG and bake into the stored canon text (D51: one post-transform text
 *  everywhere) — so without a record the drawn value is unrecoverable and a swipe can never reproduce the row.
 *
 *  `name` is the REGISTERED (lowercase) macro name, `args` the delivered argument text rejoined with `::`
 *  (absent when the call took none), `value` the string the handler returned and the freeze substituted.
 *  Occurrence-ordered: a replay walks the record POSITIONALLY, which is what makes reproduction byte-exact
 *  without re-deriving anything.
 *
 *  Kit owns this shape (the engine EMITS it); `@orb/contracts/chat`'s `macroFreezeSchema` pins itself to it
 *  with `satisfies z.ZodType<MacroFreeze>` and `message_variants.macro_freezes` stores the array — the same
 *  one-home arrangement {@link VarOp} has. */
export interface MacroFreeze {
  readonly name: string;
  // `| undefined` (not a bare optional): the contracts-side schema infers explicit-undefined optionals under
  // exactOptionalPropertyTypes, and its output must be assignable HERE unmapped.
  readonly args?: string | undefined;
  readonly value: string;
}

/** One `{{setglobalvar}}` write collected during a render (D46). UNLIKE {@link VarOp}, globals are
 *  NOT variant-scoped — these are drained + upserted into the per-user `global_variables` plane at TURN
 *  COMMIT, last-write-wins; a swipe never rewinds a global. */
interface GlobalVarWrite {
  readonly key: string;
  readonly value: string;
}

export interface MacroContext {
  char: string;
  user: string;
  /** The present CHARACTER names (primary first), INCLUDING muted members. Drives `{{group}}`/
   *  `{{charIfNotGroup}}`/`{{notChar}}`. A solo chat is a room of one character, so `{{group}}` == `{{char}}` (byte-
   *  identical). Absent ⇒ treated as the one-character `[char]`. */
  characterNames?: readonly string[];
  /** The ACTIVE (non-muted) character names — drives `{{groupNotMuted}}`, distinct from `{{group}}`
   *  (which includes muted members for their lore). Absent ⇒ `{{groupNotMuted}}` falls back to `characterNames`. */
  unmutedCharacterNames?: readonly string[];
  persona: string;
  scenario: string;
  // Character-field shortcuts (legacy card-format compat). Undefined → the macro renders "".
  description?: string | undefined; // → {{description}} / {{charDescription}}
  personality?: string | undefined; // → {{personality}} / {{charPersonality}}
  appearance?: string | undefined; // → {{appearance}}
  backstory?: string | undefined; // → {{backstory}}
  exampleMessages?: string | undefined; // → {{example}} / {{mesExamples}}
  charSysInfo?: string | undefined; // → {{charSysInfo}} (the card's system-prompt override)
  charPostHistory?: string | undefined; // → {{charPostHistory}} (post-history instructions)
  // → {{original}} — the PRESET-level Main Prompt (char_system) or Jailbreak (post_history), so a
  // character's own system/jailbreak can WRAP the global one. Threaded per-marker by the assembler.
  original?: string | undefined;
  firstMessage?: string | undefined; // → {{charFirstMessage}}
  // Conversation-derived fields — undefined ⇒ `{{input}}`/`{{lastMessage}}` degrade to "" rather
  // than throwing in contexts that lack them.
  input?: string | undefined; // the in-flight user turn being answered
  lastMessage?: string | undefined; // most recent message of any role (excl. the in-flight one)
  lastUserMessage?: string | undefined;
  lastCharMessage?: string | undefined;
  // Server-injected content — each a per-chat ephemeral string the runner stages onto the assemble
  // context. Macros `{{compact_summary}}`/`{{memory}}`/`{{guided_instruction}}` return these.
  compactSummary?: string | undefined;
  memory?: string | undefined;
  guidedInstruction?: string | undefined;
  // The {{databank}} slot — undefined ⇒ nothing retrieved ⇒ the marker renders empty
  // (byte-identical non-databank turn).
  databank?: string | undefined;
  // The 8 rpg* data-fed macros — a game turn's GATHER stages this map, keyed by the
  // RpgGatherMacros field names ({{rpgWorld}}/{{rpgSceneState}}/…). Each rpg macro reads its value or "".
  // ONE map (not 8 fields) so the channel is a single seam; a non-game chat / unstaged turn ⇒ every rpg
  // macro renders empty (byte-identical non-game turn).
  rpgMacros?: Readonly<Record<string, string>> | undefined;
  // {{idle_duration}} — time since the last chat activity as human text ("8 minutes"), computed at assembly
  // off the message timestamps the chat holds, EXCLUDING the in-flight message (else it always reads ~0 — the
  // user just sent). Any chat (game or not) stages it; absent / a fresh one-message chat ⇒ the macro renders ""
  // (no prior activity). Volatile — it changes every turn.
  idleDuration?: string | undefined;
  // Run-environment shortcuts (legacy card-format compat). Threaded by the chat send/assembly path.
  model?: string | undefined; // → {{model}}
  chatId?: ChatId | undefined; // → {{chatId}}
  // IANA timezone (e.g. "America/New_York") for {{time}}/{{date}} — supplied per-request by the
  // browser (Intl.DateTimeFormat().resolvedOptions().timeZone). Absent/invalid → UTC.
  timezone?: string | undefined;
  // Fixed clock for {{time}}/{{date}}, as epoch-ms UTC. Absent → the live wall clock — the
  // deterministic-clock seam (tests, replay, scheduled re-renders).
  nowMs?: number | undefined;
  // Injectable PRNG for {{random}}/{{roll}}/{{pick}}/dice — a float in [0,1) like Math.random.
  // Absent → the ambient Math.random. Mirrors the nowMs clock seam for deterministic tests/replay.
  random?: RandomSource | undefined;
  // Allows extensions (like Regex) or future features to pass arbitrary runtime state
  env: MacroEnv;
  // Recursively evaluate strings (e.g. for nested macros in args)
  evaluateString: (text: string) => string;
  // Evaluate an AST directly (e.g. for block macro children)
  evaluateAST: (ast: MacroAST) => string;
  // The generalized lazy contract: the first-class per-call resolution handle a LAZY
  // handler (delayArgResolution / the `?` flag) uses to resolve its raw args or body itself.
  // THREADS the parent context UNCHANGED — same injected ctx.random/nowMs (never re-seeded, never a
  // child PRNG), same opLog, same MacroBudget (depth + output fire on the lazy path identically) — so
  // lazy resolution draws in document order, byte-identical to eager (the determinism-through-nesting
  // invariant, owner-ratified). `trim: true` applies the trimContent body normalization (the
  // resolveContent seam the evaluator's content-as-last-arg delivery rides).
  resolve: (content: string | MacroAST, opts?: MacroResolveOptions) => string;
  // Optional post-processing hook for macro values (e.g. escaping regex chars)
  postProcess?: (val: string) => string;
  // Optional warning sink. Server layer injects getLog().warn; tests can leave undefined.
  // Kept as a plain callback (not a Logger import) so kit stays isolated from server/.
  onWarn?: (msg: string, err?: unknown) => void;
  // Optional ordered log of runtime variable mutations. When present, the setvar/addvar/incvar/
  // decvar/deletevar handlers push each op here in addition to applying it to `env`; absent ⇒
  // no recording (assembly-only re-renders, config-plane previews, tests).
  opLog?: VarOp[];
  // The VOLATILE-FREEZE ledger (D129-F) — the {@link opLog} idiom applied to the freeze axis, and the reason
  // recording is a CONTEXT capability rather than a second registry: the per-turn freeze registry is shared by
  // every freeze call in a turn (the send draft AND each greeting), so a sink captured in the registry would
  // pool their records together. Both fields are absent on every live render, which is what keeps the default
  // registry byte-identical.
  //   • `macroFreezes` — present ⇒ each volatile handler pushes its resolved occurrence here in document
  //     order. The domain persists it as `message_variants.macro_freezes`.
  //   • `frozenMacros` — the stored record replayed on a variant selection (D129-G), so a selected alternate
  //     reproduces its bytes. The round-trip is what makes the stored provenance a fact rather than an assertion.
  //     A PRIOR record replayed POSITIONALLY: an entry whose name+args match the call being
  //     evaluated supplies its value and the handler is NOT run (so the PRNG/clock is not consulted and the
  //     bytes are reproduced exactly). The first MISMATCH abandons the replay for the rest of the pass — a
  //     divergence means the record no longer describes this text, and mis-pairing values would be worse than
  //     drawing fresh. Replayed values are recorded onto `macroFreezes` too (frozen ∪ fresh — the `frozenDraws`
  //     discipline), so one pass always emits a self-contained record.
  macroFreezes?: MacroFreeze[];
  frozenMacros?: readonly MacroFreeze[] | undefined;
  // Cursor into {@link frozenMacros}; parked at the record's end once a replay diverges. @internal.
  __freezeCursor?: number;
  // Global-variable plane (D46) — a SEPARATE store from `env` (runtime vars): cross-chat,
  // single-owned, NOT variant-scoped. `globalVars` is the author's staged globals (a read cache the
  // domain fetches before render); `{{getglobalvar}}` reads it. `{{setglobalvar}}` collects writes onto
  // `globalVarWrites` AND reflects them into `globalVars` (so a later same-render `{{getglobalvar}}` sees
  // them) — the domain drains + upserts the writes at TURN COMMIT (last-write-wins; a swipe never rewinds).
  globalVars?: Record<string, string>;
  globalVarWrites?: GlobalVarWrite[];
  // Each key a `{{getglobalvar}}` asked for, so a domain that holds the plane back can say it did. Absent ⇒ unrecorded.
  globalVarReads?: string[];
  // The CEL activation the `{{expr::…}}` macro evaluates against — the env minus `event`
  // (vars/choice/global/chat/now), staged by the assembler/dispatcher. Absent ⇒ `{{expr}}` evaluates
  // against an empty binding (any field reference then errors → "" + an expr-error diagnostic).
  celBindings?: CelBindings;
  // The CEL cost budget every `{{expr::…}}` of this render spends, so many expressions in one text share one bound. A
  // caller that renders several texts for one request (the chat assembly's turn) passes one meter to all of them.
  // Absent on the options ⇒ `createMacroContext` gives the render its own.
  celMeter?: CelMeter;
  // The span of the macro call CURRENTLY being handled — set by the evaluator right before invoking a
  // handler so a handler that emits diagnostics ({{expr::…}}) can locate itself. @internal.
  __currentSpan?: MacroSpan | undefined;
  // How the call CURRENTLY being handled delivered its args — set by the evaluator right before the handler, so a
  // handler that resolves args itself never resolves twice an argument the engine already resolved. A nested
  // call overwrites it: read it on entry. @internal.
  __delivered?: ArgDelivery | undefined;
  // Arg-validation mode. `true` → a bad-arity/bad-arg-type call renders "" + an `error`
  // diagnostic (the rule/template EDITORS hold new authorship to the bar); `false`/undefined
  // (default) → best-effort render + a `warning` diagnostic (imported content can be loosely formed).
  strictArgs?: boolean;
  // Optional diagnostics sink — mirrors `opLog`. When present, the evaluator pushes each
  // MacroDiagnostic (unknown-macro under strict, arg-validation, {{expr}} errors) here; absent ⇒
  // no collection (the vast majority of render callers). Editors/assembly pass an array and read it.
  diagnostics?: MacroDiagnostic[];
  // Defense-in-depth budget — capped recursion depth + total output size so a malicious card
  // (`{{setvar::a::{{a}}}}` and friends) can't DoS the renderer. Initialized in createMacroContext;
  // exposed here so the evaluator + handler wrappers share one bucket.
  __budget?: MacroBudget;
}

/** Options for {@link MacroContext.resolve}. `trim: true` runs the resolved string through the
 *  trimContent body normalizer (trim + indent-dedent) — the same treatment a universal block body gets
 *  by default; omit/false for verbatim (the `#` PRESERVE_WHITESPACE behavior). */
interface MacroResolveOptions {
  readonly trim?: boolean;
}

/** Renderer budget — shared across every nested evaluateString/evaluateAST call and every appended
 *  output chunk for one processMacros run. Once a cap is exceeded the budget stays exceeded
 *  (`tripped` latches true) so subsequent expansions short-circuit instead of partially rendering.
 *  INTERNAL to the engine: threaded through `MacroContext.__budget`, and macro authors never construct one
 *  directly. Said in prose rather than a TSDoc release tag: this repo runs no API extractor, so the tag
 *  decided nothing, while knip reads every JSDoc tag and reds one its `tags` config never acts on. */
export interface MacroBudget {
  depth: number;
  maxDepth: number;
  output: number;
  maxOutput: number;
  tripped: boolean;
}

/** Maximum nested macro resolutions in one render. Static expansion uses the same ceiling. */
export const MACRO_MAX_DEPTH = 64;

export type MacroHandler = (args: string[], ctx: MacroContext, children?: MacroAST) => string;

/** Static facts about how a handler contributes bytes to its caller. The cache-safety analyzer reads
 *  these through the registry instead of guessing from macro names or executing handlers without a
 *  real MacroContext. Defaults match the evaluator's universal behavior: every delivered argument and
 *  block body may contribute to the result. */
export interface MacroAnalysisOptions {
  /** The handler reads turn-staged state that can change the rendered bytes without being a
   *  commit-freeze `volatile` (memory retrieval, runtime variables, recursively rendered card prose). */
  readonly cacheDependent?: boolean;
  /** Block-call override for `cacheDependent` when body delivery shadows a per-turn binding. */
  readonly blockCacheDependent?: boolean;
  /** Per-render dependency override used when a handler's inline and block forms differ. */
  readonly volatileDependent?: boolean;
  /** Block-call override for `volatileDependent`. */
  readonly blockVolatileDependent?: boolean;
  /** The handler can read the turn's memory recall or databank retrieval: it reads one directly, or it renders
   *  text the analysis cannot see (card prose) that may call one. */
  readonly retrievalDependent?: boolean;
  /** Which inline arguments can contribute to the handler's result. */
  readonly arguments?: "all" | "none" | readonly number[];
  /** Block-call override for `arguments`, used when a delivered body displaces a declared binding. */
  readonly blockArguments?: "all" | "none" | readonly number[];
  /** Which raw arguments a lazy handler evaluates even when their values do not contribute to its
   *  result. Absent means the same set as `arguments`; eager delivery always evaluates every argument. */
  readonly lazyArguments?: "all" | "none" | readonly number[];
  /** Block-call override for `lazyArguments`, paired with `blockArguments`. */
  readonly blockLazyArguments?: "all" | "none" | readonly number[];
  /** How a scoped body contributes: universal result input, discarded result, or `{{if}}` branch. */
  readonly blockBody?: "all" | "none" | "if";
  /** Reconstruct the handler's result template from delivered arguments for evaluator-aware analysis. */
  readonly expand?: (args: readonly string[], blockContent?: string) => string;
  /** The handler mutates runtime state even when its own return value is empty. */
  readonly mutatesState?: boolean;
}

/** Macro registration options. `delayArgResolution: true` is the seam for `if`-style handlers
 *  that need to disambiguate "bare identifier" (look up) from "resolved sub-macro value"
 *  (literal). The evaluator skips arg-resolution and the handler decides what to resolve, using
 *  ctx.resolve (or ctx.evaluateString) as needed. This is the handler's DEFAULT only — the `!`
 *  (IMMEDIATE) and `?` (DELAYED) flags override it per-call; a conflicting `{{!?…}}`
 *  run resolves IMMEDIATE (eager delivery is safe for every handler; a lazy delivery to a
 *  lazy-unaware handler passes raw bytes through).
 *
 *  `volatile: true` declares that the macro's value changes per render (clocks, randomness,
 *  conversation-context lookups, var mutations). prompt-assemble queries the registry for the
 *  set of volatile names so the static-half cache-buster scan stays in sync with whatever the
 *  registry actually offers — a future macro flagged here is automatically included without a
 *  parallel list to forget.
 *  INTERNAL to the registry: `MacroRegistry.register`'s options shape, which consumers pass as an object
 *  literal. Prose rather than a TSDoc release tag, for the reason stated on {@link MacroBudget}. */
export interface MacroRegisterOptions {
  delayArgResolution?: boolean;
  volatile?: boolean;
  /** `true` → in scoped-block form this handler receives the raw body AST as its third param and controls
   *  resolution itself (`if` branch-picks, `trim`/case-fold transform) — the content-as-last-arg
   *  delivery is SKIPPED. Absent (the universal default): a block body resolves through
   *  `ctx.evaluateAST`, is trimmed + indent-dedented (verbatim under the `#` flag), and arrives as the
   *  handler's LAST unnamed argument — any macro takes a body with zero registration work. */
  blockChildren?: boolean;
  /** Keep a universal body after every declared fixed argument instead of letting it fill the next
   *  positional slot. User template macros use this to preserve their reserved `content` binding. */
  blockContentAfterDeclaredArgs?: boolean;
  /** Evaluator-parity facts for static cache analysis. This axis is deliberately separate from
   *  `volatile`: cache-dependent reads must stay live at assembly and must never enter commit freeze. */
  analysis?: MacroAnalysisOptions;
  /** The macro-DX browser/validation record — REQUIRED for new (extension) registrations; the
   *  builtin set is backfilled in registry.ts so no metadata-less macro survives (a completeness test
   *  is the enforcer). AUTHORED shape (no `volatile`): the registry composes `volatile` from this
   *  macro's `volatile` option so the two can't drift. Optional here only because the restricted freeze
   *  registries (names-only / volatile-only) re-register the same names without DX metadata. */
  metadata?: MacroMetadataInput;
  /** What runtime context this macro needs to resolve to a REAL value (as opposed to falling
   *  back to an empty string or a placeholder name):
   *    "char" — needs character context (name, description, personality, scenario, persona, …)
   *    "chat" — needs chat context (lastMessage, lastUserMessage, chatId, model, …)
   *    undefined — context-free (date/time/random/dice, var ops, conditionals, formatting)
   *  Read through `getOptions` by the preset editor's prompt-cache warning, which has no card to
   *  render. */
  requires?: "chat" | "char";
}

export interface MacroRegistry {
  register: (name: string, handler: MacroHandler, options?: MacroRegisterOptions) => void;
  get: (name: string) => MacroHandler | undefined;
  getOptions: (name: string) => MacroRegisterOptions | undefined;
  /** Names registered with `volatile: true` — produces-per-render macros (clocks, randomness,
   *  variable mutations, conversation-context lookups). prompt-assemble uses this to detect
   *  cache-busters in static-half templates without a parallel hand-maintained list. */
  volatileNames: () => string[];
  /** Every registered macro name (lowercase lookup keys). The metadata-completeness gate cross-checks
   *  this against `getMetadata` so no registered macro ships without DX metadata. */
  names: () => string[];
  /** The composed DX metadata for a macro — the authored record plus `volatile` DERIVED from
   *  the registration's `volatile` option (one volatile home, D51). Undefined for names registered
   *  without metadata (the restricted freeze registries). */
  getMetadata: (name: string) => MacroMetadata | undefined;
  /** Every macro's composed metadata (for `queryMacros` / the browser). Order-unspecified; the query
   *  sorts by name. */
  allMetadata: () => readonly MacroMetadata[];
}
