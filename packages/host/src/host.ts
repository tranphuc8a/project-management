export type HostPlatform = 'linux' | 'win32';

export interface ProcessCommand {
  executable: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  useShell: boolean;
}

export interface ManagedProcessIdentity {
  id: string;
  pid: number;
  startedAt: number;
  commandHash: string;
}

export interface ProcessDriver {
  start(command: ProcessCommand): Promise<ManagedProcessIdentity>;
  stop(identity: ManagedProcessIdentity, gracePeriodMs: number): Promise<void>;
  inspect(): Promise<readonly ManagedProcessIdentity[]>;
}

export interface FileSystemDriver {
  resolveAllowedPath(candidatePath: string, allowedRoots: readonly string[]): Promise<string>;
}

export interface PortDriver {
  inspectListeningPorts(): Promise<readonly { port: number; pid: number | null }[]>;
  isAvailable(port: number): Promise<boolean>;
}

export interface TerminalDriver {
  open(options: {
    executable: string;
    args: readonly string[];
    cwd: string;
    env: Readonly<Record<string, string>>;
    columns: number;
    rows: number;
  }): Promise<{ id: string; pid: number }>;
}

export interface ShellDetector {
  detect(): Promise<readonly { executable: string; available: boolean }[]>;
}

export interface ExternalLauncher {
  open(target: string, args: readonly string[]): Promise<void>;
}

export interface HostAdapter {
  platform: HostPlatform;
  processes: ProcessDriver;
  filesystem: FileSystemDriver;
  ports: PortDriver;
  terminals: TerminalDriver;
  shells: ShellDetector;
  externalLauncher: ExternalLauncher;
}
