import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';

export type SuggestedActionCategory = 'build' | 'run' | 'test';

export interface SuggestedProjectAction {
  id: string;
  category: SuggestedActionCategory;
  name: string;
  executable: string;
  args: string[];
  workingDirectory: string;
  useShell: false;
}

export interface SuggestedProjectModule {
  id: string;
  name: string;
  path: string;
  kind: string;
}

export interface ProjectDetection {
  status: 'ready' | 'unknown' | 'conflict' | 'duplicate';
  name: string;
  path: string;
  language: string | null;
  framework: string | null;
  actions: SuggestedProjectAction[];
  modules: SuggestedProjectModule[];
  warnings: string[];
}

export interface DetectProjectOptions {
  existingProjectPaths?: readonly string[];
  maxDepth?: number;
}

interface ManifestCandidate {
  directory: string;
  stack: string;
  language: string;
  framework: string | null;
  actions: SuggestedProjectAction[];
  name?: string;
}

interface DirectoryEntries {
  files: Set<string>;
  directories: string[];
}

const ignoredDirectories = new Set([
  '.git',
  '.hg',
  '.svn',
  '.dwp',
  'node_modules',
  'vendor',
  'target',
  'dist',
  'build',
  '.venv',
  'venv',
]);
const maxManifestBytes = 256 * 1024;
const defaultMaxDepth = 2;
const maximumDepth = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function relativeDirectory(root: string, directory: string): string {
  const path = relative(root, directory);
  return path.length === 0 ? '.' : path.split(sep).join('/');
}

function makeAction(
  category: SuggestedActionCategory,
  name: string,
  executable: string,
  args: string[],
  workingDirectory: string,
): SuggestedProjectAction {
  return {
    id: `${category}:${workingDirectory}`,
    category,
    name,
    executable,
    args,
    workingDirectory,
    useShell: false,
  };
}

function nodeActions(
  directory: string,
  files: Set<string>,
  packageJson: Record<string, unknown>,
): SuggestedProjectAction[] {
  const scripts = isRecord(packageJson.scripts) ? packageJson.scripts : {};
  const packageManager = files.has('pnpm-lock.yaml')
    ? 'pnpm'
    : files.has('yarn.lock')
      ? 'yarn'
      : files.has('bun.lockb') || files.has('bun.lock')
        ? 'bun'
        : 'npm';
  const runArgs = (script: string) => (packageManager === 'yarn' ? [script] : ['run', script]);
  const actions: SuggestedProjectAction[] = [];

  if (typeof scripts.build === 'string') {
    actions.push(makeAction('build', 'Build', packageManager, runArgs('build'), directory));
  }
  const runScript =
    typeof scripts.dev === 'string' ? 'dev' : typeof scripts.start === 'string' ? 'start' : null;
  if (runScript) {
    actions.push(makeAction('run', 'Run', packageManager, runArgs(runScript), directory));
  }
  if (typeof scripts.test === 'string') {
    actions.push(makeAction('test', 'Test', packageManager, runArgs('test'), directory));
  }
  return actions;
}

