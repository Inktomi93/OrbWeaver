/**
 * Branded entity IDs — nominal types over `string`. Without brands, nothing stops passing a
 * `characterId` where a `chatId` is expected. Mint a TypeID: {@link mintTypeId}`(ID_PREFIX.chat)`.
 * Cross an untyped boundary: {@link castId}`<CharacterId>(raw)`. At the tRPC boundary:
 * {@link typeIdSchema}`(ID_PREFIX.persona)` (prefix-validating) or {@link brandedId}`("UserId")`.
 */

import { fromString, getType, toUUID, typeidUnboxed } from "typeid-js";
import { z } from "zod";

declare const brand: unique symbol;
/** The SECOND phantom key, carried only by {@link VerifiedUserId} — see its doc for why it cannot reuse
 *  `brand` (two disjoint literals on one key reduce the intersection to `never`). */
declare const sessionVerified: unique symbol;
/** The phantom key carried only by {@link AdmittedFunder}, distinct for the same reason as `sessionVerified`. */
declare const funderAdmitted: unique symbol;
/** The phantom key carried only by {@link ConsentingHostId}, distinct for the same reason as `sessionVerified`. */
declare const hostConsented: unique symbol;
/** The phantom key carried only by {@link HostOwnedAssetId}, distinct for the same reason as `sessionVerified`. */
declare const hostOwned: unique symbol;

/** A `string` tagged with a phantom `B` marker (erased at runtime). */
export type Branded<B extends string> = string & { readonly [brand]: B };

/** A text lookup accepts a raw key or an id of its own family. The result still requires admission at the lookup boundary. */
export type LookupText<Id extends Branded<string>> = string & { readonly [brand]?: Id[typeof brand] };

// The compile-time brand reuses this file's `Branded<…>` phantom, not typeid-js's own object brand —
// an object-shaped brand trips biome's `noBaseToString` on `${id}` template interpolation.
export type TypeIdOf<P extends string> = Branded<P>;

/** An untyped ID generator at the mint boundary; injected answers are prefix-validated before branding. */
export type RawIdGenerator = (prefix: string) => string;

/** Business identity inputs, kept separate from session tokens and cryptographic entropy. */
export interface IdSource {
  readonly typeId: <P extends TypeIdPrefix>(prefix: P) => TypeIdOf<P>;
  readonly userId: () => UserId;
  readonly rpgQuestId: () => RpgQuestId;
  readonly unprefixed: () => string;
  /** A bare UUID string for a persisted plain-string id whose stored shape is a UUID, never a TypeID. */
  readonly uuid: () => string;
}

/** The TypeID prefix for each entity. TypeID prefixes must be lowercase `[a-z_]` — multi-word
 *  entities use snake_case, not the camelCase key; a camelCase prefix throws `InvalidPrefixError`. */
