import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Select, Typography } from 'antd';
import type { GitCommitSummary, GitRebaseTodoAction } from '@dwp/contracts';
import type { GitTarget } from '../../../api/git-target';
import { useT } from '../../../i18n';
import { useAdvancedDestructive } from './useDestructive';
import type { AdvancedActions } from './useAdvancedAction';
import {
  actionUsesMessage,
  buildTodo,
  checkTodo,
  hasHistoryEffect,
  moveRow,
  setAction,
  setMessage,
  summarizeTodo,
  TODO_ACTIONS,
  todoActionShort,
  todoActionText,
  toRequestTodo,
  type TodoRow,
  type TodoSummary,
} from './todo-model';
import './advanced.css';

/** What the todo will do to history; shown above the server's own description in the dialog. */
export function TodoSummaryView({ summary, onto }: { summary: TodoSummary; onto: string }) {
  const { t } = useT();
  return (
    <div className="dwp-adv-todo-summary" aria-label={t('adv.todoEd.summaryAria')}>
      <Typography.Text strong>
        {t('adv.todoEd.summary', { n: summary.total, onto })}
      </Typography.Text>
      <ul>
        {summary.dropped.length > 0 ? (
          <li>
            <strong>{t('adv.todoEd.dropped')}</strong>
            <ul aria-label={t('adv.todoEd.droppedAria')}>
              {summary.dropped.map((row) => (
                <li key={row.key}>
                  <code>{row.shortSha}</code> {row.subject}
                </li>
              ))}
            </ul>
          </li>
        ) : null}
        {summary.groups.map((group) => (
          <li key={group.target.key}>
            <strong>{t('adv.todoEd.squashInto')}</strong> <code>{group.target.shortSha}</code>{' '}
            {group.target.subject}:
            <ul aria-label={t('adv.todoEd.squashAria', { sha: group.target.shortSha })}>
              {group.members.map((row) => (
                <li key={row.key}>
                  <code>{row.shortSha}</code> {row.subject} ({todoActionShort[row.action]})
                </li>
              ))}
            </ul>
          </li>
        ))}
        {summary.reworded.length > 0 ? (
          <li>
            <strong>{t('adv.todoEd.reworded')}</strong>
            <ul aria-label={t('adv.todoEd.rewordedAria')}>
              {summary.reworded.map(({ row, oldSubject, newSubject }) => (
                <li key={row.key}>
                  <code>{row.shortSha}</code> “{oldSubject}” → “{newSubject}”
                </li>
              ))}
            </ul>
          </li>
        ) : null}
        {summary.edits.length > 0 ? (
          <li>
            <strong>{t('adv.todoEd.stopsAt')}</strong>{' '}
            {summary.edits.map((row) => row.shortSha).join(', ')}
          </li>
        ) : null}
        {summary.reordered ? (
          <li>
            <strong>{t('adv.todoEd.reordered')}</strong> {t('adv.todoEd.newOrder')}{' '}
            <code>{summary.newOrder.join(' → ')}</code>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/**
 * Interactive rebase editor: the commits of `onto..HEAD` oldest first, an action per row (pick,
 * reword, edit, squash, fixup, drop), reorder with buttons or Alt+Arrow, a message field where the
 * action uses one. Client checks mirror the server's REBASE_TODO_INVALID rules; "Mô tả" opens the
 * destructive dialog listing exactly what is dropped, merged and reordered.
 */
export function RebaseTodoEditor({
  target,
  actions,
  onto,
  commitsNewestFirst,
  disabledReason,
}: {
  target: GitTarget;
  actions: AdvancedActions;
  onto: string;
  commitsNewestFirst: readonly GitCommitSummary[];
  disabledReason: string | null;
}) {
  const { t } = useT();
  const original = useMemo(() => buildTodo(commitsNewestFirst), [commitsNewestFirst]);
  const [rows, setRows] = useState<TodoRow[]>(original);
  const destructive = useAdvancedDestructive(target, actions);
  const check = checkTodo(rows, original);
  const summary = summarizeTodo(rows, original);

  const list = useRef<HTMLOListElement | null>(null);
  const [announcement, setAnnouncement] = useState('');
  /** Which move button of which row should hold focus after the list re-rendered. */
  const refocus = useRef<{ key: string; direction: 'up' | 'down' } | null>(null);

  const move = (key: string, delta: -1 | 1) => {
    const next = moveRow(rows, key, delta);
    const position = next.findIndex((row) => row.key === key);
    const row = next[position];
    if (!row || next.every((item, index) => item.key === rows[index]?.key)) return;
    refocus.current = { key, direction: delta === -1 ? 'up' : 'down' };
    setRows(next);
    setAnnouncement(
      t('adv.todoEd.moved', { sha: row.shortSha, position: position + 1, total: next.length }),
    );
  };

  // After a move React re-orders the rows (the focused button may be re-inserted): put focus back
  // on the same button, or on its sibling when the row reached the top or bottom (disabled button).
  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    const rowElement = [...(list.current?.querySelectorAll<HTMLElement>('[data-sha]') ?? [])].find(
      (element) => element.dataset.sha === target.key,
    );
    const wanted = rowElement?.querySelector<HTMLButtonElement>(
      `[data-move="${target.direction}"]`,
    );
    const other = rowElement?.querySelector<HTMLButtonElement>(
      `[data-move="${target.direction === 'up' ? 'down' : 'up'}"]`,
    );
    (wanted && !wanted.disabled ? wanted : other)?.focus();
  }, [rows]);

  // Alt+Arrow only acts while focus is on a row's move buttons, never inside the action Select or
  // the message textarea (where Alt+Arrow belongs to the control).
  const onMoveKeyDown = (event: KeyboardEvent<HTMLElement>, key: string) => {
    if (!event.altKey) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      move(key, event.key === 'ArrowUp' ? -1 : 1);
    }
  };

  if (original.length === 0) {
    return (
      <Alert
        type="info"
        showIcon
        role="status"
        title={t('adv.todoEd.noCommits')}
        description={t('adv.todoEd.noCommitsHint', { onto })}
      />
    );
  }

  return (
    <div className="dwp-adv-todo">
      <Typography.Text type="secondary">{t('adv.todoEd.intro')}</Typography.Text>
      <div role="status" className="dwp-visually-hidden">
        {announcement}
      </div>
      <ol className="dwp-adv-todo-list" aria-label={t('adv.todoEd.listAria')} ref={list}>
        {rows.map((row, index) => {
          return (
            <li key={row.key} className={`dwp-adv-todo-row is-${row.action}`} data-sha={row.sha}>
              <div
                className="dwp-adv-todo-move"
                onKeyDown={(event) => onMoveKeyDown(event, row.key)}
              >
                <Button
                  size="small"
                  icon={<ArrowUpOutlined />}
                  aria-label={t('adv.todoEd.moveUp', { sha: row.shortSha })}
                  disabled={index === 0}
                  data-move="up"
                  onClick={() => move(row.key, -1)}
                />
                <Button
                  size="small"
                  icon={<ArrowDownOutlined />}
                  aria-label={t('adv.todoEd.moveDown', { sha: row.shortSha })}
                  disabled={index === rows.length - 1}
                  data-move="down"
                  onClick={() => move(row.key, 1)}
                />
              </div>
              <div className="dwp-adv-todo-main">
                <span className="dwp-adv-todo-title">
                  <code>{row.shortSha}</code> <span className="dwp-adv-subject">{row.subject}</span>
                  {row.isMerge ? <strong>{t('adv.todoEd.mergeCommit')}</strong> : null}
                </span>
                <Select<GitRebaseTodoAction>
                  className="dwp-adv-todo-action"
                  aria-label={t('adv.todoEd.actionOf', { sha: row.shortSha })}
                  value={row.action}
                  options={TODO_ACTIONS.map((action) => ({
                    value: action,
                    label: todoActionText[action].label,
                  }))}
                  onChange={(action) => setRows((current) => setAction(current, row.key, action))}
                  popupMatchSelectWidth={false}
                />
                {actionUsesMessage(row.action) ? (
                  <Input.TextArea
                    aria-label={
                      row.action === 'reword'
                        ? t('adv.todoEd.rewordAria', { sha: row.shortSha })
                        : t('adv.todoEd.squashMessageAria', { sha: row.shortSha })
                    }
                    placeholder={
                      row.action === 'reword'
                        ? t('adv.todoEd.rewordPlaceholder')
                        : t('adv.todoEd.squashPlaceholder')
                    }
                    autoSize={{ minRows: 1, maxRows: 5 }}
                    value={row.message}
                    onChange={(event) =>
                      setRows((current) => setMessage(current, row.key, event.target.value))
                    }
                  />
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {check.errors.length > 0 ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={t('adv.todoEd.invalid')}
          description={
            <ul className="dwp-adv-problems" aria-label={t('adv.todoEd.problemsAria')}>
              {check.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          }
        />
      ) : null}
      {check.warnings.map((warning) => (
        <Alert key={warning} type="warning" showIcon title={warning} />
      ))}
      <div className="dwp-adv-actions">
        <Button
          type="primary"
          disabled={
            check.errors.length > 0 ||
            check.unchanged ||
            disabledReason !== null ||
            !hasHistoryEffect(summary)
          }
          onClick={() =>
            destructive.start(
              {
                operation: 'rebaseInteractive',
                onto,
                todo: toRequestTodo(rows),
                onConflict: 'stop',
              },
              <TodoSummaryView summary={summary} onto={onto} />,
            )
          }
        >
          {t('adv.todoEd.review')}
        </Button>
        <Button onClick={() => setRows(original)} disabled={rows === original}>
          {t('adv.todoEd.reset')}
        </Button>
        {check.unchanged ? (
          <Typography.Text type="secondary" className="dwp-adv-hint">
            {t('adv.todoEd.unchanged')}
          </Typography.Text>
        ) : null}
        {disabledReason ? (
          <Typography.Text type="secondary" className="dwp-adv-hint">
            {disabledReason}
          </Typography.Text>
        ) : null}
      </div>
      {destructive.dialog}
    </div>
  );
}
