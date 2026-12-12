import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(root, rel), 'utf8');

function extractDcoJob() {
  const ci = read('.github/workflows/ci.yml');
  const start = ci.indexOf('\n  dco:\n');
  assert.ok(start >= 0, 'ci.yml defines the dco job');
  const rest = ci.slice(start + 1);
  const nextJob = rest.search(/\n {2}[a-z][a-z0-9-]*:\n/);
  const block = nextJob >= 0 ? rest.slice(0, nextJob) : rest;
  const lines = block.split('\n');
  const runAt = lines.findIndex(line => /^\s+run: \|$/.test(line));
  assert.ok(runAt >= 0, 'dco job has a multi-line bash run step');
  const indent = lines[runAt].match(/^\s*/)[0].length + 2;
  const script = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() && line.match(/^\s*/)[0].length < indent) break;
    script.push(line.slice(indent));
  }
  return { block, script: script.join('\n') };
}

function git(cwd, args, env = {}) {
  const res = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function withTempRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'wh135-dco-'));
  try {
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.name', 'Base User']);
    git(dir, ['config', 'user.email', 'base@example.com']);
    writeFileSync(join(dir, 'README.md'), 'init\n');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-q', '-s', '-m', 'chore: base commit']);
    const baseSha = git(dir, ['rev-parse', 'HEAD']);
    fn(dir, baseSha);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function addCommit(dir, { file = 'file.txt', content, message, name, email, signoff = false }) {
  writeFileSync(join(dir, file), content);
  git(dir, ['add', file]);
  const args = ['commit', '-q', ...(signoff ? ['-s'] : []), '-m', message];
  git(dir, args, {
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: email,
  });
  return git(dir, ['rev-parse', 'HEAD']);
}

function runDcoScript(dir, baseSha, headSha) {
  const { script } = extractDcoJob();
  return spawnSync('bash', ['-c', script], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, BASE_SHA: baseSha, HEAD_SHA: headSha },
  });
}

test('WH-135: ci.yml dco job runs on pull_request with pinned checkout, fetch-depth 0, and env-passed SHAs', () => {
  const { block, script } = extractDcoJob();
  assert.match(block, /^ {4}if: github\.event_name == 'pull_request'$/m);
  assert.match(block, /^ {4}runs-on: ubuntu-latest$/m);
  assert.match(block, /^ {4}timeout-minutes: 10$/m);
  assert.match(block, /uses: actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\.0\.1/);
  assert.match(block, /^\s+fetch-depth: 0$/m);
  assert.match(block, /^\s+persist-credentials: false$/m);
  assert.match(block, /^\s+BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}$/m);
  assert.match(block, /^\s+HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}$/m);
  assert.doesNotMatch(script, /\$\{\{/, 'run script never interpolates GitHub expressions directly');
});

test('WH-135: dco script fails on unsigned commit and names SHA, subject, and reason', () => {
  withTempRepo((dir, baseSha) => {
    const badSha = addCommit(dir, {
      content: 'unsigned\n',
      message: 'feat: unsigned change',
      name: 'Dev One',
      email: 'dev1@example.com',
      signoff: false,
    });
    const res = runDcoScript(dir, baseSha, badSha);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, new RegExp(badSha));
    assert.match(res.stderr, /feat: unsigned change/);
    assert.match(res.stderr, /missing Signed-off-by/i);
  });
});

test('WH-135: dco script fails on mismatched Signed-off-by email or name and names SHA, subject, and reason', () => {
  withTempRepo((dir, baseSha) => {
    const wrongEmailSha = addCommit(dir, {
      file: 'a.txt',
      content: 'wrong email\n',
      message: 'fix: wrong signoff email\n\nSigned-off-by: Dev One <other@example.com>',
      name: 'Dev One',
      email: 'dev1@example.com',
    });
    const wrongNameSha = addCommit(dir, {
      file: 'b.txt',
      content: 'wrong name\n',
      message: 'fix: wrong signoff name\n\nSigned-off-by: Someone Else <dev1@example.com>',
      name: 'Dev One',
      email: 'dev1@example.com',
    });
    const res = runDcoScript(dir, baseSha, wrongNameSha);
    assert.notEqual(res.status, 0);
    for (const [sha, subject] of [
      [wrongEmailSha, 'fix: wrong signoff email'],
      [wrongNameSha, 'fix: wrong signoff name'],
    ]) {
      assert.match(res.stderr, new RegExp(sha));
      assert.match(res.stderr, new RegExp(subject));
    }
    assert.match(res.stderr, /does not match commit author/i);
  });
});

