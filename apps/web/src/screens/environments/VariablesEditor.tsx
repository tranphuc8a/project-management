import { useEffect, useRef, useState } from 'react';
import { DeleteOutlined, EyeInvisibleOutlined, EyeOutlined, PlusOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Checkbox,
  Input,
  Modal,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { EnvProfileDetailDto } from '@dwp/contracts';
import { envKeys, replaceEnvVariables } from '../../api/environments';
import {
  canReveal,
  DECLASSIFY_TEXT,
  describeEnvError,
  isDeclassified,
  isStoredSecret,
  MASK,
  needsSaveConfirmation,
  newRow,
  REVEAL_TTL_MS,
  revealKey,
  revealSecondsLeft,
  rowsFingerprint,
  rowsFromVariables,
  saveImpact,
  saveImpactLines,
  secretToggleBlockReason,
  SECRET_TOGGLE_HINT,
  toReplaceRequest,
  validateRows,
  type VarRow,
} from './env-model';
import { RevealSecretDialog } from './RevealSecretDialog';
import { useRevealedSecrets } from './useRevealedSecrets';
import './environments.css';

/**
 * Edits all variables of a profile and saves them atomically. Secrets always read as the mask;
 * "Hiện" opens a confirmation (the reveal is audited) and the value hides itself again. Mount it
 * with `key={profile.id}` so drafts and revealed values never leak into another profile.
 */
export function VariablesEditor({ profile }: { profile: EnvProfileDetailDto }) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [rows, setRows] = useState<VarRow[]>(() => rowsFromVariables(profile.variables));
  const [baseline, setBaseline] = useState<VarRow[]>(() => rowsFromVariables(profile.variables));
  const saved = rowsFingerprint(baseline);
  const nextId = useRef(profile.variables.length + 1);
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [confirmingSave, setConfirmingSave] = useState(false);
  const [blockedToggle, setBlockedToggle] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const secrets = useRevealedSecrets();

  // Screen readers hear when a secret is shown or hidden again (never the value itself).
  const revealedIds = Object.keys(secrets.revealed);
  const revealedKeyList = revealedIds.join('|');
  const previousIds = useRef<string[]>([]);
  useEffect(() => {
    const gone = previousIds.current.filter((id) => !revealedIds.includes(id));
    previousIds.current = revealedIds;
    if (gone.length > 0) {
      setAnnouncement(`Đã che lại ${gone.map((id) => id.split('\u0000')[1]).join(', ')}`);
    }
  }, [revealedKeyList]);

  const errors = validateRows(rows);
  const dirty = rowsFingerprint(rows) !== saved;

  const update = (id: number, patch: Partial<VarRow>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  const save = useMutation({
    mutationFn: () => replaceEnvVariables(profile.id, toReplaceRequest(rows)),
    onSuccess: async (variables) => {
      const next = rowsFromVariables(variables);
      nextId.current = next.length + 1;
      setRows(next);
      setBaseline(next);
      setShowErrors(false);
      secrets.hideAll();
      await queryClient.invalidateQueries({ queryKey: envKeys.all });
      void message.success('Đã lưu biến.');
    },
  });

  const impact = saveImpact(baseline, rows);
  const impactLines = saveImpactLines(impact);

  const submit = () => {
    setShowErrors(true);
    if (Object.keys(errors).length > 0) return;
    if (needsSaveConfirmation(impact)) setConfirmingSave(true);
    else save.mutate();
  };

  const confirmingRow = rows.find((row) => revealKey(profile.id, row.key) === confirming);

  return (
    <section className="dwp-env-section" aria-labelledby="env-vars-heading">
      <div className="dwp-project-form-row">
        <Typography.Title level={3} id="env-vars-heading" className="dwp-project-section-title">
          Biến ({rows.length})
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => {
            const row = newRow(nextId.current);
            nextId.current += 1;
            setRows((current) => [...current, row]);
          }}
        >
          Thêm biến
        </Button>
      </div>
      <Typography.Text type="secondary">
        Secret luôn hiển thị che. Để trống giá trị và bật “Bắt buộc” nghĩa là biến phải được cung
        cấp ở lớp khác (ví dụ khi chạy). Với secret đã lưu, để nguyên ô giá trị sẽ giữ giá trị cũ.
      </Typography.Text>

      {rows.length === 0 ? (
        <Typography.Text type="secondary" className="dwp-env-empty" role="status">
          Profile chưa có biến nào. Chọn “Thêm biến” để bắt đầu.
        </Typography.Text>
      ) : (
        <>
          <div className="dwp-env-head" aria-hidden="true">
            <span>Tên biến</span>
            <span>Giá trị</span>
            <span>Secret</span>
            <span>Bắt buộc</span>
            <span />
          </div>
          <ul className="dwp-env-rows" aria-label={`Biến của profile ${profile.name}`}>
            {rows.map((row, index) => {
              const rowId = revealKey(profile.id, row.key);
              const shown = secrets.revealed[rowId]?.value;
              const masked = row.secret && row.persisted && row.originalSecret && !row.valueTouched;
              const label = row.key || `biến ${index + 1}`;
              const rowErrors = showErrors ? errors[row.id] : undefined;
              return (
                <li key={row.id} className="dwp-env-row">
                  <div className="dwp-env-cell">
                    <Input
                      aria-label={`Tên biến ${index + 1}`}
                      value={row.key}
                      disabled={row.persisted}
                      spellCheck={false}
                      autoComplete="off"
                      status={rowErrors?.key ? 'error' : ''}
                      placeholder="TEN_BIEN"
                      onChange={(event) => update(row.id, { key: event.target.value })}
                    />
                    {rowErrors?.key ? (
                      <Typography.Text type="danger" role="alert" className="dwp-env-error">
                        {rowErrors.key}
                      </Typography.Text>
                    ) : null}
                  </div>
                  <div className="dwp-env-cell">
                    {masked ? (
                      <span className="dwp-env-secret-line">
                        {shown !== undefined ? (
                          <code className="dwp-env-revealed" data-testid="revealed-value">
                            {shown}
                          </code>
                        ) : (
                          <span
                            className="dwp-env-mask"
                            role="img"
                            aria-label={
                              row.hasValue
                                ? `Giá trị của ${label} được che`
                                : `${label} chưa có giá trị`
                            }
                          >
                            {row.hasValue ? MASK : '(chưa có giá trị)'}
                          </span>
                        )}
                        {shown !== undefined ? (
                          <>
                            <Button
                              size="small"
                              icon={<EyeInvisibleOutlined aria-hidden="true" />}
                              onClick={() => secrets.hide(rowId)}
                              aria-label={`Che lại giá trị của ${label}`}
                            >
                              Che lại
                            </Button>
                            <span className="dwp-env-error" aria-hidden="true">
                              tự che sau {revealSecondsLeft(secrets.revealed, rowId, secrets.now)}{' '}
                              giây
                            </span>
                          </>
                        ) : canReveal(row) ? (
                          <Button
                            size="small"
                            icon={<EyeOutlined aria-hidden="true" />}
                            onClick={() => setConfirming(rowId)}
                            aria-label={`Hiện giá trị của ${label}`}
                          >
                            Hiện
                          </Button>
                        ) : null}
                        <Button
                          size="small"
                          onClick={() => {
                            secrets.hide(rowId);
                            update(row.id, { valueTouched: true, value: '' });
                          }}
                          aria-label={`${row.hasValue ? 'Đổi' : 'Đặt'} giá trị của ${label}`}
                        >
                          {row.hasValue ? 'Đổi' : 'Đặt giá trị'}
                        </Button>
                        {secretToggleBlockReason(row) === null ? null : (
                          <Typography.Text
                            type="secondary"
                            className="dwp-env-error"
                            {...(blockedToggle === row.id ? { role: 'alert' } : {})}
                          >
                            {SECRET_TOGGLE_HINT}
                          </Typography.Text>
                        )}
                      </span>
                    ) : (
                      <Input
                        aria-label={`Giá trị của ${label}`}
                        type={row.secret ? 'password' : 'text'}
                        value={row.value}
                        autoComplete={row.secret ? 'new-password' : 'off'}
                        spellCheck={false}
                        status={rowErrors?.value ? 'error' : ''}
                        placeholder={
                          row.persisted && row.originalSecret && !row.valueTouched
                            ? 'Giữ nguyên giá trị đã lưu'
                            : row.required
                              ? 'Cần cung cấp giá trị'
                              : ''
                        }
                        onChange={(event) => {
                          const value = event.target.value;
                          // Emptying the new value of a stored secret keeps it a secret.
                          update(row.id, {
                            value,
                            valueTouched: true,
                            ...(value === '' && row.originalSecret && row.persisted
                              ? { secret: true }
                              : {}),
                          });
                        }}
                      />
                    )}
                    {isDeclassified(row) ? (
                      <Typography.Text type="warning" className="dwp-env-error" role="status">
                        {DECLASSIFY_TEXT}
                      </Typography.Text>
                    ) : null}
                    {rowErrors?.value ? (
                      <Typography.Text type="danger" role="alert" className="dwp-env-error">
                        {rowErrors.value}
                      </Typography.Text>
                    ) : null}
                  </div>
                  <div className="dwp-env-cell dwp-env-flag">
                    <Switch
                      size="small"
                      checked={row.secret}
                      aria-label={`${label} là secret`}
                      onChange={(checked) => {
                        if (!checked && secretToggleBlockReason(row)) {
                          // A stored secret needs a new value first; the switch stays on.
                          setBlockedToggle(row.id);
                          return;
                        }
                        setBlockedToggle(null);
                        update(row.id, { secret: checked });
                      }}
                    />
                    <span className="dwp-env-flag-label" aria-hidden="true">
                      Secret
                    </span>
                  </div>
                  <div className="dwp-env-cell dwp-env-flag">
                    <Checkbox
                      checked={row.required}
                      aria-label={`${label} là bắt buộc`}
                      onChange={(event) => update(row.id, { required: event.target.checked })}
                    >
                      <span className="dwp-env-flag-label">Bắt buộc</span>
                    </Checkbox>
                  </div>
                  <div className="dwp-env-cell">
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined aria-hidden="true" />}
                      aria-label={`Xóa dòng ${label}`}
                      onClick={() => {
                        secrets.hide(rowId);
                        setRows((current) => current.filter((item) => item.id !== row.id));
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {rows.some((row) => row.secret && row.persisted && !row.originalSecret) ? (
        <Tag className="dwp-env-note">Biến vừa bật secret sẽ được che sau khi lưu.</Tag>
      ) : null}
      {save.isError ? (
        <Alert
          type="error"
          showIcon
          title={describeEnvError(save.error).title}
          description={`${describeEnvError(save.error).description}${
            describeEnvError(save.error).code === 'ENV_INVALID' &&
            rows.some((row) => isStoredSecret(row) && !row.secret)
              ? ' Biến secret đã lưu chỉ chuyển thành biến thường khi bạn nhập giá trị mới.'
              : ''
          }`}
          role="alert"
        />
      ) : null}
      <div className="dwp-project-form-row">
        <Button type="primary" disabled={!dirty} loading={save.isPending} onClick={submit}>
          Lưu biến
        </Button>
        <Button
          disabled={!dirty || save.isPending}
          onClick={() => {
            const original = baseline.map((row) => ({ ...row }));
            setRows(original);
            setShowErrors(false);
            setBlockedToggle(null);
            nextId.current = original.length + 1;
          }}
        >
          Hoàn tác thay đổi
        </Button>
        {dirty ? (
          <Typography.Text type="secondary" role="status">
            Có thay đổi chưa lưu.
          </Typography.Text>
        ) : null}
      </div>

      <div role="status" className="dwp-visually-hidden">
        {announcement}
      </div>

      {confirmingSave ? (
        <Modal
          open
          title="Xác nhận lưu biến"
          onCancel={() => setConfirmingSave(false)}
          mask={{ closable: false }}
          footer={
            <>
              <Button autoFocus onClick={() => setConfirmingSave(false)}>
                Hủy, chưa lưu
              </Button>
              <Button
                danger
                type="primary"
                onClick={() => {
                  setConfirmingSave(false);
                  save.mutate();
                }}
              >
                Lưu thay đổi
              </Button>
            </>
          }
        >
          <ul className="dwp-env-warnings" aria-label="Hậu quả của việc lưu">
            {impactLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Modal>
      ) : null}

      {confirmingRow ? (
        <RevealSecretDialog
          profileId={profile.id}
          profileName={profile.name}
          secretKey={confirmingRow.key}
          onCancel={() => setConfirming(null)}
          onRevealed={(value) => {
            secrets.reveal(revealKey(profile.id, confirmingRow.key), value);
            setAnnouncement(
              `Đã hiện giá trị của ${confirmingRow.key}, tự che sau ${REVEAL_TTL_MS / 1000} giây`,
            );
            setConfirming(null);
          }}
        />
      ) : null}
    </section>
  );
}
