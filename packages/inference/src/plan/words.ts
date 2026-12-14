// A turn's word lists and inline extras (D358), expanded into the two knobs every route already carries: a ban entry
// joins `bannedStrings`, every other entry joins `logitBias` at its effect, keyed by its phrase. What then happens to
// each phrase is the route's: the native phrase ban on a qualifying own server (`backends/openai-compat/phrase-ban.ts`),
// the server's own ban or bias, or the named drop the planners already report.
//
// Rulings this file holds:
// - A metered row never uses the library's lists; it says so once. The preset's own extras still ride as the knobs.
// - A list the library does not hold under the attached name is a named drop, never a silent one.
// - The slop list rides by name on an antislop proxy (D359), which holds its own copy. Anywhere else its phrases are
//   pushed down at its effect, never banned, and only on a turn that states the names to leave alone, as on the proxy. A
//   turn that states none sends no slop list and names that drop (`no-names`), as the preset screen's preview does.
// - The names the turn states (the room's characters and the user) are an allow list: an entry that is one of them, by
//   `wordPhraseKey`, never rides. An entry that only holds a name inside it does ("always" for a character named Al).
//   A ban skipped that way is a named drop (`name-in-room`), one per attached list and one for the preset's own phrases,
//   since the user asked for that ban by hand; a slop list's skip is its design and stays quiet. The room hears the
//   knob, the cause and the list's id, never its name or a phrase: a list name is the host's free text, so the host's
//   client names the list from its own library.
// - On a row no offered route of which takes word bias or banned phrases, the lists and the extras are hidden controls,
//   and a hidden stored value leaves the turn as if unset (D68). A list some route takes expands, and a route that then
//   cannot carry it names its drop, so a list never leaves a turn silently because of the route it went out on. A slop list the row cannot take keeps riding by name, so the
//   route's planner names its drop as it always has.
// - The preset's extras outrank the lists for a phrase both hold; a ban outranks any other effect.

import type { SamplerKnob } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { CapabilityKnob, UserIntent } from "@orb/contracts/preset";
import { statesKnob } from "@orb/contracts/preset";
import type { WordEntry, WordListView } from "@orb/contracts/word-lists";
import { isBanEffect, WORD_EFFECT_DEFAULT, wordPhraseKey } from "@orb/contracts/word-lists";
import type { ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationOf, routesOf } from "../contract/resolved.ts";
import { routeSendsKnob } from "./sampling.ts";
import { TOKEN_ID_KEY } from "./tokenize.ts";

/** The knobs the expansion reads and writes. */
type WordKnobs = Pick<UserIntent, "wordLists" | "wordExtras" | "bannedStrings" | "logitBias" | "slopList">;

/** What the expansion reads off the turn's row. */
export interface WordRow {
  /** The row's antislop proxy holds the slop list by name. */
  readonly antislop: boolean;
  /** A metered service: the library's lists are not used. */
  readonly metered: boolean;
  /** The model takes word lists and extras, and the slop list; a control it cannot take is hidden, so its stored value
   *  is unset. */
  readonly listsStated: boolean;
  readonly slopStated: boolean;
  /** The names the turn leaves alone; absent states none. */
  readonly names: readonly string[] | undefined;
}

/** The facts the expansion reads off `connection`, with the names the turn leaves alone. They are read over every offered
 *  route, as the turn's stated params are ({@link statedOnConnection}): the lists expand before the route is chosen, so a
 *  list any route takes rides into the choice, and a route that then cannot carry its knobs names the drop. */
export function wordRowOf(connection: Resolved, names: readonly string[] | undefined): WordRow {
  const routes = routesOf(connection);
  // A route takes a knob its model states only where its own sampling plan sends the knob that carries it: a stated
  // knob the plan never writes would make the readout call a list taken where every send drops it.
  const takes = (knob: CapabilityKnob, carriers: readonly SamplerKnob[]): boolean =>
    routes.some((route) => statesKnob(generationOf(route), knob) && (route.features.antislop || carriers.some((carrier) => routeSendsKnob(route, carrier))));
  return {
    antislop: routes.some((route) => route.features.antislop),
    metered: connection.provider.metered,
    listsStated: takes("wordLists", WORD_LIST_CARRIERS),
    slopStated: takes("slopList", SLOP_CARRIERS),
    names,
  };
}

// The samplers a list's phrases ride: banned phrases and word bias. The slop list's phrases ride word bias away from an
// antislop proxy, which takes the list by name.
const WORD_LIST_CARRIERS = ["bannedStrings", "logitBias"] as const satisfies readonly SamplerKnob[];
const SLOP_CARRIERS = ["logitBias"] as const satisfies readonly SamplerKnob[];

/** The knobs after expansion: the list fields are gone, and their phrases ride in the knobs every route reads. */
export type ExpandedWords<K extends WordKnobs> = Omit<K, keyof WordKnobs> & {
  readonly bannedStrings?: string[];
  readonly logitBias?: Record<string, number>;
  readonly slopList?: string;
};

