/**
 * This public repo holds NO cloud identity, on any trigger. Cards vPrDDPM3 and
 * apuRwnX6.
 *
 * History, recorded so the shape stays refused:
 *
 * 1. `deploy.yml` had ONE `deploy_preview` job, `id-token: write` at WORKFLOW
 *    level, triggering on `pull_request`, authenticating to a deploy service
 *    account on the production Firebase project. It carried NO fork guard, and
 *    the provider and service account were hardcoded literals in `env:`, so the
 *    auth step needed no secret: the usual "fork PRs get no secrets" mitigation
 *    did not apply (card vPrDDPM3).
 * 2. The fix moved the deploy to `workflow_dispatch` behind a `verify-pr` gate.
 *    That closed the PR path, but the repo still held a standing credential
 *    path from a public repo into the production project.
 * 3. Card apuRwnX6 retired the preview rail and `deploy.yml` with it. PR
 *    previews now live only in the private app repo, which also owns the live
 *    deploy. Nothing here deploys, so nothing here needs an identity.
 *
 * What it reads, and nothing else: `.github/workflows/*.yml` / `*.yaml` in this
 * repo, as text with full-line comments dropped. It does not read composite
 * actions, reusable workflows called from another repo, or parsed YAML. A
 * `\x` / `\u` escape inside a double-quoted string is itself a violation; a word
 * split across lines by a double-quoted `\` continuation is not seen.
 *
 * This test FAILS CLOSED in both directions: a job it cannot classify is a
 * violation, AND it asserts its corpus is non-empty and that its parser can
 * still see a known WIF job (the RED fixture below). A regex guard whose parser
 * silently stops matching otherwise passes vacuously: worse than no guard,
 * because it occupies the slot.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  workflowFiles, load, jobsOf, jobIdToken, wfIdToken, usesCloudAuth, identityLines,
  triggersOf, workflowRunParents, workflowName, strip,
} from './lib/workflow-parse.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = workflowFiles(REPO);
const codeOf = Object.fromEntries(files.map((f) => [f, load(REPO, f)]));
const nameToFile = Object.fromEntries(
  files.map((f) => [workflowName(codeOf[f]), f]).filter(([n]) => n),
);

/** Transitive: a `workflow_run` hop off a PR-triggered workflow is still PR-reachable. */
const prReachable = (() => {
  const s = new Set(files.filter((f) => {
    const t = triggersOf(codeOf[f]);
    return t.includes('pull_request') || t.includes('pull_request_target');
  }));
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of files) {
      if (s.has(f)) continue;
      if (workflowRunParents(codeOf[f]).some((p) => s.has(nameToFile[p]))) { s.add(f); grew = true; }
    }
  }
  return s;
})();

/**
 * The pre-vPrDDPM3 shape: one job, workflow-level id-token, pull_request only,
 * no fork guard, provider and service account inline. Placeholder values; the
 * detection does not depend on them.
 */
const OLD = strip(`
name: Preview deploy (PRs)
on:
  pull_request:
    types: [opened, reopened, synchronize]
permissions:
  contents: read
  id-token: write
  pull-requests: write
jobs:
  deploy_preview:
    runs-on: ubuntu-latest
    steps:
      - uses: google-github-actions/auth@v2
        with:
          workload_identity_provider: projects/000000000000/locations/global/workloadIdentityPools/example-pool/providers/example
          service_account: example-deployer@example-project.iam.gserviceaccount.com
`);

/**
 * The retired shape (card apuRwnX6): dispatch-only, so the PR-reachability test
 * alone never saw it, but it still minted a production identity.
 */
const DISPATCH_ONLY = strip(`
name: Preview deploy (dispatch)
on:
  workflow_dispatch:
    inputs:
      pr_number:
        required: true
        type: string
permissions:
  contents: read
jobs:
  deploy_preview:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: google-github-actions/auth@v2
        with:
          workload_identity_provider: projects/000000000000/locations/global/workloadIdentityPools/example-pool/providers/example
          service_account: example-deployer@example-project.iam.gserviceaccount.com
`);

