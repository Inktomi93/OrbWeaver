import { connectionsKeysSection, connectionsListSection } from "@orb/client/features/credentials";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import { CtAppearanceChannels, CtClientProviders, CtUserBus } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";

/** The real Connections contribution retains the list-to-editor focus handoff. */
export function ConnectionActionGroupsStory({ width, appearance }: { readonly width: number; readonly appearance: AppearanceSettings }): ReactElement {
  return (
    <CtClientProviders>
      <CtAppearanceChannels settings={appearance}>
        <Container style={{ inlineSize: width }}>{connectionsListSection.body("connection-action-subject")}</Container>
      </CtAppearanceChannels>
    </CtClientProviders>
  );
}

/** The same contribution under the user bus the app root wires, so a server event reaches the reads it invalidates. */
export function ConnectionEditorBusStory({ width }: { readonly width: number }): ReactElement {
  return (
    <CtClientProviders>
      <CtUserBus>
        <Container style={{ inlineSize: width }}>{connectionsListSection.body("connection-action-subject")}</Container>
      </CtUserBus>
    </CtClientProviders>
  );
}

/** The Saved keys contribution owns redaction and the live/revoked action split. */
export function CredentialActionGroupsStory({ width, appearance }: { readonly width: number; readonly appearance: AppearanceSettings }): ReactElement {
  return (
    <CtClientProviders>
      <CtAppearanceChannels settings={appearance}>
        <Container style={{ inlineSize: width }} data-slot="credential-action-host">
          {connectionsKeysSection.body("credential-action-subject")}
        </Container>
      </CtAppearanceChannels>
    </CtClientProviders>
  );
}