const METERED_LISTS_UNUSED = "word lists ignored: this connection is a metered service, and its lists run only on your own server";

// The one drop a slop list takes on a turn, or a preview, that states no names: a turn and the readout say the same.
const SLOP_NEEDS_NAMES: ScrubbedWarning = {
  code: WARNING_CODE.samplingKnobDropped,
  knob: "slopList",
  cause: "no-names",
  message: ownText`slop list not sent: this server pushes its phrases down only in a chat that states names`,
};

function missingList(name: string): string {
  return `word list "${name}" ignored: the Word lists library holds no list by that name`;
}

/** The slop list this turn expands itself, or `undefined` when it rides by name or not at all. */
function expandedSlopName(knobs: WordKnobs, row: WordRow): string | undefined {
  return row.antislop || row.metered || !row.slopStated || row.names === undefined ? undefined : knobs.slopList;
}

/**
 * The preset screen's slop list on `row`, which states no names: where a turn expands the slop list itself, the preview
 * names the drop a turn with no names raises, and removes the name so the route's planner does not call it a knob the
 * connection never takes. A list the library does not hold is named missing first, as the turn names it.
 */
export function slopWithoutNames<K extends WordKnobs>(
  knobs: K,
  row: Omit<WordRow, "names">,
  held: ReadonlySet<string>,
): { readonly knobs: Omit<K, "slopList">; readonly warnings: readonly ScrubbedWarning[] } {
  const { slopList, ...rest } = knobs;
  if (slopList === undefined || !takesSlop(row)) {
    return { knobs, warnings: [] };
  }
  return { knobs: rest, warnings: [held.has(slopList) ? SLOP_NEEDS_NAMES : missingSlopList(slopList)] };
}

// Whether a turn on this row expands the slop list itself: an own server without the proxy that states the knob.
function takesSlop(row: Omit<WordRow, "names">): boolean {
  return !(row.antislop || row.metered) && row.slopStated;
}

function missingSlopList(name: string): ScrubbedWarning {
  return { code: WARNING_CODE.samplingKnobDropped, knob: "slopList", cause: "missing-list", message: quotedText(missingList(name), NO_PROVIDER_SECRETS) };
}

/** The library lists a turn's expansion reads, by name. Empty when it reads none, so the caller skips the read. */
export function wordListNamesOf(knobs: WordKnobs, row: WordRow): readonly string[] {
  const attached = row.metered || !row.listsStated ? [] : (knobs.wordLists ?? []);
  // The slop list is read even in a chat that states no names, so a list the library lacks is named missing there too.
  const slop = takesSlop(row) ? knobs.slopList : undefined;
  return [...new Set(slop === undefined ? attached : [...attached, slop])];
}

/** Does the turn carry anything the expansion changes? */
export function carriesWords(knobs: WordKnobs): boolean {
  return (knobs.wordLists?.length ?? 0) > 0 || (knobs.wordExtras?.length ?? 0) > 0 || knobs.slopList !== undefined;
}

// A slop list pushes its phrases down; at the ban end of the scale it pushes at the default instead.
function slopEffect(effect: number): number {
  return isBanEffect(effect) ? WORD_EFFECT_DEFAULT : effect;
}

// Where an entry came from: an attached list by its name, the preset's own phrases, or the slop list.
type EntrySource = { readonly kind: "list"; readonly list: Pick<WordListView, "id" | "name"> } | { readonly kind: "extras" } | { readonly kind: "slop" };

const FROM_EXTRAS: EntrySource = { kind: "extras" };
const FROM_SLOP: EntrySource = { kind: "slop" };

// The drop a ban skipped for naming someone in the room raises, per source. A slop list never bans, so it raises none.
function nameInRoomDrop(source: Exclude<EntrySource, { readonly kind: "slop" }>): ScrubbedWarning {
  return source.kind === "list"
    ? {
        code: WARNING_CODE.samplingKnobDropped,
        knob: "wordLists",
        cause: "name-in-room",
        wordListId: source.list.id,
        message: quotedText(`word list "${source.list.name}": a ban was skipped because its phrase names someone in this chat`, NO_PROVIDER_SECRETS),
      }
    : {
        code: WARNING_CODE.samplingKnobDropped,
        knob: "bannedStrings",
        cause: "name-in-room",
        message: ownText`the preset's own banned phrases: a ban was skipped because its phrase names someone in this chat`,
      };
}

// The entries a turn rides, one per phrase key, in the order the rules rank them.
class EntryRanking {
  readonly entries = new Map<string, WordEntry>();
  /** The drops for bans skipped as names, one per source, in the order the sources were read. */
  readonly nameDrops = new Map<string, ScrubbedWarning>();
  readonly #nameKeys: ReadonlySet<string>;

