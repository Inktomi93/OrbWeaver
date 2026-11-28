// The Actions view's ROW MODEL — pure, node-safe. Everything the
// list and the drill-in render is DERIVED from `TEMPLATE_DEFS` (the contracts registry): the groups, the
// row copy, the kind badge, the ghost bytes, and which capability fields the editor offers.
//
// This file adds exactly ONE thing the registry cannot carry: WHICH FORM PATH a def edits. A def's `id` is
// either a `GuidedActionKind` (→ `guidedActions.<kind>.{prompt,role,depth}`) or a format-string key (→ the
// plain string at `formatStrings.<key>`), and only the client knows the form shape. The split is derived
// from `GUIDED_ACTION_KINDS`, never a second list of names.
//
// WHY IT IS PURE: the registration cost for a new template stays "one enum member + one def row" (the D117
// shape). Nothing here enumerates templates — it maps over whatever the registry holds.

import type { GuidedActionKind, PromptConfig, TemplateClusterId, TemplateDef, TemplateDefId, TemplateKind } from "@orb/contracts/preset";
import { GUIDED_ACTION_KINDS, TEMPLATE_CLUSTERS, TEMPLATE_DEFS, TEMPLATE_KINDS } from "@orb/contracts/preset";
import type { ProseSlotId } from "@orb/contracts/prose";
import { isPresetProseSlotId, PROSE_SLOTS } from "@orb/contracts/prose";

/** The registry def owns its form address; the row adds only its resolved factory text. */
export interface TemplateRow {
  readonly def: TemplateDef;
  readonly factoryDefault: string;
}

/** One disclosure-banded SUB-CLUSTER inside a group (the Actions-tab IA §2.1) — the registry's own
 *  `cluster` declarations, banded in `TEMPLATE_CLUSTERS` tuple order, rows in registry order within. */
export interface TemplateRowCluster {
  readonly id: TemplateClusterId;
  readonly label: string;
  readonly rows: readonly TemplateRow[];
}

/** One kicker-headed group in the Actions list, in `TEMPLATE_KINDS` order. `rows` are the FLAT
 *  (cluster-less) members; `clusters` are the banded ones — a kind has one or the other in practice, but
 *  the shape permits both so a kind can grow its first band without a shape change. */
export interface TemplateGroup {
  readonly kind: TemplateKind;
  readonly rows: readonly TemplateRow[];
  readonly clusters: readonly TemplateRowCluster[];
}

const GUIDED_KIND_SET: ReadonlySet<string> = new Set<string>(GUIDED_ACTION_KINDS);

/** Which ARM of `TemplateDefId` an id is — the one derivation the whole file's form-path split rides. */
export function isGuidedActionKind(id: TemplateDefId): id is GuidedActionKind {
  return GUIDED_KIND_SET.has(id);
}

/** The GROUP HEADING for one registry kind. The enum member is a code identifier (`steer`, `voice`) — the
 *  kicker over a group of rows is a heading a person reads, so it gets a human plural (side-eye F-30 /
 *  ARIA rec 10). Keyed by the union, so a new kind is a `tsc` error here until it has a label — the D117
 *  registration cost, unchanged. The drill-in header's kind chip wears the same word; the raw member is a wire word and shows nowhere. */
export const TEMPLATE_KIND_LABEL: Record<TemplateKind, string> = {
  steer: "Steers",
  voice: "Voice",
  studio: "Studio",
  format: "Format",
  nudge: "Nudges",
  // The F4 re-home (2026-08-08). The kicker names the SURFACE: every row here reaches the model only in a
  // group room (several characters, or several humans), and that — not "chat" — is what a preset author needs told.
  group: "Group rounds",
  // The rpg re-home (2026-08-08). The kicker names the SURFACE, not the domain enum: every row in this group
  // reaches the model only on a game turn, and that — not "rpg" — is what a preset author needs told.
  teach: "Game teaches",
  // The WRITE-surface twin (PROSE-1 S4). Same rule as `teach`: the kicker names the SURFACE a preset author
  // is actually tuning — these rows reach the model on the STATE ROUND that reads the beat back into the
  // panel, which is a different call from the one the game teaches shape.
  extract: "State tracking",
};

const SHARED_TEMPLATE_LABELS: ReadonlySet<string> = new Set(
  [...Map.groupBy(TEMPLATE_DEFS, ({ label }) => label)].filter(([, defs]) => defs.length > 1).map(([label]) => label),
);

