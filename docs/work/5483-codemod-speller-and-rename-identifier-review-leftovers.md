---
kind: tooling
status: blocked
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
blocked: on 5472
plan: unwired-code
---

# Codemod speller and rename-identifier review leftovers

## What

Three fixes. First, rename-identifier counts every node spelled like an alias in its alias group, not just real sites, so a valid rename is refused: `obj.g()` beside `export { getLog as g }` in the declaring file. Second, the shared import speller that 5472 adds under the floor's shared facts assumes only tooling and its tests import tooling, but root configs such as `eslint.config.ts` and `.dependency-cruiser.ts` and `tests/client/package-effects.test.ts` do too, so a move of a declaration they import is refused. Third, rename-identifier's codemod description still names the semantic-analysis search it no longer runs.

## Why

Code review of the codemod and unwired dedupe found each: one valid rename refused, one premise false on the tree, one stale description.

## Done when

The alias case renames with a red-first fixture, a move of a tooling declaration a root config imports repoints that config, and the codemod description names the graph-sites plan.

## Evidence

Filled at landing: what ran and where its output is.
