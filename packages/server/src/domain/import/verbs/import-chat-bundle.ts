// verb: importChatBundle (R6) — ONE orb-native `chats/<handle>/<id>.orb.json` into the owner's library. The
// FIDELITY arm of the chat descriptor; `import-chat-file.ts` keeps the ST jsonl interchange and dispatches to
// this one on the file's own bytes. NEVER throws for a malformed file.
//
// A CHARACTER MUST BE SELECTED — OWNER RULING: *"you shouldn't be able to import a
// transcript without having a character selected."* The characterless-chat arm the review recommended (O-6c)
// is DEAD. This verb therefore REFUSES LOUDLY, with the operator-facing reason naming the handles it looked
// for, when the bundle names no character this account holds. It does not mint a placeholder card (that
// fabricates library canon from a transcript) and it does not land a characterless room.
//
// THE RE-LINK LADDER, all BY NAME because no id survives a cross-box move:
//   • the room's characters — `characterHandles`, then the DIRECTORY handle as the fallback (a file whose seat list
//     was lost still knows where it lived). The first resolvable one is the PRIMARY (the voice a slot naming
//     no speaker falls back to); the rest seat as roster members. An unresolvable handle is simply not seated.
//   • the anchor persona + each user turn's persona — `(ownerId, name)`, the persona domain's own dedup key,
//     so this resolves exactly the row its import verb would have merged onto. A miss degrades to no persona.
//   • the tag overlay — resolve-or-create by name through tag's own by-name attach (D30 per-tagger overlay).
//   • the room background and inline images — by the content hash each carries, onto the owner's own copy of
//     those bytes, since a target that already held them keeps its own asset row.
//   • the memory strikes — span positions through the same remap, the scoped character by the seat map; a strike
//     with an endpoint that did not land is dropped. A strike names a span in every bucket and its character only
//     records which copy was struck, so one whose character did not resolve restores as a shared strike.
//   • the rpg campaign — the carried POSITIONS (`messages[i].variants[j]`) remapped through the
//     `ImportedChatRemap` the chat write op returns. This is the load-bearing step: get it wrong and every
//     snapshot, journal entry and tool-call record anchors to the wrong turn (or to nothing).
//
// IDENTITY: the bundle's file hash, kept as the room's stored key; a room the app wrote carries none, so an
// unchanged one is found by its current export (`heldAsCurrentRoom`, D290).
//
// ORDERING: canon FIRST (it mints the ids everything else re-links against), then the tag overlay and the
// campaign. A failed re-link never un-writes the chat — a restored room missing its labels is strictly better
// than no room, and the outcome still reports `ok`.

import { assetIdSchema } from "@orb/contracts/assets";
import type {
  BulkImportChatInput,
  BulkImportMessageInput,
  ContentSignatures,
  ImportedChatRemap,
  ImportedMemoryStrike,
  OwnedCharacter,
  VariantMetadata,
} from "@orb/contracts/chat";
import type { PortableFile } from "@orb/contracts/portability";
import { CHAT_BUNDLE_SCHEMA_KIND } from "@orb/contracts/portability";
import type { RpgPortableGame } from "@orb/contracts/rpg";
import { themeBackgroundSchema } from "@orb/contracts/theme";
import { relinkContentAssets } from "@orb/kit/content";
import { isPlainObject } from "@orb/kit/guards";
import type { AssetId, CharacterHandle, CharacterId, ChatId, MessageId, MessageVariantId, PersonaId, UserId } from "@orb/kit/ids";
import { sha256Hex } from "#primitives/content-hash";
import type { PortableChat, PortableChatVariant, PortableRpgGame } from "#primitives/serde/chat-bundle";
import { parseChatBundleFile } from "#primitives/serde/chat-bundle";
import { portableParseError } from "#primitives/serde/lib";
import type { CardIdentityHashes, RestoredSeat } from "../contract/identity.ts";
import type { ImportChatFileOutcome } from "../contract/results.ts";
import type { ImportContext, ImportProfileDeps, ImportService } from "../contract/service.ts";
import { requireProfile } from "../guard.ts";
import { findImportedCharacter } from "../substrate/card.ts";
import { carriedHandle, resolveSeat } from "../substrate/handle.ts";
import { foundCharacter, resolveOwnedCharacter } from "../substrate/owned-character.ts";
import { skippedChatRowsOf } from "../substrate/report.ts";

