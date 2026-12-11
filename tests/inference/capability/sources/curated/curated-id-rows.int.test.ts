// @subject packages/inference/src/capability/sources/curated/loader.ts
// Every model id the curated tables name resolves to the same curated rows on every hosted route: the id sets spelled as
// named patterns in the OpenAI, Google and Anthropic row files move no id between rows.
import { createHash } from "node:crypto";
import { builtinProvider, modelIdSchema, providerIdSchema, routeKeysOf } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { curatedRows } from "#inference/capability/sources/curated/loader.ts";
import { CURATED_ID_ROWS } from "./curated-id-rows.fixtures.ts";

const PROVIDERS = ["openai", "openrouter", "nanogpt", "literouter", "google", "anthropic", "claude-sub"];
const ROUTES = PROVIDERS.flatMap((id) => routeKeysOf(present(builtinProvider(providerIdSchema.parse(id)))).map((route) => present(route)));

function digestOf(id: string): string {
  const identity = ROUTES.map((route) =>
    curatedRows({ model: modelIdSchema.parse(id), route })
      .map((row) => JSON.stringify({ ...row, evidence: undefined, match: undefined }))
      .join("\u0000"),
  ).join("\u0001");
  return createHash("sha1").update(identity).digest("hex").slice(0, 10);
}

test("each curated id resolves to the rows it matched before its id set became a named pattern", () => {
  const moved = CURATED_ID_ROWS.flatMap(([id, digest]) => (digestOf(id) === digest ? [] : [id]));
  expect(moved).toEqual([]);
});
