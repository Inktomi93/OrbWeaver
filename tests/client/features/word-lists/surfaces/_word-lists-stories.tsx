import { QueryBoundary } from "@orb/client/components";
import { openConfigTo, selectCollectionMember, useSectionRegistry } from "@orb/client/state";
import type { WordListId } from "@orb/kit/ids";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useState } from "react";
import { WordListContextBody } from "#client/features/word-lists/components/word-list-context-body.tsx";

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
