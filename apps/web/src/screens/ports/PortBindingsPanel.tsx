import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { PlusOutlined } from '@ant-design/icons';
import { Alert, App as AntdApp, Button, Modal, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PortBindingDto, ProjectListItemDto } from '@dwp/contracts';
import { deletePortBinding, listPortBindings, portKeys } from '../../api/ports';
import {
  EmptyState,
  ErrorState,
  InlineError,
  ListPagination,
  ListRegion,
  ListTools,
  ListView,
  LoadingState,
  PageActions,
  PageSummary,
  PageTray,
  useListColumns,
  useListView,
  usePagedItems,
} from '../../design-system';
import { useT, describeError } from '../../i18n';
import { bindingTargetLabel, describeBindingError } from './port-model';
import { useBindingFields } from './port-fields';
import { BindingFormModal } from './BindingFormModal';
import '../processes/processes.css';

function DeleteBindingModal({
  binding,
  targetLabel,
  onClose,
}: {
  binding: PortBindingDto;
  targetLabel: string;
  onClose: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deletePortBinding(binding.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: portKeys.all });
      void message.success(t('pt.bind.deleted', { port: binding.port }));
      onClose();
    },
  });
  return (
    <Modal
      open
      title={t('pt.bind.delTitle', { port: binding.port })}
      okText={t('pt.bind.delOk')}
      cancelText={t('pt.bind.cancel')}
      okButtonProps={{ danger: true, loading: remove.isPending }}
      onOk={() => remove.mutate()}
      onCancel={onClose}
    >
      <Typography.Paragraph>
        {t('pt.bind.delBody', { port: binding.port, target: targetLabel })} {t('pt.bind.delNote')}
      </Typography.Paragraph>
      {remove.isError ? (
        <InlineError
          title={t('pt.bind.delFailed')}
          description={describeBindingError(remove.error).message}
        />
      ) : null}
    </Modal>
  );
}

/** Port ↔ project/action associations: list, create, edit, delete. */
export function PortBindingsPanel({ projects }: { projects: readonly ProjectListItemDto[] }) {
  const { t } = useT();
  const list = useListView('ports.bindings', { mode: 'detail' }, { url: false });
  const [editing, setEditing] = useState<PortBindingDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<PortBindingDto | null>(null);

  const bindings = useQuery({
    queryKey: portKeys.bindingList({}),
    queryFn: () => listPortBindings(),
  });
  const names = useMemo(() => {
    const projectNames = new Map(projects.map((project) => [project.id, project.name]));
    const actionNames = new Map(
      projects.flatMap((project) =>
        project.actions.map((action) => [action.id, action.name] as const),
      ),
    );
    return {
      project: (id: string) => projectNames.get(id) ?? id,
      action: (id: string) => actionNames.get(id) ?? id,
    };
  }, [projects]);
  const target = useCallback(
    (binding: PortBindingDto) => bindingTargetLabel(binding, names.project, names.action),
    [names],
  );
  const allRows = useMemo(() => bindings.data ?? [], [bindings.data]);
  const needle = list.state.search.trim().toLowerCase();
  const rows = useMemo(
    () =>
      needle === ''
        ? allRows
        : allRows.filter((binding) =>
            [String(binding.port), target(binding), binding.label]
              .join(' ')
              .toLowerCase()
              .includes(needle),
          ),
    [allRows, needle, target],
  );
  const paged = usePagedItems(rows, list, bindings.isSuccess);
  const fields = useBindingFields({ target, onEdit: setEditing, onDelete: setDeleting });
  const columns = useListColumns('ports.bindings', fields, list.state.size);
  const activeFilters = needle === '' ? 0 : 1;

  let body: ReactNode;
  if (bindings.isPending) {
    body = <LoadingState label={t('ports.bindings.loading')} />;
  } else if (bindings.isError) {
    body = (
      <ErrorState
        title={t('ports.bindings.error')}
        description={describeError(bindings.error).description}
        onRetry={() => void bindings.refetch()}
      />
    );
  } else if (allRows.length === 0) {
    body = (
      <EmptyState
        compact
        title={t('ports.bindings.none')}
        description={t('ports.bindings.noneHint')}
      />
    );
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        compact
        title={t('ports.bindings.noMatch')}
        description={t('ports.listeners.noMatchHint')}
        action={
          <Button onClick={() => list.setSearch('')}>{t('ports.listeners.clearSearch')}</Button>
        }
      />
    );
  } else {
    body = (
      <ListView
        items={paged.items}
        getKey={(binding) => binding.id}
        mode={list.mode}
        size={list.state.size}
        label={t('ports.bindings.list')}
        fields={columns}
        virtualize={false}
      />
    );
  }

  return (
    <>
      <PageActions>
        <Button
          type="primary"
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => setEditing('new')}
          disabled={projects.length === 0}
        >
          {t('ports.bindings.add')}
        </Button>
      </PageActions>
      {allRows.length > 0 ? (
        <PageSummary>
          <span role="status">
            {activeFilters > 0
              ? t('ports.bindings.summaryFiltered', { shown: rows.length, total: allRows.length })
              : t('ports.bindings.summary', { n: allRows.length })}
          </span>
        </PageSummary>
      ) : null}
      {allRows.length > 0 ? (
        <PageTray label={t('ports.tray.bindings')} count={activeFilters} stateKey="ports.bindings">
          <ListTools
            label={t('ports.bindings.toolsLabel')}
            search={{
              value: list.state.search,
              onChange: list.setSearch,
              label: t('ports.bindings.search'),
              placeholder: t('ports.bindings.searchHint'),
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
          rows.length > 0 ? (
            <ListPagination
              label={t('ports.bindings.pager')}
              total={rows.length}
              page={paged.page}
              pageSize={list.state.pageSize}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          ) : null
        }
      >
        <div className="dwp-region-pad">
          <section className="dwp-pp-section" aria-labelledby="port-bindings-heading">
            <Typography.Title
              level={2}
              id="port-bindings-heading"
              className="dwp-project-section-title"
            >
              {t('ports.bindings.title', { n: allRows.length })}
            </Typography.Title>
            <Typography.Text type="secondary">{t('ports.bindings.hint')}</Typography.Text>
            {body}
            {projects.length === 0 && !bindings.isPending ? (
              <Alert type="info" showIcon title={t('ports.bindings.needProject')} />
            ) : null}
          </section>
        </div>
      </ListRegion>

      {editing ? (
        <BindingFormModal
          key={editing === 'new' ? 'new' : editing.id}
          projects={projects}
          binding={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {deleting ? (
        <DeleteBindingModal
          binding={deleting}
          targetLabel={target(deleting)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </>
  );
}
