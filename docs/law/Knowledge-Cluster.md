---
kind: law
status: active
updated: 2026-10-01
---

# Knowledge cluster — the producer → store → consumer boundary

> The cross-domain boundary map for the derived-data cluster: `embeddings` · `search` · `discovery` ·
> `chat/memory` (+ the `stats` separation). The per-domain semantics live in the code and its file
> headers; this doc carries only the multi-domain seam no single file shows. Domain map:
> `Constitution.md` §6; decision record: ledger D55.

One substrate of embedded content, built once, stored once, read by many. It is a **pure function of
canon** (any row deletes and rebuilds from `messages`/`characters`/`assets` alone — never a second source
of truth), and **building it never blocks a reply** (post-commit fire-and-forget or backfill).

## Ownership

| Concern | Owner | Home |
| - | - | - |
| vector tables + the ONE write path + `content_hash` + the `(model, dim)` space tag + the `hub_score` column | `embeddings` | `domain/embeddings` · `packages/db/src/schema/embeddings.ts` |
| top-k retrieval (cosine scan × scope × rerank; owner-scope DERIVED, D20) | `search` (read-only) | `domain/search` |
| digest/segment GENERATION + the `{{memory}}` recall policy (chat-scoped) | `chat/memory` (a `chat/` subsystem, sealed behind `chat`) | `domain/chat/memory` |
| library semantics: themes/hubness/duplicates; COMPUTES `hub_score` | `discovery` | `domain/discovery` · `packages/db/src/schema/discovery.ts` |
| turn economics (zero vector tables) | `spend` (the rollups and the ledger), `stats` (the reads and the rebuild) | `domain/spend` · `domain/stats` · `packages/db/src/schema/spend.ts` |

## Invariants (cross-domain — gate-protected)

1. **ONE vector write path.** The vector tables are the primary vector tables (`character_embeddings` ·
   `image_embeddings` · `chat_digests` · `chat_segments` · `document_chunks`) plus `chat_digest_speakers`,
   the digest's speaker join. `VECTOR_TABLES` in `tooling/src/eslint/security-policy.ts` reads the set from the drizzle schema and is the set
   the `orb/vector-scope-derived` lint rules pin. Every insert, update and delete on them lives in
   `packages/server/src/domain/embeddings/persistence/`. Producers (card/avatar/digest) call
   `embeddings.store` / `embeddings.storeSegments`; they never write a vector table directly. Upserts and their
   own prunes live in `queries.ts`. `writeHubScores` (inv 3) writes only `hub_score`.
   `store`'s params are discriminated by kind, and `segment` is deliberately not one of its cases:
   `storeSegments` is the one batch path, for the verbatim segment producer, because that producer holds
   a whole corpus's work at once and a block over the embed window becomes N chunks — same persistence
   file, same hash gate, same space tripwire, one embed flood (one call per owner) instead of one
   awaited embed per block. `content_hash` is the staleness gate: identical hash ⇒ `noop` before the
   embed runs.

   Four files in the same directory are the named exceptions, each a write the store verbs do not cover:

   - `clear.ts` prunes digests, segments and document chunks that canon no longer produces.
   - `space-state.ts` deletes the vectors of a replaced generation when the owner's target moves.
   - `image-analysis.ts` deletes an asset's captioned image vectors when a new image analysis lands.
   - `handoff-restamp.ts` re-keys digests and their speaker rows for the host-handoff copy.
2. **Two cosine access patterns, two owners — never mixed.** Top-k retrieval = `search` only (the
   `vector_distance_cos` SQL appears solely in `search/persistence/`). All-pairs in-RAM analytics =
   `discovery` only (`pairwiseCosineCooperative` in `@orb/kit/vector-math`). `memory` holds ZERO cosine of either kind —
   it delegates the scan to the injected `searchDigests` op (wired at `packages/server/src/entry/compose/chat.ts`). Note:
   discovery's analytics never route through `search`: the all-pairs cosine stays in-RAM. Its one search dependency is the injected `similar` seam, bound to search's `similarCharacters` at `packages/server/src/entry/compose/search-discovery.ts` and called by `characterDossier` for the top-k neighbours; a delegated top-k read is `search` performing search, as memory's `searchDigests` is.
3. **The `hub_score` seam:** `discovery` computes the values (`packages/server/src/domain/discovery/verbs/compute-hub-scores.ts`) →
   `embeddings.writeHubScores` performs the write (the only write that touches `hub_score`) → `search`
   reads it (`cslsAdjust`). A vector write (`store`) NEVER sets or nulls `hub_score` — the column is
   nullable, never defaulted, advisory-stale by design.
