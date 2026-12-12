// The routes the planner and compose suites draw: each a connection production resolves from a stored row, with the
// capability and features a case needs, and the turn ask built over it.

import type { EndpointFeatures, GenerationCapability, ProviderId } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatTool, Resolved, WordFreeIntent } from "@orb/inference";
import { cachePolicyContextOf, generationOf, generationReadOf, ownText, resolveCachePolicy, turnRouteOf } from "@orb/inference";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { z } from "zod";
import type { ComposeAsk } from "#inference/plan/compose.ts";
import { generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

export const ROUTE_LABEL = "plan fixture";

/** A route as production resolved it, and the folded capability every planner reads. */
export interface PlanRoute {
  readonly connection: Resolved;
  readonly generation: GenerationCapability;
}

/** The shipped provider rows the plan suites draw routes from. */
export const PLAN_PROVIDERS = [
  VLLM_PROVIDER_ID,
  "deepseek",
  "anthropic",
  OPENAI_PROVIDER_ID,
  "google",
  OPENROUTER_PROVIDER_ID,
  "claude-sub",
  "llama-cpp",
  "koboldcpp",
  "ollama",
  "lm-studio",
] as const;

export async function planRoute(
  root: ServerTestHarness,
  input: {
    readonly providerId: (typeof PLAN_PROVIDERS)[number];
    readonly model?: string;
    readonly capability: Partial<GenerationCapability>;
    readonly declaredFeatures?: EndpointFeatures;
    readonly transport?: Parameters<typeof wireConnection<"chat">>[1]["transport"];
    /** The api the connection pins; absent lets resolve pick the row's first chat route. */
    readonly api?: Parameters<typeof wireConnection<"chat">>[1]["api"];
  },
): Promise<PlanRoute> {
  const providerId: ProviderId = providerIdSchema.parse(input.providerId);
  const connection = await wireConnection(root, {
    task: "chat",
    providerId,
    model: input.model ?? "plan-model",
    capability: generationCapability(input.capability),
    ...(input.declaredFeatures === undefined ? {} : { declaredFeatures: input.declaredFeatures }),
    ...(input.transport === undefined ? {} : { transport: input.transport }),
    ...(input.api === undefined ? {} : { api: input.api }),
  });
  return { connection, generation: generationOf(connection, ownText`${ROUTE_LABEL}`) };
}

/** A model that continues a trailing assistant row; its reasoning is the effort kind unless a case says otherwise. */
export const PREFILL_TURNS: GenerationCapability["turns"] = {
  assistantPrefill: true,
  midConversationSystem: false,
  historySystemRows: false,
  roleHandlingFloor: "strict",
  explicitPromptCache: false,
};
export const EFFORT_REASONING: GenerationCapability["reasoning"] = { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] };
export const BUDGET_REASONING: GenerationCapability["reasoning"] = { mode: "budget", enabled: true, budgetRange: { min: 1024, max: 32_000 } };

export const LOOKUP_TOOL: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact",
  inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
};
export const ANSWER_FORMAT: ResponseFormat = { name: "answer", schema: projectJsonSchema(z.strictObject({ answer: z.string() })) };
export const FORCED: NonNullable<ComposeAsk["toolChoice"]> = { type: "required" };

/** A turn ask over a route: the cache policy production resolves for it, and the rest as the case states. */
export function askOf(route: PlanRoute, ask: Partial<Omit<ComposeAsk, "cache">> & { readonly params?: UserIntent }): ComposeAsk {
  return {
    params: {},
    posture: "chat",
    endsOnAssistant: false,
    replayItems: { encryptedReasoning: [], providerExecuted: [] },
    ...ask,
    cache: resolveCachePolicy({ context: cachePolicyContextOf(route.connection, false), generation: generationReadOf(route.connection) }),
  };
}

/** Whether a forced tool round goes out forced on `connection`, the door's answer for the route the round is sent on. */
export function forcedRoundOn(connection: Resolved<"chat">, params: WordFreeIntent = {}, offersTools = true): boolean {
  return turnRouteOf(connection, { params, tools: offersTools, forced: true, terminal: false, continues: false }).choiceForced;
}
