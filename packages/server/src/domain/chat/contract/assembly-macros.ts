// domain/chat/contract/assembly-macros — the exported SHAPES the assembly macro-render seam produces/consumes
// (WAVE MU user-macro delivery + the render-knob bag). `types-in-contract` (§7.4) forbids an exported
// interface outside `contract/`, so these live here rather than file-local in `assembly/macros.ts` /
// `assembly/user-macros.ts` (the `contract/macro-ids.ts` precedent — the same §7.4 move).

import type { AssembleContext, MacroSlice, MacroSliceRejection, UserMacroDraws } from "@orb/contracts/chat";
import type { UserMacroValues } from "@orb/contracts/preset";
import type { CelEvalErrorCode } from "@orb/kit/cel";
import type { ChatId, ModelId } from "@orb/kit/ids";
import type { MacroDiagnostic, MacroFreeze, MacroRegistry, MacroSourceKind, MacroSourceOf, RandomSource, UserMacroDef } from "@orb/kit/macro";
import type { PluginMacroAlias, PluginMacroNames } from "#src/ports/plugin.needs.ts";

export const CHOICE_PICK_MODES = ["random", "stable"] as const;
/** How a ChoiceBlock `randomPick` variable resolves: `random` draws one of the stored values from the gather's PRNG
 *  (a turn); `stable` leaves the stored value as is, so a preview or an aux build reads the same on every poll. Chosen
 *  by the caller, never inferred from whether a PRNG was passed. */
export type ChoicePickMode = (typeof CHOICE_PICK_MODES)[number];
/** Whether a mode draws from the PRNG; a new mode must take a row here or `tsc` fails. */
export const CHOICE_PICK_DRAWS: Record<ChoicePickMode, boolean> = { random: true, stable: false };

/** What every section, lore and persona render reads besides the assemble ctx: the per-turn user-macro registry
 *  (WAVE MU) and the turn PRNG every `{{random}}`/`{{roll}}`/`{{pick}}` draw rides. One bag, so the walk threads a
 *  single value and no render can fall back to kit's ambient `Math.random`. */
export interface MacroRenderEnv {
  readonly registry: MacroRegistry;
  readonly random: RandomSource;
}

/** Per-render knobs for `renderMacros`. `original` is the preset Main-Prompt/Jailbreak (the two overridable
 *  markers only); `registry` is the per-turn user-macro registry (WAVE MU) — absent ⇒ the process
 *  `globalMacroRegistry` (byte-identical); `random` is the turn PRNG and is required. An options bag (not
 *  positional) keeps the arity under the 4-param cap. */
export interface RenderMacrosOptions {
  readonly original?: string | undefined;
  readonly registry?: MacroRegistry | undefined;
  readonly random: RandomSource;
}

/** One card's refusals of one code in an assembly: what the turn logs. `code` is the CEL evaluator's own on a refused
 *  `{{expr}}` (`cel_cost_exceeded`), else the macro diagnostic's. It never carries the card's text. */
export interface MacroRefusal {
  readonly card: string;
  readonly code: MacroDiagnostic["code"] | CelEvalErrorCode;
  readonly count: number;
}

/** The inputs to `buildTurnMacroContext` — the turn-stage regex/guided macro context, built once per turn. */
export interface TurnMacroContextArgs {
  readonly assembleCtx: AssembleContext;
  /** A historical message without a model renders an empty model macro. */
  readonly model: ModelId | "";
  readonly chatId: ChatId;
  readonly input?: string | undefined;
  /** The turn PRNG (`ChatContext.prng`) every `{{random}}`/`{{roll}}`/`{{pick}}` draw rides; required so no draw
   *  reaches kit's ambient fallback. */
  readonly random: RandomSource;
  readonly onWarn?: ((msg: string, err?: unknown) => void) | undefined;
  /** The per-turn user-macro registry (WAVE MU) — the turn-stage regex/guided context resolves user macros
   *  against it; absent ⇒ the process `globalMacroRegistry` (byte-identical). */
  readonly registry?: MacroRegistry | undefined;
}

/** The inputs to `freezeVolatileMacros` — the commit-time volatile bake. */
export interface FreezeVolatileMacrosArgs {
  /** The turn PRNG the bake draws from, so a committed row's baked value is deterministic and replayable. */
  readonly random: RandomSource;
  /** The per-turn FREEZE registry (WAVE MU); absent ⇒ the process volatile-only registry. */
  readonly registry?: MacroRegistry | undefined;
  /** The caller's sink for the record of what this bake froze (D129-F). */
  readonly freezes?: MacroFreeze[] | undefined;
  /** A PRIOR record to REPLAY (D129-F freeze-at-selection): matched occurrences reproduce their stored value
   *  instead of drawing, so re-freezing an already-frozen body is byte-identical and consumes no entropy. */
  readonly frozenMacros?: readonly MacroFreeze[] | undefined;
}

