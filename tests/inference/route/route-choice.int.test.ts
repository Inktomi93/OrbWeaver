// The route selector over the product of offered routes and request shapes: every turn on a shipped multi-route row
// is carried by a route that keeps every axis where one does (the first on the model's native api, else the first in
// row order), else by the first route on which it composes, or it is refused naming every route in row order. The
// routes are the resolver's own, so the row's order and each route's folded facts are production's.
// @subject packages/inference/src/route/select.ts
import type { ChatApi, DeclaredCapability } from "@orb/contracts/inference";
import {
  declaredCapabilitySchema,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  providerIdSchema,
  VLLM_PROVIDER_ID,
  WARNING_CODE,
} from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { Resolved } from "@orb/inference";
import { generationOf } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ComposedTurn, ComposeRefusal } from "#inference/contract/compose.ts";
import { SCHEMA_REJECTED_DETAIL } from "#inference/contract/errors.ts";
import type { OfferedRoute } from "#inference/contract/resolved.ts";
import { onRoute } from "#inference/contract/resolved.ts";
import { composeTurn } from "#inference/plan/compose.ts";
import type { RouteChoice } from "#inference/route/select.ts";
import { chooseRoute, routeRefusalError } from "#inference/route/select.ts";
import { ANSWER_FORMAT, askOf, EFFORT_REASONING, FORCED, LOOKUP_TOOL, PREFILL_TURNS } from "../plan/plan.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;
type Route = OfferedRoute<"chat">;

const STATED_KIND_ONLY: DeclaredCapability = declaredCapabilitySchema.parse({ kind: "generation", server: { detectServer: false } });

function declaring(capability: Parameters<typeof generationCapability>[0]): DeclaredCapability {
  return declaredCapabilitySchema.parse({ ...generationCapability(capability), server: { detectServer: false } });
}

/** The shipped rows that offer more than one route, each with a model whose facts make the routes differ. */
async function profiles(root: Root): Promise<readonly Resolved<"chat">[]> {
  const on = (label: string, providerId: string, model: string, declared: DeclaredCapability): Promise<Resolved<"chat">> =>
    wireConnection(root, { task: "chat", label, providerId: providerIdSchema.parse(providerId), model, api: "auto", declared });
  return [
    await on("tools on responses", OPENAI_PROVIDER_ID, "gpt-6.2-sol", STATED_KIND_ONLY),
    await on("tools need reasoning off on chat", OPENAI_PROVIDER_ID, "gpt-6-luna", STATED_KIND_ONLY),
    await on("prefix-flag continue", "deepseek", "deepseek-v4-pro", STATED_KIND_ONLY),
    await on("Claude behind a router whose native route is last", OPENROUTER_PROVIDER_ID, "anthropic/claude-sonnet-5.5", STATED_KIND_ONLY),
    await on("thinking off under prefill", VLLM_PROVIDER_ID, "qwen3.8-27b", declaring({ reasoning: EFFORT_REASONING, turns: PREFILL_TURNS })),
    await on(
      "a level only some routes spell",
      VLLM_PROVIDER_ID,
      "qwen3.8-27b",
      declaring({ reasoning: { mode: "effort", enabled: true, effortLevels: ["minimal", "low", "medium", "high"] } }),
    ),
    await on(
      "tools need reasoning off everywhere",
      VLLM_PROVIDER_ID,
      "qwen3.8-27b",
      declaring({ reasoning: EFFORT_REASONING, tools: { parallel: true, requiresReasoningOff: true } }),
    ),
  ];
}

/** The routes a chat connection offers, each with its chat api. */
function routesOf(connection: Resolved<"chat">): readonly Route[] {
  const chat = connection.routes ?? [];
  if (chat.length < 2) {
    throw new Error(`${connection.providerId} offers ${chat.length} chat routes; the suite needs a choice`);
  }
  return chat;
}

const PARAMS = [{}, { effort: "high" }, { effort: "none" }, { effort: "minimal" }] as const satisfies readonly UserIntent[];
const TOOLS = ["none", "offered", "forced"] as const;

interface Shape {
  readonly params: (typeof PARAMS)[number];
  readonly tools: (typeof TOOLS)[number];
  readonly format: boolean;
  readonly endsOnAssistant: boolean;
}

