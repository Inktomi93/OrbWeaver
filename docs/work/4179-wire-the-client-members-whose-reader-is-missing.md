---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: client
lane: wt/agent-ad75902bc6a995206
plan: unwired-code
---

# Wire the client members whose reader is missing that the unwired judge pass found

## What

- `StExportPreviewAnswer.refused` (packages/client/src/data/st-export-preview\.ts): the preview hook reads `"report" in answer ? ready : { status: "running" }` (client workloads/hooks/use-st-export-preview\.ts:49), so a refused export preview shows as still running and the refusal code is dropped; the preview should show the refusal
- `OwnerCssHook.*` (packages/client/src/owner-css/hook.ts): the theme CSS completions and warnings read values and members (client config/lib/theme-css-completions.ts:13, theme-css-warnings.ts:97), but no OWNER_CSS_SURFACE hook declares them, so an appearance-attribute hook never completes or checks its values; only tests write them

## Why

Each member carries data a production path should act on, and the reader that would act on it is missing, so the behaviour the member exists for never happens.

## Done when

Each listed member has its production reader and a test that fails without it; a scoped unwired graph run reports none of the listed keys.

## Evidence

Filled at landing: what ran and where its output is.
