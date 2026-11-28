import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Button, Input, Popconfirm, Select, Tooltip } from 'antd';
import { CheckOutlined, CloseOutlined, DeleteOutlined, EditOutlined } from '@ant-design/icons';
import type { TerminalSessionDto } from '@dwp/contracts';
import {
  closeKind,
  DELETE_OUTPUT_DESCRIPTION,
  DELETE_OUTPUT_TITLE,
  sessionStateLabel,
} from './terminal-model';

type Props = {
  sessions: TerminalSessionDto[];
  /** Session shown in the focused pane. */
  activeId: string | null;
  /** Panes (1-based) that show each session, for the "Pane n" hint. */
  paneOf: ReadonlyMap<string, number>;
  narrow: boolean;
  renamePending: boolean;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => Promise<void>;
  onClose: (session: TerminalSessionDto) => void;
};

const NAME_MAX = 100;

/** Confirmation of removing an exited session: its saved output is deleted with it. */
export function DeleteOutputConfirm({
  onConfirm,
  children,
}: {
  onConfirm: () => void;
  children: ReactElement;
}) {
  return (
    <Popconfirm
      title={DELETE_OUTPUT_TITLE}
      description={DELETE_OUTPUT_DESCRIPTION}
      okText="Xóa phiên"
      cancelText="Giữ lại"
      okButtonProps={{ danger: true }}
      placement="bottomRight"
      classNames={{ root: 'dwp-term-popconfirm' }}
      onConfirm={onConfirm}
    >
      {children}
    </Popconfirm>
  );
}

function CloseControl({
  session,
  onClose,
}: {
  session: TerminalSessionDto;
  onClose: (session: TerminalSessionDto) => void;
}) {
  const kind = closeKind(session);
  if (kind === 'stop') {
    return (
      <Popconfirm
        title={`Đóng terminal "${session.name}"?`}
        description="Thao tác này dừng shell và toàn bộ tiến trình nó đã chạy (kể cả tiến trình nền). Phần chưa lưu trong các chương trình đó sẽ mất."
        okText="Dừng và đóng"
        cancelText="Giữ lại"
        okButtonProps={{ danger: true }}
        placement="bottomRight"
        classNames={{ root: 'dwp-term-popconfirm' }}
        onConfirm={() => onClose(session)}
      >
        <Button
          type="text"
          size="small"
          className="dwp-term-tab-action"
          icon={<CloseOutlined aria-hidden="true" />}
          aria-label={`Đóng ${session.name}`}
        />
      </Popconfirm>
    );
  }
  const button = (
    <Button
      type="text"
      size="small"
      className="dwp-term-tab-action"
      icon={<DeleteOutlined aria-hidden="true" />}
      aria-label={`Xóa phiên ${session.name}`}
      {...(kind === 'remove' ? { onClick: () => onClose(session) } : {})}
    />
  );
  if (kind === 'delete-output') {
    return <DeleteOutputConfirm onConfirm={() => onClose(session)}>{button}</DeleteOutputConfirm>;
  }
  // Lost: no output is left to lose, so removing the record needs no confirmation.
  return <Tooltip title="Xóa phiên đã mất khỏi danh sách">{button}</Tooltip>;
}

function RenameForm({
  session,
  pending,
  onSubmit,
  onCancel,
}: {
  session: TerminalSessionDto;
  pending: boolean;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(session.name);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    inputRef.current?.select();
  }, []);
  const trimmed = value.trim();
  const valid = trimmed.length > 0 && trimmed.length <= NAME_MAX;
  const submit = () => {
    if (valid && !pending) onSubmit(trimmed);
  };
  return (
    <form
      className="dwp-term-rename"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Input
        ref={(node) => {
          inputRef.current = node?.input ?? null;
        }}
        size="small"
        value={value}
        maxLength={NAME_MAX}
        aria-label={`Tên mới cho ${session.name}`}
        status={valid ? '' : 'error'}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
        }}
      />
      <Button
        size="small"
        type="primary"
        htmlType="submit"
        icon={<CheckOutlined aria-hidden="true" />}
        aria-label="Lưu tên"
        disabled={!valid}
        loading={pending}
      />
      <Button
        size="small"
        icon={<CloseOutlined aria-hidden="true" />}
        aria-label="Hủy đổi tên"
        onClick={onCancel}
      />
    </form>
  );
}

