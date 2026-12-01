// The familiar's CONTEXT pane bodies: its band and its two tabs, Familiar and Memories. The pane is about the familiar,
// whichever session is on show; a session's own work is its Changes in the content. Each tab draws `ContextTabBody` at
// its root, with its boundary inside, so loading and failure take the inset the settled tab does.
//
// A pending companion read loads in the shape it settles into: the band is its portrait scene over the familiar's name,
// line and bond, and the Familiar tab is its care row, stats meters and lines. Both name what they load, so the hatch
// payoff is never a silent stack of text bars where the portrait belongs (UI-Architecture-and-Layout.md §4.3 rule 7).

import { BUDDY_STATS } from "@orb/contracts/buddy";
import type { BuddyBranchId } from "@orb/kit/ids";
import { Row, Stack } from "@orb/ui/layout";
import { Skeleton } from "@orb/ui/skeleton";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { ContextTabBody, QueryBoundary } from "#components";
import { QueryErrorState } from "#data";
import { BUDDY_SETTINGS_ERROR_LABEL, DEN_BAND_LOADING_NAME, DEN_FAMILIAR_LOADING_NAME } from "../lib/buddy-copy.ts";
import { DenMemories } from "./den-memories.tsx";
import { DenBand, DenFamiliarTab } from "./den-perch.tsx";

function Guarded({
  resetKeys,
  fallback,
  reserveKey,
  children,
}: {
  readonly resetKeys: readonly unknown[];
  readonly fallback: ReactElement;
  readonly reserveKey: string;
  readonly children: ReactElement;
}): ReactElement {
  return (
    <QueryBoundary
      resetKeys={resetKeys}
      fallback={fallback}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={BUDDY_SETTINGS_ERROR_LABEL} onRetry={retry} />}
      reserveKey={reserveKey}
    >
      {children}
    </QueryBoundary>
  );
}

// The band's pending form: one portrait block where the scene stands, then the name, line and bond it settles under. The
// wait is said in words as well as shaped (4447): a person right after a hatch is looking for their familiar, and bars
// alone never tell them it is coming.
function DenBandLoading(): ReactElement {
  return (
    <Stack aria-busy={true} aria-label={DEN_BAND_LOADING_NAME} data-slot="den-band-pending" gap="block" role="status">
      <Skeleton className="aspect-portrait" variant="portrait" width="full" />
      <Stack gap="tight">
        <Text voice="gloss">{DEN_BAND_LOADING_NAME}</Text>
        <Skeleton height="lineLabel" width="half" />
        <Skeleton height="lineMicro" width="full" />
        <Skeleton height="lineMicro" width="threeQuarters" />
      </Stack>
      <Row align="center" gap="row">
        <Skeleton height="lineMicro" width="sixth" />
        <Skeleton grow={true} height="lineMicro" />
        <Skeleton height="lineMicro" width="sixth" />
      </Row>
    </Stack>
  );
}

// The Familiar tab's pending form: its care row, the stats meters and the lines beneath them, with the wait said in
// words first so the tab is never a wall of bars with no name on it (4447).
function DenFamiliarLoading(): ReactElement {
  return (
    <Stack aria-busy={true} aria-label={DEN_FAMILIAR_LOADING_NAME} data-slot="den-familiar-pending" gap="section" role="status">
      <Text voice="gloss">{DEN_FAMILIAR_LOADING_NAME}</Text>
      <Row gap="field" wrap={true}>
        <Skeleton height="chip" width="third" />
        <Skeleton height="chip" width="third" />
        <Skeleton height="chip" width="quarter" />
      </Row>
      <Stack gap="tight">
        <Skeleton height="lineMicro" width="third" />
        {BUDDY_STATS.map((stat) => (
          <Row align="center" gap="row" key={stat}>
            <Skeleton height="lineMicro" width="quarter" />
            <Skeleton grow={true} height="lineMicro" />
          </Row>
        ))}
      </Stack>
      <Stack gap="tight">
        <Skeleton height="lineMicro" width="full" />
        <Skeleton height="lineMicro" width="threeQuarters" />
      </Stack>
    </Stack>
  );
}

/** The band reads the session on show only for the pet's pose while it builds. */
export function DenBandBody({ sessionId }: { readonly sessionId: BuddyBranchId | null }): ReactElement {
  return (
    <Guarded resetKeys={[sessionId]} fallback={<DenBandLoading />} reserveKey="den.band">
      <DenBand sessionId={sessionId} />
    </Guarded>
  );
}

export function DenFamiliarBody(): ReactElement {
  return (
    <ContextTabBody kind="sections">
      <Guarded resetKeys={[]} fallback={<DenFamiliarLoading />} reserveKey="den.familiar">
        <DenFamiliarTab />
      </Guarded>
    </ContextTabBody>
  );
}

export function DenMemoriesBody(): ReactElement {
  return (
    <ContextTabBody kind="sections">
      <DenMemories />
    </ContextTabBody>
  );
}