const SHAPES: readonly Shape[] = PARAMS.flatMap((params) =>
  TOOLS.flatMap((tools) => [false, true].flatMap((format) => [false, true].map((endsOnAssistant) => ({ params, tools, format, endsOnAssistant })))),
);

/** The turn composed on one route, as that route's own planner composes it. */
function composedOn(connection: Resolved, route: Route, shape: Shape): ComposedTurn<ChatApi> | ComposeRefusal {
  const routed = onRoute(connection, route);
  const generation = generationOf(routed);
  return composeTurn(
    route.api,
    routed,
    generation,
    askOf(
      { connection: routed, generation },
      {
        params: shape.params,
        endsOnAssistant: shape.endsOnAssistant,
        ...(shape.format ? { formats: [ANSWER_FORMAT] } : {}),
        ...(shape.tools === "none" ? {} : { tools: [LOOKUP_TOOL] }),
        ...(shape.tools === "forced" ? { toolChoice: FORCED } : {}),
      },
    ),
  );
}

const OUTCOMES = ["first-route", "later-route", "refused"] as const;
type Outcome = (typeof OUTCOMES)[number];

interface Checked {
  readonly outcome: Outcome;
  readonly broken: readonly string[];
}

/** The warnings a planner raises for a stated value it did not send. */
const VALUE_DROPS: readonly string[] = [
  WARNING_CODE.samplingKnobDropped,
  WARNING_CODE.effortDropped,
  WARNING_CODE.effortClamped,
  WARNING_CODE.adaptiveBudgetDropped,
  WARNING_CODE.displayDropped,
  WARNING_CODE.verbosityDropped,
  WARNING_CODE.prefillReasoningDropped,
];

/** Whether a route's plan gave something up: some axis ran as something other than what the turn demanded, or a stated
 *  value was dropped with a warning. */
function givesSomethingUp(composed: ComposedTurn<ChatApi> | ComposeRefusal): boolean {
  return composed.ok && (composed.fallbacks.length > 0 || composed.warnings.some((warning) => VALUE_DROPS.includes(warning.code)));
}

/** What a composed turn gave up, as a comparable key: the axes that fell back and each dropped stated value. */
function givenUpKey(turn: ComposedTurn<ChatApi>): string {
  const values = turn.warnings.flatMap((warning) =>
    VALUE_DROPS.includes(warning.code) ? [warning.code === WARNING_CODE.samplingKnobDropped ? `${warning.code}:${warning.knob}` : warning.code] : [],
  );
  return [...new Set([...turn.fallbacks.map((fallback) => `axis:${fallback.axis}`), ...values])].toSorted().join(",");
}

/** Where no route carries the turn whole: when every route that composed gave up the identical set the first native one
 *  of them wins, else the first that composed. */
function gaveUpPick(routes: readonly Route[], composed: readonly (ComposedTurn<ChatApi> | ComposeRefusal)[]): number {
  const composedAt = composed.flatMap((turn, at) => (turn.ok ? [{ at, key: givenUpKey(turn) }] : []));
  const [first] = composedAt;
  const tied = first !== undefined && composedAt.every(({ key }) => key === first.key);
  const native = tied ? composedAt.find(({ at }) => routes[at] !== undefined && onNativeApi(routes[at])) : undefined;
  return native?.at ?? first?.at ?? -1;
}

/** Does the route speak the api its model states as native? */
function onNativeApi(route: Route): boolean {
  return route.capability.kind === "generation" && route.capability.generation.nativeApi === route.api;
}

/** The selector's invariant for one turn: among the routes that compose with every axis demanded it chose the first on
 *  the model's native api, else the first; with none, the first that composes at all; a refusal lists every route in
 *  row order and its error names each one. */
