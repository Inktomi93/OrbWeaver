---
kind: adr
status: active
updated: 2026-12-11
---

# A Custom endpoint is a server the user declares, in the same shape as a built-in row

## Context

A user adds any OpenAI-compatible server, a hosted vendor or their own box, and gets exactly the routes, samplers and parameters that server takes, with no code change and no reliance on detection. Owner words that set this direction (deja:61275a0a-0c69-4e70-a7df-96caa953232b) are in the owner-voice block below.

<!-- owner-voice -->

- "lets brainstorm on design so its flexible and easy for users and easy to add stuff on so we arent hand maintaining stuff like sampler names vary between providers or their values might be different defaults"
- "for custom we cant really rely on auto detection"
- "the behave as thing and vllm specifics outside of vllm are just an artifact from bits designing for our box not everyone elses"
- "how do we split it logically because we have some limits in connection and then some in presets"

<!-- /owner-voice -->

## Decision

A Custom endpoint is fully user-declared, in the same shape as a built-in row. The rulings are law in `docs/law/inference-model-facts-detail.md`, "What is inference, and what is not": the goal, standard 3 (an unknown server gets the protocol standard), standard 4 (the connection and preset split) and standard 5 (the user's declaration wins and curated rows only pre-fill). Route behaviour reads facts, never names, and `orb/no-route-identity-branch` holds it (`docs/law/Tier-3b-Providers.md` §11, invariant 14). The shapes that build it are in the same section, "The shapes, as built". Their homes: the `custom-openai` row in `packages/contracts/src/inference/builtin-providers.ts` with `customEndpointRows` in `packages/inference/src/capability/sources/curated/local-servers.ts`; the protocol checklist and server-type pick in `packages/contracts/src/inference/capability/override.ts` and `packages/inference/src/resolve/behave-as.ts`; sampler facts per server in `packages/contracts/src/inference/capability/generation.ts`; typed this-server parameters in `packages/inference/src/plan/server-params.ts`; wire facts in `packages/contracts/src/inference/features.ts`. A declared parameter on a key a modelled knob holds is refused (`packages/contracts/src/inference/modelled-knobs.ts`), so D156 holds. A change to one of these sites checks the others: carriage and spelling in `packages/inference/src/plan/sampling.ts`, `requireDeclaredRoutes` in `packages/server/src/domain/connection/substrate/connection-patch.ts`, the connection editor in `packages/client/src/features/credentials/` and `packages/client/src/features/preset/components/params-deck.tsx`.

## Consequences

A new server needs a declaration, never a code branch on its name. The cases that hold the ruling are `tests/inference/backends/openai-compat/body-shaping.int.test.ts` (an undetected Custom endpoint sends only the OpenAI standard fields, with the vLLM row as the control) and `tests/server/domain/connection/verbs/server-fix.int.test.ts` (a refused field offers a fix that tightens only). Sampler facts are capability settings and typed parameters are body fields, which are the two inputs D301 names for a connection.

## Alternatives rejected

- Three Custom providers, one per protocol: one server would need three connections with the same URL, key, model list and limits, and the route planner chooses only within one connection.
- A free-form route editor: three fixed protocol ticks with an optional path cover every real server, and free-form routes add a second route grammar for no real case.
- Shareable profile export and import: no one has asked to share a connection, and the bundled picker choices are the curated rows.
- A "check samplers" button: it can only catch a rejected field, and the first real turn already surfaces the vendor's refusal naming that field, with its fix (`docs/law/inference-model-facts-detail.md`, "Fix from a refused turn").
- Raw YAML body parameters as the custom-parameter surface: untyped values cannot render as preset controls or be checked. The raw route body extras stay for arrays and objects.
- vLLM as the default for unknown servers: it sends vLLM-only fields to every vendor, and a model name does not establish the serving vendor (`docs/law/Tier-3b-Providers.md` §8).
- Amending D301: the sampler facts are capability settings, and the typed parameters are body fields. Those are the two inputs D301 names for a connection.
