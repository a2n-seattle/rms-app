// QA runner (GH-420), ported from jyau-life's scripts/qa and aimed at this repo.
//   node scripts/qa/run.mjs [--only quality,consistency,security,docs,tests,performance,visual] [--json] [--all]
// Needs `npm run build` first (the checks are compiled from ts-code/__dev__/qa/rules.ts into ts-output/).
// Deterministic, no model calls, read-only against the repo. Live checks (security 401s, performance) call the
// deployed alpha API and need amplify_outputs.json (`npx ampx generate outputs ...`); performance and the visual
// QA also need RMS_TEST_USER_EMAIL / RMS_TEST_USER_PASSWORD. Anything that can't run says so in `notes`.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const require = createRequire(import.meta.url);
const rules = require(path.join(root, 'ts-output/__dev__/qa/rules.js'));
const { finding: f } = rules;

export const QAS = ['quality', 'consistency', 'security', 'docs', 'tests', 'performance', 'visual'];
const ORDER = { high: 0, medium: 1, low: 2, info: 3 };

const tracked = () => execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n')
  .filter((x) => x && !/^frontend\//.test(x) && fs.existsSync(path.join(root, x)));   // frontend/ is the abandoned 2021 Expo app
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(root, p));
const sources = (files) => files.filter((x) => /\.(ts|tsx|mjs|js)$/.test(x) && !/^(ts-code\/__tests__|web\/e2e|web\/public|resources)\//.test(x) && !/\.d\.ts$|\/build\//.test(x));
const outputs = () => (exists('amplify_outputs.json') ? JSON.parse(read('amplify_outputs.json')) : null);
const routes = () => rules.routesFromResource(read('amplify/api/resource.ts'));
const sh = (cmd, args, cwd = root) => spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1 << 26 });

