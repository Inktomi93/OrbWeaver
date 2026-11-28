import type { CharacterId, RefinerySessionId } from "@orb/kit/ids";
import { CtClientProviders } from "@orb/testkit/browser";
import type { ReactElement } from "react";
import { RunsTabBody, SetupTabBody } from "#client/features/refinery/components/refinery-context-tabs.tsx";

/** The refinery Setup tab over one session, read and written through the session's own verbs. */
export function SetupTabStory({ characterId, sessionId }: { readonly characterId: CharacterId; readonly sessionId: RefinerySessionId }): ReactElement {
  return (
    <CtClientProviders>
      <SetupTabBody state={{ characterId, sessionId }} />
    </CtClientProviders>
  );
}

/** The refinery Runs tab over one session, read through the session's own verbs. */
export function RunsTabStory({ characterId, sessionId }: { readonly characterId: CharacterId; readonly sessionId: RefinerySessionId }): ReactElement {
  return (
    <CtClientProviders>
      <RunsTabBody state={{ characterId, sessionId }} />
    </CtClientProviders>
  );
}
