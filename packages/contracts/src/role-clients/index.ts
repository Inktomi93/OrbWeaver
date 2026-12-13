// `@orb/contracts/role-clients` — the `RoleClients` composition seam: the bundle of BOUND-CALLABLE
// inference role functions the composition root mints ONCE at boot and threads through every
// consumer's deps. Downstream code never sees a credential literal or picks a model — it calls
// `clients.embed(text)` and gets a result.
// Mostly type-only: a bundle of functions isn't wire-serializable. The ONE exception is
// `responseFormatSchema`/`ResponseFormat` (D79) — the structured-output request vocabulary, minted
// zod-first HERE (not infra) because the summarize role's domain-facing options carry it and `contracts`
// cannot import infra (the package cake); the infra wire arms + `RolePresetParams`
// import it DOWN. Call-argument shapes (`RerankQuery`/`ImageEmbedInput`/`SummarizeInput`) live here rather
// than `contracts/providers` because that node holds only result shapes; the infra request shapes stay
// infra-internal.
// The derive roles below are the whole bundle — chat/generateImage reach the executor through their own doors,
// not here.

import type { AdmittedFunder, ModelId } from "@orb/kit/ids";
import type { WireReady } from "@orb/kit/json-schema";
import type { NonBlankText } from "@orb/kit/strings";
import { z } from "zod";
import type { Capability, CapabilityFacts, EmbedInputType } from "#inference";
import type { RolePresetParams } from "#preset";
import type { EmbedResult, RerankResult, SummarizeResult } from "#providers";

// The wire vocabulary lives in `ResponseFormat` (the type consumers import); the runtime
// schema itself is only referenced in type position here in contracts — infra's wire arms build their
// OWN literal against the shape rather than calling this validator, so the schema stays the type anchor.
// The structured-output request (D79) — one projection rule (`@orb/kit/json-schema`) fills `schema`, the
//  same shape every backend's wire arm maps. Never rides `toolChoice` (the two axes are separate). Minted
//  zod-first as the cross-boundary vocabulary; the caller's zod payload schema stays its runtime validator. A
//  caller states the schema only: how it goes out, and whether it fits, is the structured plan's (`@orb/inference`).
const responseFormatSchema = z.strictObject({
  /** Schema name (OpenAI `json_schema.name`; Anthropic tool name). */
  name: z.string(),
  description: z.string().optional(),
});
/** `schema` is PINNED to {@link WireReady} (the rest rides the zod infer): only `projectJsonSchema` output
 *  can fill it, so a raw/stored/unprojected schema at any structured-output send-site fails to typecheck —
 *  the compile-time enforcement of the wire-closure convention. The zod carries no `schema` key:
 *  nothing parses a `ResponseFormat`, so the pinned type is the only declaration. */
export type ResponseFormat = z.infer<typeof responseFormatSchema> & { schema: WireReady };

/** Image bytes or a filesystem path. Lib-clean: `Uint8Array | string` (a node `Buffer` IS a
 *  `Uint8Array`, so it still satisfies this; `string` = a path the image family reads). */
export type ImageInput = Uint8Array | string;

/** The query side of a rerank — a plain string, or text / image / combo for multimodal rerankers
 *  (Qwen3-VL-Reranker). Text-only families score on `text` and ignore `image` (no-op knob doctrine). */
export type RerankQuery = string | { text?: string | undefined; image?: ImageInput | undefined };

/** One rerank document: a CALLER-supplied id (not an array index — results stay stable across
 *  reorderings) plus at least one of text / image. */
export interface RerankDocument {
  id: string;
  text?: string | undefined;
  image?: ImageInput | undefined;
}

/** A joint image+text pair embedded into ONE vector (e.g. a card PNG plus its caption); only
 *  natively-multimodal families honor it. */
export interface ImageEmbedPair {
  image: ImageInput;
  text: string;
}

/** The credential-free call argument for `imageEmbed` — `Omit<ImageEmbedRequest, "credential" | "model" | "signal">`
 *  from the infra request, re-expressed as the cross-boundary input. Discriminate
 *  via `kind`: image-side / text-side (text→image search) / joint multimodal. `instruction` is the
 *  per-task hint for instruction-aware families; others ignore it. Only the text side reaches a wire: stored
 *  images embed under the fixed document instruction, because changing it would move the space. */
export type ImageEmbedInput =
  | { kind: "image"; input: ImageInput | ImageInput[]; instruction?: string | undefined }
  | { kind: "text"; input: string | string[]; instruction?: string | undefined }
  | {
      kind: "multimodal";
      input: ImageEmbedPair | ImageEmbedPair[];
      instruction?: string | undefined;
      /** Permit the same encoder's text tower when it cannot fuse pairs. Absent/false remains strict. */
      allowTextFallback?: boolean | undefined;
    };

