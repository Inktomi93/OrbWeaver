// Package-internal runtime and composition shapes. `src/contract/` is @orb/inference's one type home; implementation
// modules import these downward and the package root re-exports only the public subset.

import type { CredentialExecutionEvidence, CredentialExecutionWitness, ResolvedSecret } from "@orb/contracts/credentials";
import type { BeginEmbeddingAccounting } from "@orb/contracts/embeddings";
import type { Principal } from "@orb/contracts/identity";
import type {
  BindingActor,
  BindingActorKey,
  BuiltinProviderId,
  ConnectionBinding,
  DocumentUpload,
  LocalLightCpuHost,
  LocalLightCpuPercent,
  LocalLightDevice,
  LocalLightEmbedDtype,
  LocalLightQueryWorker,
  LocalTextEncoding,
  ProviderDef,
  ProviderId,
  RerankOnnx,
  ResolvedRouteFeatures,
  RoutableTask,
  Task,
  UserConnection,
} from "@orb/contracts/inference";
import {
  chatApiSchema,
  generationInputModalitySchema,
  modalitySchema,
  modelCatalogEntrySchema,
  PREFILL_MODES,
  samplingCapabilitySchema,
  TOOL_CHOICE_FORM_FLAGS,
  tokenPricingSchema,
  VLLM_PROVIDER_ID,
} from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ImageInput } from "@orb/contracts/role-clients";
import type { SettingsKvPort } from "@orb/contracts/settings";
import type { WordListView } from "@orb/contracts/word-lists";
import type { IdSource, ModelId, PluginId, UserConnectionId, UserCredentialId, UserId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import type { RandomSource } from "@orb/kit/macro";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import { z } from "zod";
import type { SessionEntryWriter } from "./agent.ts";
import type { AgentSdkNativeOptions, AgentSdkQuery, AgentSdkSpawn, ReplaceableSessionStore } from "./agent-sdk-native.ts";
import type { WireCaptureSink } from "./backend.ts";
import type { FailureCause, ProviderErrorKind, ProviderScrubSet } from "./errors.ts";
import type { Resolved } from "./resolved.ts";
import type { EmbedRequest, RoleClientsWithSignal } from "./roles.ts";
import type { QuotedFields } from "./sanitize.ts";
import type { OwnPart, ScrubbedWarning } from "./scrubbed.ts";
import type { ImageToPng } from "./wire.ts";
import type { WordedIntent } from "./words.ts";

export interface SpanAttrs {
  readonly [key: string]: string | number | boolean | undefined;
}

/**
 * A span's or span event's attributes as a call names them: every key a name the code spells, every value an own part
 * ({@link OwnPart}) or absent. Spans and their events reach the trace ring and the debug trace route, so a server's
 * word, an error's message or a key carrying an endpoint URL goes through the scrubber first, as a log field does.
 */
export type OwnSpanAttrs<Attrs> = string extends keyof Attrs
  ? never
  : { readonly [Key in keyof Attrs]: OwnPart<Exclude<Attrs[Key], undefined>> | Extract<Attrs[Key], undefined> };

export type SpanFn = <T, const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs> = Record<never, never>>(
  name: string,
  fn: () => Promise<T> | T,
  attrs?: Attrs,
) => Promise<T>;

type SuperviseDetached = <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(name: string, attrs: Attrs, operation: () => unknown) => void;

/** Annotates the active span with {@link OwnSpanAttrs}. */
export type AddSpanEvent = <const Attrs extends Readonly<Record<string, string | number | boolean>> & OwnSpanAttrs<Attrs>>(name: string, attrs: Attrs) => void;

/** The plugin install a manifest provider row comes from. An admin row names its admin at the store write. */
export interface PluginRowSource {
  readonly plugin: PluginId;
  readonly pluginName: string;
}

/** What a spawn needs from the connection: WHOSE runtime dir, WHICH credential and the row whose `auth` says what that
 *  credential is. The catalog warm runs before a full `Resolved` exists, so this is the narrow shape both it and a turn
 *  hand in. */
export type SpawnIdentity = Pick<Resolved, "ownerId" | "credential" | "provider">;

/** Where one agent-sdk child keeps its writable state: the owner's subscription directory, or one per API-key credential,
 *  because the runtime writes the key's organization caches there (D372). */
export type ClaudeRuntimeScope = { readonly tool: "claude" } | { readonly tool: "claude-api"; readonly credentialId: UserCredentialId };

export const LOCAL_LIGHT_MODEL_SLOTS = ["rerank", "embed"] as const satisfies readonly Task[];
export type LocalLightModelSlot = (typeof LOCAL_LIGHT_MODEL_SLOTS)[number];

/** What the local-light model cache is configured with, and what its worker thread is started with: the one list
 *  the dep, the in-thread cache config and the worker's `workerData` extend, so a member added here reaches all
 *  three. */
export interface LocalLightWorkerOptions {
  readonly kernelModule?: string | undefined;
  readonly cpuPercent?: LocalLightCpuPercent | undefined;
  readonly cpuHost?: LocalLightCpuHost | undefined;
  readonly device?: LocalLightDevice | undefined;
  readonly embedDtype?: LocalLightEmbedDtype | undefined;
  readonly cacheDir?: string | undefined;
  readonly allowRemoteModels?: boolean | undefined;
}

/** How one rerank call is served, from the bound model's capability: the window every pair is cut to, and the
 *  curated ONNX serving (head, file, dtype, revision), or none for the export convention. */
export interface LocalLightRerankServing {
  readonly maxInputTokens: number;
  readonly onnx: RerankOnnx | undefined;
}

/** The inference seam the task files depend on — raw un-normalized vectors; task files own L2 + MRL. */
export interface LocalLightModelCache {
  readonly embedTexts: (
    modelId: ModelId,
    texts: readonly string[],
    inputType?: EmbedRequest["inputType"],
    encoding?: LocalTextEncoding,
  ) => Promise<Float32Array[]>;
  /** Every pair is cut to `serving.maxInputTokens` real tokens; `serving.onnx` picks the head, file and dtype. */
  readonly scorePairs: (modelId: ModelId, query: string, documents: readonly string[], serving: LocalLightRerankServing) => Promise<number[]>;
  readonly embedImages: (modelId: ModelId, images: readonly ImageInput[]) => Promise<Float32Array[]>;
  /** `inputType` marks a person's query, which the scheduler runs ahead of queued indexing, as for {@link LocalLightModelCache.embedTexts}. */
  readonly embedClipTexts: (
    modelId: ModelId,
    texts: readonly string[],
    inputType?: EmbedRequest["inputType"],
    encoding?: LocalTextEncoding,
  ) => Promise<Float32Array[]>;
  /** Warm a slot's memos WITHOUT running inference — the prefetch's whole surface. `onnx` as in `scorePairs`. */
  readonly preload: (slot: LocalLightModelSlot, modelId: ModelId, onnx?: RerankOnnx) => Promise<void>;
  /** Whether the latest load of any part of this model (weights, tokenizer, processor) failed and no later
   *  load of that part has succeeded — the availability verdict's input. */
  readonly loadFailed: (modelId: ModelId) => boolean;
}

const REACHABILITY_STATES = ["up", "down", "asleep"] as const;
export type Reachability = (typeof REACHABILITY_STATES)[number];
/** The server an endpoint reachability read dials, and the connection whose verdict it is. */
export interface ReachabilityTarget {
  /** The connection the verdict is held for: a probe under a new credential replaces that connection's old entry. */
  readonly connectionId: UserConnectionId;
  readonly baseUrl: string;
  readonly secret: string | null;
  readonly headers: Readonly<Record<string, string>> | undefined;
  /** The connection's credential literals: each read carries the key, and a server may echo it back in its refusal. */
  readonly secrets: ProviderScrubSet;
  /** The row's declared sleep pair, which names the path to read and the key the reply states it under. */
  readonly sleep: ResolvedRouteFeatures["sleep"];
}
export type ReachabilityProbe = (target: ReachabilityTarget) => Promise<Reachability>;

/** A listed model id. A blank one names no model and has no model key, so a row carrying one is unreadable. */
export const listedIdSchema = z.string().regex(/\S/u, "the id is blank").pipe(brandedId("ModelId"));

/** One sampler default a server states for an unset knob: a scalar or a string list. */
export const serverDefaultValueSchema = z.union([z.number(), z.string(), z.boolean(), z.array(z.string())]);

const endpointModelSchema = z
  .object({
    id: listedIdSchema,
    /** The display name a hosted list states beside the id. */
    name: z.string().min(1).optional(),
    contextLength: z.number().positive().nullable(),
    /** The model's price where a hosted list states both halves of it. */
    pricing: tokenPricingSchema.optional(),
    /** The smallest window the server runs a model at whose window it does not state, where the server's own
     *  defaults bound it. The advertised tier assumes it in place of the generic floor; never a reading. */
    contextFloor: z.number().int().positive().optional(),
    /** The model's trained maximum where the server states it; a server that clamps to it runs no larger window. */
    contextTrained: z.number().int().positive().optional(),
    kind: modelCatalogEntrySchema.shape.kind,
    google: modelCatalogEntrySchema.shape.google,
    retirement: modelCatalogEntrySchema.shape.retirement,
    minimumPlan: modelCatalogEntrySchema.shape.minimumPlan,
    maxCompletionTokens: modelCatalogEntrySchema.shape.maxCompletionTokens,
    /** An embedder's vector width, where the server's native model info states it. */
    embeddingDims: z.number().int().positive().optional(),
    /** The longest input, in tokens, the server's embedding route takes for this model, where the server states it or
     *  a refusal names it. Not `contextLength`: llama.cpp also bounds a pooled embedder by its physical batch, and
     *  KoboldCpp's window is its text model's. */
    embedInputTokens: z.number().int().positive().optional(),
    /** The most inputs one embeddings request may carry for this model, where a hosted list states it. */
    embedMaxInputs: z.number().int().positive().optional(),
    /** Whether the embedder honours a `dimensions` request, where a hosted list states it. */
    embedTruncatable: z.boolean().optional(),
    /** The longest query and document pair, in tokens, the server's rerank route takes for this model, where a hosted
     *  list states it. Not `contextLength`: a local server bounds a pooled reranker by its physical batch. */
    rerankInputTokens: z.number().int().positive().optional(),
    /** What a chat turn may carry, where the server's native model info states it (D292). Absent ⇒ not stated. */
    input: z.array(generationInputModalitySchema).optional(),
    /** What the model returns, where a hosted list states a model that does not answer in text (an image model).
     *  Absent ⇒ not stated, and the floor's text stands. */
    output: z.array(modalitySchema).optional(),
    /** The request fields a hosted list says the model takes (`supported_parameters`), in OpenRouter's vocabulary.
     *  Absent ⇒ not stated. */
    supportedParameters: z.array(z.string()).optional(),
    /** The samplers a hosted list declares the model takes, in our knob vocabulary with their spans (NanoGPT's
     *  `sampling_parameters`). Absent ⇒ not stated. */
    sampling: samplingCapabilitySchema.optional(),
    /** The server states the model takes `tools[]`; `parallel` only where it states that too. `false`: the list carries the
     *  model and states it takes none. Absent ⇒ not stated. */
    tools: z.union([z.object({ parallel: z.boolean() }).strip(), z.literal(false)]).optional(),
    /** The server states the model thinks before it answers, so its thinking can be switched (Ollama's `thinking`
     *  capability, which `think` turns off). Absent ⇒ not stated. */
    thinks: z.literal(true).optional(),
    /** The server's version is at or past the build that added JSON-schema constrained output. Absent ⇒ not stated. */
    structured: z.boolean().optional(),
    /** Which tool choices the SERVER honours: `required`, a named function, `none`, and `parallel_tool_calls`. Each maps
     *  one-to-one onto the capability's per-mode tool-choice facts. Absent ⇒ not stated. */
    toolChoice: z
      .object({ ...TOOL_CHOICE_FORM_FLAGS, parallel: z.boolean(), engine: z.literal(true).optional() })
      .strip()
      .optional(),
    /** The chat apis the server's list says serve this model natively, for a route whose `features.listGated` admits only
     *  those. Absent ⇒ the list states none. */
    servedApis: z.array(chatApiSchema).optional(),
    /** The model's thinking controls as its server describes them (Ollama `/api/show` `thinking`): the boolean and named
     *  values `think` takes, and the one an omitted `think` runs, absent where the server does not say. Absent ⇒ not
     *  stated; `thinks` alone names no level. */
    thinking: z
      .object({ values: z.array(z.union([z.boolean(), z.string()])).min(1), default: z.union([z.boolean(), z.string()]).optional() })
      .strip()
      .optional(),
    /** The thinking types and effort levels the Anthropic Models API marks supported, in its own words
     *  (`capabilities.thinking.types`, `capabilities.effort`); an empty list says none. Absent ⇒ not stated. */
    anthropic: z
      .object({ thinkingTypes: z.array(z.string()).optional(), efforts: z.array(z.string()).optional() })
      .strip()
      .optional(),
    /** Whether the server continues a delivered trailing assistant row as sent today: `deliver` = it continues,
     *  `none` = it closes the turn and starts a new one. Measured per model where the server can render a prompt. */
    prefill: z.enum(PREFILL_MODES).optional(),
    /** The server's sampler defaults for an unset knob, in the server's own key spelling (llama.cpp
     *  `/props` `default_generation_settings.params`, an Ollama Modelfile's `PARAMETER` lines). Data only. */
    serverDefaults: z.record(z.string(), serverDefaultValueSchema).optional(),
    /** llama.cpp's `chat_template_caps`: what the loaded chat template can render. */
    templateCaps: z.record(z.string(), z.boolean()).optional(),
    /** The chat template text the server renders with (KoboldCpp `/props`). */
    chatTemplate: z.string().optional(),
    /** The reply length the server uses when a request sets none (KoboldCpp `--defaultgenamt`). */
    defaultReplyTokens: z.number().int().positive().optional(),
    /** The server renders chat through the model's jinja template (KoboldCpp `--jinja`) rather than an adapter. */
    jinja: z.boolean().optional(),
    /** This model's own probes (kind, measured width, prefill) have run, and the read that states its kind answered. A
     *  list warmed for another model on the same server carries the server facts only, so the model is probed on its
     *  first resolve; one whose kind read did not answer is asked again on the next. */
    probed: z.literal(true).optional(),
  })
  .strip();
export type EndpointModel = z.infer<typeof endpointModelSchema>;

// The local servers a detecting row can identify, each named by the id of the built-in row that reads it.
const DETECTED_SERVERS = ["koboldcpp", "llama-cpp", "lm-studio", "ollama", VLLM_PROVIDER_ID] as const satisfies readonly BuiltinProviderId[];

// The model proxies a detecting row can identify. A proxy is never the server it fronts: the server behind it is a
// per-model fact, read at the proxy's own path for that model.
const DETECTED_PROXIES = ["llama-swap"] as const;

/** A detecting row's cached server probe: the server it identified as, or `null` for a server that answered
 *  and is none of the known local servers; a proxy is named apart, with no server of its own. */
export const detectedServerSchema = z.object({ server: z.enum(DETECTED_SERVERS).nullable(), proxy: z.enum(DETECTED_PROXIES).optional() }).strip();
export type DetectedServer = z.infer<typeof detectedServerSchema>;
export interface DetectionProbe {
  readonly server: NonNullable<DetectedServer["server"]>;
  readonly path: string;
  /** `text` reads a short plain-text answer; every other probe reads JSON. */
  readonly body?: "text";
  readonly schema: Pick<z.ZodType, "safeParse">;
}
export const endpointModelsSchema = z.array(endpointModelSchema) satisfies z.ZodType<EndpointModel[]>;

export type BindRoleClients = (funder: Principal, actor?: BindingActor) => RoleClientsWithSignal;

/** What one live fetch for a mirror answered. A `partial` answer lost part of what the mirror holds (one of a
 *  catalog's lists), so it carries no `complete` field and the mirror can neither cache nor store it. `missing` names
 *  the lists it lost where a mirror's lists are named (`Missing`); a mirror with no named lists states an empty one. */
export type MirrorFetch<T, Missing = unknown> =
  | { readonly complete: T }
  | { readonly partial: T; readonly reason: string; readonly missing: readonly Missing[] };

/** One catalog mirror warm: the value it now holds, or why the live fetch failed, already scrubbed of the
 *  secrets that warm dialed with. Every caller coalesced onto one warm shares this one answer, so the reason is
 *  scrubbed where the secret is known, never by a later reader. The resolve path degrades on `ok: false`; the
 *  model-list read lists `partial` when a fetch answered part of its lists, and otherwise reports the reason as
 *  its `listed: false` reason. `partial` is null, and `missing` empty, when the fetch answered nothing. */
export type MirrorWarm<T, Missing = unknown> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string; readonly partial: T | null; readonly missing: readonly Missing[] };

