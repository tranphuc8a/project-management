export interface Project {
  id: number;
  name: string;
  description: string | null;
  repositoryPath: string | null;
  gitRemoteUrl: string | null;
  defaultBranch: string | null;
  projectType: string | null;
  language: string | null;
  framework: string | null;
  workingDirectory: string | null;
  defaultPort: number | null;
  defaultEnvironmentProfileId: number | null;
  defaultBuildCommand: string | null;
  defaultRunCommand: string | null;
  icon: string | null;
  tags: string[];
  isFavorite: boolean;
  workingDirectoryMissing: boolean;
  updatedAt: string;
}

export type ProjectInput = Partial<Omit<Project, "id" | "workingDirectoryMissing" | "updatedAt">> & {
  name: string;
};

export type ProjectUpdateInput = Partial<Omit<Project, "id" | "workingDirectoryMissing" | "updatedAt">>;

export interface DetectionCandidate {
  ecosystem: string;
  projectType: string;
  language: string | null;
  framework: string | null;
}

export interface GitInfo {
  defaultBranch: string | null;
  gitRemoteUrl: string | null;
}

export interface DetectResponse {
  directoryPath: string;
  candidates: DetectionCandidate[];
  git: GitInfo | null;
}

async function asJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error ?? `Request failed: ${res.status}`);
  }
  return res.json();
}

export async function listProjects(): Promise<Project[]> {
  return asJson(await fetch("/api/projects"));
}

export async function getProject(id: number): Promise<Project> {
  return asJson(await fetch(`/api/projects/${id}`));
}

export async function createProject(input: ProjectInput): Promise<Project> {
  return asJson(
    await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}

export async function updateProject(id: number, input: ProjectUpdateInput): Promise<Project> {
  return asJson(
    await fetch(`/api/projects/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}

export async function deleteProject(id: number): Promise<void> {
  const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Failed to delete project: ${res.status}`);
}

export async function detectProject(directoryPath: string): Promise<DetectResponse> {
  return asJson(
    await fetch("/api/import/detect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ directoryPath }),
    }),
  );
}

export async function reDetectProject(id: number): Promise<DetectResponse> {
  return asJson(await fetch(`/api/projects/${id}/detect`, { method: "POST" }));
}
