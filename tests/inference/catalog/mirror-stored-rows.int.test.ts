// @subject packages/inference/src/catalog/mirror.ts
// A stored endpoint snapshot is read through the schema the capability and the wire both trust, so a stored row that
// schema refuses (a window of zero, a blank id) refuses the whole snapshot and the mirror re-fetches live instead of
// serving it. Text that is not a snapshot at all (cut off by a crash, or not JSON) is refused the same way and never
// fails the warm or the hydrate. A snapshot of readable rows is served without a dial: the control for each case.
import { modelIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createMirror } from "#inference/catalog/mirror.ts";
import type { EndpointModel } from "#inference/contract/runtime.ts";
import { endpointModelsSchema } from "#inference/contract/runtime.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";

const KEY = "catalog:endpoint:stored-rows";
const FETCHED_AT = 1000;
const LIVE_ROWS: EndpointModel[] = [{ id: modelIdSchema.parse("served/model"), contextLength: 8192 }];

const snapshotText = (rows: unknown): string => JSON.stringify({ fetchedAt: FETCHED_AT, value: rows });

function mirrorOver(storedText: string): { readonly mirror: ReturnType<typeof createMirror<EndpointModel[]>>; readonly written: () => string } {
  const store = new Map<string, string>([[KEY, storedText]]);
  const mirror = createMirror<EndpointModel[]>({
    key: KEY,
    schema: endpointModelsSchema,
    deps: {
      // The case's warms answer from a script and dial nothing.
      fetch: (): Promise<Response> => Promise.reject(new Error("the mirror case dials nothing")),
      now: () => FETCHED_AT,
      snapshotStore: {
        read: (key) => Promise.resolve(store.get(key) ?? null),
        write: (key, value) => {
          store.set(key, value);
          return Promise.resolve();
        },
        deletePrefix: () => Promise.resolve(),
      },
      warn: () => undefined,
      onRevised: () => Promise.resolve(),
    },
  });
  return { mirror, written: () => store.get(KEY) ?? "" };
}

async function warmedFrom(storedText: string): Promise<{ readonly dials: number; readonly rows: unknown; readonly stored: string }> {
  const { mirror, written } = mirrorOver(storedText);
  let dials = 0;
  const warm = await mirror.warm(
    new AbortController().signal,
    () => {
      dials += 1;
      return Promise.resolve({ complete: LIVE_ROWS });
    },
    NO_PROVIDER_SECRETS,
  );
  return { dials, rows: warm.ok ? warm.value : warm, stored: written() };
}

test("a stored snapshot of readable rows is served without a dial", async () => {
  const stored = [{ id: "stored/model", contextLength: 4096 }];
  expect(await warmedFrom(snapshotText(stored))).toMatchObject({ dials: 0, rows: stored });
});

test.each([
  { why: "a stored window of zero", row: { id: "stored/zero", contextLength: 0 } },
  { why: "a stored blank id", row: { id: "  ", contextLength: 4096 } },
])("$why refuses the snapshot, so the mirror re-fetches and stores the live rows", async ({ row }) => {
  const warmed = await warmedFrom(snapshotText([{ id: "stored/model", contextLength: 4096 }, row]));
  expect(warmed.dials).toBe(1);
  expect(warmed.rows).toEqual(LIVE_ROWS);
  expect(JSON.parse(warmed.stored)).toMatchObject({ value: LIVE_ROWS });
});

test.each([
  { why: "text cut off mid-write", text: '{"fetchedAt":1000,"value":[{"id":"stored/mo' },
  { why: "text that is not JSON", text: "not a snapshot" },
])("$why refuses the snapshot, so the mirror re-fetches and replaces it with the live rows", async ({ text }) => {
  const warmed = await warmedFrom(text);
  expect(warmed.dials).toBe(1);
  expect(warmed.rows).toEqual(LIVE_ROWS);
  expect(JSON.parse(warmed.stored)).toMatchObject({ value: LIVE_ROWS });
});

test("hydrating over unreadable stored text holds nothing and does not throw, and over a readable snapshot holds its rows", async () => {
  const stored = [{ id: "stored/model", contextLength: 4096 }];
  expect(await mirrorOver(snapshotText(stored)).mirror.hydrate()).toEqual(stored);
  expect(await mirrorOver("not a snapshot").mirror.hydrate()).toBeNull();
});
