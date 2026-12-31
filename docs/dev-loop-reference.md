# rms-app dev loop: reference

The skill (`.claude/skills/dev-loop/SKILL.md`) is the short loop; this is the long form. The root `CLAUDE.md` ("GitHub issue pipeline", "Dev manager") is the source of truth for branching, testing and CI policy.

## Own machinery (it runs with jyau-life and the Mac worker off)
- `scripts/dev/tick.mjs`: one line, exit 0 only for `WORK: build <N>`. Others: `PAUSED`, `IDLE`, `WAITING <reason>: <detail> (next build #N)`, `DENIED <reason>: <detail> (next build #N)`. An unreadable approved-issue list prints `WORK` (a failure never hides work).
- `scripts/dev/governor.mjs`: `check`, `slots`, `can-start <N> [--dry]` (claims the slot on `start`), `done [<N>]`. Rules in `ts-code/__dev__/devloop/governor.ts`.
  - Pause: `~/.claude/rms-dev-loop.pause` (own file; always wins).
  - Pace: usage from `~/.claude/jyau-usage.json`; 5-hour ceiling 90%; the week allowance rises 3% per Pacific working hour 08-13, Mon-Fri. A missing or stale usage file means no limit.
  - Slots: `RMS_DEV_SLOTS` (default 1). Shared budget: live entries of `~/.claude/dev-grants.json` (read only, ignored when missing, bad or older than 6 h) count against `DEV_BUILDER_BUDGET` (default 3).
  - Own state: `~/.claude/rms-dev/slots.json`. Nothing writes `dev-grants.json`, `dev-managers` or `manager-inbox`.
- Hooks (`.claude/settings.json`, scripts in `scripts/dev/hooks/`): builder grant (a `builder` launch needs a slot held for its issue; `auto-merge-rms-app.off` is never written by Claude), trim output, compact context, syntax check. Agents (`.claude/agents/`): `builder` (sonnet), `lookup` and `waiter` (haiku, read-only).

## Order of one issue
1. Tick says `WORK: build <N>`. 2. Read the inbox, stop stale tasks. 3. Check approval and block labels. 4. `can-start <N>`, builder in worktree `~/Documents/rms-app-wt/issue-<N>`, branch `GH-<PR>/yauj/v<k>` from `origin/alpha`. 5. `one-pr.mjs <N>`, PR, `pr-checks.mjs`, `governor.mjs done <N>`. 6. Merge (routine: `auto-merge.mjs`; significant: Jeremy). 7. `post-merge-check.mjs`. 8. Close the issue on a pass.

## One PR per issue (jyau-life #943)
`one-pr.mjs <N> [--pr <M>]` lists every open or merged PR (other than `M`) whose body names `Refs|Closes|Fixes|Resolves #N`; exit 1 means a second PR is refused. Closed (unmerged) PRs and revert PRs (`revert-<m>`) do not count. Extra work becomes a sub-issue of an `epic`.

Throttle re-run (GH-455): when the failed `backend-cd.yml` run's `test:integ` log shows only DynamoDB "provisioned throughput" errors (`isThrottleOnly` in the rules), `post-merge-check.mjs` runs `gh run rerun <id> --failed` once and judges the re-run; a second failure, any other failure or a deploy failure reverts as before, and an unreadable re-run exits 3 without a revert.

## Post-merge marker
After a verdict the check posts one comment ending `<!-- post-merge:v1 pr=<M> state=pass|fail -->` on the issue (or the PR when it names no issue). Before the watch it also fast-forwards the main clone (`syncMainClone` in `scripts/dev/lib.mjs`, best effort, never changes an exit code) and runs `npm run build` there when the pull touched `ts-code/` or `package*.json` (`needsRebuild`, `parseSyncResult` in the rules). A re-run finds the marker and posts nothing; a run that could not be checked (exit 3) posts nothing and never reverts. Rule: `postMergeComment` and `hasPostMergeMarker` in `ts-code/__dev__/devloop/rules.ts`.

## Board inbox
Jeremy's board actions arrive as files in `~/.claude/manager-inbox/`. Read the ones whose `repo` is rms-app and act on them as if he had said it in the chat: `pr.hold` needs only a note, `pr.rollback` means run the revert flow (reason on the issue). This repo only reads the folder and never writes or deletes there.

## Stale tasks
Before starting work, list your own tasks and stop each one whose issue is closed or whose PR is merged (a finished builder, a leftover monitor or waiter). Report one line: `stopped N stale tasks: <ids>`. Only tasks this session started; anything that cannot be shown finished stays.

