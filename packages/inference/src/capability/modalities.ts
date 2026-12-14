import type { Modality } from "@orb/contracts/inference";
import { isModality } from "@orb/contracts/inference";

/** Parse a catalog's free modality strings into members, DROPPING what it does not know and saying so.
 *  A catalog (OpenRouter stores `architecture.inputModalities.map(String)`) can grow a word tomorrow; the
 *  unknown-value rule is a parse OUTCOME — the dropped words in `unknown` — never a throw and
 *  never a silent `Set.has` miss (D41). */
export function parseModalities(raw: readonly string[] | undefined): {
  readonly modalities: readonly Modality[];
  readonly unknown: readonly string[];
} {
  if (raw === undefined) {
    return { modalities: [], unknown: [] };
  }
  const known: Modality[] = [];
  const unknown: string[] = [];
  for (const value of raw) {
    if (isModality(value)) {
      known.push(value);
    } else {
      unknown.push(value);
    }
  }
  return { modalities: known, unknown };
}