export const ID_PREFIX = {
  persona: "persona",
  chat: "chat",
  message: "message",
  messageAsset: "message_asset",
  character: "character",
  characterSnapshot: "character_snapshot",
  tag: "tag",
  worldBook: "world_book",
  worldEntry: "world_entry",
  regexScript: "regex_script",
  // A named list in the owner's Word lists library (D358).
  wordList: "word_list",
  preset: "preset",
  theme: "theme",
  asset: "asset",
  messageVariant: "message_variant",
  // B6/MR0 — one reactor's one emoji on one variant (`message_reactions`). Keyed to the VARIANT, not the
  // slot: a segment index is only meaningful against one swipe's rendered content (MA-2 §2, Open-Q A ruled
  // variant-level), and a fresh swipe legitimately starts with an empty reaction set.
  messageReaction: "message_reaction",
  chatEvent: "chat_event",
  sessionEntry: "session_entry",
  chatInjection: "chat_injection",
  chatMemoryStrike: "chat_memory_strike",
  chatParticipant: "chat_participant",
  chatInvite: "chat_invite",
  pendingTurn: "pending_turn",
  // EPHEMERAL — the per-turn identity minted once at `executeTurn` (never persisted, no table). Threads the
  // tool-exec frame ↔ the turn-end hooks so a turn-scoped consumer (rpg's staging accumulator) correlates
  // mid-turn tool writes to its commit/abort flush under lock-free concurrency.
  chatTurn: "chat_turn",
  // EPHEMERAL — one provider generation's identity, minted at the backend that composes it (never persisted, no table).
  // A wire capture's per-turn budget counts sends by it, so a test seeds it through the injected id source.
  inferenceTurn: "inference_turn",
  characterEmbedding: "character_embedding",
  embeddingCall: "embedding_call",
  embeddingInvocation: "embedding_invocation",
  chatDigest: "chat_digest",
  chatSegment: "chat_segment",
  themeCluster: "theme_cluster",
  duplicateCharacterPair: "duplicate_character_pair",
  duplicateChatPair: "duplicate_chat_pair",
  characterKeywordProfile: "character_keyword_profile",
  keywordCooccurrence: "keyword_cooccurrence",
  workload: "workload",
  workloadSchedule: "workload_schedule",
  auditLog: "audit_log",
  session: "session",
  userCredential: "user_credential",
  // A user's CONNECTION row (`user_connections`): provider + credential + model + declared overrides — the
  // unit every per-task binding references by id (@orb/contracts/inference §5.3). `provider_rows` has NO
  // TypeID: the registry id (`openrouter`, `plugin:<name>/<id>`) with its definition hash IS its natural key.
  userConnection: "user_connection",
  // One actor's (user / automation rule / plugin grant) pick of a connection for ONE routable task
  // (`connection_bindings`) — an FK junction row, never a JSON id-array (D61-B6).
  connectionBinding: "connection_binding",
  imageEmbedding: "image_embedding",
  characterStat: "character_stat",
  dailyStat: "daily_stat",
  modelStat: "model_stat",
  // One priced model call with no canon row of its own (`spend_ledger`) — the canon the stats rebuild re-derives that spend from.
  spendLedger: "spend_ledger",
  notification: "notification",
  imageryGeneration: "imagery_generation",
  // One image-provider call: every picture a fanned-out call returns carries the same id (no table of its own).
  imageryCall: "imagery_call",
  galleryItem: "gallery_item",
  // `global_variables` deliberately has NO TypeID — the natural key (ownerId, key) IS the identity.
  automationRule: "automation_rule",
  automationRuleCreation: "automation_rule_creation",
  automationFire: "automation_fire",
  // EPHEMERAL — the S4 suggest/confirm pending ask (RULED F1: an in-RAM
  // map with a TTL, never a table; a respawn wipes them by design). It needs an id because it crosses the
  // wire twice — out on the automation bus, back in on `confirmSuggestion` — and a claim is an ID MATCH.
  automationSuggestion: "automation_suggestion",
  document: "document",
  documentChunk: "document_chunk",
  // The installed-plugin registry row (D46). `plugin_kv` has NO TypeID — its identity is the composite
  // PK (pluginId, key).
  plugin: "plugin",
  // A saved party template (`roster_presets`, D61 B6) — the owner's named cast dropped into rooms via
  // `applyToChat`. Members ride the `(presetId, characterId)` junction PK, so no member TypeID exists.
  rosterPreset: "roster_preset",
  // Card-refinery pipeline rows (refinery R0).
  refinerySession: "refinery_session",
  refineryRun: "refinery_run",
  // A user-authored custom payload schema (refinery R3 / SF0).
  refinerySchema: "refinery_schema",
  // RPG lite substrate. Quest ids are PLAIN strings minted inside the snapshot
  // blob (no table, no FK — a TypeID brand buys nothing there; the objective-id precedent), so no
  // `rpgQuest` prefix. Full ADDS its own prefixes (npc/clock/map/session/encounter/scene/pendingCheck).
  rpgGame: "rpg_game",
  rpgSnapshot: "rpg_snapshot",
  rpgSheet: "rpg_sheet",
  rpgJournal: "rpg_journal",
  rpgCheckpoint: "rpg_checkpoint",
  rpgTurnToolCalls: "rpg_turn_tool_calls",
  buddySnapshot: "buddy_snapshot",
  buddyBranch: "buddy_branch",
  buddyBuildLog: "buddy_build_log",
  buddyDraft: "buddy_draft",
  buddyMemory: "buddy_memory",
} as const;