/** Every job in a workflow that requests an id-token, runs a cloud-auth action, or names an identity. */
function identityJobs(code) {
  return jobsOf(code)
    .filter((j) => jobIdToken(j, code) || usesCloudAuth(j) || identityLines(j).length > 0)
    .map((j) => j.name);
}

/** Joins backslash-continued shell lines, so a command is judged whole. */
const joinContinuations = (code) => code.replace(/\\\n\s*/g, ' ');

/**
 * Whole-file text rule, independent of YAML shape and indentation. Allow-list,
 * not deny-list: an `id-token` not valued `none`/`read` on the same line, any
 * same-line `permissions:` value other than `read-all` or `{}`, any `write-all`,
 * any cloud-auth action, and any `\x` / `\u` escape in a double-quoted string
 * (it can spell the words above).
 */
function identityGrants(code) {
  const found = [];
  for (const line of code.split('\n')) {
    const tokens = [...line.matchAll(/id-token/gi)].length;
    const harmless = [...line.matchAll(/id-token["']?[ \t]*:[ \t]*["']?(?:none|read)["']?(?=[ \t]*(?:[,}#]|$))/gi)].length;
    const scalar = /\bpermissions["']?[ \t]*:(.*)$/i.exec(line);
    const value = scalar ? scalar[1].replace(/(^|[ \t])#.*$/, '').trim() : '';
    if (
      tokens > harmless ||
      !['', 'read-all', '{}'].includes(value) ||
      /\bwrite-all\b/i.test(line) ||
      /"[^"]*\\[xuU][0-9a-fA-F]{2}/.test(line) ||
      /uses["']?[ \t]*:[ \t]*["']?(?:google-github-actions\/auth|aws-actions\/configure-aws-credentials|azure\/login)@/i.test(line)
    ) found.push(line.trim());
  }
  return found;
}

/** Lines that deploy to Firebase Hosting, by CLI or by the hosting-deploy action. */
function hostingDeploys(code) {
  return joinContinuations(code).split('\n')
    .filter((l) => /\bfirebase\b[^\n]*\b(deploy|hosting:channel:deploy)\b|uses:\s*["']?FirebaseExtended\/action-hosting-deploy@/.test(l))
    .map((l) => l.trim());
}

test('the workflow corpus is actually being read (no vacuous pass)', () => {
  assert.ok(files.length >= 2, `expected this repo's workflows, found ${files.length}`);
  assert.ok(files.includes('test.yml'), 'test.yml is missing from the corpus');
  assert.ok(prReachable.size >= 1, 'no PR-reachable workflow found — the trigger parser has stopped matching');
  for (const f of files) {
    assert.ok(jobsOf(codeOf[f]).length >= 1, `${f}: the job parser sees no jobs — it has stopped matching`);
  }
  // With no live WIF job left in the repo, the parser is anchored on the
  // fixtures: if it can no longer see THEM, every assertion below is
  // meaningless and must not read as a pass.
  assert.deepEqual(identityJobs(OLD), ['deploy_preview'], 'parser can no longer see the WIF job in the OLD fixture');
  assert.deepEqual(identityJobs(DISPATCH_ONLY), ['deploy_preview'], 'parser can no longer see the WIF job in the DISPATCH_ONLY fixture');
});

test('no workflow in this repo mints a cloud identity, on ANY trigger (card apuRwnX6)', () => {
  const violations = [];
  for (const f of files) {
    if (wfIdToken(codeOf[f])) violations.push(`${f}: workflow-level id-token`);
    for (const line of identityGrants(codeOf[f])) violations.push(`${f}: ${line}`);
    for (const name of identityJobs(codeOf[f])) {
      violations.push(`${f} · ${name}: holds id-token, runs a cloud-auth action, or names an identity`);
    }
  }
  assert.deepEqual(violations, [],
    `this public repo must hold no cloud identity — PR previews live in the private app repo:\n  ${violations.join('\n  ')}`);
});

test('no workflow in this repo deploys to Firebase Hosting (card apuRwnX6)', () => {
  const found = files.flatMap((f) => hostingDeploys(codeOf[f]).map((l) => `${f}: ${l}`));
  assert.deepEqual(found, [], `this repo deploys nothing — live and preview both ship from the private app repo:\n  ${found.join('\n  ')}`);
});

test('no pull_request-reachable job mints a cloud identity (09PBYCJY rule 2)', () => {
  // Subsumed by the any-trigger test above; kept so the PR-specific rule keeps
  // its own named failure if the any-trigger rule is ever relaxed.
  const violations = [];
  for (const f of files) {
    if (!prReachable.has(f)) continue;
    for (const job of jobsOf(codeOf[f])) {
      if (jobIdToken(job, codeOf[f]) || usesCloudAuth(job)) {
        violations.push(`${f} · ${job.name}: reachable from pull_request and holds id-token/cloud-auth`);
      }
    }
  }
  assert.deepEqual(violations, [], `09PBYCJY rule 2 violations:\n  ${violations.join('\n  ')}`);
});

test('test.yml is the identity-free PR lane, and runs this guard', () => {
  const code = codeOf['test.yml'];
  assert.ok(triggersOf(code).includes('pull_request'), 'it should still be the PR lane');
  assert.ok(!/^permissions:[\s\S]*?^ {2}id-token:/m.test(code),
    'workflow-level `id-token: write` appeared here — that would defeat the split');

  const guard = jobsOf(code).find((j) => j.name === 'wif-pr-reachability');
  assert.ok(guard, '`wif-pr-reachability` job is gone — pull_request would have no identity-free enforcement');
  assert.equal(jobIdToken(guard, code), false, '`wif-pr-reachability` must hold no id-token');
  assert.equal(usesCloudAuth(guard), false, '`wif-pr-reachability` must not authenticate');
  assert.match(guard.text, /node --test scripts\/wif-pr-reachability\.test\.mjs/,
    '`wif-pr-reachability` no longer runs this guard — nothing would enforce rule 2 on a PR');

  const unit = jobsOf(code).find((j) => j.name === 'unit');
  assert.ok(unit, '`unit` job (the real Chromium test suite) is gone');
  assert.equal(jobIdToken(unit, code), false, '`unit` must hold no id-token');
});

/**
 * Bounce finding — G3 trap: `firebase hosting:channel:deploy` without
 * `--no-authorized-domains` PATCHes the project's Identity Platform
 * `authorizedDomains` on every deploy (QR5Q8Hyk / training-console#18 and
 * opsagents-ilcf-medinfo#9 closed the same class). Joins backslash-continued
 * shell lines first so the flag can land on a later line. Kept as a second
 * line of defence in case a channel deploy is ever re-added here.
 */
function authDomainSyncs(code) {
  const found = [];
  for (const line of joinContinuations(code).split('\n')) {
    if (/hosting:channel:(deploy|create|delete)\b/.test(line) && !/--no-authorized-domains\b/.test(line)) {
      found.push(line.trim());
    }
    if (/identitytoolkit|authorizedDomains/i.test(line)) found.push(line.trim());
  }
  return found;
}

for (const f of files) {
  test(`${f}: no channel deploy syncs Firebase Auth authorizedDomains`, () => {
    assert.deepEqual(authDomainSyncs(codeOf[f]), []);
  });
}

test('CONTROL: authDomainSyncs sees the flag across a line continuation, and reds a bare UpdateConfig call', () => {
  assert.deepEqual(
    authDomainSyncs('      run: |\n        firebase hosting:channel:deploy x \\\n          --expires 7d \\\n          --no-authorized-domains\n'),
    [],
  );
  assert.equal(
    authDomainSyncs('      run: curl -X PATCH "https://identitytoolkit.googleapis.com/admin/v2/projects/p/config?updateMask=authorizedDomains"\n').length,
    1,
  );
});

test('RED-FIRST: a channel deploy missing --no-authorized-domains is a violation', () => {
  const missing = 'firebase hosting:channel:deploy "$CHANNEL" --project example-project --expires 7d --non-interactive --json > preview.json';
  assert.equal(authDomainSyncs(missing).length, 1, 'fixture must trip the guard — this is the exact pre-fix line');
});

test('RED-FIRST: hostingDeploys reds a channel deploy, a live deploy and the hosting action, and passes plain prose', () => {
  assert.equal(hostingDeploys('        run: |\n          firebase hosting:channel:deploy "$CHANNEL" \\\n            --project p --expires 7d\n').length, 1);
  assert.equal(hostingDeploys('        run: npx firebase-tools@13 deploy --only hosting --project p\n').length, 1,
    'the npx form of the CLI must red too');
  assert.equal(hostingDeploys('        run: firebase deploy --only hosting --project p\n').length, 1);
  assert.equal(hostingDeploys('      - uses: FirebaseExtended/action-hosting-deploy@v0\n').length, 1);
  assert.equal(hostingDeploys('        run: echo "tests passed"\n').length, 0);
});

/** Each id-token grant form the reviews of kaflon#37 slipped past the block-form parser. */
const GRANT_FORMS = {
  'flow mapping': ['permissions: { id-token: write }'],
  'blank line inside the block': ['permissions:', '  contents: read', '', '  id-token: write'],
  'quoted value': ['permissions:', '  id-token: "write"'],
  'quoted key': ['permissions:', "  'id-token': write"],
  'value on the next line': ['permissions:', '  id-token:', '    write'],
  'write-all with a trailing comment': ['permissions: write-all # temporary'],
  'write-all on the next line': ['permissions:', '  write-all'],
  'escaped key': ['permissions:', '  "id\\x2dtoken": write'],
  'escaped write-all on the next line': ['permissions:', '  "write\\u002dall"'],
};

for (const [form, lines] of Object.entries(GRANT_FORMS)) {
  const steps = '    runs-on: x\n    steps:\n      - run: echo hi\n';
  const atWorkflow = `on: workflow_dispatch\n${lines.join('\n')}\njobs:\n  a:\n${steps}`;
  const atJob = `on: workflow_dispatch\njobs:\n  a:\n${lines.map((l) => (l ? `    ${l}` : l)).join('\n')}\n${steps}`;
  for (const [level, fixture] of [['workflow', atWorkflow], ['job', atJob]]) {
    test(`RED-FIRST: ${form} at ${level} level is a violation`, () => {
      assert.ok(identityGrants(strip(fixture)).length >= 1, fixture);
    });
  }
}

test('RED-FIRST: a quoted cloud-auth action is a violation', () => {
  assert.equal(identityGrants("      - uses: 'google-github-actions/auth@v2'\n").length, 1);
});

test('CONTROL: read-only grants pass the whole-file rule', () => {
  assert.deepEqual(identityGrants(strip([
    'permissions: read-all',
    'permissions: {}',
    'permissions: # least privilege',
    '  contents: read',
    '  id-token: none',
    "  'id-token': 'read'",
    '# id-token: write in a full-line comment',
  ].join('\n'))), []);
});

test('RED-FIRST: the pre-vPrDDPM3 shape is detected as a violation', () => {
  assert.ok(triggersOf(OLD).includes('pull_request'), 'fixture must be PR-triggered');
  const deploy = jobsOf(OLD).find((j) => j.name === 'deploy_preview');
  assert.equal(jobIdToken(deploy, OLD), true, 'fixture: deploy_preview inherits the workflow-level id-token — the defect');
  assert.equal(usesCloudAuth(deploy), true, 'fixture: deploy_preview authenticates');
  // And the detail that made this repo the sharp case: no secret was needed.
  assert.ok(!/secrets\./.test(deploy.text),
    'fixture: the provider and SA were inline, so the no-secrets-on-forks mitigation did not apply');
});

test('RED-FIRST: the retired dispatch-only shape is caught by the any-trigger guard, not by the PR guard', () => {
  const t = triggersOf(DISPATCH_ONLY);
  assert.deepEqual(t, ['workflow_dispatch'], 'fixture must be dispatch-only');
  assert.ok(!t.includes('pull_request'), 'so the PR-reachability rule alone would never see it');
  assert.deepEqual(identityJobs(DISPATCH_ONLY), ['deploy_preview'],
    'the any-trigger guard must red the shape this card retired');
});
