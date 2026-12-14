// domain/chat/assembly/macros — the chat-domain wiring over the pure `@orb/kit/macro` engine. The ONE
// place the macro atom gets fed chat context: `renderMacros` (per-section render), `renderHistoryMacros`
// (canon-row resolver shared by server ASSEMBLE + client DISPLAY), `buildTurnMacroContext` (turn-stage
// regex/guided context). `env` is the SAME `assembleCtx.variableValues` reference across section + turn
// stage, so a `{{setvar}}` is visible everywhere within one turn; `renderHistoryMacros` never threads it.

import type { AssembleCharacter, AssembleContext, AssembleMacroDiagnostic, AssemblePersona } from "@orb/contracts/chat";
import type { GuidedActionKind, GuidedImpersonatePerson } from "@orb/contracts/preset";
import { DEFAULT_GUIDED_ACTIONS } from "@orb/contracts/preset";
import { resolveGuidedInstruction } from "@orb/kit/guided";
import type { ChatId } from "@orb/kit/ids";
import type {
  MacroContext,
  MacroDiagnostic,
  MacroFreeze,
  MacroRegistry,
  MacroRenderOutcome,
  ProcessMacroOptions,
  RandomSource,
  RowMacroStamps,
} from "@orb/kit/macro";
import { createMacroContext, createVolatileOnlyRegistry, globalMacroRegistry, processMacros, processMacrosOutcome, resolveRowMacros } from "@orb/kit/macro";
import { DEFAULT_PERSONA_NAME } from "@orb/kit/persona";
import type { FreezeVolatileMacrosArgs, MacroRefusal, RenderMacrosOptions, TurnMacroContextArgs } from "../contract/assembly-macros.ts";
import type { HistoryMacroNames } from "../contract/results.ts";
import { MACRO_DIAGNOSTICS_SHOWN } from "../substrate/assemble.ts";

// Commit-time freeze registry: resolves ONLY the nondeterministic macros ({{roll}}/{{random}}/{{time}}/…),
// re-emitting identity + everything else verbatim. Built once — a per-call rebuild would be pure waste.
const VOLATILE_ONLY_REGISTRY = createVolatileOnlyRegistry();

/** null → undefined (MacroContext fields are `T | undefined`, not `T | null`). */
function u<T>(v: T | null | undefined): T | undefined {
  return v ?? undefined;
}

/** Assign `value` to `target[key]` only when defined (omit, never `undefined`, under
 *  exactOptionalPropertyTypes). */
function setIf<K extends keyof ProcessMacroOptions>(target: ProcessMacroOptions, key: K, value: ProcessMacroOptions[K] | undefined): void {
  if (value !== undefined) {
    target[key] = value;
  }
}

/** The `{{char}}` binding for a turn: the single character name, or the joined member names under a roster arm
 *  (`multi-voice` narrator, or a `roster` merged turn). A room of one collapses to that one name (no `if(isGroup)`). */
export function charForSpeaker(ctx: AssembleContext): string {
  if (ctx.speaker?.kind === "multi-voice" || ctx.speaker?.kind === "roster") {
    return ctx.speaker.members.map((m) => m.name).join(", ");
  }
  return ctx.character.name;
}

/** The CHARACTER-only slice of `AssembleContext.characters` — the `{{group}}`/`{{groupNotMuted}}` name feed
 *  (owner ruling): an agent seat voices through `characters` but NEVER appears in these macro name lists.
 *  `speakerRefs` is index-aligned with `characters`; a hand-built ctx with no `speakerRefs` treats every slot
 *  as a character (solo/legacy degenerate). Muting is orthogonal — the caller passes `characters` or
 *  `unmutedCharacters`. */
function memberNames(_ctx: AssembleContext, members: readonly AssembleCharacter[]): string[] {
  return members.map((m) => m.name);
}