const QA = {
  async quality() {
    const findings = [], notes = [];
    for (const [label, args, cwd] of [['amplify', ['tsc', '--noEmit', '-p', 'amplify/tsconfig.json'], root], ['web', ['tsc', '--noEmit', '-p', 'web/tsconfig.json'], root]]) {
      const r = sh('npx', args, cwd);
      const errs = (r.stdout || '').split('\n').filter((l) => /error TS/.test(l));
      for (const e of errs.slice(0, 20)) findings.push(f('high', 'typecheck', label, e.slice(0, 200)));
      notes.push(`${label}: tsc ${errs.length ? `${errs.length} errors` : 'clean'}`);
    }
    const files = Object.fromEntries(sources(tracked()).map((x) => [x, read(x)]));
    findings.push(...rules.duplicateBlocks(files), ...rules.sizeFindings(files));
    notes.push(`${Object.keys(files).length} source files scanned for duplicates and size`);
    return { findings, notes };
  },
  async consistency() {
    const files = tracked();
    return { findings: rules.consistencyFindings({ files, routes: routes() }), notes: [`${routes().length} API routes checked against handlers, functions and api classes`] };
  },
  async security() {
    const findings = [], notes = [];
    const files = tracked();
    for (const x of files) { let t; try { t = read(x); } catch { continue; } if (t.length < 3e6) findings.push(...rules.secretFindings(x, t)); }
    for (const x of sources(files)) findings.push(...rules.riskyFindings(x, read(x)));
    notes.push(`${files.length} tracked files scanned`);
    const audit = sh('npm', ['audit', '--omit=dev', '--json']);
    try { const v = JSON.parse(audit.stdout).metadata?.vulnerabilities || {}; for (const sev of ['critical', 'high']) if (v[sev]) findings.push(f('medium', 'npm-audit', 'package.json', `${v[sev]} ${sev} vulnerabilities in production dependencies`)); notes.push(`npm audit: ${JSON.stringify(v)}`); } catch { notes.push('npm audit: no result (offline?)'); }
    const out = outputs();
    if (!out?.custom?.apiUrl) notes.push('live 401 check skipped: no amplify_outputs.json (npx ampx generate outputs --branch alpha --app-id <id>)');
    else {
      for (const r of routes()) {
        try { const res = await fetch(`${out.custom.apiUrl}${r}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); if (res.status !== 401) findings.push(f('high', 'route-open', r, `answered ${res.status} without a token (expected 401)`)); }
        catch (e) { findings.push(f('medium', 'route-unreachable', r, String(e.message))); }
      }
      notes.push(`${routes().length} routes called without a token`);
    }
    return { findings, notes };
  },
  async docs() {
    const scriptsOf = (dir) => Object.keys(JSON.parse(read(path.join(dir, 'package.json'))).scripts || {});   // an `npm run X` is accepted if the root or web/ package.json has it
    const docs = tracked().filter((x) => /(^|\/)(CLAUDE|README|AGENTS)\.md$/.test(x) && !/^web\/node_modules/.test(x));
    return { findings: docs.flatMap((d) => rules.docFindings(d, read(d), exists, scriptsOf('.'), scriptsOf('web'))), notes: [`${docs.join(', ')} checked`] };
  },
  async tests() {
    const files = tracked();
    const findings = [...rules.untestedSources(files)];
    for (const x of files.filter((y) => /\.(test|spec)\.[tj]sx?$/.test(y))) findings.push(...rules.skipFindings(x, read(x)));
    return { findings: rules.summarizeCredentialGates(findings), notes: [`${files.filter((y) => /\.(test|spec)\.[tj]sx?$/.test(y)).length} test files`] };
  },
  async performance() {
    const out = outputs(), email = process.env.RMS_TEST_USER_EMAIL, pw = process.env.RMS_TEST_USER_PASSWORD;
    if (!out?.custom?.apiUrl || !email || !pw) return { findings: [], notes: ['skipped: needs amplify_outputs.json and RMS_TEST_USER_EMAIL / RMS_TEST_USER_PASSWORD'] };
    const { Amplify } = await import('aws-amplify'); const { signIn, fetchAuthSession } = await import('aws-amplify/auth');
    Amplify.configure(out); await signIn({ username: email, password: pw });
    const token = (await fetchAuthSession()).tokens.idToken.toString();
    const N = Number(process.env.QA_PERF_N) || 10, samples = {};
    for (const r of routes().filter((x) => /^list-|^get-/.test(x) && !/^get-/.test(x))) {
      samples[r] = [];
      for (let i = 0; i < N; i++) { const t = Date.now(); await fetch(`${out.custom.apiUrl}${r}`, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: token }, body: '{}' }); samples[r].push(Date.now() - t); }
    }
    const notes = Object.entries(samples).map(([r, ms]) => `${r}: p95 ${Math.round(rules.percentile(ms, 95))} ms (${N} calls)`);
    return { findings: rules.perfFindings(samples, Number(process.env.QA_PERF_BUDGET_MS) || 3000), notes };
  },
  async visual() {
    if (!process.argv.includes('--visual')) return { findings: [], notes: ['skipped: opt-in (runs the Playwright suite in web/e2e against alpha); pass --visual'] };
    const r = sh('npm', ['run', 'test:e2e'], path.join(root, 'web'));
    return { findings: r.status === 0 ? [] : [f('high', 'e2e-failed', 'web/e2e', (r.stdout || r.stderr || '').split('\n').slice(-6).join(' ').slice(0, 300))], notes: [`playwright exit ${r.status}`] };
  },
};

export async function main(argv) {
  const oi = argv.indexOf('--only');
  const names = oi >= 0 ? argv[oi + 1].split(',') : QAS;
  const out = {};
  for (const name of names) {
    if (!QA[name]) { console.error(`unknown QA ${name}; one of ${QAS.join(', ')}`); return 2; }
    const t = Date.now();
    try { out[name] = { ...(await QA[name]()), ms: Date.now() - t }; }
    catch (e) { out[name] = { findings: [f('high', 'qa-crashed', name, String(e.stack || e).split('\n').slice(0, 3).join(' '))], notes: [], ms: Date.now() - t }; }
  }
  if (argv.includes('--json')) { console.log(JSON.stringify(out, null, 1)); return 0; }
  const tot = { high: 0, medium: 0, low: 0, info: 0 };
  for (const [name, r] of Object.entries(out)) {
    const c = { high: 0, medium: 0, low: 0, info: 0 }; for (const x of r.findings) { c[x.sev]++; tot[x.sev]++; }
    console.log(`\n== ${name} (${(r.ms / 1000).toFixed(1)}s)  high ${c.high}  medium ${c.medium}  low ${c.low}  info ${c.info}`);
    for (const n of r.notes) console.log(`   ${n}`);
    const byRule = {}; for (const x of r.findings) (byRule[`${x.sev} ${x.rule}`] ||= []).push(x);
    for (const [k, xs] of Object.entries(byRule).sort((a, b) => ORDER[a[0].split(' ')[0]] - ORDER[b[0].split(' ')[0]] || b[1].length - a[1].length)) {
      console.log(`   [${k}] x${xs.length}`); for (const x of xs.slice(0, argv.includes('--all') ? 999 : 3)) console.log(`      ${x.where}  ${x.msg}`);
    }
  }
  console.log(`\ntotal: high ${tot.high}, medium ${tot.medium}, low ${tot.low}, info ${tot.info}`);
  return tot.high > 0 ? 1 : 0;
}
if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main(process.argv.slice(2)));
