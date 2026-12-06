---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: preset
plan: model-facts
---

# A pinned route that drops a stated value offers the auto route that carries it

## What

From the preset carriage lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the offer to switch a pinned connection to the route that carries a value triggers on compose fallbacks only, so a pinned route that composes the turn but drops a stated value, such as a seed, makes no offer.

## Why

A user pinned to a route that silently loses a setting is never told another route keeps it.

## Done when

The offer triggers on any drop warning for a stated value as well as a fallback, with a case for DeepSeek pinned to plain chat with a seed.

## Evidence

Filled at landing: what ran and where its output is.