/** Per-render extras layered onto the shared option base. All optional. */
interface MacroExtras {
  /** `{{original}}` — the preset Main-Prompt/Jailbreak, threaded only while rendering the two overridable
   *  markers; absent ⇒ resolves to "". */
  original?: string | undefined;
  input?: string | undefined;
  /** The routing-resolved model id (turn-stage only). */
  model?: string | undefined;
  chatId?: ChatId | undefined;
  /** The PRNG for `{{random}}`/`{{roll}}`/`{{pick}}`: required on every render so none reaches kit's ambient default. */
  random: RandomSource;
  onWarn?: TurnMacroContextArgs["onWarn"];
  /** The commit-time VOLATILE-FREEZE sink (D129-F) — the caller's array; each volatile occurrence this pass
   *  bakes is pushed in document order. Absent ⇒ no recording (every non-freeze render). */
  freezes?: MacroFreeze[] | undefined;
  /** The REPLAY arm (D129-F) — a PRIOR freeze record, walked positionally: an occurrence whose name+args match
   *  supplies its stored value and the handler never runs, so no clock is read and no draw is consumed. Absent
   *  ⇒ every volatile draws fresh (the commit-time bake). The `frozenMacros` input and `freezes` output make
   *  a re-freeze idempotent: replaying a record over its own raw reproduces the bytes exactly. */
  frozenMacros?: readonly MacroFreeze[] | undefined;
}

/** The ONE AssembleContext → `ProcessMacroOptions` mapping, shared by `renderMacros` and
 *  `buildTurnMacroContext`. `persona` decides `{{user}}`/`{{persona}}`; `env` is the shared reference. */
function macroOptionsFor(ctx: AssembleContext, persona: AssemblePersona | null | undefined, extras: MacroExtras): ProcessMacroOptions {
  // {{group}} = every present CHARACTER (muted included, for lore); {{groupNotMuted}} = the pre-filtered
  // character-only-not-muted field, or the full seated-character set when unset (a hand-built ctx).
  const presentCharacterNames = memberNames(ctx, ctx.characters ?? [ctx.character]);
  const opts: ProcessMacroOptions = {
    char: charForSpeaker(ctx),
    // The unresolved-`{{user}}` floor — ONE spelling with the row-macro floor, the SHAPE name-stamp and
    // the client's row attribution. STATLAS measured a single payload saying "Traveler" in one section and
    // "User" in another; those two came from HERE and from `macro/row-macros`, which disagreed by literal.
    user: persona?.name ?? DEFAULT_PERSONA_NAME,
    persona: persona?.description ?? "",
    // {{scenario}} = the EFFECTIVE scenario (host room override > card > empty). `ctx.character.scenario`
    // stays intact so the section walk can still report which tier won (assemble.ts `scenario` marker).
    scenario: ctx.roomOverrides?.scenario ?? ctx.character.scenario ?? "",
    // {{group}} = every present CHARACTER (incl. muted, who still carry lore), agents excluded (owner ruling).
    // {{groupNotMuted}} reads the pre-filtered character-only-not-muted field; absent ⇒ every present character.
    characterNames: presentCharacterNames,
    unmutedCharacterNames: ctx.unmutedCharacters !== undefined ? ctx.unmutedCharacters.map((c) => c.name) : presentCharacterNames,
    description: ctx.character.description,
    personality: u(ctx.character.personality),
    exampleMessages: u(ctx.character.exampleMessages),
    charSysInfo: u(ctx.character.systemPrompt),
    charPostHistory: u(ctx.character.postHistoryInstructions),
    input: extras.input ?? ctx.currentInput,
    lastMessage: ctx.lastMessage,
    lastUserMessage: ctx.lastUserMessage,
    lastCharMessage: ctx.lastCharMessage,
    compactSummary: u(ctx.compactSummary),
    memory: u(ctx.memory),
    databank: u(ctx.databank),
    guidedInstruction: u(ctx.guidedInstruction),
    timezone: ctx.timezone,
    nowMs: ctx.nowMs,
    random: extras.random,
    // Shared ChoiceBlock variable map by reference — a setvar in one section is visible to the next.
    env: ctx.variableValues ?? {},
  };
  // parity-plus P6 (§12): the `{{idle_duration}}` value + the CEL activation the `{{expr::…}}` macro reads. A
  // game turn's GATHER stages `celBindings.rpg` (the tracker view as a data-only CelValue tree); a non-game chat
  // stages neither ⇒ `{{idle_duration}}` → "" and `{{expr::rpg.…}}` errors-to-"" (both byte-identical off-game).
  setIf(opts, "rpgMacros", ctx.rpgMacros);
  setIf(opts, "idleDuration", ctx.idleDuration);
  setIf(opts, "celBindings", ctx.celBindings);
  setIf(opts, "original", extras.original);
  setIf(opts, "model", extras.model);
  setIf(opts, "chatId", extras.chatId);
  setIf(opts, "onWarn", extras.onWarn);
  // The freeze ledger rides the same per-render context the op-log does (kit's `MacroContext.macroFreezes`).
  setIf(opts, "macroFreezes", extras.freezes);
  setIf(opts, "frozenMacros", extras.frozenMacros);
  // Thread the same per-assembly op-log by reference so mutation handlers record this turn's ops onto it.
  setIf(opts, "opLog", ctx.opLog);
  setIf(opts, "celMeter", ctx.celMeter);
  // The global plane's sinks ride by reference too; only a held plane records reads, which is what its warning reports.
  const globals = ctx.globalVariables;
  if (globals !== undefined) {
    opts.globalVars = globals.values;
    opts.globalVarWrites = globals.writes;
    setIf(opts, "globalVarReads", globals.mode === "held" ? globals.heldReads : undefined);
  }
  return opts;
}

