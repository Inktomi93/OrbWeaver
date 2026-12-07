// A file read leaf by leaf repairs every rejected part of one parse pass against the indices that pass named: list
// elements leave highest index first, an element inside a list that also loses an element is repaired in place, and a
// rejected member takes the kept value at its path or, with none, its default.
// @subject packages/contracts/src/versioned-config/index.ts
import { defineVersionedConfig, tolerantArray } from "@orb/contracts/versioned-config";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";

const schema = z.object({
  grid: z.array(z.array(z.string())).default([]),
  mode: z.enum(["calm", "loud"]).default("calm"),
  limit: z.int().default(3),
  pair: z.object({ left: z.string() }).optional(),
});

const config = defineVersionedConfig({ schema, version: 1, lifts: {}, default: schema.parse({}) });

test.for([
  {
    name: "inner and outer rejected elements of nested lists in one pass",
    file: { grid: [["a", 1, "b", 2], 3, ["c", 4], 5] },
    value: { grid: [["a", "b"], ["c"]], mode: "calm", limit: 3 },
    dropped: [
      ["grid.0.1", "left-out"],
      ["grid.0.3", "left-out"],
      ["grid.1", "left-out"],
      ["grid.2.1", "left-out"],
      ["grid.3", "left-out"],
    ],
  },
  {
    name: "a rejected member with a kept value and one without",
    file: { grid: [["x"]], mode: "shout", limit: "many" },
    value: { grid: [["x"]], mode: "loud", limit: 3 },
    dropped: [
      ["mode", "kept"],
      ["limit", "default"],
    ],
  },
] as const)("$name", ({ file, value, dropped }) => {
  const read = config.parseDroppingRejected(file, 1, { mode: "loud" });

  expect(read?.value).toStrictEqual(value);
  const byPath = (a: readonly string[], b: readonly string[]): number => String(a[0]).localeCompare(String(b[0]));
  expect(read?.dropped.map(({ path, fallback }) => [path, fallback]).toSorted(byPath)).toStrictEqual(dropped.map((pair) => [...pair]).toSorted(byPath));
});

test("a list that reads element by element drops an unreadable element quietly from a stored blob and names it in a file", () => {
  const tolerant = z.object({ tags: tolerantArray(z.string(), ["fallback"]).default([]) });
  const reader = defineVersionedConfig({ schema: tolerant, version: 1, lifts: {}, default: tolerant.parse({}) });
  const stored = { tags: ["a", 1, "b", {}] };

  // A stored read keeps what it can read and says nothing, so the write guard still reads it as the whole blob.
  expect(reader.parseOutcome(stored)).toStrictEqual({ intact: true, value: { tags: ["a", "b"] } });
  const read = reader.parseDroppingRejected(stored, 1, {});
  expect(read?.value).toStrictEqual({ tags: ["a", "b"] });
  expect(read?.dropped.map(({ path, fallback }) => [path, fallback]).toSorted()).toStrictEqual([
    ["tags.1", "left-out"],
    ["tags.3", "left-out"],
  ]);
  // A value that is no list takes the fallback the leaf states, and the file read names the leaf it replaced.
  expect(reader.parseOutcome({ tags: "a" })).toStrictEqual({ intact: true, value: { tags: ["fallback"] } });
  expect(reader.parseDroppingRejected({ tags: "a" }, 1, { tags: ["held"] })?.dropped).toStrictEqual([
    { path: "tags", message: expect.any(String), fallback: "kept" },
  ]);
});

test("a required member with no default is removed with its container, so the walk ends", () => {
  const read = config.parseDroppingRejected({ pair: { left: 1 }, limit: 7 }, 1, {});

  expect(read?.value).toStrictEqual({ grid: [], mode: "calm", limit: 7 });
  expect(read?.dropped.map(({ path, fallback }) => [path, fallback])).toStrictEqual([
    ["pair.left", "default"],
    ["pair", "default"],
  ]);
});

test.for([
  { name: "a file from a newer build", file: {}, version: 2, schema },
  { name: "a file rejected as a whole", file: { limit: 1 }, version: 1, schema: schema.refine(() => false) },
])("no leaf can repair $name", ({ file, version, schema: whole }) => {
  const strict = defineVersionedConfig({ schema: whole, version: 1, lifts: {}, default: schema.parse({}) });

  expect(strict.parseDroppingRejected(file, version, {})).toBeNull();
  // Positive control: the config without the whole-file refusal reads the same file at its own version.
  expect(config.parseDroppingRejected(file, 1, {})?.value).toMatchObject(file);
});

test("a kept value the schema still rejects falls to the default, so the walk ends", () => {
  const read = config.parseDroppingRejected({ mode: "shout" }, 1, { mode: "also-wrong" });

  expect(read).toStrictEqual({ value: { grid: [], mode: "calm", limit: 3 }, dropped: [{ path: "mode", message: expect.any(String), fallback: "default" }] });
});
