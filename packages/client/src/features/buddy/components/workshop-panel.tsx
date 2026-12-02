// The Workshop: the approval screen first while a change waits on it, then one session's workspace limit against what
// its model calls spent, the latest build's spend and each step's share in a build log held to a scroll height, and the
// workspace's files; with nothing waiting, the approval says so last. A build that stopped at
// the limit continues when the user raises it (`buddy.setLimit` resumes it); one that stopped at the step limit offers
// Continue. Money shows only where the connection has a cost: the server sends `null` for it on a connection with none.

import type { BuddyBranchId } from "@orb/kit/ids";
import { formatBytes } from "@orb/kit/strings";
import { MS_PER_SECOND } from "@orb/kit/time";
import { Button } from "@orb/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Row, Section, Stack } from "@orb/ui/layout";
import { LogViewer } from "@orb/ui/log-viewer";
import { Meter } from "@orb/ui/meter";
import { NumberField } from "@orb/ui/number-field";
import type { TableColumn } from "@orb/ui/table";
import { Table } from "@orb/ui/table";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, ReactNode, SubmitEvent } from "react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { DestructiveAction, MutedLine, QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useSendToBuddy, useSetBuddyLimit, useStopBuddyBuild } from "../hooks/use-buddy-mutations.ts";
import {
  DEN_BUILD_FAILED_LINE,
  WORKSHOP_APPROVAL_EMPTY,
  WORKSHOP_APPROVAL_HEADING,
  WORKSHOP_BUDGET_HEADING,
  WORKSHOP_BUDGET_NOTE,
  WORKSHOP_BUDGET_TOKENS_LABEL,
  WORKSHOP_CONTINUE_NAME,
  WORKSHOP_FAILURE_DETAILS,
  WORKSHOP_FILE_COLUMN,
  WORKSHOP_FILES_EMPTY,
  WORKSHOP_FILES_HEADING,
  WORKSHOP_FILES_NAME,
  WORKSHOP_LIMIT_CLEAR,
  WORKSHOP_LIMIT_NONE,
  WORKSHOP_LIMIT_SAVE,
  WORKSHOP_LIMIT_TOKENS_NAME,
  WORKSHOP_LIMIT_USD_NAME,
  WORKSHOP_LOG_EMPTY,
  WORKSHOP_LOG_NAME,
  WORKSHOP_SIZE_COLUMN,
  WORKSHOP_STOP_CONFIRM_DESCRIPTION,
  WORKSHOP_STOP_CONFIRM_LABEL,
  WORKSHOP_STOP_CONFIRM_TITLE,
  WORKSHOP_STOP_NAME,
  WORKSHOP_TEST_QUEUE_LABEL,
  WORKSHOP_TEST_RUNS_HEADING,
  WORKSHOP_TEST_RUNS_NOTE,
  WORKSHOP_TEST_WORKERS_LABEL,
  WORKSHOP_TRUNCATED_LINE,
  WORKSHOP_UNREACHABLE_LINE,
  workshopBuildSpendLine,
  workshopCappedStatus,
  workshopMoneyLine,
  workshopRunLimitsLine,
  workshopTokensReadout,
  workshopTokensUnlimited,
  workshopUseReadout,
} from "../lib/buddy-copy.ts";
import type { BuddyBuildRow, BuildState } from "../lib/den-model.ts";
import { buildWaitsToContinue, isBuildActive, workshopLines } from "../lib/den-model.ts";
import { DenWorkingLoader } from "./den-working-loader.tsx";

type Budget = inferOutput<Trpc["buddy"]["budget"]>;
type WorkspaceBudget = NonNullable<Budget["workspace"]>;
type WorkspaceLimit = NonNullable<WorkspaceBudget["limit"]>;
type WorkspaceFile = inferOutput<Trpc["buddy"]["sessionFiles"]>[number];

// The step is the field's smallest unit, so every whole count (and every cent) is a valid limit; the large step is
// the coarse jump Page Up and Shift with an arrow take.
const TOKEN_LIMIT_LARGE_STEP = 10_000;
const USD_LIMIT_CENT = 0.01;
const USD_LIMIT_LARGE_STEP = 1;

function BuildLog({ sessionId, turns }: { readonly sessionId: BuddyBranchId; readonly turns: NonNullable<Budget["build"]>["turns"] }): ReactElement {
  const trpc = useTRPC();
  const { data: transcript } = useSuspenseQuery(trpc.buddy.transcript.queryOptions({ sessionId }));
  const lines = workshopLines(transcript, turns);
  return lines.length === 0 ? <MutedLine>{WORKSHOP_LOG_EMPTY}</MutedLine> : <LogViewer lines={lines} what={WORKSHOP_LOG_NAME} maxHeight="scrollMd" />;
}

