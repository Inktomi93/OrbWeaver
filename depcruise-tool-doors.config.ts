// `pnpm depcruise:tools`: the repository's dependency-cruiser options with the one rule that holds a tool's suites to
// the door its CLI uses. It stays out of `pnpm depcruise` while each tool's suites move onto that door; once none is
// left the rule moves into .dependency-cruiser.ts and this file goes.
import type { IConfiguration } from "dependency-cruiser";
import repository from "./.dependency-cruiser.ts";

const config: IConfiguration = {
  options: repository.options,
  forbidden: [
    {
      name: "tooling-tests-via-index",
      comment: "Spine-Testing §9: a tool's suite drives the door its CLI uses, so no suite tests a path no run takes.",
      severity: "error",
      from: { path: "^tests/tooling/[^/]+/" },
      to: { path: "^tooling/src/[^/]+/", pathNot: ["^tooling/src/[^/]+/index\\.ts$", "^tooling/src/floor/"] },
    },
  ],
};

export default config;
