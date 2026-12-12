// The sealed-backend contract: ONE backend per WIRE, typed by its wire (`Backend<W>`): it implements exactly the tasks
// its wire's row serves (`WIRE_DEFS[wire].serves`) and the diagnostics its wire answers (`WIRE_DIAGNOSTICS`), each
// taking a request whose connection is on that wire. A backend that misses one fails `tsc`, so dispatch looks a method
// up by type and never asks whether it exists.

import type { CredentialHealth } from "@orb/contracts/credentials";
import type { CaptureTarget, WireCapture } from "@orb/contracts/debug";
import type { ModelListing, RouteKey, Task, UserConnection, Wire, WiresServing, WireTask } from "@orb/contracts/inference";
import type {
  AccountCredits,
  EmbedResult,
  EndpointInspection,
  ImageEmbedResult,
  RerankResult,
  SoleEmbedResult,
  SoleImageEmbedResult,
  SummarizeResult,
  VerifyAuthResult,
} from "@orb/contracts/providers";
import type { InferenceTurnId, UserConnectionId, UserId } from "@orb/kit/ids";
import type { ChatRequest, ChatRequestOn, ChatResult, ChatWire } from "./chat.ts";
import type { DiagnosticRequest, ListModelsRequest } from "./diagnostics.ts";
import type {
  EmbedRequest,
  ImageEmbedRequest,
  ImageGenerateRequest,
  ImageGenerateResult,
  RerankRequest,
  SoleEmbedRequest,
  SoleImageEmbedRequest,
  StructuredRequest,
  SummarizeRequest,
} from "./roles.ts";

// Each backend method's request on wire `W`, and its result.
interface MethodShapes<W extends Wire> {
  readonly runChatTurn: { readonly req: ChatRequestOn<Extract<W, ChatWire>>; readonly res: ChatResult };
  readonly embed: { readonly req: EmbedRequest<Extract<W, WiresServing<"embed">>>; readonly res: EmbedResult };
  /** One text that is not blank: the backend parses its one vector out of the reply, so the answer has no null slot. */
  readonly embedSole: { readonly req: SoleEmbedRequest<Extract<W, WiresServing<"embed">>>; readonly res: SoleEmbedResult };
  readonly imageEmbedSole: { readonly req: SoleImageEmbedRequest<Extract<W, WiresServing<"imageEmbed">>>; readonly res: SoleImageEmbedResult };
  readonly rerank: { readonly req: RerankRequest<Extract<W, WiresServing<"rerank">>>; readonly res: RerankResult };
  readonly imageEmbed: { readonly req: ImageEmbedRequest<Extract<W, WiresServing<"imageEmbed">>>; readonly res: ImageEmbedResult };
  readonly summarize: { readonly req: SummarizeRequest<Extract<W, WiresServing<"summarize">>>; readonly res: SummarizeResult };
  /** Returns the SAME `SummarizeResult` — each item's `text` is the schema-conforming JSON. */
  readonly structured: { readonly req: StructuredRequest<Extract<W, WiresServing<"structured">>>; readonly res: SummarizeResult };
  readonly generateImage: { readonly req: ImageGenerateRequest<Extract<W, WiresServing<"generateImage">>>; readonly res: ImageGenerateResult };
  readonly probe: { readonly req: DiagnosticRequest<W>; readonly res: CredentialHealth };
  readonly accountCredits: { readonly req: DiagnosticRequest<W>; readonly res: AccountCredits };
  readonly inspect: { readonly req: DiagnosticRequest<W>; readonly res: EndpointInspection };
  readonly verifyAuth: { readonly req: DiagnosticRequest<W>; readonly res: VerifyAuthResult };
  readonly listModels: { readonly req: ListModelsRequest<W>; readonly res: ModelListing };
}

type BackendMethod = keyof MethodShapes<Wire>;

// The backend method that runs each task; total over `Task`, so a new task fails `tsc` here until it names one.
const TASK_METHOD = {
  chat: "runChatTurn",
  buddy: "runChatTurn",
  summarize: "summarize",
  structured: "structured",
  generateImage: "generateImage",
  embed: "embed",
  imageEmbed: "imageEmbed",
  rerank: "rerank",
} as const satisfies Readonly<Record<Task, BackendMethod>>;

// The method that answers one non-blank text for a task that embeds, which no task of its own names; `null` for a task
// with no such method. Total over `Task`, so a new task fails `tsc` here until it says.
const SOLE_METHOD = {
  chat: null,
  buddy: null,
  summarize: null,
  structured: null,
  generateImage: null,
  embed: "embedSole",
  imageEmbed: "imageEmbedSole",
  rerank: null,
} as const satisfies Readonly<Record<Task, BackendMethod | null>>;
type SoleMethodOf<T extends Task> = Exclude<(typeof SOLE_METHOD)[T], null>;

/** A server's checks that are no task: its key check, credit read, test request, sign-in check and model list. */
export type Diagnostic = Exclude<BackendMethod, (typeof TASK_METHOD)[Task] | SoleMethodOf<Task>>;

/** The diagnostics each wire's backend answers. A diagnostic is dispatched on the protocol the server states, so a
 *  wire's absence here is a refusal the caller can meet, read from this row. */
export const WIRE_DIAGNOSTICS = {
  "openai-compat": ["probe", "accountCredits", "inspect"],
  "anthropic-messages": ["probe", "listModels"],
  "google-generative-ai": ["probe", "listModels"],
  "agent-sdk": ["verifyAuth"],
  "local-light": [],
} as const satisfies Readonly<Record<Wire, readonly Diagnostic[]>>;

