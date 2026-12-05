import { memo } from 'react';
import { Button } from 'antd';
import { MoreOutlined } from '@ant-design/icons';
import { useT } from '../../../../i18n';
import { contextKey } from './action-context';
import type { ActionContext } from './node-actions';
import { useNodeActions } from './node-actions-context';
import './detail.css';

/**
 * The "..." button of a row of the run table (List tab): the same menu as on the canvas, built
 * from the row's own state. Memoised by what decides the menu, so a delta for one member renders
 * one button.
 */
export const RowActions = memo(
  function RowActions({
    memberId,
    label,
    ctx,
  }: {
    memberId: string;
    label: string;
    ctx: ActionContext;
  }) {
    const { t } = useT();
    const actions = useNodeActions();
    if (!actions) return null;
    return (
      <Button
        size="small"
        icon={<MoreOutlined aria-hidden="true" />}
        aria-haspopup="menu"
        aria-label={t('wsdag.table.actionsFor', { label })}
        data-testid={`row-actions-${memberId}`}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          actions.openMenu(memberId, ctx, { x: box.left, y: box.bottom + 4 }, event.currentTarget);
        }}
      />
    );
  },
  (before, after) =>
    before.memberId === after.memberId &&
    before.label === after.label &&
    contextKey(before.ctx) === contextKey(after.ctx),
);