test('WH-135: dco script passes for matching Signed-off-by and exempts Dependabot and GitHub bot commits', () => {
  withTempRepo((dir, baseSha) => {
    addCommit(dir, {
      file: 'signed.txt',
      content: 'ok\n',
      message: 'feat: signed commit',
      name: 'Dev+Tag [Test]',
      email: 'dev+tag@example.com',
      signoff: true,
    });
    addCommit(dir, {
      file: 'dep.txt',
      content: 'bump\n',
      message: 'chore(deps): bump foo',
      name: 'dependabot[bot]',
      email: '49699333+dependabot[bot]@users.noreply.github.com',
      signoff: false,
    });
    const headSha = addCommit(dir, {
      file: 'gh.txt',
      content: 'bot\n',
      message: 'chore: automated update',
      name: 'github-actions[bot]',
      email: '41898282+github-actions[bot]@users.noreply.github.com',
      signoff: false,
    });
    const res = runDcoScript(dir, baseSha, headSha);
    assert.equal(res.status, 0, res.stderr);
  });
});

test('WH-135: SECURITY.md, CODE_OF_CONDUCT.md, and SUPPORT.md use project@gurucold.in only', () => {
  for (const file of ['SECURITY.md', 'CODE_OF_CONDUCT.md', 'SUPPORT.md']) {
    const text = read(file);
    assert.match(text, /\bproject@gurucold\.in\b/, `${file} includes project@gurucold.in`);
    assert.doesNotMatch(text, /abhinavguru@gmail\.com/i, `${file} removes personal email`);
  }
  const support = read('SUPPORT.md');
  assert.match(support, /\[SECURITY\.md\]\(SECURITY\.md\)/);
  assert.match(support, /\[CODE_OF_CONDUCT\.md\]\(CODE_OF_CONDUCT\.md\)/);
});

test('WH-135: CONTRIBUTING.md explains DCO 1.1 sign-off and links gurucold backend', () => {
  const contributing = read('CONTRIBUTING.md');
  assert.match(contributing, /https:\/\/developercertificate\.org\//);
  assert.match(contributing, /git commit -s/);
  assert.match(contributing, /git rebase --signoff/);
  assert.match(contributing, /https:\/\/github\.com\/gurucold\/supabase-warehouse-template\//);
  assert.doesNotMatch(contributing, /github\.com\/abhiguru\//);
});

test('WH-135: package.json and non-exempt docs/workflows use gurucold and keep spec §6 exclusions', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.repository.url, 'https://github.com/gurucold/rn-warehouse-template.git');
  assert.equal(pkg.bugs.url, 'https://github.com/gurucold/rn-warehouse-template/issues');
  assert.equal(pkg.homepage, 'https://github.com/gurucold/rn-warehouse-template#readme');

  const tracked = spawnSync('git', ['ls-files', '*.md', '.github/workflows/*'], {
    cwd: root,
    encoding: 'utf8',
  }).stdout.split('\n').filter(Boolean);

  for (const file of tracked) {
    const lines = read(file).split('\n');
    lines.forEach((line, index) => {
      if (!/github\.com\/abhiguru\//i.test(line)) return;
      const isHistoricalReleaseRun =
        file === 'docs/RELEASE_CHECKLIST.md' &&
        /github\.com\/abhiguru\/(?:rn|supabase)-warehouse-template\/actions\/runs\/\d+/.test(line);
      assert.ok(isHistoricalReleaseRun, `unexpected github.com/abhiguru/ in ${file}:${index + 1}: ${line}`);
    });
  }

  // Spec §6 preserved items stay intact
  assert.match(read('.github/CODEOWNERS'), /^\* @abhiguru$/m);
  assert.match(read('docs/ATTRIBUTION_REVIEW.md'), /`abhiguru`/);
  assert.match(read('docs/HISTORY.md'), /abhiguru\/rn-warehouse-template-archive/);
  assert.match(read('LICENSE'), /Copyright \(c\) 2026 Abhinav Guru/);
});
