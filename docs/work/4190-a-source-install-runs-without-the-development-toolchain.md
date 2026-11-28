---
kind: work
status: doing
updated: 2026-11-28
priority: P2
challenge: A
area: release
lane: claude-b
---

# A source install runs without the development toolchain

## What

The root package.json declares every workspace package and the whole lint, test, mutation and codemod toolchain as devDependencies and no dependencies, and install.sh, install.cmd, start.sh and update.sh run pnpm install --frozen-lockfile, so a player's install carries it all. The first pnpm start builds the client with vite (decideStartBuild, tooling/src/stack/lib/start-plan.ts:95-109), and vite is a client devDependency (packages/client/package.json:80). release.yml uploads only the plugin-authoring assets (.github/workflows/release.yml:339). The image already installs production dependencies alone (Dockerfile:95, pnpm deploy --prod).

## Why

Install weight is the first thing a new user meets, and the app has to fit modest hardware; the player path should carry what the server runs, as the image does.

## Done when

A measurement in the item's evidence states what pnpm install --prod leaves out; each stable release attaches a prebuilt client bundle; the installers and update scripts fetch it and install production dependencies only; pnpm start runs from that bundle with no devDependency present and refuses with a named reason when the bundle is missing; .github/workflows/install.yml proves the lean install on Linux, macOS and Windows.

## Evidence

Filled at landing: what ran and where its output is.
