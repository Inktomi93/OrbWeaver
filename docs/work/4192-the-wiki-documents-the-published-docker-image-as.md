---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: docs
lane: claude-b
---

# The wiki documents the published Docker image as the Docker path and lists every named provider

## What

In the wiki repository, Install.md:57,62,65,149,185, Troubleshooting.md:14 and Share-with-Friends.md:57 tell Docker users to build from the checkout with docker/compose.build.yaml, and Install.md:185 says the image is never downloaded, while README.md:149 and docker-compose.yaml:28 pull ghcr.io/inktomi93/orbweaver. FAQ.md:25 names no NanoGPT, LiteRouter or DeepSeek entry and puts KoboldCpp and llama.cpp under Custom OpenAI-compatible, while Connect-a-Model.md:49-56 and :74 give each its own entry.

## Why

A user who follows the wiki builds an image the README says they never need, and a provider answer that disagrees with the Connect page sends them to the wrong dialog.

## Done when

Every wiki page gives docker compose up -d with the published image as the Docker path and the build overlay as the from-checkout alternative that update.sh already recognises; the FAQ provider answer matches Connect a Model and packages/contracts/src/inference/builtin-providers.ts.

## Evidence

Filled at landing: what ran and where its output is.
