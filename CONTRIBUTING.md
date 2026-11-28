# Contributing

Orbweaver is one dude and a lot of tooling. Bug reports, fixes and plugins are all welcome. Fair warning: the
codebase is strict on purpose, and the checks will tell you about it before I do.

## Reporting a bug

Two ways. The first is better because it carries the state:

1. **In the app.** The bug-report button captures a bundle (route, build identity, recent console errors,
   appearance settings) alongside your note. Settings → **This install** has a Copy button for the version
   line if you file by hand.
2. **[GitHub issues](https://github.com/Inktomi93/orbweaver/issues).** Include the version line (`vX.Y.Z` for
   a release, `X.Y.Z-dev+<commit>` for anything else). Without it I can't tell what you ran.

Security problems go through [SECURITY.md](SECURITY.md), not a public issue.

## Branches

`release` is the default branch: it's what people install and what the repository page shows. Development
happens on `main`. After cloning, run `git switch main`, and open pull requests against `main`.

## Setting up

Native Linux, macOS or Windows all work. Install Git and pnpm with the README's "From source" steps. On
Windows, install Git for Windows with Git Bash available to the Git hooks, and run commands in PowerShell or
Windows Terminal. WSL2 is optional.

```bash
pnpm install                            # dependencies and git hooks (lefthook, via `prepare`)
pnpm runtime set node 26 -g             # Node on PATH for the hooks
pnpm exec playwright install chromium   # browser for Snap and the component tests
pnpm start                              # production server on http://localhost:8788
pnpm dev                                # watched dev stack in this terminal, http://localhost:5173
pnpm stack up                           # same dev stack, detached; pnpm stack status / pnpm stack down
```

`pnpm dev` runs the watched server and the Vite client from source. The server restarts on a source change, and
Ctrl-C stops both.

`package.json` pins pnpm and the Node runtime the repository commands use. On Linux, use
`pnpm exec playwright install --with-deps chromium` to get the browser's system libraries too. A dependency
version goes in the `catalog:` of `pnpm-workspace.yaml`, and the `package.json` that uses it says `catalog:` or
`workspace:*`. The one exception is `packages/plugin-toolchain`, which names its `fflate` and `typescript` runtime
dependencies as version ranges.

Each `git worktree` gets its own `node_modules`, which is right when branches carry different dependencies and fast
through pnpm's shared store. In a fresh worktree, `pnpm run worktree:bootstrap` installs the dependencies and hooks
and links `.env` from the main checkout. Hooks live in the shared git directory, so they fire in every worktree once
its dependencies are installed.

## The architecture

Orbweaver's code is written mostly by AI agents, so its architecture is enforced by the toolchain rather than
documented. Read these before a non-trivial change:

- **`AGENTS.md`**: the always-on core and the reading router. It says which law wins, the package direction, the type
  homes and how to verify.
- **`docs/law/Constitution.md`**: the doctrine, the domain map and the index of law docs.
- **`docs/law/Core-0-Architecture-and-Structure.md`**: structure and placement: the package layout, the server tiers,
  the domain template and the central test tree.

The core bets:

1. **pnpm workspace packages.** Each `package.json` declares the workspace packages it may import, and
   `pnpm depcruise` refuses an import against the layer order.
2. **`#` subpath imports inside a package, package dependencies across packages, no `paths` aliases.**
3. **Name by role, with no `_shared` junk drawers.** Services are features; primitives are `kit`.
4. **One central `tests/` tree that mirrors `src`.**

The guiding constraint: you, and agents, should be able to derive where anything lives, and what may import what,
from the tree alone.

## The rules of the house

The architecture is enforced, not suggested. Imports flow one direction through the package layers, every
shape has exactly one home, and tests live in the central `tests/` tree mirroring `src`.

Commit messages are conventional (`feat(chat): ...`, `fix(ui): ...`), and the commit hook checks them. Commits
written with an AI assistant end with its `Co-Authored-By:` trailer; for one you typed yourself, commit with
`ORB_HUMAN_COMMIT=1` set. Release notes are built from these messages, so write them for a reader.

## Before you open a PR

```bash
pnpm lint
pnpm lint:eslint:parts
pnpm lint:css
pnpm typecheck
pnpm depcruise
```

Run the affected suites with `pnpm test <paths>`, `pnpm test:tools <paths>` or `pnpm test:ct <paths>`. The
pre-commit hook runs Biome on staged files. The pre-push hook checks GitHub synchronization.

## CI and native proof workflows

The [application workflow](.github/workflows/ci.yml) runs native static checks, Node tests, component tests and e2e
smoke on pushes to `main` and on pull requests. Bug-specific captures live in the dispatch-only
[diagnostics workflow](.github/workflows/diagnostics.yml).

Two workflows prove the paths that matter on real runners. Each runs on a schedule against `main` and on a manual
dispatch:

- [install](.github/workflows/install.yml), nightly, runs the README's source install (the full install and the lean
  one the installers leave) on Linux, macOS and Windows; runs `install.sh` or `install.cmd` and an update on all three;
  and runs the published image under Docker on Linux.
