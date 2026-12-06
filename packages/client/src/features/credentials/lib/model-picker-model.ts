// The ModelPicker's pure model (inference program §5.3a Essential tier: "model (listed; typed fallback with its
// copy)", §7.4 for the policy). Ported from the picker the inference cut-over deleted: the render cap spent
// across provider groups, price and context formatting, the Vision/Tools chip filter and the Recent-pool
// resolve. Beside those, the picker's INPUT: it never reads a catalog itself — its caller hands it a
// `ModelCatalogSource` (loading · listed · failed · unlisted), so the saved-key path (`connection.catalogModels`)
// and the draft read (`connection.draftCatalogModels`, an endpoint or the built-in provider) feed one control
// through one shape. The device-local Recent MRU's persistence lives in `state/recent-models-store.ts`.
//
// THE TYPED-ID POLICY IS THE PROVIDER'S CATALOG STRATEGY (§7.4). A `url` catalog is a fetched list that can lag
// the provider, so a typed id is always offered beside it and saved `unlisted`. A `builtin` catalog
// IS the set the in-process runtime can run, so a typed id there names a model nothing can load.

import type { ModelCatalogEntry, ModelCheck, ModelKind, ModelListing, ModelRetirement, ProviderDef, TokenPricing } from "@orb/contracts/inference";
import { TOOLS_PARAMETER } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import { isSpaceChar, trimEndWhile } from "@orb/kit/strings";
import type { MODEL_MARKS } from "./credentials-names.ts";
import { KEY_REFUSED_MODEL_NOTICE, MODEL_PRICE_WORDS, MODEL_RETIRES_LABEL, MODEL_SUCCESSOR_LABEL } from "./credentials-names.ts";

/** Where the picker's models come from, as the caller last saw it. `unlisted` is a source with no list to
 *  offer (nothing fetched yet, or no catalog door for this draft); `failed` is a list read that errored.
 *  NOT an exported alias: a feature's `lib/` is not a type home (§7.4), so every reader derives
 *  it from `ModelPickerProps["source"]`, and a new arm is a `tsc` error at each of them. */
type ModelCatalogSource =
  | { readonly status: "loading" }
  | {
      readonly status: "listed";
      readonly models: readonly ModelCatalogEntry[];
      readonly keyUnchecked?: true;
      /** The kinds the list answered without (`ModelListing`'s `missingKinds`). */
      readonly missingKinds?: readonly ModelKind[];
    }
  | { readonly status: "failed"; readonly reason: string; readonly retry: (() => void) | null; readonly keyRefused?: true }
  | { readonly status: "unlisted"; readonly reason: string };

// ── the picker's rows ─────────────────────────────────────────────────────────────────────────────────

/** One row as the picker searches, groups and renders it: the catalog entry plus its display label. */
export interface PickerEntry {
  readonly id: string;
  readonly label: string;
  /** The kind the list states, `null` where it states none. */
  readonly kind: ModelKind | null;
  readonly contextLength: number | null;
  /** The route price the catalog states, per million tokens; undefined when it states no input and output price. */
  readonly pricing: TokenPricing | undefined;
  readonly inputModalities: readonly string[];
  /** Empty where the list states no output, which reads as a text model. */
  readonly outputModalities: readonly string[];
  readonly supportedParameters: readonly string[];
  /** When to pick this model over its neighbours, where the catalog says. */
  readonly description: string | null;
  /** The shutdown the list announces, `null` where it announces none. */
  readonly retirement: ModelRetirement | null;
}

/** A catalog row's display name. Most `/v1/models` lists carry no name, so theirs is the id.
 *  Test-anchored module surface; tests
 *  call it directly. */
function modelEntryLabel(entry: Pick<ModelCatalogEntry, "id" | "name">): string {
  return entry.name.trim() === "" ? entry.id : entry.name;
}

/** A catalog entry as a picker row. */
export function pickerEntryOf(entry: ModelCatalogEntry): PickerEntry {
  return {
    id: entry.id,
    label: modelEntryLabel(entry),
    kind: entry.kind ?? null,
    contextLength: entry.contextLength,
    pricing: entry.pricing,
    inputModalities: entry.inputModalities,
    outputModalities: entry.outputModalities ?? [],
    supportedParameters: entry.supportedParameters,
    description: entry.description ?? null,
    retirement: entry.retirement ?? null,
  };
}