// The secret a model-list read dials with: the CALLER's saved credential by id (re-read through the credentials
// domain, never hand-minted), or a raw key typed into a draft that has not been saved yet.
type CatalogSecret = { readonly credentialId: UserCredentialId | null } | { readonly key: string };

/** A model-list read for a connection that may not exist yet. A saved row reads through the same shape, so
 *  there is one catalog read. `baseUrl` is an `auth: endpoint` row's own server; a hosted provider's fixed URL
 *  wins over it. */
export interface CatalogDraft {
  readonly principal: Principal;
  /** The row the caller may use, already judged by the door that built the draft. */
  readonly provider: ProviderDef;
  readonly secret: CatalogSecret;
  readonly baseUrl: string | null;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /** The caller wants the server at `baseUrl` named, where its row detects: a draft being authored asks, a saved row's
   *  picker does not, so a re-list never spends the identification probes. */
  readonly detectServer: boolean;
  /** The model the draft would run, which names the server behind a model proxy: that server is a per-model fact. */
  readonly model?: string | undefined;
  readonly signal: AbortSignal;
}

/** A log line's fields as a sink receives them, already checked at the call by {@link OwnLogFields}. */
export type LogFields = Readonly<Record<string, unknown>>;

// The values the scrubber built, each admitted whole: a walked record, a typed failure, a warning.
type WholeLogValue = QuotedFields | FailureCause | ScrubbedWarning;

