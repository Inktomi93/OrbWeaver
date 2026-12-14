// The wire client's batching split, driven through the production client and the room roster's own options. Only the
// HTTP response is controlled: it answers a request the way the server mount does, one response written after every call
// in the request has settled.

import {
  chatCapabilityOptions,
  connectionBindingsOptions,
  connectionCatalogOptions,
  corpusSearchOptions,
  roomRosterOptions,
  roomTailOptions,
} from "@orb/client/data";
import { CSRF_HEADER } from "@orb/contracts/identity";
import { ID_PREFIX, mintTypeId } from "@orb/kit/ids";
import { createClientRuntime } from "@orb/testkit/browser";
import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { afterEach, vi } from "vitest";

const ids = createSeededIds(FIXTURE_ID_CURSOR);
const CHAT_ID = mintTypeId(ID_PREFIX.chat, ids.next);
const CONNECTION_ID = mintTypeId(ID_PREFIX.userConnection, ids.next);
const CLIENT_URL = "http://127.0.0.1:1/api/trpc";
const MOUNT_PREFIX = `${new URL(CLIENT_URL).pathname}/`;
const BATCH_PARAM = "batch";

interface Arrival {
  readonly paths: readonly string[];
  readonly method: string;
  readonly csrf: string | null;
  readonly batched: boolean;
}

interface HeldServer {
  readonly arrivals: readonly Arrival[];
  readonly release: () => void;
  /** Settles once every named procedure has reached the server, in however many requests. */
  readonly reached: (...paths: readonly string[]) => Promise<void>;
}

interface Scene {
  readonly runtime: ReturnType<typeof createClientRuntime>;
  readonly rosterPath: string;
  readonly transcriptPath: string;
  readonly probePath: string;
  readonly roster: unknown;
  readonly transcript: unknown;
  readonly server: HeldServer;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A server whose slow procedure is held until `release`: a request answers only once every call in it has settled. */
function serveWithHeldProcedure(held: string, answers: ReadonlyMap<string, unknown>): HeldServer {
  const release = Promise.withResolvers<void>();
  const arrivals: Arrival[] = [];
  const arrived = new Set<string>();
  let wake: () => void = () => undefined;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const paths = decodeURIComponent(url.pathname.slice(MOUNT_PREFIX.length)).split(",");
    const batched = url.searchParams.has(BATCH_PARAM);
    arrivals.push({ paths, method: request.method, csrf: request.headers.get(CSRF_HEADER), batched });
    for (const path of paths) {
      arrived.add(path);
    }
    wake();
    if (paths.includes(held)) {
      await release.promise;
    }
    const envelopes = paths.map((path) => ({ result: { data: answers.get(path) } }));
    return Response.json(batched ? envelopes : envelopes[0], { headers: { "content-type": "application/json" } });
  });
  return {
    arrivals,
    release: release.resolve,
    reached: (...paths): Promise<void> =>
      new Promise((resolve) => {
        wake = (): void => {
          if (paths.every((path) => arrived.has(path))) {
            resolve();
          }
        };
        wake();
      }),
  };
}

/** The slow read the composer's endpoint probe stands for: it dials the chat engine's server, so it can answer late. */
function scene(held: "transcript" | "probe" = "transcript"): Scene {
  const runtime = createClientRuntime(CLIENT_URL);
  const proxy = runtime.trpcProxy;
  const rosterPath = proxy.chat.getChat.queryKey({ chatId: CHAT_ID })[0].join(".");
  const transcriptPath = proxy.chat.listMessages.queryKey({ chatId: CHAT_ID })[0].join(".");
  const probePath = proxy.chat.checkSendAvailability.queryKey({ chatId: CHAT_ID })[0].join(".");
  const roster = { room: "roster" };
  const transcript = { room: "transcript" };
  const answers = new Map<string, unknown>([
    [rosterPath, roster],
    [transcriptPath, transcript],
    [probePath, { available: true }],
  ]);
  return {
    runtime,
    rosterPath,
    transcriptPath,
    probePath,
    roster,
    transcript,
    server: serveWithHeldProcedure(held === "probe" ? probePath : transcriptPath, answers),
  };
}

