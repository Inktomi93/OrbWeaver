// @subject packages/contracts/src/inference/capability/override.ts
// A connection's own routes replace the routes of an endpoint row only. A hosted row keeps its routes, its list reader
// and its diagnostics whatever a stored declaration states, so a statement that reached the store past the write gate
// never moves a hosted key onto another protocol.
import type { ConnectionRoute } from "@orb/contracts/inference";
import { builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, DECLARED_PROTOCOLS, OPENAI_PROVIDER_ID, withOwnRoutes } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const MESSAGES: ConnectionRoute = { wire: DECLARED_PROTOCOLS["anthropic-messages"].wire, apis: ["anthropic-messages"] };

function shipped(id: string): NonNullable<ReturnType<typeof builtinProvider>> {
  const row = builtinProvider(id);
  if (row === undefined) {
    throw new Error(`the ${id} row is shipped`);
  }
  return row;
}

test("own routes replace an endpoint row's routes and leave a hosted row's as shipped", () => {
  const hosted = shipped(OPENAI_PROVIDER_ID);
  expect(hosted.auth).not.toBe("endpoint");
  expect(withOwnRoutes(hosted, { ownRoutes: [MESSAGES] })).toBe(hosted);
  // The control: the same statement on the Custom row is its routes, read through the Messages protocol's list.
  const custom = shipped(CUSTOM_OPENAI_PROVIDER_ID);
  const owned = withOwnRoutes(custom, { ownRoutes: [MESSAGES] });
  expect(owned.routes).toEqual([MESSAGES]);
  expect(owned.features?.catalogReader).toBe(DECLARED_PROTOCOLS["anthropic-messages"].catalogReader);
});
