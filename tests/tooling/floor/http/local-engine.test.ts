// @subject tooling/src/floor/http/local-engine.ts
// The engine's status read: the lanes llama-swap reports running, and the contract that anything short of a real answer
// is "cannot tell" (`undefined`) rather than an engine with nothing resident. The swap classifier reads that
// distinction literally: a dead probe must leave the failure the case saw, and an engine that genuinely answers "no
// lanes" must not be reported as a swap that never happened.
import { expect, test } from "@orb/testkit/tooling";
import { vi } from "vitest";
import { engineRunningLanes, engineSwapSpoiling } from "../../../../tooling/src/floor/http/local-engine.ts";

/** A plain fixture address: every fetch below is stubbed, so nothing dials it and no port is reserved for it. */
const FIXTURE_ENGINE_BASE_URL = "http://127.0.0.1:8000/v1";
const RUNNING_URL = "http://127.0.0.1:8000/running";

test("the status read asks the engine root's /running, not the base URL's own path, and returns the lanes", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", (input: string): Promise<Response> => {
    asked.push(input);
    return Promise.resolve(Response.json({ running: [{ model: "lane-a", state: "ready", cmd: "docker start -a lane-a" }] }));
  });
  expect(await engineRunningLanes(FIXTURE_ENGINE_BASE_URL)).toEqual([{ model: "lane-a", state: "ready" }]);
  expect(asked).toEqual([RUNNING_URL]);
});

test("an engine that answers with no lanes resident is a real answer, not 'cannot tell'", async () => {
  vi.stubGlobal("fetch", (): Promise<Response> => Promise.resolve(Response.json({ running: [] })));
  expect(await engineRunningLanes(FIXTURE_ENGINE_BASE_URL)).toEqual([]);
});

test("a non-2xx answer is 'cannot tell', never an engine with no lanes", async () => {
  vi.stubGlobal("fetch", (): Promise<Response> => Promise.resolve(new Response(null, { status: 503 })));
  expect(await engineRunningLanes(FIXTURE_ENGINE_BASE_URL)).toBeUndefined();
});

test("a refused connection and a body that is not the status shape are 'cannot tell'", async () => {
  vi.stubGlobal("fetch", (): Promise<Response> => Promise.reject(new Error("ECONNREFUSED")));
  expect(await engineRunningLanes(FIXTURE_ENGINE_BASE_URL)).toBeUndefined();
  // The model list's shape is a proxy's OTHER route: answering it must not pass for the status read.
  vi.stubGlobal("fetch", (): Promise<Response> => Promise.resolve(Response.json({ data: [{ id: "lane-a" }] })));
  expect(await engineRunningLanes(FIXTURE_ENGINE_BASE_URL)).toBeUndefined();
});

test("a lane that is ready or starting is resident, so nothing spoiled it", () => {
  expect(engineSwapSpoiling("lane-a", [{ model: "lane-a", state: "ready" }])).toBeNull();
  expect(engineSwapSpoiling("lane-a", [{ model: "lane-a", state: "starting" }])).toBeNull();
  // A second lane loading beside ours does not displace ours while ours still holds the group.
  expect(
    engineSwapSpoiling("lane-a", [
      { model: "lane-a", state: "ready" },
      { model: "lane-b", state: "starting" },
    ]),
  ).toBeNull();
});

test("a swap is another lane holding the engine where ours is not, and nothing else is one", () => {
  expect(engineSwapSpoiling("lane-a", [{ model: "lane-b", state: "ready" }])).toBe("lane-b (ready)");
  expect(engineSwapSpoiling("lane-a", [{ model: "lane-b", state: "starting" }])).toBe("lane-b (starting)");
  // A lane that is stopped, or absent with nothing in its place, is not a replacement.
  expect(engineSwapSpoiling("lane-a", [{ model: "lane-b", state: "stopped" }])).toBeNull();
  expect(engineSwapSpoiling("lane-a", [])).toBeNull();
  // A probe that could not answer must leave the real failure to the case.
  expect(engineSwapSpoiling("lane-a", undefined)).toBeNull();
});
