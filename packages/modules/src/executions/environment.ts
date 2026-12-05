/** Names (case-insensitive) of host environment variables that child processes may inherit. */
export function allowedChildEnvironment(): Record<string, string> {
  const allowedNames = new Set([
    'appdata',
    'cargo_home',
    'comspec',
    'dotnet_root',
    'gopath',
    'home',
    'java_home',
    'lang',
    'lc_all',
    'localappdata',
    'logname',
    'pathext',
    'path',
    'shell',
    'systemroot',
    'temp',
    'tmp',
    'tmpdir',
    'user',
    'userprofile',
  ]);
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && allowedNames.has(entry[0].toLowerCase()),
    ),
  );
}
