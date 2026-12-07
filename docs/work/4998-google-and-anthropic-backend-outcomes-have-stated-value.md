---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
plan: model-facts
---

# Google and Anthropic backend outcomes have stated-value cases

## What

Cover the unasserted outcomes in `backends/google/` and `backends/anthropic-messages/`: Google image embed body, embed task type, dimensionality, batch split, count and width refusals, clamp warning, cached-content validation, media resolution and reply modalities, refusal reason table, tool-prompt usage, missing key and base URL; Anthropic automatic cache directive, clear-at demotion, verbosity and image-edit drop warnings, unknown event shapes, task budget and invalid extras, single-price cost details, api mismatch and side-generation concurrency; and the dispatch refusals.

## Why

The audit found the Google embed body and several warnings and refusals never run, so a wrong body is a vendor 400 or a wrong vector. Findings are in `reports/test-audit/2026-12-07/` report two.

## Done when

Each listed outcome has a case through the executor with scripted vendor answers and a stated expected value, proved red against a planted break.

## Evidence

Filled at landing: what ran and where its output is.
