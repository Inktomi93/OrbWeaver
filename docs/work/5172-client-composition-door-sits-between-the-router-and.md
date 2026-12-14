---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,0,1,1,1
area: client
lane: wt/agent-a0a92e1632dc819a9
plan: package-and-domain-layering
---

# Client composition door sits between the router and the route component, and the tier ladder reads in import order

## What

Move `packages/client/src/routes/app-root.tsx` into `compose/` and add a rule that compose sits below routes; restate `docs/law/client-architecture-lockdown.md` §0 and the §3 tier numbers in the order the rules encode (lib, state, data and forms, components, features, compose, routes); name `owner-css/` in a tier or fold it into `lib/`. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B8 and B9.

## Why

`compose/` and `routes/` import each other, and the lockdown numbers `components` below `lib` while its own rules put `lib` at the floor.

## Done when

No compose file imports routes, the law text matches the rules, and `owner-css/` is under a floor rule.

## Evidence

Filled at landing: what ran and where its output is.
