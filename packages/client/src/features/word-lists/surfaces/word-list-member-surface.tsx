// The Word lists MEMBER editor: one list in CONTENT. Its name rides the drill row as the title, with Rename in the drill
// row's menu; its description and effect autosave (D66), an effect drag saving once when it lets go; its phrases fill the rest,
// under one pinned toolbar. Export and Delete live on the list's row kebab, the one home of a list's lifecycle verbs.

import type { WordListView } from "@orb/contracts/word-lists";
import { WORD_LIST_DESCRIPTION_MAX } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { EmptyState } from "@orb/ui/empty-state";
import { Icon, Pencil, Type } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { moreActionsName } from "@orb/ui/lib";
import { MenuItem } from "@orb/ui/menu";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import { DetailHeader, EditorPage, RowActionsMenu, WordEffectControl } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC, useUpdateWordList } from "#data";
import type { AutosaveSession } from "#forms/editor";
import { AutosaveStatus } from "#forms/editor";
import type { CollectionMemberView, DrillBack } from "#lib";
import { useFocusOnMount, WORD_LIST_DESCRIPTION_FIELD_NAME, WORD_LIST_DESCRIPTION_PLACEHOLDER, WORD_LIST_RENAME_NAME } from "#lib";
import { WordListRenameDialog } from "../components/word-list-rename-dialog.tsx";
import { WordPhraseList } from "../components/word-phrase-list.tsx";
import type { WordListFormValues } from "../hooks/use-word-list-form.ts";
import { WordListForm } from "../hooks/use-word-list-form.ts";

export function WordListMemberSurface({ view }: { readonly view: CollectionMemberView }): ReactElement {
  const trpc = useTRPC();
  const { data: lists } = useSuspenseQuery(trpc.wordLists.list.queryOptions());
  const summary = lists.find((row) => row.id === view.memberId);
  if (summary === undefined) {
    // Another device deleted the open list; the roster beside it is the way on, and the drill row's exit rides along.
    // action={null}: the word list member editor's GONE arm — the next step is picking another row in the sibling roster, which is on screen. Ends if this surface can be reached without its sibling roster.
    return (
      <Stack gap="block">
        <DetailHeader back={view.back} />
        <EmptyState
          action={null}
          description="This list was deleted. Pick another from the list."
          icon={<Icon icon={Type} size="lg" />}
          title="List not found"
        />
      </Stack>
    );
  }
  return <WordListMemberEditor back={view.back} id={summary.id} />;
}

function WordListMemberEditor({ id, back }: { readonly id: WordListId; readonly back: DrillBack }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: list } = useSuspenseQuery(trpc.wordLists.get.queryOptions({ id }));
  const update = useUpdateWordList({ trpc, invalidation });
  // A description past the cap is the field's own refusal, and the server would refuse the whole save for it, so it stays
  // out and the effect beside it still saves.
  const save = (values: WordListFormValues): Promise<unknown> =>
    update.mutateAsync({ id, effect: values.effect, ...(values.description.length > WORD_LIST_DESCRIPTION_MAX ? {} : { description: values.description }) });
  return (
    <WordListForm entityId={id} save={save} serverValues={{ description: list.description ?? "", effect: list.effect }}>
      {(session): ReactElement => <WordListMemberBody back={back} list={list} session={session} />}
    </WordListForm>
  );
}

function WordListMemberBody({
  list,
  session,
  back,
}: {
  readonly list: WordListView;
  readonly session: AutosaveSession<WordListFormValues>;
  readonly back: DrillBack;
}): ReactElement {
  const surfaceRef = useRef<HTMLDivElement>(null);
  useFocusOnMount(surfaceRef);
  const [renaming, setRenaming] = useState(false);
  return (
    <EditorPage data-slot="word-list-member-editor" fill={true} focusTarget={true} gap="block" ref={surfaceRef} tabIndex={-1}>
      <DetailHeader
        actions={
          <Row align="center" gap="field">
            <AutosaveStatus onRetry={session.retrySave} state={session.status} />
            <RowActionsMenu label={moreActionsName(list.name)} triggerSize="icon">
              <MenuItem onClick={(): void => setRenaming(true)}>
                <Icon icon={Pencil} size="sm" />
                {WORD_LIST_RENAME_NAME}
              </MenuItem>
            </RowActionsMenu>
          </Row>
        }
        back={back}
        title={list.name}
      />
      <session.form.AppField name="description">
        {(field): ReactElement => (
          <field.TextareaField
            label={WORD_LIST_DESCRIPTION_FIELD_NAME}
            maxLength={WORD_LIST_DESCRIPTION_MAX}
            placeholder={WORD_LIST_DESCRIPTION_PLACEHOLDER}
            rows={2}
          />
        )}
      </session.form.AppField>
      <session.form.AppField name="effect">
        {(field): ReactElement => <WordEffectControl onCommit={field.handleChange} value={field.state.value} />}
      </session.form.AppField>
      <WordPhraseList list={list} />
      <WordListRenameDialog list={list} onOpenChange={setRenaming} open={renaming} />
    </EditorPage>
  );
}