/** The sentence a picked model's announced shutdown reads as: the day, and the model the list points to where it names one. */
export function retirementNoticeOf(retirement: ModelRetirement): string {
  const successor = retirement.successor === undefined ? "" : ` ${MODEL_SUCCESSOR_LABEL} ${retirement.successor}`;
  return `${MODEL_RETIRES_LABEL} ${retirement.date}.${successor}`;
}

/** The render cap across ALL provider groups together — a large catalog is sliced so the list never mounts
 *  hundreds of rows. */
const MODEL_PICKER_RENDER_CAP = 50;

const THOUSAND = 1000;
const KIBI = 1024;
const PRICE_FRACTION_DIGITS = 2;

/** Format a context length as a compact human string. A power-of-two window is counted in binary units, the
 *  way the model card states it (32768 → "32K", 131072 → "128K"); a round decimal one in decimal units
 *  (200000 → "200K", 1_000_000 → "1M"). */
export function formatContextLength(contextLength: number | null): string | null {
  if (contextLength === null || contextLength <= 0) {
    return null;
  }
  const unit = contextLength % KIBI === 0 ? KIBI : THOUSAND;
  if (contextLength >= unit * unit) {
    return `${trimZeros(contextLength / (unit * unit))}M`;
  }
  if (contextLength >= unit) {
    return `${trimZeros(contextLength / unit)}K`;
  }
  return String(contextLength);
}

function perMillion(usdPerMTok: number): string {
  return `$${trimZeros(usdPerMTok, PRICE_FRACTION_DIGITS)}/M`;
}

/** The row's input and output price per million tokens; null on an unpriced model. */
export function formatRowPrice(pricing: TokenPricing | undefined): string | null {
  if (pricing === undefined) {
    return null;
  }
  return `${MODEL_PRICE_WORDS.input} ${perMillion(pricing.inputPerMTok)} · ${MODEL_PRICE_WORDS.output} ${perMillion(pricing.outputPerMTok)}`;
}

/** The row detail's cache prices per million tokens, each where the catalog states it; null when it states neither. */
export function formatCachePrice(pricing: TokenPricing | undefined): string | null {
  const parts = [
    ...(pricing?.cacheReadPerMTok === undefined ? [] : [`${MODEL_PRICE_WORDS.cacheRead} ${perMillion(pricing.cacheReadPerMTok)}`]),
    ...(pricing?.cacheWritePerMTok === undefined ? [] : [`${MODEL_PRICE_WORDS.cacheWrite} ${perMillion(pricing.cacheWritePerMTok)}`]),
  ];
  return parts.length === 0 ? null : parts.join(" · ");
}

/** Trim trailing zeros off a fixed-decimal number (15.00 → "15", 2.50 → "2.5"). */
function trimZeros(value: number, maxFractionDigits = 1): string {
  return String(Number(value.toFixed(maxFractionDigits)));
}

/** `true` when an entry advertises image input (the Vision chip / filter). */
export function hasVision(entry: Pick<PickerEntry, "inputModalities">): boolean {
  return entry.inputModalities.includes("image");
}

const IMAGE_OUTPUT = "image";
const AUDIO_OUTPUT = "audio";
const TEXT_OUTPUT = "text";

/** What an entry is when it is not a plain chat model, from its stated kind and output; `null` for a chat model. An
 *  entry whose list states no output reads as a text model. */
export function modelMarkOf(entry: Pick<PickerEntry, "kind" | "outputModalities">): (typeof MODEL_MARKS)[number] | null {
  if (entry.kind === "embedding" || entry.kind === "rerank") {
    return entry.kind;
  }
  const output = entry.outputModalities;
  const text = output.length === 0 || output.includes(TEXT_OUTPUT);
  if (!text && output.includes(IMAGE_OUTPUT)) {
    return "images-only";
  }
  if (output.includes(AUDIO_OUTPUT)) {
    return text ? "makes-audio" : "audio-only";
  }
  return null;
}