/** The group a template's name must carry, only where another template shares its label: its row and Edit door read alike page-wide otherwise. */
export function templateKindQualifier(def: TemplateDef): string | undefined {
  return SHARED_TEMPLATE_LABELS.has(def.label) ? TEMPLATE_KIND_LABEL[def.kind] : undefined;
}

// The BAND label over one sub-cluster (the Actions-tab IA §2.1) — keyed by the contracts union, so a new
//  cluster id fails `tsc` HERE until labeled: the `TEMPLATE_KIND_LABEL` registration shape, one level down.
//  Kicker-voiced copy a person reads (the bands are the map; the rows inside no longer re-say these nouns —
//  X-7 anti-echo). Owner-vetoable chrome copy, deliberately ALL in this one file.

const TEMPLATE_CLUSTER_LABEL: Record<TemplateClusterId, string> = {
  round: "Round framing",
  scene: "The scene plane",
  party: "Party & trackers",
  planes: "Inventory, quests & journal",
  tools: "Tool descriptions",
  refs: "The ref block",
};

/** The tab's teaching sentence (the Actions-tab IA §2.5). Its predecessor taught `{{input}}` steering —
 *  true for 9 of 67 rows; the `{{input}}` teaching lives where it is true per-row (the drill-in's token
 *  vocabulary and its missing-`{{input}}` warning). Homed HERE with the other reword-able chrome copy. */
export const ACTIONS_TAB_TEACH = "Every prompt template this preset authors. Select a row to see where it lands, drill in to edit it.";

/** WHERE a kind's bytes reach the model — the readout's DELIVERY PATH dispatch (the Actions-tab IA §2.3,
 *  derived from the LIVE assembly code, receipts in the design doc §1). `marker` renders the standing
 *  `guided_instruction` cluster (health · position · role · cross-link); `static` renders the kind's own
 *  truth. Exhaustive over `TemplateKind`, so a new kind fails `tsc` here until its delivery is stated —
 *  which is precisely how the teach/extract rows shipped a FALSE marker cluster for a night.
 *
 *  Consumers narrow the exported value below on `.kind`; none needs this local alias's name. */
type TemplateDelivery =
  | { readonly kind: "marker" }
  | {
      readonly kind: "static";
      /** The channel datum ("The game turn") — the static arm's answer to the marker arm's name row. */
      readonly channel: string;
      /** The delivery sentence. The selected row's own `fires` line renders beneath it as the specific. */
      readonly body: string;
    };

export const TEMPLATE_KIND_DELIVERY: Record<TemplateKind, TemplateDelivery> = {
  // The guided family: a `system`-role steer rides the `{{guided_instruction}}` marker (loud injection
  // fallback when the preset lacks it); user/assistant roles ride a depth-N injection. The marker cluster
  // stays the load-bearing "will my steer LAND" fact for all three kinds.
  steer: { kind: "marker" },
  voice: { kind: "marker" },
  studio: { kind: "marker" },
  nudge: {
    kind: "static",
    channel: "The next user turn",
    body: "Appended to the history as the newest user-role turn when its action fires with nothing typed. It rides the turn itself. The Guided instruction marker plays no part.",
  },
  format: {
    kind: "static",
    channel: "The outgoing wire",
    body: "Applied by the assembler wherever the wire's shape calls for it. Wrapping an injection, marking the history's start, or cueing a continuation.",
  },
  group: {
    kind: "static",
    channel: "The group room",
    body: "Applied by the assembler in a room with several characters or several humans. The co-speaker card headings into the card walk, the person heading over each other human's persona in the persona prompt, the round and narrator nudges as the round's trailing user turn.",
  },
  teach: {
    kind: "static",
    channel: "The game turn",
    body: "Composed into the steering reminder. One system note near the prompt's tail, rebuilt every game turn. Fires only while this preset drives a chat with a game running.",
  },
  extract: {
    kind: "static",
    channel: "The state round",
    body: "A separate extraction call after each beat records the tracked state (a folded game mounts it on the turn's terminal tools). These bytes never enter the chat prompt itself.",
  },
};

/** The BOUND gloss's fire-time tail, per kind — the phrase after the surviving-token list. Its predecessor
 *  said "they fill in when you click" for every row; only the guided family fires on a click. */
export const TEMPLATE_KIND_FIRE_TIME: Record<TemplateKind, string> = {
  steer: "they fill in when you fire the action",
  voice: "they fill in when you fire the action",
  studio: "they fill in when you fire the action",
  nudge: "they fill in when the nudge fires",
  format: "they fill at assembly, per turn",
  group: "they are spliced per character or person at assembly",
  teach: "they resolve on each game turn",
  extract: "they are spliced from game data at the state round",
};

