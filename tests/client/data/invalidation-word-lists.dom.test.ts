// @subject packages/client/src/data/invalidation-user.ts
// The Word lists reads stay true to what changed under them, through the production invalidation seam: a list's status
// re-asks the Chat connection when a connection, its held facts or the Chat role change; the library re-reads on its own
// event from another device; and a list's "Used by" re-reads when a preset changes. An unrelated event leaves each alone.
import type { Invalidation } from "@orb/client/data";
import { useInvalidation } from "@orb/client/data";
import type { UserBusEvent } from "@orb/contracts/user-bus";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { AppDataProviders, createClientRuntime } from "@orb/testkit/browser";
import { expect, test } from "@orb/testkit/node";
import type { QueryKey, QueryObserverOptions } from "@tanstack/react-query";
import { QueryObserver } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { vi } from "vitest";

function CaptureInvalidation({ facades }: { readonly facades: Invalidation[] }): null {
  facades.push(useInvalidation());
  return null;
}

type Runtime = ReturnType<typeof createClientRuntime>;

// One read held open by an observer, as a mounted reader holds it, and its first fetch.
interface Observed {
  readonly key: QueryKey;
  readonly fetched: Promise<unknown>;
  readonly stop: () => void;
}

function observe<TData, TError, TKey extends QueryKey>(runtime: Runtime, options: QueryObserverOptions<TData, TError, TData, TData, TKey>): Observed {
  const stop = new QueryObserver(runtime.queryClient, options).subscribe(() => undefined);
  return { key: options.queryKey, fetched: runtime.queryClient.query(options), stop };
}

const LIST_ID = createIdSource().typeId(ID_PREFIX.wordList);
const CONNECTIONS: UserBusEvent = { type: "connectionsChanged" };
const FACTS: UserBusEvent = { type: "connectionFactsChanged" };
const SETTINGS: UserBusEvent = { type: "settingsChanged" };
const LISTS: UserBusEvent = { type: "wordListsChanged" };
const PRESETS: UserBusEvent = { type: "presetsChanged" };

// Each read, the procedure its request names, and the events that must re-read it.
const CASES: readonly {
  readonly read: string;
  readonly procedure: string;
  readonly open: (runtime: Runtime) => Observed;
  readonly by: readonly UserBusEvent[];
}[] = [
  {
    read: "a list's status",
    procedure: "wordLists.status",
    open: (runtime) => observe(runtime, runtime.trpcProxy.wordLists.status.queryOptions({ entries: [{ phrase: "delve", effect: -50 }] })),
    by: [CONNECTIONS, FACTS, SETTINGS, LISTS],
  },
  { read: "the library", procedure: "wordLists.list", open: (runtime) => observe(runtime, runtime.trpcProxy.wordLists.list.queryOptions()), by: [LISTS] },
  {
    read: "the library's census",
    procedure: "wordLists.count",
    open: (runtime) => observe(runtime, runtime.trpcProxy.wordLists.count.queryOptions()),
    by: [LISTS],
  },
  {
    read: "a list's Used by",
    procedure: "wordLists.usage",
    open: (runtime) => observe(runtime, runtime.trpcProxy.wordLists.usage.queryOptions({ id: LIST_ID })),
    by: [PRESETS, LISTS],
  },
];

for (const { read, procedure, open, by } of CASES) {
  for (const event of by) {
    test(`${read} is read again on ${event.type}, and not on an unrelated event`, async () => {
      const runtime = createClientRuntime("http://word-lists-wave.test/api/trpc");
      const facades: Invalidation[] = [];
      // biome-ignore lint/correctness/noChildrenProp: The native createElement overload requires the provider's required children prop in its props argument.
      renderToString(createElement(AppDataProviders, { runtime, children: createElement(CaptureInvalidation, { facades }) }));
      const [invalidation] = facades;
      if (invalidation === undefined) {
        throw new Error("The production providers did not expose invalidation");
      }
      let reads = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>((input) => {
          const url = input instanceof Request ? input.url : String(input);
          const procedures = new URL(url).pathname.slice("/api/trpc/".length).split(",");
          if (procedures.some((one) => one !== procedure)) {
            return Promise.reject(new Error(`Unscripted request: ${url}`));
          }
          return Promise.resolve(
            Response.json(
              procedures.map(() => {
                reads += 1;
                return { result: { data: { read: reads } } };
              }),
            ),
          );
        }),
      );
      const query = open(runtime);
      try {
        await query.fetched;
        // The control: an event that names no word-lists read leaves this one as it was.
        invalidation.invalidateUser({ type: "themesChanged" });
        await vi.waitFor(() => expect(runtime.queryClient.getQueryState(query.key)?.fetchStatus).toBe("idle"));
        expect(reads).toBe(1);
        invalidation.invalidateUser(event);
        await vi.waitFor(() => {
          expect(runtime.queryClient.getQueryData(query.key)).toEqual({ read: 2 });
        });
      } finally {
        query.stop();
        runtime.queryClient.clear();
        vi.unstubAllGlobals();
      }
    });
  }
}
