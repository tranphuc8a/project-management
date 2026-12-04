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
import { translate, useT } from '../../i18n';
import {
  canReveal,
  declassifyText,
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
  secretToggleHint,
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
  const { t } = useT();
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
      setAnnouncement(
        translate('env.vars.rehidden', {
          keys: gone.map((id) => id.split('\u0000')[1]).join(', '),
        }),
      );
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
      void message.success(translate('env.vars.saved'));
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
          {t('env.vars.heading', { n: rows.length })}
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
          {t('env.vars.add')}
        </Button>
      </div>
      <Typography.Text type="secondary">{t('env.vars.intro')}</Typography.Text>

      {rows.length === 0 ? (
        <Typography.Text type="secondary" className="dwp-env-empty" role="status">
          {t('env.vars.empty')}
        </Typography.Text>
      ) : (
        <>
          <div className="dwp-env-head" aria-hidden="true">
            <span>{t('env.vars.colName')}</span>
            <span>{t('env.vars.colValue')}</span>
            <span>{t('env.vars.colSecret')}</span>
            <span>{t('env.vars.colRequired')}</span>
            <span />
          </div>
          <ul className="dwp-env-rows" aria-label={t('env.vars.listAria', { name: profile.name })}>
            {rows.map((row, index) => {
              const rowId = revealKey(profile.id, row.key);
              const shown = secrets.revealed[rowId]?.value;
              const masked = row.secret && row.persisted && row.originalSecret && !row.valueTouched;
              const label = row.key || t('env.vars.rowFallback', { n: index + 1 });
              const rowErrors = showErrors ? errors[row.id] : undefined;
              return (
                <li key={row.id} className="dwp-env-row">
                  <div className="dwp-env-cell">
                    <Input
                      aria-label={t('env.vars.nameAria', { n: index + 1 })}
                      value={row.key}
                      disabled={row.persisted}
                      spellCheck={false}
                      autoComplete="off"
                      status={rowErrors?.key ? 'error' : ''}
                      placeholder={t('env.vars.namePlaceholder')}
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
                                ? t('env.vars.maskedAria', { label })
                                : t('env.vars.noValueAria', { label })
                            }
                          >
                            {row.hasValue ? MASK : t('env.vars.noValue')}
                          </span>
                        )}
                        {shown !== undefined ? (
                          <>
                            <Button
                              size="small"
                              icon={<EyeInvisibleOutlined aria-hidden="true" />}
                              onClick={() => secrets.hide(rowId)}
                              aria-label={t('env.vars.hideAria', { label })}
                            >
                              {t('env.vars.hide')}
                            </Button>
                            <span className="dwp-env-error" aria-hidden="true">
                              {t('env.vars.autoHide', {
                                n: revealSecondsLeft(secrets.revealed, rowId, secrets.now),
                              })}
                            </span>
                          </>
                        ) : canReveal(row) ? (
                          <Button
                            size="small"
                            icon={<EyeOutlined aria-hidden="true" />}
                            onClick={() => setConfirming(rowId)}
                            aria-label={t('env.vars.showAria', { label })}
                          >
                            {t('env.vars.show')}
                          </Button>
                        ) : null}
                        <Button
                          size="small"
                          onClick={() => {
                            secrets.hide(rowId);
                            update(row.id, { valueTouched: true, value: '' });
                          }}
                          aria-label={t(row.hasValue ? 'env.vars.changeAria' : 'env.vars.setAria', {
                            label,
                          })}
                        >
                          {row.hasValue ? t('env.vars.change') : t('env.vars.set')}
                        </Button>
                        {secretToggleBlockReason(row) === null ? null : (
                          <Typography.Text
                            type="secondary"
                            className="dwp-env-error"
                            {...(blockedToggle === row.id ? { role: 'alert' } : {})}
                          >
                            {secretToggleHint()}
                          </Typography.Text>
                        )}
                      </span>
                    ) : (
                      <Input
                        aria-label={t('env.vars.valueAria', { label })}
                        type={row.secret ? 'password' : 'text'}
                        value={row.value}
                        autoComplete={row.secret ? 'new-password' : 'off'}
                        spellCheck={false}
                        status={rowErrors?.value ? 'error' : ''}
                        placeholder={
                          row.persisted && row.originalSecret && !row.valueTouched
                            ? t('env.vars.keepStored')
                            : row.required
                              ? t('env.vars.mustSupply')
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
                        {declassifyText()}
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
                      aria-label={t('env.vars.secretAria', { label })}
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
                      {t('env.vars.colSecret')}
                    </span>
                  </div>
                  <div className="dwp-env-cell dwp-env-flag">
                    <Checkbox
                      checked={row.required}
                      aria-label={t('env.vars.requiredAria', { label })}
                      onChange={(event) => update(row.id, { required: event.target.checked })}
                    >
                      <span className="dwp-env-flag-label">{t('env.vars.colRequired')}</span>
                    </Checkbox>
                  </div>
                  <div className="dwp-env-cell">
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined aria-hidden="true" />}
                      aria-label={t('env.vars.deleteAria', { label })}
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
        <Tag className="dwp-env-note">{t('env.vars.newSecretNote')}</Tag>
      ) : null}
      {save.isError ? (
        <Alert
          type="error"
          showIcon
          title={describeEnvError(save.error).title}
          description={`${describeEnvError(save.error).description}${
            describeEnvError(save.error).code === 'ENV_INVALID' &&
            rows.some((row) => isStoredSecret(row) && !row.secret)
              ? t('env.vars.declassifyNote')
              : ''
          }`}
          role="alert"
        />
      ) : null}
      <div className="dwp-project-form-row">
        <Button type="primary" disabled={!dirty} loading={save.isPending} onClick={submit}>
          {t('env.vars.save')}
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
          {t('env.vars.revert')}
        </Button>
        {dirty ? (
          <Typography.Text type="secondary" role="status">
            {t('env.vars.unsaved')}
          </Typography.Text>
        ) : null}
      </div>

      <div role="status" className="dwp-visually-hidden">
        {announcement}
      </div>

      {confirmingSave ? (
        <Modal
          open
          title={t('env.vars.confirmTitle')}
          onCancel={() => setConfirmingSave(false)}
          mask={{ closable: false }}
          footer={
            <>
              <Button autoFocus onClick={() => setConfirmingSave(false)}>
                {t('env.vars.confirmCancel')}
              </Button>
              <Button
                danger
                type="primary"
                onClick={() => {
                  setConfirmingSave(false);
                  save.mutate();
                }}
              >
                {t('env.vars.confirmSave')}
              </Button>
            </>
          }
        >
          <ul className="dwp-env-warnings" aria-label={t('env.vars.consequencesAria')}>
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
              t('env.vars.revealedAnnounce', {
                key: confirmingRow.key,
                n: REVEAL_TTL_MS / 1000,
              }),
            );
            setConfirming(null);
          }}
        />
      ) : null}
    </section>
  );
}
