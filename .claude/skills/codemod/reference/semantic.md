# Semantic analysis

`codemod/semantic` answers what a name refers to, where a value flows, who calls a function and what type an expression has. The docs mark it experimental: "This can change in a minor release of the CLI, but not in a patch. Pin the CLI version." Its module comment says "Every answer is a 'may' answer". The pin in `pnpm-workspace.yaml` is exact for that reason.

## Lookups

| Lookup | Answers | Engine for TypeScript |
| - | - | - |
| `symbols(lang).definition` | the declaration a name means: `node`, `nameNode`, `kind`, `exportName` | oxc |
| `symbols(lang).references` | every use of a declaration's name across the target | oxc |
| `symbols(lang).resolveModule`, `.specifierFor`, `.imports`, `.importers` | module resolution through tsconfig `paths` and package `exports` | oxc |
| `callGraph(lang).callers`, `.callees` | resolved calls, each with `site` and `via`: `direct`, `method`, `constructor`, `callback`, `jsx` or `type` | oxc; `type` edges need the checker |
| `types(lang).typeOf.get(node, { partial })` | the type as the checker prints it; `undefined` with types off, or for a type with an `Unknown` or `any` part unless `{ partial: true }` | the TypeScript 7 checker |
| `dataflow`, `crawl`, `mutations` | where a value comes from and goes; whether a variable changes | oxc |
| `entryPoints`, `lookup`, `join` | functions called from outside; custom edges; lookups passed across steps | oxc |

- Ask on a name node: an identifier, or a declarator's `field("name")`. A whole statement gives no edges.
- Pass a node or its `key()`. `Lookup.get(node.key())` gives the same edges as `Lookup.get(node)`. `root.nodeByKey(key)` turns a key back into a typed node, with no cast.
- Answers describe the files as the step started. To ask about an edit, ask in the next step.
- A query throws instead of answering nothing: when analysis is off, on the Node.js host, on a root parsed from a string, or on a root parsed from text the step produced. An unknown option throws too. Never read a caught throw as "no references".
- A query on a node it does not apply to throws a `TypeError` that names the node's kind and what to ask instead.
- In a workflow, lookups see the whole target. `symbols(lang, { root })` narrows the answers to files under a directory of the target. Under `jssg run`, pass `--semantic-workspace <dir>`. Under `jssg test`, pass `--semantic-workspace`, and each directory case's temporary directory is the workspace.

## Is a name an import

`definition.kind` alone does not say whether a name is imported. A scratch probe on the pinned CLI answered:

| Use | `kind` | `node` |
| - | - | - |
| a named, default or aliased import from a module that resolves inside the target | `external` | the declaration in the other file |
| an unaliased named or default import from a module that does not resolve | `local` | the `import_specifier` or `import_clause` |
| an aliased import from a module that does not resolve | `import` | the `import_specifier` |
| a namespace import | `import` | the `import_clause` |
| a local function | `local` | its name in this file |

Treat a name as imported when `kind` is `external`, or, when the module does not resolve, when its `node` sits inside an `import_statement`. A check that reads only the ancestor fails for a module the target resolves, such as a workspace package under the repository root. `importOf` and `bindsPlanned` in `tooling/src/codemods/lib/binding.ts` apply the rule; read the declared name from `nameNode`, since `node` can be a whole declarator. `tooling/src/codemods/lib/tests-binding/` proves both branches: barrels, aliases, defaults, namespaces, a shadowing local and a declaring file matched at a directory boundary.

## The TypeScript checker needs 7.0.x

The types page says `types` needs "`typescript@7.0.x` in the target's `node_modules`, or `CODEMOD_TS_API` set to its `tsc` binary". It adds: "Other versions are not used: its protocol changes between minors." This repository's `node_modules/typescript` is the TypeScript 6 compatibility build, and `@typescript/native` is a 7.1 build, both from `pnpm-workspace.yaml`. Neither is used, so `typeOf` answers `undefined` here unless `CODEMOD_TS_API` points at a 7.0 `tsc`. A 7.1 `tsc` in `CODEMOD_TS_API` also answers `undefined`: a probe on 7.1.1-rc typed nothing where 7.0.2 typed every name. Importing `types` is the only switch.