/** Whether an entry can answer a chat turn: every mark but `makes-audio` says it cannot. */
export function servesChat(entry: Pick<PickerEntry, "kind" | "outputModalities">): boolean {
  const mark = modelMarkOf(entry);
  return mark === null || mark === "makes-audio";
}

/** The entries in list order with every chat model first, so a chat connection's picks lead the list and its cap. */
export function chatModelsFirst<T extends PickerEntry>(entries: readonly T[]): readonly T[] {
  return [...entries.filter(servesChat), ...entries.filter((entry) => !servesChat(entry))];
}

/** `true` when an entry advertises tool use (the Tools chip / filter). */
export function hasTools(entry: Pick<PickerEntry, "supportedParameters">): boolean {
  return entry.supportedParameters.includes(TOOLS_PARAMETER);
}

/** The chip values, and the filter they apply. */
export const VISION_CHIP = "vision";
export const TOOLS_CHIP = "tools";

const CHIP_TESTS = [
  [VISION_CHIP, hasVision],
  [TOOLS_CHIP, hasTools],
] as const satisfies readonly (readonly [string, (entry: PickerEntry) => boolean])[];

/** The chips this list offers: each one some entry satisfies and some does not. A chip every entry passes changes
 *  nothing, and one no entry passes could only ever empty the list. */
export function offeredChips(entries: readonly PickerEntry[]): readonly string[] {
  return CHIP_TESTS.filter(([, test]) => entries.some(test) && !entries.every(test)).map(([chip]) => chip);
}

/** Apply the active chips the list offers (AND across them) before the render cap. An empty chip set is a
 *  pass-through, and a chip the list no longer offers filters nothing. */
export function filterByChips<T extends PickerEntry>(entries: readonly T[], chips: readonly string[], offered: readonly string[]): readonly T[] {
  const tests = CHIP_TESTS.filter(([chip]) => chips.includes(chip) && offered.includes(chip)).map(([, test]) => test);
  return tests.length === 0 ? entries : entries.filter((entry) => tests.every((test) => test(entry)));
}

// ── provider grouping (the section plan) ──────────────────────────────────────────────────────────────

/** One provider/vendor section of the picker list. */
interface ModelGroup<T> {
  /** The bucket key: an id's vendor prefix (lowercased), `""` for a slash-less id, or the flat list's key. */
  readonly key: string;
  /** `null` for the one headless section of a list whose vendors each hold a single model. */
  readonly heading: string | null;
  readonly entries: readonly T[];
}

/** The grouped render plan: the sections to draw, plus how many pool entries the cap left unrendered. */
export interface GroupedModels<T> {
  readonly groups: readonly ModelGroup<T>[];
  readonly overflow: number;
}

/** The bucket key for a slash-less id (agent-sdk aliases, a hosted provider's bare ids, an endpoint's names). */
const UNPREFIXED_GROUP_KEY = "";

/** The key of the single headless section a list without a multi-model vendor renders as. */
const FLAT_GROUP_KEY = "flat";

/** The floor of rows an admitted group gets, so a many-vendor catalog shows a readable slice of each. */
const MIN_GROUP_ROWS = 3;

/** Vendor slugs whose display name is not the prefix as the ids spell it (measured against the live OR
 *  catalog and the Hugging Face org names an endpoint serves). */
const VENDOR_LABELS: Record<string, string> = {
  ai21: "AI21",
  anthropic: "Anthropic",
  deepseek: "DeepSeek",
  "deepseek-ai": "DeepSeek",
  google: "Google",
  inclusionai: "InclusionAI",
  "meta-llama": "Meta",
  minimax: "MiniMax",
  mistralai: "Mistral AI",
  moonshotai: "Moonshot AI",
  nvidia: "NVIDIA",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  qwen: "Qwen",
  "x-ai": "xAI",
  "z-ai": "Z.AI",
};

/** Vendors that lead the section order — the majors by catalog weight, Anthropic first. */
const VENDOR_PRIORITY: readonly string[] = ["anthropic", "openai", "google", "x-ai", "deepseek", "qwen", "mistralai", "meta-llama"];

/** The vendor prefix as an id spells it — the text before the first "/", or `""` for a slash-less id. */
function vendorPrefixOf(id: string): string {
  const slash = id.indexOf("/");
  return slash > 0 ? id.slice(0, slash) : UNPREFIXED_GROUP_KEY;
}

