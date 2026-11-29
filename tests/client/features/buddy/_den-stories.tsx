import { openBuddySession, useSectionRegistry } from "@orb/client/state";
import type { BuddyBranchId } from "@orb/kit/ids";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useEffect } from "react";

function DenContent({ deepLink }: { readonly deepLink: BuddyBranchId | undefined }): ReactElement {
  const content = useSectionRegistry().get("den").content;
  // The deep link a build notice's Open fires, before the Den reads which session to show.
  useEffect(() => {
    if (deepLink !== undefined) {
      openBuddySession(deepLink, "workshop");
    }
  }, [deepLink]);
  if (typeof content !== "function") {
    throw new Error("the Den section must provide its production content");
  }
  return <>{content()}</>;
}

/** The composed Den section's production content at a fixed width, optionally opened through a build notice's deep link. */
export function DenStory({ width, deepLink }: { readonly width: number; readonly deepLink?: BuddyBranchId }): ReactElement {
  return (
    <CtClientProviders>
      <Container data-slot="den-subject" style={{ inlineSize: width }}>
        <DenContent deepLink={deepLink} />
      </Container>
    </CtClientProviders>
  );
}
