// The card-refinery READ tier (R2) — the three query procs of the R1 router, every one of them
// session-scoped: the owner's list, ONE session's full view, and ONE session's append-only run ledger.
//
// EACH HOOK RETURNS THE `UseQueryResult` WHOLE, deliberately. The R3 surface (board C15) owns its own
// pending/error rendering — a hook that unwrapped `.data` here would force every consumer to invent a
// freshness/failure story of its own, which is the `QueryBoundary`/`QueryInlineStates` seam's job. Nothing is
// pre-selected and nothing is defaulted: an unlanded read is `undefined`, and a session that vanished under
// the reader is the verb's leak-free NOT_FOUND, surfaced as the query's error rather than an empty shape.
//
// THE `TError` HALF IS `TrpcReadError`, NEVER `UseQueryResult`'s DEFAULT. That default is `Error`, which the
// real client result does not satisfy: a tRPC error is `TRPCClientErrorLike`, an INTERFACE with no `name`
// (measured here — `UseQueryResult<SessionList>` is tsc TS2322). The alias is derived off
// the `AppRouter` type `data/trpc.ts` imports, precisely so a feature hook can satisfy `useExplicitReturnType` without
// re-spelling the router's error shape here (§5.4 — one home, derive, never re-spell).
//
// THE DETAIL READS ARE GATED, NOT FAKE-DISABLED (`orb/no-fake-disabled-id`): with no session selected the key is
// never built and nothing hits the server (`useGatedQuery` → `skipToken`), instead of a request for an empty-
// string id that the server would answer NOT_FOUND. `refetch()` does not work on a skipped query — a caller
// that needs an imperative refetch keeps a session selected, which is the only state where a refetch means
// anything here.
//
// FRESHNESS: the `refineryChanged` user-bus member drives all three (seam row in `data/invalidation.ts` —
// it path-invalidates the whole `trpc.refinery` root). This REPLACED the writer-local `invalidates` rows the
// write tier used to carry: those reconciled only the tab that wrote, so with `staleTime: Infinity` a second
// tab or device sat on the pre-write list forever (event-bus coverage survey H1).

import type { RefinerySessionId } from "@orb/kit/ids";
import type { UseQueryResult } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc, TrpcReadError } from "#data";
import { useGatedQuery, useTRPC } from "#data";
import { filteredCensus } from "#lib";
import { useRefinerySearchQuery } from "#state";
import { matchesRefinerySearch, refinerySearchNeedle } from "../lib/refinery-search.ts";

type SessionList = inferOutput<Trpc["refinery"]["listSessions"]>;
type SessionView = inferOutput<Trpc["refinery"]["getSession"]>;
type RunLedger = inferOutput<Trpc["refinery"]["listRuns"]>;

/** The R2 read tier for the R3 refinery SURFACE — the owner's sessions, newest-updated first, with the
 *  list's `latestVerdict` badge. */
export function useRefinerySessions(): UseQueryResult<SessionList, TrpcReadError> {
  const trpc = useTRPC();
  return useQuery(trpc.refinery.listSessions.queryOptions());
}

/**
 * THE SESSIONS CENSUS — ONE spelling, TWO readers: the LIST chrome band
 * (`surfaces/refinery-list-surface.tsx`) and the phone topbar's screen title (`lib/refinery-section.tsx`),
 * which is where the count lives once the ONE-NAME rule (shell.css) sheds the band's title.
 *
 * NON-SUSPENDING, and that is why it is not `useSuspenseQuery`: the topbar is shell chrome above every
 * section boundary, so a suspending read there blanks the whole bar. It shares the ONE `listSessions` key the
 * roster surface already fetches — so the
 * second reader costs no request. `undefined` until it lands: an unread roster is not an empty one.
 */
export function useRefineryCensus(): number | string | undefined {
  const sessions = useRefinerySessions().data;
  const needle = refinerySearchNeedle(useRefinerySearchQuery());
  if (sessions === undefined) {
    return undefined;
  }
  const shown = sessions.filter((session) => matchesRefinerySearch(session.characterName, session.name, needle)).length;
  return filteredCensus(shown, sessions.length, needle !== "");
}

/** The R2 read tier — ONE session's full view (the anti-drift `originalCard` anchor, selection, stageConfig,
 *  guidance, iterationCount). `null` selects nothing and asks nothing. Consumed by the R3 surface. */
export function useRefinerySession(sessionId: RefinerySessionId | null): UseQueryResult<SessionView, TrpcReadError> {
  const trpc = useTRPC();
  return useGatedQuery(sessionId, (id) => trpc.refinery.getSession.queryOptions({ sessionId: id }));
}

/** The R2 read tier — ONE session's append-only run ledger, oldest first (the D62 CONTEXT Runs tab).
 *  `null` selects nothing and asks nothing. Consumed by the R3 surface. */
export function useRefineryRuns(sessionId: RefinerySessionId | null): UseQueryResult<RunLedger, TrpcReadError> {
  const trpc = useTRPC();
  return useGatedQuery(sessionId, (id) => trpc.refinery.listRuns.queryOptions({ sessionId: id }));
}
