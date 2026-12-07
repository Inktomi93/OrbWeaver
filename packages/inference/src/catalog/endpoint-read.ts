// The reads every endpoint-list reader shares: the bounded list read, a server's native read and probe, the per-model
// probes' requests, and the row helpers that merge stated facts. A native read is optional evidence: a server that
// does not answer it still lists, the reason goes to `warn`, and the facts stay unreported.

import type { GenerationInputModality } from "@orb/contracts/inference";
import { parseModalities } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import { z } from "zod";
import { sameModel } from "#identity";
import { deadlineSignal } from "../backends/http/abort-flatten.ts";
import { authHeaders, fetchJson, SERVER_READ_TIMEOUT_MS, serverRootOf } from "../backends/http/fetch-json.ts";
import type { EndpointFetchArgs } from "../contract/catalog.ts";
import type { FetchJsonArgs, FetchJsonResult } from "../contract/http.ts";
import type { EndpointModel } from "../contract/runtime.ts";
import type { UnknownModalities } from "./rows.ts";

export const listSchema = z.looseObject({ data: z.array(z.unknown()) });

export function isProbeModel(args: EndpointFetchArgs, id: string): boolean {
  return args.probeModel !== undefined && sameModel(id, args.probeModel);
}

/** One read that loads nothing on the server, bounded by {@link SERVER_READ_TIMEOUT_MS} and the caller's cancel. */
export async function boundedRead(args: EndpointFetchArgs, read: Omit<FetchJsonArgs, "fetch" | "secrets" | "signal" | "wire">): Promise<unknown> {
  const deadline = deadlineSignal(args.signal, SERVER_READ_TIMEOUT_MS, args.scheduleTimeout);
  try {
    return (await fetchJson({ ...read, wire: "openai-compat", fetch: args.fetch, secrets: args.secrets, signal: deadline.signal })).json;
  } finally {
    deadline.dispose();
  }
}

/** A list of names; a member that is not a string is dropped, the rest kept. */
export const STATED_NAMES = z
  .array(z.unknown())
  .transform((values) => values.filter((value): value is string => typeof value === "string"))
  .optional()
  .catch(undefined);

/** The modality words a row states that the closed modality tuple lacks, for each row that states any. The row mappers
 *  drop them with the rest of a list they cannot read, so the reader names them on the catalog warn line. */
export function unknownInputWords<Row extends { readonly id: string }>(
  rows: readonly Row[],
  listedOf: (row: Row) => readonly string[] | undefined,
): UnknownModalities[] {
  return rows.flatMap((row) => {
    const words = [...new Set(parseModalities(listedOf(row)).unknown)];
    return words.length === 0 ? [] : [{ row: row.id, words }];
  });
}

type NativeRead = (path: string, body?: unknown) => Promise<unknown>;

export function nativeReader(args: EndpointFetchArgs): NativeRead {
  const root = serverRootOf(args.baseUrl);
  const headers = authHeaders(args.secret, args.headers);
  return (path, body) =>
    boundedRead(args, {
      url: `${root}${path}`,
      ...(body === undefined ? {} : { method: "POST" as const, body }),
      headers,
      label: `${args.modelInfoApi ?? "endpoint"} ${path}`,
    });
}

/** A native request whose STATUS is the answer (a 501 refusal, a 400 naming the missing field), so a non-2xx,
 *  a redirect and a body that is not JSON are returned rather than thrown. Only a server that does not answer
 *  at all throws. Every caller reads the status or a zod `safeParse` of `json`. */
export async function probeNative(args: EndpointFetchArgs, path: string, body: unknown): Promise<FetchJsonResult> {
  const deadline = deadlineSignal(args.signal, MODEL_PROBE_TIMEOUT_MS, args.scheduleTimeout);
  try {
    return await fetchJson({
      fetch: args.fetch,
      url: `${serverRootOf(args.baseUrl)}${path}`,
      method: "POST",
      headers: authHeaders(args.secret, args.headers),
      body,
      secrets: args.secrets,
      signal: deadline.signal,
      wire: "openai-compat",
      label: `${args.modelInfoApi ?? "endpoint"} ${path}`,
      answerAnyStatus: true,
    });
  } finally {
    deadline.dispose();
  }
}

