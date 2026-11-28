// domain/discovery — the domain's OWN background work, raised as `WorkloadContribution`s (the workloads
// junk-drawer exit: domains raise seams, the worker skims them). Five kinds: the library-semantics passes.
//
// Everything a run needs is a dep of THIS factory, closed over at `entry/compose` — never a shared
// per-dispatch env hub. The projections from each verb's richer stats down to the wire `AnalyticsResult`
// live here too (not at the entry tier), as does the tunable
// PRECEDENCE (per-run param → the triggering user's `UserSettings.workloads` knob → the domain's own floor).
//
// EVERY PASS ANNOUNCES ITSELF ONCE, AT ITS TERMINAL (event-bus coverage survey §2.5/§3.4-4/F6, the
// import-terminal shape): one `corpusRecomputed` per owner in scope, from a `finally` — see `announceCorpus`.
// This is the ONE home for all five fans because it is the one place all five passes end; the pass internals
// stay ignorant of the bus, exactly as they are ignorant of the queue.
//
// WHY IT IS NEEDED AT ALL: these writers are WORKLOADS, so there is no mutation for a client to hang an
// `invalidates` on — not even the tab that started the run. The 27 `discovery.*` + `search.similarArt`
// STATIC citations in the retired query-freshness gate documented exactly this, and their
// own prose said a seam row "becomes POSSIBLE only once a corpus-recompute event exists (then these entries
// go stale-RED and get deleted, which is the point)". This is that event.

import type { AnalyticsResult } from "@orb/contracts/discovery";
import { computeThemesWorkloadParams, findDuplicatesWorkloadParams } from "@orb/contracts/discovery";
import type { ModelCallCount, WorkloadKind, WorkloadRunContext } from "@orb/contracts/workloads";
import { emptyWorkloadParams, requireWorkloadFunder } from "@orb/contracts/workloads";
import type { UserId } from "@orb/kit/ids";
import type { WorkloadContribution } from "#domain/workloads";
import type { DistillStats } from "./contract/results.ts";
import type { DiscoveryWorkloadDeps } from "./contract/service.ts";

/** The cluster count when neither the run nor the triggering user's settings supply a `k`. */
const DEFAULT_THEME_K = 12;

/** The distill sweep's closing progress line — what landed, what it declined to invent and what the summarizer
 *  could not answer. `skipped` cards are name-only (no description / personality / scenario / greeting /
 *  examples), so the line names the fix rather than reporting a bare number the user can't act on; `failed`
 *  cards were asked and a rerun may land them. */
function distillProgressMessage(stats: DistillStats): string {
  const landed = `distilled ${stats.distilled} of ${stats.scanned} characters`;
  const skipped = stats.skipped === 0 ? "" : ` — skipped ${stats.skipped} with no card text to summarize (add a description first)`;
  const failed = stats.failed === 0 ? "" : ` — ${stats.failed} got no usable summary (run it again)`;
  return `${landed}${skipped}${failed}`;
}

/**
 * THE TERMINAL FAN — ONE `corpusRecomputed` per owner in scope, at the END of a pass, never per row.
 *
 * SCOPED run (`ctx.ownerId` is a UserId): exactly that owner. BULK run (`ownerId: null`, the scheduler's
 * box-wide arm): every owner with corpus rows, via the injected enumerator — a user-bus event reaches exactly
 * one user's channel, so a single fan on a cross-owner pass would leave everyone but one frozen. The
 * enumerator is deliberately over-inclusive and its home states why (`persistence/embed-store-reads`
 * `distinctCorpusOwners`): an unaffected owner pays one refetch, an unannounced owner stays frozen until
 * gcTime — and only one of those is a defect.
 *
 * Called from a `finally` so a CANCELLED or FAILED pass still announces what it already wrote (every one of
 * these passes writes incrementally and none of them rolls back).
 */