- [contributor](.github/workflows/contributor.yml), weekly, does a fresh checkout and install on macOS and Windows,
  starts `pnpm dev`, captures Home with Snap, runs native static checks and one component test, and uploads the logs
  even when it fails. Its plugin-host job runs the plugin broker proofs on both.

Timing budgets qualify on named hardware under [D308](docs/adr/0308-hardware-scoped-timing-budgets.md). Hosted
runners record measurements without asserting timing budgets; behavior stays blocking.

If Actions disables a scheduled workflow after repository inactivity, open its workflow page and select **Enable
workflow**.

## Versions and the build identity

There are two channels. `main` is integration and development. The `release` branch is stable and the default
branch: release-please versions it from conventional commits, and every stable release is a `v<version>` tag, a
GitHub Release with its notes, a `ghcr.io/inktomi93/orbweaver` image, and the prebuilt client bundle the installers
fetch. Below 1.0, a `feat` commit bumps the minor version and a `fix` the patch; a breaking change also bumps only the
minor.

Every running Orbweaver reports one identity block, `{ version, commit, short, builtAt?, source, channel }`, so a bug
report can say what it runs:

| Where | What it shows |
| - | - |
| **Settings → This install** | the version line and a Copy button for every member, and a manual "Check for updates" for an admin |
| `GET /healthz` | the same block in every answer, 200 and 503 alike, to a request from this machine's loopback with no proxy header; any other request gets the status without it |
| the boot log's first line | `boot: orbweaver <version line>` |
| a captured bug report (`pnpm bug:reports`) | the first header field of the bundle |

The version line is `v<version>` for a stable release and `<version>-dev+<commit>` for anything else, with the
commit cut to twelve characters. `version` is the root `package.json` version. `commit` is read from `.git`'s plain
ref files at boot, with no git binary and no child process. A container image has no `.git`, so the build stamps
`/app/version.json` instead and the reader prefers it. When neither can answer, the commit reads `unknown`, never a
made-up sha. A build is `stable` only when its commit is the commit its own `v<version>` tag names, so a checkout or
image of the release tag is stable and everything else, `main` included, is a dev build. There is no `dirty` flag:
it can't be derived without git, and a field that is always `false` would lie exactly when it matters.

**Checking for updates** is manual and one-shot. An admin's "Check for updates" button in Settings → This install
sends one unauthenticated GET through the app's outbound-request firewall and reports `up to date`, `update
available` or `couldn't check` with the reason. A stable build asks for the latest GitHub Release
(`https://api.github.com/repos/Inktomi93/orbweaver/releases/latest`) and compares versions; a dev build asks for
main's head (`https://api.github.com/repos/Inktomi93/orbweaver/commits/main`) and compares commits. There is no
polling, no timer and no stored state, and nothing about your deployment is sent.

## Development images

The manually dispatched [development-image workflow](.github/workflows/development-image.yml) builds its selected
commit as `ghcr.io/inktomi93/orbweaver:development` and `:sha-<full-commit>`. It checks the development identity,
boots a fresh container and proves anonymous pull by digest. These images never replace `:latest` or a stable
version tag. Select one from an existing checkout:

```bash
ORB_IMAGE=ghcr.io/inktomi93/orbweaver:development docker compose up -d
```

In Windows PowerShell, set `$env:ORB_IMAGE = "ghcr.io/inktomi93/orbweaver:development"` first. Use the digest in the
workflow summary to pin exact bytes.

## Maintainers: syncing and releasing

`main` is pushed from a local checkout, and two things merge on GitHub: Dependabot PRs (into `main`) and the
release PR (into `release`). Both commands below fold those in first, so a push is never refused.

- `pnpm sync` merges anything new on `origin/main` and `origin/release` into local `main`, then pushes `main`.
  Merge a Dependabot PR on GitHub with the Squash button, then run it.
- `pnpm release` does the same, then pushes `main` to `release`, which opens or updates the release PR. It refuses
  a commit whose CI run isn't green, so push, wait for CI, then release.

Extra arguments go to `git push`, for example `pnpm release --no-verify`. If you forget to sync, the
pre-push hook stops you in seconds and says so.

Shipping a stable release ([release workflow](.github/workflows/release.yml), `release-please-config.json`):

1. Push `main` and wait for its CI run to go green.
2. Run `pnpm release`. release-please opens or updates the release PR: the next version, the `package.json` bump,
   and notes built from the conventional commits since the last release.
3. Merge the release PR. The workflow tags `v<version>` and creates a draft GitHub Release. It builds and scans the
   tagged image, checks its identity, pushes `:<version>` with provenance and proves anonymous pulling by digest.
   Only then does it advertise `:latest`. It then builds the client bundle, attaches it to the release, and publishes
   the release with upgrade steps and the image digest. A failed image proof leaves the release in draft. Changes to the
   plugin SDK or toolchain cut their own `plugin-authoring-v<version>` release the same way.

The next `pnpm sync` or `pnpm release` brings the version bump back into `main`, so dev builds report the new
version. The GitHub Release page is the changelog's one home; nothing in this repository duplicates it.
