import { homedir } from 'node:os';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

const POSIX_SYSTEM_DIRECTORIES = [
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/bin',
  '/sbin',
  '/lib',
  '/lib32',
  '/lib64',
  '/libx32',
  '/usr',
  '/run',
  '/var/lib',
  '/var/log',
  '/var/run',
  '/var/spool',
  '/var/cache',
  '/System',
  '/Library',
  '/private/etc',
];

/** Credential stores under the home directory. */
const HOME_SECRET_DIRECTORIES = ['.ssh', '.gnupg', '.aws', '.kube', '.docker', '.config/gcloud'];

function windowsSystemDirectories(): string[] {
  return [
    process.env.SystemRoot,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramData,
  ].filter((value): value is string => value !== undefined && value.length > 0);
}

export interface PathCheckOptions {
  /** Extra folders (and everything below them) that are off limits, e.g. the portal data directory. */
  deniedPaths?: readonly string[];
  /** The home directory itself is fine (as the parent of a clone), unlike as a repository. */
  allowHome?: boolean;
}

/**
 * Why `path` (already `realpath`-ed, absolute) must not be registered or cloned into, or `null`.
 * The portal runs git against registered folders, so the filesystem root, the home directory
 * itself, system directories, credential stores and the portal's own data are refused.
 */
export function findForbiddenPathReason(
  path: string,
  options: PathCheckOptions = {},
): string | null {
  const target = resolve(path);
  if (parse(target).root === target) return 'the filesystem root';

  const home = resolve(homedir());
  if (options.allowHome !== true && target === home) return 'the home directory itself';

  const system =
    process.platform === 'win32' ? windowsSystemDirectories() : POSIX_SYSTEM_DIRECTORIES;
  for (const directory of system) {
    if (isInside(resolve(directory), target)) return 'a system directory';
  }
  for (const directory of HOME_SECRET_DIRECTORIES) {
    if (isInside(join(home, directory), target)) return 'a credential store';
  }
  for (const denied of options.deniedPaths ?? []) {
    if (isInside(resolve(denied), target)) return 'the portal data directory';
  }
  return null;
}
