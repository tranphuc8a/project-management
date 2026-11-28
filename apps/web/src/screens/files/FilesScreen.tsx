import { useCallback, useEffect, useState } from 'react';
import { ExportOutlined } from '@ant-design/icons';
import { Button, Modal, Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { fileKeys, listEditors } from '../../api/files';
import { listProjects, projectKeys } from '../../api/projects';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { describeError, useT } from '../../i18n';
import { DirectoryPanel } from './DirectoryPanel';
import { EditorPanel } from './EditorPanel';
import { OutsideAccessDialog } from './OutsideAccessDialog';
import { noteLocationReplaced, registerNavigationGuard } from '../../shell/navigation';
import { parentPath } from './files-model';
import '../projects/projects.css';
import '../executions/executions.css';
import './files.css';

const LAST_PROJECT_KEY = 'dwp.files.project';

function readLastProject(): string | null {
  try {
    return window.localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

function rememberProject(projectId: string): void {
  try {
    window.localStorage.setItem(LAST_PROJECT_KEY, projectId);
    const url = new URL(window.location.href);
    url.searchParams.set('project', projectId);
    window.history.replaceState({}, '', url);
    noteLocationReplaced();
  } catch {
    // Storage or history unavailable: the selection simply is not remembered.
  }
}

type OpenFile = { path: string; line: number | null; isNew: boolean };

/** `/files`: pick a project, browse/search it and edit text files. */
export function FilesScreen({ initialProjectId }: { initialProjectId?: string | undefined }) {
  const { t } = useT();
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: false }),
    queryFn: () => listProjects({ includeArchived: false }),
  });
  const editors = useQuery({ queryKey: fileKeys.editors, queryFn: listEditors, retry: false });

  const [projectId, setProjectId] = useState<string | null>(
    () => initialProjectId ?? readLastProject(),
  );
  const [directory, setDirectory] = useState('');
  const [open, setOpen] = useState<OpenFile | null>(null);
  const [dirty, setDirty] = useState(false);
  // What waits behind the "discard unsaved changes?" dialog: a local switch or an app navigation.
  const [pending, setPending] = useState<{ proceed: () => void; stay: () => void } | null>(null);
  const [outsideOpen, setOutsideOpen] = useState(false);

  const items = projects.data?.data ?? [];
  const project = items.find((item) => item.id === projectId) ?? null;

  // Unsaved edits survive in-app navigation only through the discard dialog; a tab close asks too.
  useEffect(() => {
    if (!dirty) return undefined;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  // Leaving /files by the menu, the bell, the palette, `g x` or Back asks first as well.
  useEffect(() => {
    if (!dirty) return undefined;
    return registerNavigationGuard(
      () =>
        new Promise<boolean>((resolve) => {
          setPending({ proceed: () => resolve(true), stay: () => resolve(false) });
        }),
    );
  }, [dirty]);

  const guarded = useCallback(
    (action: () => void) => {
      if (dirty) setPending({ proceed: action, stay: () => undefined });
      else action();
    },
    [dirty],
  );

  const chooseProject = (id: string) =>
    guarded(() => {
      setProjectId(id);
      setDirectory('');
      setOpen(null);
      rememberProject(id);
    });

  const openFile = (path: string, line: number | null = null) =>
    guarded(() => {
      setOpen({ path, line, isNew: false });
      setDirectory(parentPath(path));
    });

  const newFile = (path: string) =>
    guarded(() => {
      setOpen({ path, line: null, isNew: true });
    });

  const changeDirectory = (path: string) => guarded(() => setDirectory(path));

  if (projects.isPending) return <LoadingState label={t('files.screen.loadingProjects')} />;
  if (projects.isError) {
    return (
      <ErrorState
        title={t('files.screen.loadProjectsError')}
        description={describeError(projects.error).description}
        onRetry={() => void projects.refetch()}
      />
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        title={t('files.screen.noProjects')}
        description={t('files.screen.noProjectsHint')}
      />
    );
  }

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-projects-toolbar">
        <label htmlFor="files-project-select" className="dwp-files-toolbar-label">
          {t('files.screen.projectLabel')}
        </label>
        <Select
          id="files-project-select"
          className="dwp-files-project-select"
          placeholder={t('files.screen.projectPlaceholder')}
          showSearch={{ optionFilterProp: 'label' }}
          value={project?.id ?? null}
          options={items.map((item) => ({ value: item.id, label: item.name }))}
          onChange={chooseProject}
        />
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<ExportOutlined aria-hidden="true" />}
          disabled={project === null}
          onClick={() => setOutsideOpen(true)}
        >
          {t('files.screen.outside')}
        </Button>
      </div>

      {project === null ? (
        <EmptyState
          title={t('files.screen.pickProject')}
          description={t('files.screen.pickProjectHint')}
        />
      ) : (
        <div className="dwp-files-layout">
          <DirectoryPanel
            key={project.id}
            projectId={project.id}
            projectName={project.name}
            directory={directory}
            selectedPath={open?.path ?? null}
            onDirectory={changeDirectory}
            onOpenFile={openFile}
            onNewFile={newFile}
          />
          {open ? (
            <EditorPanel
              key={`${project.id}:${open.path}:${open.isNew ? 'new' : 'file'}:${open.line ?? 0}`}
              projectId={project.id}
              path={open.path}
              isNew={open.isNew}
              line={open.line}
              editors={editors.data ?? []}
              editorsLoading={editors.isPending}
              onDirtyChange={setDirty}
            />
          ) : (
            <EmptyState
              title={t('files.screen.noFile')}
              description={t('files.screen.noFileHint')}
            />
          )}
        </div>
      )}

      <Modal
        open={pending !== null}
        title={t('files.screen.guardTitle')}
        okText={t('files.screen.guardOk')}
        cancelText={t('files.screen.guardCancel')}
        okButtonProps={{ danger: true }}
        mask={{ closable: false }}
        onCancel={() => {
          pending?.stay();
          setPending(null);
        }}
        onOk={() => {
          const action = pending;
          setPending(null);
          setDirty(false);
          action?.proceed();
        }}
      >
        {t('files.screen.guardBody')}
      </Modal>

      {outsideOpen && project ? (
        <OutsideAccessDialog
          projectId={project.id}
          editors={editors.data ?? []}
          onClose={() => setOutsideOpen(false)}
        />
      ) : null}
    </div>
  );
}
