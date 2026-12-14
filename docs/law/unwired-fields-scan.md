---
kind: law
status: active
updated: 2026-11-29
---

# What the unwired fields scan reads, writes and sends

The fields scan's rulings: what `pnpm unwired all --lenses=fields` reads as a read, a write or a send, and the forms it leaves for a person to judge. The plan that builds the scan is docs/plans/unwired-code/design.md. The rulings for each class of graph member row are in docs/law/unwired-graph-member-rows.md.

## Limits of the fields scan

The fields query links a hand-off through a generic constraint and a spread into a typed literal down its nested members. These forms stay reported as findings, so judge them by hand:

- A computed key built from runtime strings, such as a template of `prefix` and `suffix`, types as `string`. No name is known, so no field is read or written.
- A type-level registry entry reached only through `Registry[K]` in a type position. The scan counts a type position as no read, so the entry needs a value read by name.
- A read inside a string, such as a JSON scenario file.
- A read by a `{{expr::…}}` macro's CEL expression (packages/kit/src/macro/registry.ts). The graph reads the value handed as `evalCel`'s bindings argument at any depth, but the macro hands it `celBindings`, a `Record<string, unknown>` field of the assembly context, so a value stored into that field, such as the rpg feed's `rpg` binding, reaches no typed reader. The expression in the macro text names members the graph does not parse, so those members stay reported.
- A value whose way to a sink fans out more often than the send chase's depth bound allows, or passes more nodes than its hop budget. The depth bound counts a hop only where it fans out: a return to several callers, a port with several fills and key-writes, and a door with several listeners. The stopped path is unclassified and counted, so the row stays reported.
- A value the send chase does not follow: one pushed into a list, such as the extraction drops `salvageExtraction` collects for its caller to log, one a `let` holds, and one a function returns where the function is handed on as a value. The row stays reported with an unclassified send.
- A literal key read through a string-indexed type whose value trace a bound stops, or that passes a `let`, a rest parameter, a spread argument or a function handed on outside a typed member. The read credits nothing, so the row stays reported. The trace also over-credits two ways: a parameter with no call context takes every call's argument, and a function expression's parameter takes every call through its contextual member, so each origin those calls can hand in is read. A `Map` origin's declared value type is read, not only what `set` put in.
- A value a handler serializes into `new Response(...)`: the platform constructor names no destination, so the send is unclassified.
- A value an in-tree serializer walks by `Object.keys` and a computed read, such as `stableStringify` in packages/kit/src/stable-stringify/index.ts. The walk's key is a wide string, so it names no member.
- A write through a dotted path a value holds, such as `writePath(root, row.path, value)` in packages/client/src/features/credentials/lib/connection-fact-model.ts. The path is a wide string, so no member is written.
- A schema key the model fills through structured output, such as the refinery schema forge's row keys. The parse of a provider reply writes it, and the scan counts no parse as a product write.
- A value posted to the debug route or downloaded as a bug bundle file. A person reads the file outside the tree. A member production picks by name into the value counts as read (D360). A member that only rides the whole value stays reported with its `wire` or `file` send.
- A schema whose parsed value production types by another declaration through a parse return type or a refine predicate, with no `satisfies z.ZodType<T>` link. The reads land on the other declaration, so the schema keys report unreferenced.
- A `Registry[K]` type map keyed by a union, such as an id type per kind. The scan reads no member through the map.
- A schema that only validates a value production reads through another type, such as a dependency's message type or a payload handed on whole to a provider. Its keys report unreferenced.
- A member our type adds to a library parameter's own type, such as `ProfiledOrderRequest.profile` in packages/server/src/infra/acme/issuer.ts, which acme-client posts whole at run time. The library's declaration names only its own members and no type shows the whole-value pass, so the member reports write-only.
- A local type for a value a library reads or the platform hands in, where no assertion of the platform's global or of an outside caller's `this` names it, and no type predicate narrows a value read off a library's declaration to it. Its members report never-read or unreferenced.
- A key written through a computed name, such as `[key]: value`, or an output schema's `z.literal` key. An input schema's is read where its parse compares it and the site takes the parse's answer (tooling/src/unwired/engine/build.ts `#literalInputKeysOf`). A safe parse whose answer the site discards compares it for no one.

A row one of these forms reports takes the `gap` verdict in the review ledger, with the item that teaches the scan the form (see "Row keys and the review ledger").

The scan links declarations by type, not by value, so one form goes unreported: a member credited by a read of another value of a linked type. An extended or intersected member, a type predicate's type, a generic's constraint and a port's frame each take a read of any value of the type they link to. A dead member whose linked type is read elsewhere reports no row.