/** The seats a bundle could re-link against, in preference order: its own seat list, then the directory it
 *  sat in, each with the identity of the card exported beside it when the bundle carries one. */
function candidateSeats(bundle: PortableChat, filename: string): readonly RestoredSeat[] {
  const slash = filename.indexOf("/");
  const fromPath = slash === -1 ? [] : [filename.slice(0, slash)];
  const cards = new Map((bundle.seatCards ?? []).map(({ handle, ...hashes }) => [handle, hashes]));
  return [...new Set([...bundle.characterHandles, ...fromPath])].map((handle) => ({ handle, card: cards.get(handle) ?? null }));
}

interface ResolvedCharacterIds {
  /** The room's primary, as the owner-scoped seat lookup resolved it: the dedup keys on this pair. */
  readonly primary: OwnedCharacter;
  /** Every seat, primary FIRST — the shape `BulkImportChatInput.characterIds` expects to be a superset of. */
  readonly seats: readonly CharacterId[];
  readonly idByHandle: ReadonlyMap<string, CharacterId>;
}

/** Resolve the seats against the importer's own library. Null = the owner-ruled refusal case:
 *  nothing this account holds, so there is no character to import the transcript against. */
async function resolveCharacterIds(ctx: ImportContext, candidates: readonly RestoredSeat[]): Promise<ResolvedCharacterIds | null> {
  const findFor = (ownerId: UserId): Parameters<typeof resolveSeat>[1] => ({
    byIdentity: async (hashes: CardIdentityHashes): Promise<CharacterId | null> =>
      (await findImportedCharacter((importHash) => ctx.findByImportHash({ ownerId, importHash }), hashes))?.characterId ?? null,
    byHandle: (handle: CharacterHandle): Promise<CharacterId | null> => ctx.findByHandle({ ownerId, handle }),
  });
  // Resolved in PARALLEL but consumed in the file's declared ORDER: `characterHandles[0]` is the room's
  // primary (the voice a slot naming no speaker falls back to), so the order is load-bearing even though the
  // lookups are independent.
  const resolved = await Promise.all(
    candidates.map(async (seat) => ({
      handle: seat.handle,
      found: await resolveOwnedCharacter(ctx.ownerId, async (ownerId) => foundCharacter(await resolveSeat(seat, findFor(ownerId)))),
    })),
  );
  const idByHandle = new Map<string, CharacterId>();
  const owned: OwnedCharacter[] = [];
  for (const { handle, found } of resolved) {
    if (found !== null) {
      idByHandle.set(handle, found.characterId);
      if (!owned.some((seat) => seat.characterId === found.characterId)) {
        owned.push(found.owned);
      }
    }
  }
  const [primary] = owned;
  return primary === undefined ? null : { primary, seats: owned.map((seat) => seat.characterId), idByHandle };
}

/** The distinct persona names a bundle references (its anchor + every user turn's author). */
function referencedPersonaNames(bundle: PortableChat): readonly string[] {
  const names = bundle.messages.flatMap((m) => (m.personaName === null ? [] : [m.personaName]));
  if (bundle.anchorPersonaName !== null) {
    names.push(bundle.anchorPersonaName);
  }
  return [...new Set(names)];
}

async function resolvePersonas(
  profile: ImportProfileDeps,
  ownerId: ImportContext["ownerId"],
  names: readonly string[],
): Promise<ReadonlyMap<string, PersonaId>> {
  const { findPersonaByName } = profile;
  const resolved = new Map<string, PersonaId>();
  if (findPersonaByName === undefined) {
    return resolved;
  }
  const looked = await Promise.all(names.map(async (name) => ({ name, personaId: await findPersonaByName({ ownerId, name }) })));
  for (const { name, personaId } of looked) {
    if (personaId !== null) {
      resolved.set(name, personaId);
    }
  }
  return resolved;
}

