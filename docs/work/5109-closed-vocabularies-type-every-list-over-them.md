---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Closed vocabularies type every list over them

## What

- `packages/contracts/src/inference/server-fact.ts` `SERVER_FACT_KINDS`: derive it from `serverFactFixSchema` or a total `Record<ServerFactKind, …>`.
- `packages/contracts/src/inference/connection-ref.ts` `bindingActorSchema`: type its members by `Exclude<BindingActorKind, "user">`.
- `packages/inference/src/contract/chat-posture.ts` `SIDE_GEN_TASKS`: a total `Record<Task, ChatPosture>`, and a total posture table read by `packages/inference/src/backends/agent-sdk/runner.ts` `turnAbortOf`, `packages/inference/src/plan/reasoning.ts` `outputSizingOf` and `packages/inference/src/backends/openai-compat/diagnostics.ts`.
- `packages/inference/src/backends/wire/chat-request-witness.ts` `OWN_DROP_CODES`: state the owning code per `ChatApi` in a total table.

## Why

Each list checks only membership, so a new kind, actor, task, posture or api compiles and is read as nothing or as the default.

## Done when

A plant that adds a member to each union fails tsc at each of these sites.

## Evidence

Filled at landing: what ran and where its output is.
