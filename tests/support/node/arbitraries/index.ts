// The property-test door: one arbitraries module per package whose shapes a generated case needs. A
// property suite imports its inputs here, never as a hand-rolled generator in the suite itself. The preset
// that makes every property's seed deterministic is `@orb/tooling/floor/testing/fast-check-setup`, installed
// once through the root Vitest config (Spine-Testing §11).

export type { CelProgramInput } from "./kit.ts";
export { celPrograms, safePatternAndSubject } from "./kit.ts";
export { exportCardFields } from "./server.ts";
