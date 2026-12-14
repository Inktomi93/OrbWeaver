// Composition seam for world-info + the import ports built alongside it (the live card-import lorebook writer,
// the carried-book re-linker, and the bulk chat/persona importers) + the OWNER-principal resolver the automation
// / plugin / portability blocks thread. Built AFTER chat — world-info's chat scope injects chat's membership
// guards + the chat bus emit. Owns no business logic.
//
// The `resolveOwnerPrincipal` minted here is a DELIBERATELY SEPARATE resolver from the keystone's
// `resolveHostPrincipal` (both are `createHostPrincipalResolver(sessions)`): the host resolver serves chat's own
// role-sensitive ops; the owner resolver serves the automation/plugin/portability author-ownership gates. Two
// distinct call sites, kept distinct.

import type { BulkImportChatsOp } from "@orb/contracts/chat";
import type { EmitDomainEvent } from "@orb/contracts/events";
import type { ResolveHostPrincipalOp } from "@orb/contracts/identity";
import type { BulkImportPersonas } from "@orb/contracts/persona";
import type { ImportWorldInfoPort } from "@orb/contracts/world-info";
import type { DatabaseHandle } from "@orb/db/wiring";
import type { IdSource } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AssetsService } from "#domain/assets";
import type { CharacterService } from "#domain/character";
import type { ChatServiceDeps } from "#domain/chat";
import { createBulkImportChats, createPermitsRoomHost, createReadInheritedChatBooks, createWiredChatGuards, loadPresentHostUserId } from "#domain/chat";
import { can } from "#domain/guards";
import { createBulkImportPersonas } from "#domain/persona";
import type { SessionsService } from "#domain/sessions";
import { createResolveUserEnabled } from "#domain/sessions";
import { createSpendBatchWiring } from "#domain/spend";
import type { WorldInfoService } from "#domain/world-info";
import { createBulkImportLorebook, createHasPrimaryBook, createLinkCarriedBooks, createWorldInfoService } from "#domain/world-info";
import type { AuditWiring, Logger } from "#foundation/observability";
import type { LiveBuses } from "#transport/trpc";
import { createHostPrincipalResolver } from "../auth/index.ts";
import { minter } from "../contract/minter.ts";
import type { ChatComposeResult } from "./chat.ts";
import { createChatOwnerReads } from "./chat-owner-reads.ts";
import { createDeleteReachCapture } from "./room-reach.ts";

/** What the world-info seam needs from the composition root. */
export interface WorldInfoComposeDeps {
  readonly logger: Logger;
  readonly emitUserEvent: LiveBuses["user"]["publishUserEvent"];

  readonly idSource: IdSource;
  readonly db: DatabaseHandle;
  readonly now: Clock;
  readonly audit: AuditWiring["log"];
  readonly sessions: SessionsService;
  /** chat's bus durable-first emit — world-info publishes WI events onto it. */
  readonly emitChatBusEvent: ChatComposeResult["emitBusEvent"];
  /** The in-process domain-event emit. World-info's CONTENT writes raise `world-info.updated`, which the
   *  entity→room reach engine (`room-reach.ts`, subscribed at the search-discovery seam) fans to every room
   *  whose assembly pool reads the book. Distinct plane from both `emitChatBusEvent` (one chat's ATTACHMENT
   *  view) and `deps.emitUserEvent` (the owner's own library list). */
  readonly emitDomainEvent: EmitDomainEvent;
  /** chat's DURABLE-APPEND-FREE live fan (design §3.4) — the entity→room bridge's emit surface. Threaded here
   *  so `removeBook`'s PRE-WRITE reach capture (§3.6 residual) can fan `roomEntityChanged` to the rooms whose
   *  assembly pool read the deleted book, snapshotted before the CASCADE tore the junctions down. */
  readonly emitChatEventLive: ChatServiceDeps["emitLive"];
  readonly assets: Pick<AssetsService, "resolveOwnedAssetRefs">;
  /** character's find-or-mint of a room's synthetic `__group__<chatId>` narrator identity — the SAME op
   *  chat's turn verb runs for a live `output:"narrator"` round. The bulk-import write needs it so an
   *  imported narrator slot is authored by the identical row (chat never imports domain/character). */
  readonly character: Pick<CharacterService, "mintSyntheticGroupCharacter" | "getCard">;
}