// Whether some whole-admitted member is assignable back to `Value`, so `Value` adds no member of its own. An intersection
// or a subclass extends its brand: `QuotedFields & { raw: string }` and an `Object.assign` onto a rebuilt error are
// `WholeLogValue`s that carry a raw string beside the brand.
type AddsNoMember<Value> = true extends (
  WholeLogValue extends infer Member
    ? Member extends unknown
      ? [Member] extends [Value]
        ? true
        : never
      : never
    : never
)
  ? true
  : false;

// A record walked field by field. A value with no key the type can name (`{}`, `object`, a function) may hold anything
// at run time, so it is refused.
type OwnLogRecord<Value> = [keyof Value] extends [never] ? never : OwnLogFields<Value>;

// One field's value: a value the scrubber built and nothing added to it, an absent value, an own part, or a list or record
// of those at any depth. A widened `string` is `never` under any field name, so provider text reaches a field only
// through the scrubber. An `Error` the scrubber did not rebuild, or a built value with members of its own, is read as a
// record, and its methods and raw strings refuse it.
// SECURITY: the walked record is admitted by its brand, never by its shape: `any` is assignable to every shape, so a
// record holding an `any` at depth would pass a shape test whole.
type OwnLogValue<Value> = unknown extends Value
  ? never
  : Value extends null | undefined
    ? Value
    : Value extends WholeLogValue
      ? AddsNoMember<Value> extends true
        ? Value
        : OwnLogRecord<Value>
      : Value extends string | number | bigint | boolean
        ? OwnPart<Value>
        : Value extends object
          ? OwnLogRecord<Value>
          : never;

