// One section of the Familiar settings group: its anchor, its heading when its part carries no title of its own, and the
// boundary its reads load and fail inside. A part that titles itself sits in a bare anchor, so no heading repeats.

import { Section } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import { BUDDY_SETTINGS_ERROR_LABEL } from "../lib/buddy-copy.ts";

export interface FamiliarSettingSectionProps {
  readonly anchorId: string;
  /** The catalog label, drawn as the heading; `null` when the part titles itself. */
  readonly heading: string | null;
  readonly children: ReactElement;
}

export function FamiliarSettingSection({ anchorId, heading, children }: FamiliarSettingSectionProps): ReactElement {
  const guarded = (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={2} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={BUDDY_SETTINGS_ERROR_LABEL} onRetry={retry} />}
    >
      {children}
    </QueryBoundary>
  );
  return heading === null ? (
    <Section divider={true} id={anchorId}>
      {guarded}
    </Section>
  ) : (
    <Section divider={true} heading={heading} id={anchorId}>
      {guarded}
    </Section>
  );
}

/** The line the familiar speaks by, as the server holds it: its own soul's, or its temperament's canned one. */
export function FamiliarPersonality(): ReactElement {
  const trpc = useTRPC();
  const { data: companion } = useSuspenseQuery(trpc.buddy.companion.queryOptions());
  return <Text cap="prose">{companion.personality}</Text>;
}
