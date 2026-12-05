import { useState } from 'react';
import { Button } from 'antd';
import { EyeOutlined } from '@ant-design/icons';
import { useT } from '../../../../i18n';
import { PlanDialog } from './PlanDialog';

/** "Xem trước" in the run bar: opens the dry-run dialog. Works while a run is active too. */
export function PlanButton({
  workspaceId,
  labelOf,
}: {
  workspaceId: string;
  labelOf: (memberId: string) => string;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="small"
        icon={<EyeOutlined aria-hidden="true" />}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {t('wsdag.plan.button')}
      </Button>
      {open ? (
        <PlanDialog workspaceId={workspaceId} labelOf={labelOf} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
