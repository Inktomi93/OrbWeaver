---
kind: tooling
status: open
updated: 2026-12-13
priority: P2
challenge: SS
scores: 3,2,1,0,2
override: SS
plan: typed-enforcers
---

# Lint registration gaps in the leaf packages other than workbench

## What

Close the package-rule gaps the workbench audit found in other packages. Turn `orb/no-blind-catch` on for default-content, showcase-plugins and plugin-toolchain, and fix the three swallowed errors it finds (`readSeedAvatar` in `packages/default-content/src/index.ts` and `readSeedBackground`, `packPluginDirectory` in `packages/plugin-toolchain/src/index.ts`). Decide whether `trpc-output-declared-keys` belongs on contracts, db, default-content, showcase-plugins and plugin-toolchain, as it does on kit. Choose the directory shape that would add default-content, showcase-plugins and plugin-toolchain to the depcruise `package-subpath-crossing` set. Rule whether `tests/support` and `tooling` should stay outside every package-source rule.

## Why

The workbench audit compared each package's resolved ESLint rule set against its siblings' rows. These packages lack rule blocks their siblings carry, and no ruling explains why. A swallowed error in shipped default content or the plugin toolchain hides a real fault.

## Done when

Each listed rule is on for each package where it applies, with the reason recorded where it does not. The three swallowed errors are fixed at the site, with no suppressions. A planted violation in each newly covered package turns its tool red. `pnpm lint:eslint` passes on those packages.

## Evidence

Filled at landing: what ran and where its output is.
