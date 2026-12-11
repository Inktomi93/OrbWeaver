// @subject packages/inference/src/backends/openai-compat/reachability.ts
// The sleep read carries the connection's key, so its refusal is scrubbed with that connection's literals. The engine
// answers the read with a 401 whose body echoes the key back, and the task is cancelled as that answer lands: the
// cancelled wake keeps the read's refusal as its cause, and no message down the chain may spell the key. Read with the
// keyless scrub set, the refusal carries the echoed key into the cause's message.
//
// The prober is driven directly with the fetch it is injected: through the composed root the egress ends the read on the
// cancel before the refusal is worded, so the race in which the refusal escapes cannot be staged there.
import { declaredPathSchema } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { createControlledTimers, createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { resolvedScrubSet } from "#inference/backends/http/sanitize.ts";
import { createReachabilityProber } from "#inference/backends/openai-compat/reachability.ts";

// A key the shape sweep in the scrub does not know, so only the connection's own literals can remove it.
const KEY = "synthetic-sleep-read-key";
const SLEEP = { isSleepingPath: declaredPathSchema.parse("/is_sleeping"), wakePath: declaredPathSchema.parse("/wake_up") };

// Every message down an error's cause chain.
function chainMessages(error: unknown): string[] {
  const messages: string[] = [];
  for (let link = error; link instanceof Error; link = link.cause) {
    messages.push(link.message);
  }
  return messages;
}

test("a sleep read whose 401 echoes the key back leaves no copy of the key down the cancelled wake's cause chain", async () => {
  const clock = createFrozenClock();
  using timers = createControlledTimers(clock);
  const task = new AbortController();
  const requested: string[] = [];
  const prober = createReachabilityProber({
    now: clock.now,
    scheduleTimeout: timers.timeout,
    fetch: (input, init): Promise<Response> => {
      requested.push(new Request(input, init).url);
      // The caller cancels while the refusal is on its way, so the wake keeps that refusal as its cause.
      task.abort();
      return Promise.resolve(Response.json({ error: { message: `invalid api key ${KEY}` } }, { status: HTTP_STATUS.unauthorized }));
    },
  });

  const failure = await prober
    .asleep(
      {
        baseUrl: "http://box.local/v1",
        secret: KEY,
        headers: undefined,
        secrets: resolvedScrubSet({ credential: { secret: KEY }, transport: null }),
        sleep: SLEEP,
      },
      task.signal,
    )
    .catch((error: unknown) => error);

  expect(requested).toEqual([`http://box.local${SLEEP.isSleepingPath}`]);
  const messages = chainMessages(failure);
  // The positive control: the chain holds the sleep read's own refusal, so the scrub is judged on the text that echoed.
  expect(messages.some((message) => message.includes(`HTTP ${HTTP_STATUS.unauthorized}`))).toBe(true);
  expect(messages.filter((message) => message.includes(KEY))).toEqual([]);
});
