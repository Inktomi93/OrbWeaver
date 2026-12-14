// The one orb-native persona-backup serde core: both directions in one home, so build + parse can never
// drift. Pure: zero I/O, zero db, zero id-resolution — it maps a canonical `PersonaBackup` to/from the
// portable `.json` bytes. This is the orb-native backup only; the ST settings.json persona path is a
// separate adapter and does not route through here.
//
// Defined through `#primitives/serde/lib`. Persona shipped with NO envelope (a persona .json was fenced from
// foreign files only by its subdirectory + field shape, F4) — so build now EMITS the uniform envelope and
// parse keeps accepting envelope-less files FOREVER (`envelopeOptional`), the ruled external-artifact
// repair: a user's existing persona backups must not stop working.
//
// Round-trip drift guard: buildPersonaBackup(parsePersonaBackup(buildPersonaBackup(p))) deep-equals
// buildPersonaBackup(p).

import type { PersonaDifference } from "@orb/contracts/import";
import type { ParsedPersonaMetadata, PersonaDetail } from "@orb/contracts/persona";
import { createPersonaSchema, narrowPersonaMetadata } from "@orb/contracts/persona";
import type { PortableParse } from "@orb/contracts/portability";
import { PERSONA_SCHEMA_KIND } from "@orb/contracts/portability";
import { isAssetHash } from "@orb/kit/assets";
import type { PersonaId } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";
import { stripNameSuffix } from "@orb/kit/strings";
import { z } from "zod";
import { defineJsonObjectSerde } from "#primitives/serde/lib";

const PERSONA_SCHEMA_VERSION = 1;
/** The canonical persona-backup value: the portable fields with concrete (non-optional) types. Carries the avatar's
 *  content hash, never its asset id (a row id means nothing on another box); null for a persona without art. */
export type PersonaBackup = Readonly<Pick<PersonaDetail, "name" | "title" | "description" | "starred" | "metadata" | "avatarHash">>;

// The export/import round-trip shape: `createPersonaSchema` minus `avatarAssetId` (a row id means nothing on
// another box), plus the avatar's content hash, so a restore relinks the owner's copy of the same bytes and the
// persona re-imports under the identity it was stored with (D376). Optional: a backup written before the hash, or
// of a persona without art, has none. Strip mode on purpose: it reads an uploaded backup file, whose envelope keys
// and fields from another build are dropped rather than refusing the whole import.
export const personaBackupSchema = createPersonaSchema
  .omit({ avatarAssetId: true })
  .extend({ avatarHash: z.string().refine(isAssetHash, "not a sha-256 content hash").optional() })
  .strip();

const personaSerde = defineJsonObjectSerde<PersonaBackup, ReturnType<typeof personaBackupSchema.parse>>({
  schemaKind: PERSONA_SCHEMA_KIND,
  schemaVersion: PERSONA_SCHEMA_VERSION,
  envelopeOptional: true,
  bodySchema: personaBackupSchema,
  // A persona without art writes no hash key, so its file stays the shape every earlier build wrote.
  toWire: ({ avatarHash, ...backup }) => personaBackupSchema.parse(avatarHash === null ? backup : { ...backup, avatarHash }),
  fromWire: (body) => ({
    name: body.name,
    title: body.title ?? null,
    description: body.description,
    starred: body.starred ?? false,
    // `personaBackupSchema`'s write guard already refused what the narrowing refuses, so parse keeps its never-throw contract.
    metadata: narrowPersonaMetadata(body.metadata ?? null),
    avatarHash: body.avatarHash ?? null,
  }),
});

/** Serialize a canonical `PersonaBackup` to the portable persona-backup JSON bytes (the inverse of
 *  `parsePersonaBackup`). */
export function buildPersonaBackup(backup: PersonaBackup): Uint8Array {
  return personaSerde.build(backup);
}

/** Parse untrusted persona-backup bytes into the canonical `PersonaBackup`, or the typed reason they were
 *  refused. Envelope-less legacy files parse; a file whose fields are wrong is `malformed`. */
export function parsePersonaBackup(bytes: Uint8Array): PortableParse<PersonaBackup> {
  return personaSerde.parse(bytes);
}

