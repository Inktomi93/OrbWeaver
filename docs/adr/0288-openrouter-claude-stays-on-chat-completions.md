---
kind: adr
status: active
updated: 2026-12-06
---

# OpenRouter serves chat completions, Responses and Messages, and auto keeps chat first (amends D174)

## Context

OpenRouter serves every text model on chat completions, Responses (`/api/v1/responses`) and an Anthropic-compatible Messages endpoint (`/api/v1/messages`). OpenRouter chat completions refuses every reasoning-off spelling for Claude Sonnet 5.5, so an off turn clamps to low. The Messages endpoint accepts between_tools. OR-15 in scripts/probes/openrouter/RESULTS.md measured that the Messages endpoint keeps routing, the models fallback, the billed cost and the gen- id: provider.only gen-1790995406-Ixi7md8QRf4VSLGsZnHF, gen-1790995407-8coSGnWC3YnNLJ2XmkOu and gen-1790995408-thtfBV9bTz21FspqRHfk; models fallback gen-1790995410-oXotUhb763enUVvDQC80; backend between_tools gen-1790995414-Ih1ruhYeJkV9zopiCePA.

## Decision

- The OpenRouter row lists three routes in this order: chat completions, Responses and Messages (`packages/contracts/src/inference/builtin-providers.ts`). Messages dials the wire's `/v1/messages` under the origin's `/api`.
- Auto takes the first route a turn composes on (`packages/inference/src/route/select.ts`), so chat completions carries every turn it composes. The other routes carry a pinned connection and the turns chat refuses.
- The measured mandatory row for Sonnet 5.5 stays scoped to the chat completions route as a clamp (`packages/inference/src/capability/sources/measured/openrouter.ts`). Auto does not move a reasoning-off turn to Messages. A user who wants reasoning off pins the Messages api.
- Each route states `upstreamRouting: "openrouter-provider"`. One writer sends the cache upstream pin as the `provider` block on every route that states it (`packages/inference/src/backends/wire/upstream-routing.ts`). The user's own `provider` key, stated or excluded, wins.
- The user's extras, the `models` fallback among them, merge into the body on every route.
- Every route reads the billed cost OpenRouter reports on its own usage frame (`reportedCostOf` in `packages/inference/src/backends/v4/result.ts`).
- Diagnostics read the server, not the route: the row states `diagnostics: "openai"`, so credits, the key check and the endpoint test go through the chat completions route whatever api the connection pins (`packages/inference/src/roles/diagnostics.ts`).

## Consequences

A pinned Messages or Responses connection keeps the Anthropic cache pin, the user's fallback list and a measured cost. An auto OpenRouter Sonnet 5.5 turn still cannot turn reasoning off; it reasons at low and warns with reasoning_mandatory_clamp. Revisit the clamp when OpenRouter chat completions accepts reasoning off for Sonnet 5.5: rerun PROBES=or14 and drop the measured mandatory row. `tests/inference/backends/wire/openrouter-routes.int.test.ts` covers the routing, fallback and cost on each route, and `tests/inference/roles/diagnostics-server.int.test.ts` covers the diagnostics under each pin.

## Alternatives rejected

- A capability cell that moves flagged Claude ids on an OpenRouter connection to the Messages route at resolve. It hides a route change from the user, and a pin already says it.
- Making chat completions refuse reasoning off for Sonnet 5.5 so auto falls through to Messages. It turns a measured clamp into a refusal for one model.
- Diagnostics on the wire of the row's first route. The route order would then decide how a server is probed.
