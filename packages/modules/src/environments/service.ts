import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import {
  ENV_PROFILE_EXPORT_FORMAT,
  EnvProfileExportSchema,
  type EnvPreviewDto,
  type EnvProfileExport,
} from '@dwp/contracts';
import {
  EnvRequiredMissingError,
  isSecretKeyName,
  parseDotenv,
  resolveEnvironment,
  type EnvLayer,
  type EnvVariable,
  type ResolvedEnvironment,
} from '@dwp/core';
import type {
  CreateEnvProfileInput,
  EnvironmentsRepository,
  EnvHistoryEntry,
  EnvProfileRecord,
  EnvScopedKind,
  EnvVariableInput,
  EnvVariableRecord,
  SecretAuditEntry,
  UnmaskedEnvVariable,
  UpdateEnvProfileInput,
} from '@dwp/storage';
import { allowedChildEnvironment } from '../executions/environment';

export class EnvImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvImportError';
  }
}

/** An import whose profile name is already taken (nothing was changed). */
export class EnvImportNameConflictError extends EnvImportError {
  constructor(name: string) {
    super(`An environment profile named "${name}" already exists.`);
    this.name = 'EnvImportNameConflictError';
  }
}

/** What resolution needs to know about the thing being run. */
export interface EnvResolveContext {
  actionId: string;
  projectId: string;
  workspaceId?: string;
  /** Base for relative env-file paths. */
  workingDirectory?: string;
  /** Lowest layer; defaults to the backend allowlist (`allowedChildEnvironment`). */
  hostEnvironment?: Readonly<Record<string, string>>;
  /** Highest layer: one-off values for this run. */
  overrides?: Readonly<Record<string, string>>;
}

export interface EnvironmentsServiceDeps {
  repository: EnvironmentsRepository;
  /** Reads an env file; null when it does not exist. Default: node:fs. */
  readEnvFile?: (path: string) => string | null;
  hostEnvironment?: () => Record<string, string>;
  /** Who is acting, recorded in the secret audit. Default "local-user". */
  actor?: () => string;
}

export interface EnvProfileDetail {
  profile: EnvProfileRecord;
  variables: EnvVariableRecord[];
  /** Profile ids from the root ancestor down to the profile. */
  chain: string[];
}

export interface ExportOptions {
  /** Secrets are omitted unless this is exactly true. */
  includeSecrets?: boolean;
  actor?: string;
}

export interface ImportOptions {
  onConflict?: 'fail' | 'rename';
}

