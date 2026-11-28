import type { ReactNode } from 'react';
import { Button } from 'antd';
import type { GitCommitDetail } from '@dwp/contracts';
import { shortSha } from './advanced-model';

/** The detail header's controls: the action menu and, when a comparison point is set, compare. */
export function CommitActionsBar({
  trigger,
  compareSha,
  detail,
  onCompare,
}: {
  trigger: ReactNode;
  compareSha: string | null;
  detail: GitCommitDetail;
  onCompare: () => void;
}) {
  return (
    <div className="dwp-adv-actions">
      {trigger}
      {compareSha && compareSha !== detail.sha ? (
        <Button size="small" onClick={onCompare}>
          So sánh với {shortSha(compareSha)}
        </Button>
      ) : null}
    </div>
  );
}
