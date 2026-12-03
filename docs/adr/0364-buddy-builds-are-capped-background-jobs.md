---
kind: adr
status: active
updated: 2026-12-02
---

# A buddy build is a capped background job, and its result waits for the user

## Context

A build runs on the server while the user's tab is idle or closed, on a model the user assigned, and it can loop through check-and-fix rounds without anyone watching. The buddy reads untrusted text, so its output is never trusted to describe itself. D60 rules that the buddy proposes and the user approves. D155 rules that this product does not police the user's spend. A build still needs a stop for a loop that no person is watching, and a result that no one asked to see must not take over the screen.

## Decision

A buddy build is a durable, capped, unattended job.

**The role and its spend.**

- The buddy is a connection role, resolved per task like the other members of the `TASKS` tuple in `packages/contracts/src/inference/tasks.ts`. It needs a name other than `agent`, which `RETIRED_TASKS` holds. The role requires tool calls (`requires: { tools: true }`), so `requirementMet` refuses a model without them for the role, with a plain reason.
- The role uses background spend (`spend: "background"`), because a build keeps running after the tab closes. The bound connection must allow background spend. A build on a connection that does not is refused with a plain reason.
- Budgets use the connection's real usage counts, never a character estimate. A local connection has no money check and still counts tokens. The model picker shows the connection's own pricing and capability and makes no claim about a vendor's terms.

**The job and its caps.**

- A build is a durable job in the workloads domain (D117). It survives an idle or closed tab, and after a restart it resumes or fails with a named reason. Each build charges the spend ledger in `packages/server/src/domain/stats/write/ledger-spend.ts`.
- Building happens only in a workspace: `buddy.send` queues a build, and every model call in a workspace meets its limit.
- Chat is its own area. `buddy.chat` runs a turn with only the chat area's tools (D363), records it in `buddy_chat_entries` and charges the ledger. No workspace limit meters it, and it never reaches a workspace tool.
- A build's row is its owner's alone. An admin meets another user's build as not found at every workloads door. The admin's control over builds is the instance switch, which stops a running build at its next step and fails a queued one.
- A workspace carries an optional token or money limit in `buddy_session_limits`. It belongs to the session alone: an installed plugin carries none, and a fork starts with none.
- Every model call in the workspace draws on it: each build step and each plain message turn. Spend is derived from the loop entries, never stored, so a lost ledger charge cannot lift it. The limit is checked at send and before each step.
- The pane shows the limit and each step's spend. A build stops with a warning before a step would cross the token limit. A no-cost connection meets no money limit.
- The limit guards an unattended loop, in the family D155 keeps beside the fire-rate cap and the runaway-loop freeze. It never polices the user's spend: the user raises it and the same build continues from its next step.
- After a fixed number of failed check-and-fix rounds, the build stops and reports the failing output. A failure shows the real checker, build or run output, never a paraphrase.
- One build is active per user. A server-wide cap limits concurrent buddy loops, and until that cap is measured the `agent` lane's named width of two is it. Stage 1 measures one warm compiler per active build on a standard runner and sets the number from the measurement. The build kind declares no cross-kind exclusion: the singular per-owner lock serializes one owner's builds, and a build parked on its question never queues another owner's build behind it.
- Buddy test runs take a bounded share of the broker's Workers under D349 (and D347 and D348), so a build cannot starve the user's live plugins.

**Approval stays with the user.**

- The build parks at awaiting approval. Nothing installs while the user is away. A build installs or updates through the existing install and consent path (D280).
- The host renders every approval screen from the bundle or the diff, never from the buddy's summary. It shows what the plugin can read, which hosts it can reach, which providers it adds and which automation it creates. The buddy's explanation sits beside that and never replaces it.
- Starter grants go through normal consent. A buddy-built plugin asks for the grants its manifest declares, and the normal plugin consent screen covers them, the same as for a hand-installed plugin. There is no narrower starter set.
- An update to a buddy-made plugin that asks for more than it had stops for a fresh approval.
- Credentials never pass through the buddy. A provider plugin declares that it needs a key, and the host shows its own credential form.
- The buddy may use plugin grants, CEL automation and settings. Settings access is a grant the user approves, like the others. For automation and settings alike, the buddy proposes and the user approves. A buddy-made rule shows its origin and is born switched off; its user's approval switches it on, because that tap is the consent. One control turns off every buddy-made rule. Egress on an automation-triggered plugin is labeled. Cascade-depth limits and D188 still apply, and a trigger without cascade depth stays unoffered.
- The buddy's grants run through the plugin host's existing capability and authority checks. A second permission system does not exist for it.

**Notifications, not auto-open.**

- A result never opens on its own. A landed build, a failed build, a reached cap, a waiting proposal and a question through `ask_user` each raise a notification to the owning user. A question's notice is raised when the question opens, not when the build ends, because the ask holds its turn until the answer (D370). The kinds join `NOTIFICATION_TYPES` as ids-only events in `packages/contracts/src/notifications/index.ts`, and each carries a deep link that opens the result where it shows up.
- The done message names that place, and nothing tells the user to refresh. An open buddy pane may show the result inline. Nothing else navigates on its own.
- The user controls the buddy's kinds through the notifications domain's per-kind delivery preference (`NOTIFICATION_DELIVERY_DEFAULTS` in the same file), never through a separate buddy setting. The tuple feeds the `notifications.type` CHECK, so the new kinds ship a numbered migration.

Homes: the role row in `packages/contracts/src/inference/tasks.ts` and every exhaustive consumer of `TASKS`, including `packages/server/src/domain/connection/verbs/bindings.ts` and `packages/inference/src/resolve/resolve-task.ts`; the job in `packages/server/src/domain/workloads/`; the install funnel in `packages/server/src/domain/plugin/`; the pool share in `packages/server/src/infra/plugin-host/`.

## Consequences

A closed tab never stops a build, and a runaway loop never spends without a visible stop. The user learns of a result through the notification center and its per-kind mute, so a muted kind raises no toast. Install and enable reaching a plugin that runs in a running client with no reload is not yet traced; a CT and an e2e run are its stage 1 proof. A model without tool calls cannot take the role, nor a connection without background spend fund a build.

## Alternatives rejected

- A client-side agent loop: rejected, the project owner ruled the loop runs on the server.
- A second permission system for the buddy: rejected, its grants run through the plugin host's existing checks.
- The buddy approving, installing, enabling, widening grants or changing settings on its own: rejected, it proposes and the user decides.
- Approval screens rendered from the buddy's summary: rejected, the buddy's text is untrusted, and the screen renders from the bundle and the diff.
- A narrower starter grant set for buddy-built plugins: rejected, the normal consent screen already covers the manifest's grants.
- A build result that opens on its own: rejected, a notification with a deep link carries it.
- A separate buddy notification setting: rejected, the notifications domain's per-kind preference is the one control.
