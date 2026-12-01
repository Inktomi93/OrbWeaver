// Hatch your own familiar: the user approves four lines that say what it looks like, then one picture drawn from them,
// then each animation drawn from that picture on their own Image generation model. A failed animation is drawn again
// alone. The server holds the run, so a reload strands no paid picture, and it refuses a step the user has not approved.
// The count of pictures left shows before each one is paid for. With no Image generation model running, a run not yet
// begun is only that message and the door to Model roles; one already begun says why above its steps and holds every
// picture's button, so the steps that draw nothing (the four lines, the packing) stay reachable. The whole run stands in
// one card, as a form of its own beside the pets it is one more tab of.

import { blobUrl } from "@orb/contracts/assets";
import type { BuddyHatchLock, BuddyHatchRowProblem, BuddyHatchRunView, BuddyOwnSheetRow } from "@orb/contracts/buddy";
import {
  BUDDY_HATCH_BRIEF_MAX,
  BUDDY_HATCH_LOCK_FIELD_MAX,
  BUDDY_HATCH_LOCK_FIELDS,
  BUDDY_HATCH_MIRRORS,
  BUDDY_OWN_SHEET_ROWS,
  hatchPersonalityWords,
} from "@orb/contracts/buddy";
import type { AssetId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { CrossfadeImage } from "@orb/ui/crossfade-image";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { Switch } from "@orb/ui/switch";
import { Heading, Text } from "@orb/ui/text";
import { Textarea } from "@orb/ui/textarea";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useId, useState } from "react";
import { QueryBoundary, useImageModel } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { MODEL_ROLES_DOOR, MODEL_ROLES_OPEN_NAME, rethrowUnlessTrpcFailure } from "#lib";
import { openConfigTo } from "#state";
import {
  useApproveHatchCanonical,
  useDraftHatchLock,
  useDrawHatchCanonical,
  useDrawHatchRow,
  useMirrorHatchRow,
  usePackHatch,
  useStartHatch,
} from "../hooks/use-hatch-run.ts";
import {
  HATCH_BRIEF_DESCRIPTION,
  HATCH_BRIEF_FIELD,
  HATCH_CANONICAL_ALT,
  HATCH_CANONICAL_APPROVE,
  HATCH_CANONICAL_APPROVED,
  HATCH_CANONICAL_DESCRIPTION,
  HATCH_CANONICAL_DRAW,
  HATCH_CANONICAL_HEADING,
  HATCH_CANONICAL_REDRAW,
  HATCH_DRAFT_ACTION,
  HATCH_DRAFT_NEEDS_BRIEF,
  HATCH_IMAGE_BLOCKED,
  HATCH_IMAGE_BLOCKED_NEXT,
  HATCH_IMAGE_NO_ROLE,
  HATCH_IMAGE_NO_ROLE_NEXT,
  HATCH_LOCK_DESCRIPTION,
  HATCH_LOCK_FIELDS,
  HATCH_LOCK_HEADING,
  HATCH_PACK_ACTION,
  HATCH_PACK_REFUSED,
  HATCH_PACKED,
  HATCH_REDRAW_WARNING,
  HATCH_ROW_DRAW,
  HATCH_ROW_DRAWN,
  HATCH_ROW_MIRROR,
  HATCH_ROW_MIRRORED,
  HATCH_ROW_MISSING,
  HATCH_ROW_NAMES,
  HATCH_ROW_PROBLEMS,
  HATCH_ROW_REDRAW,
  HATCH_ROWS_HEADING,
  HATCH_RUN_DESCRIPTION,
  HATCH_RUN_HEADING,
  HATCH_START_ACTION,
  HATCH_SYMMETRIC_FIELD,
  HATCH_SYMMETRIC_HINT,
  hatchCallsOwed,
  hatchMoodWarning,
} from "../lib/hatch-run-copy.ts";

const EMPTY_LOCK: BuddyHatchLock = { identity: "", expression: "", style: "", view: "" };
const BRIEF_ROWS = 3;
// The canonical picture is square, as the server draws it.
const CANONICAL_ASPECT = 1;

const PACK_OUTCOME = { packed: HATCH_PACKED, refused: HATCH_PACK_REFUSED } as const;

type RowProblems = Partial<Record<BuddyOwnSheetRow, readonly BuddyHatchRowProblem[]>>;

