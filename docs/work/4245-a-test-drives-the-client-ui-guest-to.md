---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,0,2,1
area: plugins
plan: test-foundation
---

# A test drives the client UI guest to its WASM memory wall

## What

No test runs the client-side UI plugin guest until its WASM linear memory refuses an allocation.

## Why

The server guest's wall is proven; the client guest shares the patched build but its refusal and recovery are unproven in the browser.

## Done when

A CT runs a UI plugin guest to its wall and asserts the guest is refused and the host page stays usable.

## Evidence

Filled at landing: what ran and where its output is.
