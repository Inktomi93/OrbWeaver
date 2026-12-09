---
kind: decision
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,2,1,1,2
area: server
plan: package-and-domain-layering
---

# Owner ruling: where server logic two domains share lives

## What

Core-0 §2 says contracts is the wire, §4 and D367 put server inter-domain op types there, and nothing rules functions, so shared server logic lands in contracts by elimination (`packages/contracts/src/stats/index.ts`, `prose/index.ts`, `theme/materialize.ts`, `character/index.ts`). Rule one of: the owning domain implements it and injects it as an op; a server tier for shared domain logic; or contracts holds it, stated. Evidence: `reports/code-reviewer/2026-12-09-contracts-package-audit.md`, F2.

## Why

No lawful home exists for logic two server domains share, so it goes to the most-depended-on package.

## Done when

Core-0 states the home, and the listed functions follow it.

## Evidence

Filled at landing: what ran and where its output is.
