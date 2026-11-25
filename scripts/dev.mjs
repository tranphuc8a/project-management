import { spawn } from 'node:child_process';
import process from 'node:process';

const npmCli = process.env.npm_execpath;

if (!npmCli) {
  throw new Error('npm_execpath is missing; start the portal with `npm run dev`.');
}

const workspaces = ['@dwp/server', '@dwp/web'];
const children = [];
let stopping = false;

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

for (const workspace of workspaces) {
  const child = spawn(process.execPath, [npmCli, 'run', 'dev', '--workspace', workspace], {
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
