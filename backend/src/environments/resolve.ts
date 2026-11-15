import type { EnvironmentRepository } from "./repository.js";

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

/**
 * Precedence, lowest to highest: system environment < project defaults <
 * active profile < explicit override (data-model.md "Precedence
 * resolution"). `overrides` previews Phase 3's future Action-level
 * overrides; it is never persisted here.
 */
export function resolveEnvironment(
  repository: EnvironmentRepository,
  projectId: number,
  overrides?: Record<string, string>,
  /** Use this profile instead of the project's active one (an Action's own profile choice). */
  profileId?: number | null,
): ResolveResult {
  const projectDefaults = repository.getProjectDefaultVariables(projectId);
  const profiles = repository.listProfiles(projectId);
  const profile =
    profileId != null ? (profiles.find((p) => p.id === profileId) ?? null) : (profiles.find((p) => p.isActive) ?? null);
  const profileVars = profile ? repository.getProfileVariables(profile.id) : [];

  const map = new Map<string, { value: string; source: VariableSource; isSecret: boolean }>();

  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) map.set(key, { value, source: "system", isSecret: false });
  }
  for (const v of projectDefaults) {
    map.set(v.key, { value: v.value, source: "project", isSecret: v.isSecret });
  }
  // Effective value before any preview override — used for the
  // required-variable check below, since a required project-default is
  // "missing" based on real stored data, not a transient preview.
  const beforeOverrides = new Map(map);

  for (const v of profileVars) {
    map.set(v.key, { value: v.value, source: "profile", isSecret: v.isSecret });
    beforeOverrides.set(v.key, { value: v.value, source: "profile", isSecret: v.isSecret });
  }
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      const isSecret = map.get(key)?.isSecret ?? false;
      map.set(key, { value, source: "override", isSecret });
    }
  }

  const effective = Array.from(map.entries())
    .map(([key, v]) => ({ key, value: v.value, source: v.source, isSecret: v.isSecret }))
    .sort((a, b) => a.key.localeCompare(b.key));

  const missingRequired = projectDefaults
    .filter((v) => v.isRequired)
    .filter((v) => (beforeOverrides.get(v.key)?.value ?? "") === "")
    .map((v) => v.key);

  return { effective, missingRequired };
}
