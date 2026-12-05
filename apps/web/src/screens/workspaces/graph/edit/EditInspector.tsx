import { useEffect, useRef } from 'react';
import { CloseOutlined, DeleteOutlined } from '@ant-design/icons';
import { Button, Checkbox, Input, InputNumber, Select, Switch } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { DagEdgeCondition, RetryPolicyDto } from '@dwp/contracts';
import { listActions, projectKeys } from '../../../../api/projects';
import { useT } from '../../../../i18n';
import { memberLabel, readinessOptions } from '../../workspace-model';
import { EDGE_CONDITIONS } from '../graph-model';
import { conditionHint, conditionLabel } from '../graph-text';
import {
  checkConnect,
  displayName,
  edgesOf,
  type DraftEdge,
  type DraftNode,
  type NodePatch,
} from './edit-model';
import { useProjectOptions } from './EditPalette';
import type { GraphEditor } from './use-graph-editor';

type EditorSlice = GraphEditor;

const conditionOptions = () =>
  EDGE_CONDITIONS.map((value) => ({ value, label: conditionLabel(value) }));

/**
 * The panel next to the canvas while editing: properties of the selected node or edge, or the
 * workspace settings. Esc returns to the canvas. It is the keyboard and screen reader way to do
 * everything the pointer does on the canvas (add or remove a dependency, choose its condition).
 */
export function EditInspector({
  editor,
  selectedId,
  onClose,
}: {
  editor: EditorSlice;
  selectedId: string | null;
  onClose: () => void;
}) {
  const { t } = useT();
  const rootRef = useRef<HTMLElement>(null);

  useEffect(() => {
    editor.inspectorFocus.current = () => {
      rootRef.current
        ?.querySelector<HTMLElement>('input, [role="combobox"], button, textarea')
        ?.focus();
    };
    return () => {
      editor.inspectorFocus.current = null;
    };
  }, [editor.inspectorFocus]);

  const node = selectedId ? editor.draft.nodes.find((item) => item.id === selectedId) : undefined;
  const edge = editor.selectedEdge
    ? editor.draft.edges.find(
        (item) =>
          item.memberId === editor.selectedEdge?.memberId &&
          item.dependsOnMemberId === editor.selectedEdge?.dependsOnMemberId,
      )
    : undefined;

  return (
    <aside
      ref={rootRef}
      className="dwp-dag-detail dwp-dag-edit-panel"
      aria-label={t('wsdag.edit.inspector.region')}
      data-testid="dag-edit-panel"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        // An open dropdown closes on Esc by itself; the panel hands the focus back otherwise.
        if ((event.target as HTMLElement).closest('[aria-expanded="true"]')) return;
        document.getElementById('dwp-dag-stage')?.focus();
      }}
    >
      {edge ? (
        <EdgePanel editor={editor} edge={edge} />
      ) : node ? (
        <NodePanel editor={editor} node={node} onClose={onClose} />
      ) : editor.settingsOpen ? (
        <SettingsPanel editor={editor} />
      ) : (
        <p className="dwp-dag-detail-empty">{t('wsdag.edit.inspector.empty')}</p>
      )}
    </aside>
  );
}

function Head({ title, onClose }: { title: string; onClose?: () => void }) {
  const { t } = useT();
  return (
    <div className="dwp-dag-detail-head">
      <h3 className="dwp-dag-detail-title">{title}</h3>
      {onClose ? (
        <Button
          size="small"
          type="text"
          icon={<CloseOutlined aria-hidden="true" />}
          aria-label={t('wsdag.edit.inspector.close')}
          onClick={onClose}
        />
      ) : null}
    </div>
  );
}

function ConditionSelect({
  value,
  onChange,
  label,
  testId,
}: {
  value: DagEdgeCondition;
  onChange: (value: DagEdgeCondition) => void;
  label: string;
  testId?: string;
}) {
  return (
    <Select<DagEdgeCondition>
      className="dwp-ws-select dwp-dag-cond-select"
      size="small"
      aria-label={label}
      value={value}
      options={conditionOptions()}
      onChange={onChange}
      {...(testId ? { 'data-testid': testId } : {})}
    />
  );
}

