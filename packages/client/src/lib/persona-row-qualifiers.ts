// What tells a persona's row apart from its namesakes (ui-surface-and-interaction-rules §6.6), for every list that names
// personas: the Personas settings list and the Stats persona rows.
//
// Spent, not sprayed: a persona row shows no timestamp, so only a name another persona shares gets one, the updated stamp
// that `rowQualifiers` escalates until the twins differ. Collisions count over the caller's whole persona list, never only
// the rows on screen, so a Stats row whose twin was never played still reads apart from it.

import type { PersonaId } from "@orb/kit/ids";
import { rowQualifiers } from "./row-qualifiers.ts";

interface QualifiedPersona {
  readonly id: PersonaId;
  readonly name: string;
  readonly updatedAt: number;
}

/** The qualifier each collided persona carries after its name, keyed by id; a persona with a name of its own is absent. */
export function personaRowQualifiers(
  personas: readonly QualifiedPersona[],
  stamp: (at: number) => string,
  absolute: (at: number) => string,
): ReadonlyMap<PersonaId, string> {
  const nameCounts = new Map<string, number>();
  for (const persona of personas) {
    nameCounts.set(persona.name, (nameCounts.get(persona.name) ?? 0) + 1);
  }
  const stamps = rowQualifiers(
    personas.map((persona) => ({ name: persona.name, at: persona.updatedAt })),
    stamp,
    absolute,
  );
  const qualifiers = new Map<PersonaId, string>();
  personas.forEach((persona, index) => {
    const qualifier = stamps[index];
    if ((nameCounts.get(persona.name) ?? 0) > 1 && qualifier !== undefined) {
      qualifiers.set(persona.id, qualifier);
    }
  });
  return qualifiers;
}
