import { spawn, spawnSync } from 'node:child_process';
import process from 'node:process';

const npmCli = process.env.npm_execpath;

if (!npmCli) {
  throw new Error('npm_execpath is missing; start the portal with `npm run dev`.');
}

// `--prod` serves the optimised production bundle (built first) instead of Vite's on-demand dev
// modules: same API, same features, but screens open several times faster (docs/design/13-performance.md).
const production = process.argv.includes('--prod');
// [workspace, npm script]: `dev` reloads on change; `preview` serves the build from apps/web/dist.
const workspaces = [
  ['@dwp/server', 'dev'],
  ['@dwp/web', production ? 'preview' : 'dev'],
];
const children = [];
let stopping = false;

if (production) {
  console.log('[prod] Building the web bundle (apps/web/dist)...');
  const build = spawnSync(process.execPath, [npmCli, 'run', 'build', '--workspace', '@dwp/web'], {
    stdio: 'inherit',
    env: process.env,
  });
  if (build.status !== 0) {
    console.error('[prod] Web build failed; nothing was started.');
    process.exit(build.status ?? 1);
  }
}

function stopChildren(signal = 'SIGTERM') {
  if (stopping) {
    return;
  }

  stopping = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) {
      child.kill(signal);
    }
  }
}

for (const [workspace, script] of workspaces) {
  const child = spawn(process.execPath, [npmCli, 'run', script, '--workspace', workspace], {
    stdio: 'inherit',
    env: process.env,
  });
  children.push(child);

  child.on('error', (error) => {
    console.error(`Failed to start ${workspace}:`, error);
    process.exitCode = 1;
    stopChildren();
  });

  child.on('exit', (code) => {
    if (!stopping && code !== 0) {
      process.exitCode = code ?? 1;
      stopChildren();
    }
  });
}

process.once('SIGINT', () => stopChildren('SIGINT'));
process.once('SIGTERM', () => stopChildren('SIGTERM'));
