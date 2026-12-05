---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 1,1,2,1,1
area: server
---

# node-av moves to 7 for motion preparation

## What

`@orb/server` depends on `node-av` 6.1.1, the packaged ffmpeg the motion preparation runs (`docs/law/Tier-3b-Providers.md` §8). Version 7 is a major. Move it and confirm the installer still selects the Linux, macOS and Windows binaries for both architectures.

## Why

Owner ruled the major updates are boarded and land after the model-facts plan closes; the binary check in `packages/server/src/entry/check-media.ts` guards the shipped image.

## Done when

The server runs on node-av 7; the media check passes after install, build and production assembly; the motion preparation tests pass.

## Evidence

Filled at landing: what ran and where its output is.
