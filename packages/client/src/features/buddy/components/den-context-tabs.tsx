// The familiar's CONTEXT pane bodies: its band and its tabs. Each draws `ContextTabBody` at its root on every branch, with
// its boundary inside, so loading and failure take the inset the settled tab does. The Workshop is the approval's one
// home in the Den (F15): a Review lands on it with the approval in view and focused, once.

import type { BuddyBranchId } from "@orb/kit/ids";
import type { ReactElement, ReactNode } from "react";
import { ContextTabBody, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows } from "#data";
import { consumeDenWorkshopLanding, useDenWorkshopLanding } from "#state";
import type { BuddySession } from "../hooks/use-den-session.ts";
import { useDenSessionBuild, useDenSessions } from "../hooks/use-den-session.ts";
import { BUDDY_SETTINGS_ERROR_LABEL } from "../lib/buddy-copy.ts";
import { DenMemories } from "./den-memories.tsx";
import { DenBand, DenCareTab, DenStatsTab } from "./den-perch.tsx";
import { WorkshopPanel } from "./workshop-panel.tsx";

/** The session's approval screen, rendered by the plugin feature and handed in at the door. */
export type DenApprovalSlot = (session: BuddySession) => ReactNode;

function Guarded({
  resetKeys,
  rows,
  reserveKey,
  children,
}: {
  readonly resetKeys: readonly unknown[];
  readonly rows: number;
  readonly reserveKey: string;
  readonly children: ReactElement;
}): ReactElement {
  return (
    <QueryBoundary
      resetKeys={resetKeys}
      fallback={<SkeletonRows count={rows} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={BUDDY_SETTINGS_ERROR_LABEL} onRetry={retry} />}
      reserveKey={reserveKey}
    >
      {children}
    </QueryBoundary>
  );
}

export function DenBandBody({ sessionId }: { readonly sessionId: BuddyBranchId | null }): ReactElement {
  return (
    <Guarded resetKeys={[sessionId]} rows={4} reserveKey="den.band">
      <DenBand sessionId={sessionId} />
    </Guarded>
  );
}

export function DenCareBody(): ReactElement {
  return (
    <ContextTabBody kind="sections">
      <Guarded resetKeys={[]} rows={4} reserveKey="den.care">
        <DenCareTab />
      </Guarded>
    </ContextTabBody>
  );
}

export function DenStatsBody({ sessionId }: { readonly sessionId: BuddyBranchId | null }): ReactElement {
  return (
    <ContextTabBody kind="sections">
      <Guarded resetKeys={[sessionId]} rows={6} reserveKey="den.stats">
        <DenStatsTab sessionId={sessionId} />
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

function SessionWorkshop({ sessionId, approval }: { readonly sessionId: BuddyBranchId; readonly approval: DenApprovalSlot }): ReactElement {
  const session = useDenSessions().find((entry) => entry.id === sessionId);
  const { build, state, proposalWaiting } = useDenSessionBuild(sessionId);
  const landing = useDenWorkshopLanding();
  return (
    <WorkshopPanel
      sessionId={sessionId}
      build={build}
      state={state}
      approval={proposalWaiting && session !== undefined ? approval(session) : null}
      reviewing={landing === "workshop"}
      onReviewed={consumeDenWorkshopLanding}
    />
  );
}

export function DenWorkshopBody({ sessionId, approval }: { readonly sessionId: BuddyBranchId; readonly approval: DenApprovalSlot }): ReactElement {
  return (
    <ContextTabBody kind="sections">
      <Guarded resetKeys={[sessionId]} rows={6} reserveKey="den.workshop">
        <SessionWorkshop sessionId={sessionId} approval={approval} />
      </Guarded>
    </ContextTabBody>
  );
}
