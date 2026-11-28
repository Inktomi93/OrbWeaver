---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: SSS
area: release
lane: claude-b
---

# Choose whether the installers default to Docker when Docker Compose is present

## What

install.sh:43-50 and install.cmd offer From source as the default choice even when docker compose version succeeds. The Docker path pulls the published image and builds nothing (docker-compose.yaml:28); the source path installs the whole workspace toolchain and builds the client bundle on the first start.

## Why

The default is what most first-time users take, and the source default costs the heaviest download and a build on a machine that could have pulled the image.

## Done when

Owner ruling: install.sh and install.cmd detect Docker Compose and default to the published image; the source install stays behind a flag; both paths are tested on a clean machine.

## Evidence

Filled at landing: what ran and where its output is.
