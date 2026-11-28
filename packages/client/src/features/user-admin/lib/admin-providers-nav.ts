// The Providers section's nav entry: the ONE `ConfigSubcategory` shared by the contribution and the section body's
// `<Section>` anchor, split out so neither imports the other.

import type { ConfigSubcategory } from "#state";

export const ADMIN_PROVIDERS_SUBCATEGORY: ConfigSubcategory = {
  id: "providers",
  label: "Providers",
  keywords: ["providers", "custom provider", "endpoint", "base url", "server", "openai compatible", "api"],
  teach: {
    summary: "Add a provider every user can pick for a connection, without a plugin or a code change. Each user signs in with their own key.",
    affects: ["the provider list every user's connection picker shows"],
  },
};
