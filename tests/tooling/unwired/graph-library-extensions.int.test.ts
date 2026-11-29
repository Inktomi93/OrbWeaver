// A library argument our type extends: an intersection that holds the library parameter's own type, handed to that
// parameter, is taken whole, so the library reads each member the parameter type does not declare. Shaped from
// `ProfiledOrderRequest` in packages/server/src/infra/acme/issuer.ts, which acme-client's `createOrder` posts whole to
// the CA. Our own callee, a plain type of ours and an intersection that does not hold the parameter type read nothing.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule } from "./_planted.ts";

const ISSUER = `${GRAPH_SOURCE}/issuer.ts`;

const ACME = libraryModule(
  [
    "export interface OrderCreateRequest { readonly identifiers: readonly { readonly value: string }[] }",
    "export declare class Client { createOrder(data: OrderCreateRequest): Promise<unknown> }",
  ],
  "acme-lib",
);

test("an intersection holding a library parameter's type is read by the library; other extensions stay rows", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ACME,
    [ISSUER]: [
      'import { Client } from "acme-lib";',
      'type Profiled = Parameters<Client["createOrder"]>[0] & { readonly profile: string };',
      "interface Plain { readonly identifiers: readonly { readonly value: string }[]; readonly note: string }",
      "type Tagged = { readonly identifiers: readonly { readonly value: string }[] } & { readonly tag: string };",
      "const submit = (data: { readonly id: string }): string => data.id;",
      "type Ours = Parameters<typeof submit>[0] & { readonly extra: string };",
      "export async function order(client: Client, address: string): Promise<string> {",
      '  const profiled: Profiled = { identifiers: [{ value: address }], profile: "shortlived" };',
      '  const plain: Plain = { identifiers: [{ value: address }], note: "n" };',
      '  const tagged: Tagged = { identifiers: [{ value: address }], tag: "t" };',
      '  const ours: Ours = { id: address, extra: "e" };',
      "  await client.createOrder(profiled);",
      "  await client.createOrder(plain);",
      "  await client.createOrder(tagged);",
      "  return submit(ours);",
      "}",
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, ISSUER).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-write-only Plain.note", "member-write-only Tagged.tag", "member-write-only Ours.extra"]);
});
