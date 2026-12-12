// The caller supplies the catalog; Recent updates only after the connection is saved.
// Fuzzy matches require an explicit highlight before Enter selects one.
// Search and command behavior use @orb/ui seals (ui-satellite-seals-search, ui-satellite-seals-command).
import type { ModelCatalogEntry } from "@orb/contracts/inference";
import { readOwnKey } from "@orb/kit/objects";
import {
  Command,
  CommandAuxiliaryButton,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandLoading,
  CommandStatus,
} from "@orb/ui/command";
import { useFuzzySearch } from "@orb/ui/fuzzy-search";
import { Row, Stack } from "@orb/ui/layout";
import { Skeleton } from "@orb/ui/skeleton";
import { Text } from "@orb/ui/text";
import { Toggle } from "@orb/ui/toggle";
import { ToggleGroup } from "@orb/ui/toggle-group";
import type { KeyboardEvent, PointerEvent, ReactElement, RefObject } from "react";
import { useDeferredValue, useId, useRef, useState } from "react";
import { missingKindsNotice, timeLib, useFocusOnSwap } from "#lib";
import { useRecentModels } from "#state";
import { MODEL_SEARCH_PLACEHOLDER, MODEL_TOOLS_LABEL, MODEL_VISION_LABEL } from "../lib/credentials-names.ts";
import type { ModelPickerView, modelCheckOf, PickerEntry } from "../lib/model-picker-model.ts";
import {
  chatModelsFirst,
  filterByChips,
  groupModelEntries,
  hasMultiModelVendor,
  isExactMatch,
  modelPickerView,
  offeredChips,
  pickerEntryOf,
  resolveRecentEntries,
  TOOLS_CHIP,
  typedOption,
  unlistedModelSentence,
  VISION_CHIP,
} from "../lib/model-picker-model.ts";
import { retirementNoticeOf } from "../lib/model-retirement.ts";
import { ModelPickerRow } from "./model-picker-row.tsx";
import { TypedModelField } from "./model-picker-typed-field.tsx";

const SKELETON_ROW_KEYS = ["first", "second", "third"] as const;
/** The keys that move cmdk's highlight — the user's first one hands the highlight to cmdk. */
const NAVIGATION_KEYS: ReadonlySet<string> = new Set(["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"]);
/** A Recent row repeats a listed id; cmdk needs every item value unique, so the Recent copy is prefixed. */
const RECENT_VALUE_PREFIX = "recent:";
/** Two values that name no row. cmdk re-reads a controlled `value` only when the prop CHANGES, and moves its
 *  own selection to the first row on every search; alternating these re-asserts "nothing highlighted". */
const NO_ROW_VALUES = ["orb:no-row:0", "orb:no-row:1"] as const;
/** No list yet: one array, so the search index keyed on its identity is not rebuilt per render. */
const NO_MODELS: readonly ModelCatalogEntry[] = [];

/** The model id a highlight names (a Recent row's value carries a prefix). */
function modelIdOf(highlight: string): string {
  return highlight.startsWith(RECENT_VALUE_PREFIX) ? highlight.slice(RECENT_VALUE_PREFIX.length) : highlight;
}

/** The source shape, derived from the lib that owns it (a feature `lib/` exports no type aliases). */
type ModelCatalogSource = Parameters<typeof modelCheckOf>[0];

