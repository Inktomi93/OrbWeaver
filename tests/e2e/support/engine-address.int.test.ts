// The local engine's address is a run input, never a reserved port: a live run names it and is refused without it,
// while a non-live run keeps a plain fixture address. Both are read at CALL time, so a worker never freezes the shell
// that started it and a non-live spec never inherits a live run's engine.
import { expect, test } from "@orb/testkit/node";
import { withProcessEnv } from "@orb/tooling/floor/process/process-env";
import { E2E_LOCAL_ENGINE_URL_ENV, localEngineBaseUrl } from "./modes.ts";

/** The message a synchronous refusal throws, so a case can assert what the run was told was missing. */
function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("the call was expected to refuse");
}

const NAMED_URL = "http://127.0.0.1:41300/v1";

test("a run that names the engine's address dials exactly that address", async () => {
  const url = await withProcessEnv(E2E_LOCAL_ENGINE_URL_ENV, ` ${NAMED_URL} `, async () => localEngineBaseUrl());
  expect(url).toBe(NAMED_URL);
});

test("a live run that names no address is refused, and the refusal names the variable", async () => {
  const refusal = await withProcessEnv("E2E_LIVE", "1", async () =>
    withProcessEnv(E2E_LOCAL_ENGINE_URL_ENV, "", async () => messageOf(() => localEngineBaseUrl())),
  );
  expect(refusal).toContain("live");
  expect(refusal).toContain(E2E_LOCAL_ENGINE_URL_ENV);
});

test("a non-live run gets the plain fixture address, not a value from the runner's environment", async () => {
  const url = await withProcessEnv("E2E_LIVE", "0", async () => withProcessEnv(E2E_LOCAL_ENGINE_URL_ENV, "", async () => localEngineBaseUrl()));
  expect(url).toBe("http://127.0.0.1:8000/v1");
});
