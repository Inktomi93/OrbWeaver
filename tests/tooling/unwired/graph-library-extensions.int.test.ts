// A member our type adds to a library parameter's own type is not read by the library: the library's declaration names
// only its own members, and no type shows a library taking the value whole. Shaped from `ProfiledOrderRequest` in
// packages/server/src/infra/acme/issuer.ts, whose `profile` acme-client posts at run time where no type shows it, and
// from a library that reads only its declared `host`. Every such member stays a row for a person to judge.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule } from "./_planted.ts";

const ISSUER = `${GRAPH_SOURCE}/issuer.ts`;

const ACME = libraryModule(
  [
    "export interface OrderCreateRequest { readonly identifiers: readonly { readonly value: string }[] }",
    "export declare class Client { createOrder(data: OrderCreateRequest): Promise<unknown> }",
    "export interface Options { readonly host: string }",
    "export declare function connect(options: Options): void;",
  ],
  "acme-lib",
);

test("a member an intersection adds to a library parameter's type stays a row", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ACME,
    [ISSUER]: [
      'import { Client, connect } from "acme-lib";',
      'type Profiled = Parameters<Client["createOrder"]>[0] & { readonly profile: string };',
      "type Opts = Parameters<typeof connect>[0] & { readonly retries: number };",
      "export async function order(client: Client, address: string): Promise<void> {",
      '  const profiled: Profiled = { identifiers: [{ value: address }], profile: "shortlived" };',
      "  const opts: Opts = { host: address, retries: 3 };",
      "  await client.createOrder(profiled);",
      "  connect(opts);",
      "}",
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, ISSUER).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-write-only Profiled.profile", "member-write-only Opts.retries"]);
});
