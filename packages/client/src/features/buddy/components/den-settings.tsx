// The Den's settings view, and its off state. The view holds what is the buddy's as a whole rather than one session's: its
// switch, its context size, its room, what it may do, what it remembers and its removal. A buddy that is turned off refuses every
// door but its switch, the status read and the delete, so the Den shows `DenOff`: the same switch and the same delete,
// with the rest explained away rather than drawn dead.

import { Card } from "@orb/ui/card";
import { Section, Stack } from "@orb/ui/layout";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import { useMobileViewport } from "#state";
import { BUDDY_OFF_DESCRIPTION, BUDDY_OFF_TITLE, BUDDY_SETTINGS_ERROR_LABEL, GRANTS_HEADING, PERSONALITY_HEADING } from "../lib/buddy-copy.ts";
import { DenContextSize } from "./den-context-size.tsx";
import { DenGrants } from "./den-grants.tsx";
import { DenMemories } from "./den-memories.tsx";
import { DenStatsSection } from "./den-perch.tsx";
import { BuddyPower, DeleteBuddy } from "./den-power.tsx";
import { DenRoomPicker } from "./den-room-picker.tsx";

function Guarded({ children, rows = 2 }: { readonly children: ReactElement; readonly rows?: number }): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={rows} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={BUDDY_SETTINGS_ERROR_LABEL} onRetry={retry} />}
    >
      {children}
    </QueryBoundary>
  );
}

// The line the buddy speaks by, as the server holds it: its own soul's, or its temperament's canned one. Read-only; the
// buddy's user is the only one who sees it.
function BuddyPersonality(): ReactElement {
  const trpc = useTRPC();
  const { data: companion } = useSuspenseQuery(trpc.buddy.companion.queryOptions());
  return (
    <Section level={2} kicker={PERSONALITY_HEADING} data-slot="den-settings-personality">
      <Text cap="prose">{companion.personality}</Text>
    </Section>
  );
}

export function DenSettings(): ReactElement {
  // A phone's perch has no room for the stats, so they live here instead.
  const phone = useMobileViewport();
  return (
    <Stack gap="section" data-slot="den-settings">
      {phone ? (
        <Card frame="panel">
          <Guarded rows={5}>
            <DenStatsSection />
          </Guarded>
        </Card>
      ) : null}
      <Card frame="panel">
        <Stack gap="section">
          <Guarded rows={1}>
            <BuddyPersonality />
          </Guarded>
          <Guarded rows={1}>
            <BuddyPower />
          </Guarded>
          <Guarded>
            <DenContextSize />
          </Guarded>
          <Guarded rows={1}>
            <DenRoomPicker />
          </Guarded>
        </Stack>
      </Card>
      <Card frame="panel">
        <Section level={2} kicker={GRANTS_HEADING}>
          <Guarded rows={4}>
            <DenGrants />
          </Guarded>
        </Section>
      </Card>
      <Card frame="panel">
        <DenMemories />
      </Card>
      <Card frame="panel">
        <DeleteBuddy />
      </Card>
    </Stack>
  );
}

export function DenOff(): ReactElement {
  return (
    <Card frame="panel" data-slot="den-off">
      <Stack gap="section">
        <Stack gap="tight">
          <Heading level={2} face="display">
            {BUDDY_OFF_TITLE}
          </Heading>
          <Text voice="gloss" ink="muted" cap="prose">
            {BUDDY_OFF_DESCRIPTION}
          </Text>
        </Stack>
        <BuddyPower turnOn={true} />
        <DeleteBuddy />
      </Stack>
    </Card>
  );
}
