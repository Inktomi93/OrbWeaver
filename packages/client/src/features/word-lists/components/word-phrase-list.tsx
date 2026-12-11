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
  const [addResult, setAddResult] = useState<string | null>(null);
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
          setAddResult(addedLine(phrases.length, view.entries.length - before));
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

  const rowLine = (phrase: string): string | undefined => {
    if (status.state !== "ready") {
      return undefined;
    }
    const one = status.byPhrase.get(phrase);
    return one === undefined || one.route === status.common ? undefined : wordStatusLine(one);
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
        estimateSize={(): number => ESTIMATED_ROW_PX.subtitled}
        fadeEdge={true}
        gapToken="tight"
        getItemKey={(phrase): string => phrase}
        grow={true}
        items={shown}
        ref={windowRef}
        renderItem={(phrase): ReactElement => (
          <ListRow
            actions={selecting ? undefined : <WordPhraseActions list={list} phrases={[phrase]} subject={phrase} />}
            key={phrase}
            leading={
              selecting ? (
                <Checkbox aria-label={selectActionName(`“${phrase}”`)} checked={selected.has(phrase)} onCheckedChange={(): void => toggle(phrase)} />
              ) : undefined
            }
            subtitle={rowLine(phrase)}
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
          <Input aria-label={WORD_SEARCH_NAME} grow={true} onChange={(event): void => setSearch(event.target.value)} type="search" value={search} />
          <Toggle
            onPressedChange={(next): void => {
              setSelecting(next);
              clearSelection();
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
              onChange={(event): void => setDraft(event.target.value)}
              onPaste={(event): void => {
                const pasted = event.clipboardData.getData("text/plain");
                // A single-line field drops a paste's line breaks, so several lines are taken as they were written.
                if (/[\r\n]/u.test(pasted)) {
                  event.preventDefault();
                  add(phrasesOf(pasted));
                }
              }}
              value={draft}
            />
            <Button disabled={phrasesOf(draft).length === 0} loading={update.isPending} size="sm" type="submit" variant="outline">
              {WORD_ADD_NAME}
            </Button>
          </Row>
        </form>
        {addResult === null ? null : <MutedLine announce={true}>{addResult}</MutedLine>}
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
          menuLabel={moreActionsName(`${String(selected.size)} phrases`)}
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
