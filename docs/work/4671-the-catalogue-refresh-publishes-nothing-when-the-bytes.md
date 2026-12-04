---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
plan: model-facts
---

# The catalogue refresh publishes nothing when the bytes are unchanged

## What

The OpenRouter and Google catalogue reads refetch whole lists on the refresh cadence even when nothing changed. There is no conditional request and no digest comparison before publishing, so a daily no-op rewrites the persisted snapshot and wakes every reader.

## Why

A refresh that cannot tell identical bytes from new ones is a periodic rewrite of a large snapshot for nothing. The server already keeps a persisted snapshot; a digest is the missing half.

## Done when

The refresh sends a conditional request where the vendor supports one, compares a digest before publishing, and leaves the snapshot and its readers untouched when the bytes are identical; a case serves an unchanged body and asserts no publish.

## Evidence

Filled at landing: what ran and where its output is.
