// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AlertDto, EventDto } from '@dwp/contracts';
import { setLanguagePreference } from '../../src/i18n';
import { eventBody, eventTitle } from '../../src/screens/notifications/notifications-model';
import { alertDetail, alertTitle } from '../../src/screens/overview/overview-model';

beforeEach(() => {
  window.localStorage.clear();
  setLanguagePreference('vi');
});
afterEach(() => {
  setLanguagePreference('vi');
  window.localStorage.clear();
});

const event = (
  extra: Partial<EventDto>,
): Pick<EventDto, 'title' | 'body' | 'titleKey' | 'bodyKey' | 'params'> => ({
  title: 'Build failed',
  body: 'Demo: Exited with code 2.',
  ...extra,
});

describe('event wording by code', () => {
  const coded = event({
    titleKey: 'execution_failed',
    bodyKey: 'execution_exit_code',
    params: { action: 'Build', project: 'Demo', code: 2 },
  });

  it('words a coded event in the language in use, with the project in front of the body', () => {
    expect(eventTitle(coded)).toBe('Build thất bại');
    expect(eventBody(coded)).toBe('Demo: Thoát với mã 2.');
    setLanguagePreference('en');
    expect(eventTitle(coded)).toBe('Build failed');
    expect(eventBody(coded)).toBe('Demo: Exited with code 2.');
  });

  it('shows an event recorded without codes, or with an unknown code, as stored', () => {
    expect(eventTitle(event({}))).toBe('Build failed');
    expect(eventBody(event({}))).toBe('Demo: Exited with code 2.');
    const unknown = event({ titleKey: 'brand_new' as never, bodyKey: 'brand_new' as never });
    expect(eventTitle(unknown)).toBe('Build failed');
    expect(eventBody(unknown)).toBe('Demo: Exited with code 2.');
  });

  it('words the workspace, workflow, orphan and port events', () => {
    setLanguagePreference('en');
    expect(
      eventTitle(
        event({ titleKey: 'workspace_run_failed', params: { name: 'Stack', operation: 'start' } }),
      ),
    ).toBe('Workspace Stack start failed');
    expect(
      eventTitle(
        event({ titleKey: 'workspace_run_partial_unnamed', params: { operation: 'stop' } }),
      ),
    ).toBe('Workspace stop finished with problems');
    expect(
      eventTitle(event({ titleKey: 'workflow_run_succeeded', params: { workflow: 'Release' } })),
    ).toBe('Workflow Release finished');
    expect(
      eventBody(event({ bodyKey: 'port_owner', params: { port: 3000, command: 'vite', pid: 7 } })),
    ).toBe('vite (pid 7) holds the port.');
    setLanguagePreference('vi');
    expect(eventTitle(event({ titleKey: 'port_conflict', params: { port: 3000 } }))).toBe(
      'Cổng 3000 đang bị chiếm',
    );
  });
});

describe('alert wording by code', () => {
  const alert = (extra: Partial<AlertDto>): AlertDto => ({
    id: 'a',
    kind: 'process_orphan',
    severity: 'warning',
    title: '2 orphan processes',
    detail: 'Started by the portal.',
    projectId: null,
    executionId: null,
    at: null,
    ...extra,
  });

  it('translates by code and picks the plural variant from `count`', () => {
    const orphans = alert({
      titleKey: 'process_orphans',
      detailKey: 'orphans_unowned',
      params: { count: 1 },
    });
    expect(alertTitle(orphans)).toBe('1 process mất theo dõi');
    setLanguagePreference('en');
    expect(alertTitle(orphans)).toBe('1 orphan process');
    expect(alertTitle({ ...orphans, params: { count: 2 } })).toBe('2 orphan processes');
    expect(alertDetail(orphans)).toContain('no execution controls them');
  });

  it('keeps the server text without a code', () => {
    expect(alertTitle(alert({}))).toBe('2 orphan processes');
    expect(alertDetail(alert({}))).toBe('Started by the portal.');
    expect(alertTitle(alert({ titleKey: 'threshold_cpu', params: { value: 97 } }))).toBe(
      'CPU đang dùng 97%',
    );
  });
});
