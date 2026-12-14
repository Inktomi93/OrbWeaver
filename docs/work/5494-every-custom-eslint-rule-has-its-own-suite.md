---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 2,0,1,1,1
area: tooling
lane: wt/agent-a402e6d79b433b8d6
---

# Every custom ESLint rule has its own suite with a refused case and an allowed case, and dead registry rows go

## What

Owner asked for every custom ESLint rule and its gaps (deja:97933d8c-900f-4f62-977c-25fff656bf66); audit in `reports/scout/2026-12-14-eslint-a.md`, `eslint-b.md` and `eslint-c-d.md`. Give each mounted rule or restriction id without a suite of its own one that names it, with a refused and an allowed case that goes red when the rule is removed: `browser-no-node-globals`, `baseui-portal-container-seam`, `test-factory-contract`, `types-in-contract`, `discovery-no-stats-rollups`, `ui-ct-no-color-literal`, `testid-typed-only`, `infra-auth-no-userid`, `infra-auth-pre-row-imports`, `membership-fan-guard`, `member-card-clamped`, `member-card-clamped-verb`, `no-test-fabrication`, `no-tailwind-dark-variant`, `zustand-selector-derived`, `no-mutating-register-api`, `no-raw-zustand-persist-registry`, `fetch-fn-in-features`, `no-static-staletime`, `context-shell-chrome`, `ui-variants-barrel-private`, `ui-no-inline-svg`, `ui-ct-no-inline-provider`, `ui-overlay-anchored-anatomy`, `ui-overlay-modal-anatomy`, a unit suite for `no-optional-alternatives`, and the `role-data-export-surface` rows judged per row. Delete the placeholder registry rows that a later same-key entry overwrites (`LOCAL_RESTRICTIONS` spread in `tooling/src/eslint/index.ts`), fix the nested-array files entry that narrows `no-context-returntype`, and give `closed-vocabulary-fixes.ts` and `authorClassIgnores` a direct case.

## Why

A rule with no suite can stop refusing anything and no check goes red. Shadowed rows read as live rules and are not.

## Done when

Every rule id `createOrbPlugin` registers is named by a suite under `tests/tooling/` with a refused and an allowed case, each new case goes red with its rule removed, no registry key is defined twice, and `no-context-returntype` fires on every authored `context.ts`.

## Evidence

Filled at landing: what ran and where its output is.
