import { useMemo, useState, type KeyboardEvent } from 'react';
import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Select, Typography } from 'antd';
import type { GitCommitSummary, GitRebaseTodoAction } from '@dwp/contracts';
import type { GitTarget } from '../../../api/git-target';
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
  todoActionText,
  toRequestTodo,
  type TodoRow,
  type TodoSummary,
} from './todo-model';
import './advanced.css';

/** What the todo will do to history; shown above the server's own description in the dialog. */
export function TodoSummaryView({ summary, onto }: { summary: TodoSummary; onto: string }) {
  return (
    <div className="dwp-adv-todo-summary" aria-label="Tóm tắt thay đổi lịch sử">
      <Typography.Text strong>
        Rebase {summary.total} commit lên <code>{onto}</code>. Mọi commit được áp dụng lại sẽ có mã
        (sha) mới.
      </Typography.Text>
      <ul>
        {summary.dropped.length > 0 ? (
          <li>
            <strong>Bị bỏ (biến mất khỏi nhánh):</strong>
            <ul aria-label="Commit bị bỏ">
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
            <strong>Gộp vào</strong> <code>{group.target.shortSha}</code> {group.target.subject}:
            <ul aria-label={`Commit gộp vào ${group.target.shortSha}`}>
              {group.members.map((row) => (
                <li key={row.key}>
                  <code>{row.shortSha}</code> {row.subject} ({row.action})
                </li>
              ))}
            </ul>
          </li>
        ))}
        {summary.reworded.length > 0 ? (
          <li>
            <strong>Đổi message:</strong>
            <ul aria-label="Commit đổi message">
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
            <strong>Dừng lại để sửa sau commit:</strong>{' '}
            {summary.edits.map((row) => row.shortSha).join(', ')}
          </li>
        ) : null}
        {summary.reordered ? (
          <li>
            <strong>Đổi thứ tự.</strong> Thứ tự mới (cũ nhất trước):{' '}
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
  const original = useMemo(() => buildTodo(commitsNewestFirst), [commitsNewestFirst]);
  const [rows, setRows] = useState<TodoRow[]>(original);
  const destructive = useAdvancedDestructive(target, actions);
  const check = checkTodo(rows, original);
  const summary = summarizeTodo(rows, original);

  const onRowKeyDown = (event: KeyboardEvent<HTMLLIElement>, key: string) => {
    if (!event.altKey) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      setRows((current) => moveRow(current, key, event.key === 'ArrowUp' ? -1 : 1));
    }
  };

  if (original.length === 0) {
    return (
      <Alert
        type="info"
        showIcon
        role="status"
        title="Không có commit nào để rebase"
        description={`Nhánh hiện tại không có commit nào ngoài ${onto}.`}
      />
    );
  }

  return (
    <div className="dwp-adv-todo">
      <Typography.Text type="secondary">
        Cũ nhất ở trên, chạy trước. Đổi hành động ở từng dòng; dùng nút lên/xuống (hoặc Alt + mũi
        tên khi đang ở dòng) để đổi thứ tự.
      </Typography.Text>
      <ol className="dwp-adv-todo-list" aria-label="Danh sách commit của rebase tương tác">
        {rows.map((row, index) => {
          return (
            <li
              key={row.key}
              className={`dwp-adv-todo-row is-${row.action}`}
              data-sha={row.sha}
              onKeyDown={(event) => onRowKeyDown(event, row.key)}
            >
              <div className="dwp-adv-todo-move">
                <Button
                  size="small"
                  icon={<ArrowUpOutlined />}
                  aria-label={`Đưa commit ${row.shortSha} lên (chạy sớm hơn)`}
                  disabled={index === 0}
                  onClick={() => setRows((current) => moveRow(current, row.key, -1))}
                />
                <Button
                  size="small"
                  icon={<ArrowDownOutlined />}
                  aria-label={`Đưa commit ${row.shortSha} xuống (chạy muộn hơn)`}
                  disabled={index === rows.length - 1}
                  onClick={() => setRows((current) => moveRow(current, row.key, 1))}
                />
              </div>
              <div className="dwp-adv-todo-main">
                <span className="dwp-adv-todo-title">
                  <code>{row.shortSha}</code> <span className="dwp-adv-subject">{row.subject}</span>
                  {row.isMerge ? <strong> (commit merge)</strong> : null}
                </span>
                <Select<GitRebaseTodoAction>
                  className="dwp-adv-todo-action"
                  aria-label={`Hành động của commit ${row.shortSha}`}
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
                        ? `Message mới của ${row.shortSha}`
                        : `Message sau khi gộp vào ${row.shortSha} (không bắt buộc)`
                    }
                    placeholder={
                      row.action === 'reword'
                        ? 'Message mới'
                        : 'Message của commit gộp (để trống = giữ message máy chủ tạo)'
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
          title="Danh sách chưa hợp lệ"
          description={
            <ul className="dwp-adv-problems" aria-label="Điểm chưa hợp lệ">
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
          Xem hậu quả và xác nhận…
        </Button>
        <Button onClick={() => setRows(original)} disabled={rows === original}>
          Đặt lại danh sách
        </Button>
        {check.unchanged ? (
          <Typography.Text type="secondary" className="dwp-adv-hint">
            Chưa có thay đổi nào so với rebase thường (tất cả pick, giữ thứ tự).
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
