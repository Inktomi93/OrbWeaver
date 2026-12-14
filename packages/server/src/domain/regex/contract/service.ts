// domain/regex/contract/service — typed API surface: RegexContext (DI bundle) + RegexService (verb
// interface). The regex SCRIPT LIBRARY (D121-E): owner-authored find/replace scripts, attached at
// global/character/preset/chat scopes for the chat turn's host-tier resolver to union. Every owner-scoped
// verb gates on principal.userId (ownership is the gate).
//
// The chat scope is membership-scoped (D18 — no chats.ownerId); its guards (requireChatHost/Member) arrive
// as injected ops from chat's own guards, wired at the composition root (the world-info shape).

import type { PortableFile } from "@orb/contracts/portability";
import type { BulkAxesResult, BulkResult, ImportScriptFileResult, RegexScriptRow, RegexScriptUsage } from "@orb/contracts/regex";
import type { Db } from "@orb/db";
import type { ChatId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AuditWiring } from "#foundation/observability";
import type { EmitUserEvent } from "#src/ports/character.needs.ts";
import type { ResolveVisibleRoomsOp } from "#src/ports/chat.needs.ts";
import type { CaptureRegexRoomReachOp, RequireHostOp, ResolveChatHostOp, RoomTierForMemberOp } from "#src/ports/regex.needs.ts";
import type { RequireParticipantOp } from "#src/ports/tag.needs.ts";
import type {
  ApplyScopeOrderParams,
  AttachGlobalParams,
  AttachToCharacterParams,
  AttachToChatParams,
  AttachToPresetParams,
  BulkRemoveScriptsParams,
  BulkSetScriptsAxesParams,
  BulkSetScriptsEnabledParams,
  BulkSetScriptsGlobalParams,
  CreateScriptParams,
  DetachFromCharacterParams,
  DetachFromChatParams,
  DetachFromPresetParams,
  DetachGlobalParams,
  DuplicateScriptParams,
  ExportScriptParams,
  ImportScriptFileParams,
  ListForCharacterParams,
  ListForChatParams,
  ListForPresetParams,
  ListGlobalParams,
  ListScriptsParams,
  ListScriptUsageParams,
  RemoveScriptParams,
  UpdateScriptParams,
} from "./params.ts";
import type { RegexPortabilityContext } from "./portability.ts";

/** DI bundle every regex verb closes over. Chat-scope guards are injected from chat itself. */
export interface RegexContext {
  readonly db: Db;
  readonly now: Clock;
  readonly newScriptId: RegexPortabilityContext["newScriptId"];
  readonly audit: AuditWiring["log"];
  readonly requireChatHost: RequireHostOp;
  readonly requireChatMember: RequireParticipantOp;
  /** The room's present host: the owner a chat-attached script must have for the room to apply it (D64). */
  readonly resolveChatHost: ResolveChatHostOp;
  /** Chat's narrowing of the host's room-tier rows for a non-host member (`listForChat`). */
  readonly roomTierForMember: RoomTierForMemberOp;
  /** The REVERSE-roster room filter (`listScriptUsage`) — chat's answer to "of these rooms, which may this
   *  caller see, and what are they called". Injected for the same reason the guards are: D18 rooms scope on
   *  `chat_participants`, and regex reads neither the roster nor `chats`. The TYPE is chat's (shared with
   *  databank + preset); the runtime is `entry/compose/visible-rooms.ts`. */
  readonly resolveVisibleRooms: ResolveVisibleRoomsOp;
  /** Live-freshness invalidation. O-7 arm (a): the library is a low-churn owner surface, so ONE
   *  `regexChanged` user event carries every mutation; FK CASCADE + the D50 no-deletion-events discipline
   *  carry the rest. There are no per-entity bus events. */
  readonly emitUserEvent: EmitUserEvent;
  /** The ROOM plane's fan for the room's OWN tier. `regexChanged` (above) is a per-USER channel, so
   *  a host's `attachToChat`/`detachFromChat`/chat-arm `applyScopeOrder` repainted the host's devices and
   *  left every other member of that room reading a stale rack until they reloaded. The verb already holds
   *  the `chatId`, so this is a direct emit and not a reach lookup. Live-only, non-durable, never rejects —
   *  regex touches no bus itself (the `requireChatHost` posture: chat's plane, injected). */
  readonly emitRoomRegexChanged: (chatId: ChatId) => void;
  /** The other half — the LIBRARY-ROW fan. A row's `enabled` (the Regex section's row switch, which is
   *  off-EVERYWHERE by design), its name or its axes are member-visible in every room that reads it through a
   *  tier: its own junction, a seated character's, or the host's global and preset tiers. Those rooms are not
   *  knowable from the verb's arguments, so regex persistence reads them; chat's injected refresh policy
   *  isolates failures so the lookup cannot fault the committed write. */
  readonly fanRegexScriptRooms: RegexPortabilityContext["fanRegexScriptRooms"];
  /** The DELETE half of the same reach. `chat_regex_scripts` CASCADEs with the library row, so
   *  `fanRegexScriptRooms` after a delete resolves ∅ and every OTHER member of the room keeps reading a rack
   *  that still lists the gone script. Call this BEFORE the delete to snapshot the reach, then call the
   *  returned thunk with the ids the delete really removed. Error-isolated: it can never fault the delete. */
  readonly captureRoomReachForDelete: CaptureRegexRoomReachOp;
  /** The write door's find-pattern compile check (D53), run before any verb stores a pattern. */
  readonly probeFindCompiles: RegexPortabilityContext["probeFindCompiles"];
}

