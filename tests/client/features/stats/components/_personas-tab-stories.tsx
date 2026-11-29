import { insightsContextTabs } from "@orb/client/features/stats";
import { clearAnalyticsSelection } from "@orb/client/state";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useLayoutEffect } from "react";

function PersonasTab(): ReactElement {
  // Library scope: the tab reads every chat, with no character drilled.
  useLayoutEffect(() => {
    clearAnalyticsSelection();
  }, []);
  const personas = insightsContextTabs.find((tab) => tab.id === "personas");
  if (personas === undefined) {
    throw new Error("Insights has no Personas contribution");
  }
  return (
    <Container className="flex flex-col min-block-0" style={{ inlineSize: 440, blockSize: 900 }}>
      {personas.body({ mode: "insights" })}
    </Container>
  );
}

/** The production Insights Personas tab contribution at the context panel's width. */
export function PersonasTabStory(): ReactElement {
  return (
    <CtClientProviders>
      <PersonasTab />
    </CtClientProviders>
  );
}
