// The modality axis — ONE closed tuple every capability's `input`/`output` and every task's `requires`
// clause is spelled in: a modality is a MEMBER, never a flag per consumer or a free string a catalog hands
// over. `vector` is emitted by no catalog — it exists only as an embedding capability's `output`.

import { z } from "zod";

const MODALITIES = ["text", "image", "video", "audio", "file", "vector"] as const;
export type Modality = (typeof MODALITIES)[number];
export const modalitySchema = z.enum(MODALITIES) satisfies z.ZodType<Modality>;

const MODALITY_SET: ReadonlySet<string> = new Set<string>(MODALITIES);

/** Parse a catalog's free modality strings into members, DROPPING what it does not know and saying so.
 *  A catalog (OpenRouter stores `architecture.inputModalities.map(String)`) can grow a word tomorrow; the
 *  unknown-value rule is a parse OUTCOME — `estimated: true` and the dropped words in `unknown` — never a throw and
 *  never a silent `Set.has` miss (D41). */
export function parseModalities(raw: readonly string[] | undefined): {
  readonly modalities: readonly Modality[];
  readonly estimated: boolean;
  readonly unknown: readonly string[];
} {
  if (raw === undefined) {
    return { modalities: [], estimated: true, unknown: [] };
  }
  const known: Modality[] = [];
  const unknown: string[] = [];
  for (const value of raw) {
    if (MODALITY_SET.has(value)) {
      known.push(value as Modality);
    } else {
      unknown.push(value);
    }
  }
  return { modalities: known, estimated: unknown.length > 0, unknown };
}
