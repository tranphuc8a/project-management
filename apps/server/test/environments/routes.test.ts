import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  EnvHistoryEntryDto,
  EnvPreviewDto,
  EnvProfileDetailDto,
  EnvProfileDto,
  EnvProfileExport,
  EnvSecretAuditEntryDto,
  EnvVariableDto,
  ExecutionDetailDto,
} from '@dwp/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';

const SECRET = 'S3cret-Value-9f3a7c1e';
const PLAIN = 'plain-value-1';

/**
 * What the spawned child checks. Expected values are passed as SHA-256 digests so neither the
 * command line nor the output ever contains a value; the child prints only a verdict.
 */
const CHECK_ENV_SCRIPT = `
const { createHash } = require('node:crypto');
const expected = JSON.parse(process.argv[1]);
const digest = (value) => createHash('sha256').update(String(value)).digest('hex');
const bad = Object.entries(expected).filter(([key, hash]) => digest(process.env[key]) !== hash).map(([key]) => key);
console.log(bad.length === 0 ? 'ENV_OK' : 'ENV_BAD ' + bad.join(','));
`;

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

describe('environment profile API routes', () => {
  let fixture: ApiFixture;
  /** Every response body seen by the test, to prove that no secret leaked outside reveal/export. */
  let seen: string[];

  const api = async (...args: Parameters<ApiFixture['api']>): Promise<LightMyRequestResponse> => {
    const response = await fixture.api(...args);
    seen.push(`${args[0]} ${args[1]} -> ${response.body}`);
    return response;
  };
  const data = <T>(response: LightMyRequestResponse): T => response.json().data as T;
  const errorOf = (response: LightMyRequestResponse) =>
    response.json().error as { code: string; message: string; details?: Record<string, unknown> };

  async function createProfile(
    name: string,
    extra: Record<string, unknown> = {},
  ): Promise<EnvProfileDto> {
    const response = await api('POST', '/api/v1/env-profiles', { name, ...extra });
    expect(response.statusCode, response.body).toBe(201);
    return data<EnvProfileDto>(response);
  }

  async function setVariables(
    profileId: string,
    variables: Record<string, unknown>[],
  ): Promise<EnvVariableDto[]> {
    const response = await api('PUT', `/api/v1/env-profiles/${profileId}/variables`, { variables });
    expect(response.statusCode, response.body).toBe(200);
    return data<EnvVariableDto[]>(response);
  }

  async function createCheckAction(expected: Record<string, string>): Promise<string> {
    return fixture.createAction('check-env', CHECK_ENV_SCRIPT, {
      args: [
        '-e',
        CHECK_ENV_SCRIPT,
        JSON.stringify(
          Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, sha256(v)])),
        ),
      ],
    });
  }

  async function selectProfile(actionId: string, profileId: string | null): Promise<void> {
    const response = await api('PUT', `/api/v1/actions/${actionId}/env-profile`, { profileId });
    expect(response.statusCode, response.body).toBe(200);
  }

  async function run(actionId: string, body: object = {}): Promise<LightMyRequestResponse> {
    return api('POST', `/api/v1/actions/${actionId}/run`, body);
  }

  async function runToEnd(actionId: string, body: object = {}): Promise<ExecutionDetailDto> {
    const response = await run(actionId, body);
    expect(response.statusCode, response.body).toBe(202);
    const detail = await fixture.waitForTerminal(data<{ id: string }>(response).id);
    seen.push(`execution ${detail.id} -> ${JSON.stringify(detail)}`);
    return detail;
  }

  async function outputOf(executionId: string): Promise<string> {
    const output = await api('GET', `/api/v1/executions/${executionId}/output`);
    const log = await api('GET', `/api/v1/executions/${executionId}/log`);
    return `${output.body}\n${log.body}`;
  }

  beforeEach(async () => {
    seen = [];
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await fixture.close();
  });

  describe('profiles', () => {
    it('creates, reads, updates, lists and deletes a profile', async () => {
      const created = await createProfile('Staging', {
        kind: 'staging',
        description: 'shared staging',
        envFiles: ['.env.staging'],
      });
      expect(created).toMatchObject({
        name: 'Staging',
        kind: 'staging',
        description: 'shared staging',
        envFiles: ['.env.staging'],
        parentId: null,
        scope: 'global',
        scopeId: null,
      });

      const detail = data<EnvProfileDetailDto>(
        await api('GET', `/api/v1/env-profiles/${created.id}`),
      );
      expect(detail).toMatchObject({ id: created.id, variables: [], chain: [created.id] });

      const patched = await api('PATCH', `/api/v1/env-profiles/${created.id}`, {
        name: 'Staging 2',
        description: 'changed',
      });
      expect(patched.statusCode).toBe(200);
      expect(data<EnvProfileDto>(patched)).toMatchObject({
        name: 'Staging 2',
        description: 'changed',
      });

      const list = data<EnvProfileDto[]>(await api('GET', '/api/v1/env-profiles'));
      expect(list.map((profile) => profile.name)).toEqual(['Staging 2']);

      expect((await api('DELETE', `/api/v1/env-profiles/${created.id}`)).statusCode).toBe(204);
      const gone = await api('GET', `/api/v1/env-profiles/${created.id}`);
      expect(gone.statusCode).toBe(404);
      expect(errorOf(gone)).toMatchObject({
        code: 'NOT_FOUND',
        details: { errorCode: 'ENV_PROFILE_NOT_FOUND' },
      });
      expect((await api('DELETE', `/api/v1/env-profiles/${created.id}`)).statusCode).toBe(404);
    });

    it('rejects invalid input and duplicate names with typed errors', async () => {
      await createProfile('Prod');
      const duplicate = await api('POST', '/api/v1/env-profiles', { name: 'prod' });
      expect(duplicate.statusCode).toBe(409);
      expect(errorOf(duplicate)).toMatchObject({
        code: 'CONFLICT',
        details: { errorCode: 'ENV_PROFILE_NAME_CONFLICT' },
      });

      for (const body of [{}, { name: '' }, { name: 'x', envFiles: [''] }]) {
        const response = await api('POST', '/api/v1/env-profiles', body);
        expect(response.statusCode, JSON.stringify(body)).toBe(400);
        expect(errorOf(response).code).toBe('VALIDATION_FAILED');
      }
      expect((await api('PATCH', '/api/v1/env-profiles/nope', { name: 'a' })).statusCode).toBe(404);
      expect((await api('PATCH', '/api/v1/env-profiles/nope', {})).statusCode).toBe(400);
    });

    it('requires the local session', async () => {
      const response = await fixture.server.inject({ method: 'GET', url: '/api/v1/env-profiles' });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
    });
  });

  describe('variables', () => {
    it('replaces variables atomically and never returns secret values', async () => {
      const profile = await createProfile('Vars');
      const stored = await setVariables(profile.id, [
        { key: 'PLAIN_ONE', value: PLAIN },
        { key: 'DB_SALT', value: SECRET, secret: true },
        { key: 'REQUIRED_ONE', required: true },
      ]);
      expect(stored.map((variable) => variable.key)).toEqual([
        'DB_SALT',
        'PLAIN_ONE',
        'REQUIRED_ONE',
      ]);
      expect(stored.find((variable) => variable.key === 'DB_SALT')).toMatchObject({
        value: null,
        secret: true,
        hasValue: true,
      });
      expect(stored.find((variable) => variable.key === 'PLAIN_ONE')?.value).toBe(PLAIN);
      expect(stored.find((variable) => variable.key === 'REQUIRED_ONE')).toMatchObject({
        required: true,
        hasValue: false,
      });

      // A failing replace (duplicate key) leaves the previous set untouched.
      const duplicate = await api('PUT', `/api/v1/env-profiles/${profile.id}/variables`, {
        variables: [
          { key: 'A', value: '1' },
          { key: 'A', value: '2' },
        ],
      });
      expect(duplicate.statusCode).toBe(400);
      expect(errorOf(duplicate).details).toMatchObject({ errorCode: 'ENV_INVALID' });
      const detail = data<EnvProfileDetailDto>(
        await api('GET', `/api/v1/env-profiles/${profile.id}`),
      );
      expect(detail.variables.map((variable) => variable.key)).toEqual([
        'DB_SALT',
        'PLAIN_ONE',
        'REQUIRED_ONE',
      ]);
      expect(JSON.stringify(detail)).not.toContain(SECRET);
    });

    it('sets and removes a single variable, keeping the stored value when only flags change', async () => {
      const profile = await createProfile('Single');
      const base = `/api/v1/env-profiles/${profile.id}/variables`;
      const put = await api('PUT', `${base}/TOKEN_A`, { value: SECRET, secret: true });
      expect(put.statusCode).toBe(200);
      expect(data<EnvVariableDto>(put)).toMatchObject({
        key: 'TOKEN_A',
        value: null,
        secret: true,
      });

      const flagged = await api('PUT', `${base}/TOKEN_A`, { required: true });
      expect(data<EnvVariableDto>(flagged)).toMatchObject({ required: true, hasValue: true });
      const revealed = await api(
        'POST',
        `${base.replace('/variables', '')}/secrets/TOKEN_A/reveal`,
        {
          confirm: true,
        },
      );
      expect(data<{ value: string }>(revealed).value).toBe(SECRET);

      expect((await api('PUT', `${base}/BAD=KEY`, { value: 'x' })).statusCode).toBe(400);
      expect((await api('DELETE', `${base}/TOKEN_A`)).statusCode).toBe(204);
      const missing = await api('DELETE', `${base}/TOKEN_A`);
      expect(missing.statusCode).toBe(404);
      expect(errorOf(missing).details).toMatchObject({ errorCode: 'ENV_VARIABLE_NOT_FOUND' });
      expect(
        (await api('PUT', '/api/v1/env-profiles/nope/variables/X', { value: '1' })).statusCode,
      ).toBe(404);
    });
  });

  describe('inheritance', () => {
    it('reports the chain and rejects a parent that would close a cycle', async () => {
      const base = await createProfile('Base');
      const child = await createProfile('Child', { parentId: base.id });
      const grandchild = await createProfile('Grandchild', { parentId: child.id });

      const detail = data<EnvProfileDetailDto>(
        await api('GET', `/api/v1/env-profiles/${grandchild.id}`),
      );
      expect(detail.chain).toEqual([base.id, child.id, grandchild.id]);

      const cycle = await api('PATCH', `/api/v1/env-profiles/${base.id}`, {
        parentId: grandchild.id,
      });
      expect(cycle.statusCode).toBe(409);
      expect(errorOf(cycle)).toMatchObject({
        code: 'CONFLICT',
        details: { errorCode: 'ENV_INHERITANCE_CYCLE' },
      });
      expect(errorOf(cycle).details?.cycle).toEqual(
        expect.arrayContaining([base.id, grandchild.id]),
      );
      const self = await api('PATCH', `/api/v1/env-profiles/${base.id}`, { parentId: base.id });
      expect(self.statusCode).toBe(409);

      const unknownParent = await api('POST', '/api/v1/env-profiles', {
        name: 'Orphan',
        parentId: 'nope',
      });
      expect(unknownParent.statusCode).toBe(404);
    });

    it('lets a child override its parent and reports the source of every key', async () => {
      const base = await createProfile('Base2');
      const child = await createProfile('Child2', { parentId: base.id });
      await setVariables(base.id, [
        { key: 'SHARED', value: 'from-base' },
        { key: 'ONLY_BASE', value: 'b' },
      ]);
      await setVariables(child.id, [{ key: 'SHARED', value: 'from-child' }]);
      const actionId = await createCheckAction({ SHARED: 'from-child', ONLY_BASE: 'b' });
      await selectProfile(actionId, child.id);

      const preview = data<EnvPreviewDto>(
        await api('GET', `/api/v1/actions/${actionId}/env-preview`),
      );
      const byKey = Object.fromEntries(
        preview.variables.map((variable) => [variable.key, variable]),
      );
      expect(byKey.SHARED).toMatchObject({
        value: 'from-child',
        source: { layer: 'profile', label: 'Child2' },
      });
      expect(byKey.ONLY_BASE).toMatchObject({
        value: 'b',
        source: { layer: 'profile', label: 'Base2' },
      });

      const detail = await runToEnd(actionId);
      expect(detail.state).toBe('succeeded');
      expect(await outputOf(detail.id)).toContain('ENV_OK');
    });
  });

  describe('running with profiles', () => {
    it('refuses to run when a required variable has no value, without creating an execution', async () => {
      const profile = await createProfile('Needs');
      await setVariables(profile.id, [{ key: 'MUST_HAVE', required: true }]);
      const actionId = await createCheckAction({ MUST_HAVE: 'v' });
      await selectProfile(actionId, profile.id);

      const refused = await run(actionId);
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused)).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { errorCode: 'ENV_REQUIRED_MISSING', keys: ['MUST_HAVE'] },
      });
      const executions = data<unknown[]>(
        await api('GET', `/api/v1/executions?actionId=${actionId}`),
      );
      expect(executions).toEqual([]);

      const preview = data<EnvPreviewDto>(
        await api('GET', `/api/v1/actions/${actionId}/env-preview`),
      );
      expect(preview.missingRequired).toEqual(['MUST_HAVE']);

      // Supplying the value (as a one-off override) lets the run through.
      const detail = await runToEnd(actionId, { envOverrides: { MUST_HAVE: 'v' } });
      expect(detail.state).toBe('succeeded');
      expect(await outputOf(detail.id)).toContain('ENV_OK');
      // A rerun resolves again from the profile, which still lacks the value.
      const rerun = await api('POST', `/api/v1/executions/${detail.id}/rerun`);
      expect(rerun.statusCode).toBe(422);
      expect(errorOf(rerun).details).toMatchObject({ errorCode: 'ENV_REQUIRED_MISSING' });
      expect(
        data<unknown[]>(await api('GET', `/api/v1/executions?actionId=${actionId}`)),
      ).toHaveLength(1);

      await setVariables(profile.id, [{ key: 'MUST_HAVE', value: 'v', required: true }]);
      expect((await runToEnd(actionId)).state).toBe('succeeded');
    });

    it('reports an inheritance cycle at run time as a conflict and creates no execution', async () => {
      const first = await createProfile('Loop A');
      const second = await createProfile('Loop B', { parentId: first.id });
      // The API refuses cycles; corrupt the stored data directly to prove run-time handling.
      fixture.server.projectsRuntime.database
        .prepare('UPDATE env_profiles SET parent_id = ? WHERE id = ?')
        .run(second.id, first.id);
      const actionId = await createCheckAction({});
      await selectProfile(actionId, second.id);

      const refused = await run(actionId);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused)).toMatchObject({
        code: 'CONFLICT',
        details: { errorCode: 'ENV_INHERITANCE_CYCLE' },
      });
      expect(data<unknown[]>(await api('GET', `/api/v1/executions?actionId=${actionId}`))).toEqual(
        [],
      );
    });

    it('gives the child the real values and keeps secrets out of every response', async () => {
      const profile = await createProfile('Real', { envFiles: ['.env.real', '.env.absent'] });
      await writeFile(join(fixture.projectPath, '.env.real'), 'FROM_FILE=file-value\n');
      await setVariables(profile.id, [
        { key: 'PLAIN_ONE', value: PLAIN },
        { key: 'SESSION_SALT', value: SECRET, secret: true },
      ]);
      const actionId = await createCheckAction({
        PLAIN_ONE: PLAIN,
        SESSION_SALT: SECRET,
        FROM_FILE: 'file-value',
        ONE_SHOT: 'override-1',
      });
      await selectProfile(actionId, profile.id);

      const preview = data<EnvPreviewDto>(
        await api('POST', `/api/v1/actions/${actionId}/env-preview`, {
          overrides: { ONE_SHOT: 'override-1' },
        }),
      );
      const byKey = Object.fromEntries(
        preview.variables.map((variable) => [variable.key, variable]),
      );
      expect(byKey.SESSION_SALT).toMatchObject({
        secret: true,
        source: { layer: 'profile', label: 'Real' },
      });
      expect(byKey.SESSION_SALT?.value).not.toBe(SECRET);
      expect(byKey.PLAIN_ONE?.value).toBe(PLAIN);
      expect(byKey.FROM_FILE).toMatchObject({
        value: 'file-value',
        source: { layer: 'envFile', label: '.env.real' },
      });
      expect(byKey.ONE_SHOT?.source.layer).toBe('run');
      expect(preview.warnings.join(' ')).toContain('.env.absent');
      expect(preview.missingRequired).toEqual([]);

      const detail = await runToEnd(actionId, { envOverrides: { ONE_SHOT: 'override-1' } });
      expect(detail.state).toBe('succeeded');
      const output = await outputOf(detail.id);
      expect(output).toContain('ENV_OK');
      expect(detail.environment.PLAIN_ONE).toBe(PLAIN);
      expect(detail.environment.SESSION_SALT).not.toBe(SECRET);
      expect(JSON.stringify(detail)).not.toContain('override-1-secret');

      await api('GET', `/api/v1/env-profiles/${profile.id}`);
      await api('GET', '/api/v1/env-profiles');
      await api('GET', `/api/v1/env-profiles/${profile.id}/history`);
      await api('GET', `/api/v1/env-profiles/${profile.id}/export`);
      await api('GET', `/api/v1/executions/${detail.id}`);
      await api('GET', '/api/v1/executions');

      // Responses (and the execution output) never carry the secret.
      expect(seen.filter((entry) => entry.includes(SECRET))).toEqual([]);
    });

    it('keeps the snapshot of an earlier execution after the profile changes', async () => {
      const profile = await createProfile('Snap');
      await setVariables(profile.id, [{ key: 'STAGE', value: 'one' }]);
      const actionId = await createCheckAction({ STAGE: 'one' });
      await selectProfile(actionId, profile.id);
      const first = await runToEnd(actionId);
      expect(first.environment.STAGE).toBe('one');

      await setVariables(profile.id, [{ key: 'STAGE', value: 'two' }]);
      const refetched = data<ExecutionDetailDto>(
        await api('GET', `/api/v1/executions/${first.id}`),
      );
      expect(refetched.environment.STAGE).toBe('one');

      const secondAction = await createCheckAction({ STAGE: 'two' });
      await selectProfile(secondAction, profile.id);
      const second = await runToEnd(secondAction);
      expect(second.environment.STAGE).toBe('two');
      expect(await outputOf(second.id)).toContain('ENV_OK');
    });
  });

  describe('selection and scoped variables', () => {
    it('selects, reads and clears the profile of an action', async () => {
      const profile = await createProfile('Pick');
      const actionId = await createCheckAction({});
      const none = await api('GET', `/api/v1/actions/${actionId}/env-profile`);
      expect(data(none)).toEqual({ actionId, profileId: null });
      await selectProfile(actionId, profile.id);
      expect(data(await api('GET', `/api/v1/actions/${actionId}/env-profile`))).toEqual({
        actionId,
        profileId: profile.id,
      });
      await selectProfile(actionId, null);
      expect(
        data<{ profileId: string | null }>(
          await api('GET', `/api/v1/actions/${actionId}/env-profile`),
        ).profileId,
      ).toBeNull();

      expect(
        (await api('PUT', '/api/v1/actions/nope/env-profile', { profileId: null })).statusCode,
      ).toBe(404);
      const unknownProfile = await api('PUT', `/api/v1/actions/${actionId}/env-profile`, {
        profileId: 'nope',
      });
      expect(unknownProfile.statusCode).toBe(404);
      expect(errorOf(unknownProfile).details).toMatchObject({ errorCode: 'ENV_PROFILE_NOT_FOUND' });
      expect((await api('PUT', `/api/v1/actions/${actionId}/env-profile`, {})).statusCode).toBe(
        400,
      );
      expect((await api('GET', '/api/v1/actions/nope/env-preview')).statusCode).toBe(404);
    });

    it('layers project and action variables over the profile and reports their sources', async () => {
      const profile = await createProfile('Layers');
      await setVariables(profile.id, [
        { key: 'LAYERED', value: 'profile' },
        { key: 'PROJECT_ONLY', value: 'p' },
      ]);
      const actionId = await createCheckAction({ LAYERED: 'action', PROJECT_ONLY: 'project' });
      await selectProfile(actionId, profile.id);

      const projectEnv = await api('PUT', `/api/v1/projects/${fixture.projectId}/env`, {
        variables: [
          { key: 'PROJECT_ONLY', value: 'project' },
          { key: 'LAYERED', value: 'project' },
        ],
      });
      expect(projectEnv.statusCode, projectEnv.body).toBe(200);
      expect(data<EnvProfileDetailDto>(projectEnv)).toMatchObject({
        scope: 'project',
        scopeId: fixture.projectId,
      });
      const actionEnv = await api('PUT', `/api/v1/actions/${actionId}/env`, {
        variables: [{ key: 'LAYERED', value: 'action' }],
      });
      expect(data<EnvProfileDetailDto>(actionEnv)).toMatchObject({
        scope: 'action',
        scopeId: actionId,
      });
      expect(
        data<EnvProfileDetailDto>(await api('GET', `/api/v1/projects/${fixture.projectId}/env`))
          .variables,
      ).toHaveLength(2);
      // Scoped profiles are not listed with the named ones.
      expect(
        data<EnvProfileDto[]>(await api('GET', '/api/v1/env-profiles')).map((p) => p.name),
      ).toEqual(['Layers']);

      const preview = data<EnvPreviewDto>(
        await api('GET', `/api/v1/actions/${actionId}/env-preview`),
      );
      const byKey = Object.fromEntries(
        preview.variables.map((variable) => [variable.key, variable]),
      );
      expect(byKey.LAYERED).toMatchObject({ value: 'action', source: { layer: 'action' } });
      // project < profile: the selected profile overrides the project value.
      expect(byKey.PROJECT_ONLY).toMatchObject({ value: 'p', source: { layer: 'profile' } });

      expect((await api('GET', '/api/v1/projects/nope/env')).statusCode).toBe(404);
      expect((await api('PUT', '/api/v1/actions/nope/env', { variables: [] })).statusCode).toBe(
        404,
      );
    });
  });

  describe('secrets', () => {
    async function profileWithSecret(): Promise<EnvProfileDto> {
      const profile = await createProfile('Secrets');
      await setVariables(profile.id, [
        { key: 'API_SALT', value: SECRET, secret: true },
        { key: 'PLAIN_ONE', value: PLAIN },
      ]);
      return profile;
    }

    it('reveals a secret only with confirmation, audits it and forbids caching', async () => {
      const profile = await profileWithSecret();
      const url = `/api/v1/env-profiles/${profile.id}/secrets/API_SALT/reveal`;

      const unconfirmed = await api('POST', url, {});
      expect(unconfirmed.statusCode).toBe(412);
      expect(errorOf(unconfirmed)).toMatchObject({
        code: 'CONFIRMATION_REQUIRED',
        details: { errorCode: 'CONFIRMATION_REQUIRED' },
      });
      expect(unconfirmed.body).not.toContain(SECRET);
      expect((await api('POST', url, { confirm: false })).statusCode).toBe(412);
      expect(
        data<EnvSecretAuditEntryDto[]>(await api('GET', '/api/v1/env-profiles/secret-audit')),
      ).toEqual([]);

      const revealed = await api('POST', url, { confirm: true });
      expect(revealed.statusCode).toBe(200);
      expect(revealed.headers['cache-control']).toBe('no-store');
      expect(data(revealed)).toEqual({ key: 'API_SALT', value: SECRET });

      const audit = data<EnvSecretAuditEntryDto[]>(
        await api('GET', `/api/v1/env-profiles/secret-audit?profileId=${profile.id}`),
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ profileId: profile.id, key: 'API_SALT', action: 'reveal' });
      expect(JSON.stringify(audit)).not.toContain(SECRET);

      const notSecret = await api(
        'POST',
        `/api/v1/env-profiles/${profile.id}/secrets/PLAIN_ONE/reveal`,
        { confirm: true },
      );
      expect(notSecret.statusCode).toBe(400);
      const unknownKey = await api(
        'POST',
        `/api/v1/env-profiles/${profile.id}/secrets/NOPE/reveal`,
        { confirm: true },
      );
      expect(unknownKey.statusCode).toBe(404);
      const unknownProfile = await api(
        'POST',
        '/api/v1/env-profiles/nope/secrets/API_SALT/reveal',
        { confirm: true },
      );
      expect(unknownProfile.statusCode).toBe(404);

      // Everything except the reveal response is free of the secret.
      for (const entry of seen) {
        if (entry.includes('/reveal -> ') && entry.includes('"value"')) continue;
        expect(entry, entry).not.toContain(SECRET);
      }
    });

    it('keeps secrets out of history and exports unless explicitly confirmed', async () => {
      const profile = await profileWithSecret();
      await api('PATCH', `/api/v1/env-profiles/${profile.id}`, { description: 'edited' });
      const history = data<EnvHistoryEntryDto[]>(
        await api('GET', `/api/v1/env-profiles/${profile.id}/history`),
      );
      expect(history.length).toBeGreaterThan(0);
      expect(JSON.stringify(history)).not.toContain(SECRET);
      expect(
        (await api('GET', `/api/v1/env-profiles/${profile.id}/history?limit=0`)).statusCode,
      ).toBe(400);

      const exported = await api('GET', `/api/v1/env-profiles/${profile.id}/export`);
      expect(exported.statusCode).toBe(200);
      expect(exported.body).not.toContain(SECRET);
      const plain = data<EnvProfileExport>(exported);
      expect(plain).toMatchObject({
        format: 'dwp-env-profile',
        version: 1,
        includesSecrets: false,
      });
      expect(plain.variables.find((variable) => variable.key === 'API_SALT')).toMatchObject({
        value: null,
        secret: true,
      });
      expect(plain.variables.find((variable) => variable.key === 'PLAIN_ONE')?.value).toBe(PLAIN);
      expect(
        data<EnvSecretAuditEntryDto[]>(await api('GET', '/api/v1/env-profiles/secret-audit')),
      ).toEqual([]);

      const refused = await api(
        'GET',
        `/api/v1/env-profiles/${profile.id}/export?includeSecrets=true`,
      );
      expect(refused.statusCode).toBe(412);
      expect(errorOf(refused).code).toBe('CONFIRMATION_REQUIRED');
      expect(refused.body).not.toContain(SECRET);
      expect(
        (await api('GET', `/api/v1/env-profiles/${profile.id}/export?includeSecrets=maybe`))
          .statusCode,
      ).toBe(400);

      const full = await api(
        'GET',
        `/api/v1/env-profiles/${profile.id}/export?includeSecrets=true&confirm=true`,
      );
      expect(full.statusCode).toBe(200);
      expect(full.headers['cache-control']).toBe('no-store');
      expect(data<EnvProfileExport>(full)).toMatchObject({ includesSecrets: true });
      expect(data<EnvProfileExport>(full).variables.find((v) => v.key === 'API_SALT')?.value).toBe(
        SECRET,
      );
      const audit = data<EnvSecretAuditEntryDto[]>(
        await api('GET', '/api/v1/env-profiles/secret-audit'),
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ key: 'API_SALT', action: 'export' });
    });

    it('imports an export without overwriting and reports conflicts and invalid data', async () => {
      const profile = await profileWithSecret();
      const exported = data<EnvProfileExport>(
        await api('GET', `/api/v1/env-profiles/${profile.id}/export`),
      );

      const conflict = await api('POST', '/api/v1/env-profiles/import', { data: exported });
      expect(conflict.statusCode).toBe(409);
      expect(errorOf(conflict).details).toMatchObject({ errorCode: 'ENV_PROFILE_NAME_CONFLICT' });

      const renamed = await api('POST', '/api/v1/env-profiles/import', {
        data: exported,
        onConflict: 'rename',
      });
      expect(renamed.statusCode).toBe(201);
      const imported = data<EnvProfileDto>(renamed);
      expect(imported.name).toBe('Secrets (2)');
      const detail = data<EnvProfileDetailDto>(
        await api('GET', `/api/v1/env-profiles/${imported.id}`),
      );
      expect(detail.variables.find((variable) => variable.key === 'API_SALT')).toMatchObject({
        secret: true,
        hasValue: false,
      });
      expect(detail.variables.find((variable) => variable.key === 'PLAIN_ONE')?.value).toBe(PLAIN);
      // The original keeps its secret.
      const original = await api(
        'POST',
        `/api/v1/env-profiles/${profile.id}/secrets/API_SALT/reveal`,
        { confirm: true },
      );
      expect(data<{ value: string }>(original).value).toBe(SECRET);

      const full = data<EnvProfileExport>(
        await api(
          'GET',
          `/api/v1/env-profiles/${profile.id}/export?includeSecrets=true&confirm=true`,
        ),
      );
      const second = await api('POST', '/api/v1/env-profiles/import', {
        data: { ...full, name: 'Restored' },
      });
      expect(second.statusCode).toBe(201);
      const restoredId = data<EnvProfileDto>(second).id;
      const restored = await api(
        'POST',
        `/api/v1/env-profiles/${restoredId}/secrets/API_SALT/reveal`,
        { confirm: true },
      );
      expect(data<{ value: string }>(restored).value).toBe(SECRET);

      for (const bad of [
        { data: { format: 'other' } },
        {
          data: {
            ...exported,
            name: 'Dup keys',
            variables: [exported.variables[0], exported.variables[0]],
          },
        },
        { data: { ...exported, name: 'No parent', parentName: 'Does not exist' } },
        {},
      ]) {
        const response = await api('POST', '/api/v1/env-profiles/import', bad);
        expect(response.statusCode, JSON.stringify(bad)).toBe(400);
        expect(errorOf(response).code).toBe('VALIDATION_FAILED');
      }
      expect(
        data<EnvProfileDto[]>(await api('GET', '/api/v1/env-profiles'))
          .map((p) => p.name)
          .sort(),
      ).toEqual(['Restored', 'Secrets', 'Secrets (2)']);
    });
  });
});