4. **Schema is named for its producer.** Vector tables live in `packages/db/src/schema/embeddings.ts`; discovery's rollups in `packages/db/src/schema/discovery.ts`. The consumer never
   names the file.
5. **`discovery` (semantics) and the economics domains, `spend` and `stats`, share no tables.** The economics schema has
   zero vector columns (the `stats-no-vector-tables` dep-cruiser rule); discovery computes no usage rollup.
6. **Compare only compatible encoder generations and widths.** Store-time `SpaceMismatchError` and
   compare-time dimension checks reject incompatible vectors. Model names alone do not establish compatibility;
   the connection fingerprint and effective width rules live in `Tier-3b-Providers.md` §9.

Recall semantics (the 5 modes, tiered bridge, witnessing, egocentric scoping, the two windows, host-only
execution, trigger discipline) are carried in full by the `chat/memory` code headers
(`packages/server/src/domain/chat/memory/recall/recall.ts` et al.) + ledger D55 — not restated here.

`document_chunks` (the databank RAG table) is written: `domain/databank/ingest` (D107 Phase B) stores each
chunk via the injected `embeddingsStore` op, and the physical insert lives in
`packages/server/src/domain/embeddings/persistence/queries.ts` — the single write path holds, no carve-out needed.

## Local native CPU budget

`LOCAL_LIGHT_CPU_PERCENT` controls the local-light worker's native thread budget, leaving the server's CPU allocation unchanged. The default lives in `localLightCpuPercentSchema` in `packages/contracts/src/inference/local-light-config.ts`. `LOCAL_LIGHT_CPU_COUNT` and `LOCAL_LIGHT_CGROUP_ROOT` replace the CPUs and the cgroup tree the budget reads; unset, it reads the host. `LOCAL_LIGHT_DEVICE` names the execution device and defaults to the CPU.

The budget applies to allocated CPUs, bounded by affinity and visible quotas. Threads round down, with a minimum of one. Model calls run sequentially on each worker; idle native pools do not spin. This is not a CPU-time quota: tokenization and auxiliary work can use additional CPU. Changing this budget leaves encoder fingerprints unchanged.

Interactive query embeds take priority over indexing embeds. A native call that has started always finishes; it is never interrupted. `LOCAL_LIGHT_QUERY_WORKER=on`, the default, runs query embeds on a dedicated query worker that holds its own copy of the encoder, so a query never waits for an indexing call. `off` runs every call on the shared worker, where a query runs ahead of queued indexing batches but after the active call. The memory cost and the owner ruling are in the header of `packages/inference/src/backends/local-light/worker-cache.ts`.

A newly bound embed space and, with `LOCAL_LIGHT_PREFETCH=off`, the boot load into memory the search models whose weights a finished load left on disk. This warm-up downloads nothing.

## Seed vectors and live indexing

Default-content vectors enter through the injected lookup in `embeddings.store`. A hit requires matching content hash, embedding kind and resolved local-light space. Normal generation resolution, width validation and upsert still apply. Other wires use their live encoders.

Image indexing and captioning follow `EMBEDDABLE_ASSET_KINDS` in `packages/contracts/src/assets/index.ts`. Events and sweeps share preparation and coalesce work before captioning or embedding. Reclaim disallowed image vectors without deleting the original assets.

Automatic indexing reads effective configuration when scheduling work. Enabling indexing runs the existing catch-up path; disabling it prevents new automatic work. Seed a missing image-embedding binding through the existing local connection, preserving every existing binding, including explicit null opt-outs.

## Search when semantic retrieval cannot serve

The person's search answers keyword matches when semantic search cannot serve it, and the answer names the cause: a first index building, a re-index after a model change, a built-in model downloading, or the embedding model unavailable. The card targets answer from the lexical card index. A target with no keyword index refuses with the cause's reason. A chat turn's recall keeps its refusal and its degrade. The owner ruling and the cause map are in the header of `packages/server/src/domain/search/substrate/semantic-fallback.ts`.

## Derived retrieval and transcript sources

Room-derived retrieval requires current host membership (D16/D20). Character ownership grants no room authority. Search applies this scope before ranking and collapse.

Corpus and Scenes retrieve indexed transcript segments independently of digest candidates. A segment keeps its own source identity when no digest credits its block.

Source identity retains the row, generation, fingerprint, content hash, and producer span. Chat resolves transcript destinations through authorized canon and history projection.

Stable message endpoints supplement producer sequence spans. Readers resolve those endpoints instead of calculating message positions from block indices.