function templateRow(def: TemplateDef): TemplateRow {
  return { def, factoryDefault: PROSE_SLOTS[def.defaultSlot].text };
}

// Does a row match the tab's filter? Over the two strings a reader can SEE (label + fires) — matching
//  hidden fields would make rows appear for no visible reason. `""` matches everything (no filter).

function templateRowMatches(row: TemplateRow, filter: string): boolean {
  const needle = filter.trim().toLowerCase();
  if (needle === "") {
    return true;
  }
  return row.def.label.toLowerCase().includes(needle) || row.def.fires.toLowerCase().includes(needle);
}

/** The whole list, grouped by the registry's own `kind` in tuple order, filtered by the tab's filter box
 *  (`""` = everything). Within a group, rows DECLARING a cluster band under it (in `TEMPLATE_CLUSTERS` tuple
 *  order, registry order within); the rest render flat above the bands. A kind — or a cluster — with no
 *  matching rows yields no group/band (an empty kicker over nothing is chrome; a band with zero matches
 *  while filtering would be a door onto nothing). */
export function templateGroups(filter = ""): readonly TemplateGroup[] {
  return TEMPLATE_KINDS.map((kind): TemplateGroup => {
    const members = TEMPLATE_DEFS.filter((def) => def.kind === kind)
      .map(templateRow)
      .filter((row) => templateRowMatches(row, filter));
    return {
      kind,
      rows: members.filter((row) => row.def.cluster === undefined),
      clusters: TEMPLATE_CLUSTERS.map((id) => ({
        id,
        label: TEMPLATE_CLUSTER_LABEL[id],
        rows: members.filter((row) => row.def.cluster === id),
      })).filter((cluster) => cluster.rows.length > 0),
    };
  }).filter((group) => group.rows.length > 0 || group.clusters.length > 0);
}

/** The row for one def id, or `undefined` when the id is stale (a drilled row whose def vanished). */
export function templateRowById(id: string): TemplateRow | undefined {
  const def = TEMPLATE_DEFS.find((entry) => entry.id === id);
  return def === undefined ? undefined : templateRow(def);
}

/** WHICH row the Actions surface is INSPECTING, from the raw store id — the selected row, else the registry's
 *  first (which is also the row at the top of the list, so the default is what the eye already lands on). A
 *  STALE id takes the same fallback rather than blanking the panel.
 *
 *  ONE HOME, and that is the whole point (side-eye 2026-08-08 P2). The readout owned this fallback privately,
 *  so with nothing selected it printed row 1's delivery path and resolved preview as authoritative CONTEXT
 *  while the list beside it highlighted NOTHING — the reader was given a specific answer with no way to see
 *  which question it answered. Both panes derive the inspected row from here now, so "the highlighted row"
 *  and "the row the readout describes" cannot disagree, at open or ever.
 *
 *  `TEMPLATE_DEFS` is a non-empty const tuple, so the fallback always resolves — there is no empty-registry
 *  arm to fake, and the return type says so. */
export function inspectedTemplateRow(selectedId: string | null): TemplateRow {
  const picked = selectedId === null ? undefined : templateRowById(selectedId);
  return picked ?? templateRow(TEMPLATE_DEFS[0]);
}

/** The bytes a preset STORES for one template id — the same "which form path" answer this file already owns,
 *  applied to a saved config instead of a live form. The readout's unbound preview reads through here so it
 *  and the Actions row can never print two different templates for one row. `""` = nothing stored, which
 *  means "the shipped default rides" (the storage semantic everywhere in this schema) — the caller ghosts it
 *  through {@link templatePreview}, exactly as the row does. */
export function templateStoredText(config: PromptConfig, id: string): string {
  const row = templateRowById(id);
  if (row === undefined) {
    return "";
  }
  const defId = row.def.id;
  // `TemplateDefId` has three arms, each with its own predicate — the last one narrows to `FormatStringKey`
  // by elimination rather than by an assertion.
  if (isGuidedActionKind(defId)) {
    return config.guidedActions?.[defId].prompt ?? "";
  }
  if (isPresetProseSlotId(defId)) {
    return config.prose[defId]?.text ?? "";
  }
  return config.formatStrings?.[defId] ?? "";
}

