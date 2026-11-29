---
kind: bug
status: doing
updated: 2026-11-29
priority: P2
challenge: B
area: kit
lane: wt/agent-af28ea34a72292b0f
plan: unwired-code
---

# The kit code block marker linear-time test fails without coverage on

## What

tests/kit/content 'many code block marker lines between styles is read in linear time' failed once on a plain run, and several kit linear-time checks (tests/kit/content, expr-cost-bound) fail under V8 coverage.

## Why

A linear-time check that fails on a plain run is either a real superlinear path or a wall-clock test that flakes on a loaded box.

## Done when

The check measures work by an injected counter or a ratio between sizes rather than wall time, or the superlinear path is fixed; the test passes on repeat runs under box load and under coverage.

## Evidence

Filled at landing: what ran and where its output is.
