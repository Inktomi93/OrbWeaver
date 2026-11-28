// verb: setActivePersona — set/clear the CALLER's own active persona in a chat. Writes
// chat_participants.activePersonaId via the injected setChatActivePersona op (persona sideways-imports
// nothing). The seat is always the principal's: no caller, a host included, sets another participant's
// persona. A non-null personaId must be the caller's own; foreign/absent collapses to PersonaNotFoundError.

import { personas } from "@orb/db";
import { and, eq } from "drizzle-orm";
import { PersonaNotFoundError } from "../contract/errors.ts";
import type { SetActivePersonaParams } from "../contract/params.ts";
import type { PersonaContext, PersonaService } from "../contract/service.ts";

export function createSetActive(ctx: PersonaContext): PersonaService["setActivePersona"] {
  return async ({ principal, chatId, personaId }: SetActivePersonaParams): Promise<void> => {
    await ctx.requireChatMember(principal, chatId);

    if (personaId !== null) {
      const row = await ctx.db
        .select({ id: personas.id })
        .from(personas)
        .where(and(eq(personas.id, personaId), eq(personas.ownerId, principal.userId)))
        .limit(1);

      if (row.length === 0) {
        throw new PersonaNotFoundError(personaId);
      }
    }

    await ctx.setChatActivePersona(chatId, principal.userId, personaId);
  };
}