function toMessageInput(
  message: PortableChat["messages"][number],
  characterIds: ResolvedCharacterIds,
  personaIdByName: ReadonlyMap<string, PersonaId>,
): BulkImportMessageInput {
  const speaker = message.speakerHandle === null ? undefined : characterIds.idByHandle.get(message.speakerHandle);
  const personaId = message.personaName === null ? null : (personaIdByName.get(message.personaName) ?? null);
  return {
    role: message.role,
    kind: message.kind,
    createdAt: message.createdAt,
    personaId,
    // Absent ⇒ the run's primary, which is exactly the right degrade for an unresolvable (or synthetic
    // narrator) handle: the `kind: "narrator"` declaration below re-mints the room's own synthetic identity.
    ...(speaker === undefined ? {} : { characterId: speaker }),
    selectedIdx: message.selectedIdx,
    variants: message.variants.map((v) => ({
      idx: v.idx,
      content: v.content,
      model: v.model,
      provider: v.provider,
      tokensIn: v.tokensIn,
      tokensOut: v.tokensOut,
      tokenProvenance: v.tokenProvenance,
      reasoning: v.reasoning,
      ttftMs: v.ttftMs,
      genStartedAt: v.genStartedAt,
      genFinishedAt: v.genFinishedAt,
      variableDelta: v.variableDelta,
      metadata: v.metadata,
      ...(v.usage === undefined ? {} : { usage: v.usage }),
    })),
  };
}

/** The room background the bundle carries when it names an asset, read off the verbatim room blob. */
function carriedAssetBackground(metadata: PortableChat["metadata"]): { readonly raw: Record<string, unknown>; readonly hash: string } | null {
  const raw = metadata?.["background"];
  if (!isPlainObject(raw)) {
    return null;
  }
  const source = themeBackgroundSchema.safeParse(raw);
  return source.success && source.data.kind === "asset" && source.data.assetHash.length > 0 ? { raw, hash: source.data.assetHash } : null;
}

// The replay provenance a variant's metadata carries: a snapshot of the exact content it signs, with its image
// ids. It only replays while that snapshot equals the stored content, so it re-links with the content.
const CONTENT_SIGNATURES_KEY = "contentSignatures" satisfies keyof VariantMetadata;
const PREVIOUS_SNAPSHOT_KEY = "previous" satisfies keyof ContentSignatures;

function relinkSignatureSnapshot(snapshot: unknown, relink: ReadonlyMap<AssetId, AssetId>): unknown {
  if (!isPlainObject(snapshot)) {
    return snapshot;
  }
  const { content, images } = snapshot;
  const previous = snapshot[PREVIOUS_SNAPSHOT_KEY];
  return {
    ...snapshot,
    ...(typeof content === "string" ? { content: relinkContentAssets(content, relink) } : {}),
    ...(Array.isArray(images)
      ? {
          images: images.map((image: unknown) => {
            if (!isPlainObject(image)) {
              return image;
            }
            const id = assetIdSchema.safeParse(image["assetId"]);
            const to = id.success ? relink.get(id.data) : undefined;
            return to === undefined ? image : { ...image, assetId: to };
          }),
        }
      : {}),
    ...(previous === undefined ? {} : { [PREVIOUS_SNAPSHOT_KEY]: relinkSignatureSnapshot(previous, relink) }),
  };
}

/** One carried variant with its inline images, and the signature snapshot of that content, re-linked. */
function relinkVariant(variant: PortableChatVariant, relink: ReadonlyMap<AssetId, AssetId>): PortableChatVariant {
  const signatures = variant.metadata?.[CONTENT_SIGNATURES_KEY];
  return {
    ...variant,
    content: relinkContentAssets(variant.content, relink),
    metadata:
      signatures === undefined || variant.metadata === null
        ? variant.metadata
        : { ...variant.metadata, [CONTENT_SIGNATURES_KEY]: relinkSignatureSnapshot(signatures, relink) },
  };
}

/** The bundle with its room background and inline images pointed at the owner's own assets holding the carried
 *  bytes. A miss keeps the carried id, which resolves when the asset restored under it. */
