---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 1,1,2,1,1
area: server
plan: major-dep-upgrades
---

# node-av moves to 7 for motion preparation

## What

`@orb/server` depends on `node-av` 6.1.1, the packaged ffmpeg the motion preparation runs (`docs/law/Tier-3b-Providers.md` §8). Version 7 removes the download installer: the ffmpeg command line comes from the `@seydx/node-av-ffmpeg` platform packages instead. The move needs a `packageExtensions` entry declaring the platform package, a rewrite of `tests/tooling/install-builds.int.test.ts` for the new install path, and an amendment to the Tier-3b-Providers section, then proof that the Linux, macOS and Windows binaries are selected for both architectures.

## Why

Owner ruled the major updates are boarded and land after the model-facts plan closes; the binary check in `packages/server/src/entry/check-media.ts` guards the shipped image.

## Done when

The server runs on node-av 7 with the platform package declared; the install-builds test covers the new path; the Tier-3b-Providers section states the new install; the media check passes after install, build and production assembly on Linux, macOS and Windows; the motion preparation tests pass.

## Evidence

Filled at landing: what ran and where its output is.
