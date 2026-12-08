import { connectionsListSection } from "@orb/client/features/credentials";
import type { ConnectionEditorFact } from "@orb/client/state";
import { requestConnectionEditor } from "@orb/client/state";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import type { UserConnectionId } from "@orb/kit/ids";
import { CtAppearanceChannels, CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useEffect } from "react";

/** A door outside the list asking for one connection's editor with its Advanced tier open, as the preset deck's does, or
 *  on its Server parameters form, as the deck's add-a-parameter action does. */
function RequestEditor({
  connectionId,
  fact,
  serverParams,
}: {
  readonly connectionId: UserConnectionId;
  readonly fact?: ConnectionEditorFact;
  readonly serverParams?: true;
}): null {
  useEffect(() => {
    if (serverParams === true) {
      requestConnectionEditor(connectionId, { serverParams });
      return;
    }
    requestConnectionEditor(connectionId, fact === undefined ? { openAdvanced: true } : { fact });
  }, [connectionId, fact, serverParams]);
  return null;
}

/** The real Connections list contribution at a pane width and appearance, optionally asked to open one editor. */
export function ConnectionLimitsStory({
  width,
  appearance,
  requested,
  fact,
  serverParams,
}: {
  readonly width: number;
  readonly appearance: AppearanceSettings;
  readonly requested?: UserConnectionId;
  readonly fact?: ConnectionEditorFact;
  readonly serverParams?: true;
}): ReactElement {
  return (
    <CtClientProviders>
      <CtAppearanceChannels settings={appearance}>
        {requested === undefined ? null : (
          <RequestEditor connectionId={requested} {...(fact === undefined ? {} : { fact })} {...(serverParams === undefined ? {} : { serverParams })} />
        )}
        <Container style={{ inlineSize: width }}>{connectionsListSection.body("connection-limits-subject")}</Container>
      </CtAppearanceChannels>
    </CtClientProviders>
  );
}