test("a read that rides alone settles while a slow read in the same tick is still held", async () => {
  const { runtime, rosterPath, transcriptPath, roster, transcript, server } = scene();
  const proxy = runtime.trpcProxy;
  try {
    let transcriptSettled = false;
    const slow = runtime.queryClient.query(proxy.chat.listMessages.queryOptions({ chatId: CHAT_ID })).then((page) => {
      transcriptSettled = true;
      return page;
    });
    const fast = runtime.queryClient.query(roomRosterOptions(proxy, { chatId: CHAT_ID }));
    await server.reached(rosterPath, transcriptPath);
    expect(server.arrivals).toHaveLength(2);
    const alone = server.arrivals.find((arrival) => arrival.paths.includes(rosterPath));
    expect(alone).toEqual({ paths: [rosterPath], method: "POST", csrf: "1", batched: false });
    expect(await fast).toEqual(roster);
    expect(transcriptSettled).toBe(false);
    server.release();
    expect(await slow).toEqual(transcript);
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

test("the transcript tail rides alone and settles while the composer's endpoint probe is still held", async () => {
  const { runtime, transcriptPath, probePath, transcript, server } = scene("probe");
  const proxy = runtime.trpcProxy;
  try {
    const probe = runtime.queryClient.query(proxy.chat.checkSendAvailability.queryOptions({ chatId: CHAT_ID }));
    const tail = runtime.queryClient.query(roomTailOptions(proxy, { chatId: CHAT_ID }));
    await server.reached(transcriptPath, probePath);
    const alone = server.arrivals.find((arrival) => arrival.paths.includes(transcriptPath));
    expect(alone).toEqual({ paths: [transcriptPath], method: "POST", csrf: "1", batched: false });
    expect(await tail).toEqual(transcript);
    server.release();
    expect(await probe).toEqual({ available: true });
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

test("control: the transcript tail left to the batch is held until the endpoint probe answers", async () => {
  const { runtime, transcriptPath, probePath, transcript, server } = scene("probe");
  const proxy = runtime.trpcProxy;
  try {
    let tailSettled = false;
    const tail = runtime.queryClient.query(proxy.chat.listMessages.queryOptions({ chatId: CHAT_ID })).then((page) => {
      tailSettled = true;
      return page;
    });
    const probe = runtime.queryClient.query(proxy.chat.checkSendAvailability.queryOptions({ chatId: CHAT_ID }));
    await server.reached(transcriptPath, probePath);
    expect(server.arrivals.map((arrival) => arrival.paths)).toEqual([[transcriptPath, probePath]]);
    expect(tailSettled).toBe(false);
    server.release();
    expect(await tail).toEqual(transcript);
    await probe;
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

test("control: the same read left to the batch is held until the slow read answers", async () => {
  const { runtime, rosterPath, transcriptPath, roster, transcript, server } = scene();
  const proxy = runtime.trpcProxy;
  try {
    let rosterSettled = false;
    const fast = runtime.queryClient.query(proxy.chat.getChat.queryOptions({ chatId: CHAT_ID })).then((chat) => {
      rosterSettled = true;
      return chat;
    });
    const slow = runtime.queryClient.query(proxy.chat.listMessages.queryOptions({ chatId: CHAT_ID }));
    await server.reached(rosterPath, transcriptPath);
    expect(server.arrivals.map((arrival) => arrival.paths)).toEqual([[rosterPath, transcriptPath]]);
    expect(rosterSettled).toBe(false);
    server.release();
    expect(await fast).toEqual(roster);
    expect(await slow).toEqual(transcript);
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

/** The Connections group's slow read is the role bindings, whose server resolve dials each role's endpoint; the keys
 *  section draws from the credentials list, which leaves in the same tick. */
function bindingsScene(): {
  readonly runtime: ReturnType<typeof createClientRuntime>;
  readonly bindingsPath: string;
  readonly keysPath: string;
  readonly server: HeldServer;
} {
  const runtime = createClientRuntime(CLIENT_URL);
  const proxy = runtime.trpcProxy;
  const bindingsPath = proxy.connection.listBindings.queryKey()[0].join(".");
  const keysPath = proxy.credentials.list.queryKey()[0].join(".");
  const answers = new Map<string, unknown>([
    [bindingsPath, []],
    [keysPath, []],
  ]);
  return { runtime, bindingsPath, keysPath, server: serveWithHeldProcedure(bindingsPath, answers) };
}

test("the role bindings ride alone, so the keys read beside them settles while their endpoint dial is still held", async () => {
  const { runtime, bindingsPath, keysPath, server } = bindingsScene();
  const proxy = runtime.trpcProxy;
  try {
    let bindingsSettled = false;
    const bindings = runtime.queryClient.query(connectionBindingsOptions(proxy)).then((rows) => {
      bindingsSettled = true;
      return rows;
    });
    const keys = runtime.queryClient.query(proxy.credentials.list.queryOptions());
    await server.reached(bindingsPath, keysPath);
    const alone = server.arrivals.find((arrival) => arrival.paths.includes(bindingsPath));
    expect(alone).toEqual({ paths: [bindingsPath], method: "POST", csrf: "1", batched: false });
    expect(await keys).toEqual([]);
    expect(bindingsSettled).toBe(false);
    server.release();
    expect(await bindings).toEqual([]);
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

test("control: the role bindings left to the batch hold the keys read until their dial answers", async () => {
  const { runtime, bindingsPath, keysPath, server } = bindingsScene();
  const proxy = runtime.trpcProxy;
  try {
    let keysSettled = false;
    const bindings = runtime.queryClient.query(proxy.connection.listBindings.queryOptions());
    const keys = runtime.queryClient.query(proxy.credentials.list.queryOptions()).then((rows) => {
      keysSettled = true;
      return rows;
    });
    await server.reached(bindingsPath, keysPath);
    expect(server.arrivals.map((arrival) => arrival.paths)).toEqual([[bindingsPath, keysPath]]);
    expect(keysSettled).toBe(false);
    server.release();
    await Promise.all([bindings, keys]);
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

const SEARCH_INPUT = { query: "harbour at dusk", topN: 20, over: "discover", scope: { kind: "owner" } } satisfies Parameters<typeof corpusSearchOptions>[1];

/** The Corpus search read dials the embedder; the finder draws from its facet read, which can leave in the same tick. */
function searchScene(): {
  readonly runtime: ReturnType<typeof createClientRuntime>;
  readonly searchPath: string;
  readonly facetsPath: string;
  readonly server: HeldServer;
} {
  const runtime = createClientRuntime(CLIENT_URL);
  const proxy = runtime.trpcProxy;
  const searchPath = proxy.search.search.queryKey(SEARCH_INPUT)[0].join(".");
  const facetsPath = proxy.discovery.characterFacets.queryKey()[0].join(".");
  const answers = new Map<string, unknown>([
    [searchPath, { hits: [] }],
    [facetsPath, { genres: [] }],
  ]);
  return { runtime, searchPath, facetsPath, server: serveWithHeldProcedure(searchPath, answers) };
}

test("the corpus search rides alone, so the finder's facets settle while the embedder dial is still held", async () => {
  const { runtime, searchPath, facetsPath, server } = searchScene();
  const proxy = runtime.trpcProxy;
  try {
    let searchSettled = false;
    const search = runtime.queryClient.query(corpusSearchOptions(proxy, SEARCH_INPUT)).then((found) => {
      searchSettled = true;
      return found;
    });
    const facets = runtime.queryClient.query(proxy.discovery.characterFacets.queryOptions());
    await server.reached(searchPath, facetsPath);
    const alone = server.arrivals.find((arrival) => arrival.paths.includes(searchPath));
    expect(alone).toEqual({ paths: [searchPath], method: "POST", csrf: "1", batched: false });
    expect(await facets).toEqual({ genres: [] });
    expect(searchSettled).toBe(false);
    server.release();
    expect(await search).toEqual({ hits: [] });
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

test("control: the corpus search left to the batch holds the facets until the embedder answers", async () => {
  const { runtime, searchPath, facetsPath, server } = searchScene();
  const proxy = runtime.trpcProxy;
  try {
    let facetsSettled = false;
    const search = runtime.queryClient.query(proxy.search.search.queryOptions(SEARCH_INPUT));
    const facets = runtime.queryClient.query(proxy.discovery.characterFacets.queryOptions()).then((found) => {
      facetsSettled = true;
      return found;
    });
    await server.reached(searchPath, facetsPath);
    expect(server.arrivals.map((arrival) => arrival.paths)).toEqual([[searchPath, facetsPath]]);
    expect(facetsSettled).toBe(false);
    server.release();
    await Promise.all([search, facets]);
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

/** The preset editor's slow read is the chat capability, whose resolve dials the bound endpoint; the editor also draws
 *  from the connection list, which leaves in the same tick. */
function capabilityScene(): {
  readonly runtime: ReturnType<typeof createClientRuntime>;
  readonly capabilityPath: string;
  readonly listPath: string;
  readonly server: HeldServer;
} {
  const runtime = createClientRuntime(CLIENT_URL);
  const proxy = runtime.trpcProxy;
  const capabilityPath = proxy.connection.resolveChatCapability.queryKey()[0].join(".");
  const listPath = proxy.connection.list.queryKey()[0].join(".");
  const answers = new Map<string, unknown>([
    [capabilityPath, { connectionId: null }],
    [listPath, []],
  ]);
  return { runtime, capabilityPath, listPath, server: serveWithHeldProcedure(capabilityPath, answers) };
}

test("the chat capability rides alone, so the connection list beside it settles while its endpoint dial is still held", async () => {
  const { runtime, capabilityPath, listPath, server } = capabilityScene();
  const proxy = runtime.trpcProxy;
  try {
    let capabilitySettled = false;
    const capability = runtime.queryClient.query(chatCapabilityOptions(proxy)).then((read) => {
      capabilitySettled = true;
      return read;
    });
    const list = runtime.queryClient.query(proxy.connection.list.queryOptions());
    await server.reached(capabilityPath, listPath);
    const alone = server.arrivals.find((arrival) => arrival.paths.includes(capabilityPath));
    expect(alone).toEqual({ paths: [capabilityPath], method: "POST", csrf: "1", batched: false });
    expect(await list).toEqual([]);
    expect(capabilitySettled).toBe(false);
    server.release();
    expect(await capability).toEqual({ connectionId: null });
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

test("control: the chat capability left to the batch holds the connection list until its dial answers", async () => {
  const { runtime, capabilityPath, listPath, server } = capabilityScene();
  const proxy = runtime.trpcProxy;
  try {
    let listSettled = false;
    const capability = runtime.queryClient.query(proxy.connection.resolveChatCapability.queryOptions());
    const list = runtime.queryClient.query(proxy.connection.list.queryOptions()).then((rows) => {
      listSettled = true;
      return rows;
    });
    await server.reached(capabilityPath, listPath);
    expect(server.arrivals.map((arrival) => arrival.paths)).toEqual([[capabilityPath, listPath]]);
    expect(listSettled).toBe(false);
    server.release();
    await Promise.all([capability, list]);
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

/** The connection editor opened on its Advanced tier mounts the account balance read in the commit that mounts the model
 *  picker's list; both dial the provider. */
function catalogScene(): {
  readonly runtime: ReturnType<typeof createClientRuntime>;
  readonly catalogPath: string;
  readonly creditsPath: string;
  readonly server: HeldServer;
} {
  const runtime = createClientRuntime(CLIENT_URL);
  const proxy = runtime.trpcProxy;
  const catalogPath = proxy.connection.catalogModels.queryKey({ connectionId: CONNECTION_ID })[0].join(".");
  const creditsPath = proxy.connection.accountCredits.queryKey({ connectionId: CONNECTION_ID })[0].join(".");
  const answers = new Map<string, unknown>([
    [catalogPath, { listed: false }],
    [creditsPath, { state: "unknown" }],
  ]);
  return { runtime, catalogPath, creditsPath, server: serveWithHeldProcedure(creditsPath, answers) };
}

test("the model list rides alone, so the picker's list settles while the account balance dial is still held", async () => {
  const { runtime, catalogPath, creditsPath, server } = catalogScene();
  const proxy = runtime.trpcProxy;
  try {
    let creditsSettled = false;
    const credits = runtime.queryClient.query(proxy.connection.accountCredits.queryOptions({ connectionId: CONNECTION_ID })).then((read) => {
      creditsSettled = true;
      return read;
    });
    const catalog = runtime.queryClient.query(connectionCatalogOptions(proxy, { connectionId: CONNECTION_ID }));
    await server.reached(creditsPath, catalogPath);
    const alone = server.arrivals.find((arrival) => arrival.paths.includes(catalogPath));
    expect(alone).toEqual({ paths: [catalogPath], method: "POST", csrf: "1", batched: false });
    expect(await catalog).toEqual({ listed: false });
    expect(creditsSettled).toBe(false);
    server.release();
    expect(await credits).toEqual({ state: "unknown" });
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});

test("control: the model list left to the batch waits for the account balance dial", async () => {
  const { runtime, catalogPath, creditsPath, server } = catalogScene();
  const proxy = runtime.trpcProxy;
  try {
    let catalogSettled = false;
    const credits = runtime.queryClient.query(proxy.connection.accountCredits.queryOptions({ connectionId: CONNECTION_ID }));
    const catalog = runtime.queryClient.query(proxy.connection.catalogModels.queryOptions({ connectionId: CONNECTION_ID })).then((read) => {
      catalogSettled = true;
      return read;
    });
    await server.reached(creditsPath, catalogPath);
    expect(server.arrivals.map((arrival) => arrival.paths)).toEqual([[creditsPath, catalogPath]]);
    expect(catalogSettled).toBe(false);
    server.release();
    await Promise.all([credits, catalog]);
  } finally {
    server.release();
    runtime.queryClient.clear();
  }
});
