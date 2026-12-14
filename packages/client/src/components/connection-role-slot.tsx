// ONE connection ROLE SLOT (inference program §5.3a): a Select of the author's compatible connections writing
// `connection.setBinding` for an actor, beside what the role resolves to today from the persisted `listBindings`
// view. Model roles renders one per task for the user; a rule's editor renders one per task its arms spend.

import type { EmbedTargetRefusal } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { HintTrigger } from "@orb/ui/hint-trigger";
import { Check, Icon, X } from "@orb/ui/icons";
import type { IndicatorDotProps } from "@orb/ui/indicator-dot";
import { IndicatorDot } from "@orb/ui/indicator-dot";
import { Row, Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { useId, useRef, useState } from "react";
import type { Invalidation, Trpc } from "#data";
import type { RoleConnectionFacts, RoleRequirementVerdict, RoleRow } from "#lib";
import {
  backgroundRepairs,
  CONNECTIONS_LIST_ADDRESS,
  connectionBindingRefusalOf,
  connectionHost,
  connectionSummary,
  embedderCheckingText,
  embedRefusalOf,
  embedRefusalText,
  embedWindowNotice,
  openConnectionName,
  REBUILD_JOBS_LABEL,
  REBUILD_STATUS_COPY,
  ROLE_STATUS_LABELS,
  refusesGuessedWindow,
  roleMoveName,
  roleReadout,
  roleRequirementVerdicts,
  roleStatus,
  surfaceDeferredFailure,
  VECTOR_ROLES,
} from "#lib";
import { openConfigTo, requestConnectionEditor } from "#state";
import { connectionItems } from "./connection-role-items.ts";
import { useSetBinding } from "./connection-role-mutations.ts";
import { ConnectionWindowDoor } from "./connection-window-door.tsx";
import { EmbedRefusalAlert } from "./embed-refusal-alert.tsx";
import { useEmbedRefusalToastAfterUnmount } from "./embedder-refusal-toast.ts";
import { useReindexConfirm } from "./reindex-confirm.tsx";
import { connectionRolePickerName } from "./shared-control-names.ts";
import { useEmbedderRebuild } from "./use-embedder-rebuild.ts";

const UNSET_VALUE = "";
/** The picker, as the control a refused pick's line belongs to: a later pick that lands clears it. */
const PICKER_SITE = "role-picker";

// The pane is as wide as the settings body; a sentence capped at the prose measure never runs across it.

type ConnectionListItem = inferOutput<Trpc["connection"]["list"]>[number];
type BindingView = inferOutput<Trpc["connection"]["listBindings"]>[number];
type BindingActorInput = NonNullable<inferInput<Trpc["connection"]["setBinding"]>["actor"]>;

// Both axes are DERIVED from their one home rather than re-spelled here (§7.4): the dot's
// states are the keys of its own label map, and the readout's arms are whatever `roleReadout` returns — so
// a fifth arm or a new state is a `tsc` error at these two maps instead of a silent fallthrough.
type RoleStatus = keyof typeof ROLE_STATUS_LABELS;
type RoleReadout = ReturnType<typeof roleReadout>;

/** Why a vector role that resolves is still not running: its target's rebuild failed, so search stays paused. */
const REBUILD_FAILED_CAUSE = "its search index failed to rebuild";

/** The readout repeats the dot's name, so when a failed rebuild takes the dot off running, the steady arm follows it. */
function readoutForDot(readout: RoleReadout, dotIsStatus: boolean): RoleReadout {
  return !dotIsStatus && readout.kind === "steady" ? { kind: "blocked", cause: REBUILD_FAILED_CAUSE } : readout;
}

/** A rule's unset slot falls back to the author's role, so the role's own unset consequence does not apply to it: the rule names its own. */
function unsetSentenceOf(row: RoleRow, actor: BindingActorInput | undefined, override: string | undefined): string | undefined {
  return override ?? (actor === undefined ? row.unsetEffect : undefined);
}

/** The DOT's skin per state. `unset` is a RING: the `outline` dot has no fill. */
const DOT_SKIN = {
  running: { tone: "success", variant: "solid" },
  blocked: { tone: "warning", variant: "solid" },
  unset: { tone: "neutral", variant: "outline" },
} as const satisfies Record<RoleStatus, Pick<IndicatorDotProps, "tone" | "variant">>;

/** Explicit status tones override the explanatory voice without changing its typography; unset keeps the voice's ink. */
const READOUT_TONE = {
  steady: undefined,
  divergent: "info",
  unset: undefined,
  blocked: "warning",
} as const satisfies Record<RoleReadout["kind"], ComponentProps<typeof Text>["tone"]>;

// THREE THINGS THIS SLOT CARRIES, AND WHY EACH IS A SEPARATE CHANNEL (§5.3a, the step-3b mocks' Board D):
//
//  1. THE STATUS DOT HAS ONE AXIS — *would a turn run*. Green running · amber set-but-not-running · a grey
//     RING for not set (a ring, not a red disc: an unset optional role is a choice, not a fault). A FAILED
//     REQUIREMENT IS DELIBERATELY NOT THE DOT — a bound model that cannot read images still RUNS, and two of
//     the Utility slot's three consumers work; colouring the dot for that would say the role is broken when
//     it is partly working, and could not say which part. Every state is decidable WITH THE DOT REMOVED,
//     because the readout beside it states the same thing in words — the dot is a scanning aid over six
//     rows, never the only signal.
//  2. THE `Needs:` RAIL renders `requirementMet`'s per-clause verdict. A cannot-serve verdict is MUTED with
//     a `✗` and its reason, never destructive colour: destructive is reserved for a BOUND role that has
//     actually failed, and a chat model that cannot embed is not broken.
//  3. THE INLINE BACKGROUND REFUSAL is stated twice and they are not duplicates. In the PICKER it is the
//     option's own disabled reason (`bindRefusal`), so a user scanning the list learns why a row is
//     unpickable without picking it. In the ROW it is the REPAIR — the same sentence plus a door to the
//     connection's editor — because §5.3a makes the slot the FIRST enforcement point ("so the user learns at
//     authoring time") and a refusal with no adjacent remedy sends the user to the connection list to find a
//     switch nobody has told them the name of. The door opens the editor rather than carrying a switch of
//     its own: one control sets the flag, so no surface wonders which of two toggles wins. Resolve's
//     `canFund` still re-checks: the flag can flip after the binding is written, so this is the friendly
//     gate and never the only one.
//
// THE ROW ITSELF is `components/connection-role-slot.tsx`, shared with a rule's editor.
//
// THE PICKER HOLDS A DRAFT NOW, AND THE 2026-08-01 RULING SURVIVES WITH ITS INPUT CHANGED. That incident
// (two hours of a NULL `roleDefaults` under a "Saved" chip) ruled that the READOUT comes from the persisted
// read and never from what the picker is showing — and it still does: `{X}` is always the persisted
// connection. What is new is that the row can now SAY the two disagree, which is the whole of §5.3a's
// divergence arm. The condition is draft-vs-persisted and NEVER request-in-flight (`lib/connection-roles.ts`
// states why at the readout).

export interface ConnectionRoleSlotProps {
  readonly row: RoleRow;
  readonly connections: readonly ConnectionListItem[];
  readonly view: BindingView | null;
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
  /** Whose binding this slot writes; absent ⇒ the signed-in user's own role. */
  readonly actor?: BindingActorInput | undefined;
  /** The Select's "nothing bound" option. A rule's slot names what it falls back to, not a bare "Not set". */
  readonly unsetLabel?: string | undefined;
  /** Replaces the row's own description where the role means something narrower (a rule's turns). */
  readonly description?: string | undefined;
  /** Replaces the row's unset sentence where unset means something else for this actor (a rule falls back to its author's role). */
  readonly unsetEffect?: string | undefined;
  /** The picker's DOM id — a settings deep link to this role focuses the element carrying it. */
  readonly controlId?: string | undefined;
  /** Controls that belong to this role, set inside its group under the picker. */
  readonly children?: ReactNode;
}

export function ConnectionRoleSlot({
  row,
  connections,
  view,
  trpc,
  invalidation,
  actor,
  unsetLabel,
  description,
  unsetEffect,
  controlId,
  children,
}: ConnectionRoleSlotProps): ReactElement {
  const headingId = useId();
  const deps = { trpc, invalidation };
  const setBinding = useSetBinding({ ...deps, failureShownInline: "the role row's refusal line" });
  const pickerLabel = connectionRolePickerName(row.label);
  // The confirm opens from the picker's own popup, which is gone by the time it closes; focus returns to the picker.
  const pickerRef = useRef<HTMLButtonElement>(null);
  const reindex = useReindexConfirm({
    finalFocus: (): boolean => {
      pickerRef.current?.focus();
      return false;
    },
  });
  const isVectorRole = actor === undefined && VECTOR_ROLES.includes(row.task);
  const rebuild = useEmbedderRebuild(trpc, isVectorRole, row.task);
  // The last pick the server refused because the embedder does not make the width its connection states, or did not
  // answer, and the picked connection's name: the picker has rolled back to what is bound, so it no longer shows it.
  const [embedRefusal, setEmbedRefusal] = useState<SlotEmbedRefusal | null>(null);
  // The last write that failed for any other reason, in the row's words. A binding refusal rolls the picker back to what
  // is bound; a failure with no refusal keeps the draft, so the row says it is not applied yet.
  const [bindingFailure, setBindingFailure] = useState<BindingFailure | null>(null);
  // The pick whose embedder the server is checking before the binding lands.
  const [checking, setChecking] = useState<{ readonly embedder: string | undefined } | null>(null);
  // The pick whose change the server is still sizing, before the confirm or the write; the row says it is checking.
  const [asked, setAsked] = useState<{ readonly embedder: string | undefined } | null>(null);
  const shownCheck = shownCheckOf(checking, reindex.asking, asked);
  const toastRefusalIfGone = useEmbedRefusalToastAfterUnmount();
  // The PICKER's draft — `undefined` until the user touches it, which is the only state that can never
  // diverge. It is never the readout's `{X}`; it is only the other half of the comparison.
  const [draft, setDraft] = useState<UserConnectionId | null | undefined>(undefined);

  const compatible = connections.filter((connection) => connection.tasks.includes(row.task));
  // The closed Select shows the placeholder for the empty value, so the unset option and the placeholder are one word.
  const unsetText = unsetLabel ?? (row.optional ? "None" : "Not set");
  const items = [
    { label: unsetText, value: UNSET_VALUE },
    ...connectionItems({ connections, compatible, task: row.task, boundId: view?.binding?.connectionId ?? null }),
  ];

  const factsOf = (connectionId: UserConnectionId): RoleConnectionFacts | null => {
    const connection = connections.find((candidate) => candidate.id === connectionId);
    return connection === undefined ? null : { label: connectionSummary(connection), host: connectionHost(connection.baseUrl) };
  };
  const status = roleStatus(view);
  // A failed rebuild leaves search paused, so the dot does not say the role is running.
  const dot: RoleStatus = rebuild === "failed" && status === "running" ? "blocked" : status;
  const readout = readoutForDot(roleReadout({ view, draftConnectionId: draft, factsOf }), dot === status);
  const verdicts = roleRequirementVerdicts(row, view?.resolved?.capability ?? null, view?.unmet);
  const repairs = backgroundRepairs({ row, connections, status });
  const persisted = view?.binding?.connectionId ?? UNSET_VALUE;
  const current = draft === undefined ? persisted : (draft ?? UNSET_VALUE);

  return (
    // The group is named by the role's heading, so a control that belongs to the role (the Utility preset) sits inside it.
    // It is its own container, so every role answers to the same width and the pickers never alternate sides.
    <Stack aria-labelledby={headingId} container={true} gap="field" role="group">
      <Stack aria-busy={shownCheck !== null} gap="tight">
        {/* One placement for every role: the picker ends the heading row, and below one container width the picker sits under the heading. */}
        <Row align="center" alignBelow="stretch-cq-32" gap="field" justify="between" stackBelow="cq-32">
          <Row align="center" minWidth="shrinks" gap="field">
            <IndicatorDot aria-label={ROLE_STATUS_LABELS[dot]} role="img" tone={DOT_SKIN[dot].tone} variant={DOT_SKIN[dot].variant} />
            {/* The hint is a sibling of the heading, never inside it, or its name joins the group's name. The heading wraps inside its own box, so its last word never runs under the hint's touch target; in a narrow slot a heading that cannot share its line with the hint leaves the hint the line under it. */}
            <Row align="center" minWidth="shrinks" gap="tight" wrap="cq-20">
              <Text className="min-inline-0" id={headingId} voice="label" wrap="word">
                {row.heading}
              </Text>
              <HintTrigger hint={description ?? row.description} subject={row.heading} />
            </Row>
          </Row>
          <Row indent={true}>
            <Select
              triggerRef={pickerRef}
              aria-label={pickerLabel}
              id={controlId}
              items={items}
              layout="hug"
              value={current}
              disabled={setBinding.isPending || reindex.asking}
              onValueChange={(value): void => {
                const pickedRow = value === UNSET_VALUE ? null : compatible.find((connection) => connection.id === value);
                if (pickedRow === undefined) {
                  return;
                }
                const picked = pickedRow?.id ?? null;
                const embedder = pickedRow?.label;
                const write = (checksEmbedder: boolean): void => {
                  setDraft(picked);
                  setEmbedRefusal(null);
                  setBindingFailure(null);
                  setChecking(checksEmbedder ? { embedder } : null);
                  const bound = setBinding.mutateAsync({ task: row.task, connectionId: picked, ...(actor !== undefined ? { actor } : {}) });
                  toastRefusalIfGone(bound, (refusal) => embedRefusalText(refusal, embedder));
                  // an embedder refusal reaches `setEmbedRefusal` and renders as the row's embedder alert (EmbedRefusalLine); any
                  // other failure reaches `setBindingFailure` and renders as the row's failure line (BindingFailureLine). The
                  // hook declares that line, so its errorToast stays silent while this row is mounted.
                  // A pick that lands makes a refused earlier pick's line untrue, so the line goes.
                  void bound
                    .then((): void => reindex.landed(PICKER_SITE))
                    .catch(
                      rollBackOnRefusal({
                        role: row.label,
                        picked: embedder,
                        pickedId: picked,
                        setDraft,
                        setEmbedRefusal: (refusal) => setEmbedRefusal({ refusal, embedder }),
                        setBindingFailure,
                      }),
                    )
                    .finally((): void => setChecking(null));
                };
                // Only the user's own vector roles define their index; a rule's or a plugin's binding never moves it.
                if (isVectorRole) {
                  setAsked({ embedder });
                  reindex
                    .judge(
                      { kind: "bind", task: row.task, connectionId: picked },
                      {
                        names: [roleMoveName(row.label, embedder ?? unsetText)],
                        site: PICKER_SITE,
                        // The picked option takes no focus once its list closes, so focus goes back to the picker.
                        returnFocus: (): boolean => {
                          const picker = pickerRef.current;
                          picker?.focus();
                          return picker === null;
                        },
                      },
                    )
                    .then((verdict): void => {
                      if (verdict.kind === "write") {
                        write(verdict.checksEmbedder);
                      }
                    })
                    .catch(surfaceDeferredFailure);
                } else {
                  write(false);
                }
              }}
              placeholder={unsetText}
            />
            {reindex.dialog}
          </Row>
        </Row>
        <Stack gap="tight" indent={true}>
          {verdicts.length === 0 ? null : <RequirementRail verdicts={verdicts} />}
          <ReadoutLine readout={readout} unsetSentence={unsetSentenceOf(row, actor, unsetEffect)} />
          {row.standingEffect === undefined ? null : (
            <Text voice="gloss" cap="prose">
              {row.standingEffect}
            </Text>
          )}
          <EmbedWindowNote own={isVectorRole} task={row.task} view={view} />
          {reindex.refused?.line}
          <EmbedderNote check={shownCheck} refused={embedRefusal} />
          <BindingFailureLine failure={bindingFailure} />
          {isVectorRole ? <RebuildLine rebuild={rebuild} /> : null}
          {repairs.map((connection) => (
            <BackgroundRepair key={connection.id} connection={connection} />
          ))}
        </Stack>
      </Stack>
      {children}
    </Stack>
  );
}

/** A failed pick's handler. The server undid a write onto an embedder whose width it could not accept or could not
 *  check, or refused the binding itself (the connection is gone, it cannot do the role): the picker goes back to what is
 *  bound and the row says why, naming the role. Any other failure keeps the draft, so the row says it is not applied
 *  yet, and says the write failed. */
function rollBackOnRefusal({
  role,
  picked,
  pickedId,
  setDraft,
  setEmbedRefusal,
  setBindingFailure,
}: {
  readonly role: string;
  /** The label of the connection that was picked, `undefined` when the row has none. */
  readonly picked: string | undefined;
  /** The picked connection, `null` for the unset pick. */
  readonly pickedId: UserConnectionId | null;
  readonly setDraft: (draft: undefined) => void;
  readonly setEmbedRefusal: (refusal: EmbedTargetRefusal) => void;
  readonly setBindingFailure: (failure: BindingFailure) => void;
}): (error: unknown) => void {
  return (error) => {
    const refusal = embedRefusalOf(error);
    if (refusal !== null) {
      setDraft(undefined);
      setEmbedRefusal(refusal);
      return;
    }
    const bindingRefusal = connectionBindingRefusalOf(error, role, picked);
    if (bindingRefusal !== null) {
      setDraft(undefined);
    }
    setBindingFailure({
      sentence: bindingRefusal ?? `Couldn't change ${role}. Try again.`,
      windowOf: refusesGuessedWindow(error) ? pickedId : null,
    });
  };
}

/** A refused pick, and the name of the connection that was picked. */
interface SlotEmbedRefusal {
  readonly refusal: EmbedTargetRefusal;
  readonly embedder: string | undefined;
}

/** The pick being checked: the write's own check, else the change the server is still sizing before the confirm. */
function shownCheckOf<T>(writeCheck: T | null, sizing: boolean, sized: T | null): T | null {
  return writeCheck ?? (sizing ? sized : null);
}

/** What the user's own text embedder's window means for a long card. It reads the persisted binding, like the readout: a
 *  pick the picker only shows has not changed what is indexed. */
function EmbedWindowNote({
  own,
  task,
  view,
}: {
  readonly own: boolean;
  readonly task: RoleRow["task"];
  readonly view: BindingView | null;
}): ReactElement | null {
  const notice = own && task === "embed" ? embedWindowNotice(view?.resolved?.capability ?? null) : null;
  return notice === null ? null : (
    <Text voice="gloss" cap="prose" tone="info" data-embed-window-notice="">
      {notice}
    </Text>
  );
}

/** The row's embedder line: that the server is checking the pick, else the last refusal. */
function EmbedderNote({
  check,
  refused,
}: {
  readonly check: { readonly embedder: string | undefined } | null;
  readonly refused: SlotEmbedRefusal | null;
}): ReactElement | null {
  return check === null ? (
    <EmbedRefusalLine refused={refused} />
  ) : (
    <Text voice="gloss" role="status" data-embedder-check="" cap="prose">
      {embedderCheckingText(check.embedder)}
    </Text>
  );
}

/** A failed write in the row's words, and the connection whose context window row holds the fix, when that is the fix. */
interface BindingFailure {
  readonly sentence: string;
  readonly windowOf: UserConnectionId | null;
}

/** The row's line for a write that failed without an embedder refusal; the refused pick is already out of the picker, so
 *  a refusal whose fix is the picked connection's window carries the door to that row. */
function BindingFailureLine({ failure }: { readonly failure: BindingFailure | null }): ReactElement | null {
  return failure === null ? null : (
    <Text voice="gloss" role="alert" data-refusal="binding" cap="prose" tone="warning">
      {failure.sentence}
      {failure.windowOf === null ? null : (
        <>
          {" "}
          <ConnectionWindowDoor connectionId={failure.windowOf} />
        </>
      )}
    </Text>
  );
}

function EmbedRefusalLine({ refused }: { readonly refused: SlotEmbedRefusal | null }): ReactElement | null {
  return refused === null ? null : <EmbedRefusalAlert refusal={refused.refusal}>{embedRefusalText(refused.refusal, refused.embedder)}</EmbedRefusalAlert>;
}

/** The vector row's rebuild line and its door to Jobs. The live region is mounted before it has anything to say, so
 *  the rebuild starting and failing are both announced. */
function RebuildLine({ rebuild }: { readonly rebuild: ReturnType<typeof useEmbedderRebuild> }): ReactElement {
  return (
    <Row role="status" gap="field" align="center" wrap={true}>
      {rebuild === null ? null : (
        <>
          <Text voice="gloss" as="span" data-rebuild={rebuild} cap="prose" tone={rebuild === "failed" ? "warning" : "info"}>
            {REBUILD_STATUS_COPY[rebuild]}
          </Text>
          <Button variant="ghost" onClick={(): void => openConfigTo("workloads", "jobs")} size="sm" type="button">
            {REBUILD_JOBS_LABEL}
          </Button>
        </>
      )}
    </Row>
  );
}

/** The four sentences, one per arm — each spelled ONCE, so a fix lane restyling the steady arm cannot
 *  silently restyle the arm that is the opposite of steady. The running and blocked arms repeat the status
 *  dot's own accessible name, which is what makes the dot decidable without colour. No arm says "a turn":
 *  an embedder or a reranker runs for search and memory, never for a turn. */
function ReadoutLine({ readout, unsetSentence }: { readonly readout: RoleReadout; readonly unsetSentence?: string | undefined }): ReactElement {
  const appearance = { tone: READOUT_TONE[readout.kind], italic: readout.kind === "unset" };
  if (readout.kind === "steady") {
    return (
      <Text voice="gloss" {...appearance} cap="prose">
        {readout.connection === null
          ? `${ROLE_STATUS_LABELS.running} on the connection picked here.`
          : `${ROLE_STATUS_LABELS.running} on ${readout.connection}.`}
      </Text>
    );
  }
  if (readout.kind === "divergent") {
    return (
      <Text voice="gloss" {...appearance} cap="prose">
        Not applied yet. Still running on {readout.connection}.
      </Text>
    );
  }
  if (readout.kind === "unset") {
    return (
      <Text voice="gloss" {...appearance} cap="prose">
        {unsetSentence ?? "Nothing. No connection is set."}
      </Text>
    );
  }
  return (
    <Text voice="gloss" {...appearance} cap="prose">
      {ROLE_STATUS_LABELS.blocked}: {readout.cause}.
    </Text>
  );
}

/** The `Needs:` rail — one chip per CLAUSE. An unjudged clause (nothing resolves, so there is no capability
 *  to judge against) still STATES the requirement: a requirement the user cannot see is the exact failure
 *  the rail exists to prevent, so it is never dropped for want of a verdict. */
function RequirementRail({ verdicts }: { readonly verdicts: readonly RoleRequirementVerdict[] }): ReactElement {
  return (
    <Row gap="field" align="center" wrap={true}>
      <Text voice="gloss" as="span">
        Needs:
      </Text>
      {verdicts.map((verdict) => (
        <Badge key={verdict.label} size="sm" tone={verdict.met === true ? "success" : "neutral"} variant="outline" whitespace="normal">
          {verdict.met === null ? null : <Icon icon={verdict.met ? Check : X} size="xs" />}
          {verdict.met === false ? `${verdict.label}: ${verdict.unmet}` : verdict.label}
        </Badge>
      ))}
    </Row>
  );
}

/** §5.3a's inline repair: the connection's background state and the door to its editor, where the one switch
 *  that sets it lives. The slot never writes the flag itself. */
function BackgroundRepair({ connection }: { readonly connection: ConnectionListItem }): ReactElement {
  return (
    <Row align="center" gap="field" justify="between" wrap={true}>
      <Text voice="gloss" cap="prose">
        {connectionSummary(connection)} doesn&apos;t allow background work. Turn it on in its settings to use it here.
      </Text>
      <Button
        variant="ghost"
        onClick={(): void => {
          openConfigTo(CONNECTIONS_LIST_ADDRESS.group, CONNECTIONS_LIST_ADDRESS.sub);
          requestConnectionEditor(connection.id);
        }}
        size="sm"
        type="button"
      >
        {openConnectionName(connection)}
      </Button>
    </Row>
  );
}
