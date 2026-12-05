import { AppProfileSettingsSchema, type AppProfileSettingsDto } from '@dwp/contracts';
import {
  AppProfileNotFoundError,
  InvalidProfileInputError,
  type AppProfileRecord,
  type CreateExternalEditorInput,
  type ExternalEditorRecord,
  type ExternalEditorsRepository,
  type ProfilesRepository,
  type UpdateExternalEditorInput,
} from '@dwp/storage';
import {
  createExecutableProbe,
  type ExecutableProbe,
  type ExecutableProbeResult,
  type ToolUnavailableReason,
} from './editors';

export interface ProfilesServiceDeps {
  profiles: ProfilesRepository;
  editors: ExternalEditorsRepository;
  /** Availability probe for editors and shells. Default: real filesystem / PATH lookup. */
  probe?: ExecutableProbe;
  now?: () => number;
}

/**
 * An editor as other modules (for example the file launcher) consume it. Structurally the same
 * as the file module's editor port, so `ProfilesService.catalog` can be passed to it as is.
 */
export interface ConfiguredEditorDefinition {
  id: string;
  name: string;
  executable: string;
  /** Argument templates with `{file}` / `{line}` placeholders. */
  args: readonly string[];
  enabled?: boolean;
}

export interface ConfiguredEditorCatalog {
  list(): readonly ConfiguredEditorDefinition[];
  get(id: string): ConfiguredEditorDefinition | null;
}

export interface EditorCheck {
  editorId: string;
  name: string;
  executable: string;
  available: boolean;
  resolvedPath: string | null;
  reason: ToolUnavailableReason | null;
  checkedAt: number;
}

export interface UnavailableTool {
  kind: 'editor' | 'shell';
  /** Editor id, or the shell executable as written in the profile. */
  ref: string;
  name: string | null;
  reason: ToolUnavailableReason;
}

export interface ProfileActivation {
  profile: AppProfileRecord;
  /**
   * Setting keys that took effect (nested ones as `terminal.shell`). A setting that names an
   * unavailable tool is NOT listed here: it is reported in `unavailable` and nothing is
   * substituted for it.
   */
  applied: string[];
  unavailable: UnavailableTool[];
}

export interface CreateProfileInput {
  name: string;
  settings?: AppProfileSettingsDto;
}

export interface UpdateProfileInput {
  name?: string;
  settings?: AppProfileSettingsDto;
}

