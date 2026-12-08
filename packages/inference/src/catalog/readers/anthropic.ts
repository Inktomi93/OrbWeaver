// The Anthropic Models API (`GET /v1/models`): each row's window, output ceiling, thinking types, efforts, image input,
// structured output and retirement, read for the advertised tier. Each row decodes alone; a field of the wrong shape
// states nothing and never costs its row. `pdf_input` is the `file` input: the Messages wire carries a PDF as a document.
import type { ModelListing, ProviderId, Wire } from "@orb/contracts/inference";
import { z } from "zod";
import { ANTHROPIC_KEY_HEADER, anthropicBaseUrl } from "#backends/anthropic-messages";
import { fetchJson, MODELS_PATH } from "#backends/http";
import { bareCatalogEntry, decodeRows, failedListing, listEnvelopeOf, listingOf, reportSkipped } from "#backends/wire";
import type { LimitField } from "#src/catalog/rows.ts";
import { overWindowCaps, refusedLimits, reportRefusedLimits, retirementOf, STATED_DATE, STATED_LIMIT, statedLimits } from "#src/catalog/rows.ts";
import type { ModelsDial } from "#src/contract/diagnostics.ts";
import { ProviderError } from "#src/contract/errors.ts";
import type { EndpointModel } from "#src/contract/runtime.ts";
import { listedIdSchema } from "#src/contract/runtime.ts";

const ANTHROPIC_WIRE: Wire = "anthropic-messages";
const VERSION_HEADER = "anthropic-version";
const API_VERSION = "2023-06-01";
const LIST_LABEL = "Anthropic models";
const WINDOW_FIELD: LimitField = ["max_input_tokens"];
const OUTPUT_FIELD: LimitField = ["max_tokens"];

/** A `{ supported }` flag; any other shape states nothing. */
const FLAG = z.object({ supported: z.boolean() }).strip().optional().catch(undefined);
/** A flag group whose other keys name members, each a flag of its own (`thinking.types`, `effort`). */
const MEMBERS = z.record(z.string(), z.unknown()).optional().catch(undefined);

const rowSchema = z.looseObject({
  id: listedIdSchema,
  ["display_name"]: z.string().min(1).optional().catch(undefined),
  ["max_input_tokens"]: STATED_LIMIT,
  ["max_tokens"]: STATED_LIMIT,
  capabilities: z
    .looseObject({
      thinking: z
        .looseObject({ supported: z.boolean().optional().catch(undefined), types: MEMBERS })
        .optional()
        .catch(undefined),
      effort: MEMBERS,
      ["image_input"]: FLAG,
      ["pdf_input"]: FLAG,
      ["structured_outputs"]: FLAG,
    })
    .optional()
    .catch(undefined),
  ["retires_at"]: STATED_DATE,
});
type RawRow = z.infer<typeof rowSchema>;

/** The widest page the Models API allows; its default is 20, which a key with more models would hide the rest behind. */
const PAGE_LIMIT = 1000;

const listSchema = z.looseObject({
  data: z.array(z.unknown()),
  ["has_more"]: z.boolean().optional().catch(undefined),
  ["last_id"]: z.string().nullish().catch(undefined),
});

/** The members of a flag group the list marks supported. */
function supportedMembers(group: Readonly<Record<string, unknown>> | undefined): string[] {
  return Object.entries(group ?? {}).flatMap(([name, flag]) => (FLAG.parse(flag)?.supported === true ? [name] : []));
}

// The row's own headers go last, as the chat model's do, so a header the row states wins.
function headersOf(dial: ModelsDial): Record<string, string> {
  const { secret } = dial;
  return { [VERSION_HEADER]: API_VERSION, ...(secret !== null && secret.length > 0 ? { [ANTHROPIC_KEY_HEADER]: secret } : {}), ...dial.headers };
}