/** The world-info compose product: the service + the import ports + the bulk importers + the owner resolver. */
export interface WorldInfoComposeResult {
  readonly worldInfo: WorldInfoService;
  readonly importWorldInfo: ImportWorldInfoPort;
  readonly bulkImportChats: BulkImportChatsOp;
  readonly bulkImportPersonas: BulkImportPersonas;
  readonly resolveOwnerPrincipal: ResolveHostPrincipalOp;
}

export function buildWorldInfo(deps: WorldInfoComposeDeps): WorldInfoComposeResult {
  const { db, now, audit, assets } = deps;
  const chatGuards = createWiredChatGuards({ db, can });
  const resolvePrincipal = createHostPrincipalResolver(deps.sessions);

  const worldInfo = createWorldInfoService({
    db,
    now,
    newBookId: minter(ID_PREFIX.worldBook, deps.idSource),
    newEntryId: minter(ID_PREFIX.worldEntry, deps.idSource),
    audit,
    requireChatHost: chatGuards.requireHost,
    requireChatMember: chatGuards.requireParticipant,
    resolveChatHost: (chatId) => loadPresentHostUserId(db, chatId),
    readInheritedChatBooks: createReadInheritedChatBooks({
      db,
      ownerReads: createChatOwnerReads(db),
      can,
      getCard: async ({ ownerId, characterId }) => deps.character.getCard({ principal: await resolvePrincipal(ownerId), characterId }),
      resolveUserEnabled: createResolveUserEnabled(deps.sessions),
    }),
    emitWiEvent: deps.emitChatBusEvent,
    emitUserEvent: deps.emitUserEvent,
    emit: deps.emitDomainEvent,
    // The DELETE residual (§3.6): `removeBook` snapshots the book's rooms through this BEFORE the delete
    // CASCADEs its four scope junctions, then fans the captured set — a post-write reach would see ∅.
    captureRoomReachForDelete: createDeleteReachCapture(db, deps.emitChatEventLive, deps.logger)["world-info"],
  });

  // Wired here so the live card-import path actually writes an imported card's embedded character_book.
  const importWorldInfo: ImportWorldInfoPort = {
    importLorebook: createBulkImportLorebook({
      db,
      now,
      newBookId: minter(ID_PREFIX.worldBook, deps.idSource),
      newEntryId: minter(ID_PREFIX.worldEntry, deps.idSource),
    }),
    // The seat oracle the card-import verb asks BEFORE the write above — it travels with it so no
    // composition can write the embedded book without being able to check whether that would replace a book
    // the owner has since edited.
    hasPrimaryBook: createHasPrimaryBook({ db }),
    // re-link a portable card's carried attached-book references (owned-source gated); the
    // persistence-factory twin of the duplicate carry, db + clock only.
    linkCarriedBooks: createLinkCarriedBooks({ db }),
  };

  const bulkImportChats = createBulkImportChats({
    db,
    ownerReads: createChatOwnerReads(db),
    bumpStatsCanonVersion: createSpendBatchWiring(deps.idSource).bumpStatsCanonVersion,
    now,
    newChatId: minter(ID_PREFIX.chat, deps.idSource),
    newChatTurnId: minter(ID_PREFIX.chatTurn, deps.idSource),
    newMessageId: minter(ID_PREFIX.message, deps.idSource),
    newMessageVariantId: minter(ID_PREFIX.messageVariant, deps.idSource),
    newMessageAssetId: minter(ID_PREFIX.messageAsset, deps.idSource),
    newParticipantId: minter(ID_PREFIX.chatParticipant, deps.idSource),
    // The ST `note_prompt` lands as a chat injection (the retired room author's-note twin's surviving door).
    newChatInjectionId: minter(ID_PREFIX.chatInjection, deps.idSource),
    // The bundle's assets entity imports first, so a bundled inline attachment exists by the time chats
    // import; this filters an imported message's asset refs to the ones that landed.
    filterExistingAssetIds: async (ownerId, assetIds) => (await assets.resolveOwnedAssetRefs(ownerId, assetIds)).map((r) => r.assetId),
    mintSyntheticGroupCharacter: deps.character.mintSyntheticGroupCharacter,
    permitsRoomHost: createPermitsRoomHost({ db, can }),
  });
  const bulkImportPersonas = createBulkImportPersonas({
    db,
    now,
    newPersonaId: minter(ID_PREFIX.persona, deps.idSource),
  });
  const resolveOwnerPrincipal = createHostPrincipalResolver(deps.sessions);

  return { worldInfo, importWorldInfo, bulkImportChats, bulkImportPersonas, resolveOwnerPrincipal };
}
