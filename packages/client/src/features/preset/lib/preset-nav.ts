// The preset EDITOR's view registry + the static generation-select vocabularies (UI-Arch
// §4.2 Presets row, an owner decision): the two-level tree (4 groups × 10
// leaves) COLLAPSES to FIVE FLAT VIEWS — Params · Prompt · Actions · Data · Transforms — one `Tabs` level,
// each view one scrolling column. §6.2's regroup fixed leaf-sprawl by grouping; this fixes what grouping
// could not (the leaves themselves were too small to be tabs — a tab per radio group). Registry-as-data:
// the ONE strip renders from `PRESET_EDITOR_VIEWS` and the view-id union derives from the tuple
// (§11.1 derive-don't-respell). The ACTIVE view is section state (`presetEditorView`, #state) so CONTEXT
// can project per-view; this tuple owns the vocabulary + the default (the strip resolves an unset store
// read to `PRESET_EDITOR_VIEWS[0]`). The select vocabularies here are the STATIC enum→label maps
// (thinking-display, names-behavior, continue-postfix, compaction-mode) — the message-role map is the
// shared `#lib/message-role-labels` (the ONE map; features import it, they don't re-spell it) — and the
// DESCRIPTOR-driven sampling/reasoning/verbosity vocab is NOT here (it lives in capability-panel-model.ts,
// iterated from `ModelCapabilityView` — the panel GATE).

import type { ReasoningDisplayMode, ReasoningExecutionMode } from "@orb/contracts/inference";
import { REASONING_DISPLAY_MODES, REASONING_EXECUTION_MODES } from "@orb/contracts/inference";
import type { CarryReasoning, CompactionMode, ContinuePostfix, NamesBehavior, PromptSectionId } from "@orb/contracts/preset";
import { CARRY_REASONING_MODES, COMPACTION_MODES, CONTINUE_POSTFIX_TYPES, NAMES_BEHAVIOR } from "@orb/contracts/preset";
import type { SelectItems, SelectOption } from "@orb/ui/select/items";
import { selectPresetSection, setPresetEditorView } from "#state";
import { PRESET_EDITOR_VIEW_LABELS } from "./preset-names.ts";

export type PresetEditorView = Readonly<Pick<(typeof PRESET_EDITOR_VIEW_TUPLE)[number], "id"> & { label: string }>;

const PRESET_EDITOR_VIEW_TUPLE = [
  { id: "params", label: PRESET_EDITOR_VIEW_LABELS.params },
  { id: "prompt", label: PRESET_EDITOR_VIEW_LABELS.prompt },
  { id: "actions", label: PRESET_EDITOR_VIEW_LABELS.actions },
  { id: "data", label: PRESET_EDITOR_VIEW_LABELS.data },
  { id: "transforms", label: PRESET_EDITOR_VIEW_LABELS.transforms },
] as const;

type PresetEditorViewId = (typeof PRESET_EDITOR_VIEW_TUPLE)[number]["id"];

/** THE CROSS-VIEW SECTION DOOR (crunch-list O-13). A rack section is only reachable in the PROMPT view, so
 *  every "go to that section" affordance elsewhere on the surface — the Actions header's Guided-instruction
 *  cross-link, the Actions readout's marker name — has to do BOTH halves: switch the view AND write the
 *  selection. Selecting alone is what made the Actions button read as dead (the row it selected was in a
 *  view the click never opened), and it is the navigation the readout's own note promises verbatim
 *  ("Clicking the name selects that row in Prompt").
 *
 *  It writes through the SAME two store actions the tab strip and the rack use (§16 row 10 / row 19) — one
 *  writer each, no second navigation surface. */
export function openSectionInPrompt(sectionId: PromptSectionId): void {
  setPresetEditorView(PROMPT_VIEW);
  selectPresetSection(sectionId);
}

/** The ONE tab strip's views, in render order. `[0]` is the default the strip resolves an unset store
 *  read to — the default lives WITH the vocabulary, never re-spelled in the state store. */
export const PRESET_EDITOR_VIEWS: readonly PresetEditorView[] = PRESET_EDITOR_VIEW_TUPLE;

/** The view that owns the rack — read from the tuple, never re-spelled, so `openSectionInPrompt` cannot
 *  drift from the strip's own vocabulary. */
const PROMPT_VIEW: PresetEditorViewId = "prompt";

// ── The static enum→label select vocabularies (the non-descriptor knobs) ────────────────────────────

// Each mode by what the reader sees: the vendor returns a summary, no reasoning text, or a note between tool calls.
const THINKING_DISPLAY_LABELS: Record<ReasoningDisplayMode, string> = {
  summarized: "Show a summary",
  omitted: "Don't show reasoning",
  updates: "Show progress updates",
};
const UNOFFERED_DISPLAY_GLOSS = "This model doesn't offer it, so it isn't sent.";

/** The Reasoning-display items for the modes a model offers (`reasoning.displayModes`), in the canonical order. A
 *  stored mode the model lacks (a preset made on another model) stays listed, disabled, so the select names it. */
export function thinkingDisplayItems(offered: readonly ReasoningDisplayMode[], stored?: string): readonly SelectOption[] {
  return REASONING_DISPLAY_MODES.filter((value) => offered.includes(value) || value === stored).map((value) =>
    offered.includes(value)
      ? { value, label: THINKING_DISPLAY_LABELS[value] }
      : { value, label: THINKING_DISPLAY_LABELS[value], disabled: true, description: UNOFFERED_DISPLAY_GLOSS },
  );
}
/** The label an UNSET Reasoning-display select GHOSTS (side-eye F-05). The VALUE comes from the effective
 *  read (the model's own resolved display mode), so a reading this build does not know prints ITSELF rather
 *  than a fabricated label — the read stays the authority on its own vocabulary. */
