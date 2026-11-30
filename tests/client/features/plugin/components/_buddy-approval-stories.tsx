import { pluginsBuddySection, pluginsInstalledSection } from "@orb/client/features/plugin";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container, Stack } from "@orb/ui/layout";
import type { ReactElement } from "react";

/** The registered Installed and buddy contributions side by side, so an approval's install shows up in the list live. */
export function BuddyApprovalStory({ width }: { readonly width: number }): ReactElement {
  return (
    <CtClientProviders>
      <Container data-slot="buddy-approval-subject" style={{ inlineSize: width }}>
        <Stack gap="section">
          {pluginsInstalledSection.body("buddy-approval-installed")}
          {pluginsBuddySection.body("buddy-approval-proposals")}
        </Stack>
      </Container>
    </CtClientProviders>
  );
}
