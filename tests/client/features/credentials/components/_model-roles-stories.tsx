import { connectionsRolesSection } from "@orb/client/features/credentials";
import { CtClientProviders, CtUserBus } from "@orb/testkit/browser";
import { Container, Stack } from "@orb/ui/layout";
import type { ReactElement } from "react";

/** The Model roles section through its config contribution, in a viewport-high column. */
export function ModelRolesStory(): ReactElement {
  return (
    <CtClientProviders>
      <Stack className="h-screen" scroll="y">
        <Container className="h-full">{connectionsRolesSection.body("connections-roles")}</Container>
      </Stack>
    </CtClientProviders>
  );
}

/** The same section under the user bus the app root wires, so a server event reaches the reads it invalidates. */
export function ModelRolesBusStory(): ReactElement {
  return (
    <CtClientProviders>
      <CtUserBus>
        <Stack className="h-screen" scroll="y">
          <Container className="h-full">{connectionsRolesSection.body("connections-roles")}</Container>
        </Stack>
      </CtUserBus>
    </CtClientProviders>
  );
}