/** What a row's `capabilities` block states: input, structured output, and the thinking types and efforts. */
function capabilityFactsOf(capabilities: RawRow["capabilities"]): Pick<EndpointModel, "input" | "structured" | "anthropic"> {
  if (capabilities === undefined) {
    return {};
  }
  const image = capabilities["image_input"];
  const pdf = capabilities["pdf_input"];
  const structured = capabilities["structured_outputs"];
  const { thinking, effort } = capabilities;
  const reasoning = {
    ...(thinking === undefined ? {} : { thinkingTypes: thinking.supported === false ? [] : supportedMembers(thinking.types) }),
    ...(effort === undefined ? {} : { efforts: FLAG.parse(effort)?.supported === false ? [] : supportedMembers(effort) }),
  };
  return {
    ...(image === undefined && pdf === undefined
      ? {}
      : { input: ["text", ...(image?.supported === true ? (["image"] as const) : []), ...(pdf?.supported === true ? (["file"] as const) : [])] }),
    ...(structured === undefined ? {} : { structured: structured.supported }),
    ...(Object.keys(reasoning).length === 0 ? {} : { anthropic: reasoning }),
  };
}

function endpointModelOf(row: RawRow): EndpointModel {
  const limits = statedLimits(row["max_input_tokens"], row["max_tokens"]);
  const retirement = retirementOf(row["retires_at"]);
  return {
    id: row.id,
    ...(row["display_name"] === undefined ? {} : { name: row["display_name"] }),
    contextLength: limits.window,
    ...(limits.output === undefined ? {} : { maxCompletionTokens: limits.output }),
    ...capabilityFactsOf(row.capabilities),
    ...(retirement === undefined ? {} : { retirement }),
  };
}

/** A draft may name no server yet; a list read needs one. */
function dialUrl(dial: ModelsDial): string {
  if (dial.baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${dial.label}: the connection carries no base URL` });
  }
  return dial.baseUrl;
}

/** Every model the key lists, with the facts each row states, across every page the list names. */
export async function fetchAnthropicModels(dial: ModelsDial, fetchImpl: typeof fetch): Promise<EndpointModel[]> {
  const listed: unknown[] = [];
  const cursors = new Set<string>();
  let afterId: string | undefined;
  do {
    const url = new URL(`${anthropicBaseUrl(dialUrl(dial))}${MODELS_PATH}`);
    url.searchParams.set("limit", String(PAGE_LIMIT));
    if (afterId !== undefined) {
      url.searchParams.set("after_id", afterId);
    }
    const result = await fetchJson({
      fetch: fetchImpl,
      url: url.toString(),
      headers: headersOf(dial),
      secrets: dial.secrets,
      label: dial.label,
      wire: ANTHROPIC_WIRE,
      signal: dial.signal,
    });
    const page = listEnvelopeOf(listSchema, result.json, dial.label);
    listed.push(...page.data);
    afterId = page["has_more"] === true ? (page["last_id"] ?? undefined) : undefined;
    if (afterId !== undefined) {
      if (cursors.has(afterId)) {
        throw new ProviderError({ kind: "invalid", retryable: false, message: `${dial.label}: the list repeated a page cursor` });
      }
      cursors.add(afterId);
    }
  } while (afterId !== undefined);
  const { rows, skipped } = decodeRows(listed, rowSchema);
  reportSkipped(dial.warn, LIST_LABEL, listed.length, skipped);
  reportRefusedLimits(dial.warn, LIST_LABEL, [...refusedLimits(listed, [WINDOW_FIELD, OUTPUT_FIELD]), ...overWindowCaps(listed, WINDOW_FIELD, OUTPUT_FIELD)]);
  return rows.map(endpointModelOf);
}

/** The model list for one dial, a saved row's or a draft's (`catalog/listing.ts`): each row's id, name, window, output
 *  ceiling, input and retirement as the picker reads them. */
export async function listAnthropicModels(dial: ModelsDial, fetchImpl: typeof fetch, provider: ProviderId): Promise<ModelListing> {
  try {
    const rows = await fetchAnthropicModels(dial, fetchImpl);
    const models = rows.map((row) => ({
      ...bareCatalogEntry({ id: row.id, name: row.name, contextLength: row.contextLength }),
      maxCompletionTokens: row.maxCompletionTokens ?? null,
      ...(row.input === undefined ? {} : { inputModalities: [...row.input] }),
      ...(row.retirement === undefined ? {} : { retirement: row.retirement }),
    }));
    return listingOf(models, { route: { provider, wire: ANTHROPIC_WIRE }, label: dial.label, warn: dial.warn });
  } catch (err) {
    // A catalog read failure is not a generation failure: the model pane reads `{ listed: false, reason }`, and an
    // explicit model still runs.
    return failedListing(err, dial.secrets);
  }
}
