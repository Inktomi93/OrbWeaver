// contract/trace — the build trace's domain-side shapes (4442). The wire shapes it carries are `@orb/contracts/buddy`'s
// (`BuddyTraceRecord`, `BuddyTraceInput`, `BuddyTraceRead`); this file adds only what stays inside the domain: the record
// a verb hands the sink before the sink stamps it.

import type { BuddyTraceRecord } from "@orb/contracts/buddy";

/** A record before the sink stamps it: the root's clock owns `at` (Spine-Testing §3), so no verb reads the wall clock
 *  to stamp a ring row. `BuddyTraceRecord` is a union, so the omit must distribute or it would keep only the members'
 *  shared keys and drop `exitCode`, `code` and the rest. */
type WithoutAt<T> = T extends { readonly at: number } ? Omit<T, "at"> : never;
export type BuddyTraceRecordInput = WithoutAt<BuddyTraceRecord>;
