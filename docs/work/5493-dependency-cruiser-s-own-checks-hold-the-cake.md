---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,2
area: tooling
lane: wt/agent-a0a92e1632dc819a9
plan: package-and-domain-layering
---

# Dependency-cruiser's own checks hold the cake: scoped instability, shared-enough floors, ancestor doors, dynamic imports and licenses

## What

Owner asked which installed dependency-cruiser features we leave unused, naming instability as a measure for keeping the graph clean (deja:97933d8c-900f-4f62-977c-25fff656bf66). The unused conditions and options are listed in `node_modules/dependency-cruiser/types/restrictions.d.mts` and `options.d.mts`. Adopt these in `.dependency-cruiser.ts`, each on at zero in the area it covers, never repo-wide with exceptions. Measured in the cake lane's `cbcake-dependency-cake.md`:

- `moreUnstable` with `scope: "folder"`, door files excluded: at zero for server layers and server domains, so gate those; keep other levels as warnings until each level's cake item lands. Turn on the `metrics` option and add a `--output-type metrics` report to the plan-23 census.
- `numberOfDependentsLessThan` counts files and takes no groups, so the rule holds two readers outside the package and the census holds the two-package bar. Wire, fold or rule each kit and server primitive module with one reader.
- `ancestor` replaces `inference-no-own-door`; its one site is `packages/client/src/forms/editor/bound-fields/textarea-field.tsx`.
- `dynamic` is at zero with a `LAZY_LOADERS` table naming each loader and its reason.
- `license`: `@anthropic-ai/claude-agent-sdk` is the one miss; allow it by package name in `LICENSES_ALLOWED` with its reason.
- `detectJSDocImports` adds no edge on this tree; leave it off.
  Folder cycles stay 5165. `baseline` and `knownViolations` stay off by the owner's no-baselines ruling.

## Why

The layering audit found repo-wide `moreUnstable` too noisy for a gate, because doors import their own files and npm imports count as outgoing edges, but scoped to areas with a ruled order it holds the real inversions. The other checks replace hand-kept rules or close ways to route around a static rule.

## Done when

Each listed check is in `.dependency-cruiser.ts`, refuses a planted edge, and is on at zero in every area it names; the license rule names the agent SDK with its reason; and the plan-23 census writes the metrics report.

## Evidence

Filled at landing: what ran and where its output is.
