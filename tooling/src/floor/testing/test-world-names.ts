// The test worlds by tsconfig, with no import, so the reference graph's CLI names them without loading TypeScript 6
// (tests/tooling/unwired/run-load.int.test.ts). The order is a ruling: a file two worlds name belongs to the earlier world.

/** The test worlds, the node world first. */
export const TEST_WORLDS = ["tsconfig.node.json", "tsconfig.tests-dom.json", "tsconfig.tests-iso.json"] as const;