function EdgePanel({ editor, edge }: { editor: EditorSlice; edge: DraftEdge }) {
  const { t } = useT();
  const dependent = editor.nameOf(edge.memberId);
  const dependency = editor.nameOf(edge.dependsOnMemberId);
  return (
    <>
      <Head title={t('wsdag.edit.edge.title')} />
      <p className="dwp-dag-detail-hint" data-testid="dag-edge-sentence">
        {t('wsdag.edit.edge.sentence', { dependent, dependency })}
      </p>
      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.edge.condition')}</span>
        <ConditionSelect
          value={edge.condition}
          label={t('wsdag.edit.edge.condition')}
          testId="dag-edge-condition"
          onChange={(condition) =>
            editor.setCondition(edge.memberId, edge.dependsOnMemberId, condition)
          }
        />
      </label>
      <p className="dwp-dag-detail-hint">{conditionHint(edge.condition)}</p>
      <Button
        danger
        icon={<DeleteOutlined aria-hidden="true" />}
        onClick={() => editor.removeEdge(edge.memberId, edge.dependsOnMemberId)}
        data-testid="dag-edge-remove"
      >
        {t('wsdag.edit.edge.remove')}
      </Button>
    </>
  );
}

function SettingsPanel({ editor }: { editor: EditorSlice }) {
  const { t } = useT();
  const { settings } = editor.draft;
  return (
    <>
      <Head title={t('wsdag.edit.settings.title')} onClose={() => editor.setSettingsOpen(false)} />
      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.settings.maxConcurrency')}</span>
        <Select<number>
          className="dwp-ws-select"
          value={settings.maxConcurrency ?? 0}
          options={[
            { value: 0, label: t('wsdag.edit.settings.unlimited') },
            ...Array.from({ length: 16 }, (_, index) => ({
              value: index + 1,
              label: String(index + 1),
            })),
          ]}
          onChange={(value) =>
            editor.dispatch({
              type: 'setSettings',
              patch: { maxConcurrency: value === 0 ? null : value },
            })
          }
          data-testid="dag-settings-concurrency"
        />
      </label>
      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.settings.failurePolicy')}</span>
        <Select<'continue' | 'fail_fast'>
          className="dwp-ws-select"
          value={settings.failurePolicy}
          options={[
            { value: 'continue', label: t('wsdag.edit.settings.continue') },
            { value: 'fail_fast', label: t('wsdag.edit.settings.fail_fast') },
          ]}
          onChange={(failurePolicy) =>
            editor.dispatch({ type: 'setSettings', patch: { failurePolicy } })
          }
          data-testid="dag-settings-policy"
        />
      </label>
    </>
  );
}

function withBackoff(
  retry: RetryPolicyDto,
  kind: 'none' | 'fixed' | 'exponential',
): RetryPolicyDto {
  const { backoff: previous, ...rest } = retry;
  if (kind === 'none') return rest;
  const delayMs = previous?.delayMs ?? 1000;
  return {
    ...rest,
    backoff: kind === 'fixed' ? { kind, delayMs } : { kind, delayMs, factor: 2 },
  };
}

