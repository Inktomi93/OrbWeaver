// Saved providers stay read-only because changing one invalidates credential, URL, model and kind.
// Disclosure tiers keep advanced controls collapsed; layout follows the settings container width.
// Capability and cache readback describe the resolved connection, not upstream acceptance or hits.
// The Purpose tier's background switch is the one control for `allowBackground`; the list row and the Model-roles
// repair show its state and open this editor, so no surface carries a second toggle for the same flag.

import type { DeclaredCapability, DeclaredRoute, DeclaredRouteKey, ModelCheck, Task } from "@orb/contracts/inference";
import { carriesOwnServerFeature, foldRouteFeatures, providerDisplayLabel, WARNING_CODE, withOwnRoutes, withSamplerRecord } from "@orb/contracts/inference";
import type { ModelId, UserConnectionId } from "@orb/kit/ids";
import { AriaAnnouncer } from "@orb/ui/aria-announcer";
import { Badge } from "@orb/ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Field } from "@orb/ui/field";
import { Container, Row, Stack } from "@orb/ui/layout";
import { Switch } from "@orb/ui/switch";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useDeferredValue, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { QueryBoundary, useEmbedRefusalToastAfterUnmount, useReindexConfirm, useUpdateConnection } from "#components";
import type { Invalidation, Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useSuspenseQueries, useSuspenseQuery } from "#data";
import type { AutosaveSession } from "#forms/editor";
import type { FactGroup, FactRow } from "#lib";
import {
  ALLOW_BACKGROUND_SETTING,
  allowBackgroundSwitchName,
  CONNECTIONS_LIST_ADDRESS,
  clearedFieldLine,
  connectionSummary,
  declaredRouteLabel,
  droppedEditsNotice,
  embedRefusalText,
  FACT_GROUPS,
  factGroupId,
  factRowId,
  notify,
  openConnectionName,
  reindexWaitingText,
  surfaceDeferredFailure,
  useFocusOnSwap,
} from "#lib";
import type { ConnectionEditorFact } from "#state";
import { openConfigTo, requestConnectionEditor } from "#state";
import { useEditorWriteFailure } from "../hooks/use-editor-write-failure.ts";
import type { GuardedDraft, GuardedPlain } from "../hooks/use-guarded-connection-save.ts";
import { draftOf, GuardedConnectionForm, guardedValuesOf, plainDraft, useGuardedConnectionSave } from "../hooks/use-guarded-connection-save.ts";
import { isClaudeSubscription } from "../lib/add-connection-form-model.ts";
import { statedDiagnostics } from "../lib/connection-account-model.ts";
import {
  CONNECTION_EDITOR_FACT_KEYS,
  capabilityFactRows,
  imageInputSwitch,
  purposeWarningNote,
  turnsFactRows,
  withImageInput,
} from "../lib/connection-capability-fact-model.ts";
import type { GuardedField } from "../lib/connection-editor-model.ts";
import {
  credentialReadout,
  declaredOverrideCount,
  diagnosticsSetCount,
  guardedFieldsOf,
  hostLabel,
  inferredKindOf,
  purposeNotes,
  rerankWireNotes,
  servableRoles,
} from "../lib/connection-editor-model.ts";
import { explainedTask } from "../lib/connection-explain-model.ts";
import { withDeclaredOverride, withoutDeclaredOverride } from "../lib/connection-fact-model.ts";
import type { FactScope } from "../lib/connection-route-scope.ts";
import {
  declaredFromRouteView,
  factScopeOf,
  routeFeatureLayersOf,
  routeScopeOf,
  routeTransportPatch,
  withoutRouteEntry,
  withRouteExtras,
} from "../lib/connection-route-scope.ts";
import { CONNECTION_PROVIDER_FIELD_NAME, TRANSPORT_SHAPING_NAME } from "../lib/connections-copy.ts";
import {
  API_KEY_FIELD_NAME,
  CONNECTION_EDITOR_TIER_TITLES,
  CONNECTION_NAME_FIELD_NAME,
  CONNECTION_SERVER_URL_FIELD_NAME,
  DECLARED_FACTS_LABEL,
  ENDPOINT_QUIRKS_LABEL,
  factEditName,
  imageSwitchEditName,
  STALE_ROUTE_UNDO_LABEL,
  staleRouteRemovedTitle,
} from "../lib/credentials-names.ts";
import { promptCacheChangedCount, showsPromptCache } from "../lib/prompt-cache-model.ts";
import { ClaudeSubscriptionNotice } from "./claude-subscription-notice.tsx";
import { ConnectionAccount } from "./connection-account.tsx";
import { ConnectionBehavedAs } from "./connection-behaved-as.tsx";
import { ModelField, SavedTextField } from "./connection-editor-essential.tsx";
import { factNoteOf, focusFact, landOnFact, noteUnder } from "./connection-editor-fact-note.tsx";
import { CapabilityRail, KindVerdict, PurposeNotes } from "./connection-editor-purpose.tsx";
import type { EditorEmbedderCheck } from "./connection-editor-refusal.tsx";
import { EditorFailureLine, GuardedEditsWaiting, TopEmbedderNote } from "./connection-editor-refusal.tsx";
import { ConnectionEditorHeader, ConnectionEditorUnavailable } from "./connection-editor-unavailable.tsx";
import { ConnectionExplain } from "./connection-explain.tsx";
import { ConnectionExtrasBlock } from "./connection-extras-editor.tsx";
import { AssumedRowsGloss, FactBlock, FactRowList, QuirksBlock } from "./connection-fact-rows.tsx";
import { ConnectionImageSwitch } from "./connection-image-switch.tsx";
import { ConnectionInspector } from "./connection-inspector.tsx";
import { ConnectionParamsBlock } from "./connection-params-editor.tsx";
import { ConnectionPromptCache } from "./connection-prompt-cache.tsx";
import { ConnectionProtocolPin } from "./connection-protocol-pin.tsx";
import { ConnectionReachability } from "./connection-reachability.tsx";
import { ConnectionFactScopeField, ConnectionRouteField, StaleRouteEntries } from "./connection-route-field.tsx";
import { ConnectionSamplerGrid } from "./connection-sampler-grid.tsx";
import { ConnectionServerType } from "./connection-server-type.tsx";
import { ConnectionTransportEditor } from "./connection-transport-editor.tsx";
import { ConnectionTurnsSection } from "./connection-turns-section.tsx";

