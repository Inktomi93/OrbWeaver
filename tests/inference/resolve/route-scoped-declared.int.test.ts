// A connection states a route's own facts on that route's entry: its features (the price among them), its capability
// patch, its extra body fields and its request-body pair. The route the entry names resolves with them, and the row's
// other route resolves without them.
// @subject packages/inference/src/resolve/resolve-task.ts

import type { ChatApi, DeclaredRoute } from "@orb/contracts/inference";
import { declaredCapabilitySchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const STATED_WINDOW = 12_288;
const PRICE = { inputPerMTok: 3, outputPerMTok: 9 };
const EXTRAS = { ["mirostat_tau"]: 5 };
const BODY = { includeBody: { seed: 7 }, excludeBody: ["top_k"] };
const HEADERS = { ["x-box"]: "lab" };

/** Each part of a route entry: the entry that states it, and what a resolve on a route reads of it. */
const PARTS: Readonly<
  Record<Exclude<keyof DeclaredRoute, "route">, { readonly entry: Omit<DeclaredRoute, "route">; readonly read: (resolved: Resolved) => unknown }>
> = {
  features: { entry: { features: { pricing: PRICE } }, read: (resolved) => resolved.features.pricing },
  capability: {
    entry: { capability: { generation: { context: { window: STATED_WINDOW } } } },
    read: (resolved) => (resolved.capability.kind === "generation" ? resolved.capability.generation.context.window : undefined),
  },
  extras: { entry: { extras: EXTRAS }, read: (resolved) => resolved.extras },
  transport: { entry: { transport: BODY }, read: (resolved) => resolved.transport },
};
const STATED: Readonly<Record<keyof typeof PARTS, unknown>> = {
  features: PRICE,
  capability: STATED_WINDOW,
  extras: EXTRAS,
  // The connection's own headers hold on every route; the body pair joins them on the route that states it.
  transport: { headers: HEADERS, ...BODY },
};
// A window no route states is the fold's own guess, so the other route's window is judged only by being some other number.
const UNSTATED: Readonly<Record<keyof typeof PARTS, unknown>> = {
  features: undefined,
  capability: expect.any(Number),
  extras: null,
  transport: { headers: HEADERS },
};

const PART_NAMES: readonly (keyof typeof PARTS)[] = ["features", "capability", "extras", "transport"];

test.for(PART_NAMES)("a route entry's %s holds on its route and not on the row's other route", async (part) => {
  await using root = await createRuntimeRoot();
  const declared = declaredCapabilitySchema.parse({
    kind: "generation",
    server: { detectServer: false },
    routes: [{ route: CHAT_ROUTE, ...PARTS[part].entry }],
  });
  const on = (api: ChatApi): Promise<Resolved> =>
    wireConnection(root, { task: "chat", providerId: VLLM_PROVIDER_ID, model: "plain-model", api, declared, transport: { headers: HEADERS } });
  expect(PARTS[part].read(await on("chat-completions"))).toEqual(STATED[part]);
  const other = PARTS[part].read(await on("responses"));
  expect(other).not.toEqual(STATED[part]);
  expect(other).toEqual(UNSTATED[part]);
});
