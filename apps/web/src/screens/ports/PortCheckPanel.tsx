import { useState } from 'react';
import { CheckCircleFilled, ExclamationCircleFilled } from '@ant-design/icons';
import { Alert, Button, Input, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { checkPort, portKeys, suggestPorts } from '../../api/ports';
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
        Kiểm tra một cổng
      </Typography.Title>
      <form
        className="dwp-pp-check-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        noValidate
      >
        <label htmlFor="port-check-input">Số cổng (1-65535)</label>
        <Input
          id="port-check-input"
          inputMode="numeric"
          placeholder="Ví dụ 3000"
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
          Kiểm tra cổng
        </Button>
      </form>
      {inputError ? (
        <Typography.Text type="danger" id="port-check-error" role="alert">
          {inputError}
        </Typography.Text>
      ) : null}

      <div aria-live="polite">
        {checked === null ? null : check.isPending ? (
          <LoadingState label={`Đang kiểm tra cổng ${checked}`} />
        ) : check.isError ? (
          <InlineError
            title={`Không kiểm tra được cổng ${checked}`}
            description={check.error.message}
            onRetry={() => void check.refetch()}
          />
        ) : result ? (
          result.available ? (
            <Alert
              type="success"
              showIcon
              icon={<CheckCircleFilled aria-hidden="true" />}
              title={`Cổng ${result.port} còn trống`}
              description={
                result.bindings.length > 0
                  ? `Cổng đang được gán cho ${result.bindings.length} project/action (xem Binding bên dưới).`
                  : 'Không có process nào đang lắng nghe và chưa có binding nào.'
              }
            />
          ) : (
            <Alert
              type="warning"
              showIcon
              icon={<ExclamationCircleFilled aria-hidden="true" />}
              title={`Cổng ${result.port} đang được sử dụng`}
              description={
                <div className="dwp-pp-cell">
                  <span className="dwp-pp-badges">
                    <OwnerBadge kind={ownerKind(result.owner)} />
                    <span>{describeOwner(result.owner)}</span>
                  </span>
                  {result.ownerUnknown ? (
                    <span>
                      Backend không đủ quyền đọc chủ cổng. Portal không thể dừng nó từ đây.
                    </span>
                  ) : null}
                  {result.owner ? (
                    <Button
                      size="small"
                      onClick={() => navigateTo(`/processes?pid=${result.owner?.pid}`)}
                    >
                      Xem process {result.owner.pid} trong Processes
                    </Button>
                  ) : null}
                  {suggestions.isPending ? (
                    <span>Đang tìm cổng thay thế…</span>
                  ) : alternatives.length > 0 ? (
                    <span className="dwp-pp-suggestions">
                      <span>Cổng thay thế còn trống:</span>
                      {alternatives.map((port) => (
                        <Button
                          key={port}
                          size="small"
                          onClick={() => {
                            setText(String(port));
                            setInputError(null);
                            setChecked(port);
                          }}
                          aria-label={`Kiểm tra cổng gợi ý ${port}`}
                        >
                          {port}
                        </Button>
                      ))}
                    </span>
                  ) : suggestions.isError ? (
                    <span>Không lấy được cổng thay thế: {suggestions.error.message}</span>
                  ) : (
                    <span>Không tìm thấy cổng thay thế gần đó.</span>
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