async function candidatesForDirectory(
  directory: string,
  entries: DirectoryEntries,
  warnings: string[],
): Promise<ManifestCandidate[]> {
  const candidates: ManifestCandidate[] = [];

  if (entries.files.has('package.json')) {
    const manifestPath = join(directory, 'package.json');
    const manifestStat = await stat(manifestPath);
    if (manifestStat.size > maxManifestBytes) {
      warnings.push(`Ignored oversized package manifest at ${manifestPath}.`);
    } else {
      const manifestText = await readFile(manifestPath, 'utf8');
      try {
        const packageJson: unknown = JSON.parse(manifestText);
        if (!isRecord(packageJson)) {
          warnings.push(`Ignored invalid package manifest at ${manifestPath}.`);
        } else {
          const dependencies = {
            ...(isRecord(packageJson.dependencies) ? packageJson.dependencies : {}),
            ...(isRecord(packageJson.devDependencies) ? packageJson.devDependencies : {}),
          };
          candidates.push({
            directory,
            stack: 'node',
            language: 'JavaScript',
            framework:
              'next' in dependencies
                ? 'Next.js'
                : 'react' in dependencies
                  ? 'React'
                  : 'vue' in dependencies
                    ? 'Vue'
                    : 'vite' in dependencies
                      ? 'Vite'
                      : null,
            actions: nodeActions(directory, entries.files, packageJson),
            ...(typeof packageJson.name === 'string' && packageJson.name.trim().length > 0
              ? { name: packageJson.name.trim() }
              : {}),
          });
        }
      } catch (error) {
        if (error instanceof SyntaxError) {
          warnings.push(`Ignored invalid package manifest at ${manifestPath}.`);
        } else {
          throw error;
        }
      }
    }
  }

  if (entries.files.has('go.mod')) {
    candidates.push({
      directory,
      stack: 'go',
      language: 'Go',
      framework: null,
      actions: [
        makeAction('build', 'Build', 'go', ['build', './...'], directory),
        makeAction('test', 'Test', 'go', ['test', './...'], directory),
      ],
    });
  }

  if (entries.files.has('Cargo.toml')) {
    candidates.push({
      directory,
      stack: 'rust',
      language: 'Rust',
      framework: null,
      actions: [
        makeAction('build', 'Build', 'cargo', ['build'], directory),
        makeAction('test', 'Test', 'cargo', ['test'], directory),
      ],
    });
  }

  if (entries.files.has('pom.xml')) {
    candidates.push({
      directory,
      stack: 'maven',
      language: 'Java',
      framework: null,
      actions: [
        makeAction('build', 'Build', 'mvn', ['package', '-DskipTests'], directory),
        makeAction('test', 'Test', 'mvn', ['test'], directory),
      ],
    });
  } else if (entries.files.has('build.gradle') || entries.files.has('build.gradle.kts')) {
    const executable = entries.files.has('gradlew') ? './gradlew' : 'gradle';
    candidates.push({
      directory,
      stack: 'gradle',
      language: 'Java',
      framework: null,
      actions: [
        makeAction('build', 'Build', executable, ['build'], directory),
        makeAction('test', 'Test', executable, ['test'], directory),
      ],
    });
  }

  const dotnetManifest =
    [...entries.files].find((file) => file.endsWith('.sln')) ??
    [...entries.files].find((file) => file.endsWith('.csproj'));
  if (dotnetManifest) {
    candidates.push({
      directory,
      stack: 'dotnet',
      language: 'C#',
      framework: null,
      actions: [
        makeAction('build', 'Build', 'dotnet', ['build', dotnetManifest], directory),
        makeAction('test', 'Test', 'dotnet', ['test', dotnetManifest], directory),
      ],
    });
  }

  if (entries.files.has('pyproject.toml') || entries.files.has('requirements.txt')) {
    candidates.push({
      directory,
      stack: 'python',
      language: 'Python',
      framework: null,
      actions: [makeAction('test', 'Test', 'python', ['-m', 'pytest'], directory)],
    });
  }

  const hasDockerManifest =
    entries.files.has('Dockerfile') ||
    entries.files.has('compose.yaml') ||
    entries.files.has('compose.yml') ||
    entries.files.has('docker-compose.yaml') ||
    entries.files.has('docker-compose.yml');
  if (hasDockerManifest && candidates.length === 0) {
    candidates.push({
      directory,
      stack: 'docker',
      language: 'Docker',
      framework: 'Docker',
      actions: entries.files.has('Dockerfile')
        ? [
            makeAction(
              'build',
              'Build image',
              'docker',
              ['build', '-t', basename(directory), '.'],
              directory,
            ),
          ]
        : [],
    });
  }

  return candidates;
}