/**
 * Named session tabs. Each session is a button (not a role=tab: the rename and close buttons next
 * to it are separate controls, which a tablist cannot contain). Narrow screens use a select.
 */
export function SessionTabs({
  sessions,
  activeId,
  paneOf,
  narrow,
  renamePending,
  onSelect,
  onRename,
  onClose,
}: Props) {
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const submitRename = async (id: string, name: string) => {
    try {
      await onRename(id, name);
      setRenamingId(null);
    } catch {
      // The owner reports the error; the form stays open so the name can be corrected.
    }
  };

  const renamingSession = sessions.find((session) => session.id === renamingId) ?? null;
  const activeSession = sessions.find((session) => session.id === activeId) ?? null;

  if (narrow) {
    return (
      <nav className="dwp-term-tabs-narrow" aria-label="Phiên terminal">
        {renamingSession ? (
          <RenameForm
            session={renamingSession}
            pending={renamePending}
            onSubmit={(name) => void submitRename(renamingSession.id, name)}
            onCancel={() => setRenamingId(null)}
          />
        ) : (
          <Select
            className="dwp-term-session-select"
            aria-label="Chọn phiên terminal"
            value={activeId ?? null}
            placeholder="Chọn phiên"
            onChange={onSelect}
            options={sessions.map((session) => ({
              value: session.id,
              label:
                session.state === 'running'
                  ? session.name
                  : `${session.name} (${sessionStateLabel(session.state)})`,
            }))}
          />
        )}
        {activeSession && !renamingSession ? (
          <>
            <Button
              type="text"
              size="small"
              icon={<EditOutlined aria-hidden="true" />}
              aria-label={`Đổi tên ${activeSession.name}`}
              onClick={() => setRenamingId(activeSession.id)}
            />
            <CloseControl session={activeSession} onClose={onClose} />
          </>
        ) : null}
      </nav>
    );
  }

  return (
    <nav aria-label="Phiên terminal">
      <ul className="dwp-term-tabs">
        {sessions.map((session) => {
          const active = session.id === activeId;
          const pane = paneOf.get(session.id);
          if (renamingId === session.id) {
            return (
              <li key={session.id} className="dwp-term-tab is-renaming">
                <RenameForm
                  session={session}
                  pending={renamePending}
                  onSubmit={(name) => void submitRename(session.id, name)}
                  onCancel={() => setRenamingId(null)}
                />
              </li>
            );
          }
          return (
            <li key={session.id} className={active ? 'dwp-term-tab is-active' : 'dwp-term-tab'}>
              <button
                type="button"
                className="dwp-term-tab-main"
                aria-current={active ? 'true' : undefined}
                title={session.cwd}
                onClick={() => onSelect(session.id)}
              >
                <span className="dwp-term-tab-name">{session.name}</span>
                {session.state !== 'running' ? (
                  <span className="dwp-term-tab-state">{sessionStateLabel(session.state)}</span>
                ) : null}
                {pane !== undefined && paneOf.size > 1 ? (
                  <span className="dwp-term-tab-pane">Pane {pane}</span>
                ) : null}
              </button>
              <Tooltip title="Đổi tên">
                <Button
                  type="text"
                  size="small"
                  className="dwp-term-tab-action"
                  icon={<EditOutlined aria-hidden="true" />}
                  aria-label={`Đổi tên ${session.name}`}
                  onClick={() => setRenamingId(session.id)}
                />
              </Tooltip>
              <CloseControl session={session} onClose={onClose} />
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
