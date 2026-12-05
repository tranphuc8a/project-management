import type { WorkspacePlanDto, WorkspacePlanWarningDto } from '@dwp/contracts';
import { translateDynamic } from '../../../../i18n';
import { warningText } from '../edit/edit-text';

// Wording of the dry-run (`POST /workspaces/:id/plan`): the server computes, the web only names.

type Names = (memberId: string) => string;

const GRAPH_WARNINGS = new Set([
  'edge_waits_for_exit',
  'retry_multiplies_action_attempts',
  'no_action',
]);

/** One sentence per warning of the plan; the three graph warnings share the editor's wording. */
export function planWarningText(
  warning: WorkspacePlanDto['warnings'][number],
  nameOf: Names,
): string {
  if (GRAPH_WARNINGS.has(warning.code)) {
    return warningText(warning as Parameters<typeof warningText>[0], nameOf);
  }
  return translateDynamic(`wsdag.plan.warn.${warning.code}`, {
    member: warning.memberId ? nameOf(warning.memberId) : '',
    dependency: warning.dependsOnMemberId ? nameOf(warning.dependsOnMemberId) : '',
  });
}

export function planSkipText(reason: WorkspacePlanDto['skipped'][number]['reason']): string {
  return translateDynamic(`wsdag.plan.skip.${reason}`);
}

/** The steps of each wave, in order, each with its details; empty waves cannot occur. */
export function planWaves(plan: WorkspacePlanDto): WorkspacePlanDto['steps'][] {
  const byId = new Map(plan.steps.map((step) => [step.memberId, step]));
  return plan.waves.map((wave) =>
    wave.flatMap((id) => {
      const step = byId.get(id);
      return step ? [step] : [];
    }),
  );
}

export type PlanWarning = WorkspacePlanWarningDto;