// --- Identity / auth ---------------------------------------------------------
export type UserId = Branded<"UserId">;
/**
 * A `UserId` THE SESSION VERIFIED — the viewer id as it came back from `sessions.me`, never one derived
 * from anything the browser can write.
 *
 * Why a second brand rather than a comment: `packages/client/src/state/durable-local.ts` decides whether a
 * durable-local namespace stays live by comparing an incoming id against a BROWSER-WRITABLE boot hint
 * (`orb:active-user`). That module's whole security property — a forged hint can choose which namespace to
 * MINT on but can never keep another identity's namespace live — rests on `bindDurableLocalToUser` being
 * handed the session-verified id, and the module cannot tell the difference by looking. Branding the
 * parameter makes a bare `UserId` a TYPE ERROR at that boundary, so a future caller that reaches for a
 * client-derived id has to write the cast out loud instead of silently laundering it through.
 *
 * THE SUBTYPING IS THE POINT: `VerifiedUserId` is assignable to `UserId` (it IS one — it flows into every
 * `UserId`-typed read unchanged), and `UserId` is NOT assignable to `VerifiedUserId` (it lacks the second
 * phantom). Pinned both directions in `tests/kit/ids/mint-contract.test-d.ts`.
 *
 * IT CARRIES ITS OWN PHANTOM KEY, NOT A SECOND `Branded` alias. Measured: intersecting a second
 * `Branded` reuses the ONE `brand` key, so tsc sees a discriminant property with two disjoint literal types
 * and reduces the whole intersection to `never` — which type-checks (never is assignable everywhere) while
 * making a `VerifiedUserId | null` slot collapse to `null` and every value of the type a lie. A distinct
 * key is what makes this an actual sub-brand instead of a silently empty one.
 *
 * ONE MINT, and it is a `castId` at the session-recovery seam (`packages/client/src/data/use-session-recovery.ts`,
 * off the `sessions.me` result). There is no second sanctioned site; `readBootHint()` and every other
 * browser-storage read stay plain `UserId` on purpose.
 */
export type VerifiedUserId = UserId & { readonly [sessionVerified]: true };
/**
 * A `UserId` whose account a read just admitted to fund model work: an enabled account, proven by the read that
 * mints it. Every door that spends model work takes this brand, so a caller that skipped the proof fails to compile
 * instead of spending a disabled or departed account.
 *
 * Assignable to `UserId`, never the reverse, and it carries its own phantom key (see {@link VerifiedUserId}).
 *
 * The mints are the `UNSAFE_CAST_HOMES` entries in `tooling/src/eslint/unsafe-cast.ts`, each with the read it rests on,
 * plus {@link ConsentingHostId}, a subtype. `orb/no-unsafe-cast` refuses every other mint.
 */
export type AdmittedFunder = UserId & { readonly [funderAdmitted]: true };
/**
 * A room host's `UserId` that a consent read just proved: the host is seated, present and enabled (D17). Every op
 * that resolves a connection or runs model work on a room host's account takes this brand, so a caller that
 * skipped the consent read fails to compile instead of spending a disabled or departed host's account.
 *
 * Assignable to {@link AdmittedFunder} and to `UserId`, never the reverse, and it carries its own phantom key (see
 * {@link VerifiedUserId}).
 *
 * ONE MINT: `hostConsentOf` in `packages/server/src/domain/chat/substrate/participants-humans.ts`, a `castId` that
 * `orb/no-unsafe-cast` refuses in every other file.
 */
