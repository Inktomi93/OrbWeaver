// @orb/contracts/persona — the persona wire schemas (create/update/metadata). Persona takes the
// `{depth, role}` inject shape from `@orb/kit/injection`
// (the shared neutral primitive every injector uses), never from `@orb/contracts/world-info` or a
// world-info-local re-spell.

// `title` is NOT a face field (persona-only, D137(E)) — its limit stays persona-local.

import { isAssetHash } from "@orb/kit/assets";
import type { AssetId, Branded, CharacterId, ChatId, PersonaId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { injectionDirectiveSchema } from "@orb/kit/injection";
import type { JsonObject, NarrowedJsonObject } from "@orb/kit/json";
import { jsonMemberSchema, jsonObjectSchema, narrowJsonObject } from "@orb/kit/json";
import { PERSONA_DESCRIPTION_POSITIONS } from "@orb/kit/persona";
import { z } from "zod";
import type { CardFace, ResolvedCardFace } from "#card-face";
import { cardFaceFields } from "#card-face";

const TITLE_MAX_LENGTH = 200;

// `descriptionPosition` drives the in-prompt-vs-at-depth-vs-none decision. `sourceCharacterId` +
// `swapMacros` are the non-lossy `createFromCharacter` provenance: a persona minted from a card can
// re-derive its description if the card is edited.
//
// Unknown keys ride through as JSON (a stored row from another build keeps them). The `personas.metadata` column takes
// only {@link narrowPersonaMetadata}'s output, so a writer cannot store an object it never narrowed.
export const personaMetadataSchema = z
  .object({
    descriptionPosition: z.enum(PERSONA_DESCRIPTION_POSITIONS).exactOptional(),
    /** Depth + role for the `at_depth` placement — the shared injection directive (`@orb/kit/injection`). */
    inject: injectionDirectiveSchema.exactOptional(),
    sourceCharacterId: typeIdSchema(ID_PREFIX.character).exactOptional(),
    swapMacros: z.boolean().exactOptional(),
    /** PROVENANCE: this row is the default-persona seeder's own artifact (`entry/boot/seed-default-persona`).
     *  It is the seeder's SECOND idempotency layer, the persona analogue of the character seeder's
     *  per-card handle-conflict tolerance: the persisted `onboarding.defaultPersonaSeeded` latch alone can be
     *  lost mid-life, and without this marker the seeder would mint a duplicate. Personas carry no unique key
     *  by design (same-named personas are supported), so the
     *  seeder marks what it made instead of guessing from name/title copy. Users never write it; the seeder
     *  is the only producer, and nothing downstream branches on it except the seeder's own skip. */
    seededDefault: z.boolean().exactOptional(),
  })
  .catchall(jsonMemberSchema);
/** Persona metadata as a read or a view carries it: parsed, not narrowed for the column. */
export type ParsedPersonaMetadata = z.infer<typeof personaMetadataSchema>;
/** The value the `personas.metadata` column takes: only {@link narrowPersonaMetadata} produces one. */
export type PersonaMetadata = NarrowedJsonObject<ParsedPersonaMetadata, "PersonaMetadata">;

/** The one narrowing of a written metadata object into {@link PersonaMetadata}. Every writer passes it: the write
 *  schema hands out a plain {@link JsonObject}, and the column takes only this function's output.
 *  @throws ZodError when a known field is out of shape, which the write schema already refused at the wire. */
export function narrowPersonaMetadata(raw: JsonObject | null): PersonaMetadata | null {
  return raw === null ? null : narrowJsonObject<"PersonaMetadata", ParsedPersonaMetadata>(personaMetadataSchema, raw);
}

// Write-side metadata guard: the blob stays an open JSON object, but known fields are validated when
//  present so a typo'd `descriptionPosition`/`inject` is rejected at WRITE instead of silently no-op'ing.
//
//  WHY THE TWO HOPS AND NOT JUST `personaMetadataSchema`: the plain `JsonObject` OUTPUT is the point. It keeps
//  the wire input unnarrowed, so every writer (transport, the backup restore and the profile import, which never
//  crosses this schema) reaches the column through the one narrowing seam, {@link narrowPersonaMetadata}.
//  Collapsing to the read schema would hand transport a pre-narrowed value and leave the other writers shaped
//  differently: two shapes into one seam.
//
//  The re-emit flattens every issue to `code:"custom"` and that is a KNOWN, ACCEPTED loss: forwarding the
//  original (`ctx.addIssue(issue)`) works at runtime but does NOT typecheck on zod 4.4.3 — the finalized
//  `$ZodIssue` arms lack the `[x: string]: unknown` index signature `$ZodRawIssue` requires (probed; TS2345),
//  and the only way through is a cast this repo bans. `message` and `path` survive, which is what a client
//  renders; only the machine-readable `code`/payload is lost.
const personaMetadataWriteSchema = jsonObjectSchema.superRefine((val, ctx): void => {
  const known = personaMetadataSchema.safeParse(val);
  if (!known.success) {
    for (const issue of known.error.issues) {
      ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
    }
  }
}) satisfies z.ZodType<JsonObject, Record<string, unknown>>;

// The FACE fields spread `cardFaceFields` (D137(E) — one home, reference-equality-pinned); the wraps
// (`description` bare = REQUIRED, starred/avatarAssetId `.optional()`) are persona's write semantics.
export const createPersonaSchema = z.strictObject({
  name: cardFaceFields.name,
  /** Display subtitle for pickers/lists (ST persona "title") — never injected into the prompt. */
  title: z.string().max(TITLE_MAX_LENGTH).nullable().optional(),
  description: cardFaceFields.description,
  /** Favorite flag (ST persona favorites) — pickers sort/highlight starred first. */
  starred: cardFaceFields.starred.optional(),
  avatarAssetId: cardFaceFields.avatarAssetId.optional(),
  metadata: personaMetadataWriteSchema.nullable().optional(),
});
export type CreatePersonaInput = z.infer<typeof createPersonaSchema>;

/** D259 — the longest description a sign-up joiner may send. The signup doors are anonymous and body-capped, so the
 *  joiner writes a short one there and a longer one later in the persona editor. */
export const JOINER_PERSONA_DESCRIPTION_MAX = 1000;

/** D259 — the persona a sign-up joiner names before their seat exists. The signup batch creates it and seats the
 *  new account as it, so a sign-up seat never starts without a persona. STRICT: only the face's name and
 *  description ride the signup doors. */
export const joinerPersonaSchema = z.strictObject({
  name: cardFaceFields.name,
  description: cardFaceFields.description.max(JOINER_PERSONA_DESCRIPTION_MAX),
});
export type JoinerPersona = z.infer<typeof joinerPersonaSchema>;

export const updatePersonaSchema = createPersonaSchema.partial();
export type UpdatePersonaInput = z.infer<typeof updatePersonaSchema>;

// The export/import round-trip shape: `createPersonaSchema` minus `avatarAssetId` (a row id means nothing on
// another box), plus the avatar's content hash, so a restore relinks the owner's copy of the same bytes and the
// persona re-imports under the identity it was stored with (D290). Optional: a backup written before the hash, or
// of a persona without art, has none. Strip mode on purpose: it reads an uploaded backup file, whose envelope keys
// and fields from another build are dropped rather than refusing the whole import.
export const personaBackupSchema = createPersonaSchema
  .omit({ avatarAssetId: true })
  .extend({ avatarHash: z.string().refine(isAssetHash, "not a sha-256 content hash").optional() })
  .strip();

/** A persona name an import carries: not blank once trimmed, so its folded name is never empty and the import write,
 *  its dry run and the collision review never meet a nameless persona. Minted by {@link isPersonaImportName}. */
export type PersonaImportName = Branded<"PersonaImportName">;

export function isPersonaImportName(raw: string): raw is PersonaImportName {
  return raw.trim().length > 0;
}

/** One resolved persona to bulk-import. `isDefault` marks the profile's `power_user.default_persona`.
 *  `avatarAssetId` is set by the driver after storing the `User Avatars/<file>` bytes. */
export interface BulkImportPersonaInput {
  readonly name: PersonaImportName;
  readonly description: string;
  readonly avatarAssetId: AssetId | null;
  readonly metadata: PersonaMetadata | null;
  readonly isDefault: boolean;
}

/** The result of one persona bulk-import run. `idByName` maps the lowercased-trimmed name → the resolved id
 *  for EVERY input name (created AND reused) — import copies it into `personaByUserName`. */
export interface BulkImportPersonasResult {
  readonly personasCreated: number;
  readonly personasSkipped: number;
  /** The folded names of the inputs linked to an owned persona of the same name but different content (the merge
   *  choice), once each. Not in `personasSkipped`, which counts equal-content reuse. A split folder runs this write once per upload, so the
   *  client unions the keys across uploads instead of summing counts. */
  readonly mergedKeys: readonly string[];
  readonly defaultPersonaId: PersonaId | null;
  readonly idByName: Record<string, PersonaId>;
}

/** Extends BOTH face planes (D137(E)): the authored face (`avatarAssetId`) AND the resolved face
 *  (`avatarHash` joined from assets) — a persona detail is the row + its resolved avatar. `D = string`:
 *  persona description is NOT NULL ("" is a value to `{{persona}}`). */
export interface PersonaDetail extends CardFace<string>, ResolvedCardFace<string> {
  readonly id: PersonaId;
  /** Display subtitle for pickers/lists — never injected into the prompt. */
  readonly title: string | null;
  readonly metadata: ParsedPersonaMetadata | null;
  readonly updatedAt: number;
}

/** The persona-side read of the character⇄persona junction (`listConnectedCharacters` — the
 *  editor's "Connected characters" section). Deliberately a SUMMARY, not the character detail: the persona
 *  domain names only what its relation list renders (id to act on, name + title to display) — the full card
 *  stays behind the character domain's own verbs, so this view can never become a second character home. */
export interface ConnectedCharacterView {
  readonly id: CharacterId;
  readonly name: string;
}

export const personaDetailSchema = z.strictObject({
  ...cardFaceFields,
  id: typeIdSchema(ID_PREFIX.persona),
  title: z.string().nullable(),
  avatarHash: z.string().nullable(),
  metadata: personaMetadataSchema.nullable(),
  updatedAt: z.number(),
}) satisfies z.ZodType<PersonaDetail>;

export const connectedCharacterViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
}) satisfies z.ZodType<ConnectedCharacterView>;