/** A known vendor's display name, else the prefix exactly as the group's first id spells it. A title-cased
 *  slug invents a spelling no vendor uses ("deepseek-ai" is not "Deepseek Ai"). */
function headingFor(key: string, firstId: string, unprefixedHeading: string): string {
  if (key === UNPREFIXED_GROUP_KEY) {
    return unprefixedHeading;
  }
  return VENDOR_LABELS[key] ?? vendorPrefixOf(firstId);
}

function priorityOf(key: string): number {
  const index = VENDOR_PRIORITY.indexOf(key);
  return index === -1 ? VENDOR_PRIORITY.length : index;
}

/** Whether an entry IS what was typed — its id or its name, whole, case-folded. The one match strong enough
 *  for Enter to take without the user moving to it, and the row the cap never hides. */
export function isExactMatch(entry: Pick<PickerEntry, "id" | "label">, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return needle !== "" && (entry.id.toLowerCase() === needle || entry.label.toLowerCase() === needle);
}

/** Whether a catalog is worth sectioning by vendor: some vendor holds two or more of its models. Decided on
 *  the whole catalog, never a search result, so typing never flips the list between sectioned and flat. */
export function hasMultiModelVendor(entries: readonly Pick<PickerEntry, "id">[]): boolean {
  const seen = new Set<string>();
  return entries.some((entry) => {
    const key = vendorPrefixOf(entry.id).toLowerCase();
    if (seen.has(key)) {
      return true;
    }
    seen.add(key);
    return false;
  });
}

interface RankedSection<T> {
  readonly key: string;
  readonly heading: string | null;
  readonly ordered: readonly T[];
  readonly hasExact: boolean;
}

/** Which sections are trimmed whole before any is cut short: single-row ones, from the lowest rank up, until
 *  the rest fits the cap. */
function trimmedSingles(lengths: readonly number[], cap: number): readonly boolean[] {
  const trimmed = lengths.map(() => false);
  let wanted = lengths.reduce((sum, length) => sum + length, 0);
  for (let index = lengths.length - 1; index >= 0 && wanted > cap; index -= 1) {
    if (lengths[index] === 1) {
      trimmed[index] = true;
      wanted -= 1;
    }
  }
  return trimmed;
}

/** Rows per section under the cap. Single-row sections are trimmed first ({@link trimmedSingles}); then the
 *  rest, in rank order, are admitted with their floor while the budget holds, and what is left is dealt out
 *  one row per admitted section per round. Headings never count against the cap. */
function allotRows(lengths: readonly number[], cap: number): readonly number[] {
  const trimmed = trimmedSingles(lengths, cap);
  const takes = lengths.map(() => 0);
  const admitted: number[] = [];
  let left = cap;
  for (const [index, length] of lengths.entries()) {
    const floor = Math.min(MIN_GROUP_ROWS, length);
    if (trimmed[index] === true) {
      continue;
    }
    if (floor > left) {
      break;
    }
    admitted.push(index);
    takes[index] = floor;
    left -= floor;
  }
  const open = (index: number): boolean => (takes[index] ?? 0) < (lengths[index] ?? 0);
  while (left > 0 && admitted.some(open)) {
    for (const index of admitted.filter(open).slice(0, left)) {
      takes[index] = (takes[index] ?? 0) + 1;
      left -= 1;
    }
  }
  return takes;
}

/**
 * Bucket the (already chip-filtered and searched) pool into provider sections and apply the render cap.
 *
 * Section order: the group holding an exact query match · the {@link VENDOR_PRIORITY} majors · then by
 * heading. The order never depends on the pick, so picking a row moves nothing. An unsectioned catalog
 * ({@link hasMultiModelVendor}) is one headless section: a heading per row is noise. The cap
 * ({@link allotRows}) counts rows only. Exact matches lead their section, and a pinned row — the pick, or the
 * model already on the row the picker adds beside — is rendered even when the cap would hide it.
 */
