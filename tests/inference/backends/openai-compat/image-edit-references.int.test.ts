// @subject packages/inference/src/backends/openai-compat/images.ts
// An image edit that carries a reference picture sends it to the images edit route beside the source image, and an
// edit with no reference sends the source alone, so the second picture is the reference and nothing else.
import { CUSTOM_OPENAI_PROVIDER_ID, GENERATION_FLOOR } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { makeSizedImageBytes } from "@orb/testkit/node/composed";
import { createRuntimeRoot, generationCapability, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const IMAGE_MODEL = "edit-turbo";
const BASE_URL = "https://api.literouter.com/v1";
const PICTURE = "aGk=";

interface EditPost {
  readonly path: string;
  /** Every uploaded file in the form, by the field it arrived under. */
  readonly files: readonly { readonly field: string; readonly bytes: number }[];
}

/** The files a multipart request carried, in order. Read byte for byte as Latin-1 so a part's length is its byte count. */
async function uploadsOf(request: Request): Promise<EditPost["files"]> {
  const boundary = /boundary=(?<token>[^;]+)/u.exec(request.headers.get("content-type") ?? "")?.groups?.["token"];
  if (boundary === undefined) {
    throw new Error("the edit request is not multipart");
  }
  const raw = Buffer.from(await request.arrayBuffer()).toString("latin1");
  return raw.split(`--${boundary}`).flatMap((part) => {
    const split = part.indexOf("\r\n\r\n");
    const field = /name="(?<name>[^"]*)"; filename=/u.exec(part.slice(0, split))?.groups?.["name"];
    return field === undefined ? [] : [{ field, bytes: part.length - split - "\r\n\r\n".length - "\r\n".length }];
  });
}

/** A service that answers every POST with one picture and records the files each carried. */
function service(posts: EditPost[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ object: "list", data: [{ id: IMAGE_MODEL, object: "model" }] });
    }
    posts.push({ path: new URL(request.url).pathname, files: await uploadsOf(request) });
    return Response.json({ created: 1, data: [{ ["b64_json"]: PICTURE }] });
  };
}

async function editConnection(root: ServerTestHarness): ReturnType<typeof wireConnection<"generateImage">> {
  return await wireConnection(root, {
    task: "generateImage",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: IMAGE_MODEL,
    baseUrl: BASE_URL,
    key: RUNTIME_KEY,
    capability: generationCapability({ image: { edit: true }, output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
    declaredFeatures: { images: "images-api" },
  });
}

test("an edit with one reference uploads the source and the reference to the edit route, and one without uploads the source alone", async () => {
  const posts: EditPost[] = [];
  await using root = await createRuntimeRoot({ providerFetch: service(posts) });
  const connection = await editConnection(root);
  // Two pictures of different sizes, so the byte counts name which upload is which.
  const source = makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), 1, 1);
  const reference = makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), 32, 32);
  expect(reference.byteLength).toBeGreaterThan(source.byteLength);
  const run = (edit: { readonly image: Uint8Array; readonly references?: readonly Uint8Array[] }): Promise<unknown> =>
    root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "the same person, in the rain", edit });

  await run({ image: source });
  await run({ image: source, references: [reference] });

  const [alone, referenced] = posts;
  expect(alone?.path).toBe("/v1/images/edits");
  expect(alone?.files.map(({ bytes }) => bytes)).toEqual([source.byteLength]);
  expect(referenced?.path).toBe("/v1/images/edits");
  expect(referenced?.files.map(({ bytes }) => bytes)).toEqual([source.byteLength, reference.byteLength]);
});
