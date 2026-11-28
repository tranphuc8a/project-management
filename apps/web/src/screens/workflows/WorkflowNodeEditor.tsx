import { DeleteOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Input, Select, Typography } from 'antd';
import {
  isRemoteIssue,
  REMOTE_NOTICE,
  type ConditionKind,
  type DraftIssue,
  type NodeDraft,
  type ServerIssue,
} from './workflow-model';

export type ActionOptionGroup = {
  label: string;
  options: { value: string; label: string }[];
};

const CONDITIONS: { value: ConditionKind; label: string }[] = [
  { value: 'default', label: 'Thành công (mặc định)' },
  { value: 'failure', label: 'Thất bại' },
  { value: 'always', label: 'Luôn chạy' },
  { value: 'expression', label: 'Biểu thức' },
];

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
  const fid = (name: string) => `${draft.key}-${name}`;
  const bad = (field: string) => localIssues.some((issue) => issue.field === field);
  const remote = serverIssues.some(isRemoteIssue);
  const known = new Set(actionGroups.flatMap((group) => group.options.map((o) => o.value)));
  const options =
    draft.actionId && !known.has(draft.actionId)
      ? [
          ...actionGroups,
          {
            label: 'Không có trong danh sách',
            options: [{ value: draft.actionId, label: `${draft.actionId} (không tìm thấy)` }],
          },
        ]
      : actionGroups;
  const title = `Node ${index + 1}: ${draft.name.trim() || draft.id || '(chưa đặt id)'}`;

  return (
    <fieldset className="dwp-wf-node-editor" data-node-index={index}>
      <legend>{title}</legend>
      {localIssues.length + serverIssues.length > 0 ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={`${localIssues.length + serverIssues.length} vấn đề ở ${title}`}
          description={
            <>
              {remote ? <p className="dwp-wf-remote">{REMOTE_NOTICE}</p> : null}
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
          <label htmlFor={fid('id')}>Id node</label>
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
          <label htmlFor={fid('name')}>Tên hiển thị</label>
          <Input
            id={fid('name')}
            value={draft.name}
            maxLength={200}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        </div>
        <div className="dwp-wf-field">
          <label htmlFor={fid('type')}>Loại</label>
          <Select
            className="dwp-wf-select"
            id={fid('type')}
            value={draft.type}
            options={[
              { value: 'action', label: 'Action của project' },
              { value: 'script', label: 'Script cục bộ' },
            ]}
            onChange={(type: 'action' | 'script') => onChange({ type })}
          />
        </div>
        {draft.type === 'action' ? (
          <div className="dwp-wf-field dwp-wf-wide">
            <label htmlFor={fid('actionId')}>Action</label>
            <Select
              className="dwp-wf-select"
              id={fid('actionId')}
              status={bad('actionId') ? 'error' : ''}
              value={draft.actionId || null}
              placeholder="Chọn action"
              loading={actionsLoading}
              showSearch={{ optionFilterProp: 'label' }}
              options={options}
              onChange={(actionId: string) => onChange({ actionId })}
            />
          </div>
        ) : (
          <>
            <div className="dwp-wf-field">
              <label htmlFor={fid('executable')}>Chương trình (không qua shell)</label>
              <Input
                id={fid('executable')}
                value={draft.executable}
                status={bad('executable') ? 'error' : ''}
                spellCheck={false}
                placeholder="node"
                onChange={(event) => onChange({ executable: event.target.value })}
              />
            </div>
            <div className="dwp-wf-field">
              <label htmlFor={fid('cwd')}>Thư mục làm việc (tương đối project)</label>
              <Input
                id={fid('cwd')}
                value={draft.workingDirectory}
                spellCheck={false}
                placeholder="scripts"
                onChange={(event) => onChange({ workingDirectory: event.target.value })}
              />
            </div>
            <div className="dwp-wf-field dwp-wf-wide">
              <label htmlFor={fid('args')}>Đối số (mỗi dòng một đối số)</label>
              <Input.TextArea
                id={fid('args')}
                rows={3}
                value={draft.argsText}
                spellCheck={false}
                placeholder={'build.js\n--out\n${nodes.prepare.output}'}
                onChange={(event) => onChange({ argsText: event.target.value })}
              />
              <Typography.Text type="secondary" className="dwp-exec-note">
                Dùng <code>{'${nodes.<id>.output}'}</code>, <code>.exitCode</code> hoặc{' '}
                <code>.status</code>; được thay từng đối số, không bao giờ qua shell.
              </Typography.Text>
            </div>
          </>
        )}
        <div className="dwp-wf-field">
          <label htmlFor={fid('timeout')}>Timeout (ms)</label>
          <Input
            id={fid('timeout')}
            inputMode="numeric"
            value={draft.timeoutMs}
            status={bad('timeoutMs') ? 'error' : ''}
            placeholder="Không giới hạn"
            onChange={(event) => onChange({ timeoutMs: event.target.value })}
          />
        </div>
        <div className="dwp-wf-field">
          <label htmlFor={fid('attempts')}>Số lần thử (gồm lần đầu)</label>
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
          <label htmlFor={fid('delay')}>Chờ giữa các lần thử (ms)</label>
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
          <label htmlFor={fid('condition')}>Điều kiện chạy</label>
          <Select
            className="dwp-wf-select"
            id={fid('condition')}
            value={draft.conditionKind === 'success' ? 'default' : draft.conditionKind}
            options={CONDITIONS}
            onChange={(conditionKind: ConditionKind) => onChange({ conditionKind })}
          />
        </div>
        {draft.conditionKind === 'expression' ? (
          <div className="dwp-wf-field dwp-wf-wide">
            <label htmlFor={fid('expression')}>Biểu thức</label>
            <Input
              id={fid('expression')}
              value={draft.expression}
              status={bad('expression') ? 'error' : ''}
              spellCheck={false}
              placeholder="nodes.build.exitCode == 0"
              onChange={(event) => onChange({ expression: event.target.value })}
            />
            <Typography.Text type="secondary" className="dwp-exec-note">
              So sánh <code>nodes.&lt;id&gt;.output|exitCode|status</code> với giá trị cố định (==
              != &lt; &lt;= &gt; &gt;= contains), nối bằng &amp;&amp;, ||, !. Không được chạy như
              mã.
            </Typography.Text>
          </div>
        ) : null}
        <div className="dwp-wf-field dwp-wf-wide">
          <label htmlFor={fid('after')}>Chạy sau (phụ thuộc)</label>
          <Select
            className="dwp-wf-select"
            id={fid('after')}
            mode="multiple"
            allowClear
            status={bad('dependsOn') ? 'error' : ''}
            placeholder="Không phụ thuộc node nào"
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
          Cho phép thất bại (không làm cả run thất bại)
        </Checkbox>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          danger
          icon={<DeleteOutlined aria-hidden="true" />}
          aria-label={`Xóa node ${draft.id || index + 1}`}
          onClick={onRemove}
        >
          Xóa node
        </Button>
      </div>
    </fieldset>
  );
}