/**
 * Every field of `Fields` as a log line takes it, whatever its name: scrubbed text, a typed failure, or one of the app's
 * own values (a literal or closed union, a parsed brand, a number, a flag), at any depth.
 *
 * @remarks SECURITY: an operator log gets pasted into bug reports. Naming the fields that carry a server's words left every
 * other name open to provider text, so the rule reads values, never names. `any` fields are `never`. A record
 * {@link QuotedFields} names is taken whole by its brand: the scrubber walked every leaf and key of it. Any other record
 * keyed by `string` is refused, because its keys are runtime values no type judges.
 *
 * A TS-`private` field is outside `keyof`, so no type sees it while a log serializer prints it: a class instance whose
 * public members are all own values passes with its private fields unread. A method refuses an instance, so the gap is a
 * class with no methods; log such a value through {@link quotedFields}.
 */
export type OwnLogFields<Fields> = unknown extends Fields
  ? never
  : Fields extends QuotedFields
    ? [QuotedFields] extends [Fields]
      ? Fields
      : never
    : string extends keyof Fields
      ? never
      : { readonly [Field in keyof Fields]: OwnLogValue<Fields[Field]> };

/** One log level: fields, then a message the code names or the scrubber minted. */
type LogLine = <const Fields extends LogFields, const Message extends string>(
  fields: Fields & OwnLogFields<Fields>,
  message: Message & OwnPart<Message>,
) => void;

