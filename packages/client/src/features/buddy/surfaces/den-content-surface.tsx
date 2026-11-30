// The Den's CONTENT (D362, D364): the familiar's terminal. Before the hatch it is only the hatch: no sessions, no console,
// nothing of the familiar, until the cocoon plays open (`useHatchRevealPhase`), and the husk holds on screen while the Den
// loads. Once hatched it is the console of the session on show, or the chat with the familiar when the list picked it.
// A familiar turned off refuses every door but its switch, so the content says so and points at its switch in Settings.
// A running build's live tail is joined here, where the Den is open, and the familiar's pane reads what it refetches.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { Row, Stack } from "@orb/ui/layout";
import type { ReactElement, ReactNode } from "react";
import { useDeferredValue } from "react";
import { ContentPane, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { consumeDenReview, openConfigTo, selectBuddySession, useDenReviewPending, useDenSessionView, useDenSubject, useHatchRevealPhase } from "#state";
import { DenChat } from "../components/den-chat.tsx";
import { DenConsole } from "../components/den-console.tsx";
import { DenFork } from "../components/den-fork.tsx";
import { DenHatchWithModel } from "../components/den-hatch-model.tsx";
import { DenHistory } from "../components/den-history.tsx";
import { DenMerge } from "../components/den-merge.tsx";
import { DenSessionContext } from "../components/den-perch.tsx";
import { DenViewSwitch } from "../components/den-view-switch.tsx";
import { WorkshopPanel } from "../components/workshop-panel.tsx";
import { useBuddyBuildStream } from "../hooks/use-buddy-build-stream.ts";
import { useStartBuddySession } from "../hooks/use-buddy-mutations.ts";
import type { BuddySession } from "../hooks/use-den-session.ts";
import { useDenSessionBuild, useDenSessionId, useDenSessions } from "../hooks/use-den-session.ts";
import {
  BUDDY_OFF_DESCRIPTION,
  BUDDY_OFF_TITLE,
  DEN_NEW_SESSION_ACTION,
  DEN_NO_SESSION_DESCRIPTION,
  DEN_NO_SESSION_TITLE,
  DEN_OPEN_SETTINGS,
  newSessionName,
} from "../lib/buddy-copy.ts";
import type { BuddyBuildRow } from "../lib/den-model.ts";
import { DEN_FORK_ACTION } from "../lib/fork-copy.ts";

// The live tail of a running build, mounted only while it is active so its room detaches when the build ends.
function LiveBuild({ build }: { readonly build: BuddyBuildRow }): null {
  useBuddyBuildStream(build.id, build.params.sessionId);
  return null;
}

// A session's Changes: what its builds left and what they cost, how the newest ended, the approval, which is the
// approval's one home in the Den, and under it the session's History. A Review lands here with the approval in view and
// focused, once.
function SessionChanges({ sessionId, approval }: { readonly sessionId: BuddyBranchId; readonly approval: DenApprovalSlot }): ReactElement {
  const session = useDenSessions().find((entry) => entry.id === sessionId);
  const { build, state, proposalWaiting } = useDenSessionBuild(sessionId);
  const reviewing = useDenReviewPending();
  return (
    <ContentPane inset="block" data-slot="den-changes">
      <Stack gap="section">
        <DenViewSwitch />
        <WorkshopPanel
          sessionId={sessionId}
          build={build}
          state={state}
          approval={proposalWaiting && session !== undefined ? approval(session) : null}
          reviewing={reviewing}
          onReviewed={consumeDenReview}
        />
        <DenSessionContext sessionId={sessionId} />
        <DenHistory sessionId={sessionId} />
      </Stack>
    </ContentPane>
  );
}

function SessionView({
  sessionId,
  onNewSession,
  approval,
}: {
  readonly sessionId: BuddyBranchId;
  readonly onNewSession: () => void;
  readonly approval: DenApprovalSlot;
}): ReactElement {
  const trpc = useTRPC();
  const sessions = useDenSessions();
  const view = useDenSessionView();
  const { build, busy } = useDenSessionBuild(sessionId);
  const { data: proposals } = useSuspenseQuery(trpc.buddy.listProposals.queryOptions());
  const { data: drafts } = useSuspenseQuery(trpc.buddy.reviewDrafts.queryOptions());
  const fork = sessions.find((entry) => entry.id === sessionId)?.fork ?? null;
  return (
    <>
      {build !== null && busy ? <LiveBuild key={build.id} build={build} /> : null}
      {view === "changes" ? (
        <SessionChanges sessionId={sessionId} approval={approval} />
      ) : (
        <DenConsole
          key={sessionId}
          sessionId={sessionId}
          waiting={proposals.length + drafts.drafts.length}
          onNewSession={onNewSession}
          lead={
            <Stack gap="row">
              <DenViewSwitch />
              {fork === null ? null : <DenMerge sessionId={sessionId} fork={fork} />}
            </Stack>
          }
        />
      )}
    </>
  );
}

function HatchedDen({ approval }: { readonly approval: DenApprovalSlot }): ReactElement {
  const trpc = useTRPC();
  const subject = useDenSubject();
  const sessionId = useDenSessionId();
  const sessions = useDenSessions();
  const start = useStartBuddySession({ trpc, invalidation: useInvalidation() });
  const startSession = (): void => {
    // useStartBuddySession carries its errorToast.
    start
      .mutateAsync({ name: newSessionName(sessions.length) })
      .then((created) => selectBuddySession(created.id))
      .catch(rethrowUnlessTrpcFailure);
  };
  if (subject?.kind === "chat") {
    return <DenChat />;
  }
  if (sessionId === null) {
    return (
      <ContentPane inset="block" data-slot="den-no-session">
        <EmptyState
          title={DEN_NO_SESSION_TITLE}
          titleAs="h2"
          description={DEN_NO_SESSION_DESCRIPTION}
          action={
            <Row align="center" gap="row" justify="center" wrap={true}>
              <Button loading={start.isPending} onClick={startSession}>
                {DEN_NEW_SESSION_ACTION}
              </Button>
              <DenFork
                trigger={
                  <Button type="button" variant="outline">
                    {DEN_FORK_ACTION}
                  </Button>
                }
              />
            </Row>
          }
        />
      </ContentPane>
    );
  }
  return <SessionView sessionId={sessionId} onNewSession={startSession} approval={approval} />;
}

function DenOffContent(): ReactElement {
  return (
    <ContentPane inset="block" data-slot="den-off">
      <EmptyState
        title={BUDDY_OFF_TITLE}
        titleAs="h2"
        description={BUDDY_OFF_DESCRIPTION}
        action={<Button onClick={(): void => openConfigTo("buddy")}>{DEN_OPEN_SETTINGS}</Button>}
      />
    </ContentPane>
  );
}

function DenGate({ approval }: { readonly approval: DenApprovalSlot }): ReactElement {
  const trpc = useTRPC();
  const { data: status } = useSuspenseQuery(trpc.buddy.status.queryOptions());
  const phase = useHatchRevealPhase();
  // The hatch stays while the cocoon plays, then until the server says hatched, then until the Den's own reads are in:
  // the deferred switch keeps the husk on screen while the Den suspends, rather than a skeleton.
  const opened = useDeferredValue(status.hatched && phase !== "hatching");
  if (!opened) {
    // The hatch run (`DenHatchRun`) mounts here once it lands, in place of the form while the hatch plays.
    return (
      <ContentPane inset="block" data-slot="den-hatch-pane">
        <DenHatchWithModel />
      </ContentPane>
    );
  }
  return status.on ? <HatchedDen approval={approval} /> : <DenOffContent />;
}

/** The session's approval screen, rendered by the plugin feature and handed in at the door. */
export type DenApprovalSlot = (session: BuddySession) => ReactNode;

export function DenContentSurface({ approval }: { readonly approval: DenApprovalSlot }): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={6} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="your familiar" onRetry={retry} />}
      reserveKey="den.surface"
      fill={true}
    >
      <DenGate approval={approval} />
    </QueryBoundary>
  );
}
