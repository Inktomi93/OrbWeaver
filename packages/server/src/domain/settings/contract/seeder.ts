// domain/settings/contract/seeder — the injected-op types for the default SCENE-PLATE seeder (the
// `DefaultCharacterSeeder` sibling). The seeder itself imports no domain: the bytes
// (`@orb/default-content`), the CAS write (`assets.store`) and the settings read/patch all arrive as
// closures the composition root builds.
//
// WHY THE PLATES NEEDED A SEEDER AT ALL. The ten shipped character backgrounds are not a
// static slug catalog in `@orb/contracts/theme` whose bytes were vite `public/` URLs, reachable only through
// a `BACKGROUND_IMAGE_KINDS` member of their own (`kind:"seeded"`). That was a parallel background channel:
// a plate could not be renamed, deleted, exported, or offered beside a user's own uploads, and the CAS and
// asset GC could not see it at all. Seeding them makes a plate an ORDINARY owned background — which is also
// what retires the `seeded` kind.

import type { Principal } from "@orb/contracts/identity";
import type { BackgroundLibraryEntry, ResolveSeededPlateOp } from "@orb/contracts/settings";
import type { ThemeBackground } from "@orb/contracts/theme";
import type { UserId } from "@orb/kit/ids";
import type { Logger } from "#foundation/observability";
import type { StoreSeedPlate } from "#src/ports/assets.ts";
import type { NewBackgroundEntryId } from "#src/ports/settings.ts";

/** One shipped plate as the seeder reads it: the content `slug` its bytes are keyed by and the library entry's
 *  display `label`. Declared here because no domain module imports the content package (D160); the composition
 *  root passes the package's plate list, which satisfies this shape. */
export interface SeedPlate {
  readonly slug: string;
  readonly label: string;
}

export interface DefaultBackgroundSeederDeps {
  readonly logger: Logger;
  /** The shipped pack, in the order the library entries are appended. */
  readonly plates: readonly SeedPlate[];
  /** Lift ONE plate's shipped bytes into an owned `background` asset (CAS-deduped). `null` ⇒ the pack ships
   *  no such plate / the store refused it, so the caller skips ONE plate instead of failing the seed. */
  readonly storePlate: StoreSeedPlate;
  /** Mint one `backgroundLibrary` row id (the settings service's own `newBackgroundEntryId`). */
  readonly newEntryId: NewBackgroundEntryId;
  /** The caller's own settings — the latch, the pack stamp and the current library. */
  readonly readOnboarding: (principal: Principal) => Promise<{ readonly seeded: boolean }>;
  readonly readLibrary: (principal: Principal) => Promise<readonly BackgroundLibraryEntry[]>;
  /** Replace `appearance.backgroundLibrary` (the section merge REPLACES arrays — read-modify-write). */
  readonly writeLibrary: (principal: Principal, library: readonly BackgroundLibraryEntry[]) => Promise<void>;
  /** Land the once-per-user latch, LAST (the `createPersonaSeedLatch` order law: an interruption must leave
   *  the latch false so the next touch re-enters). */
  readonly markSeeded: (principal: Principal) => Promise<void>;
  /** The RAW-JSON rewrite pass: every stored `kind:"seeded"` reference this user owns becomes the plate's
   *  now-owned asset ref, or `none` when the slug names a plate this pack no longer ships (the four deleted
   *  landscape placeholders). Injected because the three storage locations belong to three domains. */
  readonly rewriteSeededReferences: (userId: UserId, resolve: SeededSlugResolver) => Promise<number>;
}

/** slug → the caller's owned plate ref, or `null` when this pack ships no such plate. */
export type SeededSlugResolver = (slug: string) => Promise<ThemeBackground | null>;

export interface DefaultBackgroundSeeder {
  /** Idempotent per-user seed: the ten plates land as owned assets + library entries, then every stored
   *  `seeded` reference this user owns is rewritten. Never throws (a failure retries on the next touch). */
  readonly ensureSeeded: (principal: Principal) => Promise<void>;
  /** The seed-time resolver the character/chat packs dress with: slug → this user's owned plate ref. */
  readonly resolvePlate: ResolveSeededPlateOp;
}
