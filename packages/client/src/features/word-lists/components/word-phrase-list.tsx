// One list's phrases. One pinned toolbar holds the search, the single-line add field (pasted lines split into phrases) and
// the Select toggle; the rows fill the rest, each with its own Remove (an undo, never a confirm) and Move to; the selection
// bar pins at the foot. A row says what the Chat connection does with it only where that differs from the rest of the list.

import type { WordListView } from "@orb/contracts/word-lists";
import { wordPhraseKey } from "@orb/contracts/word-lists";
import { Button } from "@orb/ui/button";
import { Checkbox } from "@orb/ui/checkbox";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { moreActionsName, selectActionName } from "@orb/ui/lib";
import { ListRow } from "@orb/ui/list-row";
import { Toggle } from "@orb/ui/toggle";
import type { VirtualListHandle } from "@orb/ui/virtual-list";
import { VirtualList } from "@orb/ui/virtual-list";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import { MutedLine } from "#components";
import { listEntries, useInvalidation, useTRPC, useUpdateWordList, useWordStatus } from "#data";
import {
  ESTIMATED_ROW_PX,
  phraseCount,
  riskyEntriesOf,
  WORD_ADD_FIELD_HINT,
  WORD_ADD_FIELD_NAME,
  WORD_ADD_NAME,
  WORD_CLEAR_FILTER_NAME,
  WORD_CLEAR_SEARCH_NAME,
  WORD_EMPTY_LIST_TEXT,
  WORD_NO_ROUTE_MATCH,
  WORD_PHRASES_NAME,
  WORD_ROUTE_WORDS,
  WORD_SEARCH_NAME,
  WORD_SELECT_NAME,
  WORD_SELECT_NONE_NAME,
  wordRiskLine,
  wordStatusLine,
} from "#lib";
import { clearWordListRouteFilter, useWordListRouteFilter } from "#state";
import { WordPhraseActions, WordPhraseBulkBar } from "./word-phrase-actions.tsx";

/** Split typed or pasted text into phrases: one per line, blank lines dropped. */
function phrasesOf(text: string): readonly string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function addedLine(asked: number, added: number): string {
  const held = asked - added;
  const lead = `Added ${String(added)}.`;
  if (held === 0) {
    return lead;
  }
  return `${lead} ${String(held)} ${held === 1 ? "was" : "were"} already in the list.`;
}

