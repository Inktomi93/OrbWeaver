import { openConfigTo, useSectionRegistry } from "@orb/client/state";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useLayoutEffect } from "react";

function WorldInfoLanding(): ReactElement {
  useLayoutEffect(() => {
    openConfigTo("worldInfo");
  }, []);
  const definition = useSectionRegistry().get("config");
  if (typeof definition.content !== "function") {
    throw new Error("The production settings section has no content renderer");
  }
  return <>{definition.content()}</>;
}

/** The production World Info library landing, whose overflow menu holds the book import door. */
export function WorldInfoLandingStory(): ReactElement {
  return (
    <CtClientProviders>
      <Container aria-label="World info host" role="group" style={{ inlineSize: 960, blockSize: 560 }}>
        <WorldInfoLanding />
      </Container>
    </CtClientProviders>
  );
}