export function groupModelEntries<T extends PickerEntry>(
  entries: readonly T[],
  options: {
    /** The heading a slash-less id's group carries — whose list it is (a provider label or a host). */
    readonly unprefixedHeading: string;
    readonly query: string;
    /** Ids the cap never hides (`""` entries are ignored). */
    readonly pinnedIds: readonly string[];
    /** Whether to section by vendor at all — {@link hasMultiModelVendor} over the whole catalog. */
    readonly sectioned: boolean;
  },
): GroupedModels<T> {
  const cap = MODEL_PICKER_RENDER_CAP;
  const pinned = new Set(options.pinnedIds.filter((id) => id !== ""));

  const buckets = new Map<string, T[]>();
  for (const entry of entries) {
    const key = vendorPrefixOf(entry.id).toLowerCase();
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      buckets.set(key, [entry]);
    } else {
      bucket.push(entry);
    }
  }

  const ranked: RankedSection<T>[] = [...buckets].map(([key, bucket]) => {
    const exact = bucket.filter((entry) => isExactMatch(entry, options.query));
    const rest = bucket.filter((entry) => !isExactMatch(entry, options.query));
    return { key, heading: headingFor(key, bucket[0]?.id ?? "", options.unprefixedHeading), ordered: [...exact, ...rest], hasExact: exact.length > 0 };
  });
  ranked.sort((a, b) => {
    if (a.hasExact !== b.hasExact) {
      return a.hasExact ? -1 : 1;
    }
    const byPriority = priorityOf(a.key) - priorityOf(b.key);
    return byPriority === 0 ? (a.heading ?? "").localeCompare(b.heading ?? "") : byPriority;
  });

  const sections: readonly RankedSection<T>[] = options.sectioned
    ? ranked
    : [{ key: FLAT_GROUP_KEY, heading: null, ordered: ranked.flatMap((section) => section.ordered), hasExact: false }];
  const takes = allotRows(
    sections.map((section) => section.ordered.length),
    cap,
  );
  const groups = sections
    .map((section, index) => ({
      key: section.key,
      heading: section.heading,
      entries: section.ordered.filter((entry, position) => position < (takes[index] ?? 0) || pinned.has(entry.id)),
    }))
    .filter((group) => group.entries.length > 0);
  const rendered = groups.reduce((sum, group) => sum + group.entries.length, 0);
  return { groups, overflow: entries.length - rendered };
}

/** Resolve the Recent-group entries: MRU ids mapped to live pool entries, only when the query is empty. */
export function resolveRecentEntries<T extends PickerEntry>(
  recentIds: readonly string[],
  poolById: ReadonlyMap<string, T>,
  queryIsEmpty: boolean,
): readonly T[] {
  if (!queryIsEmpty) {
    return [];
  }
  return recentIds.map((id) => poolById.get(id)).filter((entry): entry is T => entry !== undefined);
}

// ── the source, the policy and the arms ───────────────────────────────────────────────────────────────

/** A reason as the middle of a sentence: a server message may already end in a period, and the copy adds its
 *  own. */
export function clauseOf(reason: string): string {
  return trimEndWhile(reason.trim(), (char) => char === "." || isSpaceChar(char));
}

/** Whether this provider's policy permits a model id the list does not carry (§7.4). */
export function typedModelAllowed(provider: Pick<ProviderDef, "catalog">): boolean {
  return provider.catalog === "url";
}

/** What the source's list says about the raw typed text — the connection's `modelCheck` on save. Only a list
 *  that answered is a check; loading, failed and list-less sources are `unchecked`. Takes unvalidated form
 *  text, not a minted id (the picker mints `ModelId` only once a value is picked). */
export function modelCheckOf(source: ModelCatalogSource, typedText: string): ModelCheck {
  const id = typedText.trim();
  if (source.status !== "listed" || id === "") {
    return "unchecked";
  }
  return source.models.some((entry) => entry.id === id) ? "listed" : "unlisted";
}

/** Whitespace inside a typed term: a search of several words, never a model id. */
const INNER_WHITESPACE = /\s/u;

/** The id the explicit "use as typed" option would write, or `null` when it is not offered: policy forbids
 *  it, nothing is typed, the term has a space in it (a multi-word search, not an id), or the typed text
 *  already IS a listed id (the list row is the honest choice). */