export interface InferenceLog {
  readonly debug: LogLine;
  readonly info: LogLine;
  readonly warn: LogLine;
  readonly error: LogLine;
}

export interface SnapshotStore {
  readonly read: (key: string) => Promise<string | null>;
  readonly write: (key: string, value: string) => Promise<void>;
  /** Drop every persisted snapshot whose key starts with `prefix` — an invalidation that outlives the process,
   *  since a mirror re-reads its snapshot on the next cold warm (a restart) and a stale row would answer. */
  readonly deletePrefix: SettingsKvPort["deletePrefix"];
}

/** The by-id read exposes scope before decoding stored JSON, so corrupt foreign bytes cannot hide a mismatch. */
export interface StoredConnectionRead {
  readonly ownerId: UserId;
  readonly parse: () => UserConnection;
}

export interface ConnectionStore {
  readonly get: (id: UserConnection["id"]) => Promise<StoredConnectionRead | null>;
}

export interface BindingStore {
  readonly lookup: (args: BindingActorKey & { readonly task: RoutableTask }) => Promise<ConnectionBinding | null>;
}

/** The store's read: the deployment-wide admin rows, and one entry per claim an enabled install serves,
 *  carrying that owner's own definition of the `plugin:` id (D147, D265 — it serves only that owner). */
