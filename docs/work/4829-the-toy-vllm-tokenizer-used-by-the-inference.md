---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: tests
plan: model-facts
---

# The toy vLLM tokenizer used by the inference tests has one home in the testkit

## What

The banned-phrase warning suite added by the missing-tests lane holds a third copy of the toy vLLM tokenizer the other tokenize suites under `tests/inference/` also define. Give it one home in a testkit fixture module and import it from each suite. Source: `reports/code-reviewer/2026-12-05-missing-tests-batch.md`.

## Why

One home per concept (`AGENTS.md`); three copies of a scripted server drift apart when one suite changes its responses.

## Done when

One tokenizer fixture exists under `tests/support/` and every suite that scripts a vLLM tokenizer imports it; the suites pass.

## Evidence

Filled at landing: what ran and where its output is.
