import type { PersonaImportName, PersonaListView, PersonaMetadata } from "@orb/contracts/persona";
import type { ChatId, PersonaId, UserId } from "@orb/kit/ids";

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

/** A persona a profile upload would write, with the content hash of its avatar bytes — what the pre-commit
 *  review compares against the owner's personas. */
export interface IncomingPersona {
  readonly name: PersonaImportName;
  readonly description: string;
  readonly metadata: PersonaMetadata | null;
  readonly artHash: string | null;
}
