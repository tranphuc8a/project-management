import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/database';
import { EnvironmentsRepository, SecretBox } from '../../src/repositories/environments';
import { ExternalEditorsRepository } from '../../src/repositories/editors';
import { PortBindingsRepository } from '../../src/repositories/port-bindings';
import { ProfilesRepository } from '../../src/repositories/profiles';
import { ProjectsRepository } from '../../src/repositories/projects';
import { WorkflowsRepository } from '../../src/repositories/workflows';
import { WorkspacesRepository } from '../../src/repositories/workspaces';

export const SECRET_VALUES = ['s3cr3t-token-AAA-1111', 'p4ssw0rd-BBB-2222'] as const;

export interface BackupFixture {
  database: DatabaseSync;
  secretBox: SecretBox;
  projectId: string;
  actionId: string;
  profileId: string;
  workspaceId: string;
}

/** A database holding one of every configuration kind, including two secret variables. */
export function createBackupFixture(secretBox = new SecretBox(randomBytes(32))): BackupFixture {
  const database = openDatabase(':memory:');
  const projects = new ProjectsRepository(database);
  const project = projects.createProject({
    name: 'Shop',
    path: '/tmp/dwp-backup-shop',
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
    workingDirectory: '/tmp/dwp-backup-shop',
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
  const appProfile = appProfiles.createProfile({ name: 'Work', settings: { theme: 'dark' } });
  appProfiles.createProfile({ name: 'Home', settings: { theme: 'light' } });
  appProfiles.activateProfile(appProfile.id);
  new ExternalEditorsRepository(database).createEditor({
    name: 'VS Code',
    executable: 'code',
    argsTemplate: ['--goto', '{file}:{line}'],
  });
  database
    .prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)')
    .run('ui.sidebar', JSON.stringify({ collapsed: true }), 1);

  return {
    database,
    secretBox,
    projectId: project.id,
    actionId: action.id,
    profileId: profile.id,
    workspaceId: workspace.id,
  };
}
