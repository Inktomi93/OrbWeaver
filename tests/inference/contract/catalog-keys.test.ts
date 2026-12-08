// The spellings of the persisted snapshot keys. A stored snapshot is read back only under the key a build spells, so each
// spelling is stated here: a refresh that drops a prefix drops everything under it, and a key that is a prefix of
// another would delete a sibling's snapshot with its own.
// @subject packages/inference/src/contract/catalog-keys.ts
import { MODEL_INFO_APIS, NANOGPT_PROVIDER_ID } from "@orb/contracts/inference";
import { brandedId, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  agentSdkCatalogKey,
  endpointCatalogKey,
  endpointCatalogPrefix,
  endpointDetectKey,
  endpointTokensKey,
  endpointTokensPrefix,
} from "#inference/contract/catalog-keys.ts";

const ids = createSeededIds();
const OWNER = brandedId("UserId").parse("owner-a");
const CREDENTIAL = ids.typeId(ID_PREFIX.userCredential);

const URL = "http://box.local:8080/v1";

test("an endpoint's facts all start with its URL's prefix, in the spellings each reader and tenant gets", () => {
  expect(endpointCatalogPrefix(URL)).toBe("catalog:endpoint:http://box.local:8080/v1#");
  expect(endpointCatalogKey(URL, undefined, null)).toBe("catalog:endpoint:http://box.local:8080/v1#list");
  expect(endpointCatalogKey(URL, "ollama", null)).toBe("catalog:endpoint:http://box.local:8080/v1#ollama");
  expect(endpointCatalogKey(URL, undefined, "tenant-a")).toBe("catalog:endpoint:http://box.local:8080/v1#@tenant-a#list");
  expect(endpointCatalogKey(URL, NANOGPT_PROVIDER_ID, "tenant-a")).toBe("catalog:endpoint:http://box.local:8080/v1#@tenant-a#nanogpt");
  expect(endpointDetectKey(URL)).toBe("catalog:endpoint:http://box.local:8080/v1#detect2");
});

test("no key one row writes is a prefix of another row's, so deleting a snapshot by its key deletes only its own", () => {
  const keys = [
    ...[null, "tenant-a", "tenant-b", "tenant"].flatMap((tenant) => [undefined, ...MODEL_INFO_APIS].map((api) => endpointCatalogKey(URL, api, tenant))),
    endpointDetectKey(URL),
  ];
  expect(new Set(keys).size).toBe(keys.length);
  const prefixed = keys.flatMap((key) => keys.filter((other) => other !== key && other.startsWith(key)));
  expect(prefixed).toEqual([]);
});

test("token lookups fold a trailing slash into one server and take one key per model", () => {
  expect(endpointTokensPrefix("http://box.local:8080/v1/")).toBe("catalog:endpoint:http://box.local:8080/v1#tokens:");
  expect(endpointTokensPrefix("http://box.local:8080/v1///")).toBe(endpointTokensPrefix(URL));
  expect(endpointTokensKey(URL, "qwen3")).toBe("catalog:endpoint:http://box.local:8080/v1#tokens:qwen3");
  expect(endpointTokensKey(URL, "qwen3")).not.toBe(endpointTokensKey(URL, "qwen3-instruct"));
});

test("a daemon catalog is one owner's, one credential's, and ends in a terminator so one key's delete drops only itself", () => {
  const key = agentSdkCatalogKey(OWNER, CREDENTIAL);
  expect(key).toBe(`catalog:agent-sdk#${OWNER}/${CREDENTIAL}#`);
  const sibling = agentSdkCatalogKey(OWNER, ids.typeId(ID_PREFIX.userCredential));
  expect(sibling).not.toBe(key);
  expect(sibling.startsWith(key)).toBe(false);
});
