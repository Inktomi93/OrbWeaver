---
paths:
  - "packages/server/src/**"
  - "tests/server/**"
---

# Server domains and infra

Before you add a file, an op between domains or a context builder, read `docs/law/Core-0-Architecture-and-Structure.md` §4: `service.ts` is the only composition root, `contract/` never types from its own implementation, and domains depend one way through ops, ports and events.

## Lists, auth, events

- A paged or virtualized list pushes every view (search, sort, filter, favorites) to a
  server query param. Never resolve an entity from a paged list with `.find()` or
  `.some()`; call its own `get()`.
- Brand a process-wide map's key type when it gains a scoping dimension, so a bare
  lookup fails to compile.
- A heal or detach verb for a vanished entity gates on the parent-FK membership
  directly, not the entity's own (now-gone) auth gate. A multi-scope junction read
  needs a per-case owner check, not one caller-wide filter.
- A fire-and-forget emit must never throw when its durable write rejects; classify a
  failed append by probing whether the aggregate still exists, and emit before
  deleting it, never after. A dropped chat append still fans live with `seq: null`
  unless `DROPPED_APPEND_FANS` rules it out (D342). A derived index rebuilt after a durable write must not
  reject the write; latch it stale and let the bus retry.
- `domain/*/substrate/**` and `domain/*/engine/**` are not type homes; export through
  the domain's `contract/` or `@orb/contracts`.

## automation (`domain/automation/**`)

- Rule dispatch runs in mint position order over one shared CEL env
  (`packages/server/src/domain/automation/engine/cel-env.ts`); a preset that stamps then reads a var mints a private key.
- `update-rule`'s PUT clears `rule_preset` provenance on purpose; a new per-rule
  preference gets its own verb, never the PUT.

## settings (`domain/settings/**`)

- `packages/server/src/domain/settings/substrate/merge.ts`'s `deepMergePlain` recurses on untagged plain objects, so `{}` is a
  no-op; `null` is the only merge-expressible clear. A tagged object (`kind`) is one variant and replaces whole, so a later variant
  cannot inherit the stored variant's fields and heal through the strict parse. Test a clear-via-patch end to end.
- Stamp `USER_SETTINGS_SCHEMA_VERSION` (`@orb/contracts/settings`) on a versioned
  fixture, never a version literal, or the v1→v2 lift drops the override.
- A settings latch can revert to defaults silently; gate a latch-only seeder with a
  data-derived second check that heals it.

## tool-use (`domain/tool-use/**`)

- A model-facing tool argument schema holds only JSON-Schema-representable fields: no
  branded-id or `.transform()` field, and no id a model cannot author.

## refinery (`domain/refinery/**`)

- An output-budget window reserve scales with input size; a fixed constant
  undercounts as input grows. A batch fetch over an all-or-nothing surface needs a
  per-item isolation wrapper, or one bad item fails the whole batch.

## workloads (`domain/workloads/engine/**`)

- `reaper.ts` gates a reap on positive liveness (a port health check, a heartbeat),
  never on cwd or parent-pid alone; a sibling process can share both while it is
  still healthy.

## Windows, macOS and Linux

Server, inference and launcher code runs on native Windows and macOS installs and in the Linux container.

- Use a Node API that behaves the same on all three. A POSIX-only mechanism needs a Windows path and a test.
- Stop a child by closing its channel or by a deadline. A signal other than a forced kill does not reach a Windows child.
- Treat a file mode, `O_NOFOLLOW` and a directory fsync as absent on Windows. `isDirectorySyncUnsupported` in `packages/server/src/primitives/errno/index.ts` reads the fsync answer.
- Read an environment variable from a snapshot without regard to letter case on Windows, as `packages/inference/src/backends/agent-sdk/env.ts` does.
- Split a host path with `node:path` or on both separators. A zip entry name always uses `/`.
- A local run proves Linux only. `.github/workflows/install.yml` and `.github/workflows/contributor.yml` run on Windows and macOS after a push.

## infra

- fflate's `zipSync` fills an entry's DOS date through local-time getters and throws on mtime `0` or `1980-01-01`, so
  an epoch number packs different bytes in different time zones. Stamp `PLUGIN_BUNDLE_ENTRY_MTIME` from
  `@orb/contracts/plugin`, a civil time with no zone.
