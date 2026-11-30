import { CtClientProviders } from "@orb/testkit/browser";
import type { ReactElement } from "react";
import { AppRoot } from "#client/routes/app-root.tsx";

/** The production app root, where the hatch prompt mounts and the rail wears the Den's state. */
export function BuddyShellStory(): ReactElement {
  return (
    <CtClientProviders>
      <AppRoot />
    </CtClientProviders>
  );
}
