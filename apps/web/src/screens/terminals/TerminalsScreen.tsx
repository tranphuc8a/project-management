import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { App as AntdApp, Button } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TerminalSessionDto } from '@dwp/contracts';
import { listProjects, projectKeys } from '../../api/projects';
import {
  closeTerminalSession,
  fetchTerminalLog,
  listTerminalProfiles,
  listTerminalSessions,
  openTerminalSession,
  renameTerminalSession,
  saveTextFile,
  terminalKeys,
} from '../../api/terminals';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { usePageKind } from '../../design-system/layout';
import { useScrollFocusable } from '../../design-system/layout/useScrollFocusable';
import { useT } from '../../i18n';
import { noteLocationReplaced } from '../../shell/navigation';
import { NewTerminalModal, type NewTerminalValues } from './NewTerminalModal';
import { PaneGrid } from './PaneGrid';
import { ProfilesDrawer } from './ProfilesDrawer';
import { TermBar } from './TermBar';
import {
  describeTerminalError,
  focusPane,
  isTerminalUnavailable,
  loadLayout,
  loadSettings,
  moveFocus,
  orderSessions,
  reconcileLayout,
  removeSession,
  saveLayout,
  saveSettings,
  selectSession,
  setSplit,
  type TerminalErrorInfo,
  type TerminalLayout,
  type TerminalSettings,
} from './terminal-model';
import './terminals.css';

const POLL_CONNECTED_MS = 30_000;
const POLL_DISCONNECTED_MS = 5_000;
/** Initial size sent when a session opens; the pane sends the real one right after attaching. */
const OPEN_COLS = 120;
const OPEN_ROWS = 30;

