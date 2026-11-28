---
kind: decision
status: open
updated: 2026-11-28
priority: P3
challenge: SSS
area: release
---

# Choose whether the installers default to Docker when Docker Compose is present

## What

install.sh:43-50 and install.cmd offer From source as the default choice even when docker compose version succeeds. The Docker path pulls the published image and builds nothing (docker-compose.yaml:28); the source path installs the whole workspace toolchain and builds the client bundle on the first start.

## Why

The default is what most first-time users take, and the source default costs the heaviest download and a build on a machine that could have pulled the image.

## Done when

The owner rules on the default; the installers ask with the ruled default; README.md:128 and the wiki Install page name the same default.

## Evidence

Filled at landing: what ran and where its output is.
