---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,2
area: tooling
plan: package-and-domain-layering
---

# Dependency-cruiser's own checks hold the cake: scoped instability, shared-enough floors, ancestor doors, dynamic imports and licenses

## What

Owner asked which installed dependency-cruiser features we leave unused, naming instability as a measure for keeping the graph clean (deja:97933d8c-900f-4f62-977c-25fff656bf66). The unused conditions and options are listed in `node_modules/dependency-cruiser/types/restrictions.d.mts` and `options.d.mts`. Adopt these in `.dependency-cruiser.ts`, each on at zero in the area it covers, never repo-wide with exceptions:

- `moreUnstable` with `scope: "folder"`, door files excluded, in areas whose order is ruled: server domain folders by `DOMAIN_TIERS`, `contracts/src` modules after 5170, client feature sub-folders after 5168. Turn on the `metrics` option and add a `--output-type metrics` report to the plan-23 census, so instability drift is visible every run.
- `numberOfDependentsLessThan` for shared floors: a kit module and a server primitives module need readers in two places, which turns the single-consumer suspicions in `reports/code-reviewer/2026-12-09-dependency-layering-audit.md` into a check.
- `ancestor`: no file imports its own ancestor folder's door, replacing hand rules such as `inference-no-own-door`.
- `dynamic`: a dynamic `import()` is allowed only at named lazy loaders.
- `license`: no npm dependency under a disallowed license.
- `detectJSDocImports`: a JSDoc type import becomes an edge.
  Folder cycles stay 5165. `baseline` and `knownViolations` stay off by the owner's no-baselines ruling.

## Why

The layering audit found repo-wide `moreUnstable` too noisy for a gate, because doors import their own files and npm imports count as outgoing edges, but scoped to areas with a ruled order it holds the real inversions. The other checks replace hand-kept rules or close ways to route around a static rule.

## Done when

Each listed check is in `.dependency-cruiser.ts`, refuses a planted edge, and is on at zero in every area it names, and the plan-23 census writes the metrics report.

## Evidence

Filled at landing: what ran and where its output is.
