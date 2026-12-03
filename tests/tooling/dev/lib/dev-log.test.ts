// The overrun evidence is only as good as the parse: a CI reader must get the module that spent the time,
// with the phase and the number Vite printed, from the same log line shape the starved runner produced.
import { expect, test } from "@orb/testkit/tooling";
import { slowestModuleLines } from "@orb/tooling/dev";

test("the slowest module timings come back first, with their phase and printable line", () => {
  const log = [
    "2026-12-03T17:20:30.990Z vite:load 634.59ms [fs] /src/data/index.ts",
    "2026-12-03T17:21:22.303Z vite:transform 15386.50ms /src/features/user-admin/components/restart-server-control.tsx",
    "2026-12-03T17:21:27.954Z vite:load 132629.58ms [fs] /src/features/rpg/index.ts",
    "2026-12-03T17:21:27.954Z vite:transform 30.1ms [skipped] /src/lib/early.ts",
  ].join("\n");
  expect(slowestModuleLines(log, 3)).toEqual([
    "load 132629.58ms /src/features/rpg/index.ts",
    "transform 15386.5ms /src/features/user-admin/components/restart-server-control.tsx",
    "load 634.59ms /src/data/index.ts",
  ]);
});

test("a log with no Vite timing lines answers with no rows rather than a guessed one", () => {
  expect(slowestModuleLines("", 5)).toEqual([]);
  expect(slowestModuleLines("server ready in 69901 ms\norb: development graph prepared", 5)).toEqual([]);
});

test("terminal colour around a timing line does not hide it", () => {
  const log = "\u001B[2m2026-12-03T17:21:22.303Z\u001B[22m vite:transform 15386.50ms /src/a.ts\u001B[0m";
  expect(slowestModuleLines(log, 1)).toEqual(["transform 15386.5ms /src/a.ts"]);
});
