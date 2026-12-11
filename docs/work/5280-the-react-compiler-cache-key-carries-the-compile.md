---
kind: bug
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
---

# The React Compiler cache key carries the compile mode

## What

The persistent compiler cache in `packages/client/vite.config.ts` keys an entry on the toolchain digest, the vite environment name, the module type, the module id and the source bytes, but not the compile mode that decides whether the compiler emits its fast-refresh hash guard. One build mixed entries from both modes: `useWordListMemberTitle` compiled fresh with the guard and a memo cache of 6, while the regex, world-info and roster member-title hooks came from the cache without it at 5. Add every output-changing input to the key, and prove a build in one mode never serves an entry written in the other.

## Why

The poisoned cache produced real React errors ("Expected a constant size argument for each invocation of useMemoCache") when the Settings title host swapped member hooks in one fiber, so `word-list-member.ct.tsx` failed on main and passed in a fresh worktree; clearing `packages/client/node_modules/.cache/react-compiler` fixed it. The same mixing can reach the dev stack. Found merging the wl3 lane (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

The cache key includes every input that changes the compiled output, a check builds one module in both modes against one cache directory and gets the right output for each, and the four member-title hooks compile to one cache size in every build.

## Evidence

Filled at landing: what ran and where its output is.
