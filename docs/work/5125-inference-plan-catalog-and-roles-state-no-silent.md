---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,0,1,1,0
area: inference
plan: model-facts
---

# Inference plan, catalog and roles state no silent defaults or split rules

## What

- `packages/inference/src/catalog/readers/nanogpt.ts:193-197` `NANOGPT_SAMPLER_NAMES`: refuse a missing built-in row. Add one throwing lookup beside `builtinProvider` in `packages/contracts/src/inference/providers.ts`, and use it in `catalog/readers/openrouter.ts` `openRouterRow` and `packages/server/src/domain/connection/persistence/local-light-seed.ts` `localLightProviderId`.
- `packages/inference/src/plan/compose.ts:748` `at`: throw on an out-of-range index instead of `?? list[0]`.
- `packages/inference/src/plan/compose.ts:472` and `packages/inference/src/plan/request.ts:340` `posture ?? "chat"`: default the posture once at the entry, and drop the unused default of `templateThinkingFor` in `packages/inference/src/plan/reasoning.ts:254`.
- `packages/inference/src/roles/side-gen.ts:121-122` `runSideGen`: read the task from `req.connection.task`, not from `"responseFormat" in req`.
- `packages/inference/src/roles/runtime-reads.ts:227` `providersAvailable` and `packages/inference/src/resolve/availability.ts:66` `staticVerdict`: one runtime-missing helper in `availability.ts`, read by both.
- `packages/inference/src/resolve/effective-knobs.ts:99-129` `probeKnobs`: build the plain sampler rows from `SAMPLING_RANGE_KNOBS`, and keep only the rows with a quality or reasoning input by hand.
- `packages/inference/src/backends/providers.ts:142` `rollbackError`: throw a `SuppressedError` that carries both failures, as `packages/db/src/client/driver/client.ts` does.

## Why

Standard 9 of the inference law refuses an invented value, and standard 10 gives a shared rule one home. Each site either falls back where it should refuse, or states one rule in two places that read different inputs. The non-enumerable `rollbackError` is lost from every log of the activation failure.

## Done when

Each listed fallback is a refusal or one default at the entry. The runtime-missing cause comes from one helper. `probeKnobs` cannot cross a preset field with another knob's value. A failed rollback shows in the thrown error's log.

## Evidence

Filled at landing: what ran and where its output is.
