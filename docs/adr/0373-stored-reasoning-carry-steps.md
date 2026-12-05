---
kind: adr
status: active
updated: 2026-12-05
---

# A turn carries stored reasoning back by one resolution with named steps

## Context

A reply's reasoning is stored on its assistant row, signed or unsigned. A later turn can send it back to the model, and the user chooses how much with the preset's `carryReasoning`: `off`, `tool-chain` or `conversation`. This decision states whether stored unsigned reasoning feeds a plain-text replay, and gives the carry's steps a home outside the file header of `packages/inference/src/plan/reasoning.ts`.

## Decision

`resolveCarryReasoning` in `packages/inference/src/plan/reasoning.ts` is the one resolution. The funnel and the chat engine both read it. It takes these steps, in order:

1. A preset that sets no carry runs `off` (`CARRY_REASONING_DEFAULT`), and a set `off` runs `off`. No warning.
2. A turn that runs with reasoning off, on a route with no signed between-tools progress, runs `off` with `sampling_knob_dropped` on the `carryReasoning` knob.
3. A route whose `reasoning.replay` is `none` runs `off` with `sampling_knob_dropped`.
4. `conversation` on a progress-only turn runs `tool-chain` with `carry_reasoning_downgraded`, because a signed progress block cannot survive a prefix edit.
5. `conversation` on a prefix-bound model, on a route without `prefixEditSafe`, runs `tool-chain` with `carry_reasoning_downgraded`. A prefix-edit-safe route keeps `conversation`.
6. `conversation` makes the chat engine put each stored reasoning part back on its own assistant row (`carryReasoningParts` in the history build). `tool-chain` keeps only the current turn's tool loop.
7. Stored unsigned reasoning does feed a plain-text replay. On a `text` replay route each carried part rides as its prose, and a converter that round-trips no provenance ignores the part's `meta`. On a `signed` route the part keeps its signature.

The tests that hold each step:

| Step | Test |
| - | - |
| 1 to 5 | `tests/inference/plan/reasoning.int.test.ts`, the "reasoning carry" cases |
| 4 | `tests/server/domain/chat/engine/sonnet-progress-replay.int.test.ts` |
| 2, at a real turn | `tests/server/domain/buddy/verbs/build.int.test.ts`, the captured-warnings case |
| 6 and 7, signed | `tests/inference/backends/anthropic-messages/chat-wire.int.test.ts`, the replayed-thinking cases |
| 7, plain text | `tests/inference/backends/openai-compat/body-shaping.int.test.ts`, the replayed-reasoning row case |
| 7, OpenRouter text | `tests/inference/roles/openrouter-reasoning-wire.int.test.ts` |

## Consequences

A new carry rule is a step in `resolveCarryReasoning` and a row in the reasoning planner's carry cases. A route that cannot take replayed thinking states `replay: "none"` in a curated row; the backend never strips reasoning parts by model name. The user sees each dropped or lowered carry as a warning on the turn.

## Alternatives rejected

- Drop unsigned reasoning from a text replay: it throws away the model's own context on every open-weights route, where unsigned reasoning is the only kind.
- Carry by default: it costs tokens on every turn and changes a reply the user did not ask to change.
- Grey the carry control per route: the user cannot reason about a control that greys by route, so the turn keeps the setting and names the drop.
