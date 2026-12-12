// @subject packages/server/src/domain/connection/verbs/diagnostics.ts
// A key check against the owner's own server that is offline never revokes its key, however the URL names the server:
// a loopback literal, a bracketed IPv6 literal, a host name the resolver answers with a LAN address, or an admitted
// host name (an mDNS `.local` box) that stops resolving while the box is off. A server on a public address that does
// not answer still strikes the key out, which is the control that the strike path is live.

import type { CredentialHealth } from "@orb/contracts/credentials";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { makeGenerationCapability, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";

const LAN_NAME = "gpu-box.lan";
const MDNS_NAME = "gpu-box.local";
const LAN_ADDRESS = "192.168.1.50";
const PUBLIC_NAME = "own-box.example";
// Past the one-check-a-minute window.
const PROBE_GAP_MS = 120_000;
// A bound on the public control's loop: a strike limit past it is a broken control, not a slow one.
const CHECKS_BOUND = 10;

const ADDRESSES: Readonly<Record<string, readonly string[]>> = {
  [LAN_NAME]: [LAN_ADDRESS],
  [MDNS_NAME]: [LAN_ADDRESS],
  [PUBLIC_NAME]: [PUBLIC_PEER_ADDRESS],
};

/** The getaddrinfo failures a name answers once the box that announces it is off: no such name, and no answer now. */
type VanishedName = "ENOTFOUND" | "EAI_AGAIN";

function lookupFailure(code: VanishedName, host: string): Error {
  return Object.assign(new Error(`getaddrinfo ${code} ${host}`), { code, syscall: "getaddrinfo", hostname: host });
}

/** The transport's refusal of a dial nothing answers: a system error carrying its errno code, under fetch's TypeError. */
function connectionRefused(): Promise<never> {
  return Promise.reject(new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) }));
}

interface OfflineServer {
  readonly check: () => Promise<CredentialHealth>;
  readonly revokedReason: () => Promise<string | null>;
}

/** One owner with a saved key on a connection to `baseUrl`, whose every dial is refused. With `vanished`, every name
 *  stops resolving with that failure once the connection is saved, as an mDNS name does when its box is off. */
async function offlineServer(stack: AsyncDisposableStack, baseUrl: string, vanished: VanishedName | null = null): Promise<OfflineServer> {
  let connectionSaved = false;
  const root: ServerTestHarness = stack.use(
    await createServerHarness({
      secretBoxKey: SECRET_BOX_TEST_KEY,
      startJobs: false,
      networkExecution: {
        resolver: (host) => (connectionSaved && vanished !== null ? Promise.reject(lookupFailure(vanished, host)) : Promise.resolve(ADDRESSES[host] ?? [])),
      },
      providerFetch: connectionRefused,
    }),
  );
  const principal = await root.principalFor(root.ownerId);
  await root.services.settings.updateAppSettings({ principal, partial: { privateEndpointAllowlist: ["127.0.0.1", "::1", LAN_NAME, MDNS_NAME] } });
  const key = await root.services.credentials.add({ principal, provider: CUSTOM_OPENAI_PROVIDER_ID, key: "offline-own-server-key" });
  const row = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: key.id,
    baseUrl,
    model: "offline-model",
    declared: { kind: "generation", server: { detectServer: false }, generation: makeGenerationCapability() },
  });
  connectionSaved = true;
  return {
    check: async (): Promise<CredentialHealth> => {
      root.clock.advance(PROBE_GAP_MS);
      return await root.services.connection.probe({ signal: new AbortController().signal, principal, connectionId: row.id });
    },
    revokedReason: async (): Promise<string | null> => {
      const [saved, ...others] = await root.services.credentials.list({ principal });
      expect(others).toEqual([]);
      return saved?.revokedReason ?? null;
    },
  };
}

/** How many failed checks revoke the key of a server on a public address. */
async function checksToRevoke(): Promise<number> {
  await using stack = new AsyncDisposableStack();
  const server = await offlineServer(stack, `http://${PUBLIC_NAME}:8000/v1`);
  const verdicts: CredentialHealth["status"][] = [];
  while (verdicts.at(-1) !== "revoked" && verdicts.length < CHECKS_BOUND) {
    verdicts.push((await server.check()).status);
  }
  expect(verdicts.at(-1)).toBe("revoked");
  expect(new Set(verdicts.slice(0, -1))).toEqual(new Set(["unreachable"]));
  expect(await server.revokedReason()).toBe("unreachable");
  return verdicts.length;
}

test.for([
  ["a loopback literal", "http://127.0.0.1:8000/v1", null],
  ["a bracketed IPv6 loopback literal", "http://[::1]:8000/v1", null],
  ["a host name that resolves to a LAN address", `http://${LAN_NAME}:8000/v1`, null],
  ["an admitted mDNS name with no such name while off", `http://${MDNS_NAME}:8000/v1`, "ENOTFOUND"],
  ["an admitted mDNS name with no resolver answer while off", `http://${MDNS_NAME}:8000/v1`, "EAI_AGAIN"],
] as const)("an offline own server named by %s keeps its key through more failed checks than revoke a public one", async ([, baseUrl, vanished]) => {
  const limit = await checksToRevoke();
  await using stack = new AsyncDisposableStack();
  const server = await offlineServer(stack, baseUrl, vanished);
  for (let checks = 0; checks <= limit; checks += 1) {
    expect(await server.check()).toMatchObject({ status: "unreachable" });
  }
  expect(await server.revokedReason()).toBeNull();
});
