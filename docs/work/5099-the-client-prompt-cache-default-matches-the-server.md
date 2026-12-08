---
kind: bug
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
lane: wt/agent-ac6053beec218070f
plan: custom-endpoints
---

# The client prompt-cache default matches the server's

## What

`promptCacheChangedCount` and the connection editor derive the cache toggle's default from `promptCacheDefaultEnabled` alone. For a route that caches only implicitly and has no curated fact, the server default is now off while the client shows it on. Read the same default the server resolves.

## Why

Found after 5095: the editor would show a setting that is not the one in effect.

## Done when

A component case on an implicit-cache route shows the toggle off, matching the server's resolved default, proved red first.

## Evidence

Filled at landing: what ran and where its output is.
