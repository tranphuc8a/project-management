import { describe, expect, it } from 'vitest';
import { issueText, warningText } from '../../../../src/screens/workspaces/graph/edit/edit-text';

const names: Record<string, string> = { a: 'API', b: 'Web', c: 'DB' };
const nameOf = (id: string) => names[id] ?? id;

describe('issueText / warningText', () => {
  it('names the members of a cycle in order', () => {
    expect(issueText({ code: 'cycle', cycle: ['a', 'b', 'c', 'a'] }, nameOf)).toContain(
      'API → Web → DB → API',
    );
  });

  it('names the member and dependency of a duplicate edge', () => {
    const text = issueText(
      { code: 'duplicate_dependency', memberId: 'b', dependsOnMemberId: 'a' },
      nameOf,
    );
    expect(text).toContain('Web');
    expect(text).toContain('API');
  });

  it('writes the numbers of a retry warning and the condition of an edge warning', () => {
    const retry = warningText(
      {
        code: 'retry_multiplies_action_attempts',
        memberId: 'a',
        params: { attempts: 3, actionAttempts: 2, total: 6 },
      },
      nameOf,
    );
    expect(retry).toContain('API');
    expect(retry).toContain('6');
    const waits = warningText(
      {
        code: 'edge_waits_for_exit',
        memberId: 'b',
        dependsOnMemberId: 'a',
        params: { condition: 'on_success' },
      },
      nameOf,
    );
    expect(waits).toContain('khi thành công');
    expect(waits).not.toContain('on_success');
  });

  it('has a sentence for every code the server can send', async () => {
    const { WORKSPACE_GRAPH_ISSUE_CODES, WORKSPACE_GRAPH_WARNING_CODES } =
      await import('@dwp/contracts');
    for (const code of WORKSPACE_GRAPH_ISSUE_CODES) {
      expect(issueText({ code }, nameOf)).not.toMatch(/wsdag\.edit\.issue/);
    }
    for (const code of WORKSPACE_GRAPH_WARNING_CODES) {
      expect(warningText({ code }, nameOf)).not.toMatch(/wsdag\.edit\.warning/);
    }
  });
});