export interface ProviderSnapshot {
  readonly rows: readonly ProviderDef[];
  readonly installs: readonly { readonly ownerId: UserId; readonly row: ProviderDef }[];
}

export interface ProviderStore {
  readonly list: () => Promise<ProviderSnapshot>;
  /** Insert the deployment's admin definition of `row.id`; `false` when that id already has one. */
  readonly createAdmin: (row: ProviderDef, admin: UserId) => Promise<boolean>;
  /** Replace the admin definition of `row.id`, keeping who added it; `false` when no admin row of that id has
   *  `row`'s endpoint (wire, dialect, auth, base URL). */
  readonly updateAdmin: (row: ProviderDef) => Promise<boolean>;
  readonly removeAdmin: (id: ProviderId) => Promise<boolean>;
  readonly replacePlugin: (
    rows: readonly ProviderDef[],
    pluginId: PluginId,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly conflictingId: ProviderId }>;
  readonly removePlugin: (pluginId: PluginId) => Promise<void>;
}

/** One parsed document on one key: the bytes' sha-256 hex and how the server parsed them. */
export interface DocumentUploadKey {
  readonly credentialId: UserCredentialId;
  readonly contentHash: string;
  readonly purpose: DocumentUpload["purpose"];
}

/** The file ids a server's document upload returned, kept so a document is uploaded, and billed, once per key. */
export interface DocumentUploadStore {
  readonly find: (key: DocumentUploadKey) => Promise<string | null>;
  /** Land the upload's charge on its owner's spend, and keep the id in the same write only while the key still holds the
   *  material the upload sent: a key replaced meanwhile may sign in to another account, which cannot read the file. */
  readonly record: (
    upload: DocumentUploadKey & {
      readonly ownerId: UserId;
      readonly executionWitness: CredentialExecutionWitness;
      readonly fileId: string;
      readonly costUsd: number;
      readonly estimated: boolean;
    },
  ) => Promise<void>;
  /** Drop the stored id when it is still this one; the charge it paid stays on the ledger. */
  readonly forget: (stored: DocumentUploadKey & { readonly fileId: string }) => Promise<void>;
}

/** The security events the runtime records: a connection id that is not the funder's own. */
type InferenceSecurityEvent = "connection_owner_mismatch";

/** Reads the owner's Word lists library lists by name, for a turn's expansion of a preset's attached lists. */
export type ReadWordListsOp = (ownerId: UserId, names: readonly string[]) => Promise<readonly WordListView[]>;

