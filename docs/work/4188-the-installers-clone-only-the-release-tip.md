---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: B
area: release
lane: claude-b
---

# The installers clone only the release tip

## What

install.sh:83 runs git clone --branch release with full history, and install.cmd does the same at its :clone label; the Docker path clones the whole history too, although it needs only the compose files and the update scripts.

## Why

A first install downloads the project's whole history before the app can start, and a user who only wants to play pays for every past commit.

## Done when

Both installers clone with --depth 1; update.sh and update.cmd fetch and fast-forward a shallow checkout; the identity block (Settings, This install and GET /healthz) still reads the stable version on a shallow clone of a release tag, and update.sh:33 still prints the version through git describe; .github/workflows/install.yml proves the install and an update on Linux, macOS and Windows.

## Evidence

Filled at landing: what ran and where its output is.