async function announceCorpus(deps: DiscoveryWorkloadDeps, ctx: WorkloadRunContext): Promise<void> {
  const owners = ctx.ownerId === null ? await deps.listCorpusOwners(ctx.everyOwnerRun) : [ctx.ownerId];
  for (const owner of owners) {
    deps.emitUserEvent(owner, { type: "corpusRecomputed" });
  }
}

/** The run that writes the memory digests a themes pass clusters. */
const DIGEST_PRODUCER = "memory-backfill" satisfies WorkloadKind;

/** The cluster count a themes pass runs with: the explicit per-run param, then the triggering user's knob, then the
 *  domain floor. One home, so the call estimate clusters exactly as the run will. */
async function themeK(deps: DiscoveryWorkloadDeps, userId: UserId, param: number | undefined): Promise<number> {
  return param ?? (await deps.loadUserSettings(userId)).workloads.computeThemesK ?? DEFAULT_THEME_K;
}

type DiscoveryContributions = readonly [
  WorkloadContribution<"compute-themes">,
  WorkloadContribution<"distill-characters">,
  WorkloadContribution<"compute-cooccurrence">,
  WorkloadContribution<"find-duplicates">,
  WorkloadContribution<"csls">,
];

export function createDiscoveryWorkloadContributions(deps: DiscoveryWorkloadDeps): DiscoveryContributions {
  return [
    {
      kind: "compute-themes",
      params: computeThemesWorkloadParams,
      // Seconds-to-tens-of-seconds k-means over the digests — a bulk pass, not a user-facing wait.
      lane: "sweep",
      resume: "idempotent-restart",
      modelCalls: async ({ before, ...scope }): Promise<ModelCallCount> => {
        const k = await themeK(deps, requireWorkloadFunder(scope.funderUserId), scope.params.k);
        // A backfill that runs first writes digests this pass then clusters, so today's digests undercount it: the
        // count is the most the pass can name once they land.
        if (before.some((stage) => stage.kind === DIGEST_PRODUCER && (stage.calls ?? 0) > 0)) {
          return { calls: await deps.discovery.countThemeNameCeiling({ ...scope, k }), bound: "ceiling" };
        }
        return { calls: await deps.discovery.countThemeNameCalls({ ...scope, k }), bound: "exact" };
      },
      run: async (ctx, params, report, signal): Promise<AnalyticsResult> => {
        try {
          const k = await themeK(deps, requireWorkloadFunder(ctx.funderUserId), params.k);
          report({ message: `computing ${k} themes` });
          const stats = await deps.discovery.computeThemes({ k, ...ctx, funderUserId: requireWorkloadFunder(ctx.funderUserId), signal });
          // THE INPUT PLANE IS MEMORY DIGESTS, NOT DISTILLED CARDS — and a digest-less run must SAY so
          //. It used to return a bare `{scanned: 0, written: 0}`, which the runs console renders
          // as "0 rows · 0 written" under a green Succeeded: a pass that could not run reported as one that
          // ran. The reason rides the RESULT, not a progress line, because the progress line is gone the
          // moment the row terminals and the durable answer is what a user comes back to.
          if (stats.digestsRead === 0) {
            report({ message: "no memory digests to cluster — run the memory backfill first" });
            return { scanned: 0, written: 0, emptyReason: "no-digests" };
          }
          // THE SAME REFUSAL, ONE PLANE IN. The pass clusters SOLO digests; a corpus whose
          // digests are all group-room ones has a non-zero `digestsRead` and still nothing to cluster, which
          // fell straight through to `{scanned: 0, written: 0}` — the very green nothing honest accounting exists to kill.
          // It gets its OWN reason because the fix differs: the backfill already ran, so re-running it does
          // nothing.
          if (stats.soloDigestsRead === 0) {
            report({ message: "only group-room digests to cluster — story themes come from solo chats" });
            return { scanned: 0, written: 0, emptyReason: "no-solo-digests" };
          }
          return { scanned: stats.digestsAssigned, written: stats.clustersWritten };
        } finally {
          await announceCorpus(deps, ctx);
        }
      },
    },
    {
      kind: "distill-characters",
      params: emptyWorkloadParams,
      modelCalls: async ({ before: _chain, ...scope }): Promise<ModelCallCount> => {
        requireWorkloadFunder(scope.funderUserId);
        return { calls: await deps.discovery.countDistillCalls(scope), bound: "exact" };
      },
      // One LLM call per character — long by construction.
      lane: "sweep",
      resume: "idempotent-restart",
      run: async (ctx, _params, report, signal): Promise<AnalyticsResult> => {
        try {
          report({ message: "distilling character summaries" });
          const stats = await deps.discovery.distillCharacters({
            ...ctx,
            funderUserId: requireWorkloadFunder(ctx.funderUserId),
            signal,
            // N-of-M — the pass counts the cards, this turns each position into a row.
            onProgress: (done, total) => {
              report({ message: `distilling character summaries — ${done} of ${total}`, current: done, total });
            },
          });
          // The SKIPPED cards (name-only — nothing to summarize but a name) vanish between `scanned` and
          // `written`, so the final progress line says what the sweep declined to invent and names the fix.
          // The FAILED cards ride the result as well, so the finished row counts them.
          report({ message: distillProgressMessage(stats) });
          // An EMPTY LIBRARY is not a zero-change distill (the honest-accounting family): nothing was
          // scanned because there is nothing to scan, and the result says which.
          return stats.scanned === 0
            ? { scanned: 0, written: 0, emptyReason: "no-cards" }
            : { scanned: stats.scanned, written: stats.distilled, ...(stats.failed > 0 ? { failed: stats.failed } : {}) };
        } finally {
          await announceCorpus(deps, ctx);
        }
      },
    },
    {
      kind: "compute-cooccurrence",
      params: emptyWorkloadParams,
      lane: "sweep",
      resume: "idempotent-restart",
      run: async (ctx, _params, report, signal): Promise<AnalyticsResult> => {
        try {
          // maxPairs/hubFraction follow the compute-themes precedence; absent ⇒ discovery's own floors.
          const { workloads } = await deps.loadUserSettings(ctx.userId);
          report({ message: "computing keyword cooccurrence" });
          const stats = await deps.discovery.computeCooccurrence({
            signal,
            ...ctx,
            ...(workloads.maxPairs !== undefined ? { maxPairs: workloads.maxPairs } : {}),
            ...(workloads.hubFraction !== undefined ? { hubFraction: workloads.hubFraction } : {}),
          });
          // SAME INPUT PLANE AS compute-themes — tier-0 memory digests — so the same refusal.
          // Without it a digest-less corpus reported "0 rows · 0 written" under a green Succeeded, and the
          // keyword panels sat empty with nothing on the row saying which pass was missing.
          if (stats.digestsRead === 0) {
            report({ message: "no memory digests to tally — run the memory backfill first" });
            return { scanned: 0, written: 0, emptyReason: "no-digests" };
          }
          // AND THE SAME SECOND REFUSAL compute-themes carries: the tally credits keywords to the digest's
          // witnessing character, and a group-room digest is scoped to the synthetic group bucket, so it is
          // dropped. A group-rooms-only corpus therefore reads digests and writes nothing — a different
          // failure with a different fix (the backfill already ran), so it says so instead of going green.
          if (stats.soloDigestsRead === 0) {
            report({ message: "only group-room digests to tally — keyword profiles come from solo chats" });
            return { scanned: 0, written: 0, emptyReason: "no-solo-digests" };
          }
          return { scanned: stats.charKeywordsWritten, written: stats.pairsWritten };
        } finally {
          await announceCorpus(deps, ctx);
        }
      },
    },
    {
      kind: "find-duplicates",
      params: findDuplicatesWorkloadParams,
      lane: "sweep",
      resume: "idempotent-restart",
      // Both dedup arms run in the one pass; counts are summed. The user/param `threshold` is a raw-COSINE
      // floor — it drives the CHARACTER arm only. The chat arm is Jaccard of segment content-hash sets (a
      // set-overlap fraction, not a cosine), an incompatible scale, so it keeps its own floor internally.
      run: async (ctx, params, report, signal): Promise<AnalyticsResult> => {
        try {
          const settings = await deps.loadUserSettings(ctx.userId);
          const threshold = params.threshold ?? settings.workloads.dupThreshold;
          report({ message: "finding duplicate pairs" });
          const [chars, chatPairs] = await Promise.all([
            deps.discovery.computeDuplicatePairs({ ...ctx, signal, ...(threshold !== undefined ? { threshold } : {}) }),
            deps.discovery.computeChatDuplicatePairs(ctx),
          ]);
          const scanned = chars.charactersScanned + chatPairs.chatsScanned;
          // THE EMBEDDINGS PLANE, SAME HONESTY. Both arms read what the INDEX pass writes — card
          // vectors and chat segment hashes — so a never-indexed corpus reported "0 rows · 0 written" under a
          // green Succeeded, with nothing on the row naming the job that would fill it. The refusal keys on
          // BOTH arms reading nothing: a populated plane that yields no pairs is a real answer ("you have no
          // near-duplicates"), and calling THAT a refusal would send the user to a job that changes nothing.
          if (scanned === 0) {
            report({ message: "nothing embedded to compare — run the embeddings index first" });
            return { scanned: 0, written: 0, emptyReason: "no-embeddings" };
          }
          return {
            scanned,
            written: chars.pairsWritten + chatPairs.pairsWritten,
          };
        } finally {
          await announceCorpus(deps, ctx);
        }
      },
    },
    {
      kind: "csls",
      params: emptyWorkloadParams,
      lane: "sweep",
      resume: "idempotent-restart",
      // discovery COMPUTES the CSLS hub scores then writes them back through `embeddings.writeHubScores`
      // (the column owner) internally — one op, and the queue never touches the embeddings rows. Search ranks
      // cards, digests, segments and images on these columns, so one run scores all four kinds; the digest
      // story-time backfill rides along because it stamps rows the same corpus pass reads.
      run: async (ctx, _params, report, signal): Promise<AnalyticsResult> => {
        try {
          // The abort is checked between passes and, inside each pass, at every yield of the hub math.
          const scope = { ...ctx, signal };
          report({ message: "computing character hub scores (CSLS)" });
          const characters = await deps.discovery.computeCharacterHubScores(scope);
          signal.throwIfAborted();
          report({ message: "computing digest hub scores (CSLS)" });
          const digests = await deps.discovery.computeDigestHubScores(scope);
          signal.throwIfAborted();
          report({ message: "computing segment hub scores (CSLS)" });
          const segments = await deps.discovery.computeSegmentHubScores(scope);
          signal.throwIfAborted();
          report({ message: "computing image hub scores (CSLS)" });
          const images = await deps.discovery.computeImageHubScores(scope);
          signal.throwIfAborted();
          report({ message: "stamping digest story times" });
          await deps.discovery.backfillDigestStoryTime(ctx, signal);
          // `rowsScored` IS the read census (every vector a pass loads gets exactly one hub update), so a zero
          // total means no embeddings of any kind exist, never that the calibration found nothing to say.
          // Rendered as "0 rows · 0 written" the two were the same sentence.
          const scored = characters.rowsScored + digests + segments + images;
          if (scored === 0) {
            report({ message: "no embeddings to score — run the embeddings index first" });
            return { scanned: 0, written: 0, emptyReason: "no-embeddings" };
          }
          return { scanned: scored, written: scored };
        } finally {
          await announceCorpus(deps, ctx);
        }
      },
    },
  ];
}
