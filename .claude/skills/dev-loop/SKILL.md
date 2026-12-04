---
name: dev-loop
description: The dev manager loop for rms-app (run by the Mac manager session, started by hand). Works the issue Jeremy pointed at: build only APPROVED issues in a worktree, open the PR on branch GH-<PR number>/yauj/v<k>, let GitHub CI be the gate, auto-merge a routine own PR after a veto window, watch backend-cd.yml after the merge, revert on a failed deploy. Never builds an unapproved issue.
---

# dev-loop (rms-app)

Source of truth: the root `CLAUDE.md` ("GitHub issue pipeline", "Dev manager"). This is a thin loop over it.

1. **Only approved work.** An issue is buildable when it carries the label `approved` (or Jeremy's comment is only `approved`/`lgtm`/`go`) and none of `needs-human`, `needs-info`, `blocked`, `security`, `epic`, `hold`. Never write code for an unapproved issue. A decision you cannot make from the plan: stop and ask one question with a recommended answer.
2. **Build** in a worktree outside `.claude/`: `git fetch origin alpha`, predict the PR number (highest issue/PR number + 1), `git worktree add ~/Documents/rms-app-wt/issue-<N> -b GH-<PR>/yauj/v1 origin/alpha`. Tests ship with the change (testing policy); `npm run build` and `npm run test:unit`. Commits end `Refs #<N>` (never `Closes`).
3. **PR** to `alpha` with `## Smoke checks`, `## Merge class` (`routine` or `significant` plus one sentence), `## Decisions Needed` (`None` or a list) and `Refs #<N>`; confirm the returned PR number matches the branch name. Then `node scripts/dev/pr-checks.mjs <PR>`: a red check is fixed before reporting (CI checks policy).
4. **Merge.** `significant` PRs (anything under `amplify/`, `ts-code/src/db/`, `.github/`, auth, IAM, dependencies) are merged by Jeremy. For a routine one run `node scripts/dev/auto-merge.mjs <PR>` each tick: a dry run until `~/.claude/auto-merge.on` exists, never while `~/.claude/auto-merge.off` exists (Jeremy's kill switch, never create it), only branches `GH-<N>/yauj/v<k>` (never other people's PRs), 5-minute veto window (comment or label `hold`).
5. **After a merge** run `node scripts/dev/post-merge-check.mjs <PR>` (watches `backend-cd.yml`: deploy, then `test:integ`). Pass: close the issue, task Done. Fail: it reverts (a revert PR limited to the merged PR's own commit), labels the issue `needs-human` and alerts Jeremy; run it again with `--after-revert` on the revert PR: a second failure stops everything and tells Jeremy. Exit 3 = could not run: never a revert, tell Jeremy. Do not close an infra issue before the integ test passed.
6. **Stop** when no work is in hand. Nothing polls GitHub.
