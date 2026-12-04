import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Switch, Typography } from 'antd';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { listPorts, portKeys } from '../../api/ports';
import { listProjects, projectKeys } from '../../api/projects';
import {
  EmptyState,
  ErrorState,
  ListPagination,
  ListRegion,
  ListTools,
  ListView,
  LoadingState,
  PageActions,
  PageSummary,
  PageTray,
  TabStrip,
  useListColumns,
  useListView,
  usePageKind,
  usePagedItems,
} from '../../design-system';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useT, describeError } from '../../i18n';
import { listenerKey } from './port-model';
import { useListenerFields } from './port-fields';
import { PortBindingsPanel } from './PortBindingsPanel';
import { PortCheckPanel } from './PortCheckPanel';
import '../processes/processes.css';

export const PORT_POLL_MS = 10_000;

type PortsTab = 'listeners' | 'bindings';

const tabFromUrl = (): PortsTab =>
  new URLSearchParams(window.location.search).get('tab') === 'bindings' ? 'bindings' : 'listeners';

function ListenersPanel({ projectName }: { projectName: (id: string) => string }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const list = useListView('ports', { mode: 'detail' });
  const query = useDebouncedValue(list.state.search.trim(), 300);
  const [auto, setAuto] = useState(true);

  const ports = useQuery({
    queryKey: portKeys.list(query),
    queryFn: () => listPorts(query),
    placeholderData: keepPreviousData,
    refetchInterval: auto ? PORT_POLL_MS : false,
  });
  const listeners = useMemo(() => ports.data?.listeners ?? [], [ports.data]);
  const paged = usePagedItems(listeners, list, ports.data !== undefined);
  const fields = useListenerFields({ projectName });
  const columns = useListColumns('ports', fields, list.state.size);
  const activeFilters = list.state.search.trim() === '' ? 0 : 1;

  let body: ReactNode;
  if (ports.isPending) {
    body = <LoadingState label={t('ports.listeners.loading')} />;
  } else if (ports.isError && !ports.data) {
    body = (
      <ErrorState
        title={t('ports.listeners.error')}
        description={describeError(ports.error).description}
        onRetry={() => void ports.refetch()}
      />
    );
  } else if (listeners.length === 0) {
    body = query ? (
      <EmptyState
        compact
        title={t('ports.listeners.noMatch')}
        description={t('ports.listeners.noMatchHint')}
        action={
          <Button onClick={() => list.setSearch('')}>{t('ports.listeners.clearSearch')}</Button>
        }
      />
    ) : (
      <EmptyState
        compact
        title={t('ports.listeners.none')}
        description={t('ports.listeners.noneHint')}
      />
    );
  } else {
    body = (
      <ListView
        items={paged.items}
        getKey={listenerKey}
        mode={list.mode}
        size={list.state.size}
        label={t('ports.listeners.list')}
        fields={columns}
        virtualize={false}
      />
    );
  }
  const showTools = !ports.isPending && !(ports.isError && !ports.data);

  return (
    <>
      <PageActions>
        <label className="dwp-pp-switch">
          <Switch size="small" checked={auto} onChange={setAuto} />
          <span>{t('ports.auto')}</span>
        </label>
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={ports.isFetching && !ports.isPending}
          onClick={() => void queryClient.invalidateQueries({ queryKey: portKeys.all })}
        >
          {t('ports.refresh')}
        </Button>
      </PageActions>
      {showTools ? (
        <PageSummary>
          <span role="status">{t('ports.summary.count', { n: listeners.length })}</span>
        </PageSummary>
      ) : null}
      {showTools ? (
        <PageTray label={t('ports.tray.listeners')} count={activeFilters} stateKey="ports">
          <ListTools
            label={t('ports.listeners.toolsLabel')}
            search={{
              value: list.state.search,
              onChange: list.setSearch,
              label: t('ports.listeners.search'),
              placeholder: t('ports.listeners.searchHint'),
            }}
            onReset={() => list.setSearch('')}
            activeFilters={activeFilters}
            mode={list.state.mode}
            effectiveMode={list.mode}
            onModeChange={list.setMode}
            size={list.state.size}
            onSizeChange={list.setSize}
            columns={columns}
            onResetDisplay={() => {
              list.setSize(list.defaults.size);
              columns.reset();
            }}
          />
        </PageTray>
      ) : null}
      <ListRegion
        footer={
          showTools && listeners.length > 0 ? (
            <ListPagination
              label={t('ports.listeners.pager')}
              total={listeners.length}
              page={paged.page}
              pageSize={list.state.pageSize}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          ) : null
        }
      >
        <div className="dwp-region-pad dwp-pp-stack">
          <PortCheckPanel />
          <section className="dwp-pp-section" aria-labelledby="port-list-heading">
            <Typography.Title
              level={2}
              id="port-list-heading"
              className="dwp-project-section-title"
            >
              {t('ports.listeners.title', { n: listeners.length })}
            </Typography.Title>
            <Typography.Text type="secondary">{t('ports.listeners.readonly')}</Typography.Text>
            {ports.data && ports.data.unreadableProcesses > 0 ? (
              <Alert
                type="info"
                showIcon
                title={t('ports.listeners.unreadable', { n: ports.data.unreadableProcesses })}
                description={t('ports.listeners.unreadableHint')}
              />
            ) : null}
            {body}
            {ports.isError && ports.data ? (
              <Typography.Text type="danger" role="alert">
                {t('ports.refreshFailed', { message: describeError(ports.error).description })}
              </Typography.Text>
            ) : null}
          </section>
        </div>
      </ListRegion>
    </>
  );
}

/** Listening TCP ports, their owners, the check box and the port ↔ project/action bindings. */
export function PortsScreen() {
  usePageKind('workbench');
  const { t } = useT();
  const [tab, setTab] = useState<PortsTab>(tabFromUrl);
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
  });
  const projectItems = useMemo(() => projects.data?.data ?? [], [projects.data]);
  const projectName = useMemo(() => {
    const names = new Map(projectItems.map((project) => [project.id, project.name]));
    return (id: string) => names.get(id) ?? id;
  }, [projectItems]);

  const change = useCallback((key: string) => {
    const next: PortsTab = key === 'bindings' ? 'bindings' : 'listeners';
    // The tab lives in the URL (`?tab=bindings`) so a link or a reload opens the same list.
    const params = new URLSearchParams(window.location.search);
    if (next === 'bindings') params.set('tab', 'bindings');
    else params.delete('tab');
    const search = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`,
    );
    setTab(next);
  }, []);

  return (
    <>
      <div className="dwp-pp-tabs">
        <TabStrip
          label={t('ports.tabs.aria')}
          idPrefix="ports-tab"
          active={tab}
          onChange={change}
          panelId={() => 'ports-panel'}
          tabs={[
            { key: 'listeners', label: t('ports.tabs.listeners') },
            { key: 'bindings', label: t('ports.tabs.bindings') },
          ]}
        />
      </div>
      <div
        id="ports-panel"
        role="tabpanel"
        aria-labelledby={`ports-tab-${tab}`}
        className="dwp-pp-panel"
      >
        {tab === 'listeners' ? (
          <ListenersPanel projectName={projectName} />
        ) : (
          <PortBindingsPanel projects={projectItems} />
        )}
      </div>
    </>
  );
}
