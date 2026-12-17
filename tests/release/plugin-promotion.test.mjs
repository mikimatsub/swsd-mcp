import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deploymentBranch, promote, verifyWorkflow,
  writePromotionOutputs } from '../../scripts/promote-workspace-plugin.mjs';

// Relevant fields captured from the canonical repository's REST workflow-runs
// and jobs endpoints on 2026-11-15. Cases below vary documented states only.
const observedRuns = {
  'ci.yml': { id: 43790440723, head_sha: 'f8795971b4e35d7115fb9163c179a3841e85dd8a',
    head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success' },
  'security.yml': { id: 43790440799, head_sha: 'f8795971b4e35d7115fb9163c179a3841e85dd8a',
    head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success' },
};
const observedJobs = {
  'ci.yml': [
    { name: 'Windows plugin checks', status: 'completed', conclusion: 'success' },
    { name: 'Lint, typecheck, test (Node 26)', status: 'completed', conclusion: 'success' },
    { name: 'Build docs site', status: 'completed', conclusion: 'success' },
    { name: 'Lint, typecheck, test (Node 24)', status: 'completed', conclusion: 'success' },
    { name: 'Build + smoke Docker image', status: 'completed', conclusion: 'success' },
    { name: 'Publish image to ghcr.io', status: 'completed', conclusion: 'success' },
  ],
  'security.yml': [
    { name: 'CodeQL (JavaScript/TypeScript)', status: 'completed', conclusion: 'success' },
    { name: 'Secret scan (gitleaks)', status: 'completed', conclusion: 'success' },
    { name: 'OSV-Scanner (dependencies) / osv-scan', status: 'completed', conclusion: 'success' },
  ],
};
const sha = observedRuns['ci.yml'].head_sha;
const previous = 'b'.repeat(40);
const release = 'c'.repeat(40);
const pluginTree = 'd'.repeat(40);
const marketplaceBlob = 'e'.repeat(40);

function fixture() {
  return {
    root: { version: '3.4.1' }, plugin: { version: '3.4.1' },
    recipe: { version: '3.4.1', dependencies: { 'swsd-mcp': '3.4.1' } },
    lock: { packages: {
      '': { dependencies: { 'swsd-mcp': '3.4.1' } },
      'node_modules/swsd-mcp': { version: '3.4.1', integrity: 'sha512-fixture',
        resolved: 'https://registry.npmjs.org/swsd-mcp/-/swsd-mcp-3.4.1.tgz' },
    } },
    common: "$script:SwsdPackageVersion = '3.4.1'\n$script:SwsdClientVersion = '3.4.1'",
    mcp: 'swsd-mcp/client/3.4.1/Start-Swsd.ps1',
    registry: { 'dist-tags': { latest: '3.4.1' },
      versions: { '3.4.1': { version: '3.4.1', gitHead: release, dist: { integrity: 'sha512-fixture' } } } },
  };
}

function harness({ samePlugin = false, marketplaceChanged = false, diverged = false, advanced = false,
  pluginDiff = 'plugins/swsd/scripts/Common.ps1', notesMatch = true,
  mainRace = false, deploymentRace = false, unconfirmedWrite = false, apiFailure = false,
  npmFailure = false, deployedVersion = '3.4.0', releaseNotAncestor = false,
  workflowResponses = {}, jobResponses = {}, readError } = {}) {
  const f = fixture();
  const writes = [];
  let deployment = previous;
  let mainReads = 0;
  let deploymentReads = 0;
  const api = async (path, options) => {
    if (apiFailure) throw new Error('GitHub unavailable');
    if (path === '/git/ref/heads/main') {
      mainReads++;
      return { object: { sha: advanced || (mainRace && mainReads > 1) ? previous : sha } };
    }
    if (path === '/git/ref/heads/' + deploymentBranch) {
      deploymentReads++;
      return { object: { sha: deploymentRace && deploymentReads > 1 ? release : deployment } };
    }
    if (path.startsWith('/actions/workflows/')) {
      const workflow = path.includes('security.yml') ? 'security.yml' : 'ci.yml';
      return Object.hasOwn(workflowResponses, workflow) ? workflowResponses[workflow]
        : { workflow_runs: [{ ...observedRuns[workflow] }] };
    }
    if (path.startsWith('/actions/runs/')) {
      const workflow = path.includes('/' + observedRuns['ci.yml'].id + '/') ? 'ci.yml' : 'security.yml';
      return Object.hasOwn(jobResponses, workflow) ? jobResponses[workflow]
        : { jobs: observedJobs[workflow].map(job => ({ ...job })) };
    }
    if (options?.method === 'PATCH') {
      assert.equal(path, '/git/refs/heads/' + deploymentBranch);
      writes.push(options);
      if (!unconfirmedWrite) deployment = options.body.sha;
      return { object: { sha: options.body.sha } };
    }
    throw new Error('Unexpected API path: ' + path);
  };
  const git = (...args) => {
    if (args[0] === 'diff') {
      assert.deepEqual(args, ['diff', '--name-only', previous, sha, '--', 'plugins/swsd']);
      return pluginDiff;
    }
    if (args[0] === 'show') return JSON.stringify({ version: deployedVersion });
    if (args[0] === 'merge-base') return diverged ? release
      : releaseNotAncestor && args[1] === release ? previous : args[1];
    if (args[1] === 'HEAD') return sha;
    if (args[1] === 'refs/tags/v3.4.1^{commit}') return release;
    if (args[1] === sha + ':plugins/swsd') return pluginTree;
    if (args[1] === previous + ':plugins/swsd') return samePlugin ? pluginTree : previous;
    if (args[1] === sha + ':.agents/plugins/marketplace.json') return marketplaceBlob;
    if (args[1] === previous + ':.agents/plugins/marketplace.json') return marketplaceChanged ? previous : marketplaceBlob;
    throw new Error('Unexpected git invocation: ' + args.join(' '));
  };
  const files = {
    'package.json': f.root, 'plugins/swsd/.codex-plugin/plugin.json': f.plugin,
    'plugins/swsd/runtime/package.json': f.recipe, 'plugins/swsd/runtime/package-lock.json': f.lock,
  };
  const read = path => {
    if (path === 'CHANGELOG.md' || path === 'plugins/swsd/assets/CHANGELOG.md') {
      return readFileSync(new URL('../../' + path, import.meta.url), 'utf8') +
        (!notesMatch && path === 'CHANGELOG.md' ? 'changed' : '');
    }
    if (readError && path === 'package.json') throw readError;
    if (path === 'plugins/swsd/scripts/Common.ps1') return f.common;
    if (path === 'plugins/swsd/.mcp.json') return f.mcp;
    assert.ok(Object.hasOwn(files, path), 'Unexpected file read: ' + path);
    return JSON.stringify(files[path]);
  };
  return { writes, fixture: f, input: { api, git, read, npmRegistry: async () => {
    if (npmFailure) throw new Error('npm unavailable');
    return f.registry;
  } } };
}

test('published and verified candidate is eligible in check mode without writing', async () => {
  const h = harness();
  assert.deepEqual(await promote(h.input), { status: 'eligible', sha, version: '3.4.1' });
  assert.equal(h.writes.length, 0);
});
test('promotion writes only the exact checked commit, fast-forward only, and verifies afterward', async () => {
  const h = harness();
  assert.deepEqual(await promote({ ...h.input, apply: true }), { status: 'promoted', sha, version: '3.4.1' });
  assert.deepEqual(h.writes, [{ method: 'PATCH', body: { sha, force: false } }]);
});
test('unchanged plugin and marketplace never write', async () => {
  const h = harness({ samePlugin: true, deployedVersion: '3.4.1' });
  assert.equal((await promote({ ...h.input, apply: true })).status, 'unchanged');
  assert.equal(h.writes.length, 0);
});
test('marketplace-only changes can promote with the deployed client version', async () => {
  const h = harness({ samePlugin: true, marketplaceChanged: true, deployedVersion: '3.4.1' });
  assert.equal((await promote({ ...h.input, apply: true })).status, 'promoted');
  assert.deepEqual(h.writes, [{ method: 'PATCH', body: { sha, force: false } }]);
});
for (const apply of [false, true]) {
  test((apply ? 'apply' : 'check') + ' fails closed when release metadata cannot be read', async () => {
    const h = harness({ readError: Object.assign(new Error('missing'), { code: 'ENOENT' }) });
    await assert.rejects(promote({ ...h.input, apply }));
    assert.equal(h.writes.length, 0);
  });
}
test('stale candidate waits without writing', async () => {
  const h = harness({ advanced: true });
  assert.equal((await promote({ ...h.input, apply: true })).status, 'waiting');
  assert.equal(h.writes.length, 0);
});
for (const [option, error] of [
  ['diverged', /refusing a non-fast-forward update/],
  ['mainRace', /A branch changed during verification/],
  ['deploymentRace', /A branch changed during verification/],
  ['apiFailure', /GitHub unavailable/],
  ['releaseNotAncestor', /Release tag is not an ancestor/],
]) {
  test(option + ' fails closed without a write', async () => {
    const h = harness({ [option]: true });
    await assert.rejects(promote({ ...h.input, apply: true }), error);
    assert.equal(h.writes.length, 0);
  });
}

const notesOnly = { deployedVersion: '3.4.1', pluginDiff: 'plugins/swsd/assets/CHANGELOG.md' };
for (const apply of [false, true]) {
  test('a mirrored server changelog waits for a plugin release without writing, apply=' + apply, async () => {
    const h = harness(notesOnly);
    assert.equal((await promote({ ...h.input, apply })).status, 'waiting');
    assert.equal(h.writes.length, 0);
  });
}
for (const [change, options] of [
  ['different notes', { notesMatch: false }],
  ['marketplace change', { marketplaceChanged: true }],
  ['another plugin file', { pluginDiff: notesOnly.pluginDiff + '\nplugins/swsd/scripts/Common.ps1' }],
]) {
  test('changelog with ' + change + ' still requires a client bump', async () => {
    const h = harness({ ...notesOnly, ...options });
    await assert.rejects(promote({ ...h.input, apply: true }), /higher client version/);
    assert.equal(h.writes.length, 0);
  });
}
for (const deployedVersion of ['3.4.1', '3.5.0']) {
  test('changed plugin rejects deployed client version ' + deployedVersion + ' without writing', async () => {
    const h = harness({ deployedVersion });
    await assert.rejects(promote({ ...h.input, apply: true }), /Changed plugin files require a higher client version/);
    assert.equal(h.writes.length, 0);
  });
}

test('an unconfirmed write fails promotion even if GitHub acknowledged the PATCH', async () => {
  const h = harness({ unconfirmedWrite: true });
  await assert.rejects(promote({ ...h.input, apply: true }), /Promotion write was not confirmed/);
  assert.deepEqual(h.writes, [{ method: 'PATCH', body: { sha, force: false } }]);
});
for (const conclusion of ['failure', 'cancelled', 'skipped', null]) {
  test('newest workflow ' + conclusion + ' blocks older success', async () => {
    const runs = [{ ...observedRuns['ci.yml'] }, { ...observedRuns['ci.yml'],
      id: observedRuns['ci.yml'].id + 1, conclusion }];
    await assert.rejects(verifyWorkflow(async () => ({ workflow_runs: runs }), 'ci.yml', sha));
  });
}
test('a successful PR run cannot authorize main deployment', async () => {
  const result = await verifyWorkflow(async () => ({ workflow_runs: [{ ...observedRuns['ci.yml'],
    event: 'pull_request' }] }), 'ci.yml', sha);
  assert.equal(result.status, 'waiting');
});
test('skipped required job fails despite aggregate success', async () => {
  const h = harness();
  const api = async path => path.startsWith('/actions/runs/')
    ? { jobs: observedJobs['ci.yml'].map(job => ({ ...job, conclusion: job.name === 'Windows plugin checks' ? 'skipped' : 'success' })) }
    : h.input.api(path);
  await assert.rejects(verifyWorkflow(api, 'ci.yml', sha));
});

for (const apply of [false, true]) {
  const mode = apply ? 'apply' : 'check';
  for (const workflow of ['ci.yml', 'security.yml']) {
    for (const state of ['missing', 'queued', 'in_progress', 'requested', 'waiting', 'pending']) {
      test(mode + ' waits for ' + workflow + ' ' + state + ' without falling back or writing', async () => {
        const runs = state === 'missing' ? [] : [{ ...observedRuns[workflow] },
          { ...observedRuns[workflow], id: observedRuns[workflow].id + 1, status: state, conclusion: null }];
        const h = harness({ workflowResponses: { [workflow]: { workflow_runs: runs } } });

        const result = await promote({ ...h.input, apply });

        assert.equal(result.status, 'waiting');
        assert.match(result.reason, new RegExp('Awaiting ' + workflow));
        assert.match(result.reason, /exact main commit/);
        assert.equal(h.writes.length, 0);
      });
    }
    for (const conclusion of ['failure', 'cancelled', 'skipped', null]) {
      test(mode + ' rejects latest completed ' + workflow + ' ' + conclusion + ' despite older success', async () => {
        const h = harness({ workflowResponses: { [workflow]: { workflow_runs: [
          { ...observedRuns[workflow] }, { ...observedRuns[workflow], id: observedRuns[workflow].id + 1, conclusion },
        ] } } });
        await assert.rejects(promote({ ...h.input, apply }));
        assert.equal(h.writes.length, 0);
      });
    }
  }

  for (const [name, change] of [
    ['another commit', { head_sha: previous }],
    ['another branch', { head_branch: 'untrusted-branch' }],
    ['PR event', { event: 'pull_request' }],
    ['manual event', { event: 'workflow_dispatch' }],
  ]) {
    test(mode + ' waits when only a green run for ' + name + ' exists', async () => {
      const h = harness({ workflowResponses: { 'ci.yml': { workflow_runs: [
        { ...observedRuns['ci.yml'], ...change },
      ] } } });
      assert.equal((await promote({ ...h.input, apply })).status, 'waiting');
      assert.equal(h.writes.length, 0);
    });
  }

  for (const failedWorkflow of ['ci.yml', 'security.yml']) {
    test(mode + ' does not hide failed ' + failedWorkflow + ' while the other workflow is pending', async () => {
      const pendingWorkflow = failedWorkflow === 'ci.yml' ? 'security.yml' : 'ci.yml';
      const h = harness({ workflowResponses: {
        [failedWorkflow]: { workflow_runs: [{ ...observedRuns[failedWorkflow], conclusion: 'failure' }] },
        [pendingWorkflow]: { workflow_runs: [{ ...observedRuns[pendingWorkflow], status: 'in_progress', conclusion: null }] },
      } });
      await assert.rejects(promote({ ...h.input, apply }));
      assert.equal(h.writes.length, 0);
    });
  }

  test(mode + ' fails closed on an npm outage', async () => {
    const h = harness({ npmFailure: true });
    await assert.rejects(promote({ ...h.input, apply }), /npm unavailable/);
    assert.equal(h.writes.length, 0);
  });

  for (const [name, change, error] of [
    ['runtime range', f => { f.recipe.dependencies['swsd-mcp'] = '^3.4.1'; }, /Invalid runtime pin/],
    ['runtime prerelease', f => { f.recipe.dependencies['swsd-mcp'] = '3.4.1-rc.1'; }, /Invalid runtime pin/],
    ['root version mismatch', f => { f.root.version = '3.4.2'; }, /Root and recipe must match/],
    ['recipe version mismatch', f => { f.recipe.version = '3.4.0'; }, /Root and recipe must match/],
    ['lockfile pin mismatch', f => { f.lock.packages[''].dependencies['swsd-mcp'] = '3.4.0'; },
      /Runtime lock does not match/],
    ['locked runtime mismatch', f => { f.lock.packages['node_modules/swsd-mcp'].version = '3.4.0'; },
      /Runtime lock does not match/],
    ['missing lock integrity', f => { delete f.lock.packages['node_modules/swsd-mcp'].integrity; },
      /Published runtime integrity does not match/],
    ['untrusted tarball URL', f => { f.lock.packages['node_modules/swsd-mcp'].resolved = 'https://example.com/a.tgz'; },
      /Published runtime integrity does not match/],
    ['integrity mismatch', f => { f.registry.versions['3.4.1'].dist.integrity = 'sha512-other'; },
      /Published runtime integrity does not match/],
    ['setup runtime mismatch', f => { f.common = f.common.replace("SwsdPackageVersion = '3.4.1'", "SwsdPackageVersion = '3.4.0'"); },
      /Setup runtime version does not match/],
    ['client manifest mismatch', f => { f.plugin.version = '3.4.2'; }, /Plugin client versions do not match/],
    ['setup client mismatch', f => { f.common = f.common.replace("SwsdClientVersion = '3.4.1'", "SwsdClientVersion = '3.4.2'"); },
      /Plugin client versions do not match/],
    ['launcher mismatch', f => { f.mcp = 'swsd-mcp/client/3.4.0/Start-Swsd.ps1'; }, /Plugin client versions do not match/],
    ['npm latest mismatch', f => { f.registry['dist-tags'].latest = '3.4.2'; }, /current published npm release/],
    ['unpublished package', f => { delete f.registry.versions['3.4.1']; }, /current published npm release/],
    ['npm gitHead mismatch', f => { f.registry.versions['3.4.1'].gitHead = previous; }, /immutable release tag/],
  ]) {
    test(mode + ' rejects ' + name + ' without writing', async () => {
      const h = harness();
      change(h.fixture);
      await assert.rejects(promote({ ...h.input, apply }), error);
      assert.equal(h.writes.length, 0);
    });
  }

  for (const [name, response] of [
    ['missing run list', {}], ['invalid run list', { workflow_runs: {} }],
    ['invalid run row', { workflow_runs: [{}] }],
    ['unknown state', { workflow_runs: [{ ...observedRuns['ci.yml'], status: 'unknown', conclusion: null }] }],
    ['nonterminal with a conclusion', { workflow_runs: [{ ...observedRuns['ci.yml'], status: 'queued' }] }],
  ]) {
    test(mode + ' rejects malformed workflow response: ' + name, async () => {
      const h = harness({ workflowResponses: { 'ci.yml': response } });
      await assert.rejects(promote({ ...h.input, apply }));
      assert.equal(h.writes.length, 0);
    });
  }

  for (const conclusion of ['failure', 'cancelled', 'skipped', null]) {
    test(mode + ' rejects required job ' + conclusion + ' despite aggregate workflow success', async () => {
      const h = harness({ jobResponses: { 'ci.yml': { jobs: observedJobs['ci.yml'].map(job =>
        job.name === 'Windows plugin checks' ? { ...job, conclusion } : { ...job }) } } });
      await assert.rejects(promote({ ...h.input, apply }));
      assert.equal(h.writes.length, 0);
    });
  }
  test(mode + ' rejects an incomplete required job despite its success conclusion', async () => {
    const h = harness({ jobResponses: { 'ci.yml': { jobs: observedJobs['ci.yml'].map(job =>
      job.name === 'Windows plugin checks' ? { ...job, status: 'in_progress' } : { ...job }) } } });
    await assert.rejects(promote({ ...h.input, apply }));
    assert.equal(h.writes.length, 0);
  });

  for (const [workflow, jobs] of Object.entries(observedJobs)) {
    for (const { name } of jobs) {
      test(mode + ' rejects missing ' + workflow + ' job ' + name, async () => {
        const h = harness({ jobResponses: { [workflow]: { jobs: jobs.filter(job => job.name !== name) } } });
        await assert.rejects(promote({ ...h.input, apply }), { message: workflow + ': missing or unsuccessful required job: ' + name });
        assert.equal(h.writes.length, 0);
      });
    }
  }
}

function outputFiles(t) {
  const directory = mkdtempSync(join(tmpdir(), 'swsd-promotion-output-'));
  const outputPath = join(directory, 'output');
  const summaryPath = join(directory, 'summary');
  t.after(() => {
    rmSync(outputPath, { force: true });
    rmSync(summaryPath, { force: true });
    rmdirSync(directory);
  });
  return { outputPath, summaryPath };
}

test('waiting for a workflow appends eligible=false and an explicit non-deployment summary', async t => {
  const h = harness({ workflowResponses: { 'ci.yml': { workflow_runs: [] } } });
  const result = await promote({ ...h.input, apply: true });
  const paths = outputFiles(t);
  writeFileSync(paths.outputPath, 'existing=true\n');
  writeFileSync(paths.summaryPath, '# Existing summary\n');

  writePromotionOutputs(result, paths);

  assert.equal(readFileSync(paths.outputPath, 'utf8'), 'existing=true\neligible=false\nstatus=waiting\n');
  const summary = readFileSync(paths.summaryPath, 'utf8');
  assert.ok(summary.startsWith('# Existing summary\n'));
  assert.ok(summary.includes(result.reason));
  assert.match(summary, /No deployment branch update was made/);
  assert.match(summary, /Workspace sync and delivery to a local desktop have not been verified/);
  assert.equal(h.writes.length, 0);
});

for (const [apply, status, details] of [
  [false, 'eligible', 'Runtime release and exact-commit CI and Security checks passed. This check did not update the deployment branch.'],
  [true, 'promoted', 'The deployment source branch advanced to the verified commit.'],
]) {
  test(status + ' output reports the verified result and branch outcome', async t => {
    const h = harness();
    const result = await promote({ ...h.input, apply });
    const paths = outputFiles(t);
    writePromotionOutputs(result, paths);
    assert.equal(readFileSync(paths.outputPath, 'utf8'), 'eligible=' + !apply + '\nstatus=' + status + '\n');
    assert.equal(readFileSync(paths.summaryPath, 'utf8'),
      '## Workspace plugin promotion\n\nStatus: **' + status + '**\n\n' + details + '\n\n' +
      'Workspace sync and delivery to a local desktop have not been verified.\n');
  });
}

test('unchanged output leaves eligible false and reports no branch update', t => {
  const paths = outputFiles(t);
  writePromotionOutputs({ status: 'unchanged', sha }, paths);
  assert.equal(readFileSync(paths.outputPath, 'utf8'), 'eligible=false\nstatus=unchanged\n');
  assert.match(readFileSync(paths.summaryPath, 'utf8'), /The deployment source branch was unchanged/);
  assert.match(readFileSync(paths.summaryPath, 'utf8'), /Workspace sync and delivery to a local desktop have not been verified/);
});
