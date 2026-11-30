import { pluginsBuddySection, pluginsInstalledSection } from "@orb/client/features/plugin";
import { ConfigSectionRegistryProvider, useSectionRegistry } from "@orb/client/state";
import { CtClientProviders, configSections } from "@orb/testkit/browser";
import { Container, Stack } from "@orb/ui/layout";
import type { ReactElement } from "react";

function DenContent(): ReactElement {
  const content = useSectionRegistry().get("den").content;
  if (typeof content !== "function") {
    throw new Error("the Den section must provide its production content");
  }
  return <>{content()}</>;
}

/** The registered Installed and buddy contributions beside the composed Den, so an approval made in the Den's Workshop
 *  shows up in the Installed list live, and the buddy section's pointer opens that Den. */
export function BuddyApprovalStory({ width }: { readonly width: number }): ReactElement {
  return (
    <CtClientProviders>
      <ConfigSectionRegistryProvider value={configSections}>
        <Container data-slot="buddy-approval-subject" style={{ inlineSize: width }}>
          <Stack gap="section">
            {pluginsInstalledSection.body("buddy-approval-installed")}
            {pluginsBuddySection.body("buddy-approval-proposals")}
            <DenContent />
          </Stack>
        </Container>
      </ConfigSectionRegistryProvider>
    </CtClientProviders>
  );
}
