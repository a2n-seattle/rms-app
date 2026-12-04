#!/usr/bin/env node
// Wait for a PR's checks (GitHub CI is the gate here), then report to the issue's Life task.
//   node scripts/dev/pr-checks.mjs <pr> [--wait-s 1500]    exit 0 = all green, 1 = a check failed, 3 = still pending after the wait
import { setTimeout as sleep } from 'node:timers/promises'
import { REPO, ghJson, lifeTask, refsIssue } from './lib.mjs'

const pr = Number(process.argv[2]), waitS = Number(process.argv[process.argv.indexOf('--wait-s') + 1]) || 1500
if (!pr) { console.error('usage: pr-checks.mjs <pr> [--wait-s N]'); process.exit(2) }
const end = Date.now() + waitS * 1000
for (;;) {
  const checks = ghJson(['pr', 'checks', String(pr), '--repo', REPO, '--json', 'name,state'])
  const bad = checks.filter((c) => !['SUCCESS', 'SKIPPED'].includes(c.state) && !['PENDING', 'QUEUED', 'IN_PROGRESS'].includes(c.state))
  const pending = checks.filter((c) => ['PENDING', 'QUEUED', 'IN_PROGRESS'].includes(c.state))
  const n = refsIssue(ghJson(['pr', 'view', String(pr), '--repo', REPO, '--json', 'body']).body)
  if (bad.length) { console.log(`red: ${bad.map((c) => c.name).join(', ')}`); if (n) await lifeTask(n, 'building', `PR #${pr} has a red check`); process.exit(1) }
  if (checks.length && !pending.length) { console.log('all green'); if (n) await lifeTask(n, 'pr-ready', `PR #${pr} is green`); process.exit(0) }
  if (Date.now() > end) { console.log('still pending'); process.exit(3) }
  await sleep(30000)
}