export type ConsentingHostId = AdmittedFunder & { readonly [hostConsented]: true };
/** The BFF session ROW id (NOT the opaque cookie token — that's `SessionToken`). */
export type SessionId = TypeIdOf<"session">;
export type UserCredentialId = TypeIdOf<"user_credential">;
/** A user's connection row (`user_connections`) — the unit a `ConnectionRef` names and a binding points at. */
export type UserConnectionId = TypeIdOf<"user_connection">;
/** One actor→connection pick for one routable task (`connection_bindings`). */
export type ConnectionBindingId = TypeIdOf<"connection_binding">;

// Identity VALUES — not entity ids, but auth-layer strings that are mixing-prone.
// `Handle` = user-facing username; `ExternalId` = stable SSO `sub` (NEVER equal to
// Handle); `SessionToken` = opaque cookie value (NEVER a session row id).
export type Handle = Branded<"Handle">;
/** The comparison key of a `Handle` (`@orb/kit/handle-key`): two handles with one key are one handle. Never
 *  displayed; only `handleKey` mints it. */
export type HandleKey = Branded<"HandleKey">;
export type ExternalId = Branded<"ExternalId">;
export type SessionToken = Branded<"SessionToken">;

// --- Model / provider --------------------------------------------------------
// Both Claude model ids and OpenRouter routes; branded so a plain string can't
// flow where a vetted model id is expected.
export type ModelId = Branded<"ModelId">;

// --- Library entities --------------------------------------------------------
export type CharacterId = TypeIdOf<"character">;
/** A character CARD's identity slug (`characters.handle` — per-owner unique, import/export-portable,
 *  the `__group__<chatId>` synthetic namespace). NOT the user-facing username: that is `Handle`, a
 *  different identity space that merely shares the field spelling — the two must never interchange
 *  (a username landing in a card-slug lookup is the wrong-id class this brand exists to catch). */
export type CharacterHandle = Branded<"CharacterHandle">;
export type CharacterSnapshotId = TypeIdOf<"character_snapshot">;
export type PersonaId = TypeIdOf<"persona">;
export type PresetId = TypeIdOf<"preset">;
export type ThemeId = TypeIdOf<"theme">;
export type WorldBookId = TypeIdOf<"world_book">;
export type WorldEntryId = TypeIdOf<"world_entry">;
export type RegexScriptId = TypeIdOf<"regex_script">;
export type WordListId = TypeIdOf<"word_list">;
export type TagId = TypeIdOf<"tag">;
export type AssetId = TypeIdOf<"asset">;
/**
 * A picture a room picture call stored or reused under the room host it ran as (D298). The chat reply links only this
 * brand, so a model turn cannot attach an asset its host does not own to the room's canon.
 *
 * Assignable to `AssetId`, never the reverse, and it carries its own phantom key (see {@link VerifiedUserId}).
 *
 * ONE MINT: `roomPicture` in `packages/server/src/domain/imagery/verbs/generate-picture.ts`. `orb/no-unsafe-cast` refuses a
 * `castId`, an `as` cast or a type predicate that adds this brand in every other file. A generic
 * `<T>(value: unknown): value is T` helper still mints it, because the predicate names a type parameter and no brand.
 */
export type HostOwnedAssetId = AssetId & { readonly [hostOwned]: true };
export type ImageryGenerationId = TypeIdOf<"imagery_generation">;
export type ImageryCallId = TypeIdOf<"imagery_call">;
export type GalleryItemId = TypeIdOf<"gallery_item">;
/** A saved party template (`roster_presets`, D61 B6) — library data, distinct from the generation
 *  `PresetId` one line up in spirit: this names a CAST, never params. */
export type RosterPresetId = TypeIdOf<"roster_preset">;

