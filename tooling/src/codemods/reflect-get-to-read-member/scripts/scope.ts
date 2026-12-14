/** The worlds that may import the helper, by policy `repo-packages-below-tooling`: the transform edits only their files, and `workflow.ts` visits only them. */
export const SCOPE = ["tooling/src/", "tests/tooling/"] as const;
