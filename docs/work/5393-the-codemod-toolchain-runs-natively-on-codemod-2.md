---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
---

# The codemod toolchain runs natively on codemod 2

## What

`codemod` stays on 1.18.7 with `@jssg/utils` 0.0.11 and `@codemod.com/jssg-types` 1.6.3. Codemod 2 is a new engine that runs old codemods in a compatibility mode and deprecates `codemod/main` and `langs`; the two companion packages target it. Move the three exact pins in `pnpm-workspace.yaml` together, to codemod 2.2 (the newest that passes `minimumReleaseAge`), `@jssg/utils` 0.1 and `@codemod.com/jssg-types` 1.7. Re-port or drop `patches/@codemod.com__jssg-types@1.6.3.patch` against the new types. Neither 1.6.3 nor 1.7 declares `existsSync` in its `fs` module although the sandbox runtime provides it, so the `readdirSync` check in `tooling/src/codemods/prove-population/scripts/codemod.ts` stays unless the new types add it. Update `.claude/skills/codemod/SKILL.md` and its `reference/api.md` where commands or the authoring API change.

## Why

The repo's mass migrations run through these codemods; a deprecated engine line stops receiving fixes.

## Done when

Every codemod under `tooling/src/codemods/` runs on codemod 2 without the compatibility mode, the companion packages sit on their codemod 2 lines, and the codemod fixture tests pass.

## Evidence

Filled at landing: what ran and where its output is.