export function WordPhraseList({ list }: { readonly list: WordListView }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const update = useUpdateWordList({ trpc, invalidation });
  const status = useWordStatus(listEntries(list));
  const routeFilter = useWordListRouteFilter(list.id);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  // What the last add did, under the filter it was made in; the next action in the toolbar clears it.
  const [addResult, setAddResult] = useState<{ readonly text: string; readonly filter: typeof routeFilter } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const windowRef = useRef<VirtualListHandle>(null);

  const add = (phrases: readonly string[]): void => {
    if (phrases.length === 0) {
      return;
    }
    const before = list.entries.length;
    update.mutate(
      { id: list.id, add: [...phrases] },
      {
        onSuccess: (view): void => {
          setDraft("");
          setAddResult({ text: addedLine(phrases.length, view.entries.length - before), filter: routeFilter });
        },
      },
    );
  };

  const needle = wordPhraseKey(search);
  const shown = list.entries.filter((phrase) => {
    if (needle !== "" && !wordPhraseKey(phrase).includes(needle)) {
      return false;
    }
    return routeFilter === null || (status.state === "ready" && status.byPhrase.get(phrase)?.route === routeFilter);
  });
  const toggle = (phrase: string): void => {
    const next = new Set(selected);
    if (!next.delete(phrase)) {
      next.add(phrase);
    }
    setSelected(next);
  };
  const clearSelection = (): void => setSelected(new Set());
  const allShownSelected = shown.length > 0 && shown.every((phrase) => selected.has(phrase));

  const risks = new Map(riskyEntriesOf(list.entries, list.effect).map(({ phrase, risk }) => [phrase, wordRiskLine(risk, list.effect)]));
  // A row's risk shows whatever the connection says, since it is about the phrase; its route shows only where it differs.
  const rowLine = (phrase: string): string | undefined => {
    const one = status.state === "ready" ? status.byPhrase.get(phrase) : undefined;
    const route = status.state !== "ready" || one === undefined || one.route === status.common ? undefined : wordStatusLine(one);
    const lines = [risks.get(phrase), route].filter((line) => line !== undefined);
    return lines.length === 0 ? undefined : lines.join(" ");
  };

  const body = ((): ReactElement => {
    if (list.entries.length === 0) {
      return <MutedLine>{WORD_EMPTY_LIST_TEXT}</MutedLine>;
    }
    if (shown.length === 0) {
      // Nothing shown under a search names the search and clears it; under a route filter alone it clears the filter.
      const way =
        search === ""
          ? { line: WORD_NO_ROUTE_MATCH, label: WORD_CLEAR_FILTER_NAME, clear: clearWordListRouteFilter }
          : { line: `No phrase matches “${search}”.`, label: WORD_CLEAR_SEARCH_NAME, clear: (): void => setSearch("") };
      return (
        <Row align="center" gap="field" wrap={true}>
          <MutedLine announce={true}>{way.line}</MutedLine>
          <Button onClick={way.clear} size="sm" variant="ghost">
            {way.label}
          </Button>
        </Row>
      );
    }
    return (
      <VirtualList
        aria-label={WORD_PHRASES_NAME}
        estimateSize={(index): number => (risks.has(shown[index] ?? "") ? ESTIMATED_ROW_PX.entity : ESTIMATED_ROW_PX.subtitled)}
        fadeEdge={true}
        gapToken="tight"
        getItemKey={(phrase): string => phrase}
        grow={true}
        items={shown}
        ref={windowRef}
        renderItem={(phrase): ReactElement => (
          <ListRow
            // In bulk mode the checkbox is the row's cluster, which the accessible tree reaches (the leading slot is
            // hidden from it), and a press on the row toggles it as the checkbox does.
            actions={
              selecting ? (
                // The checkbox takes the cell the row's kebab takes out of bulk mode, so its focus ring stays inside the
                // scroller's inline end and the column does not move between modes.
                <Row align="center" className="shrink-0" height="controlMd" justify="center" width="controlMd">
                  <Checkbox aria-label={selectActionName(`“${phrase}”`)} checked={selected.has(phrase)} onCheckedChange={(): void => toggle(phrase)} />
                </Row>
              ) : (
                <WordPhraseActions list={list} phrases={[phrase]} subject={phrase} />
              )
            }
            clickable={selecting}
            data-selected={selecting && selected.has(phrase) ? "" : undefined}
            key={phrase}
            // A row is pressable only in bulk mode; out of it the row is not clickable, so this never runs.
            onClick={(): void => toggle(phrase)}
            subtitle={rowLine(phrase)}
            subtitleWrap={true}
            title={phrase}
          />
        )}
      />
    );
  })();

  return (
    <Stack gap="field" grow={true} minHeight="shrinks">
      <Stack data-slot="word-phrase-toolbar" gap="tight">
        <Row align="center" gap="field" wrap={true}>
          <Input
            aria-label={WORD_SEARCH_NAME}
            grow={true}
            onChange={(event): void => {
              setSearch(event.target.value);
              setAddResult(null);
            }}
            placeholder={WORD_SEARCH_NAME}
            type="search"
            value={search}
          />
          <Toggle
            onPressedChange={(next): void => {
              setSelecting(next);
              clearSelection();
              setAddResult(null);
            }}
            pressed={selecting}
            size="sm"
          >
            {WORD_SELECT_NAME}
          </Toggle>
        </Row>
        <form
          aria-label={WORD_ADD_FIELD_NAME}
          onSubmit={(event): void => {
            event.preventDefault();
            add(phrasesOf(draft));
          }}
        >
          <Row align="center" gap="field">
            <Input
              aria-label={WORD_ADD_FIELD_NAME}
              grow={true}
              onChange={(event): void => {
                setDraft(event.target.value);
                setAddResult(null);
              }}
              onPaste={(event): void => {
                const pasted = event.clipboardData.getData("text/plain");
                // A single-line field drops a paste's line breaks, so several lines are taken as they were written.
                if (/[\r\n]/u.test(pasted)) {
                  event.preventDefault();
                  add(phrasesOf(pasted));
                }
              }}
              placeholder={WORD_ADD_FIELD_HINT}
              value={draft}
            />
            <Button disabled={phrasesOf(draft).length === 0} loading={update.isPending} size="sm" type="submit" variant="outline">
              {WORD_ADD_NAME}
            </Button>
          </Row>
        </form>
        {addResult === null || addResult.filter !== routeFilter ? null : <MutedLine announce={true}>{addResult.text}</MutedLine>}
        {routeFilter === null ? null : (
          <Row align="center" gap="field" wrap={true}>
            <MutedLine>{`Showing the phrases ${WORD_ROUTE_WORDS[routeFilter].count}.`}</MutedLine>
            <Button onClick={clearWordListRouteFilter} size="sm" variant="ghost">
              {WORD_CLEAR_FILTER_NAME}
            </Button>
          </Row>
        )}
        {selecting && shown.length > 0 ? (
          <Row>
            <Button onClick={(): void => setSelected(allShownSelected ? new Set() : new Set(shown))} size="sm" variant="ghost">
              {allShownSelected ? WORD_SELECT_NONE_NAME : `Select all ${String(shown.length)} shown`}
            </Button>
          </Row>
        ) : null}
      </Stack>
      {body}
      {selecting && selected.size > 0 ? (
        <WordPhraseBulkBar
          list={list}
          menuLabel={moreActionsName(phraseCount(selected.size))}
          onClear={clearSelection}
          onDone={(): void => {
            clearSelection();
            setSelecting(false);
          }}
          phrases={[...selected]}
        />
      ) : null}
    </Stack>
  );
}
