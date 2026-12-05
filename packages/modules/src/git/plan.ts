import type { GitOperationRequest } from '@dwp/contracts';
import { isAdvancedRequest, planAdvancedOperation } from './advanced-planners';
import { OperationInProgressError } from './errors';
import { isAllowedWhileInProgress } from './operations';
import { planBasicOperation, type OperationPlan, type PlanContext } from './planners';

export { failure, type OperationPlan, type PlanContext } from './planners';

/**
 * Plans any operation. While a merge, rebase, cherry-pick or revert is in progress everything that
 * would move HEAD or rewrite the working tree is refused (`OPERATION_IN_PROGRESS`); continue, skip,
 * abort, resolve and the harmless operations stay available.
 */
export async function planOperation(
  ctx: PlanContext,
  request: GitOperationRequest,
): Promise<OperationPlan> {
  if (
    ctx.repoState.state !== 'idle' &&
    !isAllowedWhileInProgress(request.operation, {
      ...('checkout' in request && request.checkout !== undefined
        ? { checkout: request.checkout }
        : {}),
    })
  ) {
    throw new OperationInProgressError(request.operation, ctx.repoState);
  }
  return isAdvancedRequest(request)
    ? planAdvancedOperation(ctx, request)
    : planBasicOperation(ctx, request);
}
