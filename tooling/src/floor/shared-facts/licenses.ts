// The npm licenses the shipped packages may run. `.dependency-cruiser.ts` refuses an npm import from a package whose
// license is not on the list, unless the package itself is named with its reason.

/** SPDX ids a shipped package may run, alone or joined by `OR` or `AND`. */
export const LICENSES_ALLOWED = [
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "Unlicense",
  "MPL-2.0",
  "Python-2.0",
  "CC-BY-4.0",
] as const;

/** npm packages allowed by name, each with the reason its license is accepted. */
export const LICENSE_PACKAGES_ALLOWED = {
  "@anthropic-ai/claude-agent-sdk":
    "the agent-sdk wire runs the owner's subscription through Anthropic's own SDK, which ships under Anthropic's legal agreements and no SPDX license",
} as const satisfies Readonly<Record<string, string>>;