/**
 * Render `{{macros}}` in `text` against the character + the section-appropriate `persona` (pinned for
 * card-derived sections, active for user-authored). `original` is the preset Main-Prompt/Jailbreak,
 * threaded only while rendering the two overridable markers.
 */
export function renderMacros(text: string, ctx: AssembleContext, persona: AssemblePersona | null | undefined, opts: RenderMacrosOptions): string {
  const options = macroOptionsFor(ctx, persona, { original: opts.original, random: opts.random });
  const sink = ctx.macroDiagnostics;
  if (sink === undefined) {
    return processMacros(text, options, opts.registry ?? globalMacroRegistry);
  }
  // A per-render array, so the entries can be labelled with the card whose context rendered them.
  const diagnostics: MacroDiagnostic[] = [];
  const rendered = processMacros(text, { ...options, diagnostics }, opts.registry ?? globalMacroRegistry);
  recordMacroDiagnostics(sink, ctx.character.name, diagnostics);
  return rendered;
}

/** Append one render's diagnostics to the assembly sink: the same call flagged by the same render of the same card
 *  lands once (a section is rendered for the budget and again for the walk), and the sink stops at the bound. */
function recordMacroDiagnostics(sink: AssembleMacroDiagnostic[], source: string, diagnostics: readonly MacroDiagnostic[]): void {
  for (const diagnostic of diagnostics) {
    if (sink.length >= MACRO_DIAGNOSTICS_SHOWN) {
      return;
    }
    const known = sink.some(
      (entry) =>
        entry.source === source &&
        entry.code === diagnostic.code &&
        entry.refusal === diagnostic.refusal &&
        entry.field === diagnostic.field &&
        entry.message === diagnostic.message &&
        entry.span.offset === diagnostic.span.offset,
    );
    if (!known) {
      sink.push({ ...diagnostic, source });
    }
  }
}

/** One card's refusals in a turn: the diagnostics that rendered a macro empty or in error, by card and code. The
 *  code is the CEL evaluator's own on a refused `{{expr}}`, else the diagnostic's. Never the message, which can
 *  quote the card's expression. */
export function macroRefusalsOf(diagnostics: readonly AssembleMacroDiagnostic[] | undefined): readonly MacroRefusal[] {
  const counts = new Map<string, MacroRefusal>();
  for (const diagnostic of diagnostics ?? []) {
    if (diagnostic.severity !== "error") {
      continue;
    }
    const code = diagnostic.refusal ?? diagnostic.code;
    const key = JSON.stringify([diagnostic.source, code]);
    const seen = counts.get(key);
    counts.set(key, { card: diagnostic.source, code, count: (seen?.count ?? 0) + 1 });
  }
  return [...counts.values()];
}