// --- Chat / conversation -----------------------------------------------------
export type ChatId = TypeIdOf<"chat">;
export type MessageId = TypeIdOf<"message">;
export type MessageVariantId = TypeIdOf<"message_variant">;
/** The structural chat-message ↔ asset link row (`message_assets`; inline-attachment GC retention). */
export type MessageAssetId = TypeIdOf<"message_asset">;
/** B6/MR0 — ONE reactor's ONE emoji on ONE variant (`message_reactions`). The Discord-style grouped chip a
 *  reader sees is a READ PROJECTION over these rows (`MessageReactionGroup`), never a stored array: two
 *  members toggling the same emoji concurrently would lose-update a JSON blob, while a junction toggle is one
 *  INSERT or one DELETE under a UNIQUE (MA-2 §4). */
export type MessageReactionId = TypeIdOf<"message_reaction">;
export type ChatEventId = TypeIdOf<"chat_event">;
/** One committed provider generation in the resumable token log. A swipe or continue can reuse its
 * message slot, so the slot id cannot identify the hidden-span scrubber lifetime. */
export type SessionEntryId = TypeIdOf<"session_entry">;
export type ChatInjectionId = TypeIdOf<"chat_injection">;
/** A player's strike on one remembered item (`chat_memory_strikes`): recall leaves that item out of later prompts. */
export type ChatMemoryStrikeId = TypeIdOf<"chat_memory_strike">;
export type ChatParticipantId = TypeIdOf<"chat_participant">;
export type ChatInviteId = TypeIdOf<"chat_invite">;
export type PendingTurnId = TypeIdOf<"pending_turn">;
/** The ephemeral per-turn identity (never persisted) — minted once at `executeTurn`, carried on the
 *  `ChatToolExecFrame` and handed to the turn-end hooks so a turn-scoped consumer correlates a turn's tool
 *  writes to its commit/abort flush. Distinct from the provider-layer per-generation turnId. */
export type ChatTurnId = TypeIdOf<"chat_turn">;
/** One provider generation's ephemeral identity: it disambiguates the several provider turns inside one request and
 *  keys a wire capture's per-turn budget. */
export type InferenceTurnId = TypeIdOf<"inference_turn">;

// --- Corpus / vectors --------------------------------------------------------
export type CharacterEmbeddingId = TypeIdOf<"character_embedding">;
export type EmbeddingCallId = TypeIdOf<"embedding_call">;
export type EmbeddingInvocationId = TypeIdOf<"embedding_invocation">;
export type ChatDigestId = TypeIdOf<"chat_digest">;
export type ChatSegmentId = TypeIdOf<"chat_segment">;
export type ImageEmbeddingId = TypeIdOf<"image_embedding">;
/** Deterministic SHA-256 identity for an owner/task/connection embedding generation; never TypeID-minted. */
export type EmbedGenerationId = Branded<"EmbedGenerationId">;
// Precompute rollup tables (discovery outputs).
export type DuplicateCharacterPairId = TypeIdOf<"duplicate_character_pair">;
export type DuplicateChatPairId = TypeIdOf<"duplicate_chat_pair">;
export type CharacterKeywordProfileId = TypeIdOf<"character_keyword_profile">;
export type KeywordCooccurrenceId = TypeIdOf<"keyword_cooccurrence">;
export type ThemeClusterId = TypeIdOf<"theme_cluster">;

// --- Stats (precompute rollup rows) ------------------------------------------
export type CharacterStatId = TypeIdOf<"character_stat">;
export type DailyStatId = TypeIdOf<"daily_stat">;
export type ModelStatId = TypeIdOf<"model_stat">;
export type SpendLedgerId = TypeIdOf<"spend_ledger">;

// --- Automation (rules + the fire log) ----------------------------------
export type AutomationRuleId = TypeIdOf<"automation_rule">;
/** An owner-local creation request, not the server-minted automation rule identity. */
export type AutomationRuleCreationId = TypeIdOf<"automation_rule_creation">;
export type AutomationFireId = TypeIdOf<"automation_fire">;
/** An S4 pending suggestion (confirm-first card / rate-refusal invitation). NO table — the store is the
 *  in-RAM per-process map RULED F1; the brand exists because the id is the CLAIM handle on the wire. */
