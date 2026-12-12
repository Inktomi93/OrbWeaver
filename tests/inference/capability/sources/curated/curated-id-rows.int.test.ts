// @subject packages/inference/src/capability/sources/curated/loader.ts
// Every model id the curated tables name resolves to the same curated rows, in the same order, on every built-in route:
// an id set edit that moves an id between rows, or a row or row file moved in composition order, changes its digest.
import { createHash } from "node:crypto";
import type { RouteKey } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, builtinProvider, modelIdSchema, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, routeKeysOf, WIRE } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { curatedRows } from "#inference/capability/sources/curated/loader.ts";
import { CURATED_ID_ROWS } from "./curated-id-rows.fixtures.ts";

const ROUTES = BUILTIN_PROVIDERS.flatMap((provider) => routeKeysOf(provider));

function digestOf(id: string): string {
  const identity = ROUTES.map((route) =>
    curatedRows({ model: modelIdSchema.parse(id), route })
      .map((row) => JSON.stringify({ ...row, evidence: undefined, match: undefined }))
      .join("\u0000"),
  ).join("\u0001");
  return createHash("sha1").update(identity).digest("hex").slice(0, 10);
}

// The last logprobs statement the curated rows make for a model on a route.
function curatedLogprobs(model: string, route: RouteKey): unknown {
  return curatedRows({ model: modelIdSchema.parse(model), route })
    .map((row) => row.generation?.logprobs)
    .findLast((stated) => stated !== undefined);
}

test("every built-in route on the Messages or agent-sdk wire states no logprobs, whichever provider serves it", () => {
  const routes = BUILTIN_PROVIDERS.flatMap((provider) => routeKeysOf(provider)).filter(
    (route) => route.wire === WIRE.anthropicMessages || route.wire === WIRE.agentSdk,
  );
  const stating = routes.filter((route) => curatedLogprobs("claude-sonnet-5", route) !== null).map((route) => `${route.provider} ${route.wire}`);
  expect(stating).toEqual([]);
  // The control: OpenRouter's Messages route is among them, and a chat route keeps its curated depth.
  expect(routes.map((route) => route.provider)).toContain(OPENROUTER_PROVIDER_ID);
  const chat = present(routeKeysOf(present(builtinProvider(OPENAI_PROVIDER_ID))).find((route) => route.api === "chat-completions"));
  expect(curatedLogprobs("gpt-4o", chat)).toEqual({ maxDepth: 20 });
});

// It folds every fixture id over every built-in route, which runs past the default budget on a loaded box.
test("each curated id resolves to the rows, in composition order, it matched when its digest was taken", { tags: "slow" }, () => {
  const moved = CURATED_ID_ROWS.flatMap(([id, digest]) => (digestOf(id) === digest ? [] : [id]));
  expect(moved).toEqual([]);
});

test("an id-list row matches its id in any letter case, as a model-pattern row does", () => {
  const chat = present(routeKeysOf(present(builtinProvider(OPENAI_PROVIDER_ID))).find((route) => route.api === "chat-completions"));
  const toolFacts = (model: string): unknown =>
    curatedRows({ model: modelIdSchema.parse(model), route: chat })
      .map((row) => row.generation?.tools?.requiresReasoningOff)
      .findLast((stated) => stated !== undefined);
  expect(toolFacts("gpt-5.5")).toBe(true);
  expect(toolFacts("GPT-5.5")).toBe(true);
  // The control: a model no id-list row names states nothing on that cell.
  expect(toolFacts("gpt-4o")).toBeUndefined();
});
