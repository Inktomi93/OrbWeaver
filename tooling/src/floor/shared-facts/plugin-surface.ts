// The plugin surface we publish: what plugin authors compile against and call from outside the tree. Its readers live
// in plugin guests, so no in-tree reader is the norm for it, and no usage tool judges it unused. Every tool reads the
// surface from here instead of spelling its paths. A codemod imports it, so it reads no file.

/** The published plugin SDK: guests compile against the declarations its manifest ships. */
export const PLUGIN_SDK = "packages/plugin-sdk/";
/** The guest-facing plugin contract the SDK mirrors: the wire types and guest-callable tables. */
export const PLUGIN_CONTRACT = "packages/contracts/src/plugin/";
/** The toolchain plugin authors build with. */
export const PLUGIN_TOOLCHAIN = "packages/plugin-toolchain/";
/** The showcase plugins' sources: plugin authors build on what they use. */
export const SHOWCASE_BUNDLES = "packages/showcase-plugins/bundles/";

/** One part of the published surface: a repository-relative directory, with trailing slash, and why it is published. */
export interface PluginSurfaceEntry {
  readonly id: string;
  readonly path: string;
  readonly why: string;
}

/** Every part of the published plugin surface. A file under one of these paths is published whole. */
export const PLUGIN_SURFACE = [
  { id: "sdk", path: PLUGIN_SDK, why: "the declarations guests compile against" },
  { id: "contract", path: PLUGIN_CONTRACT, why: "the wire types and guest-callable tables the SDK mirrors" },
  { id: "toolchain", path: PLUGIN_TOOLCHAIN, why: "the toolchain plugin authors build with" },
  { id: "showcase", path: SHOWCASE_BUNDLES, why: "the showcase plugins authors build on" },
] as const satisfies readonly PluginSurfaceEntry[];

/** The entry that publishes a repository-relative file, or null when the file is not on the published surface. */
export const publishingEntry = (file: string): PluginSurfaceEntry | null => PLUGIN_SURFACE.find((entry) => file.startsWith(entry.path)) ?? null;

/** The guest-callable functions: each type names one table's call names, and a handler is tied to a call through a
 *  binding typed by one of them (a record keyed by the type, or a spec whose `ref` is the type). A guest calls these by
 *  name from outside the tree, so a handler tied to one is live. */
export const GUEST_CALLS = {
  file: `${PLUGIN_CONTRACT}host-v1.ts`,
  /** `HOST_FUNCTION_CAPABILITY` satisfies a record keyed by `HostFunctionRef`; `UiProxyableHostFunction` is the element of
   *  `UI_PROXYABLE_HOST_FUNCTIONS`. */
  types: ["HostFunctionRef", "UiProxyableHostFunction"],
} as const;