/** `remove` — a not-owned/missing persona throws. `newDefaultPersonaId` names the persona the default moved to when the deleted one was the default, so the
 *  client can say so; `null` when the default did not move. */
export interface RemovePersonaResult {
  readonly newDefaultPersonaId: PersonaId | null;
}

/** `disconnectFromCharacter` — `false` when the junction row was already absent (idempotent no-op). */
export interface DisconnectResult {
  readonly disconnected: boolean;
}

export const removePersonaResultSchema = z.strictObject({
  newDefaultPersonaId: typeIdSchema(ID_PREFIX.persona).nullable(),
}) satisfies z.ZodType<RemovePersonaResult>;

export const disconnectResultSchema = z.strictObject({ disconnected: z.boolean() }) satisfies z.ZodType<DisconnectResult>;

// Shared owner data and injected operations; implementations and authority resolution stay in server domains.

/** A persona's PRESENTATION SURFACE for a room whose participants consent to it (the multi-human resolution
 *  widening — the `ResolvePersonasForParticipants` op, `contract/ops.ts`). Deliberately NARROWER than {@link PersonaDetail}: name +
 *  description (what `{{user}}`/`{{persona}}` render) + the `metadata` the chat assembly reads for
 *  `descriptionPlacement`, plus `ownerId` so a caller can attribute a resolved persona to the member
 *  playing it. NOT the persona row: `avatarAssetId`/`avatarHash`/`title`/`starred`/timestamps stay behind
 *  the owner-scoped verbs (playing a persona in a room consents to its presentation, never to the entity). */