/**
 * Freeze the volatile (nondeterministic — clock/PRNG) macros in `text` at commit: resolve
 * `{{roll}}/{{random}}/{{pick}}/{{time}}/{{date}}`/… once against the turn's pinned clock + seeded PRNG
 * and bake the value in; identity macros (`{{char}}/{{user}}/{{persona}}`) pass through raw so they stay
 * resolved-at-read. Exact inverse of `renderHistoryMacros`' names-only pass. Applied to a user turn's
 * composer text at send, before the row is persisted.
 *
 * The freeze is byte-DESTRUCTIVE (D51's one-post-transform-text rule), so pass `args.freezes` — the caller's
 * array — to receive the RECORD of what it baked (D129-F). Paired with the pre-freeze `text` stored as
 * `message_variants.raw_content`, that record is what makes the row re-derivable: replaying it reproduces
 * these exact bytes, and re-running with fresh draws is a deliberate re-roll instead of data loss. Omitting
 * the sink is byte-identical (the record is pure provenance; `content` is unaffected either way).
 *
 * Every caller stores the result, so it gets the outcome, not bare text: a `degraded` freeze (the engine's byte
 * budget cut it short) is empty or partial text, and storing it would replace what was written. The send refuses;
 * a greeting bake keeps the body it had.
 */
export function freezeVolatileMacros(text: string, ctx: AssembleContext, args: FreezeVolatileMacrosArgs): MacroRenderOutcome {
  // The per-turn FREEZE registry (WAVE MU — volatile-only + user macros) when supplied; absent ⇒ the
  // process `VOLATILE_ONLY_REGISTRY` (byte-identical — user-macro tokens pass through verbatim).
  return processMacrosOutcome(
    text,
    macroOptionsFor(ctx, ctx.activePersona, { random: args.random, freezes: args.freezes, frozenMacros: args.frozenMacros }),
    args.registry ?? VOLATILE_ONLY_REGISTRY,
  );
}

/**
 * Resolve `{{char}}`/`{{user}}`/`{{persona}}` in a stored canon history row's body — the resolve-on-read
 * seam, re-run on every prompt build (content is stored raw, never mutated). A thin chat-ctx adapter over
 * `@orb/kit/macro`'s `resolveRowMacros` — the shared atom server ASSEMBLE and client DISPLAY both call, so
 * they cannot diverge:
 *   - `{{char}}` on a voiced row resolves to the ROW'S OWN speaker (not the current turn's speaker); a
 *     human/narrator row resolves to the seated characters (roster order), matching client DISPLAY.
 *   - `{{user}}`/`{{persona}}` resolve against the row's own persona stamp; a null stamp falls back to the
 *     chat anchor persona, never a per-viewer active persona, so model and every human see the same value.
 */
export function renderHistoryMacros(
  content: string,
  stamps: RowMacroStamps,
  ctx: AssembleContext,
  args: {
    readonly producer: HistoryMacroNames;
    /** The turn's current speaker/characters `{{char}}` default — absent ⇒ `charForSpeaker(ctx)`. */
    readonly speakerCharName?: string | undefined;
  },
): string {
  return resolveRowMacros(content, stamps, {
    characterNamesById: args.producer.characterNamesById,
    personaNamesById: args.producer.personaNamesById,
    speakerCharName: args.speakerCharName ?? charForSpeaker(ctx),
    // Ruling B: a HUMAN-authored / narrator row's `{{char}}` resolves to the CHARACTERS (group in multi, one in
    // solo), NOT the arbitrary current speaker — so it matches client DISPLAY. All the seated characters in roster order.
    characterNames: (ctx.characters ?? [ctx.character]).map((c) => c.name),
    // Ruling A / the design principle: the null-stamp `{{user}}`/`{{persona}}` fallback is the chat ANCHOR
    // (`pinnedPersona` = anchor ?? active), NEVER a per-viewer active persona — a greeting/AI line then
    // addresses the SAME persona for the model (this call) and every human (client DISPLAY). A stamped row
    // still wins over it (the producer lookup). `pinnedPersona` carries the null-anchor→active fallback.
    fallbackPersonaName: ctx.pinnedPersona?.name,
    fallbackPersonaDescription: ctx.pinnedPersona?.description,
  });
}