async function relinkCarriedAssets(profile: ImportProfileDeps, ownerId: ImportContext["ownerId"], bundle: PortableChat): Promise<PortableChat> {
  const find = profile.findOwnedAssetIdsByHash;
  const background = carriedAssetBackground(bundle.metadata);
  const inline = Object.entries(bundle.assetHashes ?? {});
  if (find === undefined || (background === null && inline.length === 0)) {
    return bundle;
  }
  const held = await find(ownerId, [...new Set([...(background === null ? [] : [background.hash]), ...inline.map(([, hash]) => hash)])]);
  const relink = new Map<AssetId, AssetId>();
  for (const [carried, hash] of inline) {
    const id = assetIdSchema.safeParse(carried);
    const to = held.get(hash);
    if (id.success && to !== undefined && to !== id.data) {
      relink.set(id.data, to);
    }
  }
  const backgroundId = background === null ? undefined : held.get(background.hash);
  return {
    ...bundle,
    metadata:
      backgroundId === undefined || background === null ? bundle.metadata : { ...bundle.metadata, background: { ...background.raw, assetId: backgroundId } },
    messages: relink.size === 0 ? bundle.messages : bundle.messages.map((m) => ({ ...m, variants: m.variants.map((v) => relinkVariant(v, relink)) })),
  };
}

/** The memory-backfill gate, the jsonl arm's `classifyChat` rule restated over the orb-native shape:
 *  a chat is a real conversation when it carries a SUBSTANTIVE non-system turn from BOTH sides. "Substantive"
 *  reads the SELECTED variant's text — the row's rendered content — because that is what a transcript says. */
function isRealConversation(bundle: PortableChat): boolean {
  const substantive = bundle.messages.filter((m) => m.role !== "system" && (m.variants[m.selectedIdx]?.content ?? "").trim().length > 0);
  return substantive.some((m) => m.role === "user") && substantive.some((m) => m.role === "assistant");
}

function toChatInput(args: {
  readonly bundle: PortableChat;
  readonly characterIds: ResolvedCharacterIds;
  readonly personaIdByName: ReadonlyMap<string, PersonaId>;
  readonly filename: string;
  readonly importHash: string;
}): BulkImportChatInput {
  const { bundle, characterIds, personaIdByName, filename, importHash } = args;
  return {
    title: bundle.title,
    importedFrom: filename,
    importHash,
    anchorPersonaId: bundle.anchorPersonaName === null ? null : (personaIdByName.get(bundle.anchorPersonaName) ?? null),
    createdAt: bundle.createdAt,
    updatedAt: bundle.updatedAt,
    // Fork lineage does NOT travel: a `parentChatId` edge needs a chat-level remap the delivery core (one
    // `importFile` per file, no cross-file state) cannot express. `parentRef` is the jsonl arm's filename
    // linkage and has no orb-native analogue.
    parentRef: null,
    // The orb-native arm carries the whole `chat_injections` LIST verbatim — the same door the ST arm's
    // converted single note rides through.
    injections: bundle.injections,
    isRealConversation: isRealConversation(bundle),
    messages: bundle.messages.map((m) => toMessageInput(m, characterIds, personaIdByName)),
    ...(bundle.pendingGenerationObservations === undefined ? {} : { pendingGenerationObservations: bundle.pendingGenerationObservations }),
    characterIds: characterIds.seats,
    ...(bundle.metadata === null ? {} : { metadata: bundle.metadata }),
    starred: bundle.starred,
    archived: bundle.archived,
    everShared: bundle.everShared,
    compactSummary: bundle.compactSummary,
    compactedAtSeq: bundle.compactedAtSeq,
    variableValues: bundle.variableValues,
    userMacroValues: bundle.userMacroValues,
  };
}

/** Turn the campaign's carried POSITIONS back into THIS box's ids. The serde already pruned every reference
 *  that does not resolve within the file, so a miss here is a slot or variant deleted from an already-imported
 *  room since its first import. Such a row is dropped or degraded rather than written against the wrong turn:
 *  a silently-misanchored snapshot is worse than a missing one, because it LOOKS like history. */