/** The wires whose backend answers diagnostic `D`. */
export type WiresAnswering<D extends Diagnostic> = { [W in Wire]: D extends (typeof WIRE_DIAGNOSTICS)[W][number] ? W : never }[Wire];

/** Every method wire `W`'s backend implements. */
export type WireMethods = {
  readonly [W in Wire]: (typeof TASK_METHOD)[WireTask<W>] | SoleMethodOf<WireTask<W>> | (typeof WIRE_DIAGNOSTICS)[W][number];
};

/** The methods every wire of `W` implements. `WireMethods[W]` of a union is the union of its members' methods, so a
 *  dispatch on a union wire also takes this: a method one of its backends lacks fails `tsc` at the call. */
export type MethodOfEvery<W extends Wire> = { [K in W]: (method: WireMethods[K]) => void }[W] extends (method: infer M) => void ? M : never;

/** The request method `M` of wire `W`'s backend takes. */
export type MethodRequest<W extends Wire, M extends BackendMethod> = MethodShapes<W>[M]["req"];
/** What method `M` answers. */
export type MethodResult<M extends BackendMethod> = MethodShapes<Wire>[M]["res"];

/** Method `M` of wire `W`'s backend. */
export type BackendFn<W extends Wire, M extends BackendMethod> = (req: MethodRequest<W, M>) => Promise<MethodResult<M>>;

/** The backend of wire `W`: every method its wire serves, each taking a request on that wire. Methods are property-style
 *  (no `this`) so a dispatcher can pull the function off and call it directly. */
export type Backend<W extends Wire> = { readonly [M in WireMethods[W]]: BackendFn<W, M> };

// The entry a send hands the capture sink: a `WireCapture` before the ring stamps its time, every member stated.
// `body` is the backend's own wire vocabulary, secret-scrubbed by value before it is handed over
// (`transport.includeBody` can carry key-in-body auth); the agent-sdk wire has no observable HTTP body, so its `body`
// is the SDK query input and it carries no response members.
type WireCaptureEntry = { readonly [K in keyof Omit<WireCapture, "at" | "chatId" | "buddyStep">]: WireCapture[K] } & {
  readonly chatId: WireCapture["chatId"];
  readonly buddyStep: WireCapture["buddyStep"];
};

/** The send-boundary hook a backend calls with the final request, so the fidelity harness reads the real wire.
 *  Compose-injected, never a module global. */
export type WireCaptureSink = (entry: WireCaptureEntry) => void;

/** One send a capture scope judges: the route and connection that make it, and the turn it belongs to. */
export interface WireCaptureSend {
  readonly route: RouteKey;
  readonly connectionId: UserConnectionId;
  /** The turn a retry or a replay shares with its first send. Absent on a call with no turn of its own (a probe, an
   *  embedding), which counts as one turn by itself. */
  readonly turnId: InferenceTurnId | undefined;
}

/** Which sends the capture sink sees. A runtime given no scope captures every send its sink is given, the server-wide
 *  switch; a scope narrows that to the sends it admits. Judged once per call, where the call's transport is built. */
export interface WireCaptureScope {
  readonly admits: (send: WireCaptureSend) => boolean;
}

/** The scope a runtime built with `captureWireScoped` holds, and the control an operator drives it with. Nothing is
 *  captured until something is armed. */
export interface WireCaptureControl extends WireCaptureScope {
  /** Capture the next `turns` turns of the target, beside whatever is already armed. */
  readonly arm: (target: CaptureTarget, turns: number) => void;
  /** Stop every armed capture. */
  readonly disarm: () => void;
  /** Each armed target with the turns it still captures. */
  readonly armed: () => readonly { readonly target: CaptureTarget; readonly remaining: number }[];
}

/** The registry the runtime builds: every wire, holding its backend where its `needs` were present and `undefined` where they were not. A task that resolves
 *  to an absent wire fail-closes (an operator error, never a silent default). */
export type BackendRegistry = { readonly [W in Wire]: Backend<W> | undefined };

/** The runtime's canonical ownership check, before opening a stored connection's private fields. */
export type ReadOwnedExecutionConnection = (connectionId: UserConnection["id"], ownerId: UserId) => Promise<UserConnection>;

/** The bound task surface — `createProviderExecutor(registry)` returns this. Consumers call these with a
 *  `Resolved` connection and never see a wire or a backend. */
export interface ProviderExecutor {
  readonly runChatTurn: (req: ChatRequest) => Promise<ChatResult>;
  readonly embed: (req: EmbedRequest) => Promise<EmbedResult>;
  readonly embedSole: (req: SoleEmbedRequest) => Promise<SoleEmbedResult>;
  readonly rerank: (req: RerankRequest) => Promise<RerankResult>;
  readonly imageEmbed: (req: ImageEmbedRequest) => Promise<ImageEmbedResult>;
  readonly imageEmbedSole: (req: SoleImageEmbedRequest) => Promise<SoleImageEmbedResult>;
  readonly summarize: (req: SummarizeRequest) => Promise<SummarizeResult>;
  readonly structured: (req: StructuredRequest) => Promise<SummarizeResult>;
  readonly generateImage: (req: ImageGenerateRequest) => Promise<ImageGenerateResult>;
}
