// The refinery CONTENT surface — THE WORKBENCH (program #102, the owner-picked mockup variant C,
// `reports/design/refinery-mockups/refinery-c-workbench.html`). Masthead · three lanes across the width
// (score readout · the rewrite focal island · analyze verdict) · one foot run bar. The GIT-TERMS state
// model still rides the copy, never the words: the session is a WORKSPACE (the draft state line — §20b),
// the credit line teaches the pin, runs are commits (the ledger walks them), per-block Keep/Discard stages
// hunks, apply merges, save-as-copy branches off, and a live-card change is a visible conflict block (§21).
//
// WHAT THE REBUILD REPLACED, and the finding it answers (audit #102 / issue #125): the surface rendered ONE
// stage at a time behind a stepper, in a narrow single column whose work stopped at the top ~45% of the
// canvas. The owner picked variant C, which is a genuine change to the STAGE MODEL and not a repaint — the
// whole pipeline is on the canvas at once — so:
//   • the STAGE STEPPER IS GONE. A stage switcher is meaningless when every stage is visible; what it also
//     carried is redistributed rather than dropped — the per-stage status is the lane's own payload, the
//     running hairline is in the lane band, the not-run-yet WHY is the lane's body, and clearing a
//     view-back pin (previously a side effect of pressing a stage cell) is now the explicit "Back to
//     latest" verb beside the superseded chip. Nothing the stepper did is unreachable.
//   • `effectiveStage` is gone with it, and so is every fact that was addressed THROUGH it: the §8 fit
//     line, the preflight WARN and the Run verb are per-STAGE, so they live in each lane's own run control.
//     The foot bar keeps only the session-wide acts (guidance · hand-edit · iterate · the terminal apply).
//   • the lanes tell the truth about EACH OTHER (`lib/workbench-lanes.ts`): a rewrite older than the latest
//     score, or a verdict about a rewrite the canvas is no longer showing, says so. Three payloads side by
//     side is a claim that they belong together, and that claim is sometimes false.
//
// THIS PANE OWNS ITS SCROLL (`ContentPane`): the shell's CONTENT region carries NO overflow, so a surface
// without a scroller "simply has its tail unreachable". It shipped without it once and the tail here is the
// TERMINAL ACT (live 2026-08-09: content 3 981px in a 952px box, Apply unreachable by mouse, key or script).
//
// THE NO-SELECTION ARM IS ITS OWN MODULE (`components/refinery-start-pane.tsx`): the landing joins a
// different read set than the pipeline does — the list, for the #79 resume-or-mint decision a character
// pick resolves.