function checkChoice(connection: Resolved, routes: readonly Route[], shape: Shape, choice: RouteChoice<Route>): Checked {
  const composed = routes.map((route) => composedOn(connection, route, shape));
  const outcomes = composed.map((turn) => turn.ok);
  if (!choice.ok) {
    const message = routeRefusalError(choice.refusals, connection).message;
    return {
      outcome: "refused",
      broken: [
        ...(outcomes.some(Boolean) ? ["refused a turn a route carries"] : []),
        ...(choice.refusals.map((refusal) => refusal.api).join(",") === routes.map((route) => route.api).join(",")
          ? []
          : ["the refusal skips or reorders a route"]),
        ...routes.filter((route) => !message.includes(`${route.api}: `)).map((route) => `the refusal does not name ${route.api}`),
      ],
    };
  }
  const index = routes.indexOf(choice.route);
  const whole = composed.map((turn) => turn.ok && !givesSomethingUp(turn));
  const nativeWhole = whole.findIndex((carries, at) => carries && routes[at] !== undefined && onNativeApi(routes[at]));
  const preferred = nativeWhole === -1 ? whole.indexOf(true) : nativeWhole;
  return {
    outcome: index === 0 ? "first-route" : "later-route",
    broken: [
      ...(outcomes[index] === true ? [] : ["chose a route that refuses the turn"]),
      ...(preferred !== -1 && index !== preferred ? ["passed over the whole route the ranking prefers"] : []),
      ...(givesSomethingUp(choice.composed) && composed.some((turn) => turn.ok && !givesSomethingUp(turn))
        ? ["took a fallback where a route keeps every axis"]
        : []),
      ...(givesSomethingUp(choice.composed) && index !== gaveUpPick(routes, composed) ? ["did not take the route the give-up ranking picks"] : []),
    ],
  };
}

test("every turn over the offered routes and request shapes rides the first route that carries it, or is refused naming every route", async () => {
  await using root = await createRuntimeRoot();
  const connections = await profiles(root);
  const check = (profile: number, shape: Shape): Checked => {
    const connection = connections[profile];
    if (connection === undefined) {
      throw new Error(`no profile at ${profile}`);
    }
    const routes = routesOf(connection);
    return checkChoice(
      connection,
      routes,
      shape,
      chooseRoute(routes, (route) => composedOn(connection, route, shape)),
    );
  };
  // The exhaustive walk over the product: no cell breaks, and the walk reaches all three outcomes, so the space crosses
  // both boundaries of the choice.
  const walked = connections.flatMap((_, profile) => SHAPES.map((shape) => check(profile, shape)));
  expect(walked.flatMap((checked) => checked.broken)).toEqual([]);
  expect(OUTCOMES.filter((outcome) => !walked.some((checked) => checked.outcome === outcome))).toEqual([]);
});

test("the refusal carries every route's structured violations for the client", async () => {
  await using root = await createRuntimeRoot();
  const reasoningOff = (await profiles(root)).at(-1);
  if (reasoningOff === undefined) {
    throw new Error("the reasoning-off profile is missing");
  }
  const routes = routesOf(reasoningOff);
  const shape: Shape = { params: { effort: "high" }, tools: "offered", format: false, endsOnAssistant: false };
  const choice = chooseRoute(routes, (route) => composedOn(reasoningOff, route, shape));
  if (choice.ok) {
    throw new Error("a tool turn with thinking composed on a route whose tools need reasoning off");
  }
  const error = routeRefusalError(choice.refusals, reasoningOff);
  expect({ kind: error.kind, retryable: error.retryable, detail: error.detail }).toEqual({
    kind: "uncomposable",
    retryable: false,
    detail: SCHEMA_REJECTED_DETAIL,
  });
  // vLLM's chat and /responses routes carry a schema by guided decoding, and its Messages route by the Anthropic format.
  const modeOn = (route: Route): string => (route.wire === "anthropic-messages" ? "anthropic-format" : "guided-decoding");
  expect(error.violations).toEqual(routes.map((route) => ({ kind: "no-vehicle", mode: modeOn(route), cause: "tools-with-reasoning" })));
});

test("a refusal no route states a structured cause for carries no schema detail", async () => {
  await using root = await createRuntimeRoot();
  // A planner's own refusal: this model takes no assistant prefill, and the Messages route refuses a trailing one.
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse("anthropic"),
    model: "claude-opus-5-5",
    capability: generationCapability(),
  });
  const route: Route = connection;
  const shape: Shape = { params: {}, tools: "none", format: false, endsOnAssistant: true };
  const choice = chooseRoute([route], (candidate) => composedOn(connection, candidate, shape));
  if (choice.ok) {
    throw new Error("a trailing assistant row composed on a model that takes no prefill");
  }
  const error = routeRefusalError(choice.refusals, connection);
  expect(choice.refusals.map((refusal) => refusal.refusal.violations)).toEqual([[]]);
  expect({ detail: error.detail, violations: error.violations }).toEqual({ detail: undefined, violations: undefined });
});
