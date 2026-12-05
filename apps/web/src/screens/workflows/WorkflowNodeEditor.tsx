import { DeleteOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Input, Select, Typography } from 'antd';
import { useT } from '../../i18n';
import {
  isRemoteIssue,
  remoteNotice,
  type ConditionKind,
  type DraftIssue,
  type NodeDraft,
  type ServerIssue,
} from './workflow-model';

export type ActionOptionGroup = {
  label: string;
  options: { value: string; label: string }[];
};

type Props = {
  index: number;
  draft: NodeDraft;
  /** All drafts, to offer "runs after" choices. */
  others: readonly NodeDraft[];
  actionGroups: ActionOptionGroup[];
  actionsLoading: boolean;
  localIssues: readonly DraftIssue[];
  serverIssues: readonly ServerIssue[];
  onChange: (patch: Partial<NodeDraft>) => void;
  onRename: (id: string) => void;
  onRemove: () => void;
};

/** One workflow node: id, kind (action/script), limits, condition and what it runs after. */
export function WorkflowNodeEditor({
  index,
  draft,
  others,
  actionGroups,
  actionsLoading,
  localIssues,
  serverIssues,
  onChange,
  onRename,
  onRemove,
}: Props) {
  const { t } = useT();
  const conditions: { value: ConditionKind; label: string }[] = [
    { value: 'default', label: t('wf.node.cond.default') },
    { value: 'failure', label: t('wf.node.cond.failure') },
    { value: 'always', label: t('wf.node.cond.always') },
    { value: 'expression', label: t('wf.node.cond.expression') },
  ];
  const fid = (name: string) => `${draft.key}-${name}`;
  const bad = (field: string) => localIssues.some((issue) => issue.field === field);
  const remote = serverIssues.some(isRemoteIssue);
  const known = new Set(actionGroups.flatMap((group) => group.options.map((o) => o.value)));
  const options =
    draft.actionId && !known.has(draft.actionId)
      ? [
          ...actionGroups,
          {
            label: t('wf.node.notInList'),
            options: [
              { value: draft.actionId, label: t('wf.node.notFound', { id: draft.actionId }) },
            ],
          },
        ]
      : actionGroups;
  const title = t('wf.node.title', {
    n: index + 1,
    name: draft.name.trim() || draft.id || t('wf.node.noId'),
  });

  return (
    <fieldset className="dwp-wf-node-editor" data-node-index={index}>
      <legend>{title}</legend>
      {localIssues.length + serverIssues.length > 0 ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={t('wf.node.issuesTitle', { n: localIssues.length + serverIssues.length, title })}
          description={
            <>
              {remote ? <p className="dwp-wf-remote">{remoteNotice()}</p> : null}
              <ul className="dwp-wf-issues">
                {localIssues.map((issue) => (
                  <li key={`l-${issue.field}-${issue.message}`}>{issue.message}</li>
                ))}
                {serverIssues.map((issue) => (
                  <li key={`s-${issue.path}-${issue.message}`}>
                    <code>{issue.path}</code>: {issue.message}
                  </li>
                ))}
              </ul>
            </>
          }
        />
      ) : null}

      <div className="dwp-wf-grid">
        <div className="dwp-wf-field">
          <label htmlFor={fid('id')}>{t('wf.node.id')}</label>
          <Input
            id={fid('id')}
            value={draft.id}
            status={bad('id') ? 'error' : ''}
            maxLength={64}
            spellCheck={false}
            onChange={(event) => onRename(event.target.value)}
          />
        </div>
        <div className="dwp-wf-field">
          <label htmlFor={fid('name')}>{t('wf.node.name')}</label>
          <Input
            id={fid('name')}
            value={draft.name}
            maxLength={200}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        </div>
        <div className="dwp-wf-field">
          <label htmlFor={fid('type')}>{t('wf.node.type')}</label>
          <Select
            className="dwp-wf-select"
            id={fid('type')}
            value={draft.type}
            options={[
              { value: 'action', label: t('wf.node.typeAction') },
              { value: 'script', label: t('wf.node.typeScript') },
            ]}
            onChange={(type: 'action' | 'script') => onChange({ type })}
          />
        </div>
        {draft.type === 'action' ? (
          <div className="dwp-wf-field dwp-wf-wide">
            <label htmlFor={fid('actionId')}>{t('wf.node.action')}</label>
            <Select
              className="dwp-wf-select"
              id={fid('actionId')}
              status={bad('actionId') ? 'error' : ''}
              value={draft.actionId || null}
              placeholder={t('wf.node.actionPlaceholder')}
              loading={actionsLoading}
              showSearch={{ optionFilterProp: 'label' }}
              options={options}
              onChange={(actionId: string) => onChange({ actionId })}
            />
          </div>
        ) : (
          <>
            <div className="dwp-wf-field">
              <label htmlFor={fid('executable')}>{t('wf.node.executable')}</label>
              <Input
                id={fid('executable')}
                value={draft.executable}
                status={bad('executable') ? 'error' : ''}
                spellCheck={false}
                placeholder={'node'}
                onChange={(event) => onChange({ executable: event.target.value })}
              />
            </div>
            <div className="dwp-wf-field">
              <label htmlFor={fid('cwd')}>{t('wf.node.cwd')}</label>
              <Input
                id={fid('cwd')}
                value={draft.workingDirectory}
                spellCheck={false}
                placeholder={'scripts'}
                onChange={(event) => onChange({ workingDirectory: event.target.value })}
              />
            </div>
            <div className="dwp-wf-field dwp-wf-wide">
              <label htmlFor={fid('args')}>{t('wf.node.args')}</label>
              <Input.TextArea
                id={fid('args')}
                rows={3}
                value={draft.argsText}
                spellCheck={false}
                placeholder={'build.js\n--out\n${nodes.prepare.output}'}
                onChange={(event) => onChange({ argsText: event.target.value })}
              />
              <Typography.Text type="secondary" className="dwp-exec-note">
                {t('wf.node.argsHint.use')} <code>{'${nodes.<id>.output}'}</code>,{' '}
                <code>{'.exitCode'}</code> {t('wf.node.argsHint.or')} <code>{'.status'}</code>
                {t('wf.node.argsHint.tail')}
              </Typography.Text>
            </div>
          </>
        )}
        <div className="dwp-wf-field">
          <label htmlFor={fid('timeout')}>{t('wf.node.timeout')}</label>
          <Input
            id={fid('timeout')}
            inputMode="numeric"
            value={draft.timeoutMs}
            status={bad('timeoutMs') ? 'error' : ''}
            placeholder={t('wf.node.timeoutPlaceholder')}
            onChange={(event) => onChange({ timeoutMs: event.target.value })}
          />
        </div>
        <div className="dwp-wf-field">
          <label htmlFor={fid('attempts')}>{t('wf.node.attempts')}</label>
          <Input
            id={fid('attempts')}
            inputMode="numeric"
            value={draft.maxAttempts}
            status={bad('maxAttempts') ? 'error' : ''}
            placeholder="1"
            onChange={(event) => onChange({ maxAttempts: event.target.value })}
          />
        </div>
        <div className="dwp-wf-field">
          <label htmlFor={fid('delay')}>{t('wf.node.delay')}</label>
          <Input
            id={fid('delay')}
            inputMode="numeric"
            value={draft.retryDelayMs}
            status={bad('retryDelayMs') ? 'error' : ''}
            placeholder="0"
            onChange={(event) => onChange({ retryDelayMs: event.target.value })}
          />
        </div>
        <div className="dwp-wf-field">
          <label htmlFor={fid('condition')}>{t('wf.node.condition')}</label>
          <Select
            className="dwp-wf-select"
            id={fid('condition')}
            value={draft.conditionKind === 'success' ? 'default' : draft.conditionKind}
            options={conditions}
            onChange={(conditionKind: ConditionKind) => onChange({ conditionKind })}
          />
        </div>
        {draft.conditionKind === 'expression' ? (
          <div className="dwp-wf-field dwp-wf-wide">
            <label htmlFor={fid('expression')}>{t('wf.node.expression')}</label>
            <Input
              id={fid('expression')}
              value={draft.expression}
              status={bad('expression') ? 'error' : ''}
              spellCheck={false}
              placeholder={'nodes.build.exitCode == 0'}
              onChange={(event) => onChange({ expression: event.target.value })}
            />
            <Typography.Text type="secondary" className="dwp-exec-note">
              {t('wf.node.exprHint.pre')} <code>{'nodes.<id>.output|exitCode|status'}</code>{' '}
              {t('wf.node.exprHint.post')}
            </Typography.Text>
          </div>
        ) : null}
        <div className="dwp-wf-field dwp-wf-wide">
          <label htmlFor={fid('after')}>{t('wf.node.after')}</label>
          <Select
            className="dwp-wf-select"
            id={fid('after')}
            mode="multiple"
            allowClear
            status={bad('dependsOn') ? 'error' : ''}
            placeholder={t('wf.node.afterPlaceholder')}
            value={draft.dependsOn}
            showSearch={{ optionFilterProp: 'label' }}
            options={others
              .filter((other) => other.key !== draft.key)
              .map((other) => ({
                value: other.id,
                label: other.name.trim() ? `${other.name.trim()} (${other.id})` : other.id,
              }))}
            onChange={(dependsOn: string[]) => onChange({ dependsOn })}
          />
        </div>
      </div>
      <div className="dwp-wf-node-footer">
        <Checkbox
          checked={draft.allowFailure}
          onChange={(event) => onChange({ allowFailure: event.target.checked })}
        >
          {t('wf.node.allowFailure')}
        </Checkbox>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          danger
          icon={<DeleteOutlined aria-hidden="true" />}
          aria-label={t('wf.node.removeAria', { id: draft.id || index + 1 })}
          onClick={onRemove}
        >
          {t('wf.node.remove')}
        </Button>
      </div>
    </fieldset>
  );
}