export type AutomationSuggestionId = TypeIdOf<"automation_suggestion">;

// --- Databank (source documents + vector chunks) --------------------
export type DocumentId = TypeIdOf<"document">;
export type DocumentChunkId = TypeIdOf<"document_chunk">;

// --- Plugins (D46 code sandbox) ----------------------------------------------
export type PluginId = TypeIdOf<"plugin">;

// --- Buddy workspace (the buddy database, D363 and D365) ---------------------
export type BuddySnapshotId = TypeIdOf<"buddy_snapshot">;
export type BuddyBranchId = TypeIdOf<"buddy_branch">;
export type BuddyBuildLogId = TypeIdOf<"buddy_build_log">;
export type BuddyDraftId = TypeIdOf<"buddy_draft">;
export type BuddyMemoryId = TypeIdOf<"buddy_memory">;

// --- Refinery (card-refinery pipeline sessions + append-only run log) ---------
export type RefinerySessionId = TypeIdOf<"refinery_session">;
export type RefineryRunId = TypeIdOf<"refinery_run">;
export type RefinerySchemaId = TypeIdOf<"refinery_schema">;

// --- RPG (lite substrate — the 5-table floor) ------------
export type RpgGameId = TypeIdOf<"rpg_game">;
export type RpgSnapshotId = TypeIdOf<"rpg_snapshot">;
export type RpgSheetId = TypeIdOf<"rpg_sheet">;
export type RpgJournalId = TypeIdOf<"rpg_journal">;
export type RpgCheckpointId = TypeIdOf<"rpg_checkpoint">;
/** ONE folded turn's recorded tool calls (`rpg_turn_tool_calls`) — one row per producing variant, so a swipe
 *  surfaces that swipe's own calls (the `rpg_snapshots` variant-keying, one plane over). */
export type RpgTurnToolCallsId = TypeIdOf<"rpg_turn_tool_calls">;
/** A quest's stable id — a prefixless TypeID, minted IN the snapshot blob (no table, no
 *  FK, no `ID_PREFIX` entry). The `orb/no-raw-id` rule requires a brand even for the in-blob object id; a
 *  prefix-less brand is the type-safety-without-TypeID-machinery middle. Mint via {@link mintRpgQuestId}. */
export type RpgQuestId = Branded<"RpgQuestId">;

// --- Workloads (in-server bulk-work lifecycle) -------------------------------
export type WorkloadId = TypeIdOf<"workload">;
/** A recurring-execution schedule row — the TIME dimension that auto-enqueues a `workload` on a cadence. */
export type WorkloadScheduleId = TypeIdOf<"workload_schedule">;

// --- Notifications (the per-user durable inbox) ------------------------
export type NotificationId = TypeIdOf<"notification">;

// --- Transport (ephemeral, never persisted) ----------------------------------
/** One browser tab's multiplexed SSE socket (SSE-1, `@orb/contracts/stream`). CLIENT-MINTED
 *  (a prefixless TypeID per document) and NOT a capability — the server's registry cell is owned by the
 *  minting principal and a foreign id collapses to a leak-free NOT_FOUND. No table, no TypeID prefix: it is
 *  transport state with a document's lifetime (the `SessionToken` precedent — branded so it can never be
 *  confused with an entity id). */
export type SocketId = Branded<"SocketId">;

// --- Plugin sandbox wire -----------------------------------------------------
/** The text of an `Id` as it crosses the plugin sandbox wire, in either direction: a bare `string`, never the brand.
 *  @remarks The membrane validates nothing. Inbound text is admitted only by the host's owner-gated read, and an
 *  outbound id reaches the guest as inert text. `Id` records which id the position carries, and
 *  `orb/sandbox-wire-id` refuses a bare `string` in its place across the plugin contracts. */
export type SandboxWireId<Id extends Branded<string>> = Id extends string ? string : never;