function remapRpg(game: PortableRpgGame, remap: Extract<ImportedChatRemap, { kind: "aligned" }>, characterIds: ResolvedCharacterIds): RpgPortableGame {
  const messageAt = (i: number | null): MessageId | null => (i === null ? null : (remap.messageIds[i] ?? null));
  const variantAt = (messageIndex: number | null, variantIdx: number | null): MessageVariantId | null =>
    messageIndex === null || variantIdx === null ? null : (remap.variantIds[messageIndex]?.[variantIdx] ?? null);
  return {
    mode: game.mode,
    status: game.status,
    sessionNumber: game.sessionNumber,
    config: game.config,
    createdAt: game.createdAt,
    // A sheet's actor is characterId XOR userId at the db. `characterHandle: null` IS the host-human arm and
    // stays null here (the write op fills `userId` with the importer). A carried handle re-links against the
    // SAME seat map the transcript's speakers resolved through; an unresolvable one degrades to the host arm
    // rather than dropping the sheet, because the sheet's CONTENT (class, level, tracker exceptions) is
    // authored game state that outlives which card happens to be seated.
    sheets: game.sheets.map((sheet) => ({
      characterId: sheet.characterHandle === null ? null : (characterIds.idByHandle.get(sheet.characterHandle) ?? null),
      sheet: sheet.sheet,
    })),
    snapshots: game.snapshots.map((snapshot) => {
      const variantId = variantAt(snapshot.messageIndex, snapshot.variantIdx);
      // The two-arm CHECK: message and variant are present together or absent together, and a TURN row never
      // carries an as-of stamp. A half-resolved anchor collapses to the HAND arm, which is the shape whose
      // STATE is still real game history.
      const messageId = variantId === null ? null : messageAt(snapshot.messageIndex);
      return {
        messageId: variantId === null ? null : messageId,
        variantId: messageId === null ? null : variantId,
        asOfMessageId: messageId === null || variantId === null ? messageAt(snapshot.asOfMessageIndex) : null,
        bookmark: snapshot.bookmark,
        committed: snapshot.committed,
        createdAt: snapshot.createdAt,
        state: snapshot.state,
      };
    }),
    journal: game.journal.flatMap((entry) => {
      const variantId = variantAt(entry.messageIndex, entry.variantIdx);
      // A MODEL entry whose variant did not land is dropped (rpg_journal CASCADEs one for the same reason);
      // a HAND entry (no variantIdx carried) always rides.
      if (entry.variantIdx !== null && variantId === null) {
        return [];
      }
      return [
        {
          type: entry.type,
          label: entry.label,
          title: entry.title,
          content: entry.content,
          variantId,
          sourceMessageId: messageAt(entry.sourceMessageIndex),
          createdAt: entry.createdAt,
        },
      ];
    }),
    turnToolCalls: game.turnToolCalls.flatMap((record) => {
      const messageId = messageAt(record.messageIndex);
      const variantId = variantAt(record.messageIndex, record.variantIdx);
      return messageId === null || variantId === null ? [] : [{ messageId, variantId, calls: record.calls, createdAt: record.createdAt }];
    }),
    checkpoints: game.checkpoints.map((c) => ({ snapshotIndex: c.snapshotIndex, label: c.label, trigger: c.trigger, createdAt: c.createdAt })),
  };
}

/** The carried strikes on this box's ids. A position the remap could not pair drops that strike; a scoped handle
 *  no seat resolved keeps it as a shared strike. */
function remapMemoryStrikes(
  strikes: NonNullable<PortableChat["memoryStrikes"]>,
  remap: Extract<ImportedChatRemap, { kind: "aligned" }>,
  characterIds: ResolvedCharacterIds,
): ImportedMemoryStrike[] {
  return strikes.flatMap((strike): ImportedMemoryStrike[] => {
    const messageStartId = remap.messageIds[strike.startMessageIndex] ?? null;
    const messageEndId = remap.messageIds[strike.endMessageIndex] ?? null;
    // The character only records which copy was struck; an unresolved one keeps the span struck as a shared strike.
    const scopedCharacterId = strike.characterHandle === null ? null : (characterIds.idByHandle.get(strike.characterHandle) ?? null);
    if (messageStartId === null || messageEndId === null) {
      return [];
    }
    return [{ scopedCharacterId, tier: strike.tier, messageStartId, messageEndId, topicAnchor: strike.topicAnchor, createdAt: strike.createdAt }];
  });
}

