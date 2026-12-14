// Composition seam for the regex SCRIPT LIBRARY (D121-E) + the four portability ops built alongside it (the
// card lift, the card re-embed, and the backup-bundle export/import pair). Built EARLY — before chat —
// because chat's `ChatContext.resolveRegexSources` is one of its products, and the resolve op needs nothing
// but `db`. The SERVICE needs chat's membership guards for the room scope, but those are the standalone
// `requireHost`/`requireParticipant` factories off chat's front door (the world-info compose precedent),
// not the built chat service — so there is no ordering knot.
//
// The ENGINE is composed elsewhere and stays there: `@orb/kit/regex` executes, and the `node:vm` ReDoS
// watchdog (`@orb/server/primitives/regex`) is injected onto ChatContext as `openRegexPass`. This seam wires
// only the DATA the engine runs on (Constitution.md §1 "engine vs data").

import type { DatabaseHandle } from "@orb/db/wiring";
import type { IdSource } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { ChatServiceDeps } from "#domain/chat";
import { createRoomTierForMember, createWiredChatGuards, loadPresentHostUserId } from "#domain/chat";
import { can } from "#domain/guards";
import type { RegexService } from "#domain/regex";
import {
  createExportCardScripts,
  createExportPresetScripts,
  createExportRegexScripts,
  createImportCardScripts,
  createImportGlobalScripts,
  createImportPresetScripts,
  createImportRegexScript,
  createListPresetScriptKeys,
  createPlanPresetScripts,
  createRegexService,
  createRemoveUnattachedScripts,
  createResolveRegexSources,
} from "#domain/regex";
import type { AuditWiring, Logger } from "#foundation/observability";
import { createFindCompileProbe } from "#primitives/regex";
import type { ResolveRegexSources } from "#src/ports/chat.needs.ts";
import type {
  ExportCardScripts,
  ExportPresetScripts,
  ExportRegexScripts,
  ImportCardScripts,
  ImportGlobalScripts,
  ImportPresetScripts,
  ImportRegexScript,
  ListPresetScriptKeys,
  PlanPresetScripts,
  RemoveUnattachedScripts,
} from "#src/ports/regex.ts";
import type { LiveBuses } from "#transport/trpc";
import { minter } from "../contract/minter.ts";
import { createDeleteReachCapture, createEmitRoomRegexChanged, createFanRegexScriptRooms } from "./room-reach.ts";
import { createVisibleRoomsReader } from "./visible-rooms.ts";

/** What the regex seam needs from the composition root. */
export interface RegexComposeDeps {
  readonly logger: Logger;
  readonly emitUserEvent: LiveBuses["user"]["publishUserEvent"];

  readonly idSource: IdSource;
  readonly db: DatabaseHandle;
  readonly now: Clock;
  readonly audit: AuditWiring["log"];
  /** chat's DURABLE-APPEND-FREE live fan — the entity→room bridge's emit surface (the world-info precedent).
   *  Threaded here because regex's chat-arm writes and its library-row switch both have a member-visible
   *  projection in rooms, and `regexChanged` is a per-USER channel that never reaches them. */
  readonly emitChatEventLive: ChatServiceDeps["emitLive"];
}

/** The regex compose product: the service + the four portability ops + the chat-turn resolve op. */
export interface RegexComposeResult {
  readonly regex: RegexService;
  /** Injected onto `ChatContext` — the ONE home of the four-scope junction dereference. */
  readonly resolveRegexSources: ResolveRegexSources;
  /** Injected into the card IMPORT path (the `importLorebook` twin). */
  readonly importCardScripts: ImportCardScripts;
  /** The ST profile import's PRESET-scoped lift (`extensions.regex_scripts` on a chat-completion preset). */
  readonly importPresetScripts: ImportPresetScripts;
  /** The folder dry run's answer for those preset lifts. */
  readonly planPresetScripts: PlanPresetScripts;
  /** A preset import's read of the scripts each owned preset holds, for its identity. */
  readonly listPresetScriptKeys: ListPresetScriptKeys;
  /** A preset export's read of each preset's attached scripts. */
  readonly exportPresetScripts: ExportPresetScripts;
  /** A preset delete's clean-up of the scripts the owner chose that it left attached to nothing. */
  readonly removeUnattachedScripts: RemoveUnattachedScripts;
  /** The ST profile import's GLOBAL lift (`extension_settings.regex` → `global_regex_scripts`). */
  readonly importGlobalScripts: ImportGlobalScripts;
  /** Injected into `ExportContext` — the card RE-EMBED. */
  readonly exportCardScripts: ExportCardScripts;
  /** The backup-bundle descriptor's two halves. */
  readonly exportRegexScripts: ExportRegexScripts;
  readonly importRegexScript: ImportRegexScript;
}

export function buildRegex(deps: RegexComposeDeps): RegexComposeResult {
  const { db, now, audit } = deps;
  const chatGuards = createWiredChatGuards({ db, can });
  const newScriptId = minter(ID_PREFIX.regexScript, deps.idSource);
  const probeFindCompiles = createFindCompileProbe();

  const fanRegexScriptRooms = createFanRegexScriptRooms(db, deps.emitChatEventLive, deps.logger);
  const regex = createRegexService({
    db,
    now,
    newScriptId,
    audit,
    requireChatHost: chatGuards.requireHost,
    requireChatMember: chatGuards.requireParticipant,
    resolveChatHost: (chatId) => loadPresentHostUserId(db, chatId),
    roomTierForMember: createRoomTierForMember({ db }),
    // The SHARED leak-safe reverse-room read — regex's original, promoted to `compose/visible-rooms.ts`
    // when databank and preset became its second and third consumers.
    resolveVisibleRooms: createVisibleRoomsReader(db),
    emitUserEvent: deps.emitUserEvent,
    // Regex owns room-junction reach; chat owns the live fan policy, bound together by the graph seam.
    emitRoomRegexChanged: createEmitRoomRegexChanged(deps.emitChatEventLive),
    fanRegexScriptRooms,
    // The DELETE arm of the same reach: `chat_regex_scripts` CASCADEs with the library row, so the
    // two remove verbs snapshot through this BEFORE their delete and fan the confirmed set after.
    captureRoomReachForDelete: createDeleteReachCapture(db, deps.emitChatEventLive, deps.logger).regex,
    probeFindCompiles,
  });

  const portabilityCtx = { db, now, newScriptId, probeFindCompiles, fanRegexScriptRooms };

  return {
    regex,
    resolveRegexSources: createResolveRegexSources({ db }),
    importCardScripts: createImportCardScripts(portabilityCtx),
    importPresetScripts: createImportPresetScripts(portabilityCtx),
    planPresetScripts: createPlanPresetScripts({ db, probeFindCompiles }),
    listPresetScriptKeys: createListPresetScriptKeys({ db }),
    exportPresetScripts: createExportPresetScripts({ db }),
    removeUnattachedScripts: createRemoveUnattachedScripts({ db, now, audit, emitUserEvent: deps.emitUserEvent }),
    importGlobalScripts: createImportGlobalScripts(portabilityCtx),
    exportCardScripts: createExportCardScripts({ db }),
    exportRegexScripts: createExportRegexScripts({ db }),
    importRegexScript: createImportRegexScript(portabilityCtx),
  };
}
