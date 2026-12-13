// @subject packages/server/src/infra/plugin-host/worker-runtime.ts
// The guest Worker's module graph, loaded from the real Worker entry in a child process that records every module the
// loader resolves. Each Worker parses its own copy of that graph and every Worker counts toward the broker's one RSS
// ceiling, so the inference package's door, the package's only entry, stays out of it.

import { spawnSync } from "node:child_process";
import process from "node:process";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";

const PLUGIN_HOST = new URL("../../../../packages/server/src/infra/plugin-host/", import.meta.url);
const WORKER_ENTRY = new URL("worker-runtime.ts", PLUGIN_HOST);
const MEMBRANE = new URL("membrane.ts", PLUGIN_HOST);
const INFERENCE_DOOR = new URL("../../../../packages/inference/src/index.ts", import.meta.url);

// Records the importers of the two watched modules, then imports the entry. Outside a Worker the entry's body throws
// once its whole static graph has loaded, so the rejection is expected and the record is complete.
const GRAPH_PROBE = `import { registerHooks } from "node:module";
const [entry, ...watched] = process.argv.slice(1);
const importers = Object.fromEntries(watched.map((url) => [url, []]));
registerHooks({ resolve(specifier, context, nextResolve) { const resolved = nextResolve(specifier, context); importers[resolved.url]?.push(context.parentURL); return resolved; } });
await import(entry).catch(() => undefined);
process.stdout.write(JSON.stringify(importers), () => process.exit(0));
`;

test("a guest Worker's module graph holds the plugin membrane and not the inference door", { timeout: 30_000 }, () => {
  const probe = spawnSync(process.execPath, ["--input-type=module", "--eval", GRAPH_PROBE, WORKER_ENTRY.href, MEMBRANE.href, INFERENCE_DOOR.href], {
    encoding: "utf8",
  });
  expect(probe.status).toBe(0);
  const importers = z.record(z.string(), z.array(z.string())).parse(JSON.parse(probe.stdout));

  expect(importers).toEqual({ [MEMBRANE.href]: expect.arrayContaining([expect.any(String)]), [INFERENCE_DOOR.href]: [] });
});