/** The zod field of a {@link SandboxWireId}: plain text that records which id it carries, structured-clone and JSON-Schema clean.
 *  @remarks It validates nothing and brands nothing, the boundary {@link SandboxWireId} records. */
export function sandboxWireIdSchema<Id extends Branded<string>>(): z.ZodType<SandboxWireId<Id>>;
export function sandboxWireIdSchema(): z.ZodType<string> {
  return z.string();
}

// --- Cross-cutting -----------------------------------------------------------
export type AuditLogId = TypeIdOf<"audit_log">;

/** Unchecked cast of a raw string to a specific branded id. Use it at trusted untyped seams, never
 *  to paper over a real type mismatch. Prefer {@link typeIdSchema} for TypeID ids at boundaries. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the brand; the return is the point of this seam.
export function castId<T extends Branded<string>>(raw: string): T {
  return raw as T;
}

export type TypeIdPrefix = (typeof ID_PREFIX)[keyof typeof ID_PREFIX];
type PrefixlessLabel<Label extends string> = string extends Label ? never : [Extract<Label, TypeIdPrefix>] extends [never] ? Label : never;
// Method bivariance can erase an input guard, so inadmissible labels must also have an unbranded output.
type PrefixlessBrand<Label extends string> = [PrefixlessLabel<Label>] extends [never] ? string : Branded<Label>;

/** Zod schema for a non-TypeID branded id at a request boundary: validates non-empty, types output
 *  as the brand. For TypeID ids use {@link typeIdSchema} — it also validates the prefix, and a TypeID
 *  brand is a compile error here. Additional proof brands such as {@link VerifiedUserId} require their
 *  dedicated verification seam, not a text parser. */
export function brandedId<const Label extends string>(_label: PrefixlessLabel<Label>): z.ZodType<PrefixlessBrand<Label>, PrefixlessBrand<Label>>;
export function brandedId(_label: string): z.ZodType<string> {
  // `z.custom` adds no check after the string schema has done the real validation; `pipe` keeps the value byte-for-byte.
  return z.string().min(1).pipe(z.custom<string>());
}

/** Mint a fresh `prefix_<base32 uuidv7>` TypeID, typed as the corresponding canonical entity brand. */
export function mintTypeId<P extends TypeIdPrefix>(prefix: P, generate?: RawIdGenerator): TypeIdOf<P> {
  return (generate === undefined ? typeidUnboxed(prefix) : generatedTypeId(prefix, generate)) as TypeIdOf<P>;
}

/** Mint a fresh prefixless TypeID as plain text, without claiming an identity family or verification. */
export function newId(generate?: RawIdGenerator): string {
  return generate === undefined ? typeidUnboxed("") : generatedTypeId("", generate);
}

// A bare UUID string from the same entropy as newId, for ids persisted as plain UUID text.
function newUuid(generate?: RawIdGenerator): string {
  return toUUID(fromString(newId(generate)));
}

/** Mint a user-row identity, without claiming session verification. */
export function mintUserId(generate?: RawIdGenerator): UserId {
  return newId(generate) as UserId;
}

/** Mint a quest identity in an RPG snapshot, not a persisted entity row. */
export function mintRpgQuestId(generate?: RawIdGenerator): RpgQuestId {
  return newId(generate) as RpgQuestId;
}

/** Mint one browser document's socket identity, never a capability. */
export function mintSocketId(generate?: RawIdGenerator): SocketId {
  return newId(generate) as SocketId;
}

function generatedTypeId(prefix: string, generate: RawIdGenerator): string {
  const id = fromString(generate(prefix));
  // typeid-js treats an empty expected prefix as unspecified, so prefixless identities need an exact comparison.
  if (getType(id) !== prefix) {
    throw new Error("Generated id does not match the requested prefix");
  }
  return id;
}

