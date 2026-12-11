// The verbs on phrases: Remove, which offers Undo rather than asking first, and Move to, a menu of the owner's other
// lists plus "New list…". A row carries both in its kebab; the selection bar carries Remove inline and Move to in its
// kebab, the most its width holds.

import type { WordListView } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { ArrowRightToLine, Icon, Trash } from "@orb/ui/icons";
import { moreActionsName } from "@orb/ui/lib";
import { MenuItem, MenuPopup, MenuSubmenuRoot, MenuSubmenuTrigger } from "@orb/ui/menu";
import { SelectionBar } from "@orb/ui/selection-bar";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useState } from "react";
import type { NewListOutcome } from "#components";
import { NewListDialog, RowActionsMenu } from "#components";
import { useCreateWordList, useInvalidation, useMoveWords, useRemoveWords, useTRPC, useUpdateWordList } from "#data";
import { notify, phraseCount, WORD_MOVE_NEW_LIST_NAME, WORD_MOVE_TO_NAME, WORD_REMOVE_NAME, WORD_UNDO_NAME } from "#lib";

// What a move into a new list says it carries, the verb in number with its count.
function moveIntoLine(n: number): string {
  return `${phraseCount(n)} ${n === 1 ? "moves" : "move"} into it, at this list’s effect.`;
}

/** Remove phrases now, with Undo putting them back; Move phrases to another list, or to a new one. */
function usePhraseVerbs(list: WordListView): {
  readonly remove: (phrases: readonly string[], onDone?: () => void) => void;
  readonly move: (phrases: readonly string[], to: WordListId, toName: string, onDone?: () => void) => void;
  readonly moveToNew: (phrases: readonly string[], name: string, outcome: NewListOutcome, onDone?: () => void) => void;
  readonly creating: boolean;
} {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const removeWords = useRemoveWords({ trpc, invalidation });
  const update = useUpdateWordList({ trpc, invalidation });
  const moveWords = useMoveWords({ trpc, invalidation });
  const create = useCreateWordList({ trpc, invalidation });
  const subject = (phrases: readonly string[]): string => (phrases.length === 1 ? `“${phrases[0] ?? ""}”` : phraseCount(phrases.length));
  return {
    remove: (phrases, onDone): void => {
      removeWords.mutate(
        { id: list.id, phrases: [...phrases] },
        {
          onSuccess: (): void => {
            onDone?.();
            notify.success({
              title: `Removed ${subject(phrases)}`,
              action: { label: WORD_UNDO_NAME, onClick: (): void => update.mutate({ id: list.id, add: [...phrases] }) },
            });
          },
        },
      );
    },
    move: (phrases, to, toName, onDone): void => {
      moveWords.mutate(
        { from: list.id, to, phrases: [...phrases] },
        {
          onSuccess: (): void => {
            onDone?.();
            notify.success(`Moved ${subject(phrases)} to ${toName}`);
          },
        },
      );
    },
    // A new list takes the open list's effect, so the moved phrases keep doing what they did.
    moveToNew: (phrases, name, outcome, onDone): void => {
      create.mutate(
        { name, effect: list.effect, entries: [] },
        {
          onError: (failure): void => outcome.fail(failure.message),
          onSuccess: (created): void => {
            outcome.close();
            moveWords.mutate(
              { from: list.id, to: created.id, phrases: [...phrases] },
              {
                onSuccess: (): void => {
                  onDone?.();
                  notify.success(`Moved ${subject(phrases)} to ${created.name}`);
                },
              },
            );
          },
        },
      );
    },
    creating: create.isPending,
  };
}

/** The Move to submenu: the owner's other lists, then "New list…". With no other list it offers only the new one. */
function MoveToSubmenu({
  list,
  onPick,
  onNew,
}: {
  readonly list: WordListView;
  readonly onPick: (to: WordListId, toName: string) => void;
  readonly onNew: () => void;
}): ReactElement {
  const trpc = useTRPC();
  const others = (useQuery(trpc.wordLists.list.queryOptions()).data ?? []).filter((row) => row.id !== list.id);
  return (
    <MenuSubmenuRoot>
      <MenuSubmenuTrigger>
        <Icon icon={ArrowRightToLine} size="sm" />
        {WORD_MOVE_TO_NAME}
      </MenuSubmenuTrigger>
      <MenuPopup>
        {others.map((other) => (
          <MenuItem key={other.id} onClick={(): void => onPick(other.id, other.name)}>
            {other.name}
          </MenuItem>
        ))}
        <MenuItem onClick={onNew}>{WORD_MOVE_NEW_LIST_NAME}</MenuItem>
      </MenuPopup>
    </MenuSubmenuRoot>
  );
}

/** One row's kebab: Remove and Move to. */
export function WordPhraseActions({
  list,
  phrases,
  subject,
}: {
  readonly list: WordListView;
  readonly phrases: readonly string[];
  readonly subject: string;
}): ReactElement {
  const verbs = usePhraseVerbs(list);
  const [naming, setNaming] = useState(false);
  return (
    <>
      <RowActionsMenu label={moreActionsName(subject)} reveal={true} triggerSize="icon">
        <MenuItem onClick={(): void => verbs.remove(phrases)}>
          <Icon icon={Trash} size="sm" />
          {WORD_REMOVE_NAME}
        </MenuItem>
        <MoveToSubmenu list={list} onNew={(): void => setNaming(true)} onPick={(to, toName): void => verbs.move(phrases, to, toName)} />
      </RowActionsMenu>
      <NewListDialog
        description={moveIntoLine(phrases.length)}
        onCreate={(name, outcome): void => verbs.moveToNew(phrases, name, outcome)}
        onOpenChange={setNaming}
        open={naming}
        pending={verbs.creating}
      />
    </>
  );
}

/** The selection bar: Remove inline, Move to in its kebab, named with the count the popup hides. */
export function WordPhraseBulkBar({
  list,
  phrases,
  menuLabel,
  onClear,
  onDone,
}: {
  readonly list: WordListView;
  readonly phrases: readonly string[];
  readonly menuLabel: string;
  readonly onClear: () => void;
  readonly onDone: () => void;
}): ReactElement {
  const verbs = usePhraseVerbs(list);
  const [naming, setNaming] = useState(false);
  return (
    <>
      <SelectionBar count={phrases.length} onClear={onClear}>
        <Button onClick={(): void => verbs.remove(phrases, onDone)} size="sm" variant="outline">
          {WORD_REMOVE_NAME}
        </Button>
        <RowActionsMenu label={menuLabel} triggerSize="icon">
          <MoveToSubmenu list={list} onNew={(): void => setNaming(true)} onPick={(to, toName): void => verbs.move(phrases, to, toName, onDone)} />
        </RowActionsMenu>
      </SelectionBar>
      <NewListDialog
        description={moveIntoLine(phrases.length)}
        onCreate={(name, outcome): void => verbs.moveToNew(phrases, name, outcome, onDone)}
        onOpenChange={setNaming}
        open={naming}
        pending={verbs.creating}
      />
    </>
  );
}
