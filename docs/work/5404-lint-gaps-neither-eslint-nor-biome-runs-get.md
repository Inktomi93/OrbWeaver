---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
blocked: owner
plan: typed-enforcers
---

# Lint gaps neither ESLint nor Biome runs get one home each and turn on at zero

## What

A comparison of ESLint's resolved rules for a client component, a server file, a Node test and a CT with Biome's 2.6.10 schema found checks no linter runs. Turn each on in one home and fix every site, with no baseline: Biome `noArrayIndexKey` (the UI rule's real-`rowIds` requirement), `noChildrenProp`, `useIframeSandbox` (plugin and styled-reply frames), `noExportsInTest`, `noUntrustedLicenses` and `noDuplicateDependencies`; typescript-eslint `prefer-readonly` for never-reassigned class fields; ESLint `no-await-in-loop` where a loop is not deliberately sequential, a deliberate one fixed in the rule's options or by restructuring, never by a disable; and Biome `noJsxLiterals` for copy written inline in JSX, applied with the `literal-to-binding` codemod onto the zero-import copy modules. Already covered and left alone: skipped tests, duplicate hooks, env reads (`orb/sole-env-reader`), inline styles, and the type-aware condition, deprecation and sort rules. `noSecrets` stays off: the credential scrubber is the ruled home.

## Why

Each gap is a defect class a rule can hold at zero; the typed-enforcers direction closes a repeated defect with a rule, and two linters each half-covering a check is no home at all.

## Done when

Every listed rule is on as an error in exactly one linter with every site fixed; `pnpm lint` and `pnpm lint:eslint:parts` pass; the JSX-literal sweep lands through the codemod with its census and leftover hand list.

## Evidence

Measured on main `d936a78a9d` in a throwaway worktree, Biome with `--only` and ESLint through `pnpm lint:eslint:parts`, with a planted violation proving each zero:

- Biome `noArrayIndexKey`, `noChildrenProp`, `useIframeSandbox`, `noExportsInTest`, `noDuplicateDependencies`: no site in the tree; each fired on its planted probe.
- Biome `noUntrustedLicenses`: no site, and no value here; with no deny list it flags only non-SPDX licenses, and the project ships AGPL-3.0, so a copyleft deny list has no target.
- `@typescript-eslint/prefer-readonly`: three sites, all in `packages/kit/src/macro/registry.ts`; the block needs type information, so it mounts only on typed parts (the root part crashed on a file with no program).
- `no-await-in-loop`: thousands of sites, most in tests that drive a page in order, the rest mainly server and tooling loops that are sequential on purpose (directory walks in `cas.ts`, the drain in `frame-queue.ts`, the settle loop in `background.ts`); the rule cannot tell intended order from a missed `Promise.all`, so it is dropped.
- Biome `noJsxLiterals`: most hits are user-facing copy under `packages/client/src/features`, the rest punctuation and test stories; turning it on is a product-wide move of copy into copy modules and belongs in its own item.

Owner parked this item after the measurement.
