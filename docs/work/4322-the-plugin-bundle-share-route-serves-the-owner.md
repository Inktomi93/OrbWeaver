---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: plugins
plan: buddy
---

# The plugin bundle share route serves the owner's zip and refuses a foreign id

## What

Add a server test through `GET /api/plugin-bundle/:pluginId` that the owner gets the stored bundle zip's exact bytes with its headers, and every other caller or a foreign id gets the empty 404.

## Why

The client download test checks only the link and the download event, because the browser cannot intercept an anchor download, so the route's bytes and refusal are untested at the door.

## Done when

The route test passes for the owner and returns 404 for an admin, a co-member, an unknown id and a malformed id.

## Evidence

Filled at landing: what ran and where its output is.
