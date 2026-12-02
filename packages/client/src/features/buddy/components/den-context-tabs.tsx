// The familiar's CONTEXT pane bodies: its band and its three tabs, Familiar, Memories and Rule fires. The pane
// is about the familiar, whichever session is on show; a session's own work is its Changes in the content. Each
// tab draws `ContextTabBody` at its root, with its boundary inside, so loading and failure take the inset the
// settled tab does.
//
// The companion read starts when the pane mounts — after a hatch, that is AFTER the app is ready — so a pending pane
// loads in the shape it settles into and names what it loads in words: the band is its room's own frame under a shimmer,
// over the familiar's name, line and bond, and the Familiar tab is its care row, stats meters and lines under its own
// wait. The hatch payoff is never a silent stack of text bars where the room belongs (4447, 4473;
// UI-Architecture-and-Layout.md §4.3 rule 7).

import { BUDDY_STATS } from "@orb/contracts/buddy";
import type { BuddyBranchId } from "@orb/kit/ids";
import { Row, Stack } from "@orb/ui/layout";
import { PixelScene } from "@orb/ui/pixel-scene";
import { Skeleton } from "@orb/ui/skeleton";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { ContextTabBody, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows } from "#data";
import {
  BUDDY_SETTINGS_ERROR_LABEL,
  DEN_BAND_LOADING_NAME,
  DEN_FAMILIAR_LOADING_NAME,
  DEN_FIRES_ERROR_LABEL,
  DEN_FIRES_LOADING_NAME,
  DEN_LOADING_LINE,
} from "../lib/buddy-copy.ts";
import { DEN_STAGE } from "../lib/den-rooms.ts";
import { DenFires } from "./den-fires.tsx";
import { DenMemories } from "./den-memories.tsx";
import { DenBand, DenFamiliarTab } from "./den-perch.tsx";

// The scene's host: `relative` is the ONE positioning string a feature keeps — it paints nothing and only opens the
// containing block the shimmer's `placed="fill"` resolves against (UI-Density-Law §4.3; 4522).
const SCENE_HOST = "relative";

function Guarded({
  resetKeys,
  fallback,
  reserveKey,
  errorLabel = BUDDY_SETTINGS_ERROR_LABEL,
  children,
}: {
  readonly resetKeys: readonly unknown[];
  readonly fallback: ReactElement;
  readonly reserveKey: string;
  readonly errorLabel?: string;
  readonly children: ReactElement;
}): ReactElement {
  return (
    <QueryBoundary
      resetKeys={resetKeys}
      fallback={fallback}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={errorLabel} onRetry={retry} />}
      reserveKey={reserveKey}
    >
      {children}
    </QueryBoundary>
  );
}

// The band's pending form: the room's own frame where the scene stands, shimmering under its fill, then the name and
// personality as bars, the wait in the line slot where the familiar's own line settles, and the bond row.
function DenBandLoading(): ReactElement {
  return (
    <Stack aria-busy={true} aria-label={DEN_BAND_LOADING_NAME} data-slot="den-band-pending" gap="block" role="status">
      <Stack className={SCENE_HOST}>
        <PixelScene width={DEN_STAGE.w} height={DEN_STAGE.h} layers={{}} />
        <Skeleton placed="fill" />
      </Stack>
      <Stack gap="tight">
        <Skeleton height="lineLabel" width="half" />
        <Skeleton height="lineMicro" width="full" />
        <Skeleton height="lineMicro" width="threeQuarters" />
        <Text data-slot="den-line">{DEN_LOADING_LINE}</Text>
      </Stack>
      <Row align="center" gap="row">
        <Skeleton height="lineMicro" width="sixth" />
        <Skeleton grow={true} height="lineMicro" />
        <Skeleton height="lineMicro" width="sixth" />
      </Row>
    </Stack>
  );
}

// The Familiar tab's pending form: its wait in its own line slot, then its care row, the stats meters and the lines
// beneath them.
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

// The Rule fires tab's pending form: its wait in its own line slot over the rows' shapes, so the tab settles
// into the same inset and the hatch payoff is never a silent stack of bars.
function DenFiresLoading(): ReactElement {
  return (
    <Stack aria-busy={true} aria-label={DEN_FIRES_LOADING_NAME} data-slot="den-fires-pending" gap="section" role="status">
      <Text voice="gloss">{DEN_FIRES_LOADING_NAME}</Text>
      <SkeletonRows count={3} shape="line" />
    </Stack>
  );
}

/** 4573 — the familiar-authored rules' fires, read from the host's durable ledger. */
export function DenFiresBody(): ReactElement {
  return (
    <ContextTabBody kind="sections">
      <Guarded resetKeys={[]} fallback={<DenFiresLoading />} reserveKey="den.fires" errorLabel={DEN_FIRES_ERROR_LABEL}>
        <DenFires />
      </Guarded>
    </ContextTabBody>
  );
}
