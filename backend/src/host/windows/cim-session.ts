import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { ProcessInfo } from "../types.js";

/**
 * Process information on Windows (research.md "Windows process information").
 *
 * Win32_Process is the only built-in source of parent PIDs, command lines and
 * creation times now that wmic is gone from current Windows, and PowerShell is
 * the way to reach it. Starting PowerShell costs far more than the query, so
 * one session is kept while snapshots are being taken and closed after a quiet
 * period. Only the fixed script below is ever written to it — never input from
 * a user or a request.
 */

const END = "__DWP_END__";
const FAILED = "__DWP_FAILED__";

// One statement per line: PowerShell reading commands from stdin runs each line as it arrives.
const SETUP = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
function Get-DwpProcesses { $t = [char]9; foreach ($p in Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine,CreationDate,KernelModeTime,UserModeTime,WorkingSetSize) { $created = if ($p.CreationDate) { ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds() } else { 0 }; $cmd = if ($p.CommandLine) { $p.CommandLine -replace '[\t\r\n]', ' ' } else { '' }; @($p.ProcessId, $p.ParentProcessId, $created, $p.KernelModeTime, $p.UserModeTime, $p.WorkingSetSize, $p.Name, $cmd) -join $t } }
`.trim();

function requestLine(id: number): string {
  return String.raw`try { Get-DwpProcesses } catch { '${FAILED} ' + ($_.Exception.Message -replace '[\r\n]+', ' ') }; '${END} ${id}'`;
}

/** One tab-separated record from `Get-DwpProcesses`; null for anything else PowerShell printed. */
export function parseCimRecord(line: string): ProcessInfo | null {
  const fields = line.split("\t");
  if (fields.length < 8 || !/^\d+$/.test(fields[0])) return null;
  const [pid, ppid, created, kernel100ns, user100ns, workingSet, name] = fields;
  const commandLine = fields.slice(7).join(" ");
  return {
    pid: Number(pid),
    ppid: Number(ppid) || 0,
    pgid: null,
    name,
    commandLine: commandLine === "" ? null : commandLine,
    startedAt: Number(created) || 0,
    cpuTimeMs: ((Number(kernel100ns) || 0) + (Number(user100ns) || 0)) / 10_000,
    memoryBytes: Number(workingSet) || 0,
  };
}

export function parseCimOutput(lines: string[]): ProcessInfo[] {
  const failure = lines.find((line) => line.startsWith(FAILED));
  if (failure) throw new Error(failure.slice(FAILED.length).trim() || "the process query failed");
  return lines.map(parseCimRecord).filter((info): info is ProcessInfo => info !== null);
}

interface Pending {
  id: number;
  lines: string[];
  resolve: (lines: string[]) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface CimSessionOptions {
  /** PowerShell's path; the System32 copy, so a different `powershell.exe` earlier on PATH is never picked up. */
  executable: string;
  /** Close the session after this long without a request. */
  idleMs?: number;
  /** Give up on (and restart) a session whose answer takes longer than this. */
  timeoutMs?: number;
}

export class CimSession {
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = "";
  private stderrTail = "";
  private pending: Pending | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private nextId = 1;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private holds = 0;

  constructor(private readonly options: CimSessionOptions) {}

  /**
   * Keeps the session ready while something may need a snapshot at short notice
   * — a process the portal is running might be cancelled any moment, and its
   * children are found through a snapshot. Starts the session (with one look,
   * which is what takes seconds) if it is not running. Returns the release.
   */
  hold(): () => void {
    this.holds++;
    this.clearIdle();
    if (!this.child) void this.snapshot().catch(() => {});
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds--;
      if (this.holds === 0 && !this.pending) this.scheduleIdle();
    };
  }

  /** PID of the PowerShell session while it runs — for tests and diagnostics. */
  get sessionPid(): number | undefined {
    return this.child?.pid;
  }

  /** Requests run one at a time, in order. */
  snapshot(): Promise<ProcessInfo[]> {
    const result = this.queue.then(() => this.request());
    this.queue = result.catch(() => {});
    return result.then(parseCimOutput);
  }

  dispose(): void {
    this.clearIdle();
    this.fail(new Error("The process-information session was closed"));
  }

  private request(): Promise<string[]> {
    this.clearIdle();
    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.ensureStarted();
    } catch (error) {
      return Promise.reject(error as Error);
    }
    const id = this.nextId++;
    return new Promise<string[]>((resolve, reject) => {
      const timeoutMs = this.options.timeoutMs ?? 20_000;
      const timer = setTimeout(
        () => this.fail(new Error(`PowerShell did not answer within ${timeoutMs / 1000} s`)),
        timeoutMs,
      );
      this.pending = { id, lines: [], resolve, reject, timer };
      setReferenced(child, true);
      child.stdin.write(requestLine(id) + "\n");
    }).finally(() => {
      if (this.child) setReferenced(this.child, false);
      if (this.holds === 0) this.scheduleIdle();
    });
  }

  private ensureStarted(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child;
    const child = spawn(this.options.executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "-"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    this.stdoutBuffer = "";
    this.stderrTail = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.onStdout(chunk));
    child.stderr.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2_000);
    });
    child.stdin.on("error", () => {
      // The session died mid-write; its exit handler reports it.
    });
    child.on("error", (error) => {
      if (this.child === child) this.fail(new Error(`Could not start PowerShell: ${error.message}`));
    });
    child.on("exit", (code) => {
      if (this.child !== child) return;
      const detail = this.stderrTail.trim();
      this.fail(new Error(`PowerShell exited (code ${code})${detail ? `: ${detail}` : ""}`));
    });
    child.stdin.write(SETUP + "\n");
    return child;
  }

  private onStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    let newline: number;
    while ((newline = this.stdoutBuffer.indexOf("\n")) !== -1) {
      const line = this.stdoutBuffer.slice(0, newline).replace(/\r$/, "");
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      this.onLine(line);
    }
  }

  private onLine(line: string): void {
    const pending = this.pending;
    if (!pending) return; // Nothing PowerShell prints outside a request matters.
    if (line === `${END} ${pending.id}`) {
      clearTimeout(pending.timer);
      this.pending = null;
      pending.resolve(pending.lines);
    } else {
      pending.lines.push(line);
    }
  }

  /** Rejects the request in flight and closes the session; the next request starts a fresh one. */
  private fail(error: Error): void {
    const pending = this.pending;
    this.pending = null;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    const child = this.child;
    this.child = null;
    if (child) {
      child.stdin.end();
      child.kill();
    }
  }

  private scheduleIdle(): void {
    this.clearIdle();
    // Starting again costs seconds, so a quiet session is kept for a while (it uses no CPU while idle).
    this.idleTimer = setTimeout(() => this.dispose(), this.options.idleMs ?? 5 * 60_000);
    this.idleTimer.unref();
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}

/** An idle session must not keep the backend process alive; a request in flight must. */
function setReferenced(child: ChildProcessWithoutNullStreams, referenced: boolean): void {
  for (const handle of [child, child.stdin, child.stdout, child.stderr] as Array<{ ref?(): void; unref?(): void }>) {
    if (referenced) handle.ref?.();
    else handle.unref?.();
  }
}
