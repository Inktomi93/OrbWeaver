// The parts the hosted list readers share (`packages/inference/src/catalog/readers/nanogpt.ts`,
// `packages/inference/src/catalog/readers/literouter.ts`, `packages/inference/src/catalog/readers/deepseek.ts`).

import type { GenerationInputModality } from "@orb/contracts/inference";
import { generationInputOf } from "@orb/contracts/inference";
import { z } from "zod";
import { authHeaders, openAiPath } from "#backends/http";
import { decodeRows, listEnvelopeOf, reportSkipped } from "#backends/wire";
import { parseModalities } from "#capability";
import type { ScrubbedText } from "#contract";
import type { EndpointFetchArgs } from "../contract/catalog.ts";
import type { EndpointModel } from "../contract/runtime.ts";
import { boundedRead, listSchema, modalitiesOf } from "./endpoint-read.ts";
import type { LimitField } from "./rows.ts";
import { overWindowCaps, refusedLimits, reportRefusedLimits } from "./rows.ts";

// A hosted list states each model's facts as fields beside its id. Every field parses alone, so a value of the wrong
// shape states nothing and never takes its neighbours with it, and no single row fails the list. The one exception is
// the field that says whether a row is a chat model: a malformed one drops its row, so it never lists as chat.

/** A flag whose absence is a statement: a capabilities block that leaves it out says the model lacks it. `null` marks a
 *  value of the wrong shape, which states nothing. */
export const OMITTABLE_FLAG = z.boolean().nullable().optional().catch(null);

/** The tools a hosted list's row states through its tool flag: the model takes them where the flag is set, and takes
 *  none where the row's capabilities block leaves it unset, so a family row cannot claim tools the service will not
 *  carry. A row with no block, or a malformed flag, states nothing. */
export function listedTools(block: object | undefined, flag: boolean | null | undefined, parallel: boolean): EndpointModel["tools"] {
  if (block === undefined || flag === null) {
    return;
  }
  return flag === true ? { parallel } : false;
}
export const STATED_PRICE = z.number().nonnegative().nullable().optional().catch(undefined);

const PER_MILLION = 1_000_000;

// A listed price is the provider's data. A figure past this is far above any hosted price: a list error, and an
// estimate from it would print a nonsense cost.
const MAX_LISTED_USD_PER_TOKEN = 0.01;

function plausiblePerToken(usd: number): number | undefined {
  return Number.isFinite(usd) && usd <= MAX_LISTED_USD_PER_TOKEN ? usd : undefined;
}

/** A per-million price a list states, or nothing when it is past what a hosted price can be. */
export function plausiblePerMillion(perMillion: number | null | undefined): number | undefined {
  return perMillion === null || perMillion === undefined || plausiblePerToken(perMillion / PER_MILLION) === undefined ? undefined : perMillion;
}

const PER_THOUSAND = 1000;

export function perMillionOfThousand(perThousand: number | null | undefined): number | undefined {
  return perThousand === null || perThousand === undefined ? undefined : plausiblePerMillion(perThousand * (PER_MILLION / PER_THOUSAND));
}

export function listedPriceOf(
  promptPerMillion: number | null | undefined,
  completionPerMillion: number | null | undefined,
  cache: { readonly read?: number | undefined; readonly write?: number | undefined } = {},
): EndpointModel["pricing"] {
  // Every rate passes the one plausibility gate, the cache rates as much as the turn's own.
  const input = plausiblePerMillion(promptPerMillion);
  const output = plausiblePerMillion(completionPerMillion);
  const cacheRead = plausiblePerMillion(cache.read);
  const cacheWrite = plausiblePerMillion(cache.write);
  // Half a price prices nothing: an estimate needs both rates, and a blank one is unpriced, never free.
  if (input === undefined || output === undefined) {
    return;
  }
  return {
    inputPerMTok: input,
    outputPerMTok: output,
    ...(cacheRead === undefined ? {} : { cacheReadPerMTok: cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWritePerMTok: cacheWrite }),
  };
}

/** What a turn may carry: the list's carriable modality names where it states known ones, else its image and video
 *  flags. */
export function hostedInput(
  listed: readonly string[] | undefined,
  flags: { readonly vision?: boolean | undefined; readonly video?: boolean | undefined },
): GenerationInputModality[] | undefined {
  if (listed !== undefined) {
    const carriable = generationInputOf(parseModalities(listed).modalities);
    if (carriable.length > 0) {
      return carriable;
    }
  }
  if (flags.vision === undefined && flags.video === undefined) {
    return;
  }
  return modalitiesOf(flags);
}

/** A hosted list's rows the schema reads. A row it cannot read costs that row alone, and the skip is named on the warn
 *  line, as every list reader names one. */
export async function hostedRows<T>(
  args: EndpointFetchArgs,
  read: { readonly path: string; readonly label: ScrubbedText; readonly limits?: { readonly window: LimitField; readonly output: LimitField } },
  schema: z.ZodType<T>,
): Promise<T[]> {
  const listed = await boundedRead(args, { url: openAiPath(args.baseUrl, read.path), headers: authHeaders(args.secret, args.headers), label: read.label });
  const raw = listEnvelopeOf(listSchema, listed, read.label, args.secrets).data;
  const { rows, skipped } = decodeRows(raw, schema);
  reportSkipped(args, read.label, raw.length, skipped);
  if (read.limits !== undefined) {
    const { window, output } = read.limits;
    reportRefusedLimits(args, read.label, [...refusedLimits(raw, [window, output]), ...overWindowCaps(raw, window, output)]);
  }
  return rows;
}
