import { describe, expect, it } from 'vitest';
import { ensureReadPerformanceIndexes, openDatabase } from '../src/database';

const plan = (database: ReturnType<typeof openDatabase>, sql: string) =>
  database
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(25, 0)
    .map((row) => String(row.detail))
    .join(' | ');

describe('read performance indexes', () => {
  it('are created on open, and creating them again changes nothing', () => {
    const database = openDatabase(':memory:');
    const names = () =>
      (
        database.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as {
          name: string;
        }[]
      ).map((row) => row.name);
    expect(names()).toEqual(expect.arrayContaining(['executions_queued', 'workflow_runs_queued']));
    const before = names().sort();
    ensureReadPerformanceIndexes(database);
    expect(names().sort()).toEqual(before);
    database.close();
  });

  it('let the global newest-first lists read the index instead of sorting the table', () => {
    const database = openDatabase(':memory:');
    // The exact statements of ExecutionsRepository.listExecutions / WorkflowsRepository.listRuns.
    expect(
      plan(
        database,
        'SELECT * FROM executions ORDER BY queued_at DESC, rowid DESC LIMIT ? OFFSET ?',
      ),
    ).toMatch(/USING INDEX executions_queued/);
    expect(
      plan(
        database,
        'SELECT * FROM workflow_runs ORDER BY queued_at DESC, rowid DESC LIMIT ? OFFSET ?',
      ),
    ).toMatch(/USING INDEX workflow_runs_queued/);
    database.close();
  });
});