  constructor(names: readonly string[] | undefined) {
    this.#nameKeys = new Set((names ?? []).map(wordPhraseKey));
  }

  add(entry: WordEntry, source: EntrySource): void {
    const key = wordPhraseKey(entry.phrase);
    if (key.length === 0) {
      return;
    }
    if (this.#nameKeys.has(key)) {
      if (isBanEffect(entry.effect) && source.kind !== "slop") {
        const sourceKey = source.kind === "list" ? `list:${source.list.id}` : source.kind;
        this.nameDrops.set(sourceKey, this.nameDrops.get(sourceKey) ?? nameInRoomDrop(source));
      }
      return;
    }
    const held = this.entries.get(key);
    if (held === undefined || (isBanEffect(entry.effect) && !isBanEffect(held.effect))) {
      this.entries.set(key, entry);
    }
  }
}

// The attached lists' entries, each list the library does not hold named as a drop.
// One expansion's working state: the ranking it fills, the lists it read, its row and the drops it names.
interface Expansion {
  readonly ranking: EntryRanking;
  readonly byName: ReadonlyMap<string, WordListView>;
  readonly row: WordRow;
  readonly warnings: ScrubbedWarning[];
}

function addAttached({ ranking, byName, row, warnings }: Expansion, wordLists: readonly string[]): void {
  if (!row.listsStated) {
    return;
  }
  if (row.metered) {
    if (wordLists.length > 0) {
      warnings.push({ code: WARNING_CODE.samplingKnobDropped, knob: "wordLists", message: ownText`${METERED_LISTS_UNUSED}` });
    }
    return;
  }
  for (const name of wordLists) {
    const list = byName.get(name);
    if (list === undefined) {
      warnings.push({
        code: WARNING_CODE.samplingKnobDropped,
        knob: "wordLists",
        cause: "missing-list",
        message: quotedText(missingList(name), NO_PROVIDER_SECRETS),
      });
      continue;
    }
    for (const phrase of list.entries) {
      ranking.add({ phrase, effect: list.effect }, { kind: "list", list });
    }
  }
}

// The slop list's entries where this turn expands it, and the slop list name that still rides.
function addSlop({ ranking, byName, row, warnings }: Expansion, knobs: WordKnobs): string | undefined {
  // A row that cannot take the slop list keeps the name, so the route's planner names its drop once.
  if (!takesSlop(row)) {
    return knobs.slopList;
  }
  if (knobs.slopList === undefined) {
    return undefined;
  }
  // A list the library lacks is named missing first, whatever the names; the preview names it the same way.
  const list = byName.get(knobs.slopList);
  if (list === undefined) {
    warnings.push(missingSlopList(knobs.slopList));
    return undefined;
  }
  // No names stated: an own server without the proxy sends no slop list, as the proxy would not, and says so.
  if (expandedSlopName(knobs, row) === undefined) {
    warnings.push(SLOP_NEEDS_NAMES);
    return undefined;
  }
  for (const phrase of list.entries) {
    ranking.add({ phrase, effect: slopEffect(list.effect) }, FROM_SLOP);
  }
  return undefined;
}

/**
 * `knobs` with its word lists and extras expanded, beside the drops it names. `lists` are the owner's lists read by
 * {@link wordListNamesOf}.
 */
export function expandWords<K extends WordKnobs>(
  knobs: K,
  lists: readonly WordListView[],
  row: WordRow,
): { readonly knobs: ExpandedWords<K>; readonly warnings: readonly ScrubbedWarning[] } {
  const { wordLists, wordExtras, bannedStrings, logitBias, slopList: _slop, ...others } = knobs;
  const expansion: Expansion = { ranking: new EntryRanking(row.names), byName: new Map(lists.map((list) => [list.name, list])), row, warnings: [] };
  // The extras share the lists' control: on a model that hides it, a stored extra leaves the turn as if unset (D68).
  for (const entry of row.listsStated ? (wordExtras ?? []) : []) {
    expansion.ranking.add(entry, FROM_EXTRAS);
  }
  addAttached(expansion, wordLists ?? []);
  const slopList = addSlop(expansion, knobs);
  const banned = [...(bannedStrings ?? [])];
  const bias: Record<string, number> = { ...logitBias };
  for (const entry of expansion.ranking.entries.values()) {
    // A token-id key is an id bias at any effect: a ban of the digits as text would ban the wrong thing.
    if (isBanEffect(entry.effect) && !TOKEN_ID_KEY.test(entry.phrase)) {
      banned.push(entry.phrase);
    } else {
      bias[entry.phrase] = entry.effect;
    }
  }
  return {
    knobs: {
      ...others,
      ...(banned.length > 0 ? { bannedStrings: banned } : {}),
      ...(Object.keys(bias).length > 0 ? { logitBias: bias } : {}),
      ...(slopList !== undefined ? { slopList } : {}),
    },
    warnings: [...expansion.warnings, ...expansion.ranking.nameDrops.values()],
  };
}
