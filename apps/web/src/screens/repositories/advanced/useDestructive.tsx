import { App as AntdApp } from 'antd';
import { translateGitText } from '../git-consequences';
import type { GitTarget } from '../../../api/git-target';
import { useDestructiveFlow } from '../DestructiveDialog';
import type { AdvancedActions } from './useAdvancedAction';

/**
 * The destructive flow (describe -> dialog with consequences -> single-use token -> execute) bound
 * to a repository and to the tab's action state: success refreshes everything and shows the
 * summary; a failure (for example a rebase that stopped on conflicts) refreshes the repository
 * state and is reported by the tab, never retried.
 */
export function useAdvancedDestructive(target: GitTarget, actions: AdvancedActions) {
  const { message } = AntdApp.useApp();
  return useDestructiveFlow(
    target,
    async (result) => {
      await actions.complete(result);
      void message.success(translateGitText(result.summary));
    },
    (error) => {
      void actions.fail(error);
    },
  );
}
