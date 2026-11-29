// @orb/showcase-plugins is the runtime index over release-built first-party plugin bundles. The authored
// TypeScript, manifests, and assets live under bundles/. The server reads that source tree only as file bytes for a
// buddy's showcase fork (D365), and never loads the author compiler. `pnpm build` produces one deterministic,
// installable zip per slug under dist/bundles/, and the Docker/runtime package copy carries those ignored artifacts
// and the source tree beside this module.

import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { unzipSync } from "fflate";

export const SHOWCASE_PLUGIN_SLUGS = [
  "research-familiar",
  "oracle-deck",
  "affinity-tracker",
  "draft-polish",
  "scene-chips",
  "story-clocks",
  "pocket-arcade",
  "keepsake-camera",
  "card-atlas",
] as const;

const SHOWCASE_BUNDLE_DIST_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bundles");
const SHOWCASE_SOURCE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "bundles");

/**
 * The authored files of one shipped showcase plugin, keyed by `/`-separated path relative to its directory, or
 * `null` for a slug this build does not ship.
 * @remarks Only regular files are read; a link or other entry is left out. The slug may come from a request, so only a
 * member of {@link SHOWCASE_PLUGIN_SLUGS} ever becomes part of a path.
 */
export async function readShowcaseSource(slug: string): Promise<ReadonlyMap<string, Uint8Array> | null> {
  if (!SHOWCASE_PLUGIN_SLUGS.some((known) => known === slug)) {
    return null;
  }
  const directory = join(SHOWCASE_SOURCE_DIR, slug);
  const entries = await readdir(directory, { recursive: true, withFileTypes: true }).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  });
  if (entries === null) {
    return null;
  }
  const files = new Map<string, Uint8Array>();
  for (const entry of entries.filter((found) => found.isFile())) {
    const path = join(entry.parentPath, entry.name);
    // A zip entry name and a workspace path both use `/`; on Windows the host separator is `\`.
    files.set(relative(directory, path).split(sep).join("/"), new Uint8Array(await readFile(path)));
  }
  return files;
}

/** The installable entries of a release-built showcase bundle. */
export function showcaseBundleEntries(bytes: Uint8Array): Readonly<Record<string, Uint8Array>> {
  return unzipSync(bytes);
}

interface ShowcaseBundleReader {
  readonly packBundle: (slug: string) => Promise<Uint8Array | null>;
  readonly readManifest: (slug: string) => Promise<PluginManifest | null>;
}

function createShowcaseBundleReader(bundleDirectory: string): ShowcaseBundleReader {
  const packBundle = async (slug: string): Promise<Uint8Array | null> => {
    try {
      return new Uint8Array(await readFile(join(bundleDirectory, `${slug}.zip`)));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return null;
      }
      throw error;
    }
  };

  return {
    packBundle,
    readManifest: async (slug: string): Promise<PluginManifest | null> => {
      const bundle = await packBundle(slug);
      if (bundle === null) {
        return null;
      }
      const raw = unzipSync(bundle)[PLUGIN_MANIFEST_ENTRY];
      if (raw === undefined) {
        throw new Error(`showcase bundle ${slug} has no manifest`);
      }
      return pluginManifestSchema.parse(JSON.parse(new TextDecoder().decode(raw)));
    },
  };
}

const shipped = createShowcaseBundleReader(SHOWCASE_BUNDLE_DIST_DIR);

/** Read the exact release-built zip bytes consumed by the normal install and upgrade funnels. */
export const packShowcaseBundle = shipped.packBundle;

/** Read the manifest from the exact release-built zip, rather than from the author source tree. */
export const readShowcaseManifest = shipped.readManifest;
