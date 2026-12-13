---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: typed-enforcers
---

# The type-aware lint turns on no-unsafe-class-instance-assignment at zero

## What

typescript-eslint 8.73 added `@typescript-eslint/no-unsafe-class-instance-assignment`, which refuses assigning a plain object to a class-typed binding where the class has private members or methods the object lacks. Run it over the tree, fix every real site, and turn it on as an error in `eslint.config.ts` with no suppression.

## Why

The typed-enforcers direction puts each repeated defect behind a rule at zero; a structural object passed as a class instance compiles today and then fails at a private-field read or a method call.

## Done when

The rule is on as an error for every TypeScript file the type-aware lint covers, every real site is fixed, a verified false positive is fixed in the rule's options or by a rule patch, and `pnpm lint:eslint:parts` passes.

## Evidence

Filled at landing: what ran and where its output is.
