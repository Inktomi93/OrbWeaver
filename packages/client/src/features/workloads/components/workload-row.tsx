// One workload row in Settings → Workloads. Anatomy: a ListRow head (kind label · relative created-time
// · owner handle for a foreign row · status badge + Cancel/Retry actions), then a detail line — a live
// progress bar for active rows, a per-kind result SENTENCE for succeeded (`workloads-result-copy`, never
// the raw JSON blob this row used to print), the persisted error reason for failure terminals.
//
// An active row mounts its live-tail ROOM via ActiveWorkloadRow; progress buffers in row-local
// state and every state-changing event invalidates workloads.list. Cancel is confirm-gated; Retry clones
// a fresh queued row (the original stays as audit).
//
// PROGRESS has two sources and the live one wins: the SSE tail while it is connected, else the row's DURABLE
// `progress` column (the reconnect truth — a tab opened 20 minutes into an import shows the real position
// immediately, instead of an indeterminate bar until the next report).
//
// A POISON row (its stored params no longer parse) renders as visibly broken rather than vanishing from the
// list — the read path's honesty fix needs a face, or the fix is invisible.

import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Row, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import { Progress } from "@orb/ui/progress";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useState } from "react";
import { ConfirmDialog, StatusChip } from "#components";
import type { Trpc } from "#data";
import { useInvalidation } from "#data";
import { DIALOG_VERBS, stampWhen, timeLib } from "#lib";
import { useWorkloadStream } from "../hooks/use-workload-stream.ts";
import { friendlyWorkloadError } from "../lib/workloads-failure-copy.ts";
import type { WorkloadChipStatus, WorkloadProgressView } from "../lib/workloads-model.ts";
import { canRetryWorkload, isActiveWorkloadStatus, toProgressView, WORKLOAD_KIND_LABELS, WORKLOAD_STATUS_VOCABULARY } from "../lib/workloads-model.ts";
import {
  cancelWorkloadName,
  retryWorkloadName,
  WORKLOAD_BULK_BADGE,
  WORKLOAD_CANCEL_CONFIRM_NAME,
  WORKLOAD_CANCEL_TITLE,
  WORKLOAD_KEEP_RUNNING_NAME,
  WORKLOAD_SCHEDULED_BADGE,
  WORKLOAD_UNREADABLE_BADGE,
  WORKLOAD_WAITING_BADGE,
  workloadOwnerLabel,
} from "../lib/workloads-names.ts";
import { workloadResultSummary } from "../lib/workloads-result-copy.ts";
import { dependencyWaitLabel, isDeferredWorkload, isDependencyFailure, isWaitingOnDependencies } from "../lib/workloads-run-model.ts";
import { WorkloadFailedAssets } from "./workload-failed-assets.tsx";
import { WorkloadFailedDocuments } from "./workload-failed-documents.tsx";

type WorkloadItem = inferOutput<Trpc["workloads"]["list"]>[number];

export interface WorkloadRowProps {
  readonly workload: WorkloadItem;
  /** The owning user's handle for a cross-owner view; `null` = the caller's own row (or unresolved). */
  readonly ownerHandle: string | null;
  readonly viewerIsOwner: boolean;
  /** Whether the viewer is offered Cancel and Retry on this row ({@link viewerActsOnRow}). */
  readonly viewerActs: boolean;
  /** MAY return a promise (#1563b, widened #1632): it is this row's `ConfirmDialog.onConfirm`, which awaits
   *  it — the confirm holds open busy, closes on resolve, and stays open with the reason on rejection.
   *  `() => void` accepted an async handler anyway, so the declared type said the opposite of what happens. */
  readonly onCancel: () => void | Promise<void>;
  readonly onRetry: () => void;
}

/** One workload row — active rows additionally tail the live SSE stream. */
export function WorkloadRow(props: WorkloadRowProps): ReactElement {
  return isActiveWorkloadStatus(props.workload.status) ? <ActiveWorkloadRow {...props} /> : <WorkloadRowBody {...props} progress={null} />;
}

/** The live wrapper: mounts the per-row subscription + the row-local progress buffer. */
function ActiveWorkloadRow(props: WorkloadRowProps): ReactElement {
  const invalidation = useInvalidation();
  const [progress, setProgress] = useState<WorkloadProgressView | null>(null);
  useWorkloadStream({
    workloadId: props.workload.id,
    invalidation,
    onProgress: setProgress,
  });
  return <WorkloadRowBody {...props} progress={progress} />;
}