export interface ConnectionEditorProps {
  readonly connectionId: UserConnectionId;
  /** Land with the Advanced tier expanded: a door that sends the user to a stated fact (the context window). */
  readonly advancedOpen?: boolean | undefined;
  /** Scroll to this stated fact's row and move focus to it on arrival: a door named for one setting lands on it. */
  readonly focusFact?: ConnectionEditorFact | undefined;
  /** Land with the tier that holds Server parameters expanded and focus in its form: the preset's add-a-parameter door. */
  readonly serverParamsOpen?: boolean | undefined;
  /** Back out of the editor — the list section owns which view it shows. */
  readonly onDone: () => void;
  /** Return to the list after a successful removal, where the list restores focus to a live control. */
  readonly onRemoved?: (() => void) | undefined;
  readonly removalFinalFocus?: RefObject<HTMLElement | null> | undefined;
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
}

type ConnectionView = inferOutput<Trpc["connection"]["get"]>;

type ProviderDef = inferOutput<Trpc["connection"]["providersAvailable"]>[number]["provider"];

export function ConnectionEditor(props: ConnectionEditorProps): ReactElement {
  return (
    // RESERVED — the editor settles into four tier headers plus the two open tiers' fields.
    <QueryBoundary
      resetKeys={[props.connectionId]}
      fallback={<SkeletonRows count={6} />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="this connection" onRetry={retry} />}
      reserveKey="config.connections.editor"
    >
      <ConnectionEditorBody {...props} />
    </QueryBoundary>
  );
}

function ConnectionEditorBody({
  connectionId,
  advancedOpen,
  focusFact: arrivalFact,
  serverParamsOpen,
  onDone,
  onRemoved,
  removalFinalFocus,
  trpc,
  invalidation,
}: ConnectionEditorProps): ReactElement {
  const { data: connection } = useSuspenseQuery(trpc.connection.get.queryOptions({ connectionId }));
  const { data: available } = useSuspenseQuery(trpc.connection.providersAvailable.queryOptions());
  const provider = available.find((row) => row.provider.id === connection.providerId)?.provider;

  if (provider === undefined) {
    return (
      <ConnectionEditorUnavailable
        cause={{ kind: "provider-missing" }}
        connection={connection}
        finalFocus={removalFinalFocus}
        invalidation={invalidation}
        onDone={onDone}
        onRemoved={onRemoved}
        trpc={trpc}
      />
    );
  }

  return (
    <AvailableConnectionEditorBody
      advancedOpen={advancedOpen}
      arrivalFact={arrivalFact}
      serverParamsOpen={serverParamsOpen === true}
      // A door that names a fact or the parameter form focuses it itself, so the editor stands down on arrival.
      takesArrivalFocus={arrivalFact === undefined && serverParamsOpen !== true}
      connection={connection}
      connectionId={connectionId}
      invalidation={invalidation}
      onDone={onDone}
      onRemoved={onRemoved}
      provider={provider}
      providers={available.map((row) => row.provider)}
      removalFinalFocus={removalFinalFocus}
      trpc={trpc}
    />
  );
}

type AvailableConnectionEditorProps = Omit<ConnectionEditorProps, "focusFact" | "serverParamsOpen"> & {
  readonly arrivalFact: ConnectionEditorFact | undefined;
  readonly serverParamsOpen: boolean;
  readonly takesArrivalFocus: boolean;
  readonly connection: ConnectionView;
  readonly provider: ProviderDef;
  readonly providers: readonly ProviderDef[];
};

type CapabilityRead = Extract<inferOutput<Trpc["connection"]["capabilities"]>, { readonly state: "read" }>;

function AvailableConnectionEditorBody(props: AvailableConnectionEditorProps): ReactElement {
  const { data: answer } = useSuspenseQuery(props.trpc.connection.capabilities.queryOptions({ connectionId: props.connectionId, reach: "full" }));
  if (answer.state === "no-server-url") {
    return (
      <ConnectionEditorUnavailable
        cause={{ kind: "no-server-url", providerLabel: providerDisplayLabel(props.provider) }}
        connection={props.connection}
        finalFocus={props.removalFinalFocus}
        invalidation={props.invalidation}
        onDone={props.onDone}
        onRemoved={props.onRemoved}
        trpc={props.trpc}
      />
    );
  }
  return <ReadConnectionEditorBody {...props} capabilityView={answer} />;
}

