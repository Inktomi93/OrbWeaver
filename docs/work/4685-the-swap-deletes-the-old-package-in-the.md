---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: A
scores: 2,2,3,2,2
area: inference
plan: model-facts
---

# The swap deletes the old package in the commit that adopts the new one

## What

The cutover: delete `packages/inference`, rename the new package to it (name and directory), and repoint the workspace rows — cake, subpaths, grouping, knip, tsconfig programs, test mirror — in one commit, together with the changes that cannot land earlier because they cross the contract or the door: the OpenAI row's `responses` api and cell (4672), the selector replacing `selectRoute`'s `auto` (4641), the mark deletion and the readers that name a mark, `factsSchema`, the client's typed leaf keys (4677) and its rows reading a leaf's source (4674), and explain (4670). Every application import says `@orb/inference` throughout: before the swap it resolves to the old package, after it to the renamed new one, so **no import specifier is rewritten**. Files that name a mark do change, and that is the point of the commit rather than an exception to it.

## Why

A second package that outlives the swap is exactly the dingleberry the beside-build exists to avoid. Deleting it in the same commit is the only version where the tree cannot drift back into two implementations.

## Done when

One commit removes the old package and adopts the new one under its name together with the contract and door changes that depend on it; the gates name one package, not two; the application's import specifiers are byte-identical before and after; no parity specifier, alias or second door survives; the build-only rows that hold the new door to the names the application imports (the derived door contract test and the knip prod row) are deleted or repointed in the same commit; the test-only `inferenceRuntime` seam in `packages/server/src/entry/compose/services.ts` and the old package's import there are deleted; every server site, contracts member and client label a build lane deferred to the swap is moved in the same commit, starting with the `sibling-route` explain source and its client label from the 4668 lane report, the client typing from the 4670 lane report, and the pinned-route Auto offer (contracts key, error-mapping producer, client action) from the 4641 lane report, which closes 4641; the whole tree is green at that commit and green at the push; and the harness is either deleted with the swap or kept only where its fixtures document a shape.

## Evidence

Swap checklist (prepared by the 4685 prep leg, commit 31ed371719; the landing fills the results).

Order, on a clean main after the last residual lane merges:

1. `pnpm package-swap inference` (dry) prints `0 file(s) refused`. A refusal names a site a residual lane added: decide it in `tooling/src/package-swap/plans/inference.json` (a row, a cite or an edit), never by hand in the tree.
2. `pnpm package-swap inference --apply`. It applies the plan's 11 exact edits (the `inferenceRuntime` seam in services.ts, `tests/support/node/server.ts`, the mirror runtime fixture, the knip build-only row, the refinery preview's `structuredFitFor` call), folds the JSON gates, runs the `swap-workspace-package` workflow, deletes `packages/inference`, `tests/inference`, the door contract test and the parity harness, renames the adopted trees and `tests/tooling/native-inference-next-area-classification.test.ts`, runs `pnpm biome:write` and `pnpm install --offline --lockfile-only`, then proves every application import specifier byte-identical. Run `pnpm install --offline` after it to relink. A failed apply is undone with `git reset --hard` and `git clean -fd`.
3. Apply the deferred halves from `reports/lanes/2026-12-04-4685-swap/patches/` (the prep leg's report dir) with `git apply`: 01 the 4668 sibling-route source (contracts `EVIDENCE_TIERS` and `FACT_SOURCES`, the client label, the record's package tier and the fold ladder, and the two tests that pinned "no wire word yet"); 02 the 4641 Auto offer (contracts key, `domainDetail` producer, `ReplyFailure.autoRoute`, the composer's `SwitchToAuto`, a transport case and three CT cases); 03 the parity conversion (4688 and 4759's new columns as a new conformance suite, `stated-asks-never-silent`).
4. Hand edits the census or the checks name: the mirror's `capture-scope` case lost its seam (give `captureWireScoped` its 4693 server reader, or delete the flag with its only reader); the 48 knip findings the swap exposes (`reports/lanes/2026-12-04-4685-swap/knip-after-swap.txt`: in-file-only exports, fixture exports only the parity harness read, contracts exports only the old tree read); the law prose naming the second package (`docs/law/inference-model-facts-detail.md` lines the apply prints, `docs/plans/model-facts/design.md`, ADR 0015's temporary-package clause).
5. Then the mark deletion with its server readers, `factsSchema`, explain's wire shape (4670) and the client's typed leaf keys and source rows (4674, 4677): no lane wrote these yet.
6. No migration: no stored shape moves at the swap (design.md, Stored data).

Parity harness (stage 12): deleted with the swap; after the rename both columns are one package. Every register entry with a primary-source expected keeps a plain adopted case: 4660 plan/compose; 4663 plan/image-request-plan; 4675 conformance/sampler-coverage; 4691, 4715, 4714, 4728 backends/openai-compat/raw-tap; 4727 responses-turn and google/unmodelled-part; 4719 anthropic-messages/unmodelled-events; 4692, 4716 google/refusal-metadata and image-block; 4688, 4759 the converted file; 4722 agent-sdk/tool-input-examples; 4736 openai-compat/body-shaping and usage-reporting; 4741 plan/plan-presence; 4730 wire/chat-request-witness; 4666 capability/sources/model-key-cells; 4668 sibling-route/cross-route-restart; 4641, 4669 route/route-per-request. 4689 has no surface and stays open on its item.

The swap commit passes on the swapped tree: `pnpm typecheck`, `pnpm depcruise`, `pnpm knip`, `pnpm knip:prod`, `pnpm lint:eslint:parts`, `pnpm lint`, `pnpm test`, `pnpm test:ct` on the chat and credentials surfaces, `pnpm test:mutation` on the `packages/inference/` targets in `tooling/src/mutation-run/lib/targets.ts` with scores, a second dry `pnpm package-swap inference` that refuses nothing, and an empty search for `inference-next`, `@deprecated`, `TODO` and `FIXME`. It closes 4685 and 4641.

Dry run on a scratch clone of the prep branch (plan as committed, plus patches 01-03): 0 refused, 5050 application files with 0 changed specifiers, 3 law-prose spellings left; depcruise 0; biome:check 0; eslint 0 on the patched paths; typecheck red only on capture-scope (2 errors); `pnpm test` over tests/inference, server transport and refinery, contracts, client chat lib and credentials: 2052 passed, 1 failed (capture-scope); the chat CT 20 passed, both Auto reds caught; knip 48 findings, knip:prod 3, all swap-exposed (branch knip 0).
