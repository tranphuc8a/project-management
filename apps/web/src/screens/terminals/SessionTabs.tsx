import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Button, Input, Popconfirm, Select, Tooltip } from 'antd';
import { CheckOutlined, CloseOutlined, DeleteOutlined, EditOutlined } from '@ant-design/icons';
import type { TerminalSessionDto } from '@dwp/contracts';
import { statusTokens } from '../../design-system/theme';
import { useDwpTheme } from '../../design-system/ThemeProvider';
import { useT } from '../../i18n';
import { closeKind, sessionDot, sessionStateLabel } from './terminal-model';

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
/** Which process-status colour each tab dot borrows (the same palette as the pane footer). */
const DOT_STATE = { live: 'Running', idle: 'Exited', warn: 'Orphan', off: 'Stopped' } as const;

/** Confirmation of removing an exited session: its saved output is deleted with it. */
export function DeleteOutputConfirm({
  onConfirm,
  children,
}: {
  onConfirm: () => void;
  children: ReactElement;
}) {
  const { t } = useT();
  return (
    <Popconfirm
      title={t('terminals.close.deleteOutputTitle')}
      description={t('terminals.close.deleteOutputDescription')}
      okText={t('terminals.close.deleteOutputOk')}
      cancelText={t('terminals.close.keep')}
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
  const { t } = useT();
  const kind = closeKind(session);
  if (kind === 'stop') {
    return (
      <Popconfirm
        title={t('terminals.close.stopTitle', { name: session.name })}
        description={t('terminals.close.stopDescription')}
        okText={t('terminals.close.stopOk')}
        cancelText={t('terminals.close.keep')}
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
          aria-label={t('terminals.close.aria', { name: session.name })}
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
      aria-label={t('terminals.close.deleteAria', { name: session.name })}
      {...(kind === 'remove' ? { onClick: () => onClose(session) } : {})}
    />
  );
  if (kind === 'delete-output') {
    return <DeleteOutputConfirm onConfirm={() => onClose(session)}>{button}</DeleteOutputConfirm>;
  }
  // Lost: no output is left to lose, so removing the record needs no confirmation.
  return <Tooltip title={t('terminals.close.lostTip')}>{button}</Tooltip>;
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
  const { t } = useT();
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
        aria-label={t('terminals.tabs.renameInput', { name: session.name })}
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
        aria-label={t('terminals.tabs.save')}
        disabled={!valid}
        loading={pending}
      />
      <Button
        size="small"
        icon={<CloseOutlined aria-hidden="true" />}
        aria-label={t('terminals.tabs.cancel')}
        onClick={onCancel}
      />
    </form>
  );
}

/**
 * Named session tabs in one row (the TermBar's left part). Each session is a button (not a
 * role=tab: the rename and close buttons next to it are separate controls, which a tablist cannot
 * contain) with a status dot; a double-click or F2 renames it. Narrow screens use a select.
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
  const { t } = useT();
  const { mode } = useDwpTheme();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const dotColor = (state: TerminalSessionDto['state']) =>
    statusTokens[mode].process[DOT_STATE[sessionDot(state)]].color;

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
      <nav className="dwp-term-tabs-narrow" aria-label={t('terminals.tabs.aria')}>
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
            aria-label={t('terminals.tabs.select')}
            value={activeId ?? null}
            placeholder={t('terminals.tabs.placeholder')}
            onChange={onSelect}
            options={sessions.map((session) => ({
              value: session.id,
              label:
                session.state === 'running'
                  ? session.name
                  : t('terminals.tabs.withState', {
                      name: session.name,
                      state: sessionStateLabel(session.state),
                    }),
            }))}
          />
        )}
        {activeSession && !renamingSession ? (
          <>
            <Button
              type="text"
              size="small"
              icon={<EditOutlined aria-hidden="true" />}
              aria-label={t('terminals.tabs.renameFor', { name: activeSession.name })}
              onClick={() => setRenamingId(activeSession.id)}
            />
            <CloseControl session={activeSession} onClose={onClose} />
          </>
        ) : null}
      </nav>
    );
  }

  return (
    <nav className="dwp-term-tabs-nav" aria-label={t('terminals.tabs.aria')}>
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
                aria-keyshortcuts="F2"
                title={session.cwd}
                onClick={() => onSelect(session.id)}
                onDoubleClick={() => setRenamingId(session.id)}
                onKeyDown={(event) => {
                  if (event.key === 'F2') {
                    event.preventDefault();
                    setRenamingId(session.id);
                  }
                }}
              >
                <span
                  className="dwp-term-dot"
                  data-dot={sessionDot(session.state)}
                  style={{ ['--dwp-status-color' as string]: dotColor(session.state) }}
                  aria-hidden="true"
                />
                <span className="dwp-term-tab-name">{session.name}</span>
                {session.state !== 'running' ? (
                  <span className="dwp-term-tab-state">{sessionStateLabel(session.state)}</span>
                ) : null}
                {pane !== undefined && paneOf.size > 1 ? (
                  <span className="dwp-term-tab-pane">{t('terminals.tabs.pane', { n: pane })}</span>
                ) : null}
              </button>
              {active ? (
                <Tooltip title={t('terminals.tabs.renameTip')}>
                  <Button
                    type="text"
                    size="small"
                    className="dwp-term-tab-action"
                    icon={<EditOutlined aria-hidden="true" />}
                    aria-label={t('terminals.tabs.renameFor', { name: session.name })}
                    onClick={() => setRenamingId(session.id)}
                  />
                </Tooltip>
              ) : null}
              <CloseControl session={session} onClose={onClose} />
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
