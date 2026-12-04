import { useState } from 'react';
import { Alert, App as AntdApp, Input, Modal, Radio, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { EnvProfileDto } from '@dwp/contracts';
import { envKeys, importEnvProfile } from '../../api/environments';
import { translate, useT } from '../../i18n';
import { describeEnvError, importSummary, parseImportText } from './env-model';

/** Import a profile from an export file. It always creates a new profile; nothing is overwritten. */
export function ImportDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (profile: EnvProfileDto) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [text, setText] = useState('');
  const [onConflict, setOnConflict] = useState<'fail' | 'rename'>('fail');
  const [touched, setTouched] = useState(false);
  const parsed = parseImportText(text);

  const run = useMutation({
    mutationFn: () => {
      if (!parsed.ok) throw new Error(parsed.error);
      return importEnvProfile({ data: parsed.data, onConflict });
    },
    onSuccess: async (profile) => {
      await queryClient.invalidateQueries({ queryKey: envKeys.all });
      void message.success(translate('env.import.done', { name: profile.name }));
      onImported(profile);
      onClose();
    },
  });

  const failure = run.isError ? describeEnvError(run.error) : null;

  return (
    <Modal
      open
      title={t('env.import.title')}
      okText={t('env.import.ok')}
      cancelText={t('env.import.cancel')}
      confirmLoading={run.isPending}
      onOk={() => {
        setTouched(true);
        if (parsed.ok) run.mutate();
      }}
      onCancel={onClose}
      mask={{ closable: false }}
      width={560}
    >
      <Typography.Paragraph type="secondary">{t('env.import.intro')}</Typography.Paragraph>
      <div className="dwp-env-import-file">
        <label htmlFor="env-import-file">{t('env.import.chooseFile')}</label>
        <input
          id="env-import-file"
          type="file"
          accept="application/json,.json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            void file.text().then((content) => {
              setText(content);
              setTouched(true);
            });
          }}
        />
      </div>
      <label htmlFor="env-import-text" className="dwp-env-import-label">
        {t('env.import.paste')}
      </label>
      <Input.TextArea
        id="env-import-text"
        rows={6}
        spellCheck={false}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setTouched(true);
        }}
      />
      {touched && !parsed.ok && text.trim() ? (
        <Alert
          style={{ marginTop: 12 }}
          type="error"
          showIcon
          title={t('env.import.invalidTitle')}
          description={parsed.error}
          role="alert"
        />
      ) : null}
      {parsed.ok ? (
        <Alert
          style={{ marginTop: 12 }}
          type={parsed.data.includesSecrets ? 'warning' : 'info'}
          showIcon
          title={t('env.import.willCreate', { name: parsed.data.name })}
          description={`${importSummary(parsed.data)}.${
            parsed.data.includesSecrets ? t('env.import.hasSecrets') : t('env.import.noSecrets')
          }`}
        />
      ) : null}
      <div
        className="dwp-env-import-conflict"
        role="group"
        aria-label={t('env.import.conflictAria')}
      >
        <Typography.Text id="env-import-conflict-label">
          {t('env.import.conflictLabel')}
        </Typography.Text>
        <Radio.Group
          aria-labelledby="env-import-conflict-label"
          value={onConflict}
          onChange={(event) => setOnConflict(event.target.value as 'fail' | 'rename')}
          options={[
            { value: 'fail', label: t('env.import.conflictFail') },
            { value: 'rename', label: t('env.import.conflictRename') },
          ]}
        />
      </div>
      {failure ? (
        <Alert
          style={{ marginTop: 12 }}
          type="error"
          showIcon
          title={failure.title}
          description={failure.description}
          role="alert"
        />
      ) : null}
    </Modal>
  );
}
