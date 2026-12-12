// @subject packages/server/src/infra/network/egress.ts
// The local-endpoint read judges a URL's host the way the egress judges a private address: the literal, unbracketed, or
// every address the resolver answers for a name, against the built-in private set plus `TRUSTED_PRIVATE_RANGES`. It
// reads a name that does not resolve as not local and rejects on any other resolver fault.

import type { ScopedEgressOptions } from "@orb/server/infra/network";
import { createScopedEgress, systemConnector } from "@orb/server/infra/network";
import { createQuietTimers, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createTestLogger } from "@orb/testkit/node/composed";
import { createTestEnv } from "@orb/testkit/node/helpers";

const TRUSTED_EXTRA = "203.0.113.0/24";

function lookupFailure(code: string): Error {
  return Object.assign(new Error(`getaddrinfo ${code} offline.example`), { code, syscall: "getaddrinfo", hostname: "offline.example" });
}

function egressOver(resolver: ScopedEgressOptions["resolver"]): ReturnType<typeof createScopedEgress> {
  return createScopedEgress({
    traces: null,
    log: createTestLogger(),
    env: createTestEnv({ ["TRUSTED_PRIVATE_RANGES"]: TRUSTED_EXTRA }),
    timers: createQuietTimers(),
    buildConnector: systemConnector,
    resolver,
    fetch: () => Promise.reject(new Error("a local-endpoint read attempted raw HTTP")),
  });
}

test.for([
  ["the bracketed IPv6 loopback", "http://[::1]:8000/v1", [], true],
  ["a bracketed IPv6 unique-local address", "http://[fd00::7]:8000/v1", [], true],
  ["a .localhost name", "http://engine.localhost:8000/v1", [], true],
  ["a link-local literal", "http://169.254.10.2:8000/v1", [], true],
  ["an operator-trusted literal", "http://203.0.113.9:8000/v1", [], true],
  ["a public literal", `http://${PUBLIC_PEER_ADDRESS}:8000/v1`, [], false],
  ["a name on a LAN address", "http://gpu-box.lan:8000/v1", ["192.168.1.50"], true],
  ["a name on an operator-trusted address", "http://vpn-box.example:8000/v1", ["203.0.113.9"], true],
  ["a name on a public address", "http://api.example:8000/v1", [PUBLIC_PEER_ADDRESS], false],
  ["an unparseable URL", "not a url", [], false],
] as const)("%s reads local: %s", async ([, baseUrl, addresses, local]) => {
  await using egress = egressOver(() => Promise.resolve(addresses));
  expect(await egress.localEndpoint(baseUrl)).toBe(local);
});

test("a name that does not resolve reads not local, and any other resolver fault rejects", async () => {
  await using missing = egressOver(() => Promise.reject(lookupFailure("ENOTFOUND")));
  expect(await missing.localEndpoint("http://offline.example:8000/v1")).toBe(false);
  const broken = lookupFailure("ESERVFAIL");
  await using faulty = egressOver(() => Promise.reject(broken));
  await expect(faulty.localEndpoint("http://offline.example:8000/v1")).rejects.toBe(broken);
});
