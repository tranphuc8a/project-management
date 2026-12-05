import { useState } from 'react';
import { CheckCircleFilled, ExclamationCircleFilled } from '@ant-design/icons';
import { Alert, Button, Input, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { checkPort, portKeys, suggestPorts } from '../../api/ports';
import { describeError, useT } from '../../i18n';
import { InlineError, LoadingState } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import { describeOwner, ownerKind, parsePortInput, usableSuggestions } from './port-model';
import { OwnerBadge } from '../processes/ProcessBadges';
import '../processes/processes.css';
import '../executions/executions.css';
import '../projects/projects.css';

const SUGGEST_COUNT = 3;

/** Asks the backend whether one port is free; when it is taken, names the owner and nearby free ports. */
export function PortCheckPanel() {
  const { t } = useT();
  const [text, setText] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [checked, setChecked] = useState<number | null>(null);

  const check = useQuery({
    queryKey: portKeys.check(checked ?? 0),
    queryFn: () => checkPort(checked as number),
    enabled: checked !== null,
    staleTime: 0,
  });
  const occupied = check.data !== undefined && !check.data.available;
  const suggestions = useQuery({
    queryKey: portKeys.suggest(checked ?? 0, SUGGEST_COUNT),
    queryFn: () => suggestPorts(checked as number, SUGGEST_COUNT),
    enabled: checked !== null && occupied,
    staleTime: 0,
  });

  const submit = () => {
    const parsed = parsePortInput(text);
    if (!parsed.ok) {
      setInputError(parsed.error);
      return;
    }
    setInputError(null);
    if (parsed.port === checked) void check.refetch();
    else setChecked(parsed.port);
  };

  const result = check.data;
  const alternatives = usableSuggestions(suggestions.data?.suggestions ?? [], checked);

  return (
    <section className="dwp-project-panel" aria-labelledby="port-check-heading">
      <Typography.Title level={2} id="port-check-heading" className="dwp-project-section-title">
        {t('pt.check.title')}
      </Typography.Title>
      <form
        className="dwp-pp-check-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        noValidate
      >
        <label htmlFor="port-check-input">{t('pt.check.label')}</label>
        <Input
          id="port-check-input"
          inputMode="numeric"
          placeholder={t('pt.check.placeholder')}
          value={text}
          maxLength={5}
          status={inputError ? 'error' : ''}
          aria-invalid={inputError ? true : undefined}
          aria-describedby={inputError ? 'port-check-error' : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setInputError(null);
          }}
          style={{ width: 160 }}
        />
        <Button htmlType="submit" type="primary" loading={check.isFetching}>
          {t('pt.check.submit')}
        </Button>
      </form>
      {inputError ? (
        <Typography.Text type="danger" id="port-check-error" role="alert">
          {inputError}
        </Typography.Text>
      ) : null}

      <div aria-live="polite">
        {checked === null ? null : check.isPending ? (
          <LoadingState label={t('pt.check.checking', { port: checked })} />
        ) : check.isError ? (
          <InlineError
            title={t('pt.check.failed', { port: checked })}
            description={describeError(check.error).description}
            onRetry={() => void check.refetch()}
          />
        ) : result ? (
          result.available ? (
            <Alert
              type="success"
              showIcon
              icon={<CheckCircleFilled aria-hidden="true" />}
              title={t('pt.check.free', { port: result.port })}
              description={
                result.bindings.length > 0
                  ? t('pt.check.freeBound', { n: result.bindings.length })
                  : t('pt.check.freeNone')
              }
            />
          ) : (
            <Alert
              type="warning"
              showIcon
              icon={<ExclamationCircleFilled aria-hidden="true" />}
              title={t('pt.check.used', { port: result.port })}
              description={
                <div className="dwp-pp-cell">
                  <span className="dwp-pp-badges">
                    <OwnerBadge kind={ownerKind(result.owner)} />
                    <span>{describeOwner(result.owner)}</span>
                  </span>
                  {result.ownerUnknown ? <span>{t('pt.check.unknownOwner')}</span> : null}
                  {result.owner ? (
                    <Button
                      size="small"
                      onClick={() => navigateTo(`/processes?pid=${result.owner?.pid}`)}
                    >
                      {t('pt.check.viewProcess', { pid: result.owner.pid })}
                    </Button>
                  ) : null}
                  {suggestions.isPending ? (
                    <span>{t('pt.check.searching')}</span>
                  ) : alternatives.length > 0 ? (
                    <span className="dwp-pp-suggestions">
                      <span>{t('pt.check.alternatives')}</span>
                      {alternatives.map((port) => (
                        <Button
                          key={port}
                          size="small"
                          onClick={() => {
                            setText(String(port));
                            setInputError(null);
                            setChecked(port);
                          }}
                          aria-label={t('pt.check.checkSuggested', { port })}
                        >
                          {port}
                        </Button>
                      ))}
                    </span>
                  ) : suggestions.isError ? (
                    <span>
                      {t('pt.check.suggestFailed', {
                        message: describeError(suggestions.error).serverMessage ?? '',
                      })}
                    </span>
                  ) : (
                    <span>{t('pt.check.noAlternatives')}</span>
                  )}
                </div>
              }
            />
          )
        ) : null}
      </div>
    </section>
  );
}