The checker also needs the target's dependencies installed. Without `node_modules`, every type from a library is `any`, and `typeOf` answers `undefined` for it.

The owner ruled a 7.0.x API pin used by `codemod/semantic` `types` only. It is not yet built. The procedure:

1. Declare the pin as a catalog alias in `pnpm-workspace.yaml`, for example `typescript-codemod-api: npm:typescript@7.0.2`, with a comment that names `codemod/semantic` `types` as its one reader.
2. Set `CODEMOD_TS_API` in the one command that runs codemods, to the `tsc` of the alias's platform package, `@typescript/typescript-<os>-<arch>/lib/tsc`, resolved from the alias. No other script sets it.
3. Give every codemod that imports `types` a fixture that fails when `typeOf` answers `undefined`, so a lost pin turns red.
4. Bump the alias only with a `codemod` bump that names the new checker minor.

Without the pin, these steps made a scratch probe answer:

```bash
npm i --prefix <scratch>/ts70 typescript@7.0.2
CODEMOD_TS_API=<scratch>/ts70/node_modules/@typescript/typescript-linux-x64/lib/tsc \
  pnpm codemod workflow run -w <scratch>/probe/workflow.ts -t packages/server --no-interactive --allow-dirty --dry-run --format jsonl > <scratch>/probe.jsonl
```

The checker reads the nearest tsconfig, and a 7.0 checker types a 7.1 tree. Treat a type the 7.1 compiler would print differently as a census difference, not as a finding.

## Probe results

Each probe was a scratch `workflow.ts` with one `forEachFile` step that returned its answers as data. Wall time and peak single-process RSS come from `/usr/bin/time -v`.

```text
(a) cast operand, target packages/server, types on
    input.userId as UserId            operand "UserId | null"   whole "UserId"   partial: same answer
    castId<HostOwnedAssetId>(assetId) argument "AssetId"        result "HostOwnedAssetId"
(b) drizzle eq, same run
    eq(chatParticipants.role, "host") column "SQLiteColumn<{ name: \"role\"; tableName: \"chat_participants\"; ... data: \"host\" | \"member\"; ... }>"
                                      value "\"host\""
    definition of chatParticipants    the import binding in export-chat.ts: @orb/db lies outside the target
    definition of the member .role    null
    cost: 2.4 s wall, 0.73 GB peak RSS
(c) callers of nonEmpty, target the repository root, types off
    callGraph callers: 508 call sites in 239 files, all via "direct"; references: 748
    ast-grep 'nonEmpty($$$A)' over ts and tsx: 510 sites in 241 files
    difference: a local nonEmpty in packages/contracts and the codemod fixture copies
    cost: 33.6 s wall, 3.19 GB peak RSS
(a, b) with no 7.0 checker, or in compatibility mode: every answer null
```

## Judgment for the typed codemods

| Job | Today | `codemod/semantic` | Verdict |
| - | - | - | - |
| Prove which binding a name is | `symbols.definition`, read by the rule under "Is a name an import" | the same lookup | Keep it. Run with the repository root as the target, so a resolved import reaches its declaring file. |
| Prove a cast operand's type for assert mode | `[New] extends [Old]` checks, then `pnpm typecheck` | `typeOf` returns the printed type text, from a 7.0 checker | Keep assert mode as the proof. Type text is not a type relation and comes from another compiler minor. Use `typeOf` to plan sites. |
| Find a role literal passed to a drizzle `eq` on a role column | a syntax match on the table and column names | `typeOf` on the column names `tableName` and `name`, through any alias | Use it as the census's second method, then record each difference. |

## Rules for a codemod that uses codemod/semantic

1. Match on types through `codemod/semantic` only when a syntax rule cannot tell the sites apart. Say which lookup decides.
2. Fall back to the syntax rule where a lookup answers `undefined`. Record each such site as a skip with its reason.
3. Record the census difference between the semantic and the syntax match in the item's evidence, each site with its explanation.
4. Bump the `codemod` pin only with the fixtures of every semantic codemod green on the new version. Follow "Bumping the codemod pin" in `reference/workflow.md`.
5. Give every such codemod a fixture whose `expected` output or `data.json` fails when a lookup's answer changes.
6. Run a codemod that imports `types` only through the command that sets `CODEMOD_TS_API`.