function useAssetUrl(assetId: AssetId | null): string | null {
  const trpc = useTRPC();
  const refs = useQuery({ ...trpc.assets.resolveBlobRefs.queryOptions({ assetIds: assetId === null ? [] : [assetId] }), enabled: assetId !== null });
  const ref = refs.data?.find((candidate) => candidate.assetId === assetId);
  return ref === undefined ? null : blobUrl(ref.hash);
}

/** Why the pictures wait and what to do about it, by the id of the line that says why; `null` while the role is read or runs. */
type ImageWait = { readonly reason: string; readonly next: string; readonly id: string } | null;

function waitReason(state: ReturnType<typeof useImageModel>): Pick<NonNullable<ImageWait>, "reason" | "next"> | null {
  switch (state.kind) {
    case "unset":
      return { reason: HATCH_IMAGE_NO_ROLE, next: HATCH_IMAGE_NO_ROLE_NEXT };
    case "blocked":
      return { reason: HATCH_IMAGE_BLOCKED, next: HATCH_IMAGE_BLOCKED_NEXT };
    case "unknown":
    case "ready":
      return null;
  }
}

// A picture's button while the image model cannot draw: held, and described by the line that says why.
function heldBy(wait: ImageWait): { readonly disabled?: true; readonly "aria-describedby"?: string } {
  return wait === null ? {} : { disabled: true, "aria-describedby": wait.id };
}

function isMirrorRow(row: BuddyOwnSheetRow): row is keyof typeof BUDDY_HATCH_MIRRORS {
  return Object.hasOwn(BUDDY_HATCH_MIRRORS, row);
}

function LockStep({ run }: { readonly run: BuddyHatchRunView | null }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const draft = useDraftHatchLock({ trpc, invalidation });
  const start = useStartHatch({ trpc, invalidation });
  const [brief, setBrief] = useState("");
  const [lock, setLock] = useState<BuddyHatchLock>(run?.lock ?? EMPTY_LOCK);
  const [symmetric, setSymmetric] = useState(run?.symmetric ?? false);
  const complete = BUDDY_HATCH_LOCK_FIELDS.every((field) => lock[field].trim() !== "");
  const needsBrief = `${useId()}-needs-brief`;
  const briefEmpty = brief.trim() === "";
  return (
    <Stack gap="field" data-slot="den-hatch-lock">
      <Stack gap="tight">
        <Heading level={4} voice="kicker">
          {HATCH_LOCK_HEADING}
        </Heading>
        <Text voice="quiet">{HATCH_LOCK_DESCRIPTION}</Text>
      </Stack>
      <Field label={HATCH_BRIEF_FIELD} description={HATCH_BRIEF_DESCRIPTION}>
        <Textarea rows={BRIEF_ROWS} maxLength={BUDDY_HATCH_BRIEF_MAX} value={brief} onValueChange={setBrief} />
      </Field>
      <Row justify="start" align="center" gap="field" wrap={true}>
        <Button
          type="button"
          size="sm"
          loading={draft.isPending}
          disabled={briefEmpty}
          {...(briefEmpty ? { "aria-describedby": needsBrief } : {})}
          onClick={(): void => {
            draft.mutateAsync({ brief: brief.trim() }).then(setLock).catch(rethrowUnlessTrpcFailure);
          }}
        >
          {HATCH_DRAFT_ACTION}
        </Button>
        {briefEmpty ? (
          <Text voice="gloss" id={needsBrief}>
            {HATCH_DRAFT_NEEDS_BRIEF}
          </Text>
        ) : null}
      </Row>
      {BUDDY_HATCH_LOCK_FIELDS.map((field) => {
        const mood = hatchPersonalityWords(lock[field]);
        return (
          <Field key={field} label={HATCH_LOCK_FIELDS[field]} {...(mood.length === 0 ? {} : { description: hatchMoodWarning(mood) })}>
            <Input maxLength={BUDDY_HATCH_LOCK_FIELD_MAX} value={lock[field]} onValueChange={(value): void => setLock({ ...lock, [field]: value })} />
          </Field>
        );
      })}
      <Field label={HATCH_SYMMETRIC_FIELD} hint={HATCH_SYMMETRIC_HINT} orientation="horizontal">
        <Switch checked={symmetric} onCheckedChange={setSymmetric} />
      </Field>
      {run?.canonical === null || run === null ? null : (
        <Text voice="gloss" tone="warning">
          {HATCH_REDRAW_WARNING}
        </Text>
      )}
      <Row justify="start">
        <Button
          type="button"
          loading={start.isPending}
          disabled={!complete}
          onClick={(): void => {
            start.mutateAsync({ lock, symmetric }).catch(rethrowUnlessTrpcFailure);
          }}
        >
          {HATCH_START_ACTION}
        </Button>
      </Row>
    </Stack>
  );
}

