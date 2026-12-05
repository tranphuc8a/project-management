import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const npmCli = process.env.npm_execpath;

if (!npmCli) {
  throw new Error(
    'npm_execpath is missing; start the portal with `npm run start` (or `npm run dev`).',
  );
}

// Default = production: the optimised bundle (built when out of date) served by `vite preview`.
// Same API, same features, but screens open several times faster than on Vite's on-demand dev
// modules (docs/design/13-performance.md). `--dev` = Vite dev server with HMR, for development.
//   --dev       Vite dev server (HMR); never builds
//   --prod      production (the default, kept so older commands still work)
//   --rebuild   production, and always rebuild the bundle first
//   --no-open   accepted for compatibility: the portal never opens a browser by itself
const flags = new Set(process.argv.slice(2));
if (flags.has('--dev') && (flags.has('--prod') || flags.has('--rebuild'))) {
  console.error('[lỗi] --dev không dùng chung với --prod/--rebuild.');
  process.exit(2);
}
const production = !flags.has('--dev');
const forceBuild = flags.has('--rebuild');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const webDist = join(root, 'apps', 'web', 'dist', 'index.html');
// What goes into the web bundle: its own sources and config, the shared contracts, the lockfile.
const webInputs = [
  join(root, 'apps', 'web', 'src'),
  join(root, 'apps', 'web', 'public'),
  join(root, 'apps', 'web', 'index.html'),
  join(root, 'apps', 'web', 'vite.config.ts'),
  join(root, 'apps', 'web', 'tsconfig.json'),
  join(root, 'apps', 'web', 'package.json'),
  join(root, 'packages', 'contracts', 'src'),
  join(root, 'packages', 'contracts', 'package.json'),
  join(root, 'package-lock.json'),
];

/** Newest modification time (ms) of a file or of everything below a folder; 0 if missing. */
function newestMtime(path) {
  if (!existsSync(path)) return 0;
  const info = statSync(path);
  if (!info.isDirectory()) return info.mtimeMs;
  let newest = info.mtimeMs;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    newest = Math.max(newest, newestMtime(join(path, entry.name)));
  }
  return newest;
}

/** Why the bundle must be built, or `null` when apps/web/dist is up to date. */
function buildReason() {
  if (forceBuild) return 'có cờ --rebuild';
  if (!existsSync(webDist)) return 'chưa có apps/web/dist';
  const builtAt = statSync(webDist).mtimeMs;
  const newest = Math.max(...webInputs.map(newestMtime));
  return newest > builtAt ? 'nguồn web mới hơn bản build' : null;
}

const webPort = process.env.DWP_WEB_PORT ?? '5180';
const apiPort = process.env.DWP_PORT ?? '7800';

// [workspace, npm script]: `dev` reloads on change; `preview` serves the build from apps/web/dist.
const workspaces = [
  ['@dwp/server', 'dev'],
  ['@dwp/web', production ? 'preview' : 'dev'],
];
const children = [];
let stopping = false;

if (production) {
  const reason = buildReason();
  if (reason) {
    console.log(
      `[prod] Đang build bản production (${reason}); lần sau bỏ qua nếu nguồn không đổi...`,
    );
    const build = spawnSync(process.execPath, [npmCli, 'run', 'build', '--workspace', '@dwp/web'], {
      stdio: 'inherit',
      env: process.env,
    });
    if (build.status !== 0) {
      console.error(
        '[prod] Build web thất bại; chưa khởi động gì. Chạy `./start.sh --dev` để dùng bản dev.',
      );
      process.exit(build.status ?? 1);
    }
  } else {
    console.log(
      '[prod] Bản build còn mới (apps/web/dist) — bỏ qua bước build. Ép build lại: --rebuild.',
    );
  }
  console.log(
    `[prod] Phục vụ bản production tại http://127.0.0.1:${webPort}/ (API ${apiPort}). Muốn HMR: ./start.sh --dev`,
  );
} else {
  console.log(
    `[dev] Vite dev server (HMR) tại http://127.0.0.1:${webPort}/ (API ${apiPort}). Bản nhanh hơn: ./start.sh`,
  );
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
