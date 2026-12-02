// Bind chat-owned fact readers and action ports, then wire the watcher's detachable event sources.

import type { DomainEvent } from "@orb/contracts/events";
import type { DatabaseHandle } from "@orb/db/wiring";
import type { PubSub } from "@orb/kit/pubsub";
import type { AutomationOps, AutomationService, AutomationWatcherEnv } from "#domain/automation";
import { createChatAutomationReads } from "#domain/chat";
import type { LiveBuses } from "#transport/trpc";

/** The action WRITE ops, pre-bound at `entry/compose` (the automation domain declares only the TYPE —
 *  one-directional flow). Each closes over its owning sibling service; `authorUserId` resolves to a Principal
 *  where the sibling gates on ownership (world-info book owner, imagery caller). */

export interface AutomationActionOpsDeps {
  readonly db: DatabaseHandle;
  /** THE cross-domain viewer-visibility op (chat's `resolveViewerVisibility`) — membership AND the D16 canon
   *  floor as one answer. The plugin fan-out's delivery gate consumes it; automation never re-derives either
   *  half (no membership select of its own, no second clamp home). */
  readonly resolveViewerVisibility: AutomationOps["chat"]["resolveViewerVisibility"];
  /** chat's standalone (out-of-turn) variable write — `ChatComposeResult.applyVariableOps`. */
  readonly applyVariableOps: AutomationOps["chat"]["applyVariableOps"];
  /** the SHARED hand-edit-safe world-info writer (CC-D), resolving the book owner's Principal at compose. */
  readonly upsertEntries: AutomationOps["worldInfo"]["upsertEntries"];
  /** the durable-first unified-inbox delivery (the `automation-notice` member). */
  readonly emitNotification: AutomationOps["notifications"]["emit"];
  /** the `/imagine` engine — `imagery.generatePicture` narrowed to automation's request/result. */
  readonly generatePicture: AutomationOps["imagery"]["generatePicture"];
  /** the `trigger_turn` arm's autonomous chat turn — chat's `requestTurn` bound with
   *  `initiator:"automation"` + the funder resolved from the rule author, narrowed to automation's request/result. */
  readonly requestTurn: AutomationOps["chat"]["requestTurn"];
  /** BG-F — the author's owned background library projected to `(name, source)` pairs (settings read). */
  readonly listBackgroundChoices: AutomationOps["chat"]["listBackgroundChoices"];
  /** BG-F — chat's host-gated `setChatBackground` bound under the author's resolved Principal. */
  readonly setChatBackground: AutomationOps["chat"]["setChatBackground"];
  /** PROSE-1 census 91 — the room HOST's prose overrides for a chat (chat's `resolveChatProse`). */
  readonly resolveChatProse: AutomationOps["chat"]["resolveChatProse"];
  /** The generic quiet-LLM op (the /autobg pick + the `run_analysis` structured pass) — the ONE lane;
   *  `contract/ops.ts` states the variant split. Same signature as the op (a pure passthrough here). */
  readonly summarizeQuiet: AutomationOps["summarizeQuiet"];
  /** D146 — the `run_tool` arm's two seams onto the ONE tool registry: the direct-drive reachability predicate
   *  (the mint gate + the per-fire pause gate) and the invocation itself. Both bound in
   *  `compose/automation-plugin.ts`, where `domain/tool-use` is in scope. */
  readonly isToolDrivableBy: AutomationOps["tools"]["isToolDrivableBy"];
  readonly runTool: AutomationOps["tools"]["runTool"];
  /** 4505 — the buddy's hatch trace writer: every fire row's join to the hatch that wrote the asset. */
  readonly recordHatchFire: AutomationOps["recordHatchFire"];
}

/** Assemble the FULL `AutomationOps`: the chat READ projections (turn origin via chat's own
 *  `loadTurnOrigin`; the remaining canon readers live behind chat's own front door) + the action WRITE ops. */
export function createAutomationOps(deps: AutomationActionOpsDeps): AutomationOps {
  const { db } = deps;
  return {
    chat: {
      ...createChatAutomationReads(db),
      resolveViewerVisibility: deps.resolveViewerVisibility,
      applyVariableOps: deps.applyVariableOps,
      listBackgroundChoices: deps.listBackgroundChoices,
      resolveChatProse: deps.resolveChatProse,
      setChatBackground: deps.setChatBackground,
      requestTurn: deps.requestTurn,
    },
    worldInfo: { upsertEntries: deps.upsertEntries },
    notifications: { emit: deps.emitNotification },
    imagery: { generatePicture: deps.generatePicture },
    tools: { isToolDrivableBy: deps.isToolDrivableBy, runTool: deps.runTool },
    summarizeQuiet: deps.summarizeQuiet,
    recordHatchFire: deps.recordHatchFire,
  };
}

/** Assemble the watcher env from the per-chat firehose + the domain-event bus. */
export function createAutomationWatcherEnv(args: {
  readonly automation: Pick<AutomationService, "handleEvent">;
  readonly supervise: AutomationWatcherEnv["supervise"];
  readonly newOpaqueId: AutomationWatcherEnv["newOpaqueId"];
  readonly chatEvents: Pick<LiveBuses["chat"], "subscribeAllChatEvents">;
  readonly eventBus: PubSub<DomainEvent>;
}): AutomationWatcherEnv {
  return {
    automation: args.automation,
    supervise: args.supervise,
    newOpaqueId: args.newOpaqueId,
    onChatEvent: (handler) => args.chatEvents.subscribeAllChatEvents((entry) => handler(entry.event)),
    onDomainEvent: (handler) => args.eventBus.subscribe(handler),
  };
}
