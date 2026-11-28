// What a turn's pending row says while the provider has not answered, observed at the dispatch seam: the first-token
// wait, and the runner's own reports of why nothing has come back (compacting, retrying, a rate limit).
//
// The wait window opens when a request is pulled, not at `turnStarted`: that event fires before compaction, memory
// recall and assembly, so a timer from there would call a slow recall a slow provider. One watcher serves the
// whole turn (every tool round and the narrative recovery pass).
//
// It never ends a turn. The idle window in `@orb/inference` stays the only stall bound, so a large local model
// that is still loading keeps its turn however long the notice shows.
//
// A status holds the row until its own end or the request's first chunk, whichever comes first. A runner event that
// arrives after a request's first chunk says nothing about why it was late, so it is ignored: the HTTP runners report
// the events their result folds (a refusal, a rate-limit warning) when the turn settles, which would otherwise name a
// status after the reply streamed.
import type { ProviderStatusPhase, ProviderWaitPhase } from "@orb/contracts/chat";
import type { ChatRunnerEvent } from "@orb/inference";
import type { ScheduleOp } from "@orb/kit/time";
import type { RunChatTurnOp } from "../contract/engine-context.ts";

/** How long a dispatched turn request may answer nothing before the room is told the provider is starting.
 *  @remarks Past a hosted provider's ordinary first-token latency, and well short of the point where a silent
 *  pending row reads as a hang. It only names the wait: the idle window alone ends a request, so a large local
 *  model that takes minutes to load keeps its turn. */
export const PROVIDER_WAIT_NOTICE_MS = 5000;

/** What a runner event does to the pending row's status: starts one, ends one, or says nothing about the wait. */
type StatusChange = { readonly begins: ProviderStatusPhase } | { readonly ends: ProviderStatusPhase } | null;

/** TOTAL by `assertNever`, so a new runner event kind fails `tsc` here until it is ruled a status or a diagnostic. */
function statusChangeOf(event: ChatRunnerEvent): StatusChange {
  switch (event.kind) {
    case "status":
      // The runtime opens compaction with `compacting` and closes it with a frame that carries the result.
      return event.status === "compacting" && event.compactResult === undefined ? { begins: "compacting" } : { ends: "compacting" };
    case "compaction":
      return { ends: "compacting" };
    case "api_retry":
      return { begins: "retrying" };
    case "rate_limit":
      return event.status === "rejected" ? { begins: "rateLimited" } : { ends: "rateLimited" };
    case "auth_status":
    case "refusal":
    case "model_downgrade":
    case "permission_leak":
      return null;
    default:
      return assertNeverRunnerEvent(event);
  }
}

function assertNeverRunnerEvent(event: never): never {
  throw new Error(`provider wait: unhandled runner event ${JSON.stringify(event)}`);
}

/** Wrap `run` so the room hears what holds a dispatched request: `"waiting"` once it has answered nothing for
 *  {@link PROVIDER_WAIT_NOTICE_MS}, and the runner's `"compacting"`, `"retrying"` and `"rateLimited"` as they begin.
 *  `"started"` follows when the status ends or the request's first chunk arrives. A turn whose provider answers
 *  first reports nothing. */
export function watchProviderWait(run: RunChatTurnOp, schedule: ScheduleOp, emit: (phase: ProviderWaitPhase) => void): RunChatTurnOp {
  let answered = false;
  let shown: ProviderStatusPhase | null = null;
  const show = (phase: ProviderStatusPhase): void => {
    if (shown !== phase) {
      shown = phase;
      emit(phase);
    }
  };
  const clear = (): void => {
    if (shown !== null) {
      shown = null;
      emit("started");
    }
  };
  return async function* watched(req) {
    let requestAnswered = false;
    const disarm = answered
      ? (): void => undefined
      : schedule((): void => {
          if (!answered && shown === null) {
            show("waiting");
          }
        }, PROVIDER_WAIT_NOTICE_MS);
    const live = {
      ...req,
      onRunnerEvent: (event: ChatRunnerEvent): void => {
        const change = requestAnswered ? null : statusChangeOf(event);
        if (change === null) {
          return;
        }
        if ("begins" in change) {
          show(change.begins);
        } else if (shown === change.ends) {
          clear();
        }
      },
    };
    try {
      for await (const chunk of run(live)) {
        if (!requestAnswered) {
          requestAnswered = true;
          answered = true;
          disarm();
          clear();
        }
        yield chunk;
      }
    } finally {
      disarm();
    }
  };
}