type EditorForm = AutosaveSession<GuardedDraft>["form"];
type ConnectionPatchPart = Parameters<ReturnType<typeof useUpdateConnection>["mutate"]>[0]["patch"];
/** A patch as the editor's controls build it: the rebuild-checked fields typed as the editor reads them. */
type EditorPatch = GuardedPlain & Omit<ConnectionPatchPart, keyof GuardedPlain>;

/** Where an edit was made: the fact row it came from, the row's name for the rebuild confirm, whether focus moves to the
 *  row (not when the control survives the change), and what to undo when the edit is not stored. */
/** The background switch, as the row its edit's check and refusal are said under: it sits above Advanced, but a line at
 *  the editor's head would stand far from the control it names. No fact row carries this path. */
const BACKGROUND_SWITCH_ROW = "allowBackground";

interface EditOrigin {
  readonly factPath?: string | null;
  readonly name?: string;
  readonly returnsFocus?: boolean;
  readonly notStored?: () => void;
}

/** The form's draft as the editor body reaches it from handlers: read it, and put an edit in it. */
interface DraftHandle {
  readonly values: () => GuardedPlain;
  readonly put: (part: GuardedPlain) => void;
}

function ReadConnectionEditorBody({
  advancedOpen,
  arrivalFact,
  serverParamsOpen,
  takesArrivalFocus,
  capabilityView,
  connection,
  connectionId,
  onDone,
  provider,
  providers,
  trpc,
  invalidation,
}: AvailableConnectionEditorProps & { readonly capabilityView: CapabilityRead }): ReactElement {
  // The Advanced rows read their source from the resolver's explanation of the task the explain block shows, the same
  // cached answer, so a fact never names one source in the block and another in its row; a row reads an explanation of
  // its own kind only. The pick is plain state, so the picker names
  // it at once. Only the read follows a deferred copy: its new explanation suspends the deferred render, and the editor keeps
  // the previous facts on screen until that answer lands.
  const [pickedTask, setPickedTask] = useState<Task | undefined>(undefined);
  const readPick = useDeferredValue(pickedTask);
  const explainTask = explainedTask(pickedTask, capabilityView.tasks);
  const readTask = explainedTask(readPick, capabilityView.tasks);
  const explainTasks: readonly Task[] = readTask === undefined ? [] : [readTask];
  const [explained] = useSuspenseQueries({
    queries: explainTasks.map((task) => trpc.connection.resolveExplain.queryOptions({ connectionId, task })),
  });
  const explanation = explained?.data;
  // The editor says every failed write itself: under the field that holds the fix, or on the line above the tiers.
  const update = useUpdateConnection({ trpc, invalidation, failureShownInline: "the editor's refusal line" });
  const factNodes = useRef(new Map<string, HTMLElement>());
  const registerFact = (path: string, node: HTMLElement | null): void => {
    if (node === null) {
      factNodes.current.delete(path);
    } else {
      factNodes.current.set(path, node);
    }
  };
  useEffect(() => {
    if (arrivalFact !== undefined) {
      landOnFact(factNodes.current, arrivalPath(arrivalFact));
    }
  }, [arrivalFact]);
  const seeRow = (path: string): void => landOnFact(factNodes.current, path);
  // A change dropped because the editor was left before its confirm was answered says what it was, on which connection,
  // and how to come back to it.
  const reindex = useReindexConfirm({
    droppedNotice: (dropped) => ({
      ...droppedEditsNotice(dropped.names ?? [], connectionSummary(connection)),
      action: {
        label: openConnectionName(connection),
        onClick: (): void => {
          openConfigTo(CONNECTIONS_LIST_ADDRESS.group, CONNECTIONS_LIST_ADDRESS.sub);
          requestConnectionEditor(connectionId);
        },
      },
    }),
  });
  // The last write the server refused because the embedder does not make the width it would state, or did not answer, and
  // the fact row it came from (`null` for a field above Advanced), so the reason is drawn where focus returns.
  const failure = useEditorWriteFailure();
  const embedRefusal = failure.embedRefusal;
  const toastRefusalIfClosed = useEmbedRefusalToastAfterUnmount();
  const write = (part: ConnectionPatchPart): Promise<ConnectionView> => {
    const saved = update.mutateAsync({ connectionId, patch: part });
    toastRefusalIfClosed(saved, (refusal) => embedRefusalText(refusal, connection.label));
    return saved;
  };
  // A fact row's editor closes as the confirm opens, so focus returns to the row itself, not the page and not the row's first
  // button (after a save that is Reset, one key press from undoing what was just saved).
  const guarded = useGuardedConnectionSave({
    connectionId,
    trpc,
    connection,
    reindex,
    write,
    landed: failure.landed,
    failed: failure.failed,
    returnFocus: (path): boolean => {
      const row = factNodes.current.get(path) ?? null;
      row?.focus();
      return row === null;
    },
  });
  // The rebuild-checked fields are edited in the form; its session publishes its draft here once mounted, so an edit made
  // from a handler, or a stale-route removal written as the editor goes, lands in the draft the teardown flush sends.
  const draftRef = useRef<DraftHandle | null>(null);
  // The saves not yet settled, from their preview to their write's landing. A control that writes a field one of them
  // writes is busy until it lands; the one held at the confirm is not counted, because the confirm itself is on screen.
  const busy = update.isPending;
  const pendingFields = new Set(guarded.turns.flatMap((turn) => turn.fields));
  const waiting = guarded.turns.length - (reindex.holding ? 1 : 0);
  const busyWith = (...fields: readonly GuardedField[]): boolean => busy || fields.some((field) => pendingFields.has(field));
  // The fact row of the newest save still pending from one: it says the check where its refusal would land.
  const factTurn = guarded.turns.findLast((turn) => turn.factPath !== null);
  const checking: EditorEmbedderCheck | null = factTurn === undefined ? null : { path: factTurn.factPath };
  const providerLabel = providerDisplayLabel(provider);
  // A connection reads the quirks of the server the user picked, else the one its detecting row (`features.detectServer`)
  // found; its own knob stays listed.
  const behavedAs = capabilityView.behavedAs;
  const detected = providers.find((row) => row.id === behavedAs?.providerId);
  const quirkLabel = detected === undefined ? providerLabel : providerDisplayLabel(detected);
  // The route-scoped statements (quirks, price, extra fields, body fields) are edited for one route: the one the connection
  // resolved on, until the user picks another of the row's routes.
  const [pickedRoute, setPickedRoute] = useState<DeclaredRouteKey | undefined>(undefined);
  // The model-fact rows write for every route until the user scopes them to the picked route alone.
  const [factScope, setFactScope] = useState<FactScope>("every-route");
  // The editor takes focus as a whole on arrival: the header's Back is DetailHeader's own, so it has no ref to take it. A
  // door that names a fact or the parameter form has already focused it, and this effect runs after, so it stands down.
  const rootRef = useRef<HTMLDivElement>(null);
  useFocusOnSwap(rootRef, takesArrivalFocus);
  // The resolver's warning that background work is off follows the switch, so it stands under the switch: drawn above
  // it, its coming and going would move the switch under the pointer that pressed it.
  const backgroundWarningId = useId();
  const backgroundWarnings = capabilityView.warnings.filter((warning) => warning.code === WARNING_CODE.backgroundTaskDegraded);
  const capabilityWarnings = capabilityView.warnings.filter((warning) => !backgroundWarnings.includes(warning));
  const backgroundDescribedBy = backgroundWarnings.length === 0 ? undefined : backgroundWarningId;

  // A rebuild-checked field is edited in the form, whose one save seam asks the rebuild preview before it writes; any other
  // field is written straight through. A fact row's Override or Reset button goes away with the change, so focus moves to the
  // row as the change is made, unless the control survives it (a switch).
  const patch = (part: EditorPatch, { factPath = null, name, returnsFocus = true, notStored }: EditOrigin = {}): void => {
    const {
      baseUrl: _baseUrl,
      model: _model,
      modelCheck: _modelCheck,
      api: _api,
      declared: _declared,
      transport: _transport,
      allowBackground: _allowBackground,
      ...rest
    } = part;
    const draft = draftRef.current;
    const fields = guardedFieldsOf(part);
    if (draft !== null && fields.length > 0) {
      guarded.note(fields, { factPath, name, notStored });
      draft.put(part);
      if (returnsFocus) {
        focusFact(factNodes.current, factPath);
      }
    }
    const straight = fields.length > 0 ? rest : part;
    if (Object.keys(straight).length > 0) {
      // The chain reports its own failure inline; a throw from that reporting must still surface.
      write(straight)
        .then(failure.landed, (error: unknown): void => failure.failed(error, straight, factPath))
        .catch(surfaceDeferredFailure);
    }
  };
  // A list answer that corrects the check of the model the form holds: a pick not yet saved carries it, else the row takes it.
  const commitModel = (next: ModelId, check: ModelCheck): void => {
    const draft = draftRef.current;
    if (next !== (draft?.values().model ?? connection.model)) {
      patch({ model: next, modelCheck: check });
    } else if (draft !== null && next !== connection.model) {
      draft.put({ modelCheck: check });
    } else {
      patch({ modelCheck: check });
    }
  };

  // A removal waits while its notice offers Undo, because the door takes an entry for a route the row lacks only while the
  // stored block holds it, so an entry written away could not be written back. The entry leaves the list at once, which
  // hands focus on (StaleRouteEntries), and is taken out of the draft when the notice closes without Undo, so a later edit and
  // a second removal both stay. A removal still waiting is taken out when the page is hidden or the editor goes, before the
  // form's teardown flush sends the draft, so a closed tab does not bring it back.
  const advancedTrigger = useRef<HTMLButtonElement>(null);
  const [heldStale, setHeldStale] = useState<readonly string[]>([]);
  const waitingRemovals = useRef<{ readonly route: DeclaredRouteKey; readonly label: string }[]>([]);
  const release = (label: string): void => setHeldStale((held) => held.filter((other) => other !== label));
  // The waiting removals of `of`, or every one, taken off the waiting list so each is written or undone once.
  const takeWaiting = (of?: DeclaredRouteKey): { readonly route: DeclaredRouteKey; readonly label: string }[] => {
    const taken = waitingRemovals.current.filter((removal) => of === undefined || removal.route === of);
    waitingRemovals.current = waitingRemovals.current.filter((removal) => !taken.includes(removal));
    return taken;
  };
  const writeAway = (removals: readonly { readonly route: DeclaredRouteKey; readonly label: string }[]): void => {
    if (removals.length === 0) {
      return;
    }
    const current = draftRef.current?.values().declared ?? connection.declared;
    const declaredNow = removals.reduce<DeclaredCapability | null>((block, removal) => withoutRouteEntry(block, removal.route), current);
    patch(
      { declared: declaredNow },
      {
        returnsFocus: false,
        notStored: (): void => {
          for (const removal of removals) {
            release(removal.label);
          }
        },
      },
    );
  };
  const removeStaleRoute = (entry: DeclaredRoute): void => {
    const gone = declaredRouteLabel(entry.route);
    waitingRemovals.current.push({ route: entry.route, label: gone });
    setHeldStale((held) => [...held, gone]);
    notify.info({
      title: staleRouteRemovedTitle(gone),
      action: {
        label: STALE_ROUTE_UNDO_LABEL,
        onClick: (): void => {
          if (takeWaiting(entry.route).length > 0) {
            release(gone);
          }
        },
      },
      onClose: (): void => writeAway(takeWaiting(entry.route)),
    });
  };
  const writeWaiting = useEffectEvent((): void => writeAway(takeWaiting()));
  useEffect(() => {
    const onHidden = (): void => {
      if (document.visibilityState === "hidden") {
        writeWaiting();
      }
    };
    const onPageHide = (): void => writeWaiting();
    document.addEventListener("visibilitychange", onHidden);
    globalThis.addEventListener("pagehide", onPageHide);
    return (): void => {
      document.removeEventListener("visibilitychange", onHidden);
      globalThis.removeEventListener("pagehide", onPageHide);
      writeWaiting();
    };
  }, []);

  // The tiers read the row with the form's draft over it, so an edit shows at once and the next edit builds on it.
  const tiers = (draft: GuardedDraft): ReactElement => {
    const view = { ...connection, ...plainDraft(draft) };
    const {
      route,
      choices: routeChoices,
      stale: staleRoutes,
      handle: routeHandle,
      declared,
      extras,
      transport,
    } = routeScopeOf(view, capabilityView.route, pickedRoute, provider);
    const quirkLayers = routeFeatureLayersOf(provider, detected, route);
    // The server offers what some route of the connection can carry; the rows edit one route, so they offer what that
    // route carries, by the resolver's own rule.
    const routeFeatures = foldRouteFeatures(route.api, ...quirkLayers, declared?.features);
    const ownServerFeatures = capabilityView.ownServerFeatures.filter((feature) =>
      carriesOwnServerFeature(feature, { api: route.api, features: routeFeatures }),
    );
    const stored = view.declared;
    const imageSwitch = imageInputSwitch(capabilityView, declared);
    const overrideFact = (row: FactRow, value: unknown): void =>
      patch({ declared: declaredFromRouteView(stored, route, withDeclaredOverride(declared, row, value)) }, factEditOf(row, value));
    const resetFact = (row: FactRow): void =>
      patch({ declared: declaredFromRouteView(stored, route, withoutDeclaredOverride(declared, row)) }, factEditOf(row));
    const routeField = <ConnectionRouteField busy={busy} choices={routeChoices} onChange={setPickedRoute} route={route} />;
    const factNote = factNoteOf(checking, embedRefusal, reindex.refused);
    // A row with one route has no route-only facts to state, so its rows always write for every route.
    const { facts: factDeclared, write: writeFacts } = factScopeOf(stored, route, declared, factScope === "route" && routeChoices.length > 1);
    const overrideCapabilityFact = (row: FactRow, value: unknown): void =>
      patch({ declared: writeFacts(withDeclaredOverride(factDeclared, row, value)) }, factEditOf(row, value));
    const resetCapabilityFact = (row: FactRow): void => patch({ declared: writeFacts(withoutDeclaredOverride(factDeclared, row)) }, factEditOf(row));
    const capabilityRows = capabilityFactRows(capabilityView, factDeclared, explanation);
    const shownStale = staleRoutes.filter((entry) => !heldStale.includes(entry.label));
    const backgroundPending = pendingFields.has("allowBackground");
    return (
      <>
        <EditorTier defaultOpen={true} title={CONNECTION_EDITOR_TIER_TITLES.essential}>
          <Stack gap="row">
            <Field
              description="Change it by adding another connection. A provider change would invalidate this row's key, URL and model at once."
              label={CONNECTION_PROVIDER_FIELD_NAME}
            >
              <Text data-slot="connection-editor-provider" voice="label">
                {providerLabel}
              </Text>
              <ConnectionBehavedAs behavedAs={behavedAs} label={quirkLabel} />
            </Field>
            <ConnectionServerType
              api={view.api}
              busy={busyWith("declared", "api")}
              declared={stored}
              behavedAs={behavedAs}
              onPatch={(part, factPath): void => patch(part, { factPath })}
              provider={provider}
              register={registerFact}
            />
            <ConnectionProtocolPin
              api={view.api}
              busy={busyWith("api")}
              declared={stored}
              onChange={(next): void => patch({ api: next })}
              provider={provider}
            />
            {view.baseUrl === null ? (
              <Field description="Stored once and never shown again. Replace or revoke it under Saved keys." label={API_KEY_FIELD_NAME}>
                <Text voice="label">{credentialReadout(provider.auth, connection.credentialId)}</Text>
              </Field>
            ) : (
              <SavedTextField
                busy={busyWith("baseUrl")}
                description="Your own server. Nothing is sent anywhere else."
                error={failure.fieldLine("baseUrl")}
                clearedLine={clearedFieldLine("baseUrl")}
                label={CONNECTION_SERVER_URL_FIELD_NAME}
                onCommit={(next): void => patch({ baseUrl: next })}
                resetKey={failure.refusedWrites}
                value={view.baseUrl}
              />
            )}
            {isClaudeSubscription(provider) ? <ClaudeSubscriptionNotice /> : null}
            <ModelField
              busy={busyWith("model")}
              connectionId={connectionId}
              error={failure.fieldLine("model")}
              kind={inferredKindOf(connection.tasks)}
              listOwner={hostLabel(connection.baseUrl, providerLabel)}
              model={view.model}
              modelCheck={view.modelCheck}
              onCommit={commitModel}
              provider={provider}
              resetKey={failure.refusedWrites}
            />
            <SavedTextField
              busy={busy}
              description="Auto-named from the provider and the model. Rename it if you keep several on one server."
              error={failure.fieldLine("label")}
              clearedLine={clearedFieldLine("label")}
              label={CONNECTION_NAME_FIELD_NAME}
              onCommit={(next): void => patch({ label: next })}
              resetKey={failure.refusedWrites}
              value={connection.label}
            />
          </Stack>
        </EditorTier>

        <EditorTier defaultOpen={true} title={CONNECTION_EDITOR_TIER_TITLES.purpose}>
          <Stack gap="row">
            <KindVerdict
              busy={busyWith("declared")}
              declared={declared}
              kind={inferredKindOf(capabilityView.tasks)}
              onChange={(next): void => patch({ declared: declaredFromRouteView(stored, route, { ...declared, kind: next }) })}
            />
            <Stack gap="tight">
              <Text voice="label">What it can be used for</Text>
              <CapabilityRail roles={servableRoles(capabilityView.capability, capabilityView.tasks)} />
              <Text voice="gloss">This connection is greyed out in Model roles for a role it can't serve, with the reason.</Text>
            </Stack>
            <ConnectionExplain
              connectionId={connectionId}
              onSelect={setPickedTask}
              selected={explainTask}
              shown={readTask}
              tasks={capabilityView.tasks}
              trpc={trpc}
            />
            <PurposeNotes
              notes={[
                ...purposeNotes(capabilityView, provider.auth === "endpoint").map((text) => ({ text })),
                ...rerankWireNotes(capabilityView.capability, route.wire, routeFeatures),
                ...capabilityWarnings.map((warning) => purposeWarningNote(capabilityView.capability.kind, warning)),
              ]}
            />
            {imageSwitch === undefined ? null : (
              <ConnectionImageSwitch
                answer={imageSwitch}
                checked={imageSwitch.on}
                disabled={busyWith("declared")}
                onCheckedChange={(checked): void =>
                  patch(
                    { declared: declaredFromRouteView(stored, route, withImageInput(declared, imageSwitch, checked)) },
                    { factPath: factRowId(imageSwitch.row.keys), name: imageSwitchEditName(checked) },
                  )
                }
              />
            )}
            <Row align="start" gap="field" justify="between">
              <Stack minWidth="shrinks" grow="fill" gap="tight">
                <Text voice="label">{ALLOW_BACKGROUND_SETTING}</Text>
                <Text voice="gloss">
                  Summaries, extraction, captions, embeddings and reranking run unattended on this connection. Leave it off for anything you pay per call, or
                  for a subscription you'd rather spend on chat.
                </Text>
              </Stack>
              {/* While its own edit is checked and written the switch is busy and read-only, not disabled, so it keeps
                    focus and the confirm can hand focus back to it; another write in flight disables it. */}
              <Switch
                aria-busy={backgroundPending}
                aria-describedby={backgroundDescribedBy}
                aria-label={allowBackgroundSwitchName(connection)}
                checked={view.allowBackground}
                className="shrink-0"
                disabled={busy && !backgroundPending}
                readOnly={backgroundPending}
                onCheckedChange={(checked): void => patch({ allowBackground: checked }, { factPath: BACKGROUND_SWITCH_ROW, returnsFocus: false })}
              />
            </Row>
            {noteUnder(factNote, BACKGROUND_SWITCH_ROW)}
            {/* A standing live region, so the warning is said when the switch's write brings or clears it; it takes no room while
                  empty, and the switch names it as its description. */}
            <Stack id={backgroundWarningId} placed="outWhileEmpty" role="status">
              <PurposeNotes notes={backgroundWarnings.map((warning) => purposeWarningNote(capabilityView.capability.kind, warning))} />
            </Stack>
          </Stack>
        </EditorTier>

        {showsPromptCache(capabilityView.capability) ? (
          <EditorTier
            badge={overrideBadge(promptCacheChangedCount(connection.promptCache, capabilityView.capability))}
            defaultOpen={false}
            kicker="On or off · system prompt · depth · how long it lasts"
            title={CONNECTION_EDITOR_TIER_TITLES.promptCache}
          >
            <ConnectionPromptCache
              generation={capabilityView.capability.kind === "generation" ? capabilityView.capability.generation : null}
              policy={capabilityView.cache}
              warnings={capabilityView.cacheWarnings.map((warning) => warning.message)}
              busy={busy}
              connectionId={connectionId}
              connectionLabel={connection.label}
              onReset={(): void => patch({ promptCache: null })}
              save={(next): Promise<unknown> =>
                update.mutateAsync({ connectionId, patch: { promptCache: next } }).catch((error: unknown) => {
                  failure.failed(error, {}, null);
                  throw error;
                })
              }
              stored={connection.promptCache}
            />
          </EditorTier>
        ) : null}

        <EditorTier
          badge={overrideBadge(declaredOverrideCount(declared))}
          defaultOpen={advancedOpen === true}
          kicker={`${DECLARED_FACTS_LABEL} · ${ENDPOINT_QUIRKS_LABEL}`}
          title={CONNECTION_EDITOR_TIER_TITLES.advanced}
          triggerRef={advancedTrigger}
        >
          <Stack gap="block">
            {routeField}
            <StaleRouteEntries busy={busyWith("declared")} fallbackFocus={advancedTrigger} onRemove={removeStaleRoute} stale={shownStale} />
            <FactBlock
              gloss="What we measured or were told about this model. It is a statement about the server, not a setting. Changing a line here tells us what to believe, it does not change what the server does."
              label={DECLARED_FACTS_LABEL}
            >
              <ConnectionFactScopeField busy={busy} choices={routeChoices} onChange={setFactScope} route={routeHandle} scope={factScope} />
              <AssumedRowsGloss rows={capabilityRows} />
              <FactRowList
                busy={busyWith("declared")}
                note={factNote}
                onOverride={overrideCapabilityFact}
                onReset={resetCapabilityFact}
                rowRef={registerFact}
                rows={capabilityRows}
              />
            </FactBlock>
            <ConnectionTurnsSection
              busy={busyWith("declared")}
              note={factNote}
              onOverride={overrideCapabilityFact}
              onReset={resetCapabilityFact}
              rowRef={registerFact}
              rows={turnsFactRows(capabilityView, factDeclared, explanation)}
            />
            <QuirksBlock
              busy={busyWith("declared")}
              declared={declared}
              note={factNote}
              onOverride={overrideFact}
              onReset={resetFact}
              onSeeAlso={seeRow}
              provider={{
                layers: quirkLayers,
                label: quirkLabel,
                ownServerFeatures,
                ownServer: provider.auth === "endpoint",
              }}
              rowRef={registerFact}
            />
            <ConnectionSamplerGrid
              busy={busyWith("declared")}
              capability={capabilityView.capability}
              declared={stored}
              features={routeFeatures}
              onSave={(knob, record, sampling): void => patch({ declared: withSamplerRecord({ declared: stored, route, sampling }, knob, record) })}
              ownServer={provider.auth === "endpoint"}
            />
          </Stack>
        </EditorTier>

        <EditorTier
          badge={setBadge(diagnosticsSetCount(extras, transport))}
          defaultOpen={serverParamsOpen}
          kicker="Extra request fields · Request & response shaping · reachability"
          title={CONNECTION_EDITOR_TIER_TITLES.diagnostics}
        >
          <Stack gap="block">
            {routeField}
            <ConnectionParamsBlock
              busy={busyWith("declared")}
              focusForm={serverParamsOpen}
              onPatch={patch}
              ownServer={provider.auth === "endpoint"}
              stored={stored}
            />
            <ConnectionExtrasBlock
              busy={busyWith("declared")}
              extras={extras}
              key={routeHandle}
              onCommit={(next): void => patch({ declared: withRouteExtras(stored, route, next) })}
            />
            {view.baseUrl === null ? null : (
              <Stack gap="tight">
                <Text voice="label">{TRANSPORT_SHAPING_NAME}</Text>
                <Text voice="gloss">
                  For a server that doesn't speak plain OpenAI. Headers go out with the request; the map reads a reply that puts things in different places.
                </Text>
                <ConnectionTransportEditor
                  busy={busyWith("transport", "declared")}
                  key={routeHandle}
                  onCommit={(next): void => patch(routeTransportPatch(stored, route, next))}
                  transport={transport}
                />
                <ConnectionInspector connectionId={connectionId} invalidation={invalidation} routes={withOwnRoutes(provider, stored).routes} trpc={trpc} />
              </Stack>
            )}
            <ConnectionReachability
              baseUrl={connection.baseUrl}
              connectionId={connectionId}
              invalidation={invalidation}
              trpc={trpc}
              wakeable={provider.features?.sleep !== undefined}
            />
            <ConnectionAccount
              connectionId={connectionId}
              diagnostics={statedDiagnostics(connection, detected)}
              invalidation={invalidation}
              provider={provider}
              trpc={trpc}
            />
          </Stack>
        </EditorTier>
      </>
    );
  };

  return (
    // THE NAMED CONTAINER (see the header): every reflow below keys off THIS box, not the viewport.
    <Container name="connection-editor">
      {/* The field errors are not live regions themselves; the first says a refused field out loud, the second that edits
          wait. Both stay mounted and outside the busy subtree, which holds back what is said inside it while it is busy. */}
      <AriaAnnouncer message={failure.announcement} />
      <AriaAnnouncer message={waiting === 0 ? "" : reindexWaitingText(waiting)} />
      <Stack aria-busy={waiting > 0} data-slot="connection-editor" focusTarget={true} gap="block" ref={rootRef} tabIndex={-1}>
        <ConnectionEditorHeader label={connection.label} onDone={onDone} />
        <GuardedEditsWaiting count={waiting} />
        {reindex.dialog}
        {/* A refused edit from a fact row is said under that row (`factNoteOf`); one from a control above Advanced, here. */}
        {reindex.refused?.row === null ? reindex.refused.line : null}
        <TopEmbedderNote checking={checking} refused={embedRefusal} />
        <EditorFailureLine key={failure.lineKey} line={failure.line} onBack={onDone} />
        <GuardedConnectionForm entityId={connectionId} save={guarded.save} serverValues={guardedValuesOf(connection)}>
          {({ form }): ReactElement => {
            const Subscribe = form.Subscribe;
            return (
              <>
                <PublishDraft handle={draftHandleOf(form)} intoRef={draftRef} />
                <Subscribe<GuardedDraft> selector={(state): GuardedDraft => state.values}>{tiers}</Subscribe>
              </>
            );
          }}
        </GuardedConnectionForm>
      </Stack>
    </Container>
  );
}

