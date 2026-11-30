// A schema key whose builder chain makes it optional is a member a reader may see unset: read and never written, it
// reports as a default no construction sets. The optional table names every such builder, `.exactOptional()` among them.
import { expect, test } from "@orb/testkit/tooling";
import { GRAPH_SOURCE, graphScan, ZOD_MODULE } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/optional.ts`;

test("a schema key built with exactOptional is read as optional like optional", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [FILE]: [
      'import { z } from "zod";',
      "const schema = z.object({ id: z.string(), exact: z.string().exactOptional(), plain: z.string().optional(), required: z.string() });",
      "export type Row = z.infer<typeof schema>;",
      'export const make = (): Row => ({ id: "a", required: "r" }) as Row;',
      "export const read = (row: Row): readonly (string | undefined)[] => [row.id, row.exact, row.plain, row.required];",
    ].join("\n"),
  });
  const rows = scan.members.unwired.map(({ key, bucket }) => `${key.slice(FILE.length + 1)} ${bucket}`);
  // `plain` is the control: the optional builder already reports. `required` and `id` are written and read, so no row.
  expect(rows.filter((row) => row.startsWith("schema."))).toEqual(["schema.exact member-read-only", "schema.plain member-read-only"]);
});
