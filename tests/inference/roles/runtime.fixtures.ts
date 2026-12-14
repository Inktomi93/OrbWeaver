import { createHash } from "node:crypto";
import type {
  Capability,
  ConnectionTransportDoc,
  DeclaredCapability,
  DeclaredRoute,
  GenerationCapability,
  ProviderDef,
  RouteBodyTransport,
  Task,
} from "@orb/contracts/inference";
import {
  BUILTIN_PROVIDERS,
  declaredCapabilitySchema,
  declaredRouteKeysOf,
  endpointFeaturesSchema,
  providerDefSchema,
  splitEndpointFeatures,
  taskDef,
} from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import type { UserId } from "@orb/kit/ids";
import type { JsonObject } from "@orb/kit/json";
import type { ScheduleOp } from "@orb/kit/time";
import type { ControlledTimers, ProviderDefFlatInput } from "@orb/testkit/iso";
import { createControlledTimers, createFrozenClock, makeCapability, makeGenerationCapability, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness as composeServerRoot } from "@orb/testkit/node/composed";
import { resolvedFor, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { builtinImageBaseUrl } from "#inference/plan/providers.ts";

type ConnectionFields = Omit<Parameters<ServerTestHarness["services"]["connection"]["create"]>[0], "principal">;

export const RUNTIME_KEY = "synthetic-runtime-fixture-key";
// A synthetic subscription token of the real shape: the runtime fixture's oauthToken rows must carry one, so it cannot
// be an env read.
// ast-grep-ignore: ts-hardcoded-secret
export const RUNTIME_TOKEN = "sk-ant-oat01-0123456789abcdef0123456789abcdef";
export const RUNTIME_ENDPOINT = "http://127.0.0.1:8703/v1";

/** A Messages-wire server pointed at OpenRouter, whose response replay covers `/messages`: the row states the replay, as
 *  the built-in OpenRouter row does, and the direct Anthropic row on the same wire states none. */
export const OPENROUTER_MESSAGES: ProviderDef = providerDefSchema.parse({
  id: "openrouter-messages",
  label: "OpenRouter Messages",
  auth: "apiKey",
  baseUrl: "https://openrouter.ai/api",
  catalog: "url",
  metered: true,
  features: { responseReplay: "openrouter-headers" },
  routes: [{ wire: "anthropic-messages", apis: ["anthropic-messages"] }],
});

const ESC = String.fromCodePoint(0x1b);
const RIGHT_TO_LEFT_OVERRIDE = String.fromCodePoint(0x20_2e);
const MARKUP = "<img src=x onerror=alert(1)>";

/** NanoGPT 403 bodies in its live shapes. A structured `error.code` that names the key judges it; a model the account
 *  cannot use, and words alone, judge nothing. The chat turn and the key check read each the same way. */
export const NANOGPT_FORBIDDEN_BODIES = {
  wrongKey: { error: { message: "Invalid session", type: "invalid_api_key", code: "invalid_api_key", status: 403 } },
  missingKey: { error: { message: "Invalid Authentication", type: "invalid_request_error", code: "missing_api_key", status: 403 } },
  unsupportedModel: { error: { message: "Model vendor/chat-model is not supported", type: "invalid_request_error", code: "model_not_supported" } },
  keyWordsOnly: { error: "Invalid API key" },
} as const;

/** Each UTF-16 unit as a `\uXXXX` escape, the way an encoder that escapes everything writes it in a JSON string. */
function jsonEscapedUnits(text: string): string {
  return Array.from({ length: text.length }, (_, index) => `\\u${text.charCodeAt(index).toString(16).padStart(4, "0")}`).join("");
}

/** A refusal's words as they sit inside a JSON string on the wire, every hazard spelled as a `\u` escape so only a
 *  decode reveals it: a markup tag, ESC colour codes, a right-to-left override, and the fixture key with its first
 *  character escaped. `visible` is the text a clean message still shows; `keyTail` is what an undecoded key leaves. */
export const ESCAPED_HAZARD_WORDS = {
  wire: [
    jsonEscapedUnits(MARKUP),
    `${jsonEscapedUnits(ESC)}[31mRED${jsonEscapedUnits(ESC)}[0m`,
    `${jsonEscapedUnits(RIGHT_TO_LEFT_OVERRIDE)}gpj.exe`,
    `${jsonEscapedUnits(RUNTIME_KEY.slice(0, 1))}${RUNTIME_KEY.slice(1)}`,
  ].join(" "),
  visible: ["RED", "gpj.exe"],
  keyTail: RUNTIME_KEY.slice(1),
} as const;

/** The `metadata.user_id` Anthropic correlates one account on. Spelled here rather than read from its producer: a
 *  control that called the producer would pass on any digest it returned, and this value must outlive a rewrite of it. */
export function anthropicOwnerDigest(ownerId: UserId): string {
  return createHash("sha256").update(`orbweaver:anthropic-metadata-user-id:v1:${ownerId}`).digest("hex");
}

/** The package suites' root builder: the composed graph, ids and debug log, with this fixture's scripted DNS. Only external bytes and address resolution are scripted. */
export function createRuntimeRoot(options: ServerHarnessOptions = {}): Promise<ServerTestHarness> {
  return composeRebuiltRoot(options);
}

async function composeRebuiltRoot(options: ServerHarnessOptions = {}): Promise<ServerTestHarness> {
  return await composeServerRoot({
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: {
      resolver: (hostname) => {
        if (hostname === "box.local" || hostname === new URL(RUNTIME_ENDPOINT).hostname) {
          return Promise.resolve(["127.0.0.1"]);
        }
        const hosted = BUILTIN_PROVIDERS.flatMap((provider) => [provider.baseUrl, builtinImageBaseUrl(provider.id)]);
        if (hosted.some((url) => url !== undefined && new URL(url).hostname === hostname)) {
          return Promise.resolve([PUBLIC_PEER_ADDRESS]);
        }
        throw new Error(`unscripted runtime-fixture DNS lookup: ${hostname}`);
      },
    },
    ...options,
  });
}

/** Keep root interval/unref scheduling intact while controlling the task's injected idle window; `unref` also hands the
 *  schedule the deadlines the runtime arms through its unref seam, such as the agent-sdk catalog's. */
function runtimeTimers(schedule: ScheduleOp, unref: boolean): ControlledTimers {
  return { ...createControlledTimers(createFrozenClock()), timeout: schedule, ...(unref ? { timeoutUnref: schedule } : {}) };
}

export interface RequestedWindow {
  readonly ms: number;
  readonly live: () => boolean;
  readonly fire: () => void;
}

/** Observe the root's real scheduling asks; the test, never a global clock, chooses when each fires. */
export function observeRuntimeTimers(options: { readonly unref?: boolean } = {}): {
  readonly timers: ControlledTimers;
  readonly next: (select: (window: RequestedWindow) => boolean, signal: AbortSignal) => Promise<RequestedWindow>;
} {
  const pending: RequestedWindow[] = [];
  let changed = Promise.withResolvers<void>();
  const schedule: ScheduleOp = (callback, ms) => {
    let active = true;
    pending.push({
      ms,
      live: () => active,
      fire: () => {
        if (active) {
          active = false;
          callback();
        }
      },
    });
    changed.resolve();
    return (): void => {
      active = false;
    };
  };
  return {
    timers: runtimeTimers(schedule, options.unref === true),
    next: async (select, signal): Promise<RequestedWindow> => {
      while (true) {
        signal.throwIfAborted();
        const index = pending.findIndex((window) => window.live() && select(window));
        if (index !== -1) {
          const window = pending.splice(index, 1)[0];
          if (window !== undefined) {
            return window;
          }
        }
        changed = Promise.withResolvers<void>();
        const cancelled = Promise.withResolvers<void>();
        const onAbort = (): void => cancelled.reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        try {
          await Promise.race([changed.promise, cancelled.promise]);
        } finally {
          signal.removeEventListener("abort", onAbort);
        }
      }
    },
  };
}

/** Author the model facts shared by these wire scripts through the canonical capability builders. */
export function generationCapability(overrides: Partial<GenerationCapability> = {}): Capability {
  return makeCapability(
    makeGenerationCapability({
      reasoning: { mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high"], displayModes: ["summarized"] },
      sampling: { temperature: { min: 0, max: 1 } },
      input: ["text"],
      tools: { parallel: true },
      output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text"] },
      context: { window: 200_000 },
      turns: { assistantPrefill: false, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: true },
      ...overrides,
    }),
  );
}

/**
 * A capability that documents the prompt-cache key, the breakpoint format and the stated retentions, so a control the
 * settings ask for is earned and a missing one is a defect and not a setting. The default states both retentions the
 * OpenAI rows document.
 */
export function retentionStatingCapability(
  retentions: NonNullable<NonNullable<GenerationCapability["turns"]>["promptCacheRetentions"]> = ["in_memory", "24h"],
): Capability {
  return generationCapability({
    turns: {
      assistantPrefill: false,
      midConversationSystem: false,
      historySystemRows: false,
      roleHandlingFloor: "strict",
      explicitPromptCache: false,
      promptCacheFormat: "openai-breakpoint",
      providerImplicitPromptCache: true,
      promptCacheKey: true,
      promptCacheRetentions: retentions,
    },
  });
}

/** Persist the caller's real credential and connection, then let production resolve their authority. */
export async function runtimeConnection<T extends Task>(
  root: ServerTestHarness,
  task: T,
  fields: Omit<ConnectionFields, "credentialId"> & { readonly key?: string; readonly owner?: UserId },
): Promise<Resolved<T>> {
  const { key, owner = root.ownerId, ...connection } = fields;
  const principal = await root.principalFor(owner);
  const credential = key === undefined ? null : await root.services.credentials.add({ principal, provider: fields.providerId, key });
  const row = await root.services.connection.create({ ...connection, principal, credentialId: credential?.id ?? null });
  const { resolved } = await root.app.runtime.resolve({ signal: new AbortController().signal, principal, task, connectionId: row.id, reach: "held" });
  return resolvedFor(resolved, task);
}

export interface WireConnectionInput<T extends Task> extends Omit<ConnectionFields, "baseUrl" | "credentialId" | "declared" | "transport"> {
  readonly task: T;
  readonly baseUrl?: string | null;
  readonly key?: string;
  /** The account that funds this connection; the root's owner unless a case names another. */
  readonly owner?: UserId;
  readonly capability?: Capability;
  /** Features as a row author writes them; the fixture mints them through the production parse. */
  readonly declaredFeatures?: ProviderDefFlatInput["features"];
  /** Extra body fields the connection sends on every route of its row. */
  readonly extras?: JsonObject;
  /** The connection's headers and reply map, and a body pair it sends on every route of its row. */
  readonly transport?: ConnectionTransportDoc & RouteBodyTransport;
  readonly declared?: DeclaredCapability;
}

/** One declared entry per key the row's resolve reads, each carrying the same statements: the case states them for the
 *  connection, not for one route. */
function everyRouteEntry(provider: ProviderDef, entry: Omit<DeclaredRoute, "route">): readonly DeclaredRoute[] {
  if (Object.keys(entry).length === 0) {
    return [];
  }
  return declaredRouteKeysOf(provider).map((route) => ({ route, ...entry }));
}

/** The stored declaration a wire case writes: the server's own features in `server`, and the route-scoped statements
 *  on every route of the row. */
function wireDeclared(
  provider: ProviderDef,
  kind: Capability["kind"],
  input: Pick<WireConnectionInput<Task>, "capability" | "declaredFeatures" | "extras" | "transport">,
): DeclaredCapability {
  const { server, api } = splitEndpointFeatures(endpointFeaturesSchema.parse({ detectServer: false, ...input.declaredFeatures }));
  const { includeBody, excludeBody } = input.transport ?? {};
  const body = { ...(includeBody === undefined ? {} : { includeBody }), ...(excludeBody === undefined ? {} : { excludeBody }) };
  const routes = everyRouteEntry(provider, {
    ...(api === undefined ? {} : { features: api }),
    ...(input.extras === undefined ? {} : { extras: input.extras }),
    ...(Object.keys(body).length === 0 ? {} : { transport: body }),
  });
  return declaredCapabilitySchema.parse({ kind, ...input.capability, server, ...(routes.length === 0 ? {} : { routes }) });
}

/** The test's model declaration is stored data; production owns every fold and authority decision. */
export function wireConnection<T extends Task>(root: ServerTestHarness, input: WireConnectionInput<T>): Promise<Resolved<T>> {
  const { task, key, capability: _capability, declaredFeatures: _declaredFeatures, declared, extras: _extras, transport, ...fields } = input;
  const provider = root.app.runtime.providers.registry.get(input.providerId, root.ownerId);
  if (provider === undefined) {
    throw new Error(`the wire fixture names no registered provider: ${input.providerId}`);
  }
  const defaultBaseUrl = provider.auth === "endpoint" ? RUNTIME_ENDPOINT : null;
  const defaultKey = provider.auth === "oauthToken" ? RUNTIME_TOKEN : RUNTIME_KEY;
  return runtimeConnection(root, task, {
    ...fields,
    baseUrl: input.baseUrl === undefined ? defaultBaseUrl : input.baseUrl,
    allowBackground: input.allowBackground ?? true,
    ...(key === undefined && provider.auth !== "apiKey" && provider.auth !== "oauthToken" ? {} : { key: key ?? defaultKey }),
    // The row states the kind its task names, as a stated capability does, so its create reads no model list either.
    ...(transport?.headers === undefined && transport?.responseMap === undefined
      ? {}
      : {
          transport: {
            ...(transport.headers === undefined ? {} : { headers: transport.headers }),
            ...(transport.responseMap === undefined ? {} : { responseMap: transport.responseMap }),
          },
        }),
    declared: declared ?? wireDeclared(provider, taskDef(task).kind, input),
  });
}

/** The package suites' root under the shared harness's name: the composed graph with this fixture's scripted DNS. */
export async function createServerHarness(options: ServerHarnessOptions = {}): Promise<ServerTestHarness> {
  return await composeRebuiltRoot(options);
}