/** The next whole `prose` record after ONE KEYSTROKE in a framing template. The preset form's values are a
 *  `PromptConfig`, and a slot id contains DOTS — which TanStack Form reads as a value PATH — so a framing row
 *  cannot be bound with an `AppField` on a `prose.<id>.text` name; it writes the record wholesale at the
 *  single-segment path `prose`, the same way the delivery cluster writes role/depth. Storage keeps the
 *  canonical slot-id key (an id is the key a host's override is stored under — never a dashed alias here,
 *  where the value IS the stored blob).
 *
 *  THE TEXT IS STORED VERBATIM — no trim, no delete-on-blank. This is a DRAFT write feeding a CONTROLLED
 *  textarea, so anything this function refuses to keep, React hands straight back to the field on the next
 *  render: an earlier version trimmed here and the editor became untypeable — every space and newline the
 *  author pressed was erased on the very next keystroke (`Note x` → `Notex`, `a⏎b` → `ab`), so multi-word
 *  text could only arrive by PASTE. Normalization is a SAVE-boundary act and lives in
 *  `preset-editor-model`'s `normalizePresetProse`, exactly where the empty-compaction strip already lives.
 *  This is also how the `formatStrings` rows have always behaved (a plain `AppField` stores what you type);
 *  the framing rows now match them instead of inventing a stricter keystroke.
 *
 *  `baseVersion` is stamped on every draft: any save re-stamps, which is what "keep mine" means. */
export function proseTemplateDraft(config: PromptConfig, id: ProseSlotId, value: string): PromptConfig["prose"] {
  return { ...config.prose, [id]: { text: value, baseVersion: PROSE_SLOTS[id].version } };
}

// This file stays node-safe, so a completion row is spelled structurally; every row of `@orb/ui/macro-textarea` satisfies it.
interface TemplateMacro {
  readonly name: string;
  readonly category?: string;
  readonly description?: string;
}

// One array per input: the completion's fuzzy index and the diagnostics registry are both keyed by the array's identity.
const proseSlotMacros = new Map<ProseSlotId, readonly TemplateMacro[]>();
const fieldSuggestions = new WeakMap<readonly TemplateMacro[], Map<TemplateDefId, readonly TemplateMacro[]>>();

/** The macros a prose slot's own template field knows: the tokens the slot replaces with its own value. */
export function proseSlotMacroSuggestions(slotId: ProseSlotId): readonly TemplateMacro[] {
  const known = proseSlotMacros.get(slotId);
  if (known !== undefined) {
    return known;
  }
  const built = PROSE_SLOTS[slotId].requiredMacros.map((macro) => ({
    name: macro.replaceAll(/[{}]/gu, ""),
    category: "slot",
    description: "Replaced with this slot's own value when the prompt is built.",
  }));
  proseSlotMacros.set(slotId, built);
  return built;
}

/** What a template row's field knows: `base` plus the splice tokens the row declares (`{{note}}`, `{{input}}`), so the field's
 *  completion offers them and its diagnostics do not call them unknown. The field, its flagged lines and the readout beside it
 *  all read this one list. */
export function templateFieldSuggestions<Row extends TemplateMacro>(def: TemplateDef, base: readonly Row[]): readonly (Row | TemplateMacro)[] {
  const known = fieldSuggestions.get(base)?.get(def.id);
  if (known !== undefined) {
    return known;
  }
  const declared = new Set(base.map(({ name }) => name));
  const splice: TemplateMacro[] = [];
  for (const capability of def.caps) {
    if (capability.kind !== "tokens") {
      continue;
    }
    for (const token of capability.tokens) {
      const name = token.replaceAll(/[{}]/gu, "");
      // A token that is also a chat macro (`{{user}}`, `{{char}}`) keeps the catalog's own row.
      if (!declared.has(name)) {
        declared.add(name);
        splice.push({ name, category: "slot", description: "Filled in by the assembler when this template is used." });
      }
    }
  }
  const merged = splice.length === 0 ? base : [...base, ...splice];
  const byDef = fieldSuggestions.get(base) ?? new Map<TemplateDefId, readonly TemplateMacro[]>();
  byDef.set(def.id, merged);
  fieldSuggestions.set(base, byDef);
  return merged;
}

/** Default / Customized — the state chip's derivation, shared by the row and the drill-in. EMPTY IS THE
 *  DEFAULT (the landed `guidedFooterState` semantic, §16 row 24): clearing the field IS the reset, so an
 *  empty template reads "Default" exactly like an untouched one. */
export function isCustomized(value: string | undefined, factoryDefault: string): boolean {
  const text = value ?? "";
  return text.trim() !== "" && text !== factoryDefault;
}

/** The row's one-line mono preview: the author's text when they wrote one, else the ghosted default. */
export function templatePreview(value: string | undefined, factoryDefault: string): string {
  const text = value ?? "";
  return text.trim() === "" ? factoryDefault : text;
}