/** The bound on a probe that may load or wake the model to answer (a render, an embedding, a rerank). */
const MODEL_PROBE_TIMEOUT_MS = 120_000;
/** A trailing assistant row the server continues renders with this text as the prompt's last. */
const PREFILL_MARK = "PREFILLMARK";
export const OPENAI_EMBEDDINGS_PATH = "/v1/embeddings";

/** What the per-model probes send. */
export const LOCAL_SERVER_PROBES = {
  prefillMessages: [
    { role: "user", content: "hi" },
    { role: "assistant", content: PREFILL_MARK },
  ],
  embedInput: "a",
} as const;

/** Whether a rendered prompt leaves the trailing assistant row open (the server continues it). */
export function prefillOf(rendered: unknown): EndpointModel["prefill"] {
  if (typeof rendered !== "string") {
    return;
  }
  return rendered.trimEnd().endsWith(PREFILL_MARK) ? "deliver" : "none";
}

const embeddingResponseSchema = z.looseObject({ data: z.array(z.looseObject({ embedding: z.array(z.number()) })).min(1) });

/** An embedder's width, measured: the length of the vector it returns (a server's `n_embd` is the hidden size). */
export async function measuredWidth(args: EndpointFetchArgs, model: string): Promise<number | undefined> {
  const answer = await probeNative(args, OPENAI_EMBEDDINGS_PATH, { model, input: LOCAL_SERVER_PROBES.embedInput });
  const parsed = embeddingResponseSchema.safeParse(answer.json);
  const width = parsed.success ? parsed.data.data[0]?.embedding.length : undefined;
  return width === undefined || width === 0 ? undefined : width;
}

/** One native read. A server that does not answer it (an older build, a proxy exposing only `/v1`) still
 *  lists its models; the reason goes to the warn sink and the facts stay unreported. */
export async function nativeRead<T>(args: EndpointFetchArgs, run: () => Promise<T>): Promise<T | null> {
  // the native read is optional evidence beside a list that already answered; the failure goes to `args.warn`,
  // which both builders (`warmEndpoint` in index.ts, `endpointListing` in listing.ts) wire to the structured warn line, and the facts degrade to "not reported", which the capability marks assumed.
  // Ends if a caller needs the native facts to list a model, or builds EndpointFetchArgs without `warn`.
  try {
    return await run();
  } catch (err) {
    args.warn?.(`${args.modelInfoApi ?? "endpoint"} model info unavailable: ${errorMessage(err)}`);
    return null;
  }
}

const VERSION_RE = /\d+(?:\.\d+)*/u;

function versionParts(version: string): number[] | undefined {
  const match = VERSION_RE.exec(version);
  return match === null ? undefined : match[0].split(".").map((part) => Number.parseInt(part, 10));
}

/** A dotted version at or past a floor, by numeric segment; `undefined` when the string carries no number. */
export function versionAtLeast(version: string | undefined, floor: string): boolean | undefined {
  const parts = version === undefined ? undefined : versionParts(version);
  const floorParts = versionParts(floor) ?? [];
  if (parts === undefined) {
    return;
  }
  for (const [index, floorPart] of floorParts.entries()) {
    const part = parts[index] ?? 0;
    if (part !== floorPart) {
      return part > floorPart;
    }
  }
  return true;
}

export function listedWindow(row: Pick<EndpointModel, "contextLength">): number | undefined {
  const parsed = POSITIVE_INT.safeParse(row.contextLength);
  return parsed.success ? parsed.data : undefined;
}

export function withStated(row: EndpointModel, facts: Partial<EndpointModel>): EndpointModel {
  const stated = Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined && value !== null));
  return { ...row, ...stated, contextLength: row.contextLength ?? facts.contextLength ?? null };
}

export const POSITIVE_INT = z.number().int().positive();

/** A model's carriable modality set from its projector flags, text always first. */
export function modalitiesOf(flags: { readonly vision?: boolean | undefined; readonly video?: boolean | undefined }): GenerationInputModality[] {
  return ["text", ...(flags.vision === true ? ["image" as const] : []), ...(flags.video === true ? ["video" as const] : [])];
}
