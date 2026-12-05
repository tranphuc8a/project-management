import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  BackupsRepository,
  EnvironmentsRepository,
  ExternalEditorsRepository,
  openDatabase,
  PortBindingsRepository,
  ProfilesRepository,
  ProjectsRepository,
  SecretBox,
  WorkflowsRepository,
  WorkspacesRepository,
} from '@dwp/storage';
import { BackupService, type BackupServiceDeps } from '../../src/backup/service';

export const SECRET_VALUES = ['s3cr3t-token-AAA-1111', 'p4ssw0rd-BBB-2222'] as const;

export interface BackupWorld {
  database: DatabaseSync;
  secretBox: SecretBox;
  repository: BackupsRepository;
  service: BackupService;
  directory: string;
  projectDirectory: string;
  projectId: string;
  actionId: string;
  /** Moves the service clock. */
  clock: { now: number };
}

/** A database with one of every configuration kind (two secret variables) and a backup service. */
export function createBackupWorld(overrides: Partial<BackupServiceDeps> = {}): BackupWorld {
  const directory = mkdtempSync(join(tmpdir(), 'dwp-backup-'));
  const projectDirectory = join(directory, 'project');
  const database = openDatabase(':memory:');
  const secretBox = new SecretBox(randomBytes(32));

  const projects = new ProjectsRepository(database);
  const project = projects.createProject({
    name: 'Shop',
    path: projectDirectory,
    tags: ['web'],
    defaultPort: 3000,
  });
  const module = projects.createModule(project.id, { name: 'api', path: 'api', kind: 'node' });
  const action = projects.createAction({
    projectId: project.id,
    moduleId: module.id,
    category: 'run',
    name: 'start',
    executable: 'node',
    args: ['server.js'],
    workingDirectory: projectDirectory,
    port: 3000,
  });
  new PortBindingsRepository(database).create({
    projectId: project.id,
    actionId: action.id,
    port: 3000,
  });

  const environments = new EnvironmentsRepository(database, secretBox);
  const profile = environments.createProfile({ name: 'dev', kind: 'dev' });
  environments.setVariable(profile.id, { key: 'API_TOKEN', value: SECRET_VALUES[0], secret: true });
  environments.setVariable(profile.id, {
    key: 'DB_PASSWORD',
    value: SECRET_VALUES[1],
    secret: true,
  });
  environments.setVariable(profile.id, { key: 'LOG_LEVEL', value: 'debug', required: true });
  environments.selectProfileForAction(action.id, profile.id);
  const scoped = environments.ensureScopedProfile('project', project.id);
  environments.setVariable(scoped.id, { key: 'REGION', value: 'eu' });

  const workspaces = new WorkspacesRepository(database);
  const workspace = workspaces.createWorkspace({ name: 'Stack', sharedEnvProfileId: profile.id });
  const member = workspaces.addMember(workspace.id, { projectId: project.id, actionId: action.id });
  const second = workspaces.addMember(workspace.id, { projectId: project.id });
  workspaces.addDependency(workspace.id, second.id, member.id);

  new WorkflowsRepository(database).createWorkflow({
    name: 'Release',
    projectId: project.id,
    definition: { nodes: [{ id: 'a', type: 'action', actionId: action.id }], edges: [] },
  });

  const appProfiles = new ProfilesRepository(database);
  const work = appProfiles.createProfile({ name: 'Work', settings: { theme: 'dark' } });
  appProfiles.createProfile({ name: 'Home', settings: { theme: 'light' } });
  appProfiles.activateProfile(work.id);
  new ExternalEditorsRepository(database).createEditor({
    name: 'VS Code',
    executable: 'code',
    argsTemplate: ['--goto', '{file}:{line}'],
  });
  database
    .prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)')
    .run('ui.sidebar', JSON.stringify({ collapsed: true }), 1);

  const clock = { now: 1_800_000_000_000 };
  const repository = new BackupsRepository(database, secretBox);
  const service = new BackupService({
    repository,
    backupDirectory: join(directory, 'backups'),
    now: () => clock.now,
    actor: () => 'tester',
    ...overrides,
  });
  return {
    database,
    secretBox,
    repository,
    service,
    directory,
    projectDirectory,
    projectId: project.id,
    actionId: action.id,
    clock,
  };
}
