import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import {
  EventsRepository,
  InvalidEventCursorError,
  severitiesFrom,
} from '../../src/repositories/events';

describe('EventsRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: EventsRepository;

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new EventsRepository(database);
  });
  afterEach(() => database.close());

  const add = (overrides: Partial<Parameters<EventsRepository['insert']>[0]> = {}) =>
    repository.insert({
      severity: 'info',
      type: 'test.event',
      title: 'Something happened',
      ...overrides,
    });

  it('stores events without any foreign key to projects or executions', () => {
    const { event, created } = add({
      severity: 'error',
      projectId: 'gone-project',
      executionId: 'gone-execution',
      workspaceId: 'gone-workspace',
      body: 'details',
      data: { exitCode: 2 },
      createdAt: 100,
    });
    expect(created).toBe(true);
    expect(event).toMatchObject({
      severity: 'error',
      projectId: 'gone-project',
      executionId: 'gone-execution',
      workspaceId: 'gone-workspace',
      body: 'details',
      data: { exitCode: 2 },
      notified: false,
      browserRequested: false,
      deliveredVia: 'in-app',
      browserPermission: null,
      createdAt: 100,
      readAt: null,
    });
    expect(repository.get(event.id)).toEqual(event);
    expect(repository.get('missing')).toBeNull();
  });

  it('rejects an unknown severity and a blank title', () => {
    expect(() => add({ severity: 'fatal' as never })).toThrow();
    expect(() => add({ title: '   ' })).toThrow();
  });

  it('returns the existing event instead of inserting a duplicate key', () => {
    const first = add({ dedupeKey: 'execution:1', title: 'first' });
    const second = add({ dedupeKey: 'execution:1', title: 'second' });
    expect(second.created).toBe(false);
    expect(second.event.id).toBe(first.event.id);
    expect(second.event.title).toBe('first');
    expect(repository.count()).toBe(1);
    // events without a key are never deduplicated
    add();
    add();
    expect(repository.count()).toBe(3);
  });

  it('pages newest first with a stable cursor, including events that share a timestamp', () => {
    for (let index = 0; index < 7; index += 1) {
      add({ title: `event ${index}`, createdAt: index < 4 ? 10 : 20 + index });
    }
    const first = repository.list({ limit: 3 });
    expect(first.items.map((event) => event.title)).toEqual(['event 6', 'event 5', 'event 4']);
    expect(first.nextCursor).not.toBeNull();
    // an event arriving between page requests does not shift the older pages
    add({ title: 'newer', createdAt: 999 });
    const second = repository.list({ limit: 3, cursor: first.nextCursor ?? '' });
    expect(second.items.map((event) => event.title)).toEqual(['event 3', 'event 2', 'event 1']);
    const third = repository.list({ limit: 3, cursor: second.nextCursor ?? '' });
    expect(third.items.map((event) => event.title)).toEqual(['event 0']);
    expect(third.nextCursor).toBeNull();
    expect(() => repository.list({ cursor: 'not-a-cursor' })).toThrow(InvalidEventCursorError);
  });

  it('filters by severity, minimum severity, type, project, execution and read state', () => {
    add({ severity: 'info', type: 'a', projectId: 'p1' });
    add({ severity: 'warning', type: 'b', projectId: 'p1', executionId: 'e1' });
    add({ severity: 'error', type: 'a', projectId: 'p2', executionId: 'e2', notified: true });
    const titles = (filter: Parameters<EventsRepository['list']>[0]) =>
      repository.list(filter).items.map((event) => `${event.severity}/${event.type}`);

    expect(titles({ severity: 'warning' })).toEqual(['warning/b']);
    expect(titles({ minSeverity: 'warning' }).sort()).toEqual(['error/a', 'warning/b']);
    expect(titles({ type: 'a' }).sort()).toEqual(['error/a', 'info/a']);
    expect(titles({ projectId: 'p1' }).sort()).toEqual(['info/a', 'warning/b']);
    expect(titles({ executionId: 'e2' })).toEqual(['error/a']);
    expect(titles({ notifiedOnly: true })).toEqual(['error/a']);
    expect(severitiesFrom('info')).toEqual(['info', 'warning', 'error']);
  });

  it('counts and marks unread notifications, never counting plain history events', () => {
    const first = add({ notified: true, projectId: 'p1' });
    add({ notified: true, projectId: 'p2' });
    add({ notified: false, projectId: 'p1' });
    expect(repository.countUnread()).toBe(2);
    expect(repository.countUnread({ projectId: 'p1' })).toBe(1);

    expect(repository.markRead([first.event.id], 500)).toBe(1);
    expect(repository.markRead([first.event.id], 600)).toBe(0);
    expect(repository.get(first.event.id)?.readAt).toBe(500);
    expect(repository.countUnread()).toBe(1);
    expect(repository.list({ unreadOnly: true, notifiedOnly: true }).items).toHaveLength(1);

    expect(repository.markAllRead({ notifiedOnly: true })).toBe(1);
    expect(repository.countUnread()).toBe(0);
    expect(repository.count({ unreadOnly: true })).toBe(1);
  });

  it('records delivery reported by the client', () => {
    const { event } = add({ notified: true, browserRequested: true });
    expect(event.browserRequested).toBe(true);
    const updated = repository.setDelivery(event.id, {
      permission: 'denied',
      deliveredVia: 'in-app',
    });
    expect(updated).toMatchObject({ browserPermission: 'denied', deliveredVia: 'in-app' });
    expect(
      repository.setDelivery('missing', { permission: 'denied', deliveredVia: 'in-app' }),
    ).toBe(null);
  });

  it('only keeps browser_requested for events that became notifications', () => {
    const { event } = add({ notified: false, browserRequested: true });
    expect(event.browserRequested).toBe(false);
  });

  it('prunes by age and by row count, newest kept', () => {
    for (let index = 1; index <= 10; index += 1) add({ title: `e${index}`, createdAt: index * 10 });
    expect(repository.prune({ before: 35 })).toBe(3);
    expect(repository.count()).toBe(7);
    expect(repository.prune({ keepLatest: 4 })).toBe(3);
    expect(repository.list().items.map((event) => event.title)).toEqual(['e10', 'e9', 'e8', 'e7']);
    expect(repository.prune({ keepLatest: 100 })).toBe(0);
    expect(repository.prune({ keepLatest: 0 })).toBe(4);
    expect(repository.count()).toBe(0);
  });
});
