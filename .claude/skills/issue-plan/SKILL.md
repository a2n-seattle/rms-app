---
name: issue-plan
description: Write, or revise after feedback, the implementation plan of an rms-app issue as a "Plan v<k>" comment with numbered questions and a recommended answer, then wait for Jeremy's approval. Comment and label only, no code.
---

# issue-plan (rms-app)

`/issue-plan <N>`: read the issue and its thread (`gh issue view <N> --comments`), explore the code, and post a NEW comment (every revision is a new comment, the newest is current) that starts `**Plan v<k>**` and holds: understanding, approach, tests (the testing policy in `CLAUDE.md`), risk to live `alpha` (deploys, infra, data), numbered questions each with a recommended answer, and how to approve. End it with `<!-- issue-plan:v1 -->`. Add the label `plan-proposed`.

Jeremy approves with the label `approved` or a comment that is only `approved`/`lgtm`/`go`; replies with changes get Plan v<k+1>. Never write code before approval. This complements `/issue-triage <N>` (which also drafts a plan in plan mode): use this one when the manager asks for the plan as a comment.