// ── The persona content identity ─────────────────────────────────────────────────────────────────────
// One identity for every door (the backup restore, the profile import, the single-file restore): a persona
// matches an owned persona when its folded name and its content are equal — the description, the title,
// the placement knobs, and the ART. The name is compared with its free-name count stripped, so a row that
// landed as "Alex 2" is found again by the same content. Same name with different content is a COLLISION:
// the profile import asks per collision (merge into the owned persona, or keep both under the next free
// name); the single-file and bundle restores keep both. Nothing is ever edited in place.

/** The folded form a persona NAME is compared under: whitespace trimmed, case folded. The stored value is
 *  never folded; only the question "is this the same person?" is asked in this form. */
export function foldPersonaName(name: string): string {
  return name.trim().toLowerCase();
}

/** The metadata knobs that change what the model receives — the part of the metadata that is identity. */
export interface PersonaPlacement {
  readonly descriptionPosition?: ParsedPersonaMetadata["descriptionPosition"];
  readonly inject?: ParsedPersonaMetadata["inject"];
  readonly swapMacros?: boolean;
}

/** The placement knobs of a persona's metadata, or null when it carries none (provenance is not identity). */
export function personaPlacementOf(metadata: ParsedPersonaMetadata | null | undefined): PersonaPlacement | null {
  if (metadata === null || metadata === undefined) {
    return null;
  }
  const { descriptionPosition, inject, swapMacros } = metadata;
  if (descriptionPosition === undefined && inject === undefined && swapMacros === undefined) {
    return null;
  }
  return {
    ...(descriptionPosition === undefined ? {} : { descriptionPosition }),
    ...(inject === undefined ? {} : { inject }),
    ...(swapMacros === undefined ? {} : { swapMacros }),
  };
}

/** What a persona IS for import identity. `artHash` is the avatar's content hash (the asset store's own),
 *  null for a persona without one. */
export interface PersonaIdentity {
  readonly name: string;
  readonly title: string | null;
  readonly description: string;
  readonly placement: PersonaPlacement | null;
  readonly artHash: string | null;
}

/** An owned persona a candidate is content-matched against. */
export interface PersonaCandidate extends PersonaIdentity {
  readonly id: PersonaId;
}

/** The content-equality key. Two personas with equal keys are one persona for import dedup. */
export function personaContentKey(identity: PersonaIdentity): string {
  return stableStringify({
    name: foldPersonaName(stripNameSuffix(identity.name)),
    title: identity.title,
    description: identity.description,
    placement: identity.placement,
    art: identity.artHash,
  });
}

/** The persona among `candidates` the incoming one content-matches (with the name it carries), or null (mint one). */
export function findDuplicatePersona<Candidate extends PersonaIdentity>(incoming: PersonaIdentity, candidates: readonly Candidate[]): Candidate | null {
  const key = personaContentKey(incoming);
  return candidates.find((candidate) => personaContentKey(candidate) === key) ?? null;
}

/** The name a kept-both copy lands under: `base` when free, else the lowest `"<base> <n>"` (n of 2 or more) — free
 *  meaning no owned persona folds to it. The ONE mint for the review's preview and the write, so the name
 *  shown is the name written. */
export function mintPersonaName(base: string, takenFolded: ReadonlySet<string>): string {
  const free = (candidate: string): boolean => !takenFolded.has(foldPersonaName(candidate));
  let name = base;
  for (let ordinal = 2; !free(name); ordinal += 1) {
    name = `${base} ${String(ordinal)}`;
  }
  return name;
}

/** Which parts of identity differ between two personas (the name aside), in the order the review names them. */
export function differingPersonaFields(incoming: PersonaIdentity, owned: PersonaIdentity): PersonaDifference[] {
  const differs: PersonaDifference[] = [];
  if (incoming.description !== owned.description) {
    differs.push("description");
  }
  if (incoming.artHash !== owned.artHash) {
    differs.push("avatar");
  }
  if (incoming.title !== owned.title) {
    differs.push("title");
  }
  if (stableStringify(incoming.placement) !== stableStringify(owned.placement)) {
    differs.push("placement");
  }
  return differs;
}

/** The owned persona holding the incoming one's exact folded name. Asked only after
 *  {@link findDuplicatePersona} found no content match, so a hit is a same-name, different-content collision. */
export function findNameCollision<Candidate extends PersonaIdentity>(incoming: PersonaIdentity, candidates: readonly Candidate[]): Candidate | null {
  const key = foldPersonaName(incoming.name);
  return candidates.find((candidate) => foldPersonaName(candidate.name) === key) ?? null;
}