function NodePanel({
  editor,
  node,
  onClose,
}: {
  editor: EditorSlice;
  node: DraftNode;
  onClose: () => void;
}) {
  const { t } = useT();
  const { dispatch } = editor;
  const projects = useProjectOptions();
  const actions = useQuery({
    queryKey: projectKeys.actions(node.projectId),
    queryFn: () => listActions(node.projectId),
  });
  const patch = (fields: NodePatch, key: string) =>
    dispatch({ type: 'patchNode', id: node.id, patch: fields, coalesce: `${key}:${node.id}` });
  const { incoming, outgoing } = edgesOf(editor.draft, node.id);
  const retry = node.retry;

  const otherNodes = editor.draft.nodes.filter(
    (other) =>
      other.id !== node.id && !incoming.some((edge) => edge.dependsOnMemberId === other.id),
  );

  return (
    <>
      <Head title={t('wsdag.edit.node.title', { name: displayName(node) })} onClose={onClose} />
      {node.isNew ? <p className="dwp-dag-detail-hint">{t('wsdag.edit.node.new')}</p> : null}

      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.node.label')}</span>
        <Input
          value={node.label ?? ''}
          maxLength={100}
          placeholder={t('wsdag.edit.node.labelPlaceholder', { name: node.defaultName })}
          onChange={(event) =>
            patch({ label: event.target.value.trim() === '' ? null : event.target.value }, 'label')
          }
          data-testid="dag-node-label"
        />
      </label>

      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.node.action')}</span>
        <Select<string>
          className="dwp-ws-select"
          value={node.actionId}
          allowClear
          loading={actions.isPending}
          placeholder={t('wsdag.edit.node.actionNone')}
          options={(actions.data ?? []).map((action) => ({ value: action.id, label: action.name }))}
          onChange={(value: string | undefined) => {
            const project = (projects.data?.data ?? []).find((item) => item.id === node.projectId);
            const action = (actions.data ?? []).find((item) => item.id === value);
            dispatch({
              type: 'patchNode',
              id: node.id,
              patch: {
                actionId: value ?? null,
                defaultName: memberLabel({
                  projectId: node.projectId,
                  projectName: project?.name,
                  actionId: value ?? null,
                  actionName: action?.name,
                }),
              },
            });
          }}
          data-testid="dag-node-action"
        />
      </label>

      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.node.readiness')}</span>
        <Select
          className="dwp-ws-select"
          value={node.readiness}
          options={readinessOptions()}
          onChange={(readiness) => patch({ readiness }, 'readiness')}
        />
      </label>

      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.node.timeout')}</span>
        <InputNumber
          className="dwp-dag-number"
          min={1}
          max={86_400_000}
          step={1000}
          precision={0}
          value={node.timeoutMs}
          onChange={(value) =>
            patch({ timeoutMs: value === null ? null : Math.round(value) }, 'timeout')
          }
          data-testid="dag-node-timeout"
        />
        <small className="dwp-dag-detail-hint">{t('wsdag.edit.node.timeoutHint')}</small>
      </label>

      <fieldset className="dwp-dag-fieldset">
        <legend>{t('wsdag.edit.node.retry')}</legend>
        <label className="dwp-dag-inline">
          <Switch
            checked={retry !== null}
            onChange={(on) => patch({ retry: on ? { maxAttempts: 2 } : null }, 'retry')}
            data-testid="dag-node-retry"
          />
          <span>{t('wsdag.edit.node.retryHint')}</span>
        </label>
        {retry ? (
          <>
            <label className="dwp-dag-field">
              <span>{t('wsdag.edit.node.maxAttempts')}</span>
              <InputNumber
                className="dwp-dag-number"
                min={1}
                max={10}
                precision={0}
                value={retry.maxAttempts}
                onChange={(value) =>
                  value !== null &&
                  patch({ retry: { ...retry, maxAttempts: Math.round(value) } }, 'attempts')
                }
                data-testid="dag-node-attempts"
              />
            </label>
            <label className="dwp-dag-field">
              <span>{t('wsdag.edit.node.backoff')}</span>
              <Select<'none' | 'fixed' | 'exponential'>
                className="dwp-ws-select"
                value={retry.backoff?.kind ?? 'none'}
                options={[
                  { value: 'none', label: t('wsdag.edit.node.backoffNone') },
                  { value: 'fixed', label: t('wsdag.edit.node.backoffFixed') },
                  { value: 'exponential', label: t('wsdag.edit.node.backoffExponential') },
                ]}
                onChange={(kind) => patch({ retry: withBackoff(retry, kind) }, 'backoff')}
              />
            </label>
            {retry.backoff ? (
              <label className="dwp-dag-field">
                <span>{t('wsdag.edit.node.delay')}</span>
                <InputNumber
                  className="dwp-dag-number"
                  min={0}
                  max={3_600_000}
                  step={500}
                  precision={0}
                  value={retry.backoff.delayMs}
                  onChange={(value) =>
                    value !== null &&
                    patch(
                      {
                        retry: {
                          ...retry,
                          backoff: { ...retry.backoff!, delayMs: Math.round(value) },
                        },
                      },
                      'delay',
                    )
                  }
                />
              </label>
            ) : null}
            <div className="dwp-dag-field" role="group" aria-label={t('wsdag.edit.node.retryOn')}>
              <span aria-hidden="true">{t('wsdag.edit.node.retryOn')}</span>
              <Checkbox.Group
                value={retry.retryOn ?? ['failed', 'timed_out']}
                options={[
                  { value: 'failed', label: t('wsdag.edit.node.retryOnFailed') },
                  { value: 'timed_out', label: t('wsdag.edit.node.retryOnTimedOut') },
                ]}
                onChange={(values) => {
                  if (values.length === 0) return;
                  const { retryOn: _previous, ...rest } = retry;
                  void _previous;
                  patch(
                    {
                      retry:
                        values.length === 2
                          ? rest
                          : { ...rest, retryOn: values as ('failed' | 'timed_out')[] },
                    },
                    'retryOn',
                  );
                }}
              />
            </div>
          </>
        ) : null}
      </fieldset>

      <label className="dwp-dag-field">
        <span>{t('wsdag.edit.node.onError')}</span>
        <Select<'fail' | 'continue'>
          className="dwp-ws-select"
          value={node.onError}
          options={[
            { value: 'fail', label: t('wsdag.edit.node.onErrorFail') },
            { value: 'continue', label: t('wsdag.edit.node.onErrorContinue') },
          ]}
          onChange={(onError) => patch({ onError }, 'onError')}
        />
      </label>

      <label className="dwp-dag-inline">
        <Switch
          checked={node.enabled}
          onChange={(enabled) => patch({ enabled }, 'enabled')}
          data-testid="dag-node-enabled"
        />
        <span>{t('wsdag.edit.node.enabled')}</span>
      </label>

      <section className="dwp-dag-edges" aria-label={t('wsdag.edit.node.dependsOn')}>
        <h4 className="dwp-dag-edges-title">{t('wsdag.edit.node.dependsOn')}</h4>
        {incoming.length === 0 ? (
          <p className="dwp-dag-detail-hint">{t('wsdag.edit.node.noDeps')}</p>
        ) : (
          <ul className="dwp-dag-edge-list" data-testid="dag-node-incoming">
            {incoming.map((edge) => (
              <EdgeRow
                key={edge.dependsOnMemberId}
                editor={editor}
                edge={edge}
                otherId={edge.dependsOnMemberId}
                role="dependency"
              />
            ))}
          </ul>
        )}
        <label className="dwp-dag-field">
          <span>{t('wsdag.edit.node.addDependency')}</span>
          <Select<string>
            className="dwp-ws-select"
            value={null as unknown as string}
            placeholder={t('wsdag.edit.node.addDependencyPlaceholder')}
            showSearch={{ optionFilterProp: 'label' }}
            options={otherNodes.map((other) => {
              const ok = checkConnect(editor.draft, node.id, other.id).ok;
              return {
                value: other.id,
                disabled: !ok,
                label: ok
                  ? displayName(other)
                  : t('wsdag.edit.node.addDependencyDisabled', { name: displayName(other) }),
              };
            })}
            onChange={(source: string) => editor.connect(source, node.id)}
            data-testid="dag-node-add-dependency"
          />
        </label>
      </section>

      <section className="dwp-dag-edges" aria-label={t('wsdag.edit.node.usedBy')}>
        <h4 className="dwp-dag-edges-title">{t('wsdag.edit.node.usedBy')}</h4>
        {outgoing.length === 0 ? (
          <p className="dwp-dag-detail-hint">{t('wsdag.edit.node.noUsers')}</p>
        ) : (
          <ul className="dwp-dag-edge-list" data-testid="dag-node-outgoing">
            {outgoing.map((edge) => (
              <EdgeRow
                key={edge.memberId}
                editor={editor}
                edge={edge}
                otherId={edge.memberId}
                role="dependent"
              />
            ))}
          </ul>
        )}
      </section>

      <Button
        danger
        icon={<DeleteOutlined aria-hidden="true" />}
        onClick={() => editor.removeNode(node.id)}
        data-testid="dag-node-remove"
      >
        {t('wsdag.edit.node.remove')}
      </Button>
    </>
  );
}

/** One edge of the node panel: the other node, its condition, and a way to remove the edge. */
function EdgeRow({
  editor,
  edge,
  otherId,
  role,
}: {
  editor: EditorSlice;
  edge: DraftEdge;
  otherId: string;
  /** What the other node is to the one whose panel is open. */
  role: 'dependency' | 'dependent';
}) {
  const { t } = useT();
  const name = editor.nameOf(otherId);
  const removeLabel =
    role === 'dependency'
      ? t('wsdag.edit.edge.removeNamed', { name })
      : t('wsdag.edit.edge.removeDependent', { name });
  return (
    <li className="dwp-dag-edge-row">
      <span className="dwp-dag-edge-name" title={name}>
        {name}
      </span>
      <ConditionSelect
        value={edge.condition}
        label={`${t('wsdag.edit.edge.condition')}: ${name}`}
        onChange={(condition) =>
          editor.setCondition(edge.memberId, edge.dependsOnMemberId, condition)
        }
      />
      <Button
        size="small"
        type="text"
        danger
        icon={<DeleteOutlined aria-hidden="true" />}
        aria-label={removeLabel}
        title={removeLabel}
        onClick={() => editor.removeEdge(edge.memberId, edge.dependsOnMemberId)}
      />
    </li>
  );
}