function parseSettings(settings: unknown): Record<string, unknown> {
  const parsed = AppProfileSettingsSchema.safeParse(settings ?? {});
  if (!parsed.success) {
    const problems = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join('.') || 'settings'}: ${issue.message}`);
    throw new InvalidProfileInputError(`Invalid profile settings (${problems.join('; ')}).`);
  }
  return parsed.data as Record<string, unknown>;
}

function toDefinition(editor: ExternalEditorRecord): ConfiguredEditorDefinition {
  return {
    id: editor.id,
    name: editor.name,
    executable: editor.executable,
    args: [...editor.argsTemplate],
    enabled: true,
  };
}

/**
 * Application profiles and external editor configuration.
 *
 * Applying a profile: the portal has no separate settings store to copy into, so the active
 * profile row IS the effective settings; clients read them with `getActiveProfile()`. Switching
 * (`activateProfile`) changes the single active row in a transaction and reports which tools the
 * profile refers to (default editor, terminal shell) are unavailable, without substituting any.
 */
export class ProfilesService {
  private readonly deps: ProfilesServiceDeps;
  private readonly probe: ExecutableProbe;

  /** Read-only view of the configured editors for modules that launch them. */
  readonly catalog: ConfiguredEditorCatalog;

  constructor(deps: ProfilesServiceDeps) {
    this.deps = deps;
    this.probe = deps.probe ?? createExecutableProbe();
    this.catalog = {
      list: () => this.deps.editors.listEditors().map(toDefinition),
      get: (id) => {
        const editor = this.deps.editors.getEditor(id);
        return editor ? toDefinition(editor) : null;
      },
    };
  }

  // --- application profiles -------------------------------------------------------------------

  listProfiles(): AppProfileRecord[] {
    return this.deps.profiles.listProfiles();
  }

  getProfile(id: string): AppProfileRecord {
    const profile = this.deps.profiles.getProfile(id);
    if (!profile) throw new AppProfileNotFoundError(id);
    return profile;
  }

  /** The effective application settings: null when no profile is active (defaults apply). */
  getActiveProfile(): AppProfileRecord | null {
    return this.deps.profiles.getActiveProfile();
  }

  createProfile(input: CreateProfileInput): AppProfileRecord {
    return this.deps.profiles.createProfile({
      name: input.name,
      settings: parseSettings(input.settings),
      ...this.nowField(),
    });
  }

  updateProfile(id: string, input: UpdateProfileInput): AppProfileRecord {
    return this.deps.profiles.updateProfile(id, {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.settings === undefined ? {} : { settings: parseSettings(input.settings) }),
      ...this.nowField(),
    });
  }

  deleteProfile(id: string): boolean {
    return this.deps.profiles.deleteProfile(id);
  }

  /**
   * Makes `id` the only active profile. The profile is always applied; tools it refers to that
   * cannot run are returned in `unavailable` (and left out of `applied`).
   */
  async activateProfile(id: string): Promise<ProfileActivation> {
    const profile = this.getProfile(id);
    const unavailable = await this.findUnavailableTools(profile.settings);
    const activated = this.deps.profiles.activateProfile(id);

    const skipped = new Set<string>();
    for (const tool of unavailable) {
      skipped.add(tool.kind === 'editor' ? 'defaultEditorId' : 'terminal.shell');
    }
    const applied: string[] = [];
    for (const [key, value] of Object.entries(activated.settings)) {
      if (key === 'terminal' && typeof value === 'object' && value !== null) {
        for (const nested of Object.keys(value)) {
          if (!skipped.has(`terminal.${nested}`)) applied.push(`terminal.${nested}`);
        }
      } else if (!skipped.has(key)) {
        applied.push(key);
      }
    }
    return { profile: activated, applied: applied.sort(), unavailable };
  }

  // --- external editors -----------------------------------------------------------------------

  listEditors(): ExternalEditorRecord[] {
    return this.deps.editors.listEditors();
  }

  getEditor(id: string): ExternalEditorRecord | null {
    return this.deps.editors.getEditor(id);
  }

  createEditor(input: CreateExternalEditorInput): ExternalEditorRecord {
    return this.deps.editors.createEditor({ ...input, ...this.nowField() });
  }

  updateEditor(id: string, input: UpdateExternalEditorInput): ExternalEditorRecord {
    return this.deps.editors.updateEditor(id, { ...input, ...this.nowField() });
  }

  deleteEditor(id: string): boolean {
    return this.deps.editors.deleteEditor(id);
  }

  /**
   * Probes every configured editor and stores the outcome. An unavailable editor is reported as
   * such; no other editor is ever suggested or substituted.
   */
  async checkEditors(): Promise<EditorCheck[]> {
    const checks: EditorCheck[] = [];
    for (const editor of this.deps.editors.listEditors()) {
      checks.push(await this.checkRecord(editor));
    }
    return checks;
  }

  async checkEditor(id: string): Promise<EditorCheck | null> {
    const editor = this.deps.editors.getEditor(id);
    return editor ? this.checkRecord(editor) : null;
  }

  // --- internals ------------------------------------------------------------------------------

  private async checkRecord(editor: ExternalEditorRecord): Promise<EditorCheck> {
    const result = await this.safeProbe(editor.executable);
    const checkedAt = this.now();
    this.deps.editors.recordAvailability(editor.id, {
      available: result.available,
      reason: result.reason,
      checkedAt,
    });
    return {
      editorId: editor.id,
      name: editor.name,
      executable: editor.executable,
      available: result.available,
      resolvedPath: result.resolvedPath,
      reason: result.reason,
      checkedAt,
    };
  }

  private async findUnavailableTools(
    settings: Record<string, unknown>,
  ): Promise<UnavailableTool[]> {
    const unavailable: UnavailableTool[] = [];

    const editorId = settings['defaultEditorId'];
    if (typeof editorId === 'string') {
      const editor = this.deps.editors.getEditor(editorId);
      if (!editor) {
        unavailable.push({ kind: 'editor', ref: editorId, name: null, reason: 'not_configured' });
      } else {
        const check = await this.checkRecord(editor);
        if (!check.available) {
          unavailable.push({
            kind: 'editor',
            ref: editor.id,
            name: editor.name,
            reason: check.reason ?? 'executable_not_found',
          });
        }
      }
    }

    const terminal = settings['terminal'];
    const shell =
      typeof terminal === 'object' && terminal !== null
        ? (terminal as Record<string, unknown>)['shell']
        : undefined;
    if (typeof shell === 'string') {
      const result = await this.safeProbe(shell);
      if (!result.available) {
        unavailable.push({
          kind: 'shell',
          ref: shell,
          name: null,
          reason: result.reason ?? 'executable_not_found',
        });
      }
    }
    return unavailable;
  }

  private async safeProbe(executable: string): Promise<ExecutableProbeResult> {
    try {
      return await this.probe(executable);
    } catch {
      return { available: false, resolvedPath: null, reason: 'executable_not_found' };
    }
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private nowField(): { now?: number } {
    return this.deps.now ? { now: this.deps.now() } : {};
  }
}
