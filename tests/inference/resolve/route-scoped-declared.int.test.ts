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

/** Each part of a route entry: the entry that states it, what a resolve on a route reads of it, what the route the entry
 *  names reads, and what the row's other route reads. A record over the entry's members, so a new member fails `tsc`
 *  until it has a case. */
const PARTS: Readonly<
  Record<
    Exclude<keyof DeclaredRoute, "route">,
    {
      readonly entry: Omit<DeclaredRoute, "route">;
      readonly read: (resolved: Resolved) => unknown;
      readonly stated: unknown;
      readonly unstated: unknown;
    }
  >
> = {
  features: { entry: { features: { pricing: PRICE } }, read: (resolved) => resolved.features.pricing, stated: PRICE, unstated: undefined },
  capability: {
    entry: { capability: { generation: { context: { window: STATED_WINDOW } } } },
    read: (resolved) => (resolved.capability.kind === "generation" ? resolved.capability.generation.context.window : undefined),
    stated: STATED_WINDOW,
    // A window no route states is the fold's own guess, so the other route's window is judged only by being some other number.
    unstated: expect.any(Number),
  },
  extras: { entry: { extras: EXTRAS }, read: (resolved) => resolved.extras, stated: EXTRAS, unstated: null },
  // The connection's own headers hold on every route; the body pair joins them on the route that states it.
  transport: { entry: { transport: BODY }, read: (resolved) => resolved.transport, stated: { headers: HEADERS, ...BODY }, unstated: { headers: HEADERS } },
};

test.for(Object.entries(PARTS))("a route entry's %s holds on its route and not on the row's other route", async ([, part]) => {
  await using root = await createRuntimeRoot();
  const declared = declaredCapabilitySchema.parse({
    kind: "generation",
    server: { detectServer: false },
    routes: [{ route: CHAT_ROUTE, ...part.entry }],
  });
  const on = (api: ChatApi): Promise<Resolved> =>
    wireConnection(root, { task: "chat", providerId: VLLM_PROVIDER_ID, model: "plain-model", api, declared, transport: { headers: HEADERS } });
  expect(part.read(await on("chat-completions"))).toEqual(part.stated);
  const other = part.read(await on("responses"));
  expect(other).not.toEqual(part.stated);
  expect(other).toEqual(part.unstated);
});