/** Bind one generator to the canonical business mints without creating another branding path. */
export function createIdSource(generate?: RawIdGenerator): IdSource {
  return {
    typeId: (prefix) => mintTypeId(prefix, generate),
    userId: () => mintUserId(generate),
    rpgQuestId: () => mintRpgQuestId(generate),
    unprefixed: () => newId(generate),
    uuid: () => newUuid(generate),
  };
}

/** Zod schema for a STRICT TypeID at a request boundary: validates the `prefix_…` shape AND that
 *  the prefix matches — a `chat_…` where a `persona_…` is expected is rejected, not silently accepted.
 *
 *  @remarks The declared Input is the brand, not `string`, so `z.input<>`, and through it tRPC's `inferInput`,
 *  keep the id family and a wrong-branded id fails to compile at the call. The parser still takes a bare string:
 *  the signature below states the type-law contract and the implementation is the runtime schema, unchanged. */
export function typeIdSchema<P extends TypeIdPrefix>(prefix: P): z.ZodType<TypeIdOf<P>, TypeIdOf<P>>;
export function typeIdSchema(prefix: TypeIdPrefix): z.ZodType<string> {
  return z.string().transform((value, ctx): string => {
    try {
      // fromString validates shape AND prefix; throws on mismatch/malformed.
      return fromString(value, prefix);
    } catch {
      // A fixed message, never typeid-js's own: those echo the rejected value (a prefix mismatch up to the
      // last `_`, an empty prefix in full), and a failed tRPC output parse logs this issue, so a secret a
      // producer mis-mapped into an id field would reach the server log.
      ctx.addIssue({ code: "custom", message: `Invalid ${prefix} id` });
      return z.NEVER;
    }
  });
}

const RULE_SCOPE_LABELS = { room: "This chat", everyChat: "Every chat" } as const;

/** Where a rule watches: its own room, or every chat for an owner-global rule (`chatId: null`). */
export function ruleScopeLabel(chatId: ChatId | null): string {
  return chatId === null ? RULE_SCOPE_LABELS.everyChat : RULE_SCOPE_LABELS.room;
}

/** The vector-space identity of an embedding, `<model>` or `<model>@<dtype>`: the one derivation of the space tag every
 *  vector row is keyed on, every retrieval scan filters on, and a generation's identity is minted from.
 *
 *  @remarks Both sides must spell it identically. The backend stamps the tag on its `EmbedResult.model` and the read side
 *  derives it from the owner's resolved connection; two private copies of `${model}@${dtype}` drift without an error on
 *  any path: the write stamps one tag and the read derives another, so search answers empty forever and an old-space
 *  purge reclaims the live rows. The dtype rides inside the tag because a re-quantised encoder produces different
 *  vectors, so a flip must re-index through the model-change machinery. `@` cannot occur in a HuggingFace repo id, so
 *  the tag never collides with a real model id. */
export function embedSpaceOf(model: ModelId, dtype: string | undefined): string {
  return dtype === undefined ? model : `${model}@${dtype}`;
}

// huggingface_hub's repo-id rule with the owner segment required: each segment starts and ends with a word
// character, so no segment is empty, `.` or `..`, and no id is absolute, drive-lettered or a URL.
const HUB_MODEL_ID = /^\w(?:[\w.-]*\w)?\/\w(?:[\w.-]{0,94}\w)?$/;

/**
 * Whether a model id is a Hugging Face Hub repo id (`owner/repo`), the only shape the in-process loader may see.
 *
 * @remarks
 * SECURITY: transformers.js resolves every other id as a filesystem path: it reads `<id>/config.json` beside its
 * file cache (a `../` id escapes that directory) and, with local models on, relative to the process. The rest of
 * the rule matches the library's own `isValidHfModelId`, so every id admitted here is one the library treats as a
 * Hub repo rather than a path. Do not loosen it to admit a bare `repo` or a path for a local model.
 */
export function isHubModelId(id: LookupText<ModelId>): boolean {
  return HUB_MODEL_ID.test(id) && !id.includes("..") && !id.includes("--") && !id.endsWith(".git") && !id.endsWith(".ipynb");
}
