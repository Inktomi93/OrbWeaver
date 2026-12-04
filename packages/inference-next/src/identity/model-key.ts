// The model key: what a model IS, independent of the route that serves it. Every site that compares or keys a model
// for its facts reads this one fold. It never names what a request sends: the sent id, the space tag and the embedding
// fingerprint keep the connection's own spelling, so a fold change can never move a vector space (decision 7 of the
// model-facts plan).
//
// The fold, in order and repeated to its fixed point, and nothing else:
//   1. an alias reads as its target, while the alias stays the id a request sends;
//   2. a trailing calendar date goes (`-2025-08-06`, `-20251101`, `@20251101`, before any `:variant`), so a dated
//      snapshot inherits its generation's facts;
//   3. a trailing `:latest` tag goes, because an untagged Ollama name is its `:latest` tag;
//   4. a dashed one-digit version pair reads dotted (`opus-4-5` is `opus-4.5`), only where each digit is a whole
//      `-`-delimited segment, so a size (`llama-3-8b`, `phi-3-4k`) or a four-digit tag (`gpt-4-0613`) never folds.
// A `:free` or `-free` serving, a `-preview` and every other suffix stays, so they remain distinct models.
// Case is kept: the row matchers compile case-blind, and a served name is case-sensitive on the servers that list it.

import { modelIdSchema } from "@orb/contracts/inference";
import type { LookupText, ModelId } from "@orb/kit/ids";

const LATEST_TAG = /(?<=.):latest$/u;
const YEAR = "20\\d{2}";
const MONTH = "(?:0[1-9]|1[0-2])";
const DAY = "(?:0[1-9]|[12]\\d|3[01])";
const CALENDAR_DATE = new RegExp(`(?<=.)(?:-${YEAR}-${MONTH}-${DAY}|[-@]${YEAR}${MONTH}${DAY})(?=(?::[^/:]+)?$)`, "u");
const DASHED_VERSION = /(?<=[-/])(v?[1-9])-(\d)(?=$|[-/:@])/gu;

function foldOnce(id: string): string {
  return id.replace(CALENDAR_DATE, "").replace(LATEST_TAG, "").replace(DASHED_VERSION, "$1.$2");
}

// One step can uncover another (a date behind a `:latest` tag), so the fold runs to its fixed point. Every step
// removes characters or turns a dash into a dot, so the loop ends.
function foldSpelling(id: string): string {
  let current = id;
  for (let next = foldOnce(current); next !== current; next = foldOnce(current)) {
    current = next;
  }
  return current;
}

/** The model key of `id`: its alias target when a catalog names one, with its spelling folded. Idempotent. */
export function modelKeyOf(id: LookupText<ModelId>, aliasTarget?: LookupText<ModelId>): ModelId {
  return modelIdSchema.parse(foldSpelling(aliasTarget ?? id));
}

/** Whether two ids name one model. */
export function sameModel(left: LookupText<ModelId>, right: LookupText<ModelId>): boolean {
  return modelKeyOf(left) === modelKeyOf(right);
}

/** The listed row naming `model`: its exact spelling first, so a list carrying both a snapshot and its generation
 *  answers each with its own row, then the first row whose key is the model's. A row whose id has no key (blank)
 *  names no model and is passed over; the list readers refuse such a row and name it on the warn line. */
export function findModel<Row extends { readonly id: string }>(rows: readonly Row[], model: LookupText<ModelId>): Row | undefined {
  const exact = rows.find((row) => row.id === model);
  if (exact !== undefined) {
    return exact;
  }
  const key = modelKeyOf(model);
  return rows.find((row) => {
    const listed = modelIdSchema.safeParse(foldSpelling(row.id));
    return listed.success && listed.data === key;
  });
}
