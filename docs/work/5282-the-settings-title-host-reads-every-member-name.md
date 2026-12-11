---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: B
scores: 2,1,1,1,2
area: client
---

# The Settings title host reads every member name through one hook

## What

`packages/client/src/features/config/lib/config-selection-title.ts` calls the open collection's own `useMemberTitle`, so switching collections swaps one compiled hook for another inside one fiber, which only works while every collection's hook compiles to the same React Compiler memo size. Change the collection contract so the host owns one hook and each collection hands over what the host needs (for example its list query options), typed across the differently-typed tRPC lists.

## Why

The cache-mode fix from 5280 and its pinned member-title memo sizes guard the symptom; the swap itself stays a trap for any collection whose hook grows a memo slot. From the tl7 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

The title host calls one hook for every collection, the member-title memo-size pin the 5280 compiler cache-mode test carries is removed, and the Settings title CTs pass.

## Evidence

Filled at landing: what ran and where its output is.