/** The re-links that ride AFTER the canon write, each isolated: a failing overlay must not un-write a room
 *  that already restored.
 *
 *  Returns the planes this composition could NOT restore, one operator-facing line each. The
 *  ops are OPTIONAL on the ST-only precedent, and an unwired one used to drop its whole plane with no `else`
 *  and nowhere to say so — a bundle carrying an entire rpg campaign answered `{ok:true, created:true}` having
 *  discarded it. The room still imports either way; the loss is now NAMED. */
async function restoreOverlays(args: {
  readonly profile: ImportProfileDeps;
  readonly ownerId: ImportContext["ownerId"];
  readonly bundle: PortableChat;
  readonly remap: ImportedChatRemap;
  readonly characterIds: ResolvedCharacterIds;
}): Promise<readonly string[]> {
  const { profile, ownerId, bundle, remap, characterIds } = args;
  const { attachChatTagByName, importRpgGame } = profile;
  const skipped: string[] = [];
  if (attachChatTagByName === undefined && bundle.tagNames.length > 0) {
    skipped.push(`${bundle.tagNames.length} chat tag(s) not restored (${bundle.tagNames.join(", ")}) — the chat-tag attach is not wired into this composition`);
  }
  if (bundle.rpg !== null && importRpgGame === undefined) {
    skipped.push("the carried RPG campaign was not restored — rpg import is not wired into this composition");
  }
  if (attachChatTagByName !== undefined) {
    // SEQUENTIAL by construction — a promise CHAIN, not an await-in-loop (the `POST /api/import/chat`
    // precedent): resolve-or-create is a read-then-write per label, and two labels folding to the same tag
    // name must not race each other into the `(ownerId, name)` unique index.
    await bundle.tagNames.reduce<Promise<void>>(async (chain, tagName) => {
      await chain;
      await attachChatTagByName({ ownerId, chatId: remap.chatId, tagName });
    }, Promise.resolve());
  }
  if (bundle.rpg !== null && importRpgGame !== undefined) {
    const game = remap.kind === "aligned" ? remapRpg(bundle.rpg, remap, characterIds) : null;
    // An unplaceable campaign is lost only when the room has none to keep, and the op is what knows that. A placeable
    // one comes back unrestored only when the importer no longer hosts the room the file restores into.
    if ((await importRpgGame({ chatId: remap.chatId, hostUserId: ownerId, game })) === "not-restored") {
      skipped.push(
        game === null
          ? "the carried RPG campaign was not re-linked — messages deleted from this room since its first import leave no way to match it to the file's turns"
          : "the carried RPG campaign was not restored — only the room's present host can restore its campaign",
      );
    }
  }
  const strikesLost = await restoreMemoryStrikes(args);
  return strikesLost === null ? skipped : [...skipped, strikesLost];
}

/** The strike overlay. Returns the operator-facing line when the carried strikes could not restore, else null. */
async function restoreMemoryStrikes(args: Parameters<typeof restoreOverlays>[0]): Promise<string | null> {
  const { profile, ownerId, bundle, remap, characterIds } = args;
  const strikes = bundle.memoryStrikes ?? [];
  if (strikes.length === 0) {
    return null;
  }
  if (profile.importMemoryStrikes === undefined) {
    return `${strikes.length} struck memory item(s) not restored — the strike import is not wired into this composition`;
  }
  if (remap.kind !== "aligned") {
    return `${strikes.length} struck memory item(s) not re-linked — messages deleted from this room since its first import leave no way to match them to the file's turns`;
  }
  await profile.importMemoryStrikes({ chatId: remap.chatId, hostUserId: ownerId, strikes: remapMemoryStrikes(strikes, remap, characterIds) });
  return null;
}