export interface RegexService {
  /** The caller's library, newest first. */
  readonly countScripts: (params: ListScriptsParams) => Promise<number>;
  readonly listScripts: (params: ListScriptsParams) => Promise<RegexScriptRow[]>;
  readonly createScript: (params: CreateScriptParams) => Promise<RegexScriptRow>;
  readonly updateScript: (params: UpdateScriptParams) => Promise<RegexScriptRow>;
  /** DB CASCADE clears every junction row. */
  readonly removeScript: (params: RemoveScriptParams) => Promise<void>;
  /** Copies a script into a fresh "<name> (copy)" row, unattached at every scope. */
  readonly duplicateScript: (params: DuplicateScriptParams) => Promise<RegexScriptRow>;
  /** The REVERSE rosters — which presets/characters/rooms attach ONE owned script (the library context
   *  pane's "where does this already run"). Owner-gated on the script; rooms membership-scoped (D18). */
  readonly listScriptUsage: (params: ListScriptUsageParams) => Promise<RegexScriptUsage>;

  /** The BULK arm (REGX2 — the library's multi-select bar). Each takes an id LIST, gates every id on the
   *  caller's ownership, writes ONCE, audits ONCE with the count, and emits ONE `regexChanged`. Foreign /
   *  already-gone ids fall out silently and the `affected` count is the honest answer. */
  readonly bulkSetScriptsEnabled: (params: BulkSetScriptsEnabledParams) => Promise<BulkResult>;
  /** Attaching APPENDS the block at the end of the global tier in the caller's order — a bulk make-global
   *  never renumbers the run order the owner already authored in the context pane. */
  readonly bulkSetScriptsGlobal: (params: BulkSetScriptsGlobalParams) => Promise<BulkResult>;
  /** REPLACE both axes of every named owned script, per row in one batch. A row moved to the save pass loses its
   *  depth and author scope, which apply only on display or in the prompt, and is named in `cleared`. */
  readonly bulkSetScriptsAxes: (params: BulkSetScriptsAxesParams) => Promise<BulkAxesResult>;
  readonly bulkRemoveScripts: (params: BulkRemoveScriptsParams) => Promise<BulkResult>;
  /** The owner's scripts attached nowhere: no global, character, preset or room attachment. */
  readonly listUnattachedScripts: (params: ListScriptsParams) => Promise<RegexScriptRow[]>;
  /** Delete the named scripts that are attached nowhere; a named script some scope uses is kept and not counted. */
  readonly removeUnattachedScripts: (params: BulkRemoveScriptsParams) => Promise<BulkResult>;

  /** The two SINGLE-ENTITY DOORS (REGX2 · D121-D `band=Import · kebab=Export`). Both are THIN ARMS over the
   *  backup bundle's own verbs — `exportScript` shares the descriptor's file projection, `importScriptFile`
   *  IS the descriptor's per-file import — so a shared script and a restored one can never diverge, and the
   *  family can never grow a second serialization path. Export answers `null` for a foreign/absent id. */
  readonly exportScript: (params: ExportScriptParams) => Promise<PortableFile | null>;
  /** Throws `DomainOperationError("regex_script_unparseable", …)` with the serde's own reason for a file this
   *  build cannot read — the refusal reaches the user as words, never as "invalid file". */
  readonly importScriptFile: (params: ImportScriptFileParams) => Promise<ImportScriptFileResult>;

  /** Marks a script global (runs in every chat the owner hosts). Gate is plain script ownership. */
  readonly attachGlobal: (params: AttachGlobalParams) => Promise<void>;
  readonly detachGlobal: (params: DetachGlobalParams) => Promise<void>;
  readonly listGlobal: (params: ListGlobalParams) => Promise<RegexScriptRow[]>;

  readonly attachToCharacter: (params: AttachToCharacterParams) => Promise<void>;
  readonly detachFromCharacter: (params: DetachFromCharacterParams) => Promise<void>;
  readonly listForCharacter: (params: ListForCharacterParams) => Promise<RegexScriptRow[]>;

  readonly attachToPreset: (params: AttachToPresetParams) => Promise<void>;
  readonly detachFromPreset: (params: DetachFromPresetParams) => Promise<void>;
  readonly listForPreset: (params: ListForPresetParams) => Promise<RegexScriptRow[]>;
  /** The scripts an owned preset alone uses: attached to it and to no other scope, the global tier included. */
  readonly listPresetOnlyScripts: (params: ListForPresetParams) => Promise<RegexScriptRow[]>;

  /** Host authority — a room-wide text transform is a one-shot jailbreak surface (the `chat_books` rule). */
  readonly attachToChat: (params: AttachToChatParams) => Promise<void>;
  readonly detachFromChat: (params: DetachFromChatParams) => Promise<void>;
  /** Member-read: the room's attached scripts the present host owns, the set a turn applies (D64). */
  readonly listForChat: (params: ListForChatParams) => Promise<RegexScriptRow[]>;

  /** Rewrite one scope's execution order (position 0 runs first). Authority is that scope's own gate. */
  readonly applyScopeOrder: (params: ApplyScopeOrderParams) => Promise<void>;
}
