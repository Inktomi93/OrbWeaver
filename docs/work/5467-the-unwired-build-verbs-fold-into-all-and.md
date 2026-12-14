---
kind: tooling
status: doing
updated: 2026-12-14
priority: P1
challenge: B
scores: 2,1,1,1,2
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: unwired-code
---

# The unwired build verbs fold into all and the side verbs reuse its one build

## What

Make every `pnpm unwired` verb get its facts from one build path: scans run only under `all`; every graph question (census, verify, trial, sites, why, users, impact, reach) reads the shared build in process or from an `all --dump`; ledger and history verbs need no build. Move the `graph` verb's build flags onto `all`, retire the standalone verbs and the separate `brand-flow` CLI whose scans `all` runs, judge `ports` and `hits` against the same rule, and merge two verbs only where they share inputs and output shape.

## Why

A verb with a private build costs a full graph build per question and can drift from what `all` reports for the same scan; the verb count matters less than each verb having one source of facts.

## Done when

No verb runs a scan `all` runs or builds a graph of its own; each graph question run with `--from` over an `all --dump` reports zero build rounds and the same output as a fresh build; every verb that cannot follow the rule says why in its help text; and the unwired suites pass.

## Evidence

Filled at landing: what ran and where its output is.