export interface ModelPickerProps {
  readonly source: ModelCatalogSource;
  /** The picked model id (`""` = none yet). */
  readonly value: string;
  /** A draft as typed or picked; the server parses it as a model id when the connection saves. */
  readonly onValueChange: (value: string) => void;
  /** §7.4: whether an id the list does not carry may be saved (`typedModelAllowed`). */
  readonly typedAllowed: boolean;
  /** Whose list this is, in the user's words — a provider label, or an endpoint's host. */
  readonly listOwner: string;
  /** The form's validation message for the field, when it has one to show. */
  readonly error: string | null;
  /** An example id in the provider's own spelling, for the typed field (`modelIdExample`). */
  readonly placeholder: string;
  /** The device-local Recent MRU's key — the provider id, so each provider keeps its own recent picks. */
  readonly recentKey: string;
  /** A model already on a saved connection this picker adds beside — marked in the list, still pickable. */
  readonly currentModel?: string | null;
  /** Whether the search box takes the caret once the list lands. On in a dialog, whose step is the pick;
   *  off in the editor, where the list is one field among several. @defaultValue true */
  readonly focusOnList?: boolean;
  /** Whether the list is sized to its rows up to the `scrollLg` cap, as the character picker's is, instead of the fixed
   *  box a dialog keeps. The editor sets it: the list is one field among several, and an empty panel pushes the rest of the
   *  form off the screen. @defaultValue false */
  readonly fitsRows?: boolean;
}

export function ModelPicker(props: ModelPickerProps): ReactElement {
  const view = modelPickerView(props.source, { listOwner: props.listOwner, typedAllowed: props.typedAllowed });
  // The failed arm a retry was pressed on, held until the reload it started has answered. A caller may move
  // the source to "loading" a render after the press (a query refetch notifies on its own schedule), so the
  // hold ends only once a load was seen and is over.
  const [retrying, setRetrying] = useState<{ readonly view: ModelPickerView; readonly loadSeen: boolean } | null>(null);
  const loading = props.source.status === "loading";
  if (retrying !== null && loading && !retrying.loadSeen) {
    setRetrying({ view: retrying.view, loadSeen: true });
  }
  if (retrying !== null && !loading && retrying.loadSeen) {
    setRetrying(null);
  }
  if (retrying !== null && retrying.view.notice !== null && (loading || !retrying.loadSeen)) {
    return <TypedModelField {...props} busy={true} notice={retrying.view.notice} onRetry={null} view={retrying.view} />;
  }
  const retry = view.retry;
  const onRetry =
    retry === null
      ? null
      : (): void => {
          setRetrying({ view, loadSeen: false });
          retry();
        };
  const missingKinds = props.source.status === "listed" ? (props.source.missingKinds ?? []) : [];
  return view.notice === null ? (
    <ListedPicker {...props} gap={missingKinds.length === 0 ? null : missingKindsNotice(props.listOwner, missingKinds)} models={view.models} />
  ) : (
    <TypedModelField {...props} busy={false} notice={view.notice} onRetry={onRetry} view={view} />
  );
}

/** The search box takes the caret the moment there is a list to search — after "List models" answers, and when a
 *  saved row's catalog lands — so focus never falls back to the document. A text field being typed in (the key
 *  field, when a list lands after a paste) keeps it. */
function useSearchCaret(searchRef: RefObject<HTMLInputElement | null>, listReady: boolean, wanted: boolean): void {
  useFocusOnSwap(searchRef, listReady && wanted, true);
}

/** The searchable list. `models: null` is the loading arm: the same frame with skeleton rows in it, so the
 *  dialog does not jump when the catalog lands. `gap` says which kinds of model the list answered without. */
