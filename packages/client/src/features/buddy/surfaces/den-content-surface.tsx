// The Den's CONTENT (D362, D364): the familiar's terminal. Before the hatch it is only the hatch: no sessions, no console,
// nothing of the familiar, until the cocoon plays open (`useHatchRevealPhase`), and the husk holds on screen while the Den
// loads. Once hatched it is the console of the session on show, or the chat with the familiar when the list picked it.
// A familiar turned off refuses every door but its switch, so the content says so and points at its switch in Settings.
// A running build's live tail is joined here, where the Den is open, and the familiar's pane reads what it refetches.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { Row } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useDeferredValue } from "react";
import { ContentPane, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { openConfigTo, selectBuddySession, useDenSubject, useHatchRevealPhase } from "#state";
import { DenChat } from "../components/den-chat.tsx";
import { DenConsole } from "../components/den-console.tsx";
import { DenFork } from "../components/den-fork.tsx";
import { DenHatchWithModel } from "../components/den-hatch-model.tsx";
import { DenMerge } from "../components/den-merge.tsx";
import { useBuddyBuildStream } from "../hooks/use-buddy-build-stream.ts";
import { useStartBuddySession } from "../hooks/use-buddy-mutations.ts";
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

function SessionConsole({ sessionId, onNewSession }: { readonly sessionId: BuddyBranchId; readonly onNewSession: () => void }): ReactElement {
  const trpc = useTRPC();
  const sessions = useDenSessions();
  const { build, busy } = useDenSessionBuild(sessionId);
  const { data: proposals } = useSuspenseQuery(trpc.buddy.listProposals.queryOptions());
  const { data: drafts } = useSuspenseQuery(trpc.buddy.reviewDrafts.queryOptions());
  const fork = sessions.find((entry) => entry.id === sessionId)?.fork ?? null;
  return (
    <>
      {build !== null && busy ? <LiveBuild key={build.id} build={build} /> : null}
      <DenConsole
        key={sessionId}
        sessionId={sessionId}
        waiting={proposals.length + drafts.drafts.length}
        onNewSession={onNewSession}
        lead={fork === null ? null : <DenMerge sessionId={sessionId} fork={fork} />}
      />
    </>
  );
}

function HatchedDen(): ReactElement {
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
  return <SessionConsole sessionId={sessionId} onNewSession={startSession} />;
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

function DenGate(): ReactElement {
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
  return status.on ? <HatchedDen /> : <DenOffContent />;
}

export function DenContentSurface(): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={6} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="your familiar" onRetry={retry} />}
      reserveKey="den.surface"
    >
      <DenGate />
    </QueryBoundary>
  );
}