export function typedOption(args: { readonly term: string; readonly models: readonly { readonly id: string }[]; readonly allowed: boolean }): string | null {
  const id = args.term.trim();
  if (!args.allowed || id === "" || INNER_WHITESPACE.test(id) || args.models.some((entry) => entry.id === id)) {
    return null;
  }
  return id;
}

/** §5.3a's unlisted-model sentence, verbatim, naming whose list the id was missing from. */
export function unlistedModelSentence(listOwner: string): string {
  return `This model id wasn't in ${listOwner}'s list. It'll be sent as-is; if the server doesn't have it, turns will fail.`;
}

/** What the picker renders for a source. `notice: null` is the searchable list (`models: null` while it
 *  loads); a notice is the typed arm, which offers a text field only when `typingOffered`. */
export type ModelPickerView =
  | {
      readonly models: readonly ModelCatalogEntry[] | null;
      readonly notice: null;
      readonly warns: false;
      readonly typingOffered: false;
      readonly retry: null;
    }
  | {
      readonly models: null;
      readonly notice: string;
      readonly warns: boolean;
      readonly typingOffered: boolean;
      readonly retry: (() => void) | null;
    };

const LIST_VIEW_LOADING: ModelPickerView = { models: null, notice: null, warns: false, typingOffered: false, retry: null };

/** The typed arm for a list that WAS read and gave nothing to pick: the consequence is spelled out, and a
 *  closed catalog says there is nothing to type instead. */
function emptyListView(notice: string, typedAllowed: boolean, retry: (() => void) | null): ModelPickerView {
  const tail = typedAllowed ? "Type the id; it'll be sent as-is." : "This provider only runs models from its list, so there is nothing to type instead.";
  return { models: null, notice: `${notice} ${tail}`, warns: true, typingOffered: typedAllowed, retry };
}

/** The picker's arm for a source. The unlisted arm follows the policy too: a closed catalog refuses a typed
 *  id even with no list in hand, because the only id it could hold is a typo (the write seam refuses it). */
export function modelPickerView(source: ModelCatalogSource, args: { readonly listOwner: string; readonly typedAllowed: boolean }): ModelPickerView {
  switch (source.status) {
    case "loading":
      return LIST_VIEW_LOADING;
    case "listed":
      return source.models.length === 0
        ? emptyListView(`${args.listOwner} listed no models.`, args.typedAllowed, null)
        : { models: source.models, notice: null, warns: false, typingOffered: false, retry: null };
    case "failed":
      // A refused key is no evidence about the list, and listing again under it is refused again. The key field states the
      // refusal and its fix; this field says only why it has no list.
      return source.keyRefused === true
        ? { models: null, notice: KEY_REFUSED_MODEL_NOTICE, warns: true, typingOffered: args.typedAllowed, retry: null }
        : emptyListView(`Couldn't list ${args.listOwner}'s models: ${clauseOf(source.reason)}.`, args.typedAllowed, source.retry);
    case "unlisted":
      return { models: null, notice: source.reason, warns: !args.typedAllowed, typingOffered: args.typedAllowed, retry: null };
  }
}

/** A catalog read's error as a source the picker can render. */
export function failedCatalogSource(error: unknown, retry: (() => void) | null): ModelCatalogSource {
  return { status: "failed", reason: errorMessage(error), retry };
}

/** A model-list read (`catalogModels` or `draftCatalogModels`) as a source. Neither verb throws for a list
 *  that failed or came back empty: each answers `listed: false` with the reason, which is the failed arm with
 *  the typed field and the retry beside it. */
export function modelListSource(result: ModelListing, retry: (() => void) | null): ModelCatalogSource {
  if (result.listed) {
    return {
      status: "listed",
      models: result.models,
      ...(result.keyUnchecked === true ? { keyUnchecked: true } : {}),
      ...(result.missingKinds === undefined || result.missingKinds.length === 0 ? {} : { missingKinds: result.missingKinds }),
    };
  }
  return result.keyRefused === true
    ? { status: "failed", reason: result.reason, retry: null, keyRefused: true }
    : { status: "failed", reason: result.reason, retry };
}

/** The model field's required-value message, shared by every form that writes a connection's model. */
export const MODEL_REQUIRED_MESSAGE = "Pick a model or type its id.";