/** Expand `intent`'s word lists for a turn on `connection` that leaves `names` alone: the one read of the turn's lists.
 *  The caller hands the result to the turn-route door and to the send.
 *  @param names - the names the send states, or `null` only where no room stands behind the send and so none exist.
 *  A slop list expands into bias only beside names, so a mint without the send's names can answer another route. */
export type WordedIntentOp = (connection: Resolved, intent: UserIntent, names: readonly string[] | null) => Promise<WordedIntent>;

export interface InferenceDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly scheduleTimeoutUnref: ScheduleOp;
  readonly beginEmbeddingAccounting: BeginEmbeddingAccounting;
  readonly now: Clock;
  readonly log: InferenceLog;
  readonly span: SpanFn;
  readonly superviseDetached: SuperviseDetached;
  readonly addSpanEvent?: AddSpanEvent | undefined;
  readonly securityEvent?: ((kind: InferenceSecurityEvent, fields: Readonly<Record<string, unknown>>) => void) | undefined;
  readonly env: {
    readonly claudeExecutable?: string | undefined;
    readonly hostEnvAllowlist: () => Readonly<Record<string, string>>;
    /** The environment an inheriting child takes (the local-light Worker): the process environment without the
     *  server's secrets and the agent SDK child's reserved keys. */
    readonly childProcessEnv: () => Readonly<Record<string, string>>;
  };
  readonly app: { readonly name: string; readonly url: string };
  readonly snapshotStore: SnapshotStore;
  readonly documentUploads: DocumentUploadStore;
  /** The owner's Word lists library lists with these names (D358); a name the owner holds no list under is absent. */
  readonly readWordLists: ReadWordListsOp;
  readonly resolveCredential: (args: {
    readonly credentialId: UserCredentialId | null;
    readonly ownerId: UserId;
    readonly providerId: ProviderId;
  }) => Promise<ResolvedSecret>;
  readonly onAuthFailed?:
    | ((
        args: CredentialExecutionEvidence & {
          readonly ownerId: UserId;
          readonly errorKind: ProviderErrorKind;
          readonly errorMessage: string;
        },
      ) => Promise<void>)
    | undefined;
  /** A warm changed the server facts held for one of this owner's rows. Fired after the warm, never for a read that
   *  dialed nothing or found what it already held. */
  readonly onFactsChanged: (ownerId: UserId) => void;
  readonly connections: ConnectionStore;
  readonly bindings: BindingStore;
  readonly providerStore: ProviderStore;
  readonly captureWire?: WireCaptureSink | undefined;
  /** Capture only what an operator armed on the runtime's `wireCapture`. Absent or false ⇒ the sink sees every send, the
   *  server-wide switch. Meaningless without a sink. */
  readonly captureWireScoped?: boolean | undefined;
  readonly captureWireReply?: boolean | undefined;
  readonly imageToPng?: ImageToPng | undefined;
  readonly agentSdk: {
    readonly query?: AgentSdkQuery;
    readonly spawnClaudeCodeProcess?: AgentSdkSpawn;
    readonly native?: AgentSdkNativeOptions;
    readonly sessionStore?: ReplaceableSessionStore | undefined;
    readonly sessionWriter?: SessionEntryWriter | undefined;
  };
  readonly userRuntimeDir: (ownerId: UserId, scope: ClaudeRuntimeScope) => string;
  /** The empty directory an agent-sdk spawn starts in: the runtime reports its working directory and repository state
   *  to the model, so it must never be the server's own. */
  readonly agentSdkCwd: () => string;
  /** The directory holding the plugin every agent-sdk spawn loads, written with `AGENT_SDK_PLUGIN_FILES`: it keeps the
   *  runtime's host-context reminders out of every request. */
  readonly agentSdkPlugin: () => string;
  /** `queryWorker` is the host's pool choice, read on the host and never sent to a worker. */
  readonly localLight?:
    | (LocalLightWorkerOptions & { readonly cache?: LocalLightModelCache | undefined; readonly queryWorker?: LocalLightQueryWorker | undefined })
    | undefined;
  readonly sdkFetch: typeof fetch;
  readonly random: RandomSource;
  /** The ids the SDK factories mint where a reply names none, such as a Gemini tool call. */
  readonly ids: IdSource;
}
