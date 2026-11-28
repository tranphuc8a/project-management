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
  /**
   * Kernel start time (clock ticks since boot) captured right after spawn; the exact component
   * used to recognise the process again after a backend restart. Absent when it could not be read.
   */
  startTicks?: number;
}

export interface ProcessExitResult {
  exitCode: number | null;
  signal: string | null;
}

export type OutputStream = 'stdout' | 'stderr';

/**
 * `stream` is always supplied by drivers; it is optional in the type only so that
 * existing forwarders that call a handler with a single argument keep compiling.
 */
export type ProcessOutputHandler = (chunk: string, stream?: OutputStream) => void;

export interface ProcessDriver {
  start(command: ProcessCommand, onOutput?: ProcessOutputHandler): Promise<ManagedProcessIdentity>;
  waitForExit(identity: ManagedProcessIdentity): Promise<ProcessExitResult>;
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