function WorkloadRowBody({
  workload,
  ownerHandle,
  viewerIsOwner,
  viewerActs,
  onCancel,
  onRetry,
  progress,
}: WorkloadRowProps & { readonly progress: WorkloadProgressView | null }): ReactElement {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const kindLabel = WORKLOAD_KIND_LABELS[workload.kind];
  const active = isActiveWorkloadStatus(workload.status);
  const deferred = isDeferredWorkload(workload);
  const waiting = isWaitingOnDependencies(workload);
  const depFailed = workload.status === "failed" && isDependencyFailure(workload.error);
  const chipStatus: WorkloadChipStatus = depFailed ? "dependency_failed" : workload.status;
  const resultSummary = workload.status === "succeeded" ? workloadResultSummary(workload.kind, workload.result) : null;

  const subtitleParts = [stampWhen(timeLib, workload.createdAt)];
  if (ownerHandle !== null) {
    subtitleParts.push(workloadOwnerLabel(ownerHandle));
  }
  // The result rides the row's own subtitle so it sits under the title at the title's inset.
  if (resultSummary !== null) {
    subtitleParts.push(resultSummary);
  }

  return (
    <Stack gap="field" data-slot="workload-row">
      <ListRow
        title={kindLabel}
        subtitle={subtitleParts.join(" · ")}
        subtitleWrap={true}
        stackActions={true}
        actions={
          <Row align="center" gap="row" wrap={true} cap="fit">
            {/* NEUTRAL, not warning (side-eye 2026-08-06 P3): `bulk` is the run's CATEGORY, not its health,
                and the amber sat beside a green "Succeeded" telling two stories about one row. The queue-state
                badges below already speak this vocabulary — a category badge is neutral, and colour on this
                row is reserved for the status badge that owns it. */}
            {workload.mode === "bulk" ? <Badge>{WORKLOAD_BULK_BADGE}</Badge> : null}
            {workload.poison ? (
              <Badge tone="destructive" variant="solid">
                {WORKLOAD_UNREADABLE_BADGE}
              </Badge>
            ) : null}
            <QueueStateBadges deferred={deferred} waiting={waiting} />
            <Row aria-live="polite" data-slot="workload-status">
              <StatusChip status={chipStatus} vocabulary={WORKLOAD_STATUS_VOCABULARY} />
            </Row>
            {active && viewerActs ? (
              <Button type="button" variant="ghost" size="sm" aria-label={cancelWorkloadName(kindLabel)} onClick={(): void => setConfirmCancel(true)}>
                {DIALOG_VERBS.cancel}
              </Button>
            ) : null}
            {viewerActs && canRetryWorkload(workload, viewerIsOwner) ? (
              <Button type="button" variant="outline" size="sm" aria-label={retryWorkloadName(kindLabel)} onClick={onRetry}>
                {DIALOG_VERBS.retry}
              </Button>
            ) : null}
          </Row>
        }
      />
      <WorkloadProgressLine workload={workload} live={progress} processing={active && !deferred && !waiting} />
      <WorkloadWaitDetail workload={workload} deferred={deferred} waiting={waiting} />
      <WorkloadPoisonDetail workload={workload} />
      <WorkloadFailureDetail workload={workload} />
      <WorkloadFailedAssets workload={workload} />
      <WorkloadFailedDocuments workload={workload} />

      <ConfirmDialog
        cancelLabel={WORKLOAD_KEEP_RUNNING_NAME}
        confirmLabel={WORKLOAD_CANCEL_CONFIRM_NAME}
        description={`Stops the ${kindLabel} run. Progress so far may be kept where the pass is resumable; you can start it again any time.`}
        onConfirm={onCancel}
        onOpenChange={setConfirmCancel}
        open={confirmCancel}
        title={WORKLOAD_CANCEL_TITLE}
      />
    </Stack>
  );
}

/** The progress bar of a row that is actually processing. The LIVE tail wins while it is connected; with no
 *  subscription (a reload, a tab opened mid-import) the row's DURABLE `progress` column carries the position;
 *  with neither, the bar is indeterminate. */
function WorkloadProgressLine({
  workload,
  live,
  processing,
}: {
  readonly workload: WorkloadItem;
  readonly live: WorkloadProgressView | null;
  readonly processing: boolean;
}): ReactElement | null {
  if (!processing) {
    return null;
  }
  const shown = live ?? (workload.progress === null ? null : toProgressView(workload.progress));
  return <Progress label={shown?.label ?? WORKLOAD_STATUS_VOCABULARY[workload.status].label} showValue={true} value={shown?.pct ?? null} />;
}

/** The unreadable-params line: a poison row explains itself in plain words + says what Retry will do. */
function WorkloadPoisonDetail({ workload }: { readonly workload: WorkloadItem }): ReactElement | null {
  if (!workload.poison) {
    return null;
  }
  return <Text voice="gloss">This run's saved settings can no longer be read by this version. Retry re-queues it with the same saved settings.</Text>;
}

/** The queue-state badges next to the status badge. */
function QueueStateBadges({ deferred, waiting }: { readonly deferred: boolean; readonly waiting: boolean }): ReactElement | null {
  if (!(deferred || waiting)) {
    return null;
  }
  return (
    <>
      {deferred ? <Badge>{WORKLOAD_SCHEDULED_BADGE}</Badge> : null}
      {waiting ? <Badge>{WORKLOAD_WAITING_BADGE}</Badge> : null}
    </>
  );
}

/** The wait-detail line under a deferred/dep-gated row. */
function WorkloadWaitDetail({
  workload,
  deferred,
  waiting,
}: {
  readonly workload: WorkloadItem;
  readonly deferred: boolean;
  readonly waiting: boolean;
}): ReactElement | null {
  if (!(deferred || waiting)) {
    return null;
  }
  return (
    <>
      {deferred ? <Text voice="gloss">{`Scheduled for ${timeLib.formatRelative(workload.scheduledAt)}`}</Text> : null}
      {waiting ? <Text voice="gloss">{dependencyWaitLabel(workload.dependsOn?.length ?? 0)}</Text> : null}
    </>
  );
}

/** The failure line for a failed/worker_died row: friendly copy when a class matches, with the raw exception one disclosure away. */
function WorkloadFailureDetail({ workload }: { readonly workload: WorkloadItem }): ReactElement | null {
  const rawError = (workload.status === "failed" || workload.status === "worker_died") && workload.error !== null ? workload.error : null;
  if (rawError === null) {
    return null;
  }
  const friendlyError = friendlyWorkloadError(rawError);
  return (
    <Stack gap="field">
      <Text tone="destructive" voice="gloss">
        {friendlyError ?? rawError}
      </Text>
      {friendlyError === null ? null : (
        <Collapsible>
          <CollapsibleTrigger>
            <Text as="span" voice="gloss">
              Technical details
            </Text>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <Text voice="gloss">{rawError}</Text>
          </CollapsiblePanel>
        </Collapsible>
      )}
    </Stack>
  );
}
