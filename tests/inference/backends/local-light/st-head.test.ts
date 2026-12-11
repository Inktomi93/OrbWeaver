// @subject packages/inference/src/backends/local-light/st-head.ts
// A reranker head repo whose files are not JSON fails as the loader's typed head error, like every other malformed head,
// so a corrupt or partial download reads as a model that cannot load and not as a programming fault.
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { loadStHead } from "#inference/backends/local-light/st-head.ts";

const NOT_JSON = new TextEncoder().encode("{ this is not json");
const POOLING = new TextEncoder().encode(JSON.stringify({ ["pooling_mode"]: "cls" }));
const DENSE = new TextEncoder().encode(
  JSON.stringify({ ["in_features"]: 2, ["out_features"]: 2, ["activation_function"]: "torch.nn.modules.linear.Identity" }),
);

/** A safetensors file whose declared header is `header` bytes of text. */
function safetensorsOf(header: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(8 + header.byteLength);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(header.byteLength), true);
  bytes.set(header, 8);
  return bytes;
}

function repoOf(files: Readonly<Record<string, Uint8Array>>): (file: string) => Promise<Uint8Array> {
  return (file) => {
    const bytes = files[file];
    return bytes === undefined ? Promise.reject(new Error(`unscripted repo file ${file}`)) : Promise.resolve(bytes);
  };
}

async function refusalOf(files: Readonly<Record<string, Uint8Array>>): Promise<ProviderError> {
  const error = await loadStHead(repoOf(files)).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof ProviderError)) {
    throw new Error(`the head loader did not fail as a ProviderError: ${String(error)}`);
  }
  return error;
}

test("a module config that is not JSON fails as the typed head error", async () => {
  const error = await refusalOf({ "1_Pooling/config.json": NOT_JSON });
  expect(error).toMatchObject({ kind: "server", retryable: false });
  expect(error.message).toContain("1_Pooling/config.json");
});

test("a safetensors header that is not JSON fails as the typed head error", async () => {
  const error = await refusalOf({
    "1_Pooling/config.json": POOLING,
    "2_Dense/config.json": DENSE,
    "2_Dense/model.safetensors": safetensorsOf(NOT_JSON),
    "3_LayerNorm/model.safetensors": safetensorsOf(NOT_JSON),
    "4_Dense/config.json": DENSE,
    "4_Dense/model.safetensors": safetensorsOf(NOT_JSON),
  });
  expect(error).toMatchObject({ kind: "server", retryable: false });
  expect(error.message).toContain("safetensors header");
});