function ListedPicker(props: ModelPickerProps & { readonly models: readonly ModelCatalogEntry[] | null; readonly gap: string | null }): ReactElement {
  const { value, onValueChange, typedAllowed, listOwner, error, recentKey, models, focusOnList = true, fitsRows = false } = props;
  const labelId = useId();
  const errorId = useId();
  // cmdk labels its input with the root's `label` through `aria-labelledby`, which outranks the input's own
  // `aria-label`, so the search box's name is spelled here.
  const searchName = `Search ${listOwner} models`;
  const [term, setTerm] = useState("");
  const [chips, setChips] = useState<readonly string[]>([]);
  const [highlight, setHighlight] = useState("");
  const [navigated, setNavigated] = useState(false);
  const [reassertions, setReassertions] = useState(0);
  // The same fact for cmdk's own handlers: a navigation key's highlight move runs in the SAME event as the
  // keydown that set `navigated`, before the state is visible to this render's closures.
  const navigatingRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const recentIds = useRecentModels(recentKey);
  const view = usePickerView({ models, term, chips, recentIds, pinnedIds: [value, props.currentModel ?? ""], listOwner, closedList: !typedAllowed });
  const typed = models === null ? null : typedOption({ term, models, allowed: typedAllowed });
  const listReady = models !== null;
  // Until the user moves through the list, the highlight is ours: the row that IS what was typed, or nothing —
  // so Enter picks that row or falls through to the typed option, never a loose or arbitrary one.
  const activeValue = navigated ? highlight : (view.groups.flatMap((group) => group.entries).find((entry) => isExactMatch(entry, term))?.id ?? "");
  const noRowValue = reassertions % 2 === 0 ? NO_ROW_VALUES[0] : NO_ROW_VALUES[1];
  const commandValue = activeValue === "" ? noRowValue : activeValue;

  useSearchCaret(searchRef, listReady, focusOnList);

  // A pointer the user MOVES over the list hands it the highlight. Chromium also fires a zero-movement
  // pointermove when the list renders under a still cursor; that one is not the user choosing a row.
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.movementX !== 0 || event.movementY !== 0) {
      navigatingRef.current = true;
      setNavigated(true);
    }
  };

  // Typing starts a new search, so the highlight is ours again until the user moves through the new results.
  const onSearch = (next: string): void => {
    setTerm(next);
    navigatingRef.current = false;
    setNavigated(false);
  };

  // cmdk proposes a highlight on every search and every move. A move the user made is taken; any other
  // proposal is refused by re-asserting our own value, so the row cmdk marks is always the row Enter picks.
  const onHighlight = (next: string): void => {
    if (navigatingRef.current) {
      setHighlight(next);
    } else if (next !== commandValue) {
      setReassertions((count) => count + 1);
    }
  };

  // Enter is ours: the highlighted row when there is one, else the typed option — never cmdk's own pick.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (NAVIGATION_KEYS.has(event.key)) {
      navigatingRef.current = true;
      setNavigated(true);
    }
    if (event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    const picked = activeValue === "" ? typed : modelIdOf(activeValue);
    if (picked !== null) {
      onValueChange(picked);
    }
  };

  return (
    <Stack gap="tight">
      <Text as="span" id={labelId} voice="label">
        Model
      </Text>
      <ListGap gap={props.gap} />
      <Command aria-labelledby={labelId} label={searchName} onKeyDown={onKeyDown} onValueChange={onHighlight} shouldFilter={false} value={commandValue}>
        <CommandInput
          aria-describedby={error === null ? undefined : errorId}
          aria-invalid={error !== null}
          aria-label={searchName}
          disabled={models === null}
          onValueChange={onSearch}
          placeholder={MODEL_SEARCH_PLACEHOLDER}
          ref={searchRef}
          value={term}
        />
        <ModelChips chips={chips} offered={view.offeredChips} onChipsChange={setChips} />
        <CommandList
          label={`Models on ${listOwner}`}
          onPointerMove={onPointerMove}
          {...(fitsRows ? ({ maxHeight: "scrollLg" } as const) : ({ listSize: "grow" } as const))}
        >
          {models === null ? (
            <CommandLoading label={`Loading ${listOwner} models…`}>
              <Stack data-slot="model-picker-skeleton" gap="field" padding="row">
                {SKELETON_ROW_KEYS.map((key) => (
                  <Skeleton width="full" height="control" key={key} />
                ))}
              </Stack>
            </CommandLoading>
          ) : (
            <>
              {/* Only in this branch: cmdk's Empty renders on a zero count, and a loading list has zero rows. */}
              <CommandEmpty>No listed model matches “{term.trim()}”.</CommandEmpty>
              {view.recentEntries.length > 0 ? (
                <CommandGroup heading="Recent">
                  {view.recentEntries.map((entry) => (
                    <CommandItem
                      centerInList={entry.id === value}
                      key={`recent-${entry.id}`}
                      onSelect={(): void => onValueChange(entry.id)}
                      value={`${RECENT_VALUE_PREFIX}${entry.id}`}
                    >
                      <ModelPickerRow current={entry.id === props.currentModel} entry={entry} picked={entry.id === value} />
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
              {view.groups.map((group) => (
                <CommandGroup heading={group.heading ?? undefined} key={group.key}>
                  {group.entries.map((entry) => (
                    <CommandItem centerInList={entry.id === value} key={entry.id} onSelect={(): void => onValueChange(entry.id)} value={entry.id}>
                      <ModelPickerRow current={entry.id === props.currentModel} entry={entry} picked={entry.id === value} />
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </>
          )}
        </CommandList>
        {/* The count is news only once there is a list: while it loads it would announce "0 results". */}
        {models === null ? null : <CommandStatus />}
        {view.overflow > 0 ? (
          <Row padding="row">
            <Text voice="gloss">{`+${view.overflow} more: keep typing to narrow`}</Text>
          </Row>
        ) : null}
        {listReady && typedAllowed ? <TypedRow onPick={(id: string): void => onValueChange(id)} typed={typed} /> : null}
      </Command>
      <PickedLine error={error} errorId={errorId} listOwner={listOwner} models={models} value={value} />
    </Stack>
  );
}

/** What the list answered without, said above the search box. */
function ListGap({ gap }: { readonly gap: string | null }): ReactElement | null {
  return gap === null ? null : (
    <Text data-slot="model-picker-missing-kinds" tone="warning" cap="prose" prose={true} role="status" voice="gloss">
      {gap}
    </Text>
  );
}

const CHIP_LABELS = { [VISION_CHIP]: MODEL_VISION_LABEL, [TOOLS_CHIP]: MODEL_TOOLS_LABEL } as const satisfies Readonly<Record<string, string>>;

/** The capability chips this list offers, each one that splits the list; none renders no row. */
function ModelChips({
  chips,
  offered,
  onChipsChange,
}: {
  readonly chips: readonly string[];
  readonly offered: readonly string[];
  readonly onChipsChange: (chips: string[]) => void;
}): ReactElement | null {
  if (offered.length === 0) {
    return null;
  }
  return (
    <Row align="center" gap="field" padding="row">
      <ToggleGroup aria-label="Filter models" multiple={true} onValueChange={onChipsChange} value={[...chips]}>
        {offered.map((chip) => (
          <Toggle key={chip} size="sm" value={chip}>
            {readOwnKey(CHIP_LABELS, chip)}
          </Toggle>
        ))}
      </ToggleGroup>
    </Row>
  );
}

/** The "Use … as typed" row. Its place is held whenever a typed id is allowed, so the first keystroke that offers
 *  it does not grow the dialog, which is centered, so the whole list would move. */
function TypedRow({ typed, onPick }: { readonly typed: string | null; readonly onPick: (id: string) => void }): ReactElement {
  return (
    <Row data-slot="model-picker-typed" gap="field" padding="row">
      {typed === null ? (
        <Stack aria-hidden={true} height="control" />
      ) : (
        <CommandAuxiliaryButton variant="outline" onClick={(): void => onPick(typed)} size="sm">
          Use “{typed}” as typed
        </CommandAuxiliaryButton>
      )}
    </Row>
  );
}

/** The derived render view — pool → chip-filter → fuzzy-search → provider groups + cap, plus the Recent group,
 *  whose rows are left out of their sections so no model is listed twice. */
function usePickerView(args: {
  readonly models: readonly ModelCatalogEntry[] | null;
  readonly term: string;
  readonly chips: readonly string[];
  readonly recentIds: readonly string[];
  /** The ids the cap never hides: the pick and the model already on the saved row. */
  readonly pinnedIds: readonly string[];
  readonly listOwner: string;
  /** A closed list is the built-in catalog: a few named models, which a heading per Hub org only splits up. */
  readonly closedList: boolean;
}): {
  readonly groups: ReturnType<typeof groupModelEntries<PickerEntry>>["groups"];
  readonly overflow: number;
  readonly recentEntries: readonly PickerEntry[];
  readonly offeredChips: readonly string[];
} {
  const models = args.models ?? NO_MODELS;
  const pool = models.map(pickerEntryOf);
  const offered = offeredChips(pool);
  // The search runs over the SOURCE's own array, never one derived here: the index is cached on the array's
  // identity, and the React Compiler does not keep a derived pool across renders, so a derived array rebuilt the
  // index on every keystroke. The chip filter applies to the matches instead, with no result cap before it.
  const deferredQuery = useDeferredValue(args.term);
  const matched = useFuzzySearch(models, deferredQuery, { fields: ["name", "id"], limit: models.length });
  const searched = deferredQuery.trim() === "" ? pool : matched.map(pickerEntryOf);
  const chipFiltered = chatModelsFirst(filterByChips(searched, args.chips, offered));
  const recentEntries = resolveRecentEntries(args.recentIds, new Map(pool.map((entry) => [entry.id, entry] as const)), args.term.trim() === "");
  const inRecent = new Set(recentEntries.map((entry) => entry.id));
  const grouped = groupModelEntries(
    chipFiltered.filter((entry) => !inRecent.has(entry.id)),
    { unprefixedHeading: args.listOwner, query: deferredQuery, pinnedIds: args.pinnedIds, sectioned: !args.closedList && hasMultiModelVendor(pool) },
  );
  return { groups: grouped.groups, overflow: grouped.overflow, recentEntries, offeredChips: offered };
}

/** The status line under the list: the field's error when the server refused the pick, else what is picked, in words. */
function PickedLine({
  value,
  models,
  listOwner,
  error,
  errorId,
}: {
  readonly value: string;
  readonly models: readonly ModelCatalogEntry[] | null;
  readonly listOwner: string;
  readonly error: string | null;
  readonly errorId: string;
}): ReactElement {
  const picked = models?.find((entry) => entry.id === value.trim()) ?? null;
  // A refusal of the pick outranks the pick's own status: the server said this id cannot be saved.
  if (error !== null) {
    return (
      <Text tone="destructive" data-slot="model-picker-picked" id={errorId} cap="prose" prose={true} role="alert" voice="gloss">
        {error}
      </Text>
    );
  }
  if (value.trim() === "") {
    return (
      <Text data-slot="model-picker-picked" cap="prose" prose={true} role="status" voice="gloss">
        No model picked yet.
      </Text>
    );
  }
  // While the list loads there is nothing to judge the pick against yet, so it is only named.
  if (picked !== null || models === null) {
    const entry = picked === null ? null : pickerEntryOf(picked);
    return (
      <Stack gap="field">
        <Text data-slot="model-picker-picked" cap="prose" prose={true} role="status" voice="gloss">
          Picked: {entry === null ? value : entry.label}
          {entry !== null && entry.label !== entry.id ? ` (${entry.id})` : ""}
        </Text>
        {entry === null || entry.retirement === null ? null : (
          <Text tone="warning" cap="prose" data-slot="model-picker-retirement" prose={true} role="status" voice="gloss">
            {retirementNoticeOf(entry.retirement, timeLib)}
          </Text>
        )}
      </Stack>
    );
  }
  return (
    <Text tone="warning" cap="prose" data-slot="model-picker-picked" prose={true} role="status" voice="gloss">
      Picked: {value}. {unlistedModelSentence(listOwner)}
    </Text>
  );
}
