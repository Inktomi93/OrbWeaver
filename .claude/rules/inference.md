---
paths:
  - packages/inference/**
---

# Inference

Read `docs/law/inference-model-facts-detail.md`, "What is inference, and what is not", before you change this package. It holds the package's goal, its standards, its boundary and the shapes that build them.

## Build on the settled shapes

<!-- owner-voice -->

"I don't want to be constantly redoing and undoing and redoing stuff we've done."

<!-- /owner-voice -->

- Extend the shapes that the law lists as built. Never replace, bypass or reverse one.
- Before you change a shape, search the decisions and reviews behind it: the law sections "Decisions" and "Settled questions" in `docs/law/inference-model-facts-detail.md`, `docs/adr/0374-a-custom-endpoint-is-fully-user-declared.md`, the other ADRs and `git log -S`. A shape that looks wrong often has a recorded reason.
- A change that would undo a recorded shape or ruling needs a new owner ruling first. Report the conflict with its evidence, and do not build the reversal.
- Reuse the solved type traps. Write a total table as `as const satisfies Record<Union, V>`. Type each spread fragment on its own, because `satisfies` never checks spread keys for excess. Derive the capability record with one projection per block, never one generic mapped type.

## Read facts, never names

- Put a model-specific or provider-specific quirk in a curated row under `packages/inference/src/capability/sources/curated/`, never in backend code or a special case in `synthesize.ts`'s fold.
- Read a fact from the resolved `Capability`, the route's folded features, `WIRE_DEFS` or a total `Record` keyed by the union. Never compare a model, provider, server, wire, api or dialect with a name: `docs/law/Tier-3b-Providers.md` §11, invariant 14, states the rule and its checker.
- Give an unknown server the protocol standard, never one server's defaults.

## Structured output and tool calls

A backend sends the plan from `packages/inference/src/plan/structured.ts` and spells no schema, vehicle or tool choice of its own. A vendor's schema subset or ceiling is a mode row in `packages/contracts/src/inference/wire-subset.ts` or a capability row, never a backend branch.

## Backends

- A summarize or structured item is a chat turn with the `side-gen` posture (`packages/inference/src/roles/side-gen.ts`). Fix side-generation behavior in the wire's chat path or the funnel (`packages/inference/src/plan/request.ts`), never beside them, so chat and side generation cannot drift.
- Wire vocabulary differs per backend. Read each backend's own wire key or schema; never assume one backend's field name holds for another.
- Audit a vendor SDK's own default retry config, not only the wrapper code (`packages/inference/src/backends/http/retry.ts`). An unset retry config can leave a silent long-running retry loop active.
- `packages/inference/src/backends/openai-compat/diagnostics.ts`: scrub secret literals from a response you display from a user-controlled endpoint, not just the outbound request; test against an endpoint that echoes its input.

## `backends/agent-sdk/`

- The agent-sdk path has no observable HTTP wire body. Capture the SDK query input (prompt, system prompt, resolved capability), never a reconstructed HTTP payload.
- `tokensIn` is the whole prompt of the turn. On agent-sdk read tokens from the result `usage`: `modelUsage` continues from the session's saved totals on a resumed or forked turn.
- A context cap plus `disableAutoCompact` forces `is_error`.
- The `outputFormat` schema and the terminal tools' schemas come from one structured plan (`sdkStructuredPlanOf` in `runner.ts`), never a local scrub, and the finished turn folds through that plan's `structuredChatResult`. The plan refuses what the Anthropic grammar cannot carry, such as `oneOf`, before the spawn.
- Tool-wire parallelism is a per-connection fact: agent-sdk alone declares `parallelToolControl: "none"` (`PROTOCOL_DEFAULT_FEATURES` in `packages/contracts/src/inference/features.ts` — the SDK mounts tools as a server it drives); the other defaults go on the wire (same file: `OPENAI_SHAPED_DEFAULTS` `field-where-honoured`, `ANTHROPIC_SHAPED_DEFAULTS` `field`, the `google-generative-ai` row of `PROTOCOL_DEFAULT_FEATURES` `parallel-only`), `PARALLEL_CONTROL` in `packages/inference/src/plan/tools.ts` models the vocabulary whole, and the router suite pins parallel calls riding (`tests/inference/resolve/router-model-facts.int.test.ts`).
- `terminal-tools.ts`: mount terminal tools through MCP and reach `hook_stopped` with `PreToolUse` `continue: false`. Never use `defer`; it is solo-only. `maxTurns` floors at 2 on a terminal turn.