/** The text arm of {@link ImageEmbedInput} for a text that is not blank, which a backend always answers with a vector. */
export type SoleImageTextInput = Omit<Extract<ImageEmbedInput, { kind: "text" }>, "input"> & { readonly input: NonBlankText };

/** One summarization task — an independent (system, user) pair so a batch can vary prompts. The
 *  credential-free counterpart of the infra `SummarizeRequestItem`. */
export interface SummarizeInput {
  systemPrompt: string;
  userPrompt: string;
  /** Optional image(s) on the user turn — vision-capable families attach them; text-only families
   *  ignore them. Bytes or a filesystem path. */
  images?: ImageInput[] | undefined;
}

/** The options a `structured` call takes: the role's preset sampling (`RolePresetParams`) plus the required schema (D79), carried however the
 *  structured plan picks for the bound model. Structured generation is a distinct task from prose summarization:
 *  the caller names it, nothing sniffs it. */
/** A rerank call's options: the `<Instruct>` an instruction-aware reranker reads (text-only families ignore it), and
 *  the caller's cancel. */
export interface RerankCallOptions<Signal> {
  readonly instruction?: string | undefined;
  readonly signal: Signal;
}

export interface StructuredOptions<Signal> extends RolePresetParams {
  responseFormat: ResponseFormat;
  signal: Signal;
}

/** The tasks a `RoleClients` bundle serves — the derive roles; chat/generateImage reach the executor
 *  through their own doors. `structured` RIDES the `summarize` binding (one Model-roles slot). */
export const ROLE_CLIENT_TASKS = ["embed", "rerank", "imageEmbed", "summarize", "structured"] as const;
export type RoleClientTask = (typeof ROLE_CLIENT_TASKS)[number];

/** What a task resolves to RIGHT NOW for the bundle's funder — model and capability in ONE
 *  object. The credential never rides. */
export interface ResolvedTaskView {
  readonly model: ModelId;
  readonly capability: Capability;
  /** The attempts behind each leaf of `capability`, which say whether a window or a width was guessed. */
  readonly facts: CapabilityFacts;
}

/** The per-FUNDER role-client bundle `roleClientsFor(funder, actor?)` mints: every callable resolves its task
 *  through the binding fold AT CALL TIME (a re-pointed binding governs the very next call), names its task at
 *  the call site, and never exposes a credential or a provider id. `resolved(task)` is the one read of WHAT a
 *  task resolves to — `null` when the fold ends in `no-connection`.
 *
 *  `Signal` is the caller's cancel, required on every call. It is a type parameter because this isomorphic
 *  package cannot name `AbortSignal`; the server binds it, and it has no default so no consumer can drop it. */
export interface RoleClients<Signal> {
  /** Text-embedding. Single string or array — result vectors are index-aligned. `inputType` is the
   *  asymmetric-retrieval hint ("query" vs "document"); symmetric embedders ignore it. */
  embed: (input: string | readonly string[], opts: { inputType?: EmbedInputType; instruction?: string; signal: Signal }) => Promise<EmbedResult>;
  /** Cross-encoder rerank. Documents carry caller ids; hits preserve them. `opts.instruction` is the
   *  per-task `<Instruct>` for instruction-aware rerankers; text-only families ignore it. */
  rerank: (query: RerankQuery, documents: RerankDocument[], opts: RerankCallOptions<Signal>) => Promise<RerankResult>;
  /** Batched PROSE summarization. Returns one item per input; pass non-empty user prompts only. */
  summarize: (inputs: readonly SummarizeInput[], opts: RolePresetParams & { signal: Signal }) => Promise<SummarizeResult>;
  /** Batched SCHEMA-CONSTRAINED generation — the one-shot structured primitive; `responseFormat` REQUIRED. */
  structured: (inputs: readonly SummarizeInput[], opts: StructuredOptions<Signal>) => Promise<SummarizeResult>;
  /** What `task` resolves to for this bundle's funder right now, or `null` (`no-connection`). */
  resolved: (task: RoleClientTask, signal: Signal) => Promise<ResolvedTaskView | null>;
}

/** The per-owner role-client bundle read: every domain that embeds, reranks or summarizes on a user's behalf asks
 *  for the bundle bound to that user's connections. */
export type RoleClientsFor<Signal> = (funder: AdmittedFunder) => Promise<RoleClients<Signal>>;