export interface PersonaListView {
  readonly id: PersonaId;
  readonly ownerId: UserId;
  readonly name: string;
  readonly description: string;
  readonly metadata: ParsedPersonaMetadata | null;
}

/** Resolve the presentation surface of personas a room's PARTICIPANTS consent to.
 *
 *  `personaIds` are the ids the room references (its anchor + its present humans' active personas);
 *  `allowedOwnerIds` are the room's PRESENT human participants. The result carries an entry ONLY for an id
 *  that exists AND is owned by one of `allowedOwnerIds` — a foreign, deleted, or departed-member persona is
 *  simply ABSENT (indistinguishable, no existence oracle). `chatId` is the room these ids belong to: its pin
 *  (`chats.anchorPersonaId`) also resolves, whoever owns it. */
export type ResolvePersonasForParticipants = (args: {
  readonly chatId: ChatId;
  readonly personaIds: readonly PersonaId[];
  readonly allowedOwnerIds: readonly UserId[];
}) => Promise<ReadonlyMap<PersonaId, PersonaListView>>;

/** The user's default persona (`seeds.defaultPersonaId`), validated owned/alive at the root — the seat seed
 *  after an explicit anchor and the connected persona. */
export type ResolveDefaultPersonaOp = (userId: UserId) => Promise<PersonaId | null>;

/** The user's last-played persona (`seeds.currentPersonaId`) — the floor below the default. */
export type ResolveCurrentPersonaOp = (userId: UserId) => Promise<PersonaId | null>;

export const personaIdInputSchema = z.strictObject({ personaId: typeIdSchema(ID_PREFIX.persona) });

export const personaCharacterInputSchema = z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character) });

/** A persona a profile upload would write, with the content hash of its avatar bytes — what the pre-commit
 *  review compares against the owner's personas. */
export interface IncomingPersona {
  readonly name: PersonaImportName;
  readonly description: string;
  readonly metadata: PersonaMetadata | null;
  readonly artHash: string | null;
}

/** The one persona an account holds cannot be deleted. */
export const LAST_PERSONA_OP_CODE = "last_persona" as const;