function defaultReadEnvFile(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

function toVariables(variables: readonly UnmaskedEnvVariable[]): EnvVariable[] {
  return variables.map((variable) => ({
    key: variable.key,
    value: variable.value,
    secret: variable.secret,
    required: variable.required,
  }));
}

/**
 * Environment profiles: CRUD, spawn-time resolution (precedence of docs/01 section 4), masked
 * preview, audited secret reveal, and export/import that omit secrets by default.
 */
export class EnvironmentsService {
  private readonly deps: EnvironmentsServiceDeps;

  constructor(deps: EnvironmentsServiceDeps) {
    this.deps = deps;
  }

  private get repo(): EnvironmentsRepository {
    return this.deps.repository;
  }

  // --- profiles -------------------------------------------------------------------------------

  listProfiles(): EnvProfileRecord[] {
    return this.repo.listProfiles();
  }

  getProfile(id: string): EnvProfileDetail {
    const chain = this.repo.getChain(id);
    const profile = chain[chain.length - 1] as EnvProfileRecord;
    return {
      profile,
      variables: this.repo.listVariables(id),
      chain: chain.map((entry) => entry.id),
    };
  }

  createProfile(input: CreateEnvProfileInput): EnvProfileRecord {
    return this.repo.createProfile(input);
  }

  updateProfile(id: string, updates: UpdateEnvProfileInput): EnvProfileRecord {
    return this.repo.updateProfile(id, updates);
  }

  deleteProfile(id: string): boolean {
    return this.repo.deleteProfile(id);
  }

  setVariable(profileId: string, input: EnvVariableInput): EnvVariableRecord {
    return this.repo.setVariable(profileId, input);
  }

  replaceVariables(profileId: string, inputs: readonly EnvVariableInput[]): EnvVariableRecord[] {
    return this.repo.replaceVariables(profileId, inputs);
  }

  removeVariable(profileId: string, key: string): boolean {
    return this.repo.removeVariable(profileId, key);
  }

  /** The (single) profile holding the variables of a project, workspace or action. */
  scopedProfile(scope: EnvScopedKind, scopeId: string): EnvProfileRecord {
    return this.repo.ensureScopedProfile(scope, scopeId);
  }

  selectProfileForAction(actionId: string, profileId: string | null): void {
    this.repo.selectProfileForAction(actionId, profileId);
  }

  selectedProfileId(actionId: string): string | null {
    return this.repo.getSelectedProfileId(actionId);
  }

  history(profileId: string, limit?: number): EnvHistoryEntry[] {
    return this.repo.listHistory(profileId, limit);
  }

  auditLog(profileId?: string, limit?: number): SecretAuditEntry[] {
    return this.repo.listSecretAudit(profileId, limit);
  }

  // --- resolution -----------------------------------------------------------------------------

  /**
   * Resolves the real environment for a run (spawn time). Throws `EnvRequiredMissingError` or
   * `EnvInheritanceCycleError`. Callers store only `result.snapshot`, never `result.env`.
   */
  resolveForAction(context: EnvResolveContext): ResolvedEnvironment {
    return resolveEnvironment(this.collect(context).layers);
  }

  /** Masked resolution for the UI. Missing required values are reported, not thrown. */
  previewForAction(context: EnvResolveContext): EnvPreviewDto {
    const { layers, warnings } = this.collect(context);
    let missingRequired: string[] = [];
    try {
      resolveEnvironment(layers);
    } catch (error) {
      if (!(error instanceof EnvRequiredMissingError)) throw error;
      missingRequired = [...error.keys];
    }
    const relaxed = resolveEnvironment(
      layers.map((layer) => ({
        ...layer,
        variables: layer.variables.map((variable) => ({ ...variable, required: false })),
      })),
    );
    const required = new Set(
      layers
        .flatMap((layer) => layer.variables)
        .filter((v) => v.required === true)
        .map((v) => v.key),
    );
    const secrets = new Set(relaxed.secretKeys);
    const variables = Object.keys(relaxed.snapshot.values)
      .sort()
      .map((key) => ({
        key,
        value: relaxed.snapshot.values[key] as string,
        secret: secrets.has(key),
        required: required.has(key),
        source: { ...(relaxed.sources[key] as { layer: EnvLayer['kind']; label: string }) },
      }));
    return { variables, missingRequired, warnings };
  }

  // --- secrets --------------------------------------------------------------------------------

  /**
   * Returns a secret's plaintext and records who asked, when and for which key (never the value).
   * If the audit cannot be written the value is not returned.
   */
  revealSecret(profileId: string, key: string, actor?: string): string {
    const value = this.repo.revealSecret(profileId, key);
    this.repo.recordSecretAudit({ profileId, key, action: 'reveal', actor: this.actorName(actor) });
    return value;
  }

  // --- export / import ------------------------------------------------------------------------

  /** Without `includeSecrets: true` secret values are omitted (key and flag only). */
  exportProfile(profileId: string, options: ExportOptions = {}): EnvProfileExport {
    const includeSecrets = options.includeSecrets === true;
    const chain = this.repo.getChain(profileId);
    const profile = chain[chain.length - 1] as EnvProfileRecord;
    const parent = chain.length > 1 ? (chain[chain.length - 2] as EnvProfileRecord) : null;

    const variables = includeSecrets
      ? this.repo.readVariablesUnmasked(profileId).map((variable) => ({
          key: variable.key,
          value: variable.value,
          secret: variable.secret,
          required: variable.required,
        }))
      : this.repo.listVariables(profileId).map((variable) => ({
          key: variable.key,
          value: variable.secret ? null : variable.value,
          secret: variable.secret,
          required: variable.required,
        }));

    if (includeSecrets) {
      const actor = this.actorName(options.actor);
      for (const variable of variables) {
        if (variable.secret && variable.value !== null) {
          this.repo.recordSecretAudit({ profileId, key: variable.key, action: 'export', actor });
        }
      }
    }
    return {
      format: ENV_PROFILE_EXPORT_FORMAT,
      version: 1,
      name: profile.name,
      kind: profile.kind,
      description: profile.description,
      envFiles: [...profile.envFiles],
      parentName: parent?.name ?? null,
      includesSecrets: includeSecrets,
      variables,
    };
  }

  /**
   * Validates and imports an exported profile as a new profile. An existing name is reported
   * (`onConflict: 'fail'`) or avoided (`'rename'`); nothing is overwritten. Errors never echo values.
   */
  importProfile(data: unknown, options: ImportOptions = {}): EnvProfileRecord {
    const parsed = EnvProfileExportSchema.safeParse(data);
    if (!parsed.success) {
      const problems = parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`);
      throw new EnvImportError(`Invalid environment profile export: ${problems.join('; ')}`);
    }
    const input = parsed.data;
    const keys = new Set<string>();
    for (const variable of input.variables) {
      if (keys.has(variable.key)) {
        throw new EnvImportError(`The export defines variable "${variable.key}" more than once.`);
      }
      keys.add(variable.key);
    }

    const existing = this.repo.listProfiles();
    const names = new Set(existing.map((profile) => profile.name.toLowerCase()));
    let name = input.name;
    if (names.has(name.toLowerCase())) {
      if (options.onConflict !== 'rename') {
        throw new EnvImportNameConflictError(input.name);
      }
      let counter = 2;
      while (names.has(`${input.name} (${counter})`.toLowerCase())) counter += 1;
      name = `${input.name} (${counter})`;
    }
    let parentId: string | null = null;
    if (input.parentName !== null) {
      const parent = existing.find(
        (profile) => profile.name.toLowerCase() === input.parentName?.toLowerCase(),
      );
      if (!parent) {
        throw new EnvImportError(`Parent profile "${input.parentName}" does not exist.`);
      }
      parentId = parent.id;
    }

    const created = this.repo.createProfile({
      name,
      kind: input.kind,
      description: input.description,
      envFiles: input.envFiles,
      parentId,
    });
    try {
      this.repo.replaceVariables(
        created.id,
        input.variables.map((variable) => ({
          key: variable.key,
          value: variable.value,
          secret: variable.secret,
          required: variable.required,
        })),
      );
    } catch (error) {
      this.repo.deleteProfile(created.id);
      throw error;
    }
    return this.repo.getProfile(created.id) ?? created;
  }

  // --- internals ------------------------------------------------------------------------------

  private actorName(explicit?: string): string {
    return explicit ?? this.deps.actor?.() ?? 'local-user';
  }

  private chainLayers(
    kind: EnvLayer['kind'],
    profileId: string,
    label: (profile: EnvProfileRecord) => string,
  ): { layers: EnvLayer[]; profiles: EnvProfileRecord[] } {
    const profiles = this.repo.getChain(profileId);
    const layers = profiles.map((profile) => ({
      kind,
      label: label(profile),
      variables: toVariables(this.repo.readVariablesUnmasked(profile.id)),
    }));
    return { layers, profiles };
  }

  private collect(context: EnvResolveContext): { layers: EnvLayer[]; warnings: string[] } {
    const layers: EnvLayer[] = [];
    const warnings: string[] = [];
    const host =
      context.hostEnvironment ?? this.deps.hostEnvironment?.() ?? allowedChildEnvironment();
    layers.push({
      kind: 'host',
      label: 'host environment',
      variables: Object.entries(host).map(([key, value]) => ({
        key,
        value,
        secret: isSecretKeyName(key),
      })),
    });

    const scoped = (kind: EnvScopedKind, id: string | undefined, layerKind: EnvLayer['kind']) => {
      if (id === undefined) return;
      const profile = this.repo.findScopedProfile(kind, id);
      if (!profile) return;
      layers.push(
        ...this.chainLayers(layerKind, profile.id, (entry) =>
          entry.scope === 'global' ? entry.name : `${kind} variables`,
        ).layers,
      );
    };

    scoped('project', context.projectId, 'project');

    const selected = this.repo.getSelectedProfileId(context.actionId);
    if (selected !== null) {
      const { layers: profileLayers, profiles } = this.chainLayers(
        'profile',
        selected,
        (entry) => entry.name,
      );
      layers.push(...profileLayers);
      scoped('workspace', context.workspaceId, 'workspace');
      for (const profile of profiles) {
        for (const file of profile.envFiles) {
          const path = isAbsolute(file) ? file : resolve(context.workingDirectory ?? '.', file);
          const content = (this.deps.readEnvFile ?? defaultReadEnvFile)(path);
          if (content === null) {
            warnings.push(`Env file not found: ${file} (profile ${profile.name})`);
            continue;
          }
          layers.push({
            kind: 'envFile',
            label: file,
            variables: parseDotenv(content).map((variable) => ({
              ...variable,
              secret: isSecretKeyName(variable.key),
            })),
          });
        }
      }
    } else {
      scoped('workspace', context.workspaceId, 'workspace');
    }

    scoped('action', context.actionId, 'action');

    if (context.overrides !== undefined) {
      layers.push({
        kind: 'run',
        label: 'run override',
        variables: Object.entries(context.overrides).map(([key, value]) => ({
          key,
          value,
          secret: isSecretKeyName(key),
        })),
      });
    }
    return { layers, warnings };
  }
}
