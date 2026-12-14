import type { PersonaCollisionChoice, PersonaCollisionChoices } from "@orb/contracts/import";
import { personaCollisionChoiceSchema } from "@orb/contracts/import";

/** The choices a set of {@link PERSONA_COLLISION_FIELD} values spell, or null when any value is malformed. */
export function decodePersonaCollisionChoices(values: readonly string[]): PersonaCollisionChoices | null {
  const entries: [string, PersonaCollisionChoice][] = [];
  for (const value of values) {
    const colon = value.indexOf(":");
    const choice = personaCollisionChoiceSchema.safeParse(value.slice(0, colon));
    if (colon === -1 || !choice.success) {
      return null;
    }
    entries.push([value.slice(colon + 1), choice.data]);
  }
  // `fromEntries` defines own properties, so a persona named `__proto__` keeps its choice.
  return Object.fromEntries(entries);
}
