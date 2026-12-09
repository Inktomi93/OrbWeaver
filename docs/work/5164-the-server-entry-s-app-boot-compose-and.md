---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,1,1,1,1
area: server
---

# The server entry's app, boot, compose and http modules form no import cycle

## What

A dependency-cruiser module graph of `packages/server/src` shows one strongly connected set: `entry/app.ts`, `entry/boot`, `entry/compose` and `entry/http`, with two-way pairs `app.ts`/`http`, `boot`/`compose` and `compose`/`http`. Find what each back edge carries and order the composition root so boot builds compose, compose builds http, and app wires them, with no edge back.

## Why

A cycle in the composition root makes start-up order implicit and hides which module owns each built service.

## Done when

The module graph of `packages/server/src/entry` holds no strongly connected set, and a `no-circular` rule scoped to it passes.

## Evidence

Filled at landing: what ran and where its output is.