## Epics close themselves (jyau-life #521)
An `epic` is never built. When ALL its sub-issues (GitHub sub-issues, else the `#N` task-list lines of its body) are closed, none still `needs-manual-test` (and the epic itself is not), at least one was built (children closed "not planned" are listed as not built) and the epic has no `needs-human`/`blocked`/`hold`, close it with a comment ending `<!-- issue-ship:v1 -->` and set its task `shipped`. `node ~/Documents/jyau-life/scripts/idle-check.mjs --tasks` does this with `GITHUB_REPO=a2n-seattle/rms-app`; rule: `~/Documents/jyau-life/scripts/lib/epic-close.mjs`.

## Waiting and waking
`WAITING` and `DENIED` end the turn with no `ScheduleWakeup`: the Mac worker (or a plain `/loop`'s own pacing) wakes the session. Merges, a board action in the inbox, or a finished builder wake it too.

## Audit
`node ~/Documents/jyau-life/scripts/manager-audit.mjs rms-app` must print nothing. The checks: a tick step, the shared `dev-grants.json` read, `can-start`, `done`, the builder-grant, trim-output and compact-context hooks, the three agents, the inbox, stale tasks, the post-merge step, one PR per issue.

## Worker contract (GH-460)
The jyau-life Mac worker is the standard worker, but it is a plugin behind one adapter (`scripts/dev/worker.mjs`; pure parts in `ts-code/__dev__/devloop/worker.ts`). Without a worker every call below is harmless and the manager tick revisits the PR as it always did. Another worker can implement the same contract.
- **RESULT line.** `auto-merge.mjs <pr>` ends every run with `RESULT {"step":"<step>","issue":N|null}` (last line wins). Steps: `announced` (veto window opened), `waiting` (window still open), `held` (a `hold` comment), `wait` (any other wait), `dry` (a dry run), `merged`, `closed` (the PR is not open).
- **Spool message.** Only when the folder `~/.claude/worker-spool/` exists (override `WORKER_SPOOL_DIR`); otherwise skipped silently. One file `<ms>-<pid>-<hex>.json`, written to a temp file then renamed. After `announced` or `waiting`: `{"op":"schedule.add","kind":"auto-merge","at":<announce ms + 300000>,"from":<announce ms>,"repo":"rms-app","pr":N}`. After `merged`: `{"op":"decide","why":"merged #N"}`. No HTTP poke.
- **`--checked <pr> pass|fail|norun`.** The worker calls `auto-merge.mjs --checked <pr> <word>` after its `post-merge-check.mjs <pr> --wait-s 1200` ends (exit 0 pass, 1 fail, 3 norun). It is parsed before the PR number, makes no GitHub call and exits 0 (2 on bad usage). `post-merge-check.mjs` posts the `post-merge:v1` marker itself.
- **Switch lookup.** Stem `auto-merge-rms-app`. If jyau-life's `devstate.mjs` exists (env `RMS_DEVSTATE`, default `~/Documents/jyau-life/scripts/devstate.mjs`) it is asked with `node <it> switch test auto-merge-rms-app.off|.on --down fail` (exit 0 on, 1 off, anything else = did not answer): `.off` on or no answer = no merge (fail closed); `.on` off = dry run. Without `devstate.mjs`: the files `~/.claude/auto-merge-rms-app.off` (stops) and `.on` (live; absent = dry run). The global `auto-merge.off` is not read. This code never creates or clears any `.off`. There is no unsafe or significant mode.
- **Exit codes.** `auto-merge.mjs`: 0 normally (read the RESULT line), 2 usage. `post-merge-check.mjs`: 0 pass, 1 fail (revert made) or stopped, 3 could not run (never a revert, no marker). Default `--wait-s` is 1140 (19 min, under the worker's 22-minute kill); a deploy still running at the cap exits 3.
- **WAITING is a cue.** A `WAITING` answer from `governor.mjs can-start <N>` (usage pace) means: re-run the tick when usage allows; the worker should do that on its own clock.

## Status record (GH-470)
The dev site (`dev-site/server.js`, `npm run dev-site`) stores ONE JSON record that the board page reads. Express, bound to `127.0.0.1` only, port 2468 (`RMS_DEV_SITE_PORT` overrides).
- `GET /` placeholder page showing the record as JSON (the real board arrives in epic #468 part 2). `GET /api/dev/status` the stored record (404 until one exists). `PUT /api/dev/status` stores it; needs `Authorization: Bearer <token>`, no or a wrong token is 401. The token is read from, or created on first start at, `~/.claude/rms-dev-site.token` (mode 600; never print it). The record is also kept at `~/.claude/rms-dev-status.json`.
- `node scripts/dev/status.mjs` (run it on each tick; `npm run build` first) gathers from `gh` (open issues with labels, open PRs with checks and merge class, the last merges and closed issues) and the governor (pause file, usage verdict, slots), writes `~/.claude/rms-dev-status.json` and PUTs it. It never throws: a failed gather or a site that is not running keeps the old record.
- Shape = jyau-life's `validDevStatus` (`modules/system/devloop.js`), so the vendored board needs no rms-app-only branches. Normalizer: `ts-code/__dev__/devloop/statusRecord.ts` (`normalizeStatus`); gatherer: `statusGather.ts`. Fields rms-app has no data for stay empty (`runs`, `decisions`, `slotAssign`, `processes`, `ghLimit`, `tasks`, `placed`, costs, `waitingOn`, order).
- Top level: `at`, `repo` (`rms-app`), `mode`, `override`, `machinePaused`, `machineSince`, `repoPause`, `unsafe`, `killSwitch`, `paused`, `pauseReason`, `governor`, `current`, `prs`, `queue` (each `{number,title,state,url}`), `runs`, `issues`, `slots`, `verdict`, `manualTests`, `done`.
- Each `issues[]` row: `number`, `title`, `stage`, `flags`, `priority`, `waitingOn`, `order`, `orderOf`, `t` (stage times), `pr` (`number`, `url`, `mergeClass`, `body`, `verified`, `mergeable`, `draft`) or null, `merged`, `url`, `text`, `cost`, `waiver`.
- `stage` is one of `filed triaged plan approved building pr verifying shipped backlog` (unknown = `filed`); `flags` only of `needs-human needs-info blocked epic hold needs-manual-test rolled-back`. Derived from labels (`bug`/`idea`/`task` = triaged, `plan-proposed` = plan, `approved` = approved), a held governor slot (building), an open PR that says `Refs #N` (pr) and a merged one (verifying).
- Caps: titles 120, text and PR body 3000, reasons 200, issues 200, PRs 20, queue 20, current 5, runs 10, done 10, manual tests 20. Links are `https://github.com/` only (anything else becomes null).

## Dev worker (GH-472)
`npm run dev-worker` (`worker/index.mjs`, run `npm run build` first; launchd example `docs/com.rms.dev-worker.plist.example`) is a worker for machines WITHOUT the jyau-life worker. One Node process on `127.0.0.1:2469` (`RMS_DEV_WORKER_PORT`), bearer token = `~/.claude/rms-dev-site.token` (read only, never printed).
- **Stand-down.** At start, and on every tick, it exits with a message when the jyau-life worker is present: launchd label `com.jyau.life-worker` loaded, or a running pid in `~/.claude/worker-spool/.owner`. With `~/.claude/auto-merge-rms-app.off` (or an unreadable devstate) it never runs `auto-merge.mjs`. It never creates or clears any `.off`/`.on` file.
- **Loop (every minute).** Drains `~/.claude/worker-spool/` (only if it exists): a due `schedule.add` runs `auto-merge.mjs <pr>`; a `decide` "merged #N" runs `post-merge-check.mjs N --wait-s 1200` then `auto-merge.mjs --checked N pass|fail|norun`; a message not due stays, an unknown one becomes `.bad`. Then `scripts/dev/tick.mjs`: on WORK (exit 0) it pastes a wake line into the manager (not again for the same line within 10 minutes, and not while the manager is logged out).
- **`POST /control/manager-chat`** (also mounted by the dev site through `dev-site/manager-routes.js`; 401 without the token, at most 5 requests a second). Body `{op}`: `read` the last 60 turns of the manager's transcript (`~/.claude/projects/*/<session>.jsonl`, session id in `~/.claude/dev-managers/rms-app.session`; tool outputs never sent, every string scrubbed of secrets); `send {text}` (at most 2000 characters, one per 2 s) one bracketed paste into the tmux session `manager-rms-app` (409 while it is down); `interrupt` one Escape; `login` types `/login` only into a pane that shows the logged-out prompt (else 409) and returns the claude.com / claude.ai link only; `login-code {code}` types the pasted code (held in memory for that one call, never stored, logged or returned; one try per 2 s).
- Pure parts: `ts-code/__dev__/devloop/` `paneLogin.ts` (the ONE `PANE_LOGIN` list of screen texts, tested so a reworded Claude Code prompt fails loudly), `transcript.ts`, `managerControl.ts`, `workerLoop.ts`. Tests inject `tmux`, files and the launchctl check; no real terminals.
