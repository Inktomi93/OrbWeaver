// The familiar's CONTEXT pane bodies: its band and its two tabs, Familiar and Memories. The pane is about the familiar,
// whichever session is on show; a session's own work is its Changes in the content. Each tab draws `ContextTabBody` at
// its root, with its boundary inside, so loading and failure take the inset the settled tab does.
//
// The companion read starts when the pane mounts — after a hatch, that is AFTER the app is ready — so the boundary says
// what it is loading in words. Skeleton bars with no name read as a broken pane to the person who just hatched (4447).

import type { BuddyBranchId } from "@orb/kit/ids";
import type { ReactElement } from "react";
import { ContextTabBody, MutedLine, QueryBoundary } from "#components";
import { QueryErrorState } from "#data";
import { BUDDY_SETTINGS_ERROR_LABEL, DEN_LOADING_LINE } from "../lib/buddy-copy.ts";
import { DenMemories } from "./den-memories.tsx";
import { DenBand, DenFamiliarTab } from "./den-perch.tsx";

function Guarded({
  resetKeys,
  reserveKey,
  children,
}: {
  readonly resetKeys: readonly unknown[];
  readonly reserveKey: string;
  readonly children: ReactElement;
}): ReactElement {
  return (
    <QueryBoundary
      resetKeys={resetKeys}
      fallback={
        <MutedLine announce={true} data-slot="den-loading">
          {DEN_LOADING_LINE}
        </MutedLine>
      }
      renderError={(_error, retry): ReactElement => <QueryErrorState label={BUDDY_SETTINGS_ERROR_LABEL} onRetry={retry} />}
      reserveKey={reserveKey}
    >
      {children}
    </QueryBoundary>
  );
}

/** The band reads the session on show only for the pet's pose while it builds. */
export function DenBandBody({ sessionId }: { readonly sessionId: BuddyBranchId | null }): ReactElement {
  return (
    <Guarded resetKeys={[sessionId]} reserveKey="den.band">
      <DenBand sessionId={sessionId} />
    </Guarded>
  );
}

export function DenFamiliarBody(): ReactElement {
  return (
    <ContextTabBody kind="sections">
      <Guarded resetKeys={[]} reserveKey="den.familiar">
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
