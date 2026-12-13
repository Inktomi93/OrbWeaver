import type { EmbeddingTask } from "@orb/contracts/embeddings";
import { ownFunderOf } from "@orb/contracts/identity";
import type { FactsReach, ProviderId, Task, TokenPricing } from "@orb/contracts/inference";
import { builtinProvider, declaredCapabilitySchema, RERANK_REQUEST, TASKS, taskDef, WIRE } from "@orb/contracts/inference";
import { CLAUDE_OAUTH_TOKEN_ENV } from "@orb/contracts/preset";
import type { DbClient } from "@orb/db";
import type { InferenceDeps, InferenceRuntime, ProviderExecutor, Resolved } from "@orb/inference";
import type { LookupText, UserCredentialId } from "@orb/kit/ids";
import { jsonValueSchema } from "@orb/kit/json";
import { projectJsonSchema } from "@orb/kit/json-schema";
import type { AppCaller, Fixtures } from "@orb/testkit/node";
import { test as baseTest } from "@orb/testkit/node";
import { backfillCustomBake, freshDb, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import type { SdkScriptSpawn } from "@orb/testkit/node/helpers";
import { createSdkProcessSpawner, resolvedFor, TEST_BASE_URL, TEST_PROVIDER_ID, terminalSseLine, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";

export { seedRecallRoom as fundingRoom } from "@orb/testkit/node/composed";

export const FUNDING_MODEL = "funding-model";
export const FUNDING_KEY = "funding-test-key";
/** The search units every scripted rerank reports, which a per-search-unit fee multiplies. */
export const FUNDING_RERANK_SEARCH_UNITS = 2;

export interface FundingProvider {
  readonly calls: string[];
  readonly requests: string[];
  readonly authorizations: (string | null)[];
  readonly requestBodies: string[];
  readonly errors: Error[];
  readonly fetch: typeof fetch;
  readonly span: InferenceDeps["span"];
  embedding: (model: string, vector: readonly number[]) => void;
  /** The cost the provider states on each embedding and rerank response, as OpenRouter does; none until set. */
  embeddingCost: (usd: number) => void;
  /** Stop stating search units on rerank responses, as a server that bills none does. */
  omitSearchUnits: () => void;
  reply: (text: string) => void;
  image: (bytes: Uint8Array) => void;
  toolReply: (name: string, argumentsJson: string) => void;
  status: (status: number) => void;
  statusFor: (path: string, status: number, skip?: number) => void;
  wrapFailures: (wrap: boolean) => void;
  cancelFailures: (controller: AbortController | null) => void;
  holdChatStream: () => { readonly fail: (error: Error) => Promise<void> };
  holdAuthenticationFailure: () => { readonly reached: Promise<void>; readonly release: () => void };
}

export interface FundingSdk {
  readonly tokens: (string | undefined)[];
  readonly children: ReturnType<SdkScriptSpawn>[];
  readonly spawn: SdkScriptSpawn;
  readonly onSpawn: (observe: () => void) => void;
}

export interface FundingDriver {
  client: DbClient | null;
}

function urlOf(input: Parameters<typeof fetch>[0]): URL {
  if (typeof input === "string") {
    return new URL(input);
  }
  return input instanceof URL ? input : new URL(input.url);
}

async function bodyOf(input: Parameters<typeof fetch>[0], init: Parameters<typeof fetch>[1]): Promise<string | null> {
  if (typeof init?.body === "string") {
    return init.body;
  }
  return input instanceof Request ? await input.clone().text() : null;
}

function authenticationFailure(status: number): Response {
  return Response.json(
    { error: { message: "the scripted provider rejected this request", type: "authentication_error", code: "invalid_api_key" } },
    { status },
  );
}

function embeddingResponse(body: string | null, vectors: ReadonlyMap<string, readonly number[]>, statedCostUsd: number | null): Response {
  if (body === null) {
    throw new Error("the physical embedding request carried no body");
  }
  const request = jsonValueSchema.parse(JSON.parse(body));
  if (request === null || typeof request !== "object" || Array.isArray(request)) {
    throw new Error("the physical embedding request carried no object body");
  }
  const input = request["input"];
  const messages = request["messages"];
  const model = request["model"];
  if (typeof model !== "string") {
    throw new Error("the physical embedding request carried no model");
  }
  if (input === undefined && !Array.isArray(messages)) {
    throw new Error("the physical embedding request carried neither text inputs nor multimodal messages");
  }
  const count = Array.isArray(input) ? input.length : 1;
  return Response.json({
    object: "list",
    model: vectors.has(model) ? model : FUNDING_MODEL,
    data: Array.from({ length: count }, (_value, index) => ({ object: "embedding", index, embedding: vectors.get(model) ?? [1, 0, 0] })),
    usage: { ["prompt_tokens"]: count, ["total_tokens"]: count, ...(statedCostUsd === null ? {} : { cost: statedCostUsd }) },
  });
}

function createFundingProvider(): FundingProvider {
  const calls: string[] = [];
  const requests: string[] = [];
  const authorizations: (string | null)[] = [];
  const requestBodies: string[] = [];
  const errors: Error[] = [];
  const vectors = new Map<string, readonly number[]>();
  let embeddingCostUsd: number | null = null;
  let searchUnits: number | null = FUNDING_RERANK_SEARCH_UNITS;
  let reply = JSON.stringify({ answer: "funded" });
  let image = "AA==";
  let toolReply: { readonly name: string; readonly argumentsJson: string } | null = null;
  let status = 200;
  const pathStatuses = new Map<string, { readonly status: number; skip: number }>();
  let wrap = false;
  let cancellation: AbortController | null = null;
  let heldStream: Response | null = null;
  let heldAuth: { readonly reached: PromiseWithResolvers<void>; readonly reply: PromiseWithResolvers<Response> } | null = null;
  const chatResponse = (body: string | null): Response => {
    if (heldStream !== null) {
      const response = heldStream;
      heldStream = null;
      return response;
    }
    const request = body === null ? null : jsonValueSchema.parse(JSON.parse(body));
    const offered = request !== null && typeof request === "object" && !Array.isArray(request) ? request["tools"] : undefined;
    const hasTool =
      toolReply !== null &&
      Array.isArray(offered) &&
      offered.some((tool) => {
        if (tool === null || typeof tool !== "object" || Array.isArray(tool)) {
          return false;
        }
        const definition = tool["function"];
        return definition !== null && typeof definition === "object" && !Array.isArray(definition) && definition["name"] === toolReply?.name;
      });
    const delta =
      toolReply === null || !hasTool
        ? `{"content":${JSON.stringify(reply)}}`
        : `{"tool_calls":[{"index":0,"id":"funding-tool","type":"function","function":{"name":${JSON.stringify(toolReply.name)},"arguments":${JSON.stringify(toolReply.argumentsJson)}}}]}`;
    const stream = `data: {"id":"funding-response","object":"chat.completion.chunk","model":"${FUNDING_MODEL}","choices":[{"index":0,"delta":${delta}}]}\n\n${terminalSseLine({ finishReason: toolReply === null || !hasTool ? "stop" : "tool_calls", usage: { promptTokens: 1, completionTokens: 1 } })}\n\ndata: [DONE]\n\n`;
    return new Response(stream, { headers: { "content-type": "text/event-stream" } });
  };
  const successResponse = (path: string, body: string | null): Response => {
    if (path.endsWith("/embeddings")) {
      return embeddingResponse(body, vectors, embeddingCostUsd);
    }
    if (path.endsWith("/rerank")) {
      return Response.json({
        results: [{ index: 0, ["relevance_score"]: 1 }],
        usage: {
          ["total_tokens"]: 1,
          ...(searchUnits === null ? {} : { ["search_units"]: searchUnits }),
          ...(embeddingCostUsd === null ? {} : { cost: embeddingCostUsd }),
        },
      });
    }
    if (path.endsWith("/chat/completions")) {
      return chatResponse(body);
    }
    if (path.endsWith("/images/generations")) {
      return Response.json({ created: 0, data: [{ ["b64_json"]: image }] });
    }
    throw new Error(`unscripted funding provider request: ${path}`);
  };
  const responseFor = (path: string, body: string | null): Promise<Response> => {
    if (heldAuth !== null) {
      const held = heldAuth;
      heldAuth = null;
      held.reached.resolve();
      return held.reply.promise;
    }
    const pathStatus = pathStatuses.get(path);
    const responseStatus = pathStatus === undefined || pathStatus.skip > 0 ? status : pathStatus.status;
    if (pathStatus !== undefined && pathStatus.skip > 0) {
      pathStatus.skip -= 1;
    }
    return Promise.resolve(responseStatus === 200 ? successResponse(path, body) : authenticationFailure(responseStatus));
  };
  return {
    calls,
    requests,
    authorizations,
    requestBodies,
    errors,
    embedding: (model, vector): void => {
      vectors.set(model, vector);
    },
    embeddingCost: (usd): void => {
      embeddingCostUsd = usd;
    },
    omitSearchUnits: (): void => {
      searchUnits = null;
    },
    wrapFailures: (next): void => {
      wrap = next;
    },
    cancelFailures: (next): void => {
      cancellation = next;
    },
    holdAuthenticationFailure: (): ReturnType<FundingProvider["holdAuthenticationFailure"]> => {
      const held = { reached: Promise.withResolvers<void>(), reply: Promise.withResolvers<Response>() };
      heldAuth = held;
      return {
        reached: held.reached.promise,
        release: (): void => {
          held.reply.resolve(authenticationFailure(401));
        },
      };
    },
    holdChatStream: (): ReturnType<FundingProvider["holdChatStream"]> => {
      const ready = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
      const body = new ReadableStream<Uint8Array>({
        start(controller): void {
          controller.enqueue(
            new TextEncoder().encode(
              `data: {"id":"funding-response","object":"chat.completion.chunk","model":"${FUNDING_MODEL}","choices":[{"index":0,"delta":{"content":"partial funding response"}}]}\n\n`,
            ),
          );
          ready.resolve(controller);
        },
      });
      heldStream = new Response(body, { headers: { "content-type": "text/event-stream" } });
      return {
        fail: async (error): Promise<void> => {
          (await ready.promise).error(error);
        },
      };
    },
    span: async <T>(_name: string, run: () => Promise<T> | T): Promise<T> => {
      try {
        return await run();
      } catch (error) {
        cancellation?.abort();
        if (wrap) {
          const outer = new Error("the observed provider span failed", { cause: error });
          errors.push(outer);
          throw outer;
        }
        if (error instanceof Error) {
          errors.push(error);
        }
        throw error;
      }
    },
    reply: (next): void => {
      reply = next;
      toolReply = null;
    },
    image: (bytes): void => {
      image = Buffer.from(bytes).toString("base64");
    },
    toolReply: (name, argumentsJson): void => {
      toolReply = { name, argumentsJson };
    },
    status: (next): void => {
      status = next;
    },
    statusFor: (path, next, skip = 0): void => {
      pathStatuses.set(path, { status: next, skip });
    },
    fetch: async (input, init): Promise<Response> => {
      const url = urlOf(input);
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      requests.push(`${method} ${url.href}`);
      if (method === "GET") {
        return url.pathname.endsWith("/models") ? Response.json({ data: [{ id: FUNDING_MODEL }] }) : Response.json({}, { status: 404 });
      }
      calls.push(url.pathname);
      const requestBody = await bodyOf(input, init);
      if (requestBody !== null) {
        requestBodies.push(requestBody);
      }
      authorizations.push(new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("authorization"));
      return await responseFor(url.pathname, requestBody);
    },
  };
}

export const test = baseTest.extend<
  Pick<Fixtures, "db" | "providerFetch" | "runtimeSpan" | "sdkSpawn" | "networkExecution" | "secretBoxKey"> & {
    fundingProvider: FundingProvider;
    fundingDriver: FundingDriver;
    nativeSdk: FundingSdk;
  }
>({
  fundingProvider: async ({}, use): Promise<void> => {
    await use(createFundingProvider());
  },
  fundingDriver: async ({}, use): Promise<void> => {
    await use({ client: null });
  },
  db: async ({ fundingDriver }, use): Promise<void> => {
    using fresh = await freshDb((client) => {
      fundingDriver.client = client;
      return client;
    });
    const db = fresh.db;
    await use(db);
  },
  providerFetch: async ({ fundingProvider }, use): Promise<void> => {
    await use(fundingProvider.fetch);
  },
  runtimeSpan: async ({ fundingProvider }, use): Promise<void> => {
    await use(fundingProvider.span);
  },
  nativeSdk: async ({}, use): Promise<void> => {
    const tokens: FundingSdk["tokens"] = [];
    const children: FundingSdk["children"] = [];
    const spawn = createSdkProcessSpawner(new URL("../../../../support/node/runtime-funding-sdk.ts", import.meta.url));
    let observe: (() => void) | undefined;
    await use({
      tokens,
      children,
      onSpawn: (next): void => {
        observe = next;
      },
      spawn: (options) => {
        tokens.push(options.env[CLAUDE_OAUTH_TOKEN_ENV]);
        observe?.();
        const child = spawn(options);
        children.push(child);
        return child;
      },
    });
  },
  sdkSpawn: async ({ nativeSdk }, use): Promise<void> => {
    await use(nativeSdk.spawn);
  },
  networkExecution: async ({}, use): Promise<void> => {
    const endpoint = new URL(TEST_BASE_URL).hostname;
    await use({
      resolver: (host) => {
        if (host !== endpoint) {
          throw new Error(`unscripted funding DNS lookup: ${host}`);
        }
        return Promise.resolve([endpoint]);
      },
    });
  },
  secretBoxKey: async ({}, use): Promise<void> => {
    await use(SECRET_BOX_TEST_KEY);
  },
});

function speaksOpenAiCompat(providerId: LookupText<ProviderId>): boolean {
  return builtinProvider(providerId)?.routes.some((route) => route.wire === WIRE.openaiCompat && route.path === undefined) === true;
}

export async function fundingConnection<T extends Task>(args: {
  readonly ownerCaller: AppCaller;
  readonly harness: Fixtures["harness"];
  readonly task: T;
  readonly allowBackground?: boolean;
  readonly credentialId?: UserCredentialId | null;
  readonly providerId?: ProviderId;
  readonly model?: string;
  readonly baseUrl?: string | null;
  readonly reach: FactsReach;
  /** The connection's declared price, so a call without a reported charge is estimated from it. */
  readonly pricing?: TokenPricing;
}): Promise<Resolved<T>> {
  const { task } = args;
  const providerId = args.providerId ?? TEST_PROVIDER_ID;
  const stated = declaredCapabilitySchema.parse({
    kind: taskDef(task).kind,
    generation: { tools: { parallel: false }, output: { structured: ["schema"], modalities: ["text", "image"] } },
    embedding: { dims: 3, input: ["text", "image"] },
    rerank: { maxInputTokens: 1024 },
    server: { detectServer: false, rerankPath: "/rerank", rerankRequest: RERANK_REQUEST.scoreParams },
    // The chat route as a whole (a vector or image task names no chat api) and its chat api both carry the price, on a
    // row that offers that route; a native-SDK row has none to state them on.
    routes: speaksOpenAiCompat(providerId)
      ? [null, "chat-completions"].map((api) => ({
          route: { wire: "openai-compat", api, path: null },
          features: { images: "images-api", ...(args.pricing === undefined ? {} : { pricing: args.pricing }) },
        }))
      : [],
  });
  // A Custom connection that embeds images states the route its server takes; the row bakes none.
  const declared = providerId === TEST_PROVIDER_ID && task === "imageEmbed" ? backfillCustomBake(stated) : stated;
  const row = await args.ownerCaller.connection.create({
    providerId,
    model: args.model ?? FUNDING_MODEL,
    credentialId: args.credentialId ?? null,
    baseUrl: args.baseUrl === undefined ? TEST_BASE_URL : args.baseUrl,
    allowBackground: args.allowBackground ?? true,
    declared,
  });
  const { resolved } = await args.harness.app.runtime.resolve({
    signal: new AbortController().signal,
    task,
    connectionId: row.id,
    principal: await args.harness.requestPrincipalFor(args.harness.ownerId),
    reach: args.reach,
  });
  return resolvedFor(resolved, task);
}

export type BackgroundTask = Exclude<Task, "chat" | "generateImage">;
export type Execute = (runtime: InferenceRuntime, connection: Resolved) => ReturnType<ProviderExecutor[keyof ProviderExecutor]>;

const INPUT = { systemPrompt: "Answer briefly.", userPrompt: "A funding control." };
export const INPUTS = [INPUT];
export const FORMAT = { name: "funding_answer", schema: projectJsonSchema(z.strictObject({ answer: z.string() })) };
export const EMBEDDING_PATH = `${new URL(TEST_BASE_URL).pathname.replace(/\/$/u, "")}/embeddings`;
export const REPOINTED_MODEL = "different-funding-model";

export async function pinGeneration(
  harness: Fixtures["harness"],
  task: EmbeddingTask,
  connectionId: Resolved["connectionId"],
): Promise<Awaited<ReturnType<Fixtures["app"]["embeddings"]["resolveGeneration"]>>> {
  await harness.services.connection.setBinding({ principal: await harness.requestPrincipalFor(harness.ownerId), task, connectionId });
  await harness.settleBackground();
  const generation = await harness.app.embeddings.resolveGeneration(ownFunderOf(await harness.requestPrincipalFor(harness.ownerId)), task);
  await harness.settleBackground();
  return generation;
}
export const EXECUTE: Record<BackgroundTask, Execute> = {
  embed: (runtime, connection) =>
    runtime.executor.embed({ signal: new AbortController().signal, connection: resolvedFor(connection, "embed"), input: "funding control" }),
  imageEmbed: (runtime, connection) =>
    runtime.executor.imageEmbed({
      signal: new AbortController().signal,
      connection: resolvedFor(connection, "imageEmbed"),
      input: { kind: "text", input: "funding control" },
    }),
  rerank: (runtime, connection) =>
    runtime.executor.rerank({
      signal: new AbortController().signal,
      connection: resolvedFor(connection, "rerank"),
      query: "control",
      documents: [{ id: "document", text: "control" }],
    }),
  summarize: (runtime, connection) =>
    runtime.executor.summarize({ signal: new AbortController().signal, connection: resolvedFor(connection, "summarize"), inputs: INPUTS }),
  structured: (runtime, connection) =>
    runtime.executor.structured({
      signal: new AbortController().signal,
      connection: resolvedFor(connection, "structured"),
      inputs: INPUTS,
      responseFormat: FORMAT,
    }),
  // A buddy loop step is a chat turn on the buddy role, funded as that role.
  buddy: (runtime, connection) =>
    runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(resolvedFor(connection, "buddy")),
      params: {},
      systemPrompt: { static: INPUT.systemPrompt, dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: INPUT.userPrompt }] }],
    }),
};

export const BACKGROUND_TASKS = TASKS.filter((task): task is BackgroundTask => taskDef(task).spend === "background");