A key an `.extend({ key })` call re-declares is the base schema's key, so its reads and writes count for the base. A schema checked against a mapped re-keying, `{ [K in keyof T]?: T[K] }`, mirrors `T`.

## Row keys and the review ledger

Every scan names each row by a stable key, and one review ledger holds a verdict per key for every scan. The ledger is tooling/src/unwired/ledger.jsonl, read and written through tooling/src/unwired/ledger/ledger.ts.

A row key names no line, offset or ordinal. An inserted line, a reordered member or union option, or a new sibling leaves every key as it was (tests/tooling/unwired/row-keys.int.test.ts).

| Scan family | Key |
| - | - |
| `members` (the graph's member buckets, `fields`, `scan`) | `file:Home.member`, each union option on the path tagged after the name that holds it |
| `graph` (the graph's other buckets) | the file and the finding's subject, such as `file door` or `file path :param` |
| `params` | `file:callable:param:kind` |
| `unions` | `file:TUPLE.member` |
| `shapes` | the two sides `file:Name`, sorted, joined by `=` |
| `procedures` | `procedure path` or `route METHOD path` |
| `columns` | `file:table.column` |
| `codes` | `file:VOCABULARY.code` |
| `css`, `dom` | the selector, attribute or `data-testid=value` the finding names |

A union option's tag reads only the option, so no sibling can change it. The tag is the first of these the option has: the value of the discriminant a `z.discriminatedUnion` names (`event[kind=a].at`), every literal member's value (`Outcome[kind=a,s=p].at`), then the member names less the `never` bans (`ArmPreview[{error}].error`). A literal value may be a constant as written, such as `HEALTH_STATUSES[0]`.

Two declarations the key cannot tell apart share one key, so one verdict covers both: options alike in every literal, or with no literal and the same member names, two call signatures' parameter literals, and two unnamed object literals in one function. Judge such a row for both declarations.

Each entry holds its scan, key, the scanner's reason (`kind`), the reviewer's reasoning, one verdict, and its first and last sighting as a commit and its date. The verdicts are `VERDICTS` in tooling/src/unwired/ledger/ledger.ts:

| Verdict | Means |
| - | - |
| `unreviewed` | No person has judged the row. |
| `item` | A board item owns the fix. |
| `deliberate` | The row stays, with a cite to a ruling. |
| `gap` | The row is a scan limit above; an item owns teaching the scan the form. |
| `wire`, `delete`, `false-positive` | The reviewer's call, with an item once one is filed. |
| `distinct` | Two look-alike shapes are two concepts. |

Three entry forms hold rules rather than rows. A cover (`scan: "every"`) excuses every row under `dir/`, `file:Home.*` or `file:Home.member`, with its cite. A `procedures` deliberate entry names a caller outside the repository. A `ports` distinct entry keys a look-alike pair as the shapes scan keys a restated pair.

A scan splits its rows by the ledger. The row's own entry decides first. With no reviewed entry, the first cover that excuses one of the row's sides makes it deliberate. Every other row is review work. A verdict whose item closed while its row still reports is `rejudge`: the row keeps its verdict, and the scan names it as review work without failing. A validated, acknowledged or observed member row takes no verdict: an entry naming one judges nothing, and only a cover excuses it.

A whole-tree run records the ledger: no `--files`, `--from` or `--ablate`, in a root that holds the ledger and resolves `HEAD`. It never rewrites a verdict or its reasoning.

- A reported row gets its last sighting. A new row is added as `unreviewed`.
- A row seen before that stops reporting is marked gone with the commit. The member scan reports only callable members, so its run marks nothing gone.
- An entry no run has seen is never marked gone. It stays `unmatched` until a run reports its key; a person judges the live row from it.
- The members, params, unions, codes and columns families key every row by its source file. No run can report an entry of those families that no run has seen and whose key names no source file, such as an `unmapped:` key. A complete run drops it when it is `unreviewed`. A judged one first carries its verdict and reasoning onto each unreviewed live twin: a reported row whose key, with its file and bracketed variant selectors taken off, names the same member. It leaves only when every twin then holds its judgement. With no live twin, or a twin judged otherwise, it stays, and the run prints it as `kept-unmapped` for a person to point or rule. A judged verdict never leaves the ledger. The run prints each carry as `carried` and each drop as `dropped`.
- When every seen row of a file goes gone and exactly one new file reports the same rows, the file has moved. Each new row takes its verdict, and the gone mark names the new key. When two new files match, nothing moves, and the run prints the old keys as `ambiguous`.
- A gone entry missed by `GONE_RUNS_TO_DROP` complete runs in a row falls off the ledger; git history keeps it. A sighting between misses starts the count again. The run prints each dropped key and the count.

Every run keeps its report at `$XDG_STATE_HOME/orbweaver/unwired/<commit>/<verb>.json`, a scoped run as `<verb>.scoped.json`. Read the ledger and the kept runs with these commands:

- `pnpm unwired review` prints the rows still owed a judgement: `unreviewed`, `rejudge` and `unmatched`. `--scan`, `--verdict` (a verdict or a state), `--reason`, `--file=<prefix>` and `--gone` filter them, `--limit` pages the text, and `--json` prints the entries. Per family it logs the counts by state and the unreviewed counts by reason.
- `pnpm unwired judge` is the one way to write a verdict; never edit the ledger by hand. It names rows by key or key prefix, or by `--scan` with `--reason`, and takes `--verdict`, `--why` and the `--item` or `--cite` the verdict needs. More than one row needs `--all`. `--from=<file>` applies a batch of JSONL objects or TSV lines (`key`, `verdict`, item or cite, `why`) all or nothing. It prints one `judged` line per changed entry, keeps the earlier verdict and reasoning in the new reasoning, and refuses an unknown key or a bad batch line by name before it writes.
- `pnpm unwired diff <commit-a> <commit-b> [verb]` prints the rows added, cleared and moved between two kept whole-tree runs, with counts.

## Delete trial verdicts

`pnpm unwired graph-trial` deletes each candidate in a snapshot and gives one verdict per candidate. The verdicts and their rules are in tooling/src/unwired/questions/trial.ts (`TRIAL_VERDICTS`). Every verdict is a typecheck of the delete alone. `compile-clean` says that no site the compiler sees reads the member; the tests and CI judge the delete on the removal commit. `named-only` is a compile-clean delete of the member together with each listed write and binding. `compile-clean-literal` is a delete only after a person judges each listed hit as not a read. `blind` is unproven. Every refuted verdict and `unresolved` keep the member.

| Verdict | What it proves | What it does not prove |
| - | - | - |
| `compile-clean` | The delete adds no compile error, and no literal hit of the name can be a read the compiler does not see. | It does not prove that the delete is safe: a read the typecheck cannot see, such as a string lookup or an import-time registration, breaks only a test. The tests and CI run on the removal commit. A read through another type's declaration of the name is `blind`. |
| `compile-clean-literal` | The delete adds no compile error. A hit of the name in product source or loaded data can be a read the compiler does not see, such as a string or JSON key. | It does not prove that the hit is a read. A person judges each listed hit. |
| `named-only` | Every error the delete adds is at a site that only names the member: a binding, a write, a key use, a cascade or an emptied holder. No error is a read. | It does not prove that a site is dead. Each write or binding goes with the member. |
| `blind` | The delete compiles clean or stays named-only. A product read of the name sits on another type's declaration that the holder's values can flow into with the name optional (`optional-slot`), or flow out of (`redeclared-member`) (`BLIND_SHAPES`). | It does not prove that the member is unread. A delete cannot test that read, so a `blind` row is not a compile-clean delete. |
| `refuted-references` | Find-references resolves a product read to the member, with no compile. | Nothing more is needed: the member is read. |
| `refuted` | The delete adds an error at a product read. | It does not prove that the reader needs the member's value. A copy into a type the trial does not judge stays a read. |
| `refuted-test-only` | The delete adds errors at reads outside the product only: a test, a type test or tooling. | It does not prove a product use. A test read never keeps a member. |
| `unresolved` | No trial ran: the delete edit did not parse, or no declaration sits at the finding's span. | It proves nothing about the member. |

A failed run gives no verdict. It exits 2 (tool-broke), and the last log line the trial writes starts with `NO VERDICT`. The runner then writes its crash line to stderr after it. Its output holds the kept trials as `unsettled`, because they never met the literal and blind passes.

## Stored members

A member row's `stored` field lists the Drizzle JSON columns that persist the member, as `table.column`. A stored member is persisted data: rows already written hold it, so deleting it can break reading those rows, and no product read in the tree shows that. The columns come from each JSON column's declared type and from each value a Drizzle store writes into one (tooling/src/unwired/scans/scan/persisted.ts). The sort sorts a stored member with no promise as `ask`, never `dead` (tooling/src/unwired/engine/field-sort.ts).