/** The form's draft as the editor body reaches it. */
function draftHandleOf(form: EditorForm): DraftHandle {
  return { values: (): GuardedPlain => plainDraft(form.state.values), put: (part): void => draftInto(form, draftOf(part)) };
}

/** Hands the form's draft to the editor body, which edits it from handlers and as it goes. */
function PublishDraft({ handle, intoRef }: { readonly handle: DraftHandle; readonly intoRef: RefObject<DraftHandle | null> }): null {
  useEffect(() => {
    intoRef.current = handle;
  }, [handle, intoRef]);
  return null;
}

/** Put the rebuild-checked fields `part` names in the form's draft. */
function draftInto(form: EditorForm, part: GuardedDraft): void {
  if (part.baseUrl !== undefined) {
    form.setFieldValue("baseUrl", part.baseUrl);
  }
  if (part.model !== undefined) {
    form.setFieldValue("model", part.model);
  }
  if (part.modelCheck !== undefined) {
    form.setFieldValue("modelCheck", part.modelCheck);
  }
  if (part.api !== undefined) {
    form.setFieldValue("api", part.api);
  }
  if (part.declared !== undefined) {
    form.setFieldValue("declared", part.declared);
  }
  if (part.transport !== undefined) {
    form.setFieldValue("transport", part.transport);
  }
  if (part.allowBackground !== undefined) {
    form.setFieldValue("allowBackground", part.allowBackground);
  }
}

