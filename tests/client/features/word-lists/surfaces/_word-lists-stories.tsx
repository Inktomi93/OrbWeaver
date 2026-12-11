import { QueryBoundary } from "@orb/client/components";
import type { CollectionMemberId } from "@orb/client/lib";
import { openConfigTo, selectCollectionMember, useSectionRegistry } from "@orb/client/state";
import type { ConfigGroupId } from "@orb/contracts/settings-catalog";
import type { WordListId } from "@orb/kit/ids";
import { CtClientProviders, CtUserBus } from "@orb/testkit/browser";
import { Button } from "@orb/ui/button";
import { Container, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { WordListAboutBody, WordListContextBody } from "#client/features/word-lists/components/word-list-context-body.tsx";

function ConfigContent({ listId }: { readonly listId: WordListId | null }): ReactElement {
  useState(() => {
    openConfigTo("wordLists");
    if (listId !== null) {
      selectCollectionMember("wordLists", listId);
    }
    return true;
  });
  const content = useSectionRegistry().get("config").content;
  if (typeof content !== "function") {
    throw new Error("Configuration has no registered content");
  }
  return <>{content()}</>;
}

/** The registered configuration content on the Word lists library: its landing, or one list when `listId` names it. */
export function WordListsStory({ listId }: { readonly listId: WordListId | null }): ReactElement {
  return (
    <CtClientProviders>
      <Container className="block-dvh">
        <ConfigContent listId={listId} />
      </Container>
    </CtClientProviders>
  );
}

/** The Word lists library with the socket and the user bus the app root wires beside it, so the library's own write events reach
 *  its census and rows. */
export function WordListsBusStory(): ReactElement {
  return (
    <CtClientProviders>
      <CtUserBus>
        <Container className="block-dvh">
          <ConfigContent listId={null} />
        </Container>
      </CtUserBus>
    </CtClientProviders>
  );
}

/** One list's context pane body, as the shell's context panel draws it for the open member. */
export function WordListContextStory({ listId }: { readonly listId: WordListId }): ReactElement {
  return (
    <CtClientProviders>
      <Container style={{ inlineSize: 360 }}>
        <QueryBoundary fallback={null} resetKeys={[]}>
          <WordListContextBody memberId={listId} />
        </QueryBoundary>
      </Container>
    </CtClientProviders>
  );
}

/** One list's About tab body, as the shell's context panel draws it for the open member. */
export function WordListAboutStory({ listId }: { readonly listId: WordListId }): ReactElement {
  return (
    <CtClientProviders>
      <Container style={{ inlineSize: 360 }}>
        <QueryBoundary fallback={null} resetKeys={[]}>
          <WordListAboutBody memberId={listId} />
        </QueryBoundary>
      </Container>
    </CtClientProviders>
  );
}

// The Settings section's title hook in its persistent host: one fiber whose member, and so whose collection, changes.
function SelectionTitle(): ReactElement {
  const title = useSectionRegistry().get("config").useSelectionTitle();
  return <Text data-slot="selection-title">{title?.name ?? ""}</Text>;
}

/** The Settings title host while the open member moves between collections: each button opens its member. */
export function SelectionTitleStory({
  members,
}: {
  readonly members: readonly { readonly kind: ConfigGroupId; readonly id: CollectionMemberId; readonly label: string }[];
}): ReactElement {
  return (
    <CtClientProviders>
      <Stack gap="row">
        <SelectionTitle />
        {members.map((member) => (
          <Button key={member.id} onClick={(): void => selectCollectionMember(member.kind, member.id)}>
            {member.label}
          </Button>
        ))}
      </Stack>
    </CtClientProviders>
  );
}
