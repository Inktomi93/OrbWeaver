---
kind: adr
status: active
updated: 2026-12-05
supersedes: docs/adr/0156-customparameters-passthrough-exists-for-endpoints-we-cannot-model.md
---

# The user's own request body wins every collision outside the denylist

## Context

D143 clause (b) and D156 said the modelled param wins when a connection's extras key collides with it. Tier-3b section 10 and the body shaper said the user's body wins. A preset temperature of 0.8 with a custom body temperature of 1.2 had two recorded answers. The owner ruled that the user's custom body wins.

## Decision

This ADR supersedes D156 and amends D143 clause (b); D143 clauses (a) and (c), with (c) as D292 amends it, carry forward unchanged. On every wire that has a request body, the user's body merges last and wins every collision outside the denylist: a modelled param, a preset knob, and every key the body shaper computes. A preset temperature of 0.8 with a custom body temperature of 1.2 sends 1.2. The body is opaque: the app never parses it or maps its keys into app behavior. The denylist BELT_OWNED_BODY_KEYS in packages/contracts/src/inference/features.ts still drops its infra-owned keys with custom_parameters_ignored. No wire filters the body against a fixed key list. Where a vendor SDK models a key under its own option name (the anthropic-messages and google wires), that key rides once through the SDK's typed spelling and every other key merges verbatim. User extras and declared envelope keys pass through on every wire that has a body, with a witness, and no allowlist. The one home of the merge is backends/wire/user-body.ts; backends/openai-compat/body.ts (rules 1 and 2), and the anthropic-messages and google model factories call it, and ollama-native.ts translates the merged body for the native route. The guard is the openai-compat body case, a [restoration register](../plans/restoration-register/design.md) entry.

## Consequences

A user who sets a sampler in the custom body gets that value on the wire, even when the preset sets the same knob, on every wire. The preset editor can show a value the wire does not send for that connection. On OpenRouter, the user's `plugins`, `provider` and `session_id` replace the computed context-compression plugin, the cache-affinity upstream pin and the chat's session id whole, as the owner's rule that a custom body overrides every computed field says. Anthropic `fallbacks` and `context_management` reach the wire from the user's body, and their per-iteration billing is folded by iterations.ts.

## Alternatives rejected

Modelled wins on every transport: a user's own server is the user's config, and a key the user typed into its body must reach that server. A fixed extras allowlist on the hosted rows (OpenRouter, Anthropic, Gemini): a key the API accepts and the allowlist missed could not be sent at all.