export function createImportChatBundle(ctx: ImportContext): ImportService["importChatBundle"] {
  return async ({ filename, bytes }: PortableFile): Promise<ImportChatFileOutcome> => {
    const parsed = parseChatBundleFile(bytes);
    if (!parsed.ok) {
      return { ok: false, error: portableParseError(CHAT_BUNDLE_SCHEMA_KIND, parsed.reason) };
    }
    const bundle = parsed.value;
    const profile = requireProfile(ctx);
    const seats = candidateSeats(bundle, filename);
    const characterIds = await resolveCharacterIds(ctx, seats);
    if (characterIds === null) {
      // THE OWNER-RULED REFUSAL. Named handles, so the operator can create/import the card and
      // re-run rather than guessing which one this room wanted. Only alphabet handles are echoed: the rest
      // are untrusted file text.
      const handles = seats.flatMap((seat) => carriedHandle(seat.handle) ?? []);
      const looked = handles.length === 0 ? "the file names none" : handles.map((h) => `"${h}"`).join(", ");
      return { ok: false, error: `no character on this account matches this chat (${looked}) — import the character first, then the chat` };
    }
    return await writeBundle({ ctx, profile, bundle, characterIds, filename, bytes });
  };
}

/** The room the bundle is, when the app wrote it in this library and it has not changed since (D290), else null. Such a room carries no
 *  stored key, so when the bundle's own key is not held under its primary, the bundle is compared with the current
 *  export of each room the owner hosts that seats the primary and was created when the bundle says. A room changed
 *  since the export does not match, and the bundle lands beside it; no import updates an owned row. */
async function heldAsCurrentRoom(args: {
  readonly profile: ImportProfileDeps;
  readonly ownerId: UserId;
  readonly primary: OwnedCharacter;
  readonly createdAt: number;
  readonly importHash: string;
}): Promise<ChatId | null> {
  const { profile, ownerId, primary, createdAt, importHash } = args;
  if ((await profile.heldChatHashes({ owned: primary, hashes: [importHash] })).has(importHash)) {
    return null;
  }
  for await (const room of profile.exportCurrentChats({ ownerId, characterId: primary.characterId, createdAt })) {
    if (sha256Hex(room.bytes) === importHash) {
      return room.chatId;
    }
  }
  return null;
}

/** The write half, split out so the refusal ladder above reads as one screen of preconditions. */
async function writeBundle(args: {
  readonly ctx: ImportContext;
  readonly profile: ImportProfileDeps;
  readonly bundle: PortableChat;
  readonly characterIds: ResolvedCharacterIds;
  readonly filename: string;
  readonly bytes: Uint8Array;
}): Promise<ImportChatFileOutcome> {
  const { ctx, profile, bundle, characterIds, filename, bytes } = args;
  const importHash = sha256Hex(bytes);
  // A room is named by what the owner calls it now; one deleted since the lookup found it, by the bundle's own title.
  const titleOf = async (chatId: ChatId): Promise<string> => (await profile.ownedChatTitle({ ownerId: ctx.ownerId, chatId })) ?? bundle.title;
  const held = await heldAsCurrentRoom({ profile, ownerId: ctx.ownerId, primary: characterIds.primary, createdAt: bundle.createdAt, importHash });
  if (held !== null) {
    return { ok: true, created: false, title: await titleOf(held), skippedOverlays: [], memoryChatIds: [] };
  }
  const personaIdByName = await resolvePersonas(profile, ctx.ownerId, referencedPersonaNames(bundle));
  const result = await profile.bulkImportChats({
    ownerId: ctx.ownerId,
    characterId: characterIds.primary.characterId,
    chats: [toChatInput({ bundle: await relinkCarriedAssets(profile, ctx.ownerId, bundle), characterIds, personaIdByName, filename, importHash })],
  });
  // The same clause `importChats` runs: a real conversation queues the free index pass, never a memory build.
  if (result.realConversationsWritten.length > 0) {
    await profile.enqueueImportIndex({ ownerId: ctx.ownerId });
  }
  const remap = result.remaps[0];
  if (remap === undefined) {
    // One input must resolve one canonical identity. Treat a lying injected op as a failed import instead of
    // silently declaring success while leaving every carried overlay dark.
    return { ok: false, error: "chat import resolved no canonical identity for the bundle" };
  }
  const skippedOverlays = [
    ...skippedChatRowsOf(result.refusedRows).map((row) => row.reason),
    ...(await restoreOverlays({ profile, ownerId: ctx.ownerId, bundle, remap, characterIds })),
  ];
  return { ok: true, created: result.chatsImported > 0, title: await titleOf(remap.chatId), skippedOverlays, memoryChatIds: result.realConversationsWritten };
}
