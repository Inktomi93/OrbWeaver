---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,2,0,1,1
area: automation
plan: test-foundation
---

# A test drives a model tool picture through an automation turn to its asset event depth

## What

The in-chat generate_image model tool and the inline reply picture path pass the turn's cascade depth to the asset store in one argument each, and no test proves it: the testkit has no way to drive a model tool call through an automation-started turn to an asset.created observable.

## Why

A dropped depth on either path lets an asset.created rule re-trigger itself past the cap with no test turning red.

## Done when

A testkit path scripts a model tool call in an automation-started turn, and int tests show the generate_image tool and the inline reply picture each stamp the turn's depth on asset.created, red when the pass-through is removed.

## Evidence

Filled at landing: what ran and where its output is.
