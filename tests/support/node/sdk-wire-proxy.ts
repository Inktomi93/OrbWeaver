// The real bundled agent-sdk runtime's HTTP wire, kept on loopback: an HTTPS proxy the runtime reaches through the host
// allowlist's `HTTPS_PROXY`, trusting a certificate minted here through `NODE_EXTRA_CA_CERTS`. It ends TLS for the
// Anthropic API host alone, records each Messages request body and answers it with one short streamed reply; every
// other path on that host answers 404, and every other host is refused. Nothing leaves the machine.
import { generateKeyPairSync } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { text } from "node:stream/consumers";
import { TLSSocket } from "node:tls";
import { anthropicSse, anthropicTextReply } from "./anthropic-stream.ts";
import { ownedTempDir } from "./temp-dir.ts";
import { dnsCertificatePem } from "./x509.ts";

const API_HOST = "api.anthropic.com";
const MESSAGES_PATH = "/v1/messages";
const LOOPBACK = "127.0.0.1";
// A fixed validity window, so no test reads the clock to mint the certificate.
const NOT_BEFORE_MS = Date.UTC(2000, 0, 1);
const NOT_AFTER_MS = Date.UTC(2049, 11, 31);
const STREAM_REPLY = "The tide turns slow tonight.";

/** The loopback Anthropic wire one root's runtime talks to. */
export interface SdkWireProxy extends AsyncDisposable {
  /** The host env a root passes as `hostEnv`, so every spawn dials through this proxy and trusts its certificate. */
  readonly hostEnv: Readonly<Record<string, string>>;
  /** Each Messages request body the runtime sent, parsed, in arrival order. */
  readonly bodies: readonly unknown[];
  /** Every other contact, in arrival order: `<METHOD> <path>` on the API host, `CONNECT <host>` for a refused host. */
  readonly contacts: readonly string[];
}

// One streamed reply to `body`, in the Messages API's event order.
async function streamReply(response: ServerResponse, body: unknown): Promise<void> {
  const model = typeof body === "object" && body !== null && "model" in body && typeof body.model === "string" ? body.model : "";
  const reply = anthropicSse(anthropicTextReply(model, STREAM_REPLY));
  response.writeHead(reply.status, Object.fromEntries(reply.headers));
  response.end(await reply.text());
}

function isMessagesRequest(request: IncomingMessage): boolean {
  const path = new URL(request.url ?? "/", `https://${API_HOST}`).pathname;
  return request.method === "POST" && path === MESSAGES_PATH;
}

/** Start the proxy. The caller owns it with `await using`, declared before the root that spawns through it. */
export async function serveSdkWireProxy(): Promise<SdkWireProxy> {
  await using construction = new AsyncDisposableStack();
  const directory = await ownedTempDir(construction, "orb-sdk-wire-proxy-");
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const certificate = dnsCertificatePem({
    host: API_HOST,
    subjectPublicKey: publicKey,
    issuerKey: privateKey,
    issuerName: API_HOST,
    serial: 1,
    notBefore: NOT_BEFORE_MS,
    notAfter: NOT_AFTER_MS,
  });
  const certificateFile = join(directory, "proxy-ca.pem");
  await writeFile(certificateFile, certificate);

  const bodies: unknown[] = [];
  const contacts: string[] = [];
  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const raw = await text(request);
    if (!isMessagesRequest(request)) {
      contacts.push(`${request.method ?? ""} ${new URL(request.url ?? "/", `https://${API_HOST}`).pathname}`);
      response.writeHead(404, { ["content-type"]: "application/json" }).end(JSON.stringify({ type: "error", error: { type: "not_found_error" } }));
      return;
    }
    const body: unknown = JSON.parse(raw);
    bodies.push(body);
    await streamReply(response, body);
  };
  // A request the proxy cannot answer fails its own connection, so the runtime reports it instead of waiting.
  const api = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => response.destroy(error instanceof Error ? error : undefined));
  });
  const sockets = new Set<Duplex>();
  const proxy = createServer((_request, response) => response.writeHead(405).end());
  proxy.on("connect", (request: IncomingMessage, client: Duplex, head: Buffer) => {
    sockets.add(client);
    client.once("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
    if (request.url !== `${API_HOST}:443`) {
      contacts.push(`CONNECT ${request.url ?? ""}`);
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) {
      client.unshift(head);
    }
    api.emit("connection", new TLSSocket(client, { isServer: true, key: privateKey.export({ type: "pkcs8", format: "pem" }), cert: certificate }));
  });
  const listening = Promise.withResolvers<number>();
  proxy.once("error", listening.reject);
  proxy.listen(0, LOOPBACK, () => {
    const address = proxy.address();
    if (address === null || typeof address === "string") {
      listening.reject(new Error("the wire proxy bound no TCP port"));
      return;
    }
    listening.resolve(address.port);
  });
  construction.defer(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    const closed = Promise.withResolvers<void>();
    proxy.close(() => closed.resolve());
    await closed.promise;
  });
  const port = await listening.promise;
  const lifetime = construction.move();
  return {
    hostEnv: { ["HTTPS_PROXY"]: `http://${LOOPBACK}:${String(port)}`, ["NODE_EXTRA_CA_CERTS"]: certificateFile },
    bodies,
    contacts,
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
  };
}
