import { connectionsKeysSection, connectionsListSection, connectionsRolesSection } from "@orb/client/features/credentials";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container, Stack } from "@orb/ui/layout";
import type { ReactElement } from "react";

/** The Connections group's three sections through their config contributions, mounted together as the group mounts them. */
export function ConnectionsGroupStory(): ReactElement {
  return (
    <CtClientProviders>
      <Stack className="h-screen" scroll="y">
        <Container className="h-full">
          {connectionsListSection.body("connections-list")}
          {connectionsRolesSection.body("connections-roles")}
          {connectionsKeysSection.body("connections-keys")}
        </Container>
      </Stack>
    </CtClientProviders>
  );
}