/** Where a door-named fact lands: its row, or the group a door names whole. */
function arrivalPath(fact: ConnectionEditorFact): string {
  return isFactGroup(fact) ? factGroupId(fact) : factRowId(CONNECTION_EDITOR_FACT_KEYS[fact]);
}

function isFactGroup(fact: ConnectionEditorFact): fact is FactGroup {
  return FACT_GROUPS.some((group) => group === fact);
}

/** ONE disclosure tier. `@orb/ui/collapsible` owns the a11y contract; this owns the header's grammar —
 *  chevron + title + count badge, with the collapsed tier's kicker summary beside it (a collapsed tier that
 *  is a bare word and a chevron is exactly the wrong thing at 486, where the user is comparing this pane
 *  against a room).
 *
 *  THE BADGE KEEPS ITS ONE SENTENCE AT BOTH WIDTHS. The mock shortens `3 fields overridden` → `3 overridden`
 *  below the crossover; a width-switched STRING is either duplicated in the accessible tree or dropped from
 *  it, so the header WRAPS instead. §5.3a's `declared_overrides_measured` string stays one sentence in its
 *  two homes (this badge and the connection row's). */
function EditorTier({
  title,
  badge,
  kicker,
  defaultOpen,
  triggerRef,
  children,
}: {
  readonly title: string;
  readonly badge?: string | undefined;
  readonly kicker?: string | undefined;
  readonly defaultOpen: boolean;
  /** The tier's heading, for a control inside that goes away and hands focus back to it. */
  readonly triggerRef?: RefObject<HTMLButtonElement | null> | undefined;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Collapsible data-slot="connection-editor-tier" data-tier={title} defaultOpen={defaultOpen}>
      <CollapsibleTrigger chevron={false} ref={triggerRef} width="full">
        <Row align="center" wrap={true} width="full" gap="field">
          <Text voice="label">{title}</Text>
          {badge === undefined ? null : (
            <Badge tone="info" size="sm">
              {badge}
            </Badge>
          )}
          {/* The kicker is part of the trigger's name, so it reads at the interactive step, muted beside the title. */}
          {kicker === undefined ? null : (
            <Text ink="muted" truncate={true} voice="label">
              {kicker}
            </Text>
          )}
        </Row>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <Stack gap="row" padding="field">
          {children}
        </Stack>
      </CollapsiblePanel>
    </Collapsible>
  );
}

// A fact row's Override or Reset goes away with the change, so focus moves to the row; a switch survives it and keeps focus.
// `value` is what an Override sets; a Reset sets none.
function factEditOf(row: FactRow, value?: unknown): EditOrigin {
  return { factPath: factRowId(row.keys), name: factEditName(row.name, value), returnsFocus: row.edit.kind !== "switch" };
}

/** §5.3a's `declared_overrides_measured` sentence, in its SECOND home. A tier with nothing in it shows NO
 *  badge — a `0` badge is a number you have to read to learn nothing (the mock design §2.4). */
function overrideBadge(count: number): string | undefined {
  return count === 0 ? undefined : `${String(count)} ${count === 1 ? "field" : "fields"} overridden`;
}

/** Diagnostics reads "N set", never "overridden": an Extras row and a transport map are ADDITIONS. */
function setBadge(count: number): string | undefined {
  return count === 0 ? undefined : `${String(count)} set`;
}
