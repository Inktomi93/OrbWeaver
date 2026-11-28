import { useSessionRecovery } from "@orb/client/data";
import { automationActivityTab } from "@orb/client/features/automation";
import type { ResolvedContextTabs } from "@orb/client/lib";
import { selectChat, useSectionRegistry } from "@orb/client/state";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import type { ChatId } from "@orb/kit/ids";
import { CtAppearanceChannels, CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement, ReactNode } from "react";
import { Suspense, useState } from "react";

// Calls the section's resolver the way the shell's context host does: as a hook handed in by the definition.
function ResolvedTab({ useResolved }: { readonly useResolved: () => ResolvedContextTabs | null }): ReactNode {
  return useResolved()?.tabs.find((candidate) => candidate.id === automationActivityTab.id)?.node ?? null;
}

function ChatsActivityTab({ chatId }: { readonly chatId: ChatId }): ReactNode {
  // The signed-in account's local drafts load with the session, and the rule editor opens only after they have.
  const recovery = useSessionRecovery();
  // Open the room before the first resolve, as selecting it from the chat list does.
  useState(() => selectChat(chatId));
  const { context } = useSectionRegistry().get("chats");
  return recovery.status === "ready" && context.kind === "tabs" ? <ResolvedTab useResolved={context.useResolved} /> : null;
}

/** The Activity tab as the Chats section's context panel resolves it for the open room, as its host sees it. */
export function RoomActivityStory({ chatId, appearance }: { readonly chatId: ChatId; readonly appearance: AppearanceSettings }): ReactElement {
  return (
    <CtClientProviders>
      <CtAppearanceChannels settings={appearance}>
        <Container aria-label="Room activity host" className="h-screen" role="group" style={{ inlineSize: 960 }}>
          <Suspense>
            <ChatsActivityTab chatId={chatId} />
          </Suspense>
        </Container>
      </CtAppearanceChannels>
    </CtClientProviders>
  );
}
