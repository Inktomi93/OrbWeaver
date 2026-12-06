// @subject packages/contracts/src/inference/providers.ts
// Which protocol a server is probed by is read from the row, never from a route's position: a row states it, a row whose
// routes speak one protocol implies it, and a row whose routes speak two and states none has no protocol, so its
// diagnostics refuse rather than guess. A connection's or a detected server's statement wins over the row.
import { diagnosticsOf, providerDefSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const OPENAI_ROUTE = { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] } as const;
const MESSAGES_ROUTE = { wire: "anthropic-messages", apis: ["anthropic-messages"] } as const;

function row(routes: readonly object[], features: object = {}): ReturnType<typeof providerDefSchema.parse> {
  return providerDefSchema.parse({ id: "authored", label: "Authored", auth: "endpoint", catalog: "url", metered: false, features, routes });
}

test("a row's protocol is stated, implied by one, or absent when its routes speak two and it states none", () => {
  expect({
    implied: diagnosticsOf(row([OPENAI_ROUTE])),
    // The order of the routes does not decide it.
    unstated: diagnosticsOf(row([OPENAI_ROUTE, MESSAGES_ROUTE])),
    unstatedReversed: diagnosticsOf(row([MESSAGES_ROUTE, OPENAI_ROUTE])),
    stated: diagnosticsOf(row([MESSAGES_ROUTE, OPENAI_ROUTE], { diagnostics: "openai" })),
    declared: diagnosticsOf(row([OPENAI_ROUTE, MESSAGES_ROUTE], { diagnostics: "openai" }), "anthropic"),
  }).toEqual({ implied: "openai", unstated: undefined, unstatedReversed: undefined, stated: "openai", declared: "anthropic" });
});