import type { RefinerySelection, RefineryStage } from "@orb/contracts/refinery";
import { REFINERY_STAGE_PAYLOADS } from "@orb/contracts/refinery";
import type { RefineryRunId, RefinerySessionId } from "@orb/kit/ids";
import type { CompareDecision } from "@orb/ui/compare-blocks";
import { Row, Stack, Surface } from "@orb/ui/layout";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import type { ContentPaneMeasure } from "#components";
import { ContentPane, QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { testId, useFocusOnMount } from "#lib";
import {
  clearRefineryWorkbenchDoor,
  setRefineryViewedRun,
  useRefineryArmedRewriteId,
  useRefineryRequestedDoor,
  useRefineryViewedRunId,
  useSectionListMode,
  useSelectedRefinerySessionId,
} from "#state";
import { ApplyOutcome } from "../components/apply-outcome.tsx";
import { ApplyRow } from "../components/apply-row.tsx";
import { LaneRunControl, SessionPreflightWarn } from "../components/lane-run-control.tsx";
import { ManualRewriteDialog } from "../components/manual-rewrite-dialog.tsx";
import { PayloadLane } from "../components/payload-lane.tsx";
import { RefineryStartPane } from "../components/refinery-start-pane.tsx";
import { RewriteLane } from "../components/rewrite-lane.tsx";
import { RunControlsCard } from "../components/run-controls-card.tsx";
import { ScopeEditorDialog } from "../components/scope-editor-dialog.tsx";
import { SessionMasthead } from "../components/session-masthead.tsx";
import { useIterateRefinery, useRunRefineryStage, useSubmitManualRewrite, useUpdateRefinerySession } from "../hooks/use-refinery-mutations.ts";
import { useRefineryPreflight } from "../hooks/use-refinery-schemas.ts";
import { useRefineryRuns } from "../hooks/use-refinery-sessions.ts";
import { keptAcceptsOf, refusedIndexesOf, useRewriteDecisions } from "../hooks/use-rewrite-decisions.ts";
import type { OutcomeState } from "../hooks/use-terminal-acts.ts";
import { useTerminalActs } from "../hooks/use-terminal-acts.ts";
import { manualTargetsOf } from "../lib/manual-targets.ts";
import { preflightViewOf } from "../lib/preflight-warn.ts";
import { reviewEntriesOf } from "../lib/review-entries.ts";
import { scorePayloadOf } from "../lib/run-views.ts";
import type { LaneView } from "../lib/workbench-lanes.ts";
import { workbenchLanesOf } from "../lib/workbench-lanes.ts";

type RunView = inferOutput<Trpc["refinery"]["listRuns"]>[number];
type StagePreflightView = NonNullable<ReturnType<typeof useRefineryPreflight>["data"]>["stages"][number];

const WORKBENCH_MEASURE: ContentPaneMeasure = { full: "The workbench lays three lanes across the pane." };

export function RefineryContentSurface(): ReactElement {
  const sessionId = useSelectedRefinerySessionId();
  const surfaceRef = useRef<HTMLDivElement>(null);
  // Arrival has one owner at a time: the sessions LIST while it is on screen (`RefineryListSurface`), this pane when it
  // is not, which is Refinery's default on a desktop. This pane stays mounted across section visits and re-runs its
  // effects on every reveal, so an unconditional claim would take focus from a list the user has docked.
  useFocusOnMount(surfaceRef, useSectionListMode("refinery") === "collapsed");
  return (
    // The landing rides the column; the workbench spans the pane and lays its own block rhythm.
    <ContentPane inset={sessionId === null ? "section" : "none"} measure={sessionId === null ? "column" : WORKBENCH_MEASURE} ref={surfaceRef} tabIndex={-1}>
      {sessionId === null ? (
        <RefineryStartPane />
      ) : (
        // THE #885 SEAM (side-eye class, verbatim to #1133's editor fix): opening a session used to show a
        // bare "Loading the session…" sentence — no box reserved — while the getSession → character.get
        // WATERFALL and the dense three-lane workbench's own multi-pass settle ran underneath it, so
        // everything below the sentence moved when the pipeline finally arrived (#1188). `reserveKey` wraps
        // the fallback in the box this device saw the workbench settle at last time and re-measures on every
        // commit, so a keyed mount never moves what sits below it. `SessionPane` (not `RefinerySessionPane`
        // itself) owns the suspending reads so the boundary's Suspense actually catches them.
        <QueryBoundary
          resetKeys={[sessionId]}
          fallback={<SkeletonRows count={REFINERY_SKELETON_ROWS} />}
          key={sessionId}
          renderError={(_error, retry): ReactElement => <QueryErrorState label="this session" onRetry={retry} />}
          reserveKey="refinery.session"
        >
          <RefinerySessionPane sessionId={sessionId} />
        </QueryBoundary>
      )}
    </ContentPane>
  );
}

/** The workbench's first-boot guess, in `line` rows: masthead, preflight warn, and the three lanes' own
 *  run controls. Only the FIRST paint on a device — `reserveKey` replaces it with what this device
 *  actually measured, and `skeletonRowCountFor` re-fills the count to that box. */
const REFINERY_SKELETON_ROWS = 10;

function RefinerySessionPane({ sessionId }: { sessionId: RefinerySessionId }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const deps = { trpc, invalidation };
  // SUSPENDING — the boundary above is this pane's Suspense: the session gates the whole workbench, and
  // the character read is a genuine waterfall off it (its id lives on the session), so both throw their
  // promise instead of a manual `.data === undefined` branch with no reserved box (#1188).
  const { data: view } = useSuspenseQuery(trpc.refinery.getSession.queryOptions({ sessionId }));
  const { data: card } = useSuspenseQuery(trpc.character.get.queryOptions({ characterId: view.characterId }));
  const runs = useRefineryRuns(sessionId);
  const preflight = useRefineryPreflight(sessionId);

  const runStage = useRunRefineryStage(deps);
  const iterate = useIterateRefinery(deps);
  const manual = useSubmitManualRewrite(deps);
  const updateSession = useUpdateRefinerySession(deps);

  const { open: scopeOpen, setOpen: setScopeOpen } = useScopeDoor();
  const [manualOpen, setManualOpen] = useState(false);
  const [outcome, setOutcome] = useState<OutcomeState | null>(null);
  // The run ids THIS view produced — the hero gauge's arrival signal (`useCountUp`'s `arrived`). Ids, not a
  // boolean: a lane can show an OLDER run (view-back) while a newer one landed.
  const [landedRunIds, setLandedRunIds] = useState<ReadonlySet<string>>(() => new Set());
  const noteLanded = (...ids: readonly RefineryRunId[]): void => setLandedRunIds((prev) => new Set([...prev, ...ids]));
  const viewedRunId = useRefineryViewedRunId();
  const armedRewriteId = useRefineryArmedRewriteId();

  const allRuns: readonly RunView[] = runs.data ?? [];
  const lanes = workbenchLanesOf(
    allRuns,
    { viewedRunId, armedRewriteId },
    { pendingStage: runStage.pendingVariables?.stage ?? null, iterating: iterate.isPending },
  );
  const running = runStage.isPending || iterate.isPending;

  const allRewriteEntries = rewriteEntriesFor(lanes.rewriteRun, card, view);
  // An entry the verb would refuse whatever is decided is never offered a Keep (it would refuse the batch).
  const rewriteEntries = allRewriteEntries.filter((entry) => entry.refusal === undefined);
  const { decided, decide, decideEach } = useRewriteDecisions({
    sessionId,
    rewriteRunId: lanes.rewriteRun?.id ?? null,
    entries: rewriteEntries,
    persisted: view.rewriteDecisions,
  });
  const keptAccepts = keptAcceptsOf(rewriteEntries, decided);
  const acts = useTerminalActs({ sessionId, armedRewriteId, onOutcome: setOutcome });
  const recovery = recoveryOf(outcome, rewriteEntries, decided, {
    pending: acts.pending,
    run: (refused, remaining): void => {
      // Staged first, so the discard is visible and persists; then the same atomic act on what is left.
      decideEach(refused, false);
      acts.run(outcome?.verb ?? "apply", remaining);
    },
  });
  const manualTargets = manualTargetsOf(view.selection, card);
  const backToLatest = (): void => setRefineryViewedRun(null);

  const pre = preflightViewOf(preflight.data);

  const runControlFor = (lane: LaneView): ReactElement => (
    <LaneRunControl
      busy={running}
      contextTokens={pre.contextTokens}
      // CD3's one focal is also the canvas's one FILLED run verb (the prop's own note).
      focal={lane.focal}
      hasRun={lane.run !== null}
      // Analyze judges the rewrite in force for apply, so the verdict and the apply never name two different rounds.
      onRun={(): void =>
        runStage.mutate(
          { sessionId, stage: lane.stage, ...(lane.stage === "analyze" && lanes.armedRewrite !== null ? { rewriteRunId: lanes.armedRewrite.id } : {}) },
          { onSuccess: (run): void => noteLanded(run.id) },
        )
      }
      onScopeOpen={(): void => setScopeOpen(true)}
      running={lane.running}
      stage={lane.stage}
      stagePre={preflightSliceOf(preflight.data, lane.stage)}
      warnHoisted={pre.hoistedStages.includes(lane.stage)}
      // The gate is the DOMAIN'S, re-derived in `workbench-lanes.ts` off `assertStageReady` — never a
      // stricter client rule (#158 item 4).
      blocked={lane.blocked}
    />
  );

  return (
    // INSTRUMENT tier (UI-Density-Law.md §3.1): the workbench is a cockpit you scan — three payloads per
    // glance — so its islands resolve the dense steps and its rails are kickers + hairlines, not boxes.
    <Surface tier="instrument">
      <Stack paddingBlockEnd="gutter" paddingBlockStart="block" data-testid={testId("refineryContent")} gap="block">
        <SessionMasthead
          anchoredAt={view.createdAt}
          // The live card took this session's commit: the server's lock, or an Apply this view just made. A copy
          // is a branch and leaves the live card untouched, so it never flips this.
          applied={view.status === "completed" || (outcome?.verb === "apply" && outcome.applied.length > 0)}
          cardName={card.name}
          unnamedSession={view.name === null}
          characterId={view.characterId}
          onEditScope={(): void => setScopeOpen(true)}
          round={view.iterationCount}
          selection={view.selection}
          status={view.status}
        />

        {/* SESSION-LEVEL, above the lanes, because that is what it is about: the selection every stage
            shares. It sits outside the outcome switch on purpose — a budget that does not fit is still
            true while the apply outcome is on screen. */}
        <SessionPreflightWarn onScopeOpen={(): void => setScopeOpen(true)} warn={pre.sessionWarn} />

        {outcome === null ? (
          // THE THREE LANES ACROSS THE WIDTH. Fixed rails either side of a fluid focal, and a container
          // query — never a viewport breakpoint — decides when the canvas can hold them: the shell's docked
          // LIST and CONTEXT panels narrow this pane independently of the window. Below `@cq-64` the lanes
          // stack, which keeps every lane's full width at the phone/3-pane mount instead of crushing the
          // diff into a column no prose fits in. (Refinery's own `panelDefaults` collapse both panels — the
          // D62 content-first hub — so the three-lane arm is the default, not the lucky case.)
          <Row align="start" gap="block" stackBelow="cq-64" alignBelow="stretch-cq-64">
            <Stack className="shrink-0" gap="row" width="lane">
              <PayloadLane
                arrived={lanes.score.run !== null && landedRunIds.has(lanes.score.run.id)}
                behind={lanes.score.behind}
                focal={lanes.score.focal}
                onBackToLatest={backToLatest}
                run={lanes.score.run}
                runControl={runControlFor(lanes.score)}
                running={lanes.score.running}
                stage="score"
                viewingBack={lanes.score.viewingBack}
              />
            </Stack>
            <Stack minWidth="shrinks" grow={true} gap="row">
              <RewriteLane
                behind={lanes.rewrite.behind}
                decided={decided}
                entries={rewriteEntries}
                unapplicable={allRewriteEntries.filter((entry) => entry.refusal !== undefined)}
                focal={lanes.rewrite.focal}
                onBackToLatest={backToLatest}
                onDecide={decide}
                run={lanes.rewriteRun}
                runControl={runControlFor(lanes.rewrite)}
                running={lanes.rewrite.running}
                viewingBack={lanes.rewrite.viewingBack}
              />
            </Stack>
            <Stack className="shrink-0" gap="row" width="lane">
              <PayloadLane
                arrived={lanes.analyze.run !== null && landedRunIds.has(lanes.analyze.run.id)}
                behind={lanes.analyze.behind}
                focal={lanes.analyze.focal}
                onBackToLatest={backToLatest}
                run={lanes.analyze.run}
                runControl={runControlFor(lanes.analyze)}
                running={lanes.analyze.running}
                stage="analyze"
                viewingBack={lanes.analyze.viewingBack}
              />
            </Stack>
          </Row>
        ) : (
          <ApplyOutcome
            applied={outcome.applied}
            copyName={outcome.copyName}
            dropped={outcome.dropped}
            onDone={(): void => setOutcome(null)}
            onEditScope={(): void => {
              setOutcome(null);
              setScopeOpen(true);
            }}
            recovery={recovery}
            onRerunRewrite={(): void => {
              setOutcome(null);
              runStage.mutate({ sessionId, stage: "rewrite" }, { onSuccess: (run): void => noteLanded(run.id) });
            }}
            snapshotTaken={outcome.snapshotTaken}
          />
        )}

        <RunControlsCard
          apply={
            lanes.rewriteRun === null ? null : (
              <ApplyRow
                // The SAME acts the outcome's recovery runs: one pending flag for every terminal control.
                acts={acts}
                armedRewrite={lanes.armedRewrite}
                // A completed session's rewrite already landed; running any stage re-opens it.
                completed={view.status === "completed"}
                keptAccepts={keptAccepts}
                outcomeShown={outcome !== null}
              />
            )
          }
          canIterate={lanes.analyze.run !== null}
          guidance={view.guidance}
          onIterate={(): void => iterate.mutate({ sessionId }, { onSuccess: (round): void => noteLanded(round.rewrite.id, round.analyze.id) })}
          onManualOpen={(): void => setManualOpen(true)}
          running={running}
          sessionId={sessionId}
        />

        <ScopeEditorDialog
          card={card}
          onOpenChange={setScopeOpen}
          onSave={(selection): void => updateSession.mutate({ sessionId, patch: { selection } })}
          open={scopeOpen}
          score={scorePayloadOf(lanes.score.run ?? undefined) ?? null}
          selection={view.selection}
        />
        <ManualRewriteDialog
          onOpenChange={setManualOpen}
          onSubmit={(fields): void => {
            manual.mutate({ sessionId, fields: [...fields] }, { onSuccess: (): void => setManualOpen(false) });
          }}
          open={manualOpen}
          saving={manual.isPending}
          targets={manualTargets}
        />
      </Stack>
    </Surface>
  );
}

/**
 * The scope dialog's open state, JOINED with the CONTEXT pane's `scope` door request (#171).
 *
 * The Setup readout can ask for the ONE scope editor, which lives on this surface — so the row that used
 * to end in the sentence "Changed on the workbench…" now takes you there instead of describing the trip.
 *
 * DERIVED, NOT AN EFFECT: a pending request IS an open dialog, so the open state is `local ‖ requested`,
 * read during render. Mirroring the request into local state inside a `useEffect` is the cascading-render
 * shape `react-hooks/set-state-in-effect` reds, and the derivation is the simpler truth anyway. The request
 * is spent when the dialog closes — the one moment it stops meaning anything — so it can never re-open
 * itself on a later unrelated render.
 */
function useScopeDoor(): { readonly open: boolean; readonly setOpen: (open: boolean) => void } {
  const [openedHere, setOpenedHere] = useState(false);
  const requestedDoor = useRefineryRequestedDoor();
  const setOpen = (next: boolean): void => {
    setOpenedHere(next);
    if (!next) {
      clearRefineryWorkbenchDoor();
    }
  };
  return { open: openedHere || requestedDoor === "scope", setOpen };
}

/** The refused-apply recovery. Apply is atomic, so one refused entry refuses the act, and only the reader may discard it: which kept
 *  entries the act refused and what would remain. Null when nothing was refused or nothing would remain. */
function recoveryOf(
  outcome: OutcomeState | null,
  entries: ReturnType<typeof reviewEntriesOf>,
  decided: readonly CompareDecision[],
  acts: { readonly pending: boolean; readonly run: (refused: readonly number[], remaining: ReturnType<typeof keptAcceptsOf>) => void },
): { remaining: number; refused: number; verb: OutcomeState["verb"]; pending: boolean; onPress: () => void } | null {
  if (outcome === null || outcome.applied.length > 0 || outcome.dropped.length === 0) {
    return null;
  }
  const refused = refusedIndexesOf(entries, outcome.dropped).filter((i) => decided[i] === true);
  const remaining = keptAcceptsOf(
    entries,
    decided.map((d, i) => (refused.includes(i) ? false : d)),
  );
  if (refused.length === 0 || remaining.length === 0) {
    return null;
  }
  return { remaining: remaining.length, refused: refused.length, verb: outcome.verb, pending: acts.pending, onPress: (): void => acts.run(refused, remaining) };
}

/** The reviewable entries for the chosen rewrite run (empty until one settles). */
function rewriteEntriesFor(
  rewriteRun: RunView | null,
  card: Parameters<typeof reviewEntriesOf>[1],
  view: { originalCard: Parameters<typeof reviewEntriesOf>[2]; selection: RefinerySelection },
): ReturnType<typeof reviewEntriesOf> {
  if (rewriteRun === null || rewriteRun.stage !== "rewrite") {
    return [];
  }
  // PARSED, NOT CAST (#1503). `run.payload` is open JSON off the wire, and the cast it used to carry
  // (`as { fields: never[] }`) asserted a shape nothing had checked: a run whose payload had drifted — a
  // custom-schema run, a row written by an older build, a partial write — reached `reviewEntriesOf` with
  // `fields` undefined and threw INSIDE a live render, taking the whole surface down rather than showing an
  // empty review. `scorePayloadOf` in this same feature already had the right shape (`safeParse`, null on
  // failure); this is the rewrite half of it, and the empty list is the same honest "nothing reviewable
  // here" the two guards above already return.
  const parsed = REFINERY_STAGE_PAYLOADS.rewrite.safeParse(rewriteRun.payload);
  if (!parsed.success) {
    return [];
  }
  return reviewEntriesOf(parsed.data.fields, card, view.originalCard, view.selection);
}

/** The preflight slice one lane reads. */
function preflightSliceOf(data: ReturnType<typeof useRefineryPreflight>["data"], stage: RefineryStage): StagePreflightView | undefined {
  return data?.stages.find((s) => s.stage === stage);
}
