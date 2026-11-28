---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: SSS
area: security
lane: wt/agent-a63cbd61eabffde49
---

# Choose whether a just-me install turns on sharing from the app

## What

From a just-me install, lasting sharing takes pnpm start --setup with me and friends (a restart), setting the owner password, the preconditions card's invites button and then Start sharing (wiki Share-with-Friends.md:21-75); pnpm share does the whole setup for one launch only. The review asks for one in-app control that does the lasting setup.

## Why

The headline feature should not take a restart and a terminal; switching the sign-in mode from inside the app changes who can reach the server, so it is the owner's call.

## Done when

Owner ruling: one Start sharing button on a just-me install walks the owner through setting a password and turns on password sign-in, multiple humans and discreet login itself, with a CT and an e2e run.

## Evidence

Filled at landing: what ran and where its output is.
