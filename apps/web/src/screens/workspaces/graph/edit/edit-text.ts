import type { WorkspaceGraphIssueDto, WorkspaceGraphWarningDto } from '@dwp/contracts';
import { translateDynamic } from '../../../../i18n';
import { EDGE_CONDITIONS } from '../graph-model';
import { conditionLabel } from '../graph-text';

// Sentences for what `POST /graph/validate` reports (the codes are in `docs/17`), named after the
// members of the draft.

type Names = (memberId: string) => string;

const arrow = (ids: readonly string[], nameOf: Names): string =>
  ids.map((id) => nameOf(id)).join(' → ');

export function issueText(issue: WorkspaceGraphIssueDto, nameOf: Names): string {
  return translateDynamic(`wsdag.edit.issue.${issue.code}`, {
    member: issue.memberId ? nameOf(issue.memberId) : '',
    dependency: issue.dependsOnMemberId ? nameOf(issue.dependsOnMemberId) : '',
    cycle: arrow(issue.cycle ?? [], nameOf),
  });
}

export function warningText(warning: WorkspaceGraphWarningDto, nameOf: Names): string {
  const params = { ...(warning.params ?? {}) };
  const condition = params.condition;
  if (typeof condition === 'string' && (EDGE_CONDITIONS as readonly string[]).includes(condition)) {
    params.condition = conditionLabel(condition as (typeof EDGE_CONDITIONS)[number]);
  }
  return translateDynamic(`wsdag.edit.warning.${warning.code}`, {
    ...params,
    member: warning.memberId ? nameOf(warning.memberId) : '',
    dependency: warning.dependsOnMemberId ? nameOf(warning.dependsOnMemberId) : '',
  });
}