/** ONE authoring home's macro defs + the source ref its attribution carries: the resolved preset (null only for the
 *  built-in default), the game's chat id for the game group, one plugin's id for a plugin group. */
export interface UserMacroDefGroup<K extends MacroSourceKind> {
  readonly source: MacroSourceOf<K>;
  readonly defs: readonly UserMacroDef[];
  /** The defs that are second names for another def of the group (a plugin macro's legacy spelling), so the trace
   *  attributes them to it. Absent on a group whose defs are all macros of their own. */
  readonly aliases?: readonly PluginMacroAlias[] | undefined;
}

/** The inputs to `buildTurnUserMacros` — the per-turn user-macro registry build (WAVE MU delivery). The two
 *  authoring homes (D345) ride SEPARATE groups rather than one pre-merged list: the collision
 *  policy is law, not a caller's choice, so `buildTurnUserMacros` owns it (see its header). */
export interface BuildTurnUserMacrosArgs {
  /** The active preset's authored macro defs (`foreign.promptConfig.userMacros`) + the resolved preset id. */
  readonly preset: UserMacroDefGroup<"preset">;
  /** The GAME's authored macro defs (`rpg_games.config.userMacros`, via `ChatRpgOps.resolveUserMacros`) +
   *  the game's chat id. Absent ⇒ a non-game chat (byte-identical to preset-only). */
  readonly game?: UserMacroDefGroup<"game"> | undefined;
  /** The turn AUTHOR's PLUGIN macros, already resolved to values by the plugin
   *  plane (`ChatContext.pluginMacros`). A THIRD authoring home, and the only one whose names are HOST-assigned
   *  (`plugin_<slug'>_<name>`), which is why it needs no shadow policy: it cannot collide with a builtin, and a
   *  preset/game def that deliberately spells the same name simply wins by registering first. Absent ⇒ a chat
   *  with no plugin macros, byte-identical to preset+game only. */
  readonly plugin?: readonly UserMacroDefGroup<"plugin">[] | undefined;
  /** Plugin macros a PREVIEW lists without resolving: their names land in the trace as deferred entries and nowhere
   *  in the registry, so a render leaves them as it always did. A real turn passes {@link BuildTurnUserMacrosArgs.plugin}. */
  readonly pluginNames?: readonly PluginMacroNames[] | undefined;
  /** The per-chat input picks bag — macro NAME → input name → pick. `{}` is fully functional (unpicked
   *  inputs resolve their per-kind defaults; a random-pick pool falls back to ALL options). Keyed by NAME,
   *  never by source: a pick made while the PRESET owned `{{mood}}` keeps applying when a game def shadows
   *  it (same name, same input name ⇒ the same answer — the pane asks one question per name). */
  readonly values: UserMacroValues;
  /** The slot's persisted draw record on a swipe/continue turn (`loadSlotTarget.macroDraws`) — replayed
   *  byte-exact so a re-generation resolves the identical draw. Absent ⇒ a fresh-draw turn. */
  readonly frozenDraws?: UserMacroDraws | undefined;
  /** The seeded turn PRNG (`deps.prng`) — fresh random-pick draws ride it; NEVER ambient entropy. */
  readonly prng: RandomSource;
}

/** Build the per-turn user-macro registries and draw record; `null` for the empty-defs fast path. */
export type BuildTurnUserMacrosOp = (args: BuildTurnUserMacrosArgs) => TurnUserMacros | null;

/** Each whole name and its words, empties dropped and repeats removed: the allow list a server's word list leaves alone. */
export type NameWordsOp = (names: readonly string[]) => readonly string[];

/** The `buildTurnUserMacros` product — the per-turn registry pair + the effective draw record + refusals. */
export interface TurnUserMacros {
  /** The per-turn RENDER registry: `createDefaultRegistry()` + the accepted defs (input bindings baked in). */
  readonly registry: MacroRegistry;
  /** The per-turn FREEZE registry: `createVolatileOnlyRegistry()` + the same defs/bindings — the SEND
   *  volatile bake + greeting freeze resolve user macros in composer/greeting text against the SAME
   *  bindings the section walk sees (one input resolution per turn). */
  readonly freezeRegistry: MacroRegistry;
  /** The EFFECTIVE draw record (frozen ∪ fresh) the engine persists onto every committed variant. */
  readonly draws: UserMacroDraws;
  /** Refused defs (name collision / bad name), each with the home that offered it — the caller logs these loud
   *  at turn time (D53). The ruled game-over-preset shadow is not a refusal and is not here. */
  readonly rejected: readonly MacroSliceRejection[];
  /** What the assembly trace reports: every registered macro, and every macro that lost its name, the
   *  shadowed preset defs included. */
  readonly trace: MacroSlice;
}