function CanonicalStep({ run, wait }: { readonly run: BuddyHatchRunView; readonly wait: ImageWait }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const draw = useDrawHatchCanonical({ trpc, invalidation });
  const approve = useApproveHatchCanonical({ trpc, invalidation });
  const { canonical } = run;
  const url = useAssetUrl(canonical?.assetId ?? null);
  const drawLabel = canonical === null ? HATCH_CANONICAL_DRAW : HATCH_CANONICAL_REDRAW;
  const approveLabel = canonical?.approved === true ? HATCH_CANONICAL_APPROVED : HATCH_CANONICAL_APPROVE;
  return (
    <Stack gap="field" data-slot="den-hatch-canonical">
      <Stack gap="tight">
        <Heading level={4} voice="kicker">
          {HATCH_CANONICAL_HEADING}
        </Heading>
        <Text voice="quiet">{HATCH_CANONICAL_DESCRIPTION}</Text>
      </Stack>
      {canonical === null ? null : <CrossfadeImage src={url} alt={HATCH_CANONICAL_ALT} aspectRatio={CANONICAL_ASPECT} fit="contain" />}
      <Row gap="field">
        <Button
          type="button"
          variant="outline"
          loading={draw.isPending}
          {...heldBy(wait)}
          onClick={(): void => {
            draw.mutateAsync().catch(rethrowUnlessTrpcFailure);
          }}
        >
          {drawLabel}
        </Button>
        {canonical === null ? null : (
          <Button
            type="button"
            loading={approve.isPending}
            disabled={canonical.approved}
            onClick={(): void => {
              approve.mutateAsync({ canonicalAssetId: canonical.assetId }).catch(rethrowUnlessTrpcFailure);
            }}
          >
            {approveLabel}
          </Button>
        )}
      </Row>
    </Stack>
  );
}

function rowStatus(run: BuddyHatchRunView, row: BuddyOwnSheetRow): string {
  switch (run.rows[row].kind) {
    case "drawn":
      return HATCH_ROW_DRAWN;
    case "mirrored":
      return HATCH_ROW_MIRRORED;
    case "missing":
      return HATCH_ROW_MISSING;
  }
}

function HatchRow({
  run,
  row,
  problems,
  onDrawn,
  wait,
}: {
  readonly run: BuddyHatchRunView;
  readonly row: BuddyOwnSheetRow;
  readonly wait: ImageWait;
  readonly problems: readonly BuddyHatchRowProblem[];
  readonly onDrawn: (problems: readonly BuddyHatchRowProblem[]) => void;
}): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const draw = useDrawHatchRow({ trpc, invalidation });
  const mirror = useMirrorHatchRow({ trpc, invalidation });
  const drawLabel = run.rows[row].kind === "missing" ? HATCH_ROW_DRAW : HATCH_ROW_REDRAW;
  return (
    <Stack gap="tight" data-slot="den-hatch-row">
      <Row gap="field" justify="between" align="center">
        <Stack gap="tight">
          <Text>{HATCH_ROW_NAMES[row]}</Text>
          <Text voice="gloss">{rowStatus(run, row)}</Text>
        </Stack>
        <Row gap="tight">
          {run.symmetric && isMirrorRow(row) ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={mirror.isPending}
              disabled={run.rows[BUDDY_HATCH_MIRRORS[row]].kind !== "drawn"}
              onClick={(): void => {
                mirror
                  .mutateAsync({ row })
                  .then(() => onDrawn([]))
                  .catch(rethrowUnlessTrpcFailure);
              }}
            >
              {HATCH_ROW_MIRROR}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={draw.isPending}
            {...heldBy(wait)}
            onClick={(): void => {
              draw
                .mutateAsync({ row })
                .then((drawn) => onDrawn(drawn.problems))
                .catch(rethrowUnlessTrpcFailure);
            }}
          >
            {drawLabel}
          </Button>
        </Row>
      </Row>
      {problems.map((problem) => (
        <Text key={problem} voice="gloss" tone="warning">
          {HATCH_ROW_PROBLEMS[problem]}
        </Text>
      ))}
    </Stack>
  );
}

