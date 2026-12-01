---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,3,1,2,0
area: client
plan: unwired-code
---

# The macro diagnostics list shows a legacy alias beside its macro

## What

Find the client surface that lists registered macros for diagnosis and show a legacy alias beside the macro it maps to, instead of as its own entry; aliases already ride the catalog (`packages/client/src/lib/prompt-macros.ts`).

## Why

Split from 1973: a lane found the aliases in the catalog but could not find the diagnostics list the item named, so the first step is to locate or name that surface.

## Done when

The surface is named in the item evidence and shows each alias beside its macro, with a CT; if no such surface exists, the item records that and closes.

## Evidence

Filled at landing: what ran and where its output is.
