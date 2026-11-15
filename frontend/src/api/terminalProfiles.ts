export type TerminalShellId =
  | "windows-cmd"
  | "powershell"
  | "powershell7"
  | "git-bash"
  | "wsl-ubuntu"
  | "linux-bash"
  | "zsh"
  | "fish"
  | "docker-exec"
  | "ssh-remote";

export interface TerminalProfile {
  id: number;
  name: string;
  shell: TerminalShellId;
  executable: string | null;
  arguments: string[];
  workingDirectory: string | null;
  envVars: Record<string, string>;
  startupCommand: string | null;
  fontFamily: string | null;
  fontSize: number | null;
  theme: string | null;
  projectId: number | null;
  shellAvailable: boolean;
}

export type TerminalProfileInput = Omit<TerminalProfile, "id" | "shellAvailable">;
export type TerminalProfileUpdateInput = Partial<TerminalProfileInput>;

export const SHELL_OPTIONS: Array<{ id: TerminalShellId; label: string }> = [
  { id: "windows-cmd", label: "Windows CMD" },
  { id: "powershell", label: "PowerShell" },
  { id: "powershell7", label: "PowerShell 7" },
  { id: "git-bash", label: "Git Bash" },
  { id: "wsl-ubuntu", label: "WSL Ubuntu" },
  { id: "linux-bash", label: "Linux Bash" },
  { id: "zsh", label: "Zsh" },
  { id: "fish", label: "Fish" },
  { id: "docker-exec", label: "Docker Exec" },
  { id: "ssh-remote", label: "SSH Remote Shell" },
];

async function asJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error ?? `Request failed: ${res.status}`);
  }
  return res.json();
}

export async function listTerminalProfiles(): Promise<TerminalProfile[]> {
  return asJson(await fetch("/api/terminal-profiles"));
}

export async function createTerminalProfile(input: TerminalProfileInput): Promise<TerminalProfile> {
  return asJson(
    await fetch("/api/terminal-profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}

export async function updateTerminalProfile(
  id: number,
  input: TerminalProfileUpdateInput,
): Promise<TerminalProfile> {
  return asJson(
    await fetch(`/api/terminal-profiles/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}

export async function deleteTerminalProfile(id: number): Promise<void> {
  const res = await fetch(`/api/terminal-profiles/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Failed to delete terminal profile: ${res.status}`);
}
