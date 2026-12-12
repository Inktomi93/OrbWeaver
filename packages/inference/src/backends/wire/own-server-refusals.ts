// The turn warning for the own-server features the resolve dropped from this route (`behavedFeatures` in
// `resolve/behave-as.ts`). Every chat runner raises it, so a stated opt-in is carried or refused by name on every wire,
// never dropped in silence (D359).

import { WARNING_CODE } from "@orb/contracts/inference";
import { NO_PROVIDER_SECRETS, quotedText } from "#backends/http";
import type { OwnServerRefusalCause, Resolved, ScrubbedWarning } from "#contract";

// Why each cause drops the features, after the provider id.
const CAUSE_WORDS: Readonly<Record<OwnServerRefusalCause, (connection: Pick<Resolved, "providerId" | "api">) => string>> = {
  metered: ({ providerId }) => `${providerId} is a metered service, and these drive the user's own server`,
  uncarried: ({ providerId, api }) => `the ${api ?? providerId} route writes no sampler body for them to ride`,
};

/** The own-server features the resolve refused on this route, as the turn's warning. */
export function ownServerRefusals(connection: Pick<Resolved, "refusedOwnServerFeatures" | "providerId" | "api">): readonly ScrubbedWarning[] {
  const refused = connection.refusedOwnServerFeatures;
  return refused === undefined
    ? []
    : [
        {
          code: WARNING_CODE.ownServerFeaturesIgnored,
          message: quotedText(`${refused.features.join(", ")} ignored: ${CAUSE_WORDS[refused.cause](connection)}`, NO_PROVIDER_SECRETS),
          features: refused.features,
        },
      ];
}
