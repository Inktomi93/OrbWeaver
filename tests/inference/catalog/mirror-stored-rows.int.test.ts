// @subject packages/inference/src/catalog/mirror.ts
// A stored endpoint snapshot is read through the schema the capability and the wire both trust, so a stored row that
// schema refuses (a window of zero, a blank id) refuses the whole snapshot and the mirror re-fetches live instead of
// serving it. A snapshot of readable rows is served without a dial: the control for each case.
import { expect, test } from "@orb/testkit/node";
import { NO_PROVIDER_SECRETS } from "#inference/backends/http/sanitize.ts";
import { createMirror } from "#inference/catalog/mirror.ts";
import type { EndpointModel } from "#inference/contract/runtime.ts";
import { endpointModelsSchema } from "#inference/contract/runtime.ts";

const KEY = "catalog:endpoint:stored-rows";
const FETCHED_AT = 1000;
const LIVE_ROWS: EndpointModel[] = [{ id: "served/model", contextLength: 8192 }];

function mirrorOver(stored: unknown): { readonly mirror: ReturnType<typeof createMirror<EndpointModel[]>>; readonly written: () => unknown } {
  const store = new Map<string, string>([[KEY, JSON.stringify({ fetchedAt: FETCHED_AT, value: stored })]]);
  const mirror = createMirror<EndpointModel[]>({
    key: KEY,
    schema: endpointModelsSchema,
    deps: {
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
  return { mirror, written: () => JSON.parse(store.get(KEY) ?? "null") };
}

async function warmedFrom(stored: unknown): Promise<{ readonly dials: number; readonly rows: unknown; readonly stored: unknown }> {
  const { mirror, written } = mirrorOver(stored);
  let dials = 0;
  const warm = await mirror.warm(() => {
    dials += 1;
    return Promise.resolve({ complete: LIVE_ROWS });
  }, NO_PROVIDER_SECRETS);
  return { dials, rows: warm.ok ? warm.value : warm, stored: written() };
}

test("a stored snapshot of readable rows is served without a dial", async () => {
  const stored = [{ id: "stored/model", contextLength: 4096 }];
  expect(await warmedFrom(stored)).toMatchObject({ dials: 0, rows: stored });
});

test.each([
  { why: "a stored window of zero", row: { id: "stored/zero", contextLength: 0 } },
  { why: "a stored blank id", row: { id: "  ", contextLength: 4096 } },
])("$why refuses the snapshot, so the mirror re-fetches and stores the live rows", async ({ row }) => {
  const warmed = await warmedFrom([{ id: "stored/model", contextLength: 4096 }, row]);
  expect(warmed.dials).toBe(1);
  expect(warmed.rows).toEqual(LIVE_ROWS);
  expect(warmed.stored).toMatchObject({ value: LIVE_ROWS });
});
