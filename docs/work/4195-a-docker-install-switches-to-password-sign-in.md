---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: S
area: security
lane: wt/agent-a63cbd61eabffde49
---

# A Docker install switches to password sign-in by setting AUTH_MODE alone

## What

docker/orbweaver.env:22-24 sets AUTH_MODE=single-user, AUTH_FALLBACK=owner and the Docker bridge ranges in AUTH_FALLBACK_TRUSTED_PEERS, so a login mode needs AUTH_MODE, AUTH_FALLBACK=deny and an empty AUTH_FALLBACK_TRUSTED_PEERS in docker/orbweaver.local.env (README.md:187, wiki Share-with-Friends.md:49-57), and a missed line keeps the owner fallback. A source start already resolves an unset AUTH_FALLBACK from the mode (tooling/src/stack/lib/start-plan.ts:111-116). Route to security-builder.

## Why

Every extra line is a chance to ship a half-switched container, and the line most likely to be missed is the one that keeps granting the owner.

## Done when

AUTH_MODE=local alone in docker/orbweaver.local.env boots password sign-in with a deny fallback and no trusted peers; the single-user default still admits the bridge; an integration test through the env record proves both and a half-switched pair is refused at boot; README.md:187, docker/README.md and the wiki pages state the single line.

## Evidence

Filled at landing: what ran and where its output is.
