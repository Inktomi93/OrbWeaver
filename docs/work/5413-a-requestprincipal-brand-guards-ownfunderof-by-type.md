---
kind: work
status: open
updated: 2026-12-13
priority: P2
challenge: A
scores: 2,2,2,1,2
plan: typed-enforcers
---

# A RequestPrincipal brand guards ownFunderOf by type

## What

`ownFunderOf` is sound only on request Principals. Resolver-built Principals reach it in automation `generate_image`, the plugin `imagery.generatePicture`, the profile-import workload and likely plugin `databank.ingest`; `resolveGenerateImage`, `resolveBuddyConnection` and the resolver-fed `principalOf` seams take a Principal; and the funder merge's test rewrites call `ownFunderOf` on `createHostPrincipalResolver` Principals, which its own remarks forbid. Each is proven upstream today, so review alone holds them. Brand request Principals, give the resolver-fed lanes an explicit `funder: AdmittedFunder`, admit the testkit through the cookie branch of the seam, and move those test sites onto it. WIP patch in the funder lane report `cb-te-funder-requestprincipal.patch` (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4).

## Why

Security review F1 and the merge recheck P3-1: spends and test fixtures are guarded by review only until a type refuses a non-request Principal.

## Done when

Every non-request Principal that reaches `ownFunderOf` fails tsc, including test sites; the named lanes take an explicit `AdmittedFunder`; the testkit admits through the cookie branch of the seam; type tests prove it.

## Evidence

Filled at landing: what ran and where its output is.
