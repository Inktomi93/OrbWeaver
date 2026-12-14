import type { ChatIdentity, ChatIdentityKind, ChatIdentityKindPolicy } from "@orb/contracts/chat";
import { assertNeverChatIdentity } from "@orb/contracts/chat";
import type { CharacterId, PersonaId } from "@orb/kit/ids";

/** The shipped cells. The `Record<ChatIdentityKind, …>` is the compile-force: a third kind will not build until it
 *  declares its row. */
export const CHAT_IDENTITY_KIND_POLICY: Readonly<Record<ChatIdentityKind, ChatIdentityKindPolicy>> = {
  character: { avatar: "participant-first" },
  persona: { avatar: "identity-only" },
};

/** The stable string key — deliberately EXTENDS `speakerKey`'s namespace (`participants.ts`: `c:` vs `p:`) so
 *  the two key spaces can never collide. The detail ∪ pages last-write-wins merge key. */
export function identityKey(entry: ChatIdentity): string {
  switch (entry.kind) {
    case "character":
      return `c:${entry.id}`;
    case "persona":
      return `p:${entry.id}`;
    default:
      return assertNeverChatIdentity(entry);
  }
}

/** The chrome projection — the avatar maps `resolveRowAttribution` takes. Same totality + merge contract
 *  as {@link buildIdentityNameContext}; a `null` hash stays an ENTRY (the renderer's initials fallback keys off
 *  the null, never off absence). */
export function buildIdentityAvatarMaps(entries: readonly ChatIdentity[]): {
  characterAvatarsById: ReadonlyMap<CharacterId, string | null>;
  personaAvatarsById: ReadonlyMap<PersonaId, string | null>;
} {
  const characterAvatarsById = new Map<CharacterId, string | null>();
  const personaAvatarsById = new Map<PersonaId, string | null>();
  for (const entry of entries) {
    projectAvatarEntry(entry, characterAvatarsById, personaAvatarsById);
  }
  return { characterAvatarsById, personaAvatarsById };
}

function projectAvatarEntry(
  entry: ChatIdentity,
  characterAvatarsById: Map<CharacterId, string | null>,
  personaAvatarsById: Map<PersonaId, string | null>,
): void {
  switch (entry.kind) {
    case "character":
      characterAvatarsById.set(entry.id, entry.avatarHash);
      break;
    case "persona":
      personaAvatarsById.set(entry.id, entry.avatarHash);
      break;
    default:
      assertNeverChatIdentity(entry);
  }
}
