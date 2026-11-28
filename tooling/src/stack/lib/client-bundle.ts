// The prebuilt client bundle each stable release attaches, so a source install runs on production dependencies alone.
// scripts/pack-client-bundle.ts packs it. install.sh, update.sh and their .cmd twins download it under the name in
// CLIENT_BUNDLE_ASSET_FILE and unpack it at the checkout root. `pnpm start` trusts it only for the commit its stamp
// names, because the checkout's source is what a build would read.

import { CLIENT_DIST_REL } from "./spawn-plan.ts";

/** One line, the release asset's file name. A file, not a TypeScript constant, so the shell and batch scripts read it. */
export const CLIENT_BUNDLE_ASSET_FILE = "scripts/launcher/client-bundle-asset.txt";

/** The version stamp of the commit the bundle was built from. Outside the client dist, which the server serves to anyone. */
export const CLIENT_BUNDLE_STAMP_REL = "packages/client/bundle-stamp.json";

/** The showcase plugin zips the server installs from (`@orb/showcase-plugins` reads `dist/bundles`). */
const SHOWCASE_DIST_REL = "packages/showcase-plugins/dist";

/** Every path the archive holds: what the server reads that only a build makes, and the stamp. The stamp stays last, so
 *  it unpacks last: an unpack cut short leaves the old stamp, which no longer names this commit, and the partial bundle is
 *  never trusted. */
export const CLIENT_BUNDLE_PATHS = [CLIENT_DIST_REL, SHOWCASE_DIST_REL, CLIENT_BUNDLE_STAMP_REL] as const;

/** Present only when the client's build tools are installed: `pnpm install --prod` leaves out the client's devDependencies. */
export const CLIENT_BUILD_TOOL_REL = "packages/client/node_modules/vite/package.json";
