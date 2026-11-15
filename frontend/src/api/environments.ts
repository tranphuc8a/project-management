export type EnvironmentProfileKind = "development" | "testing" | "staging" | "production" | "custom";

export interface EnvironmentProfile {
  id: number;
  projectId: number;
  name: string;
  kind: EnvironmentProfileKind;
  isActive: boolean;
}

export interface EnvironmentVariable {
  key: string;
  value: string;
  isRequired: boolean;
  isSecret: boolean;
}

export type VariableSource = "system" | "project" | "profile" | "override";

export interface ResolvedVariable {
  key: string;
  value: string;
  source: VariableSource;
  isSecret: boolean;
}

export interface ResolveResult {
  effective: ResolvedVariable[];
  missingRequired: string[];
}

export interface ImportPreview {
  conflicts: Array<{ key: string; existingValue: string; incomingValue: string }>;
  additions: Array<{ key: string; value: string }>;
}

async function asJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error ?? `Request failed: ${res.status}`);
  }
  return res.json();
}

export async function listProfiles(projectId: number): Promise<EnvironmentProfile[]> {
  return asJson(await fetch(`/api/projects/${projectId}/environment/profiles`));
}

export async function createProfile(
  projectId: number,
  name: string,
  kind: EnvironmentProfileKind,
): Promise<EnvironmentProfile> {
  return asJson(
    await fetch(`/api/projects/${projectId}/environment/profiles`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, kind }),
    }),
  );
}

export async function updateProfile(
  profileId: number,
  updates: { name?: string; kind?: EnvironmentProfileKind },
): Promise<EnvironmentProfile> {
  return asJson(
    await fetch(`/api/environment/profiles/${profileId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    }),
  );
}

export async function deleteProfile(profileId: number): Promise<{ deleted: true; wasActive: boolean }> {
  return asJson(await fetch(`/api/environment/profiles/${profileId}`, { method: "DELETE" }));
}

export async function setActiveProfile(projectId: number, profileId: number | null): Promise<void> {
  const res = await fetch(`/api/projects/${projectId}/environment/active`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profileId }),
  });
  if (!res.ok) throw new Error(`Failed to set active profile: ${res.status}`);
}

export async function getProfileVariables(
  profileId: number,
  reveal = false,
): Promise<EnvironmentVariable[]> {
  return asJson(
    await fetch(`/api/environment/profiles/${profileId}/variables${reveal ? "?reveal=true" : ""}`),
  );
}

export async function replaceProfileVariables(
  profileId: number,
  variables: EnvironmentVariable[],
): Promise<EnvironmentVariable[]> {
  return asJson(
    await fetch(`/api/environment/profiles/${profileId}/variables`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(variables),
    }),
  );
}

export async function getProjectDefaultVariables(
  projectId: number,
  reveal = false,
): Promise<EnvironmentVariable[]> {
  return asJson(
    await fetch(
      `/api/projects/${projectId}/environment/project-defaults${reveal ? "?reveal=true" : ""}`,
    ),
  );
}

export async function replaceProjectDefaultVariables(
  projectId: number,
  variables: EnvironmentVariable[],
): Promise<EnvironmentVariable[]> {
  return asJson(
    await fetch(`/api/projects/${projectId}/environment/project-defaults`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(variables),
    }),
  );
}

export async function importDotenv(profileId: number, dotenvText: string): Promise<ImportPreview> {
  return asJson(
    await fetch(`/api/environment/profiles/${profileId}/variables/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dotenvText }),
    }),
  );
}

export function exportDotenvUrl(profileId: number): string {
  return `/api/environment/profiles/${profileId}/variables/export`;
}

export async function resolveEnvironment(
  projectId: number,
  overrides?: Record<string, string>,
): Promise<ResolveResult> {
  const query = overrides ? `?overrides=${encodeURIComponent(JSON.stringify(overrides))}` : "";
  return asJson(await fetch(`/api/projects/${projectId}/environment/resolve${query}`));
}
