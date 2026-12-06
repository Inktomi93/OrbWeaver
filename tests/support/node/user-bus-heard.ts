// What one owner hears on the user bus between two points of a case. The bus is live-only, so `heard()` publishes a
// sentinel after the act and answers every event that arrived before it: an absence is then a read, never a wait.
import type { UserBusEvent } from "@orb/contracts/user-bus";
import type { UserId } from "@orb/kit/ids";
import type { ServerTestHarness } from "./server.ts";

/** Published after an act so a listener knows where the act's own events end. */
const HEARD_END: UserBusEvent = { type: "charactersChanged" };

export interface UserBusEar extends Disposable {
  /** The events heard since the ear opened or since the last call. */
  readonly heard: () => Promise<UserBusEvent[]>;
}

/** Start hearing `ownerId`'s user bus; dispose the ear to stop. */
export function hearUserBus(root: Pick<ServerTestHarness, "app">, ownerId: UserId): UserBusEar {
  const stop = new AbortController();
  const events = root.app.liveBuses.user.subscribeUserEvents(ownerId, stop.signal)[Symbol.asyncIterator]();
  return {
    heard: async (): Promise<UserBusEvent[]> => {
      root.app.liveBuses.user.publishUserEvent(ownerId, HEARD_END);
      const heard: UserBusEvent[] = [];
      for (let next = await events.next(); !next.done && next.value !== HEARD_END; next = await events.next()) {
        heard.push(next.value);
      }
      return heard;
    },
    [Symbol.dispose]: (): void => {
      stop.abort();
    },
  };
}
