---
kind: plan
status: active
updated: 2026-12-08
rank: 22
---

# A Custom endpoint is a server the user declares, in the same shape as a built-in row

## Goal

A user adds any OpenAI-compatible server, a hosted vendor or their own box, and gets exactly the routes, samplers and parameters that server takes, with no code change and no reliance on detection.

The shape is built. Its rulings are law in `docs/law/inference-model-facts-detail.md`, "What is inference, and what is not": the goal (a true Custom endpoint is fully user-declared), standard 3 (an unknown server gets the protocol standard, which is what "Unbake Custom" delivered), standard 4 (the connection/preset split, with its table), standard 5 (the user's declaration wins and curated rows only pre-fill), and the shapes that build them under "The shapes, as built".

Owner words that set this direction (deja:61275a0a-0c69-4e70-a7df-96caa953232b):

- "lets brainstorm on design so its flexible and easy for users and easy to add stuff on so we arent hand maintaining stuff like sampler names vary between providers or their values might be different defaults"
- "for custom we cant really rely on auto detection"
- "the behave as thing and vllm specifics outside of vllm are just an artifact from bits designing for our box not everyone elses"
- "how do we split it logically because we have some limits in connection and then some in presets"

## Shape

Each step below is built. The home of each is named here; the rulings are in the law cited above.

1. **Route behaviour reads facts, never names.** Wire facts come from `WIRE_DEFS`, and a server's native chat route from `NATIVE_CHAT_DEFS` (`packages/contracts/src/inference/features.ts`) and the transport table in `packages/inference/src/backends/openai-compat/model.ts`. `orb/no-route-identity-branch` holds it (`docs/law/Tier-3b-Providers.md` §11, invariant 14).
2. **Unbake Custom.** The `custom-openai` row (`packages/contracts/src/inference/builtin-providers.ts`) states only `diagnostics`, `detectServer` and `declaredTurns`. `customEndpointRows` (`packages/inference/src/capability/sources/curated/local-servers.ts`) give an unknown server the OpenAI chat standard sampler set and the protocol's own off values.
3. **Protocol checklist and server-type picker.** A Custom connection states the protocols its server answers (`declared.ownRoutes`) and may pick the server running behind the URL (`declared.serverType`), which pre-fills routes and outranks detection (`packages/contracts/src/inference/capability/override.ts`, `packages/inference/src/resolve/behave-as.ts`).
4. **Sampler facts per server.** `SAMPLER_MEANINGS` holds one meaning per knob, and a route's `samplerSpellings` states how its server spells each (`packages/contracts/src/inference/capability/generation.ts`). The connection editor shows them as a grid generated from `SAMPLER_KNOBS` (`packages/client/src/features/credentials/components/connection-sampler-grid.tsx`).
5. **This-server parameters.** A connection declares typed parameters (`declared.params`). The preset draws them as a "This server" cluster (`packages/client/src/features/preset/components/server-params-cluster.tsx`), and a turn sends each as a body field (`packages/inference/src/plan/server-params.ts`). A parameter on a key a modelled knob holds is refused (`packages/contracts/src/inference/modelled-knobs.ts`), so D156 holds: no second surface for a modelled knob.

## Rejected

- **Three Custom providers, one per protocol.** One server would need three connections with the same URL, key, model list and limits, and the route planner chooses only within one connection.
- **A free-form route editor.** Three fixed protocol ticks with an optional path cover every real server. Free-form routes add a second route grammar for no real case.
- **Shareable profile export and import.** No one has asked to share a connection. The bundled picker choices are the curated rows.
- **A "check samplers" button.** It can only catch a rejected field, and the first real turn already surfaces the vendor's refusal naming that field, with its fix (`docs/law/inference-model-facts-detail.md`, "Fix from a refused turn").
- **Raw YAML body parameters as the custom-parameter surface.** Untyped values cannot render as preset controls or be checked. The raw route body extras stay for arrays and objects.
- **vLLM as the default for unknown servers.** It sends vLLM-only fields to every vendor, and a model name does not establish the serving vendor (`docs/law/Tier-3b-Providers.md` §8).
- **Amending D301.** The sampler facts are capability settings, and the typed parameters are body fields. Those are the two inputs D301 names for a connection.

## Coupled sites

- `packages/contracts/src/inference/builtin-providers.ts`: the `custom-openai` row
- `packages/contracts/src/inference/features.ts`: `DEFAULT_SAMPLER_KEYS`, `samplerKeys`, `SAMPLER_ENVELOPE_SPELLINGS` and `NATIVE_CHAT_APIS`
- `packages/contracts/src/inference/capability/generation.ts`: `SAMPLER_KNOBS`, `SAMPLER_MEANINGS` and the sampling shape
- `packages/contracts/src/inference/capability/override.ts`: the `declared` block
- `packages/contracts/src/inference/modelled-knobs.ts`: body-key owners
- `packages/inference/src/capability/sources/curated/local-servers.ts`: the protocol-standard rows
- `packages/inference/src/resolve/behave-as.ts`: the server-type pick and detection
- `packages/inference/src/plan/sampling.ts`: carriage and spelling
- `packages/server/src/domain/connection/substrate/connection-patch.ts`: `requireDeclaredRoutes`
- `packages/client/src/features/credentials/`: the add dialog, the sampler grid and the parameter editor
- `packages/client/src/features/preset/components/params-deck.tsx`

## Test plan

- `tests/inference/backends/openai-compat/body-shaping.int.test.ts`: an undetected Custom endpoint sends only the OpenAI standard fields, with the vLLM row as the control.
- `tests/server/domain/connection/verbs/server-fix.int.test.ts`: a refused field offers a fix that tightens only.
- A preset value of off, or a special value, reaches each server in its own spelling, proved red with the translation removed.
- A declared parameter renders only while its connection is the Chat connection, and the stored value reaches the body under its key; a parameter that shadows a modelled knob is refused.
