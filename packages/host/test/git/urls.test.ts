import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  batchModeSshCommand,
  classifyGitFailure,
  GitCommandError,
  GitRunner,
  gitEnvironment,
  GitInvalidUrlError,
  isSafeDirectoryName,
  parseGitRemoteUrl,
  ProgressParser,
  suggestDirectoryName,
} from '../../src';
import {
  attachBareRemote,
  commitFiles,
  createRepository,
  ISOLATED_GIT_ENV,
  removeTempDirectories,
  tempDirectory,
} from './fixture';

afterEach(removeTempDirectories);

describe('parseGitRemoteUrl', () => {
  it.each([
    ['https://github.com/org/repo.git', 'https', 'repo'],
    ['ssh://git@host.example:2222/org/my.repo.git', 'ssh', 'my.repo'],
    ['git@github.com:org/repo.git', 'scp', 'repo'],
    ['deploy@10.0.0.5:/srv/git/app', 'scp', 'app'],
    ['file:///srv/git/lib.git', 'file', 'lib'],
    ['/srv/git/tool.git', 'path', 'tool'],
  ])('accepts %s', (input, kind, name) => {
    const parsed = parseGitRemoteUrl(input);
    expect(parsed).toMatchObject({ kind, url: input, suggestedName: name });
  });

  it.each([
    '',
    '   ',
    '-oProxyCommand=evil',
    '--upload-pack=touch /tmp/x',
    'ext::sh -c touch% /tmp/x',
    'fd::17',
    'git+ext::x',
    'http://example.com/x.git',
    'git://example.com/x.git',
    'ftp://example.com/x.git',
    'javascript:alert(1)',
    'https://user:token@example.com/x.git',
    'https://ghp_token@example.com/x.git',
    'ssh://user:pw@example.com/x.git',
    'ssh://-oProxyCommand=evil@host/x',
    'ssh://-host/x',
    'https://-host/x',
    'file://remote.example/x',
    'relative/path.git',
    './repo',
    '../repo',
    'host:path',
    '-@host:path',
    'git@-host:path',
    'https://exa mple.com/x',
    'https://example.com/x\u0000.git',
    'git@host:a b',
  ])('rejects %j', (input) => {
    expect(() => parseGitRemoteUrl(input)).toThrow(GitInvalidUrlError);
  });

  it('masks credentials in the display form of a url that is later refused for them', () => {
    expect(() => parseGitRemoteUrl('https://user:hunter2@example.com/x.git')).toThrow(
      /credentials/,
    );
    try {
      parseGitRemoteUrl('https://user:hunter2@example.com/x.git');
    } catch (error) {
      expect((error as Error).message).not.toContain('hunter2');
    }
  });

  it('derives safe directory names', () => {
    expect(suggestDirectoryName('https://x/a/b/')).toBe('b');
    expect(suggestDirectoryName('')).toBe('repository');
    expect(suggestDirectoryName('/.hidden.git')).toBe('hidden');
    expect(isSafeDirectoryName('ok-name_1.2')).toBe(true);
    for (const bad of ['', '.', '..', '-x', 'a/b', 'a\\b', ' x', 'x.', 'a\nb']) {
      expect(isSafeDirectoryName(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('failure classification', () => {
  it.each([
    [
      'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
      'AUTH_FAILED',
    ],
    [
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      'AUTH_FAILED',
    ],
    [
      "remote: Invalid username or password.\nfatal: Authentication failed for 'https://x/'",
      'AUTH_FAILED',
    ],
    ['Host key verification failed.\nfatal: Could not read from remote repository.', 'AUTH_FAILED'],
    ["fatal: unable to access 'https://x/': The requested URL returned error: 403", 'AUTH_FAILED'],
    [
      'ssh: Could not resolve hostname nope.invalid: Name or service not known',
      'REMOTE_UNREACHABLE',
    ],
    ["fatal: unable to access 'https://x/': Could not resolve host: x", 'REMOTE_UNREACHABLE'],
    ["fatal: '/x/nope.git' does not appear to be a git repository", 'REMOTE_UNREACHABLE'],
    ['ssh: connect to host h port 22: Connection refused', 'REMOTE_UNREACHABLE'],
    ['fatal: refusing to merge unrelated histories', null],
    ['error: failed to push some refs (non-fast-forward)', null],
  ])('%j -> %s', (stderr, expected) => {
    expect(classifyGitFailure(stderr)).toBe(expected);
  });
});

describe('non-interactive environment', () => {
  it('never prompts and keeps the user ssh command, adding batch mode', () => {
    expect(batchModeSshCommand(undefined)).toBe('ssh -o BatchMode=yes -o ConnectTimeout=20');
    expect(batchModeSshCommand('ssh -i ~/.ssh/work')).toBe(
      'ssh -i ~/.ssh/work -o BatchMode=yes -o ConnectTimeout=20',
    );
    expect(batchModeSshCommand('ssh -o BatchMode=no -o ConnectTimeout=3')).toBe(
      'ssh -o BatchMode=no -o ConnectTimeout=3',
    );
    const env = gitEnvironment({ GIT_SSH_COMMAND: 'ssh -F /tmp/cfg' });
    expect(env).toMatchObject({
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
      SSH_ASKPASS_REQUIRE: 'never',
    });
    expect(env.GIT_SSH_COMMAND).toBe('ssh -F /tmp/cfg -o BatchMode=yes -o ConnectTimeout=20');
  });
});

describe('ProgressParser', () => {
  it('turns git progress output into reports', () => {
    const parser = new ProgressParser();
    expect(parser.feed("Cloning into 'x'...\nremote: Counting objects:  50% (5/10)\r")).toEqual([
      { phase: null, percent: null, message: "Cloning into 'x'..." },
      { phase: 'Counting objects', percent: 50, message: 'remote: Counting objects:  50% (5/10)' },
    ]);
    expect(parser.feed('Receiving objects: 1')).toEqual([]);
    expect(parser.feed('00% (10/10), done.\n')[0]).toMatchObject({
      phase: 'Receiving objects',
      percent: 100,
    });
  });
});

describe('GitRunner', () => {
  const runner = new GitRunner({ env: ISOLATED_GIT_ENV });

  it('inits an empty folder and clones a local repository with progress', async () => {
    const folder = await tempDirectory();
    expect(await runner.isRepositoryRoot(folder)).toBe(false);
    await runner.init({ directory: folder, initialBranch: 'trunk' });
    expect(await runner.isRepositoryRoot(folder)).toBe(true);
    expect(await runner.isValidBranchName('feature/x', folder)).toBe(true);
    expect(await runner.isValidBranchName('bad..name', folder)).toBe(false);
    expect(await runner.isValidBranchName('-x', folder)).toBe(false);

    const work = await createRepository();
    await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    const bare = await attachBareRemote(work);
    const parent = await tempDirectory();
    const messages: string[] = [];
    await runner.clone({
      url: bare,
      destination: join(parent, 'copy'),
      cwd: parent,
      onProgress: (progress) => messages.push(progress.message),
    });
    expect(await readdir(join(parent, 'copy'))).toContain('a.txt');
    expect(messages.length).toBeGreaterThan(0);
  });

  it('fails with GitCommandError and stops on abort', async () => {
    const parent = await tempDirectory();
    await expect(
      runner.clone({
        url: join(parent, 'missing.git'),
        destination: join(parent, 'x'),
        cwd: parent,
      }),
    ).rejects.toBeInstanceOf(GitCommandError);

    const script = join(parent, 'slow.sh');
    await writeFile(script, '#!/bin/sh\nsleep 30\n');
    await chmod(script, 0o755);
    await mkdir(join(parent, 'dest-parent'));
    const slow = new GitRunner({ env: { ...ISOLATED_GIT_ENV, GIT_SSH_COMMAND: script } });
    const controller = new AbortController();
    const started = Date.now();
    const pending = slow.clone({
      url: 'git@example.invalid:x/y.git',
      destination: join(parent, 'dest-parent', 'y'),
      cwd: parent,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 200);
    await expect(pending).rejects.toMatchObject({ exitCode: null });
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('times out a stuck command instead of hanging', async () => {
    const parent = await tempDirectory();
    const script = join(parent, 'hang.sh');
    await writeFile(script, '#!/bin/sh\nsleep 30\n');
    await chmod(script, 0o755);
    const hung = new GitRunner({ env: { ...ISOLATED_GIT_ENV, GIT_SSH_COMMAND: script } });
    await expect(
      hung.clone({
        url: 'git@example.invalid:x/y.git',
        destination: join(parent, 'y'),
        cwd: parent,
        timeoutMs: 400,
      }),
    ).rejects.toMatchObject({ timedOut: true });
  });
});
