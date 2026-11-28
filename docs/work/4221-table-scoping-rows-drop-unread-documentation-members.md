---
kind: work
status: open
updated: 2026-11-28
priority: P3
challenge: B
area: db
plan: unwired-code
---

# Table scoping rows drop unread documentation members

## What

ScopingRow and RowFor (packages/db/src/tenancy/index.ts) carry why, stamp and scope; scope is read by one test, why and stamp by nothing.

## Why

The registry exists so tsc classifies every table; unread string members are documentation in the wrong place.

## Done when

why becomes a comment per row; the owner-stamp guard reads stamp to pick its column, or stamp goes; scope gets a production reader or the test becomes a type test over the registry.

## Evidence

Filled at landing: what ran and where its output is.