export const thinkingDisplayLabel = (value: string): string =>
  value in THINKING_DISPLAY_LABELS ? THINKING_DISPLAY_LABELS[value as ReasoningDisplayMode] : value;

// How a reasoning model executes a turn: its own standard path, or OpenAI's `pro`, which spends more model work
// before the answer (docs/law/openai-api-surface.md, Reasoning).
const REASONING_MODE_LABELS: Record<ReasoningExecutionMode, string> = {
  standard: "Standard",
  pro: "Pro",
};
const UNOFFERED_REASONING_MODE_GLOSS = "This model doesn't offer it on this route, so it isn't sent.";

/** The execution-mode items for the modes a model offers on this route (`reasoning.executionModes`). A stored mode
 *  the route lacks (a preset made on another model) stays listed, disabled, so the select names it. */
export function reasoningModeItems(offered: readonly ReasoningExecutionMode[], stored?: string): readonly SelectOption[] {
  return REASONING_EXECUTION_MODES.filter((value) => offered.includes(value) || value === stored).map((value) =>
    offered.includes(value)
      ? { value, label: REASONING_MODE_LABELS[value] }
      : { value, label: REASONING_MODE_LABELS[value], disabled: true, description: UNOFFERED_REASONING_MODE_GLOSS },
  );
}
/** The label an UNSET Reasoning-mode select GHOSTS: the value the effective read resolved, printed by its own name. */
export const reasoningModeLabel = (value: string): string => (value in REASONING_MODE_LABELS ? REASONING_MODE_LABELS[value as ReasoningExecutionMode] : value);

const CARRY_REASONING_LABELS: Record<CarryReasoning, string> = {
  off: "Off",
  "tool-chain": "Tool chain",
  conversation: "Conversation",
};
/** The Reasoning-carry items: every rung, in the order the contract states them. */
export const CARRY_REASONING_ITEMS: readonly SelectOption[] = CARRY_REASONING_MODES.map((value) => ({ value, label: CARRY_REASONING_LABELS[value] }));
/** The label an UNSET Reasoning-carry select GHOSTS: the rung an absent setting reads as. */
export const carryReasoningLabel = (value: CarryReasoning): string => CARRY_REASONING_LABELS[value];

// THE MODE NAME IS THE LABEL (owner ruling O-4, applied here by side-eye 2026-08-22 P2-5). These carried
// the same "<Mode> — <what it does>" shape O-4 already killed on the compaction select below, and it broke
// the same way: the trigger renders the picked option inline inside `--width-control-col`, a FIXED 200px
// column (UIP-404 — the fixed column is what makes every settings row's control share one edge), so
// "Content — always prefix “Name: ”" measured scrollWidth 236 against clientWidth 154 and rendered
// `Content — always p…` — indistinguishable from the sibling option that also starts "Content — always",
// with ~240px of empty gutter beside it. A closed select exists to state its current setting; this one
// required opening it to find out what it said. The teaching moves to the field's hint, where it costs no
// width (§4.1), and the fixed control column is left alone.
const NAMES_BEHAVIOR_LABELS: Record<NamesBehavior, string> = {
  none: "None",
  default: "Default",
  content: "Content",
  completion: "Completion",
};
export const NAMES_BEHAVIOR_ITEMS: SelectItems = NAMES_BEHAVIOR.map((value) => ({
  value,
  label: NAMES_BEHAVIOR_LABELS[value],
}));
/** The label an UNSET Speaker-names select GHOSTS (side-eye F-05) — the same map the options read. */
export const namesBehaviorLabel = (value: NamesBehavior): string => NAMES_BEHAVIOR_LABELS[value];

const CONTINUE_POSTFIX_LABELS: Record<ContinuePostfix, string> = {
  none: "None",
  space: "Space",
  newline: "Newline",
  "double-newline": "Double newline",
};
export const CONTINUE_POSTFIX_ITEMS: SelectItems = CONTINUE_POSTFIX_TYPES.map((value) => ({
  value,
  label: CONTINUE_POSTFIX_LABELS[value],
}));
/** The label an UNSET Continue-delimiter select GHOSTS (side-eye F-05). */
export const continuePostfixLabel = (value: ContinuePostfix): string => CONTINUE_POSTFIX_LABELS[value];

// SHORT LABELS (owner ruling O-4). These are SELECT OPTION labels — the trigger renders the picked one
// inline, and "Default — Managed — summarize into a memory marker at a threshold" ran past the control
// column and truncated mid-sentence. The mode NAME is the label; what each mode DOES rides the row's hover
// hint (§4.1's rule: the datum is visible, the teaching costs no width).
//
// The old label also carried the O-5 VOCAB LIE: compaction writes `chats.compactSummary`/`compactedAtSeq`
// — its own chained COMPACTION marker spliced into the top history slot — and never feeds the Memory plane
// (remembered past events, a different system). The domain's own noun is "compaction marker"
// (`domain/chat/verbs/compaction.ts`), and that is what every preset-side copy site now says.
const COMPACTION_MODE_LABELS: Record<CompactionMode, string> = {
  auto: "The model's app",
  managed: "Orbweaver",
};
export const COMPACTION_MODE_ITEMS: SelectItems = COMPACTION_MODES.map((value) => ({
  value,
  label: COMPACTION_MODE_LABELS[value],
}));
/** The label for a compaction mode (the preset UI derives its unset-placeholder from `DEFAULT_COMPACTION_MODE`). */
export const compactionModeLabel = (mode: CompactionMode): string => COMPACTION_MODE_LABELS[mode];
