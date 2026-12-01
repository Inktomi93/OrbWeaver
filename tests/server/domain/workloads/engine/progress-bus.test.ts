// A workload's `stream` increment is live-only CONTENT: it reaches the room that asked for it, and it never fires the
// wake a sleeping lane waits on. The wake is the SCHEDULING signal — "the queue changed, look for work" — so a
// generated token must not raise it (4451): a streaming build would otherwise wake every lane on every token while
// changing no queue state. A lifecycle event still wakes, which is what makes back-to-back dispatch gap-free.
// @subject packages/server/src/domain/workloads/engine/progress-bus.ts

import type { WorkloadEvent } from "@orb/contracts/workloads";
import { ID_PREFIX } from "@orb/kit/ids";
import { createWorkloadProgressBus } from "@orb/server/domain/workloads";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

test("a stream increment reaches its room without waking a lane, while a lifecycle event wakes the listener", async () => {
  using bus = createWorkloadProgressBus();
  const workloadId = createSeededIds().typeId(ID_PREFIX.workload);
  const stream = (text: string): WorkloadEvent => ({ type: "stream", workloadId, at: 1, delta: { kind: "text", text } });
  const progress: WorkloadEvent = { type: "progress", workloadId, at: 2, progress: { message: "step 1" } };

  let woken = 0;
  const off = bus.subscribeWorkloadWake(() => {
    woken += 1;
  });
  // The room's subscription is pulled BEFORE each emit, so the listener is attached when the event is emitted: the
  // wake count below is a statement about this bus, never a race with subscription setup.
  const events = bus.subscribeWorkloadEvents(workloadId, new AbortController().signal)[Symbol.asyncIterator]();
  try {
    const first = events.next();
    bus.emitWorkloadEvent(stream("Hel"));
    expect(await first).toMatchObject({ done: false, value: stream("Hel") });

    const second = events.next();
    bus.emitWorkloadEvent(stream("lo"));
    expect(await second).toMatchObject({ done: false, value: stream("lo") });
    // The positive control: a generated token changes no queue state, so no sleeping lane is woken...
    expect(woken).toBe(0);

    // ...but a lifecycle event is the queue changing, and it wakes every sleeping lane.
    const third = events.next();
    bus.emitWorkloadEvent(progress);
    expect(await third).toMatchObject({ done: false, value: progress });
    expect(woken).toBe(1);
  } finally {
    await events.return?.(undefined);
    off();
  }
});
