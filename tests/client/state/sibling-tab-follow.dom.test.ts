// @subject packages/client/src/state/durable-local.ts
// Entry: two copies of the client's state graph, each a tab with its own module registry, over one browser storage and the real
// BroadcastChannel; the store is the production Recent-models MRU through `pushRecentModel`. Layer: DOM unit, because the subject is
// the cross-tab protocol between two module instances and the storage they share. A lost update is the observable: a tab that
// still holds the stale blob in memory overwrites the sibling's write the next time it writes.
// Red: the write is not announced, or the announcement is not handled, so the second tab's write drops the first tab's entry.

import { OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { vi } from "vitest";

/** The browser's `localStorage`, shared by every tab of the origin. */
class SharedStorage implements Storage {
  readonly #entries = new Map<string, string>();
  get length(): number {
    return this.#entries.size;
  }
  clear(): void {
    this.#entries.clear();
  }
  getItem(key: string): string | null {
    return this.#entries.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.#entries.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.#entries.delete(key);
  }
  setItem(key: string, value: string): void {
    this.#entries.set(key, value);
  }
}

/** A tab: its own copy of the state graph, so its stores are its own in-memory projections. */
function openTab(): Promise<typeof import("@orb/client/state")> {
  vi.resetModules();
  return import("@orb/client/state");
}

test("a tab writing a followed store keeps what a sibling tab wrote before it", { tags: ["slow"] }, async () => {
  const storage = new SharedStorage();
  vi.stubGlobal("localStorage", storage);
  // zustand's default persist storage reads `window.localStorage`.
  vi.stubGlobal("window", { localStorage: storage });
  const tabA = await openTab();
  const tabB = await openTab();
  // Tab B's own channel: it hears the announcement after the handler its stores registered first has started.
  const { onSessionMessage } = await import("@orb/client/lib");
  const announced = new Promise<void>((resolve) => {
    const stop = onSessionMessage((message) => {
      if (message.kind === "durable-local-written") {
        stop();
        resolve();
      }
    });
  });

  tabA.pushRecentModel(OPENAI_PROVIDER_ID, "gpt-a");
  await announced;
  await new Promise<void>((resolve) => setImmediate(resolve));
  tabB.pushRecentModel(OPENAI_PROVIDER_ID, "gpt-b");

  const blobKey = Array.from({ length: storage.length }, (_unused, index) => storage.key(index)).find((key) => key?.endsWith("recent-models") === true);
  expect(blobKey).toBeTypeOf("string");
  expect(JSON.parse(storage.getItem(blobKey ?? "") ?? "null")).toMatchObject({ state: { bySource: { openai: ["gpt-b", "gpt-a"] } } });
});
