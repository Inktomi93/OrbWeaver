// Model roles through its own config contribution: the Utility role's group carries the shared role-preset picker,
// so the credentials suite drives the real Utility surface over a real root and reads the stored seeds choice back.
import { connectionsRolesSection } from "@orb/client/features/credentials";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container, Stack } from "@orb/ui/layout";
import type { ReactElement } from "react";

export function UtilityPresetStory(): ReactElement {
  return (
    <CtClientProviders>
      <Stack className="h-screen" scroll="y">
        <Container className="h-full">{connectionsRolesSection.body("connections-roles")}</Container>
      </Stack>
    </CtClientProviders>
  );
}
