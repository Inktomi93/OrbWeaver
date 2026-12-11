---
kind: adr
status: active
updated: 2026-12-10
---

# OpenRouter serves chat completions, Responses and Messages, and auto prefers the model's native api (amends D174)

## Context

OpenRouter serves every text model on chat completions, Responses (`/api/v1/responses`) and an Anthropic-compatible Messages endpoint (`/api/v1/messages`). OpenRouter chat completions refuses every reasoning-off spelling for Claude Sonnet 5.5, so an off turn clamps to low. The Messages endpoint accepts between_tools. OR-15 in scripts/probes/openrouter/RESULTS.md measured that the Messages endpoint keeps routing, the models fallback, the billed cost and the gen- id: provider.only gen-1790995406-Ixi7md8QRf4VSLGsZnHF, gen-1790995407-8coSGnWC3YnNLJ2XmkOu and gen-1790995408-thtfBV9bTz21FspqRHfk; models fallback gen-1790995410-oXotUhb763enUVvDQC80; backend between_tools gen-1790995414-Ih1ruhYeJkV9zopiCePA.

A live run of turns that sends one `session_id` and no `provider.order` stayed on one upstream and read the cache from its second turn (`docs/law/openrouter-api-surface.md`, Probe log). A pin buys no cache locality over that sticky routing, and it fails every turn while its one upstream is down.

## Decision

- The OpenRouter row lists three routes in this order: chat completions, Responses and Messages (`packages/contracts/src/inference/builtin-providers.ts`). Messages dials the wire's `/v1/messages` under the origin's `/api`.
- Among the routes that carry a turn whole, auto sends it on the model's native api, a curated fact (`generation.nativeApi`): Claude on Messages, GPT on Responses (`packages/inference/src/route/select.ts`). When no route carries the turn whole, the routes that composed it compare by what they give up: the one that gives up less wins, and among routes that give up the same values and sent effort levels the native api wins (`givenUpSignature` and `bestGaveUp` in `packages/inference/src/route/select.ts`). Row order decides the rest, so a model with no native route offered, a turn only one route carries whole, and routes that give up different values ride as before. A system row a route folds into user text weighs nothing in that choice.
- The measured mandatory row for Sonnet 5.5 stays scoped to the chat completions route as a clamp (`packages/inference/src/capability/sources/measured/openrouter.ts`). An auto Claude turn rides Messages, so a reasoning-off turn reaches between_tools there; a connection pinned to chat completions keeps the clamp.
- Each route states `upstreamRouting: "openrouter-provider"`. One writer sends the chat id as `session_id` on every route that states it, so OpenRouter's sticky routing keeps a conversation on one upstream (`packages/inference/src/backends/wire/upstream-routing.ts`). No upstream is pinned. The user's own `provider` key, stated or excluded, goes out as written, and a session or cache key the user names replaces the chat's.
- The user's extras, the `models` fallback among them, merge into the body on every route.
- Every route sends the context-compression plugin the preset asks for (`packages/inference/src/backends/wire/context-compression.ts`), because every OpenRouter inference route takes `plugins`.
- A route carries a turn whole only when its runner sends every stated value. The Responses and Messages runners drop some samplers from the call options (`packages/inference/src/plan/sampling.ts`), so a turn that states one stays on a route that sends it.
- Every route reads the billed cost OpenRouter reports on its own usage frame (`reportedCostOf` in `packages/inference/src/backends/language-model/result.ts`).
- Diagnostics read the server, not the route: the row states `diagnostics: "openai"`, so credits, the key check and the endpoint test go through the chat completions route whatever api the connection pins (`packages/inference/src/roles/diagnostics.ts`).

## Consequences

An auto OpenRouter Claude turn carries its cache markers, thinking signatures and reasoning replay natively on Messages. A pinned route keeps the user's fallback list, a measured cost and the sticky session key. A turn moves to another upstream only when its upstream is down, and re-bills its prefix there once. `tests/inference/backends/wire/openrouter-routes.int.test.ts` covers the routing, fallback and cost on each route, `tests/inference/route/native-wire-route.int.test.ts` covers the native ranking, and `tests/inference/roles/diagnostics-server.int.test.ts` covers the diagnostics under each pin.

## Alternatives rejected

- A capability cell that moves flagged Claude ids on an OpenRouter connection to the Messages route at resolve. It hides a route change from the resolve, and the native ranking already makes the move per turn from a stated fact.
- Making chat completions refuse reasoning off for Sonnet 5.5 so auto falls through to Messages. It turns a measured clamp into a refusal for one model.
- Diagnostics on the wire of the row's first route. The route order would then decide how a server is probed.
- A default `provider.order` pin on the model's cache upstream. It turns sticky routing off and fails every turn while that upstream is down.