function useNarrowScreen(maxWidth = 768): boolean {
  const query = `(max-width: ${maxWidth}px)`;
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setNarrow(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return narrow;
}

/** Loading, empty and error states: a region of their own so a short window can scroll them. */
function StateRegion({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollFocusable(ref);
  return (
    <div className="dwp-term-state dwp-scroll" ref={ref}>
      {children}
    </div>
  );
}

export function TerminalsScreen({ initialId }: { initialId: string | null }) {
  // The panes fill the page and own their scrolling; Focus must not turn the page into a flow.
  usePageKind('workbench');
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const socketStatus = useRealtimeStatus();
  const narrow = useNarrowScreen();

  const [layout, setLayout] = useState<TerminalLayout>(loadLayout);
  const [settings, setSettings] = useState<TerminalSettings>(loadSettings);
  const [newOpen, setNewOpen] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [openError, setOpenError] = useState<TerminalErrorInfo | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const pendingInitial = useRef<string | null>(initialId);

  const sessions = useQuery({
    queryKey: terminalKeys.sessions(),
    queryFn: () => listTerminalSessions(),
    refetchInterval: socketStatus === 'connected' ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS,
  });
  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: terminalKeys.sessionsAll });
  }, [queryClient]);
  useRealtimeTopic('terminals', { onEvent: refresh, onResync: refresh });

  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: false, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: false, limit: 200 }),
  });
  const profiles = useQuery({ queryKey: terminalKeys.profiles, queryFn: listTerminalProfiles });
  const projectList = useMemo(() => projects.data?.data ?? [], [projects.data]);
  const projectNames = useMemo(
    () => new Map(projectList.map((project) => [project.id, project.name])),
    [projectList],
  );

  // Keep the saved layout in step with the sessions the server really has.
  const sessionList = sessions.data;
  useEffect(() => {
    if (!sessionList) return;
    setLayout((previous) => {
      let next = reconcileLayout(
        previous,
        sessionList.map((session) => session.id),
      );
      const wanted = pendingInitial.current;
      if (wanted && sessionList.some((session) => session.id === wanted)) {
        next = selectSession(next, wanted);
      }
      pendingInitial.current = null;
      return next;
    });
  }, [sessionList]);

  // A link to /terminals/:id while the screen is open shows that session. It is applied once per
  // id: the session list refetches on every output/state change, and re-applying the link each
  // time would undo the tab the user has switched to since.
  const appliedInitial = useRef<string | null>(null);
  useEffect(() => {
    if (!initialId || appliedInitial.current === initialId) return;
    if (sessionList?.some((session) => session.id === initialId)) {
      appliedInitial.current = initialId;
      setLayout((previous) => selectSession(previous, initialId));
    } else {
      pendingInitial.current = initialId;
    }
  }, [initialId, sessionList]);

  const ready = sessions.isSuccess;
  useEffect(() => {
    if (ready) saveLayout(layout);
  }, [layout, ready]);
  useEffect(() => saveSettings(settings), [settings]);

  const orderedSessions = useMemo(
    () => orderSessions(sessionList ?? [], layout.order),
    [sessionList, layout.order],
  );
  const sessionById = useMemo(
    () => new Map(orderedSessions.map((session) => [session.id, session])),
    [orderedSessions],
  );
  const activeId = layout.panes[layout.focused] ?? null;
  const paneOf = useMemo(() => {
    const map = new Map<string, number>();
    layout.panes.forEach((id, index) => {
      if (id) map.set(id, index + 1);
    });
    return map;
  }, [layout.panes]);

  // The address bar follows the focused session without adding history entries.
  useEffect(() => {
    if (!ready) return;
    const path = activeId ? `/terminals/${encodeURIComponent(activeId)}` : '/terminals';
    if (window.location.pathname !== path) {
      window.history.replaceState(window.history.state, '', path + window.location.search);
      noteLocationReplaced();
    }
  }, [activeId, ready]);

  // --- mutations ---------------------------------------------------------------------------------
  const openMutation = useMutation({
    mutationFn: (values: NewTerminalValues) =>
      openTerminalSession({ ...values, cols: OPEN_COLS, rows: OPEN_ROWS }),
    onSuccess: (session) => {
      setOpenError(null);
      setNewOpen(false);
      setFreshId(session.id);
      setLayout((previous) => selectSession(previous, session.id));
      void queryClient.invalidateQueries({ queryKey: terminalKeys.sessionsAll });
      void message.success(t('terminals.msg.opened', { name: session.name }));
    },
    onError: (error) => setOpenError(describeTerminalError(error)),
  });
  const renameMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => renameTerminalSession(id, name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: terminalKeys.sessionsAll });
      void message.success(t('terminals.msg.renamed'));
    },
    onError: (error) => void message.error(describeTerminalError(error).message),
  });
  const closeMutation = useMutation({
    mutationFn: (session: TerminalSessionDto) => closeTerminalSession(session.id),
    onSuccess: (_closed, session) => {
      setLayout((previous) => removeSession(previous, session.id));
      void queryClient.invalidateQueries({ queryKey: terminalKeys.sessionsAll });
      void message.success(
        session.state === 'running'
          ? t('terminals.msg.closedRunning', { name: session.name })
          : session.state === 'exited'
            ? t('terminals.msg.closedExited', { name: session.name })
            : t('terminals.msg.closedOther', { name: session.name }),
      );
    },
    onError: (error) => void message.error(describeTerminalError(error).message),
  });

  const reopen = (session: TerminalSessionDto) => {
    if (!session.projectId) {
      setNewOpen(true);
      return;
    }
    openMutation.mutate({
      projectId: session.projectId,
      ...(session.profileId ? { profileId: session.profileId } : {}),
      cwd: session.cwd,
      name: session.name,
    });
  };

  const downloadLog = async (id: string, raw: boolean) => {
    try {
      const file = await fetchTerminalLog(id, raw);
      saveTextFile(file.filename, file.text);
      void message.success(
        file.truncated
          ? t('terminals.msg.downloadTruncated', { file: file.filename })
          : t('terminals.msg.downloaded', { file: file.filename }),
      );
    } catch (error) {
      void message.error(describeTerminalError(error).message);
    }
  };

  const openNew = () => {
    setOpenError(null);
    setNewOpen(true);
  };

  const onScreenKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.ctrlKey && event.shiftKey) || event.altKey || event.metaKey) return;
    if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
      event.preventDefault();
      setLayout((previous) => moveFocus(previous, event.code === 'ArrowLeft' ? -1 : 1));
    }
  };

  const listError = sessions.isError ? describeTerminalError(sessions.error) : null;
  const unavailable =
    (listError && isTerminalUnavailable(listError) ? listError : null) ??
    (openError && isTerminalUnavailable(openError) ? openError : null);

  const showsGrid =
    !unavailable && !sessions.isPending && !sessions.isError && orderedSessions.length > 0;

  let body;
  if (unavailable) {
    body = (
      <EmptyState
        title={t('terminals.state.unavailable')}
        description={unavailable.message}
        action={
          <Button
            onClick={() => {
              setOpenError(null);
              void sessions.refetch();
            }}
          >
            {t('terminals.retry')}
          </Button>
        }
      />
    );
  } else if (sessions.isPending) {
    body = <LoadingState label={t('terminals.state.loading')} />;
  } else if (sessions.isError) {
    body = (
      <ErrorState
        title={t('terminals.state.errorTitle')}
        description={listError?.message ?? t('terminals.state.errorFallback')}
        onRetry={() => void sessions.refetch()}
      />
    );
  } else if (orderedSessions.length === 0) {
    body = (
      <EmptyState
        title={t('terminals.state.emptyTitle')}
        description={t('terminals.state.emptyDescription')}
        action={
          <Button type="primary" onClick={openNew}>
            {t('terminals.bar.new')}
          </Button>
        }
      />
    );
  } else {
    body = (
      <PaneGrid
        layout={layout}
        sessions={sessionById}
        projectNames={projectNames}
        settings={settings}
        narrow={narrow}
        freshId={freshId}
        onFocusPane={(index) => setLayout((previous) => focusPane(previous, index))}
        onSwitchPane={(delta) => setLayout((previous) => moveFocus(previous, delta))}
        onOpenNew={openNew}
        onReopen={reopen}
        onDismiss={(session) => closeMutation.mutate(session)}
        onDownloadLog={downloadLog}
      />
    );
  }

  return (
    <div className="dwp-term-screen" onKeyDown={onScreenKeyDown}>
      <TermBar
        sessions={orderedSessions}
        activeId={activeId}
        paneOf={paneOf}
        narrow={narrow}
        split={layout.split}
        settings={settings}
        renamePending={renameMutation.isPending}
        onSelect={(id) => setLayout((previous) => selectSession(previous, id))}
        onRename={async (id, name) => {
          await renameMutation.mutateAsync({ id, name });
        }}
        onClose={(session) => closeMutation.mutate(session)}
        onNew={openNew}
        onSplit={(split) => setLayout((previous) => setSplit(previous, split))}
        onProfiles={() => setProfilesOpen(true)}
        onSettings={setSettings}
      />
      {showsGrid ? body : <StateRegion>{body}</StateRegion>}
      <NewTerminalModal
        open={newOpen}
        projects={projectList}
        projectsLoading={projects.isPending}
        profiles={profiles.data ?? []}
        profilesLoading={profiles.isPending}
        defaultProjectId={(activeId ? sessionById.get(activeId)?.projectId : null) ?? null}
        submitting={openMutation.isPending}
        error={openError}
        onSubmit={(values) => {
          setOpenError(null);
          openMutation.mutate(values);
        }}
        onCancel={() => {
          setNewOpen(false);
          setOpenError(null);
        }}
        onOpenProfiles={() => {
          setNewOpen(false);
          setProfilesOpen(true);
        }}
      />
      <ProfilesDrawer
        open={profilesOpen}
        onClose={() => {
          setProfilesOpen(false);
          void profiles.refetch();
        }}
        projects={projectList}
      />
    </div>
  );
}
