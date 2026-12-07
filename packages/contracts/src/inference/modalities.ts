// The modality axis — ONE closed tuple every capability's `input`/`output` and every task's `requires`
// clause is spelled in: a modality is a MEMBER, never a flag per consumer or a free string a catalog hands
// over. `vector` is emitted by no catalog — it exists only as an embedding capability's `output`.

import { z } from "zod";

const MODALITIES = ["text", "image", "video", "audio", "file", "vector"] as const;
export type Modality = (typeof MODALITIES)[number];
export const modalitySchema = z.enum(MODALITIES) satisfies z.ZodType<Modality>;

const MODALITY_SET: ReadonlySet<string> = new Set<string>(MODALITIES);

/** Whether a catalog's free word is a modality member. */
export function isModality(value: string): value is Modality {
  return MODALITY_SET.has(value);
}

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
