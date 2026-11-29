// The Workshop: one session's build log, the running build's spend against its cap, the files its proposal changes, and
// the approval screen as the last step. A build that stopped at a cap or the step limit offers Continue, which starts the
// next build on the same session with twice the cap it had (the server's own cap rules still bound it).
//
// The workspace files of a session with no proposal, the per-project test-run budgets and the pricing line wait on server
// doors (`buddy.sessionFiles`, a budgets read, a pricing wire field); until they land the files list reads the proposal's
// diff and the budget shows the build's own token and money caps.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Row, Section, Stack } from "@orb/ui/layout";
import { LogViewer } from "@orb/ui/log-viewer";
import { Meter } from "@orb/ui/meter";
import type { TableColumn } from "@orb/ui/table";
import { Table } from "@orb/ui/table";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, ReactNode } from "react";
import { DestructiveAction, MutedLine, QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { BUDDY_FILE_CHANGE_LABEL, rethrowUnlessTrpcFailure } from "#lib";
import type { BuildProgress } from "../hooks/use-buddy-build-stream.ts";
import { useSendToBuddy, useStopBuddyBuild } from "../hooks/use-buddy-mutations.ts";
import {
  WORKSHOP_APPROVAL_EMPTY,
  WORKSHOP_APPROVAL_HEADING,
  WORKSHOP_CHANGE_COLUMN,
  WORKSHOP_CONTINUE_NAME,
  WORKSHOP_FILE_COLUMN,
  WORKSHOP_FILES_EMPTY,
  WORKSHOP_FILES_HEADING,
  WORKSHOP_FILES_NAME,
  WORKSHOP_LOG_EMPTY,
  WORKSHOP_LOG_NAME,
  WORKSHOP_SPEND_LABEL,
  WORKSHOP_STOP_CONFIRM_DESCRIPTION,
  WORKSHOP_STOP_CONFIRM_LABEL,
  WORKSHOP_STOP_CONFIRM_TITLE,
  WORKSHOP_STOP_NAME,
  workshopSpendReadout,
  workshopUsdCapLine,
} from "../lib/buddy-copy.ts";
import type { BuddyBuildRow, BuildState } from "../lib/den-model.ts";
import { buildWaitsToContinue, isBuildActive, workshopLines } from "../lib/den-model.ts";

const CONTINUE_CAP_FACTOR = 2;

function BuildLog({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  const trpc = useTRPC();
  const { data: transcript } = useSuspenseQuery(trpc.buddy.transcript.queryOptions({ sessionId }));
  const lines = workshopLines(transcript);
  return lines.length === 0 ? <MutedLine>{WORKSHOP_LOG_EMPTY}</MutedLine> : <LogViewer lines={lines} what={WORKSHOP_LOG_NAME} />;
}

type ProposalFile = inferOutput<Trpc["buddy"]["reviewSession"]>["files"][number];

const FILE_COLUMNS: readonly TableColumn<ProposalFile>[] = [
  { id: "path", header: WORKSHOP_FILE_COLUMN, accessor: (file) => file.path, cell: (_value, file) => <Text voice="datumMono">{file.path}</Text> },
  { id: "change", header: WORKSHOP_CHANGE_COLUMN, accessor: (file) => BUDDY_FILE_CHANGE_LABEL[file.change] },
];

function ProposalFiles({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  const trpc = useTRPC();
  const { data: approval } = useSuspenseQuery(trpc.buddy.reviewSession.queryOptions({ sessionId }));
  return <Table aria-label={WORKSHOP_FILES_NAME} columns={FILE_COLUMNS} data={approval.files} getRowId={(file): string => file.path} />;
}

function BuildBudget({
  build,
  state,
  progress,
}: {
  readonly build: BuddyBuildRow;
  readonly state: BuildState;
  readonly progress: BuildProgress | null;
}): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const stop = useStopBuddyBuild({ trpc, invalidation });
  const send = useSendToBuddy({ trpc, invalidation });
  const spent = progress?.spent ?? build.result?.spend.tokens ?? 0;
  const cap = progress?.cap ?? build.params.tokenCap;
  const usdLine = workshopUsdCapLine(build.params.usdCap, build.result?.spend.costUsd ?? null);
  return (
    <Stack gap="field">
      <Meter
        kind="linear"
        label={WORKSHOP_SPEND_LABEL}
        max={cap}
        showValue={true}
        value={Math.min(spent, cap)}
        formatValue={(): string => workshopSpendReadout(spent, cap)}
      />
      {usdLine === null ? null : (
        <Text voice="gloss" ink="muted">
          {usdLine}
        </Text>
      )}
      <Row gap="field" wrap={true}>
        {isBuildActive(build) ? (
          <DestructiveAction
            trigger={
              <Button variant="outline" tone="destructive" size="sm" loading={stop.isPending} disabled={build.status === "cancelling"}>
                {WORKSHOP_STOP_NAME}
              </Button>
            }
            confirm={{ title: WORKSHOP_STOP_CONFIRM_TITLE, description: WORKSHOP_STOP_CONFIRM_DESCRIPTION, confirmLabel: WORKSHOP_STOP_CONFIRM_LABEL }}
            onConfirm={(): void => {
              // useStopBuddyBuild carries its errorToast.
              stop.mutateAsync({ id: build.id }).catch(rethrowUnlessTrpcFailure);
            }}
          />
        ) : null}
        {buildWaitsToContinue(state) ? (
          <Button
            size="sm"
            loading={send.isPending}
            onClick={(): void => {
              // useSendToBuddy carries its errorToast.
              send
                .mutateAsync({ sessionId: build.params.sessionId, text: null, tokenCap: build.params.tokenCap * CONTINUE_CAP_FACTOR })
                .catch(rethrowUnlessTrpcFailure);
            }}
          >
            {WORKSHOP_CONTINUE_NAME}
          </Button>
        ) : null}
      </Row>
    </Stack>
  );
}

export interface WorkshopPanelProps {
  readonly sessionId: BuddyBranchId;
  readonly build: BuddyBuildRow | null;
  readonly state: BuildState;
  readonly progress: BuildProgress | null;
  /** The session's approval screen, when a proposal waits on it; the plugin feature owns it (`makeDenSection`). */
  readonly approval: ReactNode | null;
}

export function WorkshopPanel({ sessionId, build, state, progress, approval }: WorkshopPanelProps): ReactElement {
  return (
    <Stack gap="section" data-slot="workshop">
      {build === null ? null : <BuildBudget build={build} state={state} progress={progress} />}
      <BuildLog sessionId={sessionId} />
      <Section level={2} kicker={WORKSHOP_FILES_HEADING}>
        {approval === null ? (
          <MutedLine>{WORKSHOP_FILES_EMPTY}</MutedLine>
        ) : (
          <QueryBoundary
            resetKeys={[sessionId]}
            fallback={<SkeletonRows count={3} shape="line" />}
            renderError={(_error, retry): ReactElement => <QueryErrorState label={WORKSHOP_FILES_NAME} onRetry={retry} />}
          >
            <ProposalFiles sessionId={sessionId} />
          </QueryBoundary>
        )}
      </Section>
      <Section level={2} kicker={WORKSHOP_APPROVAL_HEADING}>
        {approval ?? <MutedLine>{WORKSHOP_APPROVAL_EMPTY}</MutedLine>}
      </Section>
    </Stack>
  );
}
