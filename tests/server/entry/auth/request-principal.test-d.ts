// @subject packages/contracts/src/identity/index.ts
// @subject packages/server/src/entry/auth/seam.ts
// `ownFunderOf` trusts the request seam's enabled read, so only a Principal one of the seam's request paths minted
// reaches it. A Principal the stored-id resolver built carries no such read, and fails to compile there.
import type { ownFunderOf, Principal } from "@orb/contracts/identity";
import type { AuthSeam, createHostPrincipalResolver } from "@orb/server/entry/auth";
import { expectTypeOf, test } from "vitest";

type ResolverPrincipal = Awaited<ReturnType<ReturnType<typeof createHostPrincipalResolver>>>;
type SeamPrincipal = NonNullable<Awaited<ReturnType<AuthSeam["resolvePrincipal"]>>["principal"]>;
type FunderOf = typeof ownFunderOf;

declare const stored: ResolverPrincipal;
declare const admitted: SeamPrincipal;
declare const funderOf: FunderOf;

test("a stored-id resolver Principal cannot fund its own work", () => {
  // @ts-expect-error The resolver reads no enabled gate, so its Principal is not a request Principal.
  funderOf(stored);
  const widened: Principal = admitted;
  // @ts-expect-error A request Principal held as a plain Principal has lost the proof.
  funderOf(widened);
  expectTypeOf(funderOf(admitted)).toBeString();
  expectTypeOf<ResolverPrincipal>().not.toExtend<SeamPrincipal>();
});