/** Which guided actions are pure `{{input}}` scaffolds — a blank steer would render a dangling scaffold.
 *  `impersonate`/`opening` carry standalone instructions that must fire unsteered. Exhaustive over
 *  `GuidedActionKind` (a new action fails `tsc` here until it declares its arm). */
const GUIDED_SCAFFOLD_ONLY_ACTIONS: Record<GuidedActionKind, boolean> = {
  response: true,
  swipe: true,
  continue: true,
  rewrite: true,
  impersonate: false,
  opening: false,
  // Greeting-studio kinds — authoring-time card verbs, NEVER routed through this chat-turn
  // resolver; listed only to keep the Record exhaustive over GuidedActionKind. `true` is the safe classing
  // (their templates are `{{input}}`/`{{base}}` frames), but this arm is unreachable for these kinds.
  greeting_rewrite: true,
  greeting_new: true,
};

/**
 * Resolve a guided-action template against the turn ctx: per-action config from the preset, falling back
 * to the contract defaults; the untrusted steering `input` is macro-neutralized by the kit resolver before
 * splicing into `{{input}}`; the rest resolves against the active persona. Resolved once; the caller
 * delivers the result via exactly one placement, never re-routed at splice time.
 */
export function resolveGuidedActionText(
  ctx: AssembleContext,
  args: {
    readonly action: GuidedActionKind;
    readonly input: string;
    readonly model?: string | undefined;
    readonly chatId?: ChatId | undefined;
    readonly person?: GuidedImpersonatePerson | undefined;
    /** The turn PRNG every `{{random}}`/`{{roll}}`/`{{pick}}` in the template draws from. */
    readonly random: RandomSource;
    /** The per-turn user-macro registry (WAVE MU) when the guided template references a user macro; absent
     *  ⇒ the process `globalMacroRegistry` (byte-identical). */
    readonly registry?: MacroRegistry | undefined;
  },
): string {
  // A scaffold-only action with a blank steer injects nothing (its template is a pure {{input}} frame,
  // so rendering it empty ships a dangling scaffold to the model). impersonate/opening still fire unsteered.
  if (GUIDED_SCAFFOLD_ONLY_ACTIONS[args.action] && args.input.trim().length === 0) {
    return "";
  }
  const config = ctx.promptConfig.guidedActions?.[args.action] ?? DEFAULT_GUIDED_ACTIONS[args.action];
  return resolveGuidedInstruction(
    config.prompt,
    args.input,
    macroOptionsFor(ctx, ctx.activePersona, { model: args.model, chatId: args.chatId, random: args.random }),
    {
      ...(args.person !== undefined ? { person: args.person } : {}),
      ...(args.registry !== undefined ? { registry: args.registry } : {}),
    },
  );
}

/**
 * Render an UNSTEERED trailing-user NUDGE template (impersonate/continue/response `formatStrings`) against the
 * turn ctx — the SAME macro path the steered guided template rides (`resolveGuidedInstruction`), so a nudge's
 * `{{user}}`/`{{char}}`/`{{person}}` substitute instead of shipping LITERAL braces to the model (the gap that
 * made the impersonate nudge send `[… write as {{user}} …]` raw). There is no user steering text here, so
 * `{{input}}` resolves empty (the nudge templates never reference it); `{{person}}` gets the impersonate
 * perspective pick (guided-only pre-substitution), defaulting to "first" for continue/response (which carry no
 * `{{person}}` today — a safe no-op). Resolved against the active persona (the `{{user}}` binding).
 */
