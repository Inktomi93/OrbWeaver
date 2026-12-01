import { WireViewer, wireViewOfCapture } from "@orb/client/components";
import type { WireCapture } from "@orb/contracts/debug";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";

/** The shared wire view over a live capture: the literal provider body one send carried, drawn by the same renderer a
 *  stored variant's wire goes through. */
export function WireCaptureStory({ capture }: { readonly capture: WireCapture }): ReactElement {
  return (
    <CtClientProviders>
      <Container>
        <WireViewer view={wireViewOfCapture(capture)} />
      </Container>
    </CtClientProviders>
  );
}