function RowsStep({ run, wait }: { readonly run: BuddyHatchRunView; readonly wait: ImageWait }): ReactElement {
  const trpc = useTRPC();
  const pack = usePackHatch({ trpc, invalidation: useInvalidation() });
  const [problems, setProblems] = useState<RowProblems>({});
  const [packed, setPacked] = useState<"packed" | "refused" | null>(null);
  const ready = BUDDY_OWN_SHEET_ROWS.every((row) => run.rows[row].kind !== "missing");
  return (
    <Stack gap="field" data-slot="den-hatch-rows">
      <Heading level={4} voice="kicker">
        {HATCH_ROWS_HEADING}
      </Heading>
      {BUDDY_OWN_SHEET_ROWS.map((row) => (
        <HatchRow
          key={row}
          run={run}
          row={row}
          problems={problems[row] ?? []}
          wait={wait}
          onDrawn={(found): void => {
            setProblems({ ...problems, [row]: found });
            setPacked(null);
          }}
        />
      ))}
      <Row justify="start">
        <Button
          type="button"
          loading={pack.isPending}
          disabled={!ready}
          onClick={(): void => {
            pack
              .mutateAsync()
              .then((result) => {
                if (result.packed) {
                  setPacked("packed");
                  return;
                }
                setPacked("refused");
                const byRow: RowProblems = {};
                for (const { row, problem } of result.problems) {
                  byRow[row] = [...(byRow[row] ?? []), problem];
                }
                setProblems(byRow);
              })
              .catch(rethrowUnlessTrpcFailure);
          }}
        >
          {HATCH_PACK_ACTION}
        </Button>
      </Row>
      {packed === null ? null : (
        <Text voice="gloss" role="status" {...(packed === "refused" ? { tone: "warning" as const } : {})}>
          {PACK_OUTCOME[packed]}
        </Text>
      )}
    </Stack>
  );
}

// The reason the pictures wait, as the run's lead line, with its next step and the door to Model roles beneath it.
function ImageGate({ wait }: { readonly wait: NonNullable<ImageWait> }): ReactElement {
  return (
    <Stack gap="tight" align="start" data-slot="den-hatch-gate">
      <Text voice="lead" tone="warning" id={wait.id}>
        {wait.reason}
      </Text>
      <Text voice="quiet">{wait.next}</Text>
      <Button type="button" variant="outline" size="sm" onClick={(): void => openConfigTo(MODEL_ROLES_DOOR.group, MODEL_ROLES_DOOR.sub)}>
        {MODEL_ROLES_OPEN_NAME}
      </Button>
    </Stack>
  );
}

function HatchRunBody({ wait }: { readonly wait: ImageWait }): ReactElement {
  const trpc = useTRPC();
  const { data: run } = useSuspenseQuery(trpc.buddy.hatchRun.queryOptions());
  // A run not yet begun with nowhere to draw has nothing to offer but the way to a model.
  if (wait !== null && run === null) {
    return <ImageGate wait={wait} />;
  }
  return (
    <Stack gap="block">
      <Stack gap="tight">
        <Heading level={3} voice="kicker">
          {HATCH_RUN_HEADING}
        </Heading>
        <Text voice="quiet">{HATCH_RUN_DESCRIPTION}</Text>
      </Stack>
      {wait === null ? null : <ImageGate wait={wait} />}
      <LockStep key={run === null ? "new" : JSON.stringify(run.lock)} run={run} />
      {run === null ? null : (
        <>
          <Text voice="gloss" role="status">
            {hatchCallsOwed(run.callsOwed)}
          </Text>
          <CanonicalStep run={run} wait={wait} />
          {run.canonical?.approved === true ? <RowsStep run={run} wait={wait} /> : null}
        </>
      )}
    </Stack>
  );
}

/** The whole hatch run: the four lines, the approved picture, the animations and the hatch, in one card. */
export function DenHatchRun(): ReactElement {
  const reason = waitReason(useImageModel());
  const reasonId = useId();
  const wait: ImageWait = reason === null ? null : { ...reason, id: reasonId };
  return (
    <Card>
      <QueryBoundary
        resetKeys={[]}
        fallback={<SkeletonRows count={3} shape="line" />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label={HATCH_RUN_HEADING} onRetry={retry} />}
      >
        <HatchRunBody wait={wait} />
      </QueryBoundary>
    </Card>
  );
}
