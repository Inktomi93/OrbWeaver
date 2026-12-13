---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
plan: package-and-domain-layering
---

# Codemod suite and runner gaps after the 2.2 port

## What

Gaps the port review left, one surface (the codemod runner and its suite): (1) the dry-run workflow smoke in `tests/tooling/codemods/fixtures.suite.repo.int.test.ts` checks only exit 0, so a workflow whose step visits no file passes, and in nine packages the smoke changes nothing; it should assert the run changed or visited the fixture's files. (2) Apply-only workflow steps, such as `class-token-to-prop` recording its skip sidecars, run in no test; cover them with `codemod/testing` `runWorkflow` or a non-dry run that skips the shell steps. (3) The shared `runTransform` returns a transform's data without its file path, so per-file counts in a step's outputs cannot be matched to files. (4) `rename-identifier` refuses a declaring file that is not `.ts`; give its workflow a `.tsx` step.

## Why

Each gap lets a wiring break in a codemod workflow pass the suite while the real run fails or reports wrong counts; the review planted a break for (1) and (2) and the suite stayed green.

## Done when

A planted break of each kind (a step whose include matches no file, a sidecar writer that writes nothing) turns `tests/tooling/codemods/fixtures.suite.repo.int.test.ts` red, workflow outputs carry their file path, and `rename-identifier` renames a declaration in a `.tsx` file.

## Evidence

Filled at landing: what ran and where its output is.