const FILE_COLUMNS: readonly TableColumn<WorkspaceFile>[] = [
  { id: "path", header: WORKSHOP_FILE_COLUMN, accessor: (file) => file.path, cell: (_value, file) => <Text voice="datumMono">{file.path}</Text> },
  { id: "size", header: WORKSHOP_SIZE_COLUMN, accessor: (file) => formatBytes(file.size) },
];

function WorkspaceFiles({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  const trpc = useTRPC();
  const { data: files } = useSuspenseQuery(trpc.buddy.sessionFiles.queryOptions({ sessionId }));
  return files.length === 0 ? (
    <MutedLine>{WORKSHOP_FILES_EMPTY}</MutedLine>
  ) : (
    <Table aria-label={WORKSHOP_FILES_NAME} columns={FILE_COLUMNS} data={files} getRowId={(file): string => file.path} />
  );
}

// The limit the editor would save: `null` when both halves are blank, which removes the limit.
function limitOf(tokens: number | null, usd: number | null): WorkspaceLimit | null {
  const whole = tokens === null ? null : Math.round(tokens);
  return whole === null && usd === null ? null : { tokens: whole, usd };
}

function LimitEditor({
  sessionId,
  limit,
  money,
}: {
  readonly sessionId: BuddyBranchId;
  readonly limit: WorkspaceLimit | null;
  /** Whether the connection has a cost; a connection with none takes no money limit. */
  readonly money: boolean;
}): ReactElement {
  const trpc = useTRPC();
  const setLimit = useSetBuddyLimit({ trpc, invalidation: useInvalidation() });
  const [tokens, setTokens] = useState(limit?.tokens ?? null);
  const [usd, setUsd] = useState(money ? (limit?.usd ?? null) : null);
  const save = (next: WorkspaceLimit | null): void => {
    // useSetBuddyLimit carries its errorToast.
    setLimit.mutateAsync({ sessionId, limit: next }).catch(rethrowUnlessTrpcFailure);
  };
  return (
    <form
      aria-label={WORKSHOP_BUDGET_HEADING}
      onSubmit={(event: SubmitEvent<HTMLFormElement>): void => {
        event.preventDefault();
        save(limitOf(tokens, usd));
      }}
    >
      <Row gap="field" align="end" wrap={true}>
        <Stack gap="tight">
          <Text voice="label" aria-hidden={true}>
            {WORKSHOP_LIMIT_TOKENS_NAME}
          </Text>
          <NumberField
            aria-label={WORKSHOP_LIMIT_TOKENS_NAME}
            placeholder={WORKSHOP_LIMIT_NONE}
            min={1}
            step={1}
            largeStep={TOKEN_LIMIT_LARGE_STEP}
            value={tokens}
            onValueChange={setTokens}
          />
        </Stack>
        {money ? (
          <Stack gap="tight">
            <Text voice="label" aria-hidden={true}>
              {WORKSHOP_LIMIT_USD_NAME}
            </Text>
            <NumberField
              aria-label={WORKSHOP_LIMIT_USD_NAME}
              placeholder={WORKSHOP_LIMIT_NONE}
              min={USD_LIMIT_CENT}
              step={USD_LIMIT_CENT}
              largeStep={USD_LIMIT_LARGE_STEP}
              value={usd}
              onValueChange={setUsd}
            />
          </Stack>
        ) : null}
        <Button type="submit" size="sm" loading={setLimit.isPending}>
          {WORKSHOP_LIMIT_SAVE}
        </Button>
        {limit === null ? null : (
          <Button type="button" size="sm" variant="outline" disabled={setLimit.isPending} onClick={(): void => save(null)}>
            {WORKSHOP_LIMIT_CLEAR}
          </Button>
        )}
      </Row>
    </form>
  );
}

function WorkspaceSpend({ workspace }: { readonly workspace: WorkspaceBudget }): ReactElement {
  const { limit, spent } = workspace;
  const tokenLimit = limit?.tokens ?? null;
  return (
    <Stack gap="tight">
      {tokenLimit === null ? (
        <Text voice="gloss">{workshopTokensUnlimited(spent.tokens)}</Text>
      ) : (
        <Meter
          kind="linear"
          label={WORKSHOP_BUDGET_TOKENS_LABEL}
          max={tokenLimit}
          showValue={true}
          value={Math.min(spent.tokens, tokenLimit)}
          formatValue={(): string => workshopTokensReadout(spent.tokens, tokenLimit)}
          getAriaValueText={(): string => workshopTokensReadout(spent.tokens, tokenLimit)}
        />
      )}
      {spent.usd === null ? null : <Text voice="gloss">{workshopMoneyLine(spent.usd, limit?.usd ?? null)}</Text>}
    </Stack>
  );
}

function BuildControls({ build, state }: { readonly build: BuddyBuildRow; readonly state: BuildState }): ReactElement | null {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const stop = useStopBuddyBuild({ trpc, invalidation });
  const send = useSendToBuddy({ trpc, invalidation });
  const active = isBuildActive(build);
  // A build whose reply was cut off waits on the user like a step-limited one: the record is whole, so continuing runs
  // the next step. The state alone cannot say it — the Den shows the cut as `stopped` — so the row's own end does.
  const continues = buildWaitsToContinue(state) || build.result?.end === "truncated";
  if (!(active || continues)) {
    return null;
  }
  return (
    <Row gap="field" wrap={true}>
      {active ? (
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
      {continues ? (
        <Button
          size="sm"
          loading={send.isPending}
          onClick={(): void => {
            // useSendToBuddy carries its errorToast.
            send.mutateAsync({ sessionId: build.params.sessionId, text: null }).catch(rethrowUnlessTrpcFailure);
          }}
        >
          {WORKSHOP_CONTINUE_NAME}
        </Button>
      ) : null}
    </Row>
  );
}

function TestRunBudgets(): ReactElement {
  const trpc = useTRPC();
  const { data: budgets } = useSuspenseQuery(trpc.buddy.testRunBudgets.queryOptions());
  const { workers, queue, run } = budgets;
  return (
    <Stack gap="tight">
      <Meter
        kind="linear"
        label={WORKSHOP_TEST_WORKERS_LABEL}
        max={workers.limit}
        showValue={true}
        value={Math.min(workers.used, workers.limit)}
        formatValue={(): string => workshopUseReadout(workers.used, workers.limit)}
        getAriaValueText={(): string => workshopUseReadout(workers.used, workers.limit)}
      />
      <Meter
        kind="linear"
        label={WORKSHOP_TEST_QUEUE_LABEL}
        max={queue.limit}
        showValue={true}
        value={Math.min(queue.used, queue.limit)}
        formatValue={(): string => workshopUseReadout(queue.used, queue.limit)}
        getAriaValueText={(): string => workshopUseReadout(queue.used, queue.limit)}
      />
      <Text voice="gloss" ink="muted">
        {workshopRunLimitsLine({
          scriptCpu: run.scriptCpuMs / MS_PER_SECOND,
          scriptWall: run.scriptWallMs / MS_PER_SECOND,
          devRunCpu: run.devRunCpuMs / MS_PER_SECOND,
          devRunWall: run.devRunWallMs / MS_PER_SECOND,
        })}
      </Text>
      <MutedLine>{WORKSHOP_TEST_RUNS_NOTE}</MutedLine>
    </Stack>
  );
}

export interface WorkshopPanelProps {
  readonly sessionId: BuddyBranchId;
  readonly build: BuddyBuildRow | null;
  readonly state: BuildState;
  /** The session's approval screen, when a proposal waits on it; the plugin feature owns it (`makeDenSection`). */
  readonly approval: ReactNode | null;
  /** Review opened the Workshop on this approval: it comes into view and takes focus once, then says so through `onReviewed`. */
  readonly reviewing: boolean;
  readonly onReviewed: () => void;
}

// The approval screen's section. Review lands on it scrolled to the top of the view and focused, so the decision is
// what the user sees and what a screen reader reads first.
function WorkshopApproval({ approval, reviewing, onReviewed }: Pick<WorkshopPanelProps, "approval" | "reviewing" | "onReviewed">): ReactElement {
  const ref = useRef<HTMLElement>(null);
  const reviewed = useEffectEvent(onReviewed);
  useEffect(() => {
    const section = ref.current;
    if (!reviewing || section === null) {
      return;
    }
    // A jump, not a glide: the view under it is still swapping in, and a smooth scroll in flight loses its target.
    section.scrollIntoView({ block: "start" });
    section.focus({ preventScroll: true });
    reviewed();
  }, [reviewing]);
  return (
    <Section ref={ref} tabIndex={-1} level={2} kicker={WORKSHOP_APPROVAL_HEADING} data-slot="workshop-approval">
      {approval ?? <MutedLine>{WORKSHOP_APPROVAL_EMPTY}</MutedLine>}
    </Section>
  );
}

// The workspace's spend and its limit, with the build's stop at it said when it happens, and the estimate it stopped on
// when it stopped inside a step: the spend beside it is reported usage, which may still sit under the limit.
function WorkshopBudget({
  sessionId,
  workspace,
  state,
  build,
}: {
  readonly sessionId: BuddyBranchId;
  readonly workspace: WorkspaceBudget;
  readonly state: BuildState;
  readonly build: BuddyBuildRow | null;
}): ReactElement {
  const limitEstimate = build?.result?.limitEstimate ?? null;
  return (
    <Section level={2} kicker={WORKSHOP_BUDGET_HEADING}>
      <Stack gap="field">
        <WorkspaceSpend workspace={workspace} />
        {state === "capped" ? (
          <Text voice="gloss" tone="warning" role="status">
            {workshopCappedStatus(limitEstimate)}
          </Text>
        ) : null}
        <LimitEditor
          key={`${String(workspace.limit?.tokens ?? null)}:${String(workspace.limit?.usd ?? null)}`}
          sessionId={sessionId}
          limit={workspace.limit}
          money={workspace.spent.usd !== null}
        />
        <MutedLine>{WORKSHOP_BUDGET_NOTE}</MutedLine>
      </Stack>
    </Section>
  );
}

export function WorkshopPanel({ sessionId, build, state, approval, reviewing, onReviewed }: WorkshopPanelProps): ReactElement {
  const trpc = useTRPC();
  const { data: budget } = useSuspenseQuery(trpc.buddy.budget.queryOptions({ sessionId }));
  const buildSpend = budget.build?.spend ?? null;
  // A waiting change is the one decision the Workshop asks for, so it leads; with none, the empty line closes the view.
  const waiting = approval !== null;
  return (
    <Stack gap="section" data-slot="workshop">
      {waiting ? <WorkshopApproval approval={approval} reviewing={reviewing} onReviewed={onReviewed} /> : null}
      <DenWorkingLoader state={state} />
      {budget.workspace === null ? null : <WorkshopBudget sessionId={sessionId} workspace={budget.workspace} state={state} build={build} />}
      {/* The build's own section, so its spend, its controls and the log (or the line saying none has run) sit
            under their heading rather than trailing the limit above. */}
      <Section level={2} kicker={WORKSHOP_LOG_NAME} data-slot="workshop-build">
        <Stack gap="field">
          {buildSpend === null ? null : (
            <Text voice="gloss" ink="muted">
              {workshopBuildSpendLine(buildSpend.tokens, buildSpend.costUsd)}
            </Text>
          )}
          {state === "provider-failed" ? (
            <Text voice="gloss" tone="warning" role="status">
              {WORKSHOP_UNREACHABLE_LINE}
            </Text>
          ) : null}
          {build?.result?.end === "truncated" ? (
            <Text voice="gloss" tone="warning" role="status">
              {WORKSHOP_TRUNCATED_LINE}
            </Text>
          ) : null}
          {state === "failed" ? (
            <Stack gap="tight">
              <Text voice="gloss" tone="destructive" role="status">
                {DEN_BUILD_FAILED_LINE}
              </Text>
              {/* The server's own reason is for a bug report, not the first read: it names hosts, models and codes. */}
              {build?.error === null || build?.error === undefined ? null : (
                <Collapsible>
                  <CollapsibleTrigger size="text" touchFloor="block">
                    {WORKSHOP_FAILURE_DETAILS}
                  </CollapsibleTrigger>
                  <CollapsiblePanel>
                    <Text voice="code" data-slot="workshop-failure-detail">
                      {build.error}
                    </Text>
                  </CollapsiblePanel>
                </Collapsible>
              )}
            </Stack>
          ) : null}
          {build === null ? null : <BuildControls build={build} state={state} />}
          <BuildLog sessionId={sessionId} turns={budget.build?.turns ?? []} />
        </Stack>
      </Section>
      <Section level={2} kicker={WORKSHOP_FILES_HEADING}>
        <QueryBoundary
          resetKeys={[sessionId]}
          fallback={<SkeletonRows count={3} shape="line" />}
          renderError={(_error, retry): ReactElement => <QueryErrorState label={WORKSHOP_FILES_NAME} onRetry={retry} />}
        >
          <WorkspaceFiles sessionId={sessionId} />
        </QueryBoundary>
      </Section>
      <Section level={2} kicker={WORKSHOP_TEST_RUNS_HEADING}>
        <QueryBoundary
          resetKeys={[]}
          fallback={<SkeletonRows count={2} shape="line" />}
          renderError={(_error, retry): ReactElement => <QueryErrorState label={WORKSHOP_TEST_RUNS_HEADING} onRetry={retry} />}
        >
          <TestRunBudgets />
        </QueryBoundary>
      </Section>
      {waiting ? null : <WorkshopApproval approval={null} reviewing={false} onReviewed={onReviewed} />}
    </Stack>
  );
}
