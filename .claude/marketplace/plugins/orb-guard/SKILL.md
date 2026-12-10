---
name: orb-guard
description: The orbweaver shell guard (a mod on every Bash and Read call, main session and subagents, both Claude accounts). Read when a command is refused with "orb-guard:" to see the rule and the right form.
---

# orb-guard

In orbweaver it judges every Bash call, the main session's and every subagent's, and names the right form when it refuses. `/guard` lists recent refusals and rewrites.

- Tools run through the `package.json` script that runs them; the refusal lists the scripts. `pnpm exec <tool>` passes for a tool's own flags.
- A script piped into filters is rewritten so the filters read a log and the real exit code survives.
- Waiting: background the command and wait for its notification; one waiter at most; no sleep polls, repeated reads of one log, or task-output rereads.
- Never: `git stash`, `restore`, `checkout <path>`, hook bypasses other than `LEFTHOOK_EXCLUDE=check`, whole-tree Biome writes, `cd` in a main-session shell command, a lane's `git merge`/`commit`/`reset` in main's checkout, pushes from a lane, board writes or migrations from a lane.
- A `cd` persists across Bash calls, so name the directory instead: `git -C <abs path> …`, `env -C <abs path> <command>`, or the tool's own `--dir`. A subshell (`$(cd …)`, `bash -c 'cd …'`) is fine.
- In a REPL script: no `.cwd(…)`, no `cd` inside `$`, no `eval`. Stop on a check's exit code before the commit that follows it, and stage by pathspec (`git add <paths>`), never `git add -A` — a lane's `-A` is refused. The engine raises `tool.call` for `REPL`, so these are judged before the script runs (verified in a Code Mode session); Code Mode itself is off unless a call enables it.
- A person is asked about `sudo`, an `rm -r` outside scratch, and `sqlite3` on a live database; a subagent gets a refusal instead. The sqlite route is: copy the `db`, `db-wal` and `db-shm` to the scratchpad, then `sqlite3 -readonly <scratch>/<name>.db`.
