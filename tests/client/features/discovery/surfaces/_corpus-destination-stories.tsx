import type { ResolvedContextTabs } from "@orb/client/lib";
import { clearCorpusSelection, selectCorpusArtifact, selectCorpusCharacter, setCorpusMode, useSectionRegistry } from "@orb/client/state";
import type { CharacterId } from "@orb/kit/ids";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement, ReactNode } from "react";
import { useLayoutEffect, useState } from "react";

type Destination = Parameters<typeof selectCorpusArtifact>[0];

type CorpusDestinationStoryProps =
  | { readonly open: "character"; readonly characterId: CharacterId }
  | { readonly open: "artifact"; readonly destination: Destination };

function CorpusDestination(props: CorpusDestinationStoryProps): ReactElement {
  useLayoutEffect(() => {
    clearCorpusSelection();
    setCorpusMode("explore");
    if (props.open === "character") {
      selectCorpusCharacter(props.characterId);
    } else {
      selectCorpusArtifact(props.destination);
    }
  }, [props]);
  const content = useSectionRegistry().get("corpus").content;
  if (typeof content !== "function") {
    throw new Error("Corpus must expose its production content");
  }
  return <Container>{content()}</Container>;
}

/** The production Corpus CONTENT pane with one destination opened, the way the finder and the context tabs open it. */
export function CorpusDestinationStory(props: CorpusDestinationStoryProps): ReactElement {
  return (
    <CtClientProviders>
      <CorpusDestination {...props} />
    </CtClientProviders>
  );
}

// Calls the section's resolver the way the shell's context host does: as a hook handed in by the definition.
function ResolvedTabs({ useResolved }: { readonly useResolved: () => ResolvedContextTabs | null }): ReactNode {
  return useResolved()?.tabs.map((tab) => <Container key={tab.id}>{tab.node}</Container>) ?? null;
}

function CorpusDestinationContext({ destination }: { readonly destination: Destination }): ReactNode {
  // Open the destination before the first resolve, as the finder does before the context panel reads it.
  useState(() => {
    clearCorpusSelection();
    setCorpusMode("explore");
    selectCorpusArtifact(destination);
    return true;
  });
  const { context } = useSectionRegistry().get("corpus");
  return context.kind === "tabs" ? <ResolvedTabs useResolved={context.useResolved} /> : null;
}

/** The Corpus CONTEXT panel's tabs as the shell resolves them for one opened destination. */
export function CorpusDestinationContextStory({ destination }: { readonly destination: Destination }): ReactElement {
  return (
    <CtClientProviders>
      <CorpusDestinationContext destination={destination} />
    </CtClientProviders>
  );
}
