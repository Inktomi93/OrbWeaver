---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
lane: wt/agent-a03dfaf5a502854d2
plan: model-facts
---

# The agent-sdk env, system frames, seed blocks and terminal lift read one home each

## What

- `packages/inference/src/backends/agent-sdk/env.ts:118` `claudeRuntimeEnv`: key the builder by `CLAUDE_RUNTIME_ENV_KNOBS` (`packages/contracts/src/preset/index.ts:247`).
- `env.ts:234` `buildClaudeSdkEnv`: one exported `CLAUDE_CODE_DISABLE_CLAUDE_MDS` constant, shared with `HOST_OWNED_CLAUDE_ENV_KEYS` (`preset/index.ts:112`).
- `runner.ts:802` `handleSystem` and `wire-read.ts:154` `readSystem`: one table from subtype to schema and handler, with the ignored subtypes listed.
- `session/frames.ts:83` `toSdkBlock`, `:177` `frameBlockSchema`: one seed block type the producer returns and the projection reads.
- `terminal-tools.ts:45` `liftShapes`: rethrow any error that is not `JsonSchemaLiftError`.
  P3 pointers: reports/inference-crunch/shard-2.md lines 23, 27-34, 37, 48-51, 53-58

## Why

The env knob names, the system subtypes and the seed block keys are each spelled in two places with no type between them, and a programming error in the lift hides the terminal tools.

## Done when

A plant that misspells a runtime knob in `claudeRuntimeEnv` fails tsc, a plant that handles a new subtype in the runner without a schema fails tsc, and a `TypeError` thrown from the lift fails the turn in a test.

## Evidence

Filled at landing: what ran and where its output is.
