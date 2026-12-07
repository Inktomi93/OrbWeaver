---
kind: bug
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
lane: wt/agent-a7bf8fe0994a18b3c
plan: custom-endpoints
---

# The add dialog lists models for a Messages-first Custom server

## What

A saved Messages-first Custom connection lists its models through the Anthropic reader (5068). The add dialog's draft model list does not, so the model field is empty until the user saves. Make the draft listing use the same reader choice.

## Why

A user adding a Messages-only server sees no models to pick from.

## Done when

A component case adds a Messages-only Custom server and sees its models listed before saving.

## Evidence

Filled at landing: what ran and where its output is.