async function collectCandidates(
  directory: string,
  depth: number,
  maxDepth: number,
  warnings: string[],
  candidates: ManifestCandidate[],
): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  const directoryEntries: DirectoryEntries = {
    files: new Set(
      entries
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort(),
    ),
    directories: entries
      .filter((entry) => entry.isDirectory() && !ignoredDirectories.has(entry.name))
      .map((entry) => entry.name)
      .sort(),
  };
  candidates.push(...(await candidatesForDirectory(directory, directoryEntries, warnings)));

  if (depth >= maxDepth) {
    return;
  }

  for (const child of directoryEntries.directories) {
    await collectCandidates(join(directory, child), depth + 1, maxDepth, warnings, candidates);
  }
}

async function canonicalizeKnownPath(path: string): Promise<string> {
  const absolutePath = resolve(path);
  try {
    return await realpath(absolutePath);
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error.code === 'ENOENT' || error.code === 'ENOTDIR')
    ) {
      return absolutePath;
    }
    throw error;
  }
}

function baseDetection(name: string, path: string): ProjectDetection {
  return {
    status: 'unknown',
    name,
    path,
    language: null,
    framework: null,
    actions: [],
    modules: [],
    warnings: [],
  };
}

export async function detectProject(
  projectPath: string,
  options: DetectProjectOptions = {},
): Promise<ProjectDetection> {
  const maxDepth = options.maxDepth ?? defaultMaxDepth;
  if (!Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > maximumDepth) {
    throw new RangeError(`maxDepth must be an integer between 0 and ${maximumDepth}.`);
  }

  const absolutePath = resolve(projectPath);
  const projectStat = await stat(absolutePath);
  if (!projectStat.isDirectory()) {
    throw new TypeError(`Project path must be a directory: ${absolutePath}`);
  }
  const canonicalPath = await realpath(absolutePath);
  const name = basename(canonicalPath);
  const detection = baseDetection(name, canonicalPath);
  const existingPaths = await Promise.all(
    (options.existingProjectPaths ?? []).map(canonicalizeKnownPath),
  );

  if (existingPaths.includes(canonicalPath)) {
    detection.status = 'duplicate';
    detection.warnings.push('This project path is already registered.');
    return detection;
  }

  const candidates: ManifestCandidate[] = [];
  await collectCandidates(canonicalPath, 0, maxDepth, detection.warnings, candidates);
  const rootCandidates = candidates.filter(({ directory }) => directory === canonicalPath);
  const primaryCandidates = rootCandidates.length > 0 ? rootCandidates : candidates;

  if (primaryCandidates.length === 0) {
    detection.warnings.push('No supported project manifest was found within the scan depth.');
    return detection;
  }

  const stacks = new Set(primaryCandidates.map(({ stack }) => stack));
  if (stacks.size > 1) {
    detection.status = 'conflict';
    detection.warnings.push(
      `Conflicting project manifests were found: ${[...stacks].sort().join(', ')}.`,
    );
    return detection;
  }

  const stack = primaryCandidates[0]?.stack;
  const matchingCandidates = candidates
    .filter((candidate) => candidate.stack === stack)
    .sort(
      (left, right) =>
        relativeDirectory(canonicalPath, left.directory).split('/').length -
        relativeDirectory(canonicalPath, right.directory).split('/').length,
    );
  const selected = matchingCandidates[0];
  if (!selected) {
    throw new Error('Project detection found a stack but could not select its manifest.');
  }

  detection.status = 'ready';
  detection.name = selected.name ?? name;
  detection.language = selected.language;
  detection.framework = selected.framework;
  detection.actions = selected.actions;
  detection.modules = matchingCandidates
    .filter(({ directory }) => directory !== canonicalPath)
    .map(({ directory, stack: moduleStack }) => {
      const path = relativeDirectory(canonicalPath, directory);
      return {
        id: `module:${path}`,
        name: basename(directory),
        path,
        kind: moduleStack,
      };
    });
  return detection;
}