export function resolveNudgeText(
  ctx: AssembleContext,
  template: string,
  opts: { readonly random: RandomSource; readonly person?: GuidedImpersonatePerson | undefined; readonly registry?: MacroRegistry | undefined },
): string {
  return resolveGuidedInstruction(template, "", macroOptionsFor(ctx, ctx.activePersona, { random: opts.random }), {
    ...(opts.person !== undefined ? { person: opts.person } : {}),
    ...(opts.registry !== undefined ? { registry: opts.registry } : {}),
  });
}

// ── THE BOUND-PREVIEW ARM ────────────────────────────────────────
// The preset editor's readout, BOUND to a chat, shows what a template resolves to before it is fired. That
// is the SAME resolver a real fire runs (`resolveGuidedInstruction`) under a different INPUT POLICY, which
// is exactly the shape `resolveNudgeText` above already takes — a sibling arm, not a second engine.
//
// The policy, stated: a bound preview resolves everything the CHAT knows (`{{user}}` `{{char}}` `{{persona}}`
// `{{description}}` the user macros — Ruling B satisfied, the chat resolves them and the editor merely
// displays) and keeps the two FIRE-TIME tokens as TOKENS, because they have no value until the user actually
// clicks: `{{input}}` is the steer they have not typed and `{{person}}` is the perspective they have not
// picked. Substituting either would fabricate a resolution, which is the one thing §7's honesty pin forbids.
//
// MECHANISM: the fire-time pair is carried through the render as brace-free SENTINELS and restored after.
// It cannot be done by omission — `{{input}}` resolves to `""` through the engine's own `input` option and
// `{{person}}` is a pre-macro string replace inside the kit resolver, so "pass nothing" DELETES both rather
// than preserving them. The sentinels are NUL-fenced: `neutralizeMacros` only touches braces (so a
// sentinel crosses the untrusted-input defense untouched), no macro syntax can produce a NUL, and no authored
// template can contain one (the wire is JSON text from a form field).
const FIRE_TIME_INPUT = "\u0000orb:input\u0000";
const FIRE_TIME_PERSON = "\u0000orb:person\u0000";

/**
 * Render a preset ACTION template against a bound chat's assemble ctx for DISPLAY (D8's bound readout).
 * Chat-resolved macros come back real; `{{input}}`/`{{person}}` come back as themselves. Nothing persists —
 * the caller is a dry-run preview verb.
 *
 * A BLANK template returns `{{input}}` alone, which is the truth: the assembler's empty-template arm ships
 * the bare steer (`resolveGuidedInstruction`'s early return), so the preview says "your steer, unwrapped"
 * instead of going silent.
 */
export function previewActionText(
  ctx: AssembleContext,
  template: string,
  opts: {
    readonly random: RandomSource;
    readonly model?: string | undefined;
    readonly chatId?: ChatId | undefined;
    readonly registry?: MacroRegistry | undefined;
  },
): string {
  const rendered = resolveGuidedInstruction(
    template,
    FIRE_TIME_INPUT,
    macroOptionsFor(ctx, ctx.activePersona, { model: opts.model, chatId: opts.chatId, random: opts.random }),
    {
      person: FIRE_TIME_PERSON,
      ...(opts.registry !== undefined ? { registry: opts.registry } : {}),
    },
  );
  return rendered.replaceAll(FIRE_TIME_INPUT, "{{input}}").replaceAll(FIRE_TIME_PERSON, "{{person}}");
}

/**
 * Build the turn-stage `MacroContext` the engine threads through regex execution + guided-instruction
 * resolution. Built once per turn and reused everywhere so live variable state stays consistent.
 */
export function buildTurnMacroContext(args: TurnMacroContextArgs): MacroContext {
  const { assembleCtx } = args;
  return createMacroContext(
    macroOptionsFor(assembleCtx, assembleCtx.activePersona, {
      model: args.model,
      chatId: args.chatId,
      input: args.input,
      random: args.random,
      onWarn: args.onWarn,
    }),
    args.registry ?? globalMacroRegistry,
  );
}
