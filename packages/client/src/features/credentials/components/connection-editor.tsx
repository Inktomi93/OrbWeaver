// Saved providers stay read-only because changing one invalidates credential, URL, model and kind.
// Disclosure tiers keep advanced controls collapsed; layout follows the settings container width.
// Capability and cache readback describe the resolved connection, not upstream acceptance or hits.
// The Purpose tier's background switch is the one control for `allowBackground`; the list row and the Model-roles
// repair show its state and open this editor, so no surface carries a second toggle for the same flag.

import type { DeclaredCapability, DeclaredRoute, DeclaredRouteKey, Task } from "@orb/contracts/inference";
import { carriesOwnServerFeature, foldRouteFeatures, providerDisplayLabel, withOwnRoutes, withSamplerRecord } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { AriaAnnouncer } from "@orb/ui/aria-announcer";
import { Badge } from "@orb/ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Field } from "@orb/ui/field";
import { Container, Row, Stack } from "@orb/ui/layout";
import { Switch } from "@orb/ui/switch";
import { Text } from "@orb/ui/text";
import { useQueryClient } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useDeferredValue, useEffect, useEffectEvent, useRef, useState } from "react";
import { QueryBoundary, useEmbedRefusalToastAfterUnmount, useReindexConfirm, useUpdateConnection } from "#components";
import type { Invalidation, Trpc } from "#data";
import { peekQueryData, QueryErrorState, SkeletonRows, useSuspenseQueries, useSuspenseQuery } from "#data";
import type { FactGroup, FactRow } from "#lib";
import {
  ALLOW_BACKGROUND_SETTING,
  allowBackgroundSwitchName,
  CONNECTIONS_LIST_ADDRESS,
  clearedFieldLine,
  connectionSummary,
  declaredRouteLabel,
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
import { CONNECTION_PROVIDER_FIELD_NAME, droppedEditsNotice, TRANSPORT_SHAPING_NAME } from "../lib/connections-copy.ts";
import {
  API_KEY_FIELD_NAME,
  CONNECTION_EDITOR_TIER_TITLES,
  CONNECTION_NAME_FIELD_NAME,
  CONNECTION_SERVER_URL_FIELD_NAME,
  DECLARED_FACTS_LABEL,
  ENDPOINT_QUIRKS_LABEL,
  guardedEditName,
  STALE_ROUTE_UNDO_LABEL,
  staleRouteRemovedTitle,
} from "../lib/credentials-names.ts";
import { promptCacheChangedCount, showsPromptCache } from "../lib/prompt-cache-model.ts";
import { ClaudeSubscriptionNotice } from "./claude-subscription-notice.tsx";
import { ConnectionAccount } from "./connection-account.tsx";
import { ConnectionBehavedAs } from "./connection-behaved-as.tsx";
import { ModelField, SavedTextField } from "./connection-editor-essential.tsx";
import { factNoteOf, focusFact, landOnFact } from "./connection-editor-fact-note.tsx";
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

/** A guarded edit not yet landed: the fields it writes, and the fact row it came from (`null` for a control above Advanced). */
interface GuardedEdit {
  readonly id: number;
  readonly fields: readonly GuardedField[];
  readonly factPath: string | null;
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
  // Edits dropped because the editor was left say what they were, on which connection, and how to come back to it.
  const reindex = useReindexConfirm({
    droppedNotice: (dropped) => ({
      ...droppedEditsNotice(
        dropped.flatMap((edit) => edit.name ?? []),
        connectionSummary(connection),
      ),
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
  // The guarded edits not yet landed, from their preview to their write's settling. A control that writes a field one of
  // them writes is busy until it lands: a second edit of that field would be judged and written against a row that does
  // not hold the first yet, and would undo it.
  const editIds = useRef(0);
  const [guardedEdits, setGuardedEdits] = useState<readonly GuardedEdit[]>([]);
  const pendingFields = new Set(guardedEdits.flatMap((edit) => edit.fields));
  const busyWith = (...fields: readonly GuardedField[]): boolean => busy || fields.some((field) => pendingFields.has(field));
  // The fact row of the newest edit still pending from one: it says the check where its refusal would land.
  const factEdit = guardedEdits.findLast((edit) => edit.factPath !== null);
  const checking: EditorEmbedderCheck | null = factEdit === undefined ? null : { path: factEdit.factPath };
  // Guarded edits not written (a cancelled confirm, a refused preview, the editor left), by field: a field still holding
  // one's draft goes back to the saved value, and no other field loses what is being typed in it. Both counts only grow,
  // so their sum changes whenever either does.
  const [discards, setDiscards] = useState<Readonly<Partial<Record<GuardedField, number>>>>({});
  const fieldReset = (field: GuardedField): number => failure.refusedWrites + (discards[field] ?? 0);
  const toastRefusalIfClosed = useEmbedRefusalToastAfterUnmount();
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
  const {
    route,
    choices: routeChoices,
    stale: staleRoutes,
    handle: routeHandle,
    declared,
    extras,
    transport,
  } = routeScopeOf(connection, capabilityView.route, pickedRoute, provider);
  const quirkLayers = routeFeatureLayersOf(provider, detected, route);
  // The server offers what some route of the connection can carry; the rows edit one route, so they offer what that
  // route carries, by the resolver's own rule.
  const routeFeatures = foldRouteFeatures(route.api, ...quirkLayers, declared?.features);
  const ownServerFeatures = capabilityView.ownServerFeatures.filter((feature) => carriesOwnServerFeature(feature, { api: route.api, features: routeFeatures }));
  const stored = connection.declared;
  const imageSwitch = imageInputSwitch(capabilityView, declared);
  const busy = update.isPending;
  // The editor takes focus as a whole on arrival: the header's Back is DetailHeader's own, so it has no ref to take it. A
  // door that names a fact or the parameter form has already focused it, and this effect runs after, so it stands down.
  const rootRef = useRef<HTMLDivElement>(null);
  useFocusOnSwap(rootRef, takesArrivalFocus);

  // A patch that can move the user's vector space (an identity field of their embedder, or background work switched back
  // on for it) can rebuild their index, so the server is asked first; any other field is written straight through. A fact
  // row's Override or Reset button goes away with the change, so focus returns to the row, unless the control survives it
  // (a switch), and a write the server checks the embedder for says so where its refusal would land.
  const patch = (part: Parameters<typeof update.mutate>[0]["patch"], factPath: string | null = null, returnsFocus = true, onFailed?: () => void): void => {
    // Returns the write's settling, so a guarded edit made meanwhile asks its preview only once this one has landed.
    const write = (): Promise<void> => {
      const saved = update.mutateAsync({ connectionId, patch: part });
      toastRefusalIfClosed(saved, (refusal) => embedRefusalText(refusal, connection.label));
      // an embedder refusal becomes `embedRefusal` alert state (TopEmbedderNote and the fact note); any other failure is said under its field or on EditorFailureLine, and the hook declares that line, so its errorToast stays silent while the editor is open. Ends if either surface goes.
      return saved
        .then(failure.landed, (error: unknown): void => {
          failure.failed(error, part, factPath);
          onFailed?.();
        })
        .finally((): void => {
          if (returnsFocus) {
            focusFact(factNodes.current, factPath);
          }
        });
    };
    // Whether the connection sits in the owner's vector space is the server's call (the preview reads the real bindings), so
    // every write that can move a space asks it, and a write that moves nothing gets no confirm.
    const fields = guardedFieldsOf(part);
    const [named] = fields;
    if (named === undefined) {
      // The chain already reports its own failure inline; a throw from that reporting must still surface.
      write().catch(surfaceDeferredFailure);
      return;
    }
    editIds.current += 1;
    const id = editIds.current;
    setGuardedEdits((edits) => [...edits, { id, fields, factPath }]);
    const settled = (): void => setGuardedEdits((edits) => edits.filter((edit) => edit.id !== id));
    reindex.guard({ kind: "update", connectionId, patch: part }, (): Promise<void> => write().finally(settled), {
      name: guardedEditName(named, part),
      site: factPath ?? fields.join(),
      discarded: (): void => {
        settled();
        setDiscards((counts) => {
          const next = { ...counts };
          for (const field of fields) {
            next[field] = (counts[field] ?? 0) + 1;
          }
          return next;
        });
      },
      // A fact row's editor closes as the confirm opens, so focus returns to the row itself, not the page and not the
      // row's first button (after a save that is Reset, one key press from undoing what was just saved).
      ...(factPath === null
        ? {}
        : {
            returnFocus: (): boolean => {
              const row = factNodes.current.get(factPath) ?? null;
              row?.focus();
              return row === null;
            },
          }),
    });
  };

  // A switch stays where it was pressed, so it keeps focus; the Override and Reset buttons go away with the change.
  const overrideFact = (row: FactRow, value: unknown): void =>
    patch({ declared: declaredFromRouteView(stored, route, withDeclaredOverride(declared, row, value)) }, factRowId(row.keys), row.edit.kind !== "switch");
  const resetFact = (row: FactRow): void =>
    patch({ declared: declaredFromRouteView(stored, route, withoutDeclaredOverride(declared, row)) }, factRowId(row.keys), row.edit.kind !== "switch");
  const routeField = <ConnectionRouteField busy={busy} choices={routeChoices} onChange={setPickedRoute} route={route} />;
  const factNote = factNoteOf(checking, embedRefusal);
  // A row with one route has no route-only facts to state, so its rows always write for every route.
  const { facts: factDeclared, write: writeFacts } = factScopeOf(stored, route, declared, factScope === "route" && routeChoices.length > 1);
  const overrideCapabilityFact = (row: FactRow, value: unknown): void =>
    patch({ declared: writeFacts(withDeclaredOverride(factDeclared, row, value)) }, factRowId(row.keys), row.edit.kind !== "switch");
  const resetCapabilityFact = (row: FactRow): void =>
    patch({ declared: writeFacts(withoutDeclaredOverride(factDeclared, row)) }, factRowId(row.keys), row.edit.kind !== "switch");
  const capabilityRows = capabilityFactRows(capabilityView, factDeclared, explanation);
  // A removal waits while its notice offers Undo, because the door takes an entry for a route the row lacks only while the
  // stored block holds it, so an entry written away could not be written back. The entry leaves the list at once, which
  // hands focus on (StaleRouteEntries), and is written away when the notice closes without Undo, over the block the cache
  // holds then, less every removal already written, so a later edit and a second removal both stay. A removal still
  // waiting is written at once when the page is hidden or the editor goes, so a closed tab does not bring it back.
  const advancedTrigger = useRef<HTMLButtonElement>(null);
  const queryClient = useQueryClient();
  const [heldStale, setHeldStale] = useState<readonly string[]>([]);
  const writtenAway = useRef<DeclaredRouteKey[]>([]);
  const waiting = useRef<{ readonly route: DeclaredRouteKey; readonly label: string }[]>([]);
  const release = (label: string): void => setHeldStale((held) => held.filter((other) => other !== label));
  // The waiting removals of `of`, or every one, taken off the waiting list so each is written or undone once.
  const takeWaiting = (of?: DeclaredRouteKey): { readonly route: DeclaredRouteKey; readonly label: string }[] => {
    const taken = waiting.current.filter((removal) => of === undefined || removal.route === of);
    waiting.current = waiting.current.filter((removal) => !taken.includes(removal));
    return taken;
  };
  const writeAway = (removals: readonly { readonly route: DeclaredRouteKey; readonly label: string }[]): void => {
    if (removals.length === 0) {
      return;
    }
    writtenAway.current.push(...removals.map((removal) => removal.route));
    const current = peekQueryData(queryClient, trpc.connection.get.queryKey({ connectionId }))?.declared ?? stored;
    const declaredNow = writtenAway.current.reduce<DeclaredCapability | null>((block, away) => withoutRouteEntry(block, away), current);
    patch({ declared: declaredNow }, null, false, (): void => {
      writtenAway.current = writtenAway.current.filter((away) => !removals.some((removal) => removal.route === away));
      for (const removal of removals) {
        release(removal.label);
      }
    });
  };
  const removeStaleRoute = (entry: DeclaredRoute): void => {
    const gone = declaredRouteLabel(entry.route);
    waiting.current.push({ route: entry.route, label: gone });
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
  const shownStale = staleRoutes.filter((entry) => !heldStale.includes(entry.label));

  return (
    // THE NAMED CONTAINER (see the header): every reflow below keys off THIS box, not the viewport.
    <Container name="connection-editor">
      {/* The field errors are not live regions themselves; the first says a refused field out loud, the second that edits
          wait. Both stay mounted and outside the busy subtree, which holds back what is said inside it while it is busy. */}
      <AriaAnnouncer message={failure.announcement} />
      <AriaAnnouncer message={reindex.waiting === 0 ? "" : reindexWaitingText(reindex.waiting)} />
      <Stack aria-busy={reindex.asking} data-slot="connection-editor" focusTarget={true} gap="block" ref={rootRef} tabIndex={-1}>
        <ConnectionEditorHeader label={connection.label} onDone={onDone} />
        <GuardedEditsWaiting count={reindex.waiting} />
        {reindex.dialog}
        <TopEmbedderNote checking={checking} refused={embedRefusal} />
        <EditorFailureLine key={failure.lineKey} line={failure.line} onBack={onDone} />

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
              api={connection.api}
              busy={busyWith("declared", "api")}
              declared={stored}
              behavedAs={behavedAs}
              onPatch={patch}
              provider={provider}
              register={registerFact}
            />
            <ConnectionProtocolPin
              api={connection.api}
              busy={busyWith("api")}
              declared={stored}
              onChange={(next): void => patch({ api: next })}
              provider={provider}
            />
            {connection.baseUrl === null ? (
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
                resetKey={fieldReset("baseUrl")}
                value={connection.baseUrl}
              />
            )}
            {isClaudeSubscription(provider) ? <ClaudeSubscriptionNotice /> : null}
            <ModelField
              busy={busyWith("model")}
              connectionId={connectionId}
              error={failure.fieldLine("model")}
              kind={inferredKindOf(connection.tasks)}
              listOwner={hostLabel(connection.baseUrl, providerLabel)}
              model={connection.model}
              modelCheck={connection.modelCheck}
              // A same-model commit is the list answer's check correction: it writes the check alone, so a rebuild preview
              // judges only the fields that changed.
              onCommit={(next, check): void => patch(next === connection.model ? { modelCheck: check } : { model: next, modelCheck: check })}
              provider={provider}
              resetKey={fieldReset("model")}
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
                ...capabilityView.warnings.map((warning) => purposeWarningNote(capabilityView.capability.kind, warning)),
              ]}
            />
            {imageSwitch === undefined ? null : (
              <ConnectionImageSwitch
                answer={imageSwitch}
                checked={imageSwitch.on}
                disabled={busyWith("declared")}
                onCheckedChange={(checked): void =>
                  patch({ declared: declaredFromRouteView(stored, route, withImageInput(declared, imageSwitch, checked)) }, factRowId(imageSwitch.row.keys))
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
                aria-busy={pendingFields.has("allowBackground")}
                aria-label={allowBackgroundSwitchName(connection)}
                checked={connection.allowBackground}
                className="shrink-0"
                disabled={busy && !pendingFields.has("allowBackground")}
                readOnly={pendingFields.has("allowBackground")}
                onCheckedChange={(checked): void => patch({ allowBackground: checked })}
              />
            </Row>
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
            {connection.baseUrl === null ? null : (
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
      </Stack>
    </Container>
  );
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

/** §5.3a's `declared_overrides_measured` sentence, in its SECOND home. A tier with nothing in it shows NO
 *  badge — a `0` badge is a number you have to read to learn nothing (the mock design §2.4). */
function overrideBadge(count: number): string | undefined {
  return count === 0 ? undefined : `${String(count)} ${count === 1 ? "field" : "fields"} overridden`;
}

/** Diagnostics reads "N set", never "overridden": an Extras row and a transport map are ADDITIONS. */
function setBadge(count: number): string | undefined {
  return count === 0 ? undefined : `${String(count)} set`;
}
