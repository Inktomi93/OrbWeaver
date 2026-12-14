---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: server
lane: wt/agent-a7d058fb772a52417
plan: package-and-domain-layering
---

# The server entry's app, boot, compose and http modules form no import cycle

## What

A dependency-cruiser module graph of `packages/server/src` shows one strongly connected set: `entry/app.ts`, `entry/boot`, `entry/compose` and `entry/http`, with two-way pairs `app.ts`/`http`, `boot`/`compose` and `compose`/`http`. Find what each back edge carries and order the composition root so boot builds compose, compose builds http, and app wires them, with no edge back.

## Why

The files import each other across folders in both directions (no file-level cycle; the folders tangle), so the composition root's build order is implicit and no folder clearly owns each built service.

## Done when

The `packages/server/src/entry` folder graph holds no folder cycle, and a folder-scope circular rule (5165) scoped to it passes.

## Evidence

Filled at landing: what ran and where its output is.
