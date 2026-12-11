---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,0,1,0,1
area: tooling
plan: package-and-domain-layering
---

# The dependency-cruiser config groups and names its rules by what they guard

## What

In `.dependency-cruiser.ts`: build `SUBPATH_MODULES` and `SERVER_TEST_TIERS` from `GROUPING_DIRS`; use one path escaper; move each rule into the array named for what it guards; give policy `package-subpath-crossing` a comment that says what it refuses; add one comment naming which preset rules are live and which are overridden; note or drop the two `tests/ui/markdown` rows in `PACKAGE_TEST_REACHES`, which no rule judges.

## Why

The arrays are the only map of the rules, several rules sit in the wrong one, and the preset's live rules are invisible in the file.

## Done when

No behaviour change: `pnpm depcruise` reports the same verdicts, and each rule sits in the array named for its domain.

## Evidence

Filled at landing: what ran and where its output is.
