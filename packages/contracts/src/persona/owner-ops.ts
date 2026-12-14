// Shared owner data and injected operations; implementations and authority resolution stay in server domains.

import type { AssetId, CharacterId, ChatId, Handle, PersonaId, UserId } from "@orb/kit/ids";
import type { Principal } from "#identity";
import type { ImportAnswer, PersonaCollisionChoices } from "#import";
import type { PortableExportNotes, PortableFile } from "#portability";
import type { BulkImportPersonaInput, BulkImportPersonasResult, JoinerPersona, PersonaDetail } from "./schemas.ts";

/** Capture the rooms a persona reaches before junction teardown; call the thunk only after the owner-scoped write succeeds. */
export type CapturePersonaRoomReachOp = (personaId: PersonaId) => Promise<() => void>;

/** The room-membership gate persona's set-active verb asks before it writes: resolves for a present member of the room,
 *  throws for anyone else. Persona declares it; the room owner fills it. */
export type RequirePersonaRoomMemberOp = (principal: Principal, chatId: ChatId) => Promise<void>;

/** The seat write that makes a persona the member's active one in a room; a null persona clears it. Persona declares
 *  it; the room owner fills it. */
export type SetRoomActivePersonaOp = (chatId: ChatId, userId: UserId, personaId: PersonaId | null) => Promise<void>;

interface PersonaImportBatch<Persona> {
  readonly ownerId: UserId;
  readonly personas: readonly Persona[];
  /** Absent or unlisted means merge. */
  readonly collisions?: PersonaCollisionChoices | undefined;
}

/** A persona a dry run judges: no avatar is stored, so its art is the content hash of the avatar image, or null for
 *  a persona without one. */
export type DryRunPersonaInput = Pick<BulkImportPersonaInput, "name" | "description" | "metadata"> & { readonly artHash: string | null };

/** The persona-owned bulk-import op the entry root wires into `import`'s `ImportContext.profile.bulkImportPersonas`.
 *  In order, an equal-content persona (owned, or landed by an earlier input) is reused; a same-name,
 *  different-content one owned before the batch follows `collisions[foldedName]` (merge into the owned persona, or
 *  keep both). Returns `idByName` so import can attribute chat `user_name`s. With `dryRun` it writes nothing and
 *  answers, per input, what the write does with it: reuse a persona the owner holds or merges into (`"library"`),
 *  reuse one an earlier input lands (`"upload"`), or a new persona (`null`), with the persona's content key, under the
 *  same choices. */
export interface BulkImportPersonas {
  (args: PersonaImportBatch<DryRunPersonaInput> & { readonly dryRun: true }): Promise<readonly ImportAnswer[]>;
  (args: PersonaImportBatch<BulkImportPersonaInput> & { readonly dryRun: false }): Promise<BulkImportPersonasResult>;
}

interface ListPersonasParams {
  readonly principal: Principal;
}

interface ExportPersonaParams {
  readonly principal: Principal;
  readonly personaId: PersonaId;
  /** Where stored metadata the export cannot carry is reported; the persona is written without it. */
  readonly note: PortableExportNotes;
}

/** The FILE is the unit (the thin-arm law): the single-entity door and the bundle descriptor hand the same
 *  bytes to the same verb, so the two paths can never drift. Never carries avatarAssetId: the backup shape
 *  (`personaBackupSchema` in `packages/server/src/domain/persona/codec/index.ts`) carries the avatar's content hash, which the import resolves against the caller's own
 *  assets. */
interface ImportPersonaParams {
  readonly principal: Principal;
  readonly bytes: Uint8Array;
}

/** `import` — NEVER throws for a malformed file (the delivery core's per-file isolation contract); a
 *  refusal carries the operator-facing reason the import door renders. `created:false` means an owned persona of
 *  equal content was reused untouched. */
type PersonaImportOutcome = { readonly ok: true; readonly persona: PersonaDetail; readonly created: boolean } | { readonly ok: false; readonly error: string };

/** The caller's personas, newest first. */
export type ListPersonasOp = (params: ListPersonasParams) => Promise<PersonaDetail[]>;

/** Read an owned persona as ONE portable file (its avatar as a content hash, never `avatarAssetId`). */
export type ExportPersonaOp = (params: ExportPersonaParams) => Promise<PortableFile>;

/** Restore ONE portable persona file, the `export` round-trip twin. Idempotent: an equal-content persona is reused. */
export type ImportPersonaOp = (params: ImportPersonaParams) => Promise<PersonaImportOutcome>;

/** D259 — the params of a sign-up joiner's persona insert, unexecuted, which runs inside chat's signup batch. */
export interface JoinerPersonaStatementParams {
  readonly ownerId: UserId;
  readonly persona: JoinerPersona;
  readonly at: number;
}

/** Resolves a human participant's display fields. */
export type ResolveUserPublicsOp = (
  userId: UserId,
  personaId: PersonaId | null,
) => Promise<{
  displayName: string | null;
  handle: Handle | null;
  avatarAssetId: AssetId | null;
} | null>;

/** The persona to auto-anchor a new chat founded on exactly one character with exactly one connection.
 *  Ambiguity or a group founding falls through to the default persona. */
export type ResolveConnectedPersonaOp = (userId: UserId, characterIds: readonly CharacterId[]) => Promise<PersonaId | null>;
