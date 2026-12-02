---
kind: adr
status: active
updated: 2026-12-01
---

# A buddy backup restores into its own account only

## Context

The familiar is private to its user and carries one person's work (D362). A backup leaves the box and is unsigned, so a restore decides only which account a part lands in, from a file its restorer already holds, and must never seed a familiar, a grant or a permanent fact in another account. D362 keeps the identity, privacy and opt-in rulings; this entry holds their backup and restore half.

## Decision

A user's backup carries the buddy row, its workspace database and its memories, and restores them for the same user only.

- Parts. The backup holds the familiar as independent parts under `buddy/`: one `agent` part (the context size, the drafts, the chat area's record and the kept facts) and one `session` part per session, each importable alone and in any order. Every part carries the companion, so the part that hatches the familiar writes it. A made-your-own pet sheet restores only when the restoring account owns that image, else the companion takes the default pet. A draft restores only when its kind's parse admits it, and the chat record only into an empty chat area. A restored fact passes secret redaction, and a fact left with nothing is dropped. A fact keeps the consent its part records only when the part names the familiar the account holds by its id. Every other restored fact arrives waiting for its user, because a kept fact is read into every build prompt and a crafted backup must not plant a permanent fact.
- Who a part belongs to. A part names its maker by account id and by login identity: the SSO subject of an account bound to one, with the issuer that verified it (`users.external_issuer`), else the account's handle, never a secret or a token. A restore matches by id first, then by login identity, so the same person's backup restores on a rebuilt box. A subject matches only the same subject from the same issuer, and the box's current sign-in configuration never relabels a recorded one. A part with no issuer matches the subject alone, and only an account that recorded its issuer; an account whose subject no provider verified matches no subject. A handle matches only the same handle key (D257). A part whose id names another account on this box belongs to that account. A part from before login identities matches by id only. Any other restore is refused by name (`buddy_backup_foreign_owner`) before anything is written, and so is a part that names a row another account holds.
- Restore writes. A restore writes nothing while the instance switch is off. Every refusal runs before the familiar is hatched, so a refused part leaves no familiar behind. A write that fails after the hatch removes a familiar that restore hatched, so a failed restore leaves no familiar either. A part with a stamp later than the restore time plus `BUDDY_BACKUP_CLOCK_SKEW_MS` is refused, so a backup from a box whose clock runs minutes fast still restores. A part a table's own check would refuse, such as a build with an outcome and no end, is refused by name. Every array a part carries has a size cap in `packages/server/src/primitives/serde/buddy/index.ts`, and the export clips to the same caps, so a box that holds more than a file may carry still writes a part its own restore accepts. A backup carries no grants and a restore installs none, because the file is unsigned and grants are the user's approval on this box: the user approves them on the hatch-time approval screen the first time the familiar needs one. A restore into a familiar the account still holds keeps that familiar's grants.
- Accepted restore edges. The restorer already holds the file and its contents, so a match decides only which account a part lands in. These stand as ruled:
  - A part made by a handle account never restores into an SSO account, nor the reverse, because a handle and a subject cannot be compared; the refusal names which side signs in which way.
  - Forward-header without a uid header stores no subject, so that account matches by handle like any local account.
  - Every single-user box gives its owner the same default handle, so those owners match each other: the rebuilt-box case.
  - The id check protects only while the maker's row exists, so a new account that takes a deleted account's handle matches its parts.
  - A case variant or a look-alike of a handle matches, because D257 makes it that handle.

Homes: backup and restore beside D136 in `packages/server/src/domain/buddy/verbs/portability.ts` and `packages/server/src/primitives/serde/buddy/index.ts`; the login identity and the match of a recorded account in `packages/server/src/domain/sessions/verbs/login-identity.ts`, and the box's subject issuer in `packages/server/src/infra/auth/config.ts`.

## Consequences

A restored backup never seeds a familiar in another account, so that account hatches its own. A refused part leaves no familiar behind. The buddy plan's test plan names the cases for restore.

## Alternatives rejected

- Matching a part by display name or e-mail: rejected, neither is an identity the box verifies; the recorded account id and the login identity are.
